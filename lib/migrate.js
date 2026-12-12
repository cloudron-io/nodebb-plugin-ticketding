'use strict';

const winston = require.main.require('winston');

const db = require.main.require('./src/database');
const topics = require.main.require('./src/topics');
const posts = require.main.require('./src/posts');

const keys = require('./keys');
const settings = require('./settings');
const permissions = require('./permissions');
const tickets = require('./tickets');

const STATE = 'ticketding:import';

async function lastPosterUid(tid) {
	const [pid] = await db.getSortedSetRevRange(`tid:${tid}:posts`, 0, 0);
	return pid ? parseInt(await posts.getPostField(pid, 'uid'), 10) : 0;
}

/**
 * Converts questions of nodebb-plugin-question-and-answer in ticket categories.
 * Solved questions keep their answer; unsolved ones become waiting when staff
 * posted last, open when someone else did, new without replies. The status time
 * is the import time, so the stale timer starts now instead of closing old tickets at once.
 */
async function importQanda() {
	const conf = await settings.get();
	if (!conf.ticketCids.length) {
		throw new Error('[[ticketding:error.no-ticket-categories]]');
	}
	const tids = [...new Set([
		...await db.getSortedSetRange('topics:solved', 0, -1),
		...await db.getSortedSetRange('topics:unsolved', 0, -1),
	].map(Number))];
	const result = { total: tids.length, imported: 0, skipped: 0, outside: 0, solved: 0 };
	for (const tid of tids) {
		try {
			const topic = await topics.getTopicFields(tid, ['tid', 'cid', 'uid', 'postcount', 'isTicket', 'isQuestion', 'isSolved', 'solvedPid', 'deleted']);
			const alreadyHandled = topic && topic.isTicket !== undefined && topic.isTicket !== null && topic.isTicket !== '';
			if (!topic || !topic.tid || alreadyHandled) {
				result.skipped += 1;
				continue;
			}
			if (!conf.ticketCids.includes(parseInt(topic.cid, 10))) {
				result.outside += 1;
				continue;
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
		} catch (err) {
			winston.warn(`[ticketding] Q&A import of topic ${tid} failed: ${err.message}`);
			result.skipped += 1;
		}
	}
	await db.setObject(STATE, { qanda: JSON.stringify({ ...result, at: Date.now() }) });
	return result;
}

/** Copies notes and assignments of nodebb-plugin-internalnotes. Old keys stay untouched. */
async function importInternalnotes() {
	const result = { notes: 0, assignments: 0 };

	const noteSets = await db.scan({ match: 'internalnotes:tid:*' });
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
	}
	const [legacyCounter, counter] = await Promise.all([
		db.getObjectField('global', 'nextInternalNoteId'),
		db.getObjectField('global', keys.noteCounter),
	]);
	const next = Math.max(parseInt(legacyCounter, 10) || 0, parseInt(counter, 10) || 0, maxId);
	await db.setObjectField('global', keys.noteCounter, next);

	const assignSets = [
		...await db.scan({ match: 'uid:*:assignedTids' }),
		...await db.scan({ match: 'group:*:assignedTids' }),
	];
	const seen = new Set();
	for (const setKey of assignSets) {
		const entries = await db.getSortedSetRangeWithScores(setKey, 0, -1);
		for (const { value, score } of entries) {
			const tid = parseInt(value, 10);
			if (seen.has(tid)) {
				continue;
			}
			seen.add(tid);
			const data = await db.getObjectFields(`topic:${tid}`, ['tid', 'assignee', 'assigneeType', 'ticketAssignee']);
			if (!data || !data.tid || !data.assignee || data.ticketAssignee) {
				continue;
			}
			const type = data.assigneeType === 'group' ? 'group' : 'user';
			const targetKey = type === 'group' ? keys.assigneeGroup(data.assignee) : keys.assigneeUid(data.assignee);
			await db.setObject(`topic:${tid}`, { ticketAssignee: data.assignee, ticketAssigneeType: type });
			await db.sortedSetAdd(targetKey, score, tid);
			await db.sortedSetRemove(keys.unassigned, tid);
			result.assignments += 1;
		}
	}
	await db.setObject(STATE, { internalnotes: JSON.stringify({ ...result, at: Date.now() }) });
	return result;
}

async function getState() {
	const state = await db.getObject(STATE) || {};
	const parse = (value) => {
		try {
			return value ? JSON.parse(value) : null;
		} catch (_err) {
			return null;
		}
	};
	return { qanda: parse(state.qanda), internalnotes: parse(state.internalnotes) };
}

module.exports = { importQanda, importInternalnotes, getState };
