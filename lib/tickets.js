'use strict';

const db = require.main.require('./src/database');
const topics = require.main.require('./src/topics');
const plugins = require.main.require('./src/plugins');

const keys = require('./keys');
const settings = require('./settings');
const sm = require('./status-machine');

const statusSets = sm.STATUSES.map(keys.status);

async function logEvent(tid, type, uid) {
	const payload = { type };
	if (parseInt(uid, 10) > 0) {
		payload.uid = parseInt(uid, 10);
	}
	return await topics.events.log(tid, payload);
}

async function isTicket(tid) {
	return parseInt(await topics.getTopicField(tid, 'isTicket'), 10) === 1;
}

/**
 * Turns a topic into a ticket. A topic that was a ticket before (moved out and
 * back in) keeps its previous status unless `status` is given.
 */
async function makeTicket(tid, { status, uid = 0, silent = false, timestamp } = {}) {
	const topic = await topics.getTopicFields(tid, ['tid', 'timestamp', 'ticketStatus', 'ticketCreatedAt', 'ticketAssignee']);
	if (!topic || !topic.tid) {
		throw new Error('[[error:no-topic]]');
	}
	const now = timestamp || Date.now();
	const next = status || (sm.isValid(topic.ticketStatus) ? topic.ticketStatus : 'new');
	const createdAt = parseInt(topic.ticketCreatedAt, 10) || topic.timestamp || now;
	await db.setObject(`topic:${tid}`, {
		isTicket: 1,
		ticketStatus: next,
		ticketStatusAt: now,
		ticketCreatedAt: createdAt,
	});
	await db.sortedSetsRemove(statusSets, tid);
	await Promise.all([
		db.sortedSetAdd(keys.all, createdAt, tid),
		db.sortedSetAdd(keys.status(next), now, tid),
		topic.ticketAssignee ? null : db.sortedSetAdd(keys.unassigned, createdAt, tid),
	]);
	if (!silent) {
		await logEvent(tid, 'ticketding.opened', uid);
	}
	plugins.hooks.fire('action:ticketding.opened', { tid, uid, status: next });
	return next;
}

/** Removes the ticket from every ticket list. Status and answer fields stay on the topic. */
async function unticket(tid, { uid = 0, silent = false } = {}) {
	await db.setObjectField(`topic:${tid}`, 'isTicket', 0);
	await db.sortedSetsRemove([keys.all, keys.unassigned, ...statusSets], tid);
	if (!silent) {
		await logEvent(tid, 'ticketding.unticket', uid);
	}
	plugins.hooks.fire('action:ticketding.unticket', { tid, uid });
}

async function setLock(tid, locked, uid) {
	await db.setObject(`topic:${tid}`, { locked: locked ? 1 : 0, ticketLockedByPlugin: locked ? 1 : 0 });
	await logEvent(tid, locked ? 'lock' : 'unlock', uid);
}

async function setStatus(tid, status, { uid = 0, auto = false, event = true } = {}) {
	if (!sm.isValid(status)) {
		throw new Error('[[error:invalid-data]]');
	}
	const [topic, conf] = await Promise.all([
		topics.getTopicFields(tid, ['tid', 'isTicket', 'ticketStatus', 'locked', 'ticketLockedByPlugin']),
		settings.get(),
	]);
	if (!topic || !topic.tid) {
		throw new Error('[[error:no-topic]]');
	}
	if (parseInt(topic.isTicket, 10) !== 1) {
		throw new Error('[[ticketding:error.not-a-ticket]]');
	}
	const from = topic.ticketStatus;
	if (from === status) {
		return { changed: false, from, to: status };
	}

	const now = Date.now();
	const fields = { ticketStatus: status, ticketStatusAt: now, ticketStatusBy: parseInt(uid, 10) || 0 };
	await db.setObject(`topic:${tid}`, fields);
	await db.sortedSetsRemove(statusSets, tid);
	await db.sortedSetAdd(keys.status(status), now, tid);
	if (sm.ACTIVE.includes(status)) {
		await db.deleteObjectField(`topic:${tid}`, 'ticketAnswerPid');
	}
	if (event) {
		await logEvent(tid, `ticketding.status.${status}`, uid);
	}

	const locked = parseInt(topic.locked, 10) === 1;
	const shouldLock = (status === 'closed' && conf.lockOnClose) || (status === 'solved' && conf.lockOnSolve);
	if (shouldLock && !locked) {
		await setLock(tid, true, uid);
	} else if (sm.ACTIVE.includes(status) && locked && parseInt(topic.ticketLockedByPlugin, 10) === 1) {
		await setLock(tid, false, uid);
	}

	plugins.hooks.fire('action:ticketding.status', { tid, from, to: status, uid, auto });
	return { changed: true, from, to: status };
}

async function getTicket(tid) {
	const data = await topics.getTopicFields(tid, ['tid', 'uid', 'cid', 'title', 'slug', 'locked', ...keys.topicFields]);
	return toTicket(data);
}

function toTicket(data) {
	if (!data || parseInt(data.isTicket, 10) !== 1) {
		return null;
	}
	const int = key => parseInt(data[key], 10) || 0;
	const iso = key => (int(key) ? new Date(int(key)).toISOString() : '');
	return {
		status: sm.isValid(data.ticketStatus) ? data.ticketStatus : 'new',
		statusAt: int('ticketStatusAt'),
		statusAtISO: iso('ticketStatusAt'),
		answerPid: int('ticketAnswerPid'),
		createdAtISO: iso('ticketCreatedAt'),
		firstResponseAt: int('ticketFirstResponseAt'),
		firstResponseISO: iso('ticketFirstResponseAt'),
		lastStaffReplyISO: iso('ticketLastStaffReplyAt'),
		lastOpReplyISO: iso('ticketLastOpReplyAt'),
	};
}

module.exports = { isTicket, makeTicket, unticket, setStatus, getTicket, toTicket, statusSets };
