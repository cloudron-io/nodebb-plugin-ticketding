'use strict';

const nconf = nodebb.require('nconf');
const winston = nodebb.require('winston');

const db = nodebb.require('./src/database');
const topics = nodebb.require('./src/topics');
const notifications = nodebb.require('./src/notifications');
const translator = nodebb.require('./src/translator');

const keys = require('./keys');
const settings = require('./settings');
const permissions = require('./permissions');
const tickets = require('./tickets');
const assign = require('./assign');
const sm = require('./status-machine');

const NEEDS_ACTION = ['new', 'open', 'stale'];

async function onTopicSave({ topic }) {
	if (!topic || !topic.tid || !await settings.isTicketCid(topic.cid)) {
		return;
	}
	await tickets.makeTicket(topic.tid, { status: 'new', uid: topic.uid, silent: true, timestamp: topic.timestamp });
}

async function onReply({ post }) {
	if (!post || !post.tid) {
		return;
	}
	const tid = post.tid;
	const topic = await topics.getTopicFields(tid, ['uid', 'locked', 'isTicket', 'ticketStatus', 'ticketFirstResponseAt']);
	if (parseInt(topic.isTicket, 10) !== 1) {
		return;
	}
	const posterUid = parseInt(post.uid, 10);
	let role = 'other';
	if (posterUid > 0 && posterUid === parseInt(topic.uid, 10)) {
		role = 'op';
	} else if (await permissions.isStaff(posterUid)) {
		role = 'staff';
	}

	const now = post.timestamp || Date.now();
	if (role === 'staff') {
		const fields = { ticketLastStaffReplyAt: now };
		if (!parseInt(topic.ticketFirstResponseAt, 10)) {
			fields.ticketFirstResponseAt = now;
		}
		await db.setObject(`topic:${tid}`, fields);
	} else if (role === 'op') {
		await db.setObjectField(`topic:${tid}`, 'ticketLastOpReplyAt', now);
	}

	const conf = await settings.get();
	const next = sm.onReply({
		status: topic.ticketStatus,
		role,
		locked: parseInt(topic.locked, 10) === 1,
		reopenOnReply: conf.reopenOnReply,
	});
	if (next) {
		await tickets.setStatus(tid, next, { auto: true });
	}
}

async function onTopicMove({ tid, fromCid, toCid, uid }) {
	const [wasTicketCid, isTicketCid, isTicket] = await Promise.all([
		settings.isTicketCid(fromCid),
		settings.isTicketCid(toCid),
		tickets.isTicket(tid),
	]);
	if (isTicketCid && !isTicket) {
		await tickets.makeTicket(tid, { uid });
	} else if (wasTicketCid && !isTicketCid && isTicket) {
		await tickets.unticket(tid, { uid });
	}
}

async function onTopicsPurge({ topics: purged }) {
	if (!Array.isArray(purged)) {
		return;
	}
	const notes = require('./notes');
	await Promise.all(purged.filter(t => t && t.tid).map(async ({ tid }) => {
		await assign.purge(tid);
		await notes.purge(tid);
		await db.sortedSetsRemove([keys.all, keys.unassigned, ...tickets.statusSets], tid);
	}));
}

async function notifyAuthor(tid, status) {
	const topic = await topics.getTopicFields(tid, ['uid', 'title', 'slug']);
	const uid = parseInt(topic.uid, 10);
	if (!(uid > 0)) {
		return;
	}
	const notifObj = await notifications.create({
		type: 'ticketding-status',
		bodyShort: translator.compile(`ticketding:notif.${status}`, topic.title),
		nid: `ticketding:status:${tid}:${status}:${Date.now()}`,
		path: `/topic/${topic.slug}`,
		tid,
	});
	if (notifObj) {
		await notifications.push(notifObj, [uid]);
	}
}

async function postStaleReply(tid, conf) {
	if (!conf.staleReplyText || !conf.staleReplyUid) {
		return;
	}
	try {
		await topics.reply({ tid, uid: conf.staleReplyUid, content: conf.staleReplyText });
	} catch (err) {
		winston.warn(`[ticketding] could not post stale reply to topic ${tid}: ${err.message}`);
	}
}

async function expire(fromStatus, toStatus, days, now, onEach) {
	if (!(days > 0)) {
		return [];
	}
	const cutoff = now - (days * sm.DAY);
	const tids = await db.getSortedSetRangeByScore(keys.status(fromStatus), 0, -1, '-inf', cutoff);
	const changed = [];
	for (const tid of tids) {
		try {
			if (onEach) {
				await onEach(tid);
			}
			const result = await tickets.setStatus(tid, toStatus, { auto: true });
			if (result.changed) {
				changed.push(parseInt(tid, 10));
				await notifyAuthor(tid, toStatus);
			}
		} catch (err) {
			winston.error(`[ticketding] ${fromStatus} -> ${toStatus} failed for topic ${tid}: ${err.stack}`);
		}
	}
	return changed;
}

const LOCK_TTL = 15 * 60 * 1000;

// incrObjectField is atomic on every NodeBB backend; a lock left by a crashed run expires after LOCK_TTL
async function acquireLock(now) {
	if (await db.incrObjectField(keys.cron, 'lock') === 1) {
		await db.setObjectField(keys.cron, 'lockedAt', now);
		return true;
	}
	const lockedAt = parseInt(await db.getObjectField(keys.cron, 'lockedAt'), 10);
	if (!lockedAt) {
		await db.setObjectField(keys.cron, 'lockedAt', now);
		return false;
	}
	if (now - lockedAt < LOCK_TTL) {
		return false;
	}
	winston.warn('[ticketding] automation lock expired, taking it over');
	await db.setObject(keys.cron, { lock: 1, lockedAt: now });
	return true;
}

/**
 * Hourly. Cron jobs only run on the node with `runJobs`, but the ACP button can start a run on
 * any node at the same time, so runs take a lock in the database.
 */
async function tick({ force = false } = {}) {
	const now = Date.now();
	if (!await acquireLock(now)) {
		return { stale: [], closed: [], digest: 0, busy: true };
	}
	try {
		const conf = await settings.get();
		// The bot reply goes in first: a staff reply on a waiting ticket does not change its status
		const stale = await expire('waiting', 'stale', conf.staleAfterDays, now, tid => postStaleReply(tid, conf));
		const closed = await expire('stale', 'closed', conf.closeAfterDays, now);
		const digest = await sendDigest(conf, force);
		if (stale.length || closed.length) {
			winston.info(`[ticketding] automation: ${stale.length} stale, ${closed.length} closed`);
		}
		return { stale, closed, digest };
	} finally {
		await db.deleteObjectFields(keys.cron, ['lock', 'lockedAt']);
	}
}

function localDateParts(timeZone) {
	const opts = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' };
	let formatter;
	try {
		formatter = new Intl.DateTimeFormat('en-US', { ...opts, timeZone: timeZone || undefined });
	} catch (_err) {
		winston.warn(`[ticketding] invalid digest timezone "${timeZone}", using server time`);
		formatter = new Intl.DateTimeFormat('en-US', opts);
	}
	const parts = Object.fromEntries(formatter.formatToParts(new Date()).map(p => [p.type, p.value]));
	return { hour: parseInt(parts.hour, 10), dateKey: `${parts.year}-${parts.month}-${parts.day}` };
}

function escapeHtml(str) {
	return String(str == null ? '' : str)
		.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Once a day at the configured hour: each staff member gets one notification listing
 * tickets assigned directly to them that need action. Group assignments are left out
 * so a group does not get the same list once per member.
 */
async function sendDigest(conf, force) {
	if (!conf.digestEnabled) {
		return 0;
	}
	const { hour, dateKey } = localDateParts(conf.digestTimezone);
	if (!force) {
		if (hour !== conf.digestHour) {
			return 0;
		}
		// DST fall-back repeats an hour
		if (await db.getObjectField(keys.cron, 'lastDigest') === dateKey) {
			return 0;
		}
		await db.setObjectField(keys.cron, 'lastDigest', dateKey);
	}

	const relativePath = nconf.get('relative_path');
	const staff = await assign.getAssignableUsers();
	let sent = 0;
	for (const member of staff) {
		const uid = parseInt(member.uid, 10);
		const tids = await assign.getAssignedTids(uid, { includeGroups: false });
		if (!tids.length) {
			continue;
		}
		const topicData = await topics.getTopicsFields(tids, ['tid', 'title', 'slug', 'deleted', 'isTicket', 'ticketStatus']);
		const pending = topicData.filter(t => t && t.tid && !t.deleted && parseInt(t.isTicket, 10) === 1 && NEEDS_ACTION.includes(t.ticketStatus));
		if (!pending.length) {
			continue;
		}
		const notifObj = await notifications.create({
			type: 'topic-assign-stale',
			bodyShort: translator.compile('ticketding:notif.digest', pending.length),
			bodyLong: `<ul>${pending.map(t => `<li><a href="${relativePath}/topic/${t.slug}">${escapeHtml(t.title)}</a></li>`).join('')}</ul>`,
			nid: `ticketding:digest:${uid}:${dateKey}`,
			path: '/tickets?queue=mine',
		});
		if (notifObj) {
			await notifications.push(notifObj, [uid]);
			sent += 1;
		}
	}
	return sent;
}

module.exports = { onTopicSave, onReply, onTopicMove, onTopicsPurge, tick };
