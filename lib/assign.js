'use strict';

const db = nodebb.require('./src/database');
const user = nodebb.require('./src/user');
const groups = nodebb.require('./src/groups');
const topics = nodebb.require('./src/topics');
const categories = nodebb.require('./src/categories');
const privileges = nodebb.require('./src/privileges');
const notifications = nodebb.require('./src/notifications');
const translator = nodebb.require('./src/translator');
const plugins = nodebb.require('./src/plugins');

const keys = require('./keys');
const settings = require('./settings');

const userFields = ['uid', 'username', 'userslug', 'picture', 'icon:text', 'icon:bgColor'];
const groupFields = ['name', 'slug', 'memberCount', 'icon', 'labelColor'];

async function removeFromAssigneeSet(tid) {
	const data = await db.getObjectFields(`topic:${tid}`, ['ticketAssignee', 'ticketAssigneeType']);
	if (!data || !data.ticketAssignee) {
		return;
	}
	const key = data.ticketAssigneeType === 'group' ?
		keys.assigneeGroup(data.ticketAssignee) :
		keys.assigneeUid(data.ticketAssignee);
	await db.sortedSetRemove(key, tid);
}

async function isTicketTid(tid) {
	return parseInt(await topics.getTopicField(tid, 'isTicket'), 10) === 1;
}

async function notify(tid, type, bodyKey, args, nid, fromUid, uids) {
	uids = await privileges.topics.filterUids('topics:read', tid, uids);
	if (!uids.length) {
		return;
	}
	const topicData = await topics.getTopicFields(tid, ['title', 'slug']);
	const notifObj = await notifications.create({
		type,
		bodyShort: translator.compile(bodyKey, ...[topicData.title, ...args].map(translator.escape)),
		nid,
		from: fromUid,
		path: `/topic/${topicData.slug}`,
		tid,
	});
	if (notifObj) {
		await notifications.push(notifObj, uids);
	}
}

async function assign(tid, type, id, callerUid) {
	if (type === 'user') {
		return await assignUser(tid, id, callerUid);
	}
	if (type === 'group') {
		return await assignGroup(tid, id, callerUid);
	}
	throw new Error('[[error:invalid-data]]');
}

async function store(tid, assignee, type, setKey) {
	await removeFromAssigneeSet(tid);
	await Promise.all([
		db.setObject(`topic:${tid}`, { ticketAssignee: assignee, ticketAssigneeType: type }),
		db.sortedSetAdd(setKey, Date.now(), tid),
		db.sortedSetRemove(keys.unassigned, tid),
	]);
}

async function assignUser(tid, assigneeUid, callerUid) {
	const uid = parseInt(assigneeUid, 10);
	if (!(uid > 0)) {
		await unassign(tid);
		return null;
	}
	if (!await user.exists(uid)) {
		throw new Error('[[error:no-user]]');
	}
	if (!(await privileges.topics.filterUids('topics:read', tid, [uid])).length) {
		throw new Error('[[ticketding:error.assignee-cannot-read]]');
	}
	await store(tid, uid, 'user', keys.assigneeUid(uid));
	await topics.follow(tid, uid).catch(() => {});
	if (uid !== parseInt(callerUid, 10)) {
		await notify(tid, 'topic-assign', 'ticketding:notif.assigned-user', [], `ticketding:assign:${tid}:uid:${uid}`, callerUid, [uid]);
	}
	plugins.hooks.fire('action:ticketding.assign', { tid, type: 'user', id: uid, uid: callerUid });
	return await getAssignee(tid);
}

const EVERYONE_GROUPS = ['registered-users', 'verified-users', 'unverified-users', 'banned-users'];

// Same groups the assign modal's search offers
async function isAssignableGroup(name) {
	if (EVERYONE_GROUPS.includes(name) || groups.ephemeralGroups.includes(name) || groups.isPrivilegeGroup(name)) {
		return false;
	}
	return parseInt(await groups.getGroupField(name, 'hidden'), 10) !== 1;
}

async function assignGroup(tid, groupName, callerUid) {
	if (!groupName) {
		await unassign(tid);
		return null;
	}
	if (!await groups.exists(groupName)) {
		throw new Error('[[error:no-group]]');
	}
	if (!await isAssignableGroup(groupName)) {
		throw new Error('[[ticketding:error.group-not-assignable]]');
	}
	await store(tid, groupName, 'group', keys.assigneeGroup(groupName));
	const memberUids = await privileges.topics.filterUids('topics:read', tid, await groups.getMembers(groupName, 0, -1));
	await Promise.all(memberUids.map(uid => topics.follow(tid, uid).catch(() => {})));
	const recipients = memberUids.map(Number).filter(uid => uid !== parseInt(callerUid, 10));
	await notify(tid, 'topic-assign', 'ticketding:notif.assigned-group', [groupName], `ticketding:assign:${tid}:group:${groupName}`, callerUid, recipients);
	plugins.hooks.fire('action:ticketding.assign', { tid, type: 'group', id: groupName, uid: callerUid });
	return await getAssignee(tid);
}

async function unassign(tid) {
	await removeFromAssigneeSet(tid);
	await db.deleteObjectFields(`topic:${tid}`, ['ticketAssignee', 'ticketAssigneeType']);
	if (await isTicketTid(tid)) {
		const createdAt = await topics.getTopicField(tid, 'ticketCreatedAt');
		await db.sortedSetAdd(keys.unassigned, parseInt(createdAt, 10) || Date.now(), tid);
	}
}

async function getAssignees(tids) {
	const data = await db.getObjectsFields(tids.map(tid => `topic:${tid}`), ['ticketAssignee', 'ticketAssigneeType']);
	const uids = [...new Set(data.filter(d => d && d.ticketAssignee && d.ticketAssigneeType !== 'group').map(d => parseInt(d.ticketAssignee, 10)))];
	const names = [...new Set(data.filter(d => d && d.ticketAssignee && d.ticketAssigneeType === 'group').map(d => d.ticketAssignee))];
	const [users, groupData] = await Promise.all([
		user.getUsersFields(uids, userFields),
		groups.getGroupsFields(names, groupFields),
	]);
	const userMap = new Map(users.filter(u => u && u.uid > 0).map(u => [u.uid, u]));
	const groupMap = new Map(groupData.filter(g => g && g.name).map(g => [g.name, g]));
	return data.map((d) => {
		if (!d || !d.ticketAssignee) {
			return null;
		}
		if (d.ticketAssigneeType === 'group') {
			const g = groupMap.get(d.ticketAssignee);
			return g ? { type: 'group', group: g, name: g.name } : null;
		}
		const u = userMap.get(parseInt(d.ticketAssignee, 10));
		return u ? { type: 'user', user: u, name: u.username } : null;
	});
}

async function getAssignee(tid) {
	const [assignee] = await getAssignees([tid]);
	return assignee;
}

/** Topics assigned to the user directly or to one of their groups, newest assignment first. */
async function getAssignedTids(uid, opts) {
	return (await getAssigned(uid, opts)).map(e => e.tid);
}

/** Assigned topics as `{ tid, score }`, newest assignment first; score = assignment time. */
async function getAssigned(uid, { includeGroups = true, includeUser = true } = {}) {
	const byScore = new Map();
	const add = (list) => {
		for (const { value, score } of list) {
			const tid = parseInt(value, 10);
			if (tid && (!byScore.has(tid) || score > byScore.get(tid))) {
				byScore.set(tid, score);
			}
		}
	};
	if (includeUser) {
		add(await db.getSortedSetRevRangeWithScores(keys.assigneeUid(uid), 0, -1));
	}
	if (includeGroups) {
		const names = await getUserGroupNames(uid);
		const lists = await Promise.all(names.map(name => db.getSortedSetRevRangeWithScores(keys.assigneeGroup(name), 0, -1)));
		lists.forEach(add);
	}
	return [...byScore.entries()].sort((a, b) => b[1] - a[1]).map(([tid, score]) => ({ tid, score }));
}

async function getUserGroupNames(uid) {
	const list = await groups.getUserGroups([uid]);
	return (list && list[0] ? list[0] : []).map(g => g.name).filter(name => !groups.isPrivilegeGroup(name));
}

/** Admins, plus global mods and/or ticket category mods when enabled. Used for the quick-select list. */
async function getAssignableUsers() {
	const conf = await settings.get();
	const uidSet = new Set();
	const addMembers = async (name) => {
		const uids = await groups.getMembers(name, 0, -1).catch(() => []);
		uids.forEach(uid => uidSet.add(parseInt(uid, 10)));
	};
	await addMembers('administrators');
	if (conf.allowGlobalMods) {
		// Renamed in NodeBB 4.17.0: src/upgrades/4.17.0/rename_global_moderators.js
		await addMembers(groups.GLOBAL_MODERATORS || 'Global Moderators');
	}
	if (conf.allowCategoryMods) {
		const cids = conf.ticketCids.length ? conf.ticketCids : await categories.getAllCidsFromSet('categories:cid');
		const lists = await Promise.all(cids.map(cid => privileges.categories.getUidsWithPrivilege([cid], 'moderate')
			.then(res => res[0] || [])
			.catch(() => [])));
		lists.flat().forEach(uid => uidSet.add(parseInt(uid, 10)));
	}
	const uids = [...uidSet].filter(uid => uid > 0);
	const users = await user.getUsersFields(uids, userFields);
	return users.filter(Boolean).sort((a, b) => String(a.username).localeCompare(String(b.username)));
}

async function searchGroups(query) {
	const list = await groups.search(query, { sort: 'count', filterHidden: true });
	return list
		.filter(g => g && !groups.isPrivilegeGroup(g.name))
		.slice(0, 15)
		.map(g => ({ name: g.name, slug: g.slug, memberCount: g.memberCount, icon: g.icon || '', labelColor: g.labelColor || '' }));
}

async function purge(tid) {
	await removeFromAssigneeSet(tid);
}

module.exports = {
	assign,
	unassign,
	getAssignee,
	getAssignees,
	getAssignedTids,
	getAssigned,
	getUserGroupNames,
	getAssignableUsers,
	searchGroups,
	purge,
};
