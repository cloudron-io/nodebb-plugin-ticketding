'use strict';

const winston = nodebb.require('winston');

const db = nodebb.require('./src/database');
const topics = nodebb.require('./src/topics');
const posts = nodebb.require('./src/posts');

const keys = require('./keys');
const assign = require('./assign');
const lock = require('./lock');
const permissions = require('./permissions');
const tickets = require('./tickets');

const STATE = 'ticketding:import';
// Progress refreshes the lock; an import that stops refreshing it for this long has crashed
const LOCK_TTL = 2 * 60 * 1000;
const PROGRESS_EVERY = 25;

function tracker(progress, total) {
	let done = 0;
	return async () => {
		done += 1;
		if (done % PROGRESS_EVERY === 0 || done === total) {
			await progress(done, total);
		}
	};
}

async function lastPosterUid(tid) {
	const [pid] = await db.getSortedSetRevRange(`tid:${tid}:posts`, 0, 0);
	return pid ? parseInt(await posts.getPostField(pid, 'uid'), 10) : 0;
}

async function importQuestion(tid, result) {
	const topic = await topics.getTopicFields(tid, ['tid', 'uid', 'postcount', 'isTicket', 'isSolved', 'solvedPid']);
	const alreadyHandled = topic && topic.isTicket !== undefined && topic.isTicket !== null && topic.isTicket !== '';
	if (!topic || !topic.tid || alreadyHandled) {
		result.skipped += 1;
		return;
	}
	let status = 'new';
	if (parseInt(topic.isSolved, 10) === 1) {
		status = 'solved';
	} else if (parseInt(topic.postcount, 10) > 1) {
		const poster = await lastPosterUid(tid);
		status = poster !== parseInt(topic.uid, 10) && await permissions.isStaff(poster) ? 'waiting' : 'open';
	}
	await tickets.makeTicket(tid, { status, silent: true });
	if (status === 'solved' && parseInt(topic.solvedPid, 10)) {
		await db.setObjectField(`topic:${tid}`, 'ticketAnswerPid', parseInt(topic.solvedPid, 10));
		result.solved += 1;
	}
	result.imported += 1;
}

/**
 * Converts every question of nodebb-plugin-question-and-answer, in any category, into a ticket.
 * Solved questions keep their answer; unsolved ones become waiting when staff posted last,
 * open when someone else did, new without replies. The status time is the import time, so the
 * stale timer starts now instead of closing old tickets at once.
 */
async function importQanda(progress) {
	const tids = [...new Set([
		...await db.getSortedSetRange('topics:solved', 0, -1),
		...await db.getSortedSetRange('topics:unsolved', 0, -1),
	].map(Number))];
	const result = { total: tids.length, imported: 0, solved: 0, skipped: 0, failed: 0 };
	await progress(0, tids.length);
	const step = tracker(progress, tids.length);
	for (const tid of tids) {
		try {
			await importQuestion(tid, result);
		} catch (err) {
			winston.warn(`[ticketding] Q&A import of topic ${tid} failed: ${err.message}`);
			result.failed += 1;
		}
		await step();
	}
	return result;
}

/** Copies notes and open assignments of nodebb-plugin-internalnotes. Old keys stay untouched. */
async function importInternalnotes(progress) {
	const result = { notes: 0, assignments: 0, resolvedSkipped: 0, resolvedCleared: 0 };

	const noteSets = await db.scan({ match: 'internalnotes:tid:*' });
	const assignSets = [
		...await db.scan({ match: 'uid:*:assignedTids' }),
		...await db.scan({ match: 'group:*:assignedTids' }),
	];
	const total = noteSets.length + assignSets.length;
	await progress(0, total);
	const step = tracker(progress, total);

	let maxId = 0;
	for (const setKey of noteSets) {
		const tid = parseInt(setKey.split(':').pop(), 10);
		const entries = await db.getSortedSetRangeWithScores(setKey, 0, -1);
		for (const { value: noteId, score } of entries) {
			maxId = Math.max(maxId, parseInt(noteId, 10) || 0);
			if (await db.exists(keys.note(noteId))) {
				continue;
			}
			const note = await db.getObject(`internalnote:${noteId}`);
			if (!note) {
				continue;
			}
			await db.setObject(keys.note(noteId), { ...note, tid });
			await db.sortedSetAdd(keys.notes(tid), score, noteId);
			result.notes += 1;
		}
		await step();
	}
	const [legacyCounter, counter] = await Promise.all([
		db.getObjectField('global', 'nextInternalNoteId'),
		db.getObjectField('global', keys.noteCounter),
	]);
	const next = Math.max(parseInt(legacyCounter, 10) || 0, parseInt(counter, 10) || 0, maxId);
	await db.setObjectField('global', keys.noteCounter, next);

	const seen = new Set();
	for (const setKey of assignSets) {
		const entries = await db.getSortedSetRangeWithScores(setKey, 0, -1);
		for (const { value, score } of entries) {
			const tid = parseInt(value, 10);
			if (seen.has(tid)) {
				continue;
			}
			seen.add(tid);
			const data = await db.getObjectFields(`topic:${tid}`, ['tid', 'assignee', 'assigneeType', 'assigneeStatus', 'ticketAssignee', 'ticketAssigneeType']);
			if (!data || !data.tid || !data.assignee) {
				continue;
			}
			const type = data.assigneeType === 'group' ? 'group' : 'user';
			if (data.assigneeStatus === 'resolved') {
				// Earlier builds imported resolved assignments too; clear those unless staff reassigned since
				if (String(data.ticketAssignee) === String(data.assignee) && (data.ticketAssigneeType || 'user') === type) {
					await assign.unassign(tid);
					result.resolvedCleared += 1;
				} else if (!data.ticketAssignee) {
					result.resolvedSkipped += 1;
				}
				continue;
			}
			if (data.ticketAssignee) {
				continue;
			}
			const targetKey = type === 'group' ? keys.assigneeGroup(data.assignee) : keys.assigneeUid(data.assignee);
			await db.setObject(`topic:${tid}`, { ticketAssignee: data.assignee, ticketAssigneeType: type });
			await db.sortedSetAdd(targetKey, score, tid);
			await db.sortedSetRemove(keys.unassigned, tid);
			result.assignments += 1;
		}
		await step();
	}
	return result;
}

const SOURCES = { qanda: importQanda, internalnotes: importInternalnotes };

async function setState(source, data) {
	await db.setObjectField(STATE, source, JSON.stringify(data));
}

/**
 * Starts an import in the background on this node and returns at once. Progress and result
 * go to the database, so the ACP can poll any node. One import runs at a time.
 */
async function start(source) {
	const run = SOURCES[source];
	if (!run) {
		throw new Error('[[error:invalid-data]]');
	}
	if (!await lock.acquire(STATE, LOCK_TTL)) {
		return { started: false, busy: true };
	}
	const startedAt = Date.now();
	const progress = async (done, total) => {
		await setState(source, { status: 'running', done, total, startedAt });
		await lock.refresh(STATE);
	};
	await setState(source, { status: 'running', done: 0, total: 0, startedAt });
	run(progress)
		.then(
			result => setState(source, { status: 'done', ...result, startedAt, at: Date.now() }),
			(err) => {
				winston.error(`[ticketding] ${source} import failed: ${err.stack}`);
				return setState(source, { status: 'failed', error: err.message, startedAt, at: Date.now() });
			}
		)
		.finally(() => lock.release(STATE))
		.catch(err => winston.error(`[ticketding] ${source} import: ${err.stack}`));
	return { started: true };
}

async function getState() {
	const state = await db.getObject(STATE) || {};
	const running = await lock.isHeld(STATE, LOCK_TTL);
	const parse = (value) => {
		let data;
		try {
			data = value ? JSON.parse(value) : null;
		} catch (_err) {
			return null;
		}
		if (!data) {
			return null;
		}
		data.status = data.status || 'done';
		if (data.status === 'running' && !running) {
			data.status = 'interrupted';
		}
		return data;
	};
	return { qanda: parse(state.qanda), internalnotes: parse(state.internalnotes) };
}

module.exports = { start, getState };
