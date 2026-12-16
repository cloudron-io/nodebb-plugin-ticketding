'use strict';

const db = nodebb.require('./src/database');
const user = nodebb.require('./src/user');
const topics = nodebb.require('./src/topics');
const privileges = nodebb.require('./src/privileges');
const notifications = nodebb.require('./src/notifications');
const translator = nodebb.require('./src/translator');
const plugins = nodebb.require('./src/plugins');

const keys = require('./keys');
const permissions = require('./permissions');

const userFields = ['uid', 'username', 'userslug', 'picture', 'icon:text', 'icon:bgColor'];

// Markdown parses at priority 5, core sanitizes afterwards: same pipeline as post content
async function render(content) {
	return await plugins.hooks.fire('filter:parse.raw', String(content || ''));
}

async function list(tid) {
	const noteIds = await db.getSortedSetRevRange(keys.notes(tid), 0, -1);
	if (!noteIds.length) {
		return [];
	}
	const notes = (await db.getObjects(noteIds.map(keys.note))).filter(Boolean);
	const uids = [...new Set(notes.map(n => parseInt(n.uid, 10)))];
	const users = await user.getUsersFields(uids, userFields);
	const userMap = new Map(users.map(u => [u.uid, u]));
	return await Promise.all(notes.map(async note => ({
		...note,
		contentHtml: await render(note.content),
		user: userMap.get(parseInt(note.uid, 10)) || {},
		timestampISO: new Date(parseInt(note.timestamp, 10)).toISOString(),
	})));
}

async function counts(tids) {
	return await db.sortedSetsCard(tids.map(keys.notes));
}

async function create(tid, uid, content) {
	const noteId = await db.incrObjectField('global', keys.noteCounter);
	const timestamp = Date.now();
	const note = {
		noteId,
		tid: parseInt(tid, 10),
		uid: parseInt(uid, 10),
		content,
		timestamp,
	};
	await Promise.all([
		db.setObject(keys.note(noteId), note),
		db.sortedSetAdd(keys.notes(tid), timestamp, noteId),
	]);

	const followers = (await topics.getFollowers(tid))
		.map(Number)
		.filter(followerUid => followerUid > 0 && followerUid !== note.uid);
	const recipients = await permissions.filterStaff(await privileges.topics.filterUids('topics:read', tid, followers));
	if (recipients.length) {
		const topicData = await topics.getTopicFields(tid, ['title', 'slug']);
		const notifObj = await notifications.create({
			type: 'internalnotes-note',
			bodyShort: translator.compile('ticketding:notif.note', translator.escape(topicData.title)),
			nid: `ticketding:note:${tid}:${noteId}`,
			from: uid,
			path: `/topic/${topicData.slug}`,
			tid,
		});
		if (notifObj) {
			await notifications.push(notifObj, recipients);
		}
	}

	const userData = await user.getUserFields(uid, userFields);
	return { ...note, contentHtml: await render(content), user: userData, timestampISO: new Date(timestamp).toISOString() };
}

async function remove(tid, noteId) {
	const belongs = await db.isSortedSetMember(keys.notes(tid), noteId);
	if (!belongs) {
		throw new Error('[[error:invalid-data]]');
	}
	await Promise.all([
		db.delete(keys.note(noteId)),
		db.sortedSetRemove(keys.notes(tid), noteId),
	]);
}

async function purge(tid) {
	const noteIds = await db.getSortedSetRange(keys.notes(tid), 0, -1);
	await db.deleteAll([...noteIds.map(keys.note), keys.notes(tid)]);
}

module.exports = { list, counts, create, remove, purge };
