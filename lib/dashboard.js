'use strict';

const querystring = require('querystring');

const db = nodebb.require('./src/database');
const user = nodebb.require('./src/user');
const topics = nodebb.require('./src/topics');
const categories = nodebb.require('./src/categories');
const privileges = nodebb.require('./src/privileges');
const pagination = nodebb.require('./src/pagination');
const helpers = nodebb.require('./src/controllers/helpers');

const keys = require('./keys');
const settings = require('./settings');
const permissions = require('./permissions');
const assign = require('./assign');
const notes = require('./notes');
const sm = require('./status-machine');

const QUEUES = ['all', 'unassigned', 'mine', 'groups', 'solved', 'closed'];
const SORTS = ['waiting', 'updated', 'newest'];
const PER_PAGE = 25;
const TOPIC = 'topic';
const isTopic = e => e.status === TOPIC;
const topicFields = ['tid', 'title', 'slug', 'cid', 'uid', 'postcount', 'timestamp', 'lastposttime', 'deleted', 'locked'];

function parseParams(query) {
	const queue = QUEUES.includes(query.queue) ? query.queue : 'all';
	const defaultStatus = queue === 'solved' || queue === 'closed' ? queue : 'active';
	let status = String(query.status || defaultStatus);
	if (!['active', 'any', ...sm.STATUSES].includes(status)) {
		status = defaultStatus;
	}
	return {
		queue,
		status,
		cid: parseInt(query.cid, 10) || 0,
		q: String(query.q || '').trim().slice(0, 100),
		sort: SORTS.includes(query.sort) ? query.sort : 'waiting',
		page: Math.max(1, parseInt(query.page, 10) || 1),
	};
}

async function loadStatuses(statuses) {
	const lists = await Promise.all(statuses.map(status => db.getSortedSetRangeWithScores(keys.status(status), 0, -1)));
	const entries = [];
	lists.forEach((list, i) => {
		list.forEach(({ value, score }) => entries.push({ tid: parseInt(value, 10), status: statuses[i], statusAt: score }));
	});
	return entries;
}

// Solved and closed tickets only grow; load them only when the view shows them
function needsDone(params) {
	return sm.DONE.includes(params.queue) || ['any', ...sm.DONE].includes(params.status);
}

// Assigned topics that are no tickets; they only show in the queues of their assignees
async function loadAssignedTopics(uid, entries) {
	const ticketTids = new Set(entries.map(e => e.tid));
	const assigned = await assign.getAssigned(uid);
	return assigned
		.filter(({ tid }) => !ticketTids.has(tid))
		.map(({ tid, score }) => ({ tid, status: TOPIC, statusAt: score }));
}

async function queueFilters(uid, entries) {
	const tids = entries.map(e => e.tid);
	const [unassigned, mine, groups] = await Promise.all([
		db.isSortedSetMembers(keys.unassigned, tids),
		assign.getAssignedTids(uid, { includeGroups: false }),
		assign.getAssignedTids(uid, { includeUser: false }),
	]);
	const mineSet = new Set(mine);
	const groupSet = new Set(groups);
	const unassignedSet = new Set(tids.filter((_, i) => unassigned[i]));
	return {
		all: e => !isTopic(e),
		unassigned: e => !isTopic(e) && unassignedSet.has(e.tid),
		mine: e => mineSet.has(e.tid),
		groups: e => groupSet.has(e.tid),
		solved: e => e.status === 'solved',
		closed: e => e.status === 'closed',
	};
}

function statusMatch(status) {
	if (status === 'active') {
		return e => isTopic(e) || sm.ACTIVE.includes(e.status);
	}
	if (status === 'any') {
		return () => true;
	}
	return e => e.status === status;
}

function buildHref(base, params, overrides) {
	const merged = { ...params, ...overrides };
	const qs = {};
	if (merged.queue !== 'all') qs.queue = merged.queue;
	if (merged.status) qs.status = merged.status;
	if (merged.cid) qs.cid = merged.cid;
	if (merged.q) qs.q = merged.q;
	if (merged.sort !== 'waiting') qs.sort = merged.sort;
	const str = querystring.stringify(qs);
	return `${base}${str ? `?${str}` : ''}`;
}

async function enrich(rows, uid) {
	const tids = rows.map(r => r.tid);
	const [assignees, noteCounts, authors, cats] = await Promise.all([
		assign.getAssignees(tids),
		notes.counts(tids),
		user.getUsersFields(rows.map(r => r.topic.uid), ['uid', 'username', 'userslug', 'picture', 'icon:text', 'icon:bgColor']),
		categories.getCategoriesFields([...new Set(rows.map(r => r.topic.cid))], ['cid', 'name', 'slug', 'bgColor', 'color', 'icon']),
	]);
	const catMap = new Map(cats.filter(Boolean).map(c => [c.cid, c]));
	return rows.map((r, i) => ({
		tid: r.tid,
		title: r.topic.title,
		slug: r.topic.slug,
		status: r.status,
		isTicket: !isTopic(r),
		statusLabel: `ticketding:status.${r.status}`,
		statusIcon: isTopic(r) ? 'fa-comments' : sm.ICONS[r.status],
		statusAtISO: new Date(r.statusAt).toISOString(),
		replies: Math.max(0, (parseInt(r.topic.postcount, 10) || 1) - 1),
		lastposttimeISO: new Date(parseInt(r.topic.lastposttime, 10) || parseInt(r.topic.timestamp, 10) || Date.now()).toISOString(),
		locked: parseInt(r.topic.locked, 10) === 1,
		author: authors[i],
		assignee: assignees[i],
		noteCount: noteCounts[i] || 0,
		category: catMap.get(parseInt(r.topic.cid, 10)) || null,
		isMine: assignees[i] && assignees[i].type === 'user' && parseInt(assignees[i].user.uid, 10) === parseInt(uid, 10),
	}));
}

async function staffView(uid, query) {
	const params = parseParams(query);
	const withDone = needsDone(params);
	let entries = await loadStatuses(withDone ? sm.STATUSES : sm.ACTIVE);
	entries = entries.concat(await loadAssignedTopics(uid, entries));
	const topicData = await topics.getTopicsFields(entries.map(e => e.tid), topicFields);
	entries = entries
		.map((e, i) => ({ ...e, topic: topicData[i] }))
		.filter(e => e.topic && e.topic.tid && !e.topic.deleted);
	const readable = new Set(await privileges.topics.filterTids('topics:read', entries.map(e => e.tid), uid));
	entries = entries.filter(e => readable.has(e.tid));

	const filters = await queueFilters(uid, entries);
	const inCid = e => !params.cid || parseInt(e.topic.cid, 10) === params.cid;
	const scoped = entries.filter(inCid);

	const queueCounts = {};
	for (const queue of QUEUES) {
		const base = scoped.filter(filters[queue]);
		queueCounts[queue] = queue === 'solved' || queue === 'closed' ? base.length : base.filter(statusMatch('active')).length;
	}
	if (!withDone) {
		// Raw set sizes: not narrowed by category or read access
		const [solved, closed] = await db.sortedSetsCard(sm.DONE.map(keys.status));
		Object.assign(queueCounts, { solved, closed });
	}
	const inQueue = scoped.filter(filters[params.queue]);
	const statusCounts = { active: inQueue.filter(statusMatch('active')).length, any: inQueue.length };
	sm.STATUSES.forEach((status) => {
		statusCounts[status] = inQueue.filter(e => e.status === status).length;
	});
	if (!withDone) {
		[...sm.DONE, 'any'].forEach((status) => {
			statusCounts[status] = null;
		});
	}

	let rows = inQueue.filter(statusMatch(params.status));
	if (params.q) {
		const needle = params.q.toLowerCase().replace(/^#/, '');
		rows = rows.filter(e => String(e.tid) === needle || String(e.topic.title).toLowerCase().includes(needle));
	}
	const sorters = {
		waiting: (a, b) => a.statusAt - b.statusAt,
		updated: (a, b) => (b.topic.lastposttime || 0) - (a.topic.lastposttime || 0),
		newest: (a, b) => (b.topic.timestamp || 0) - (a.topic.timestamp || 0),
	};
	rows.sort(sorters[params.sort]);
	const total = rows.length;
	const pageCount = Math.max(1, Math.ceil(total / PER_PAGE));
	const start = (params.page - 1) * PER_PAGE;
	const pageRows = await enrich(rows.slice(start, start + PER_PAGE), uid);

	const conf = await settings.get();
	const cats = await categories.getCategoriesFields(conf.ticketCids, ['cid', 'name']);
	const base = '/tickets';
	const queueLabels = { all: 'queue.all', unassigned: 'queue.unassigned', mine: 'queue.mine', groups: 'queue.groups', solved: 'queue.solved', closed: 'queue.closed' };
	return {
		isStaffView: true,
		params,
		tickets: pageRows,
		total,
		queues: QUEUES.map(queue => ({
			id: queue,
			label: `ticketding:${queueLabels[queue]}`,
			count: queueCounts[queue],
			active: queue === params.queue,
			href: buildHref(base, params, { queue, status: queue === 'solved' || queue === 'closed' ? queue : 'active', page: 1 }),
			separator: queue === 'solved',
		})),
		statusFilters: ['active', ...sm.ACTIVE, ...sm.DONE, 'any'].map(status => ({
			id: status,
			label: `ticketding:filter.${status}`,
			count: statusCounts[status],
			hasCount: statusCounts[status] !== null,
			active: status === params.status,
			href: buildHref(base, params, { status }),
		})),
		categories: cats.filter(Boolean).map(c => ({ cid: c.cid, name: c.name, selected: c.cid === params.cid })),
		sorts: SORTS.map(sort => ({ id: sort, label: `ticketding:sort.${sort}`, selected: sort === params.sort })),
		statuses: sm.STATUSES.map(status => ({ id: status, label: `ticketding:status.${status}` })),
		pagination: pagination.create(params.page, pageCount, { ...query, page: undefined }),
	};
}

async function userView(uid) {
	const tids = await privileges.topics.filterTids(
		'topics:read',
		await db.getSortedSetRevIntersect({ sets: [keys.all, `uid:${uid}:topics`], start: 0, stop: 199 }),
		uid
	);
	const topicData = await topics.getTopicsFields(tids, [...topicFields, 'ticketStatus', 'ticketStatusAt']);
	const order = { waiting: 0, stale: 1, new: 2, open: 3, inprogress: 4, solved: 5, closed: 6 };
	const rows = topicData
		.filter(t => t && t.tid && !t.deleted)
		.map(t => ({
			tid: t.tid,
			title: t.title,
			slug: t.slug,
			status: sm.isValid(t.ticketStatus) ? t.ticketStatus : 'new',
			needsReply: t.ticketStatus === 'waiting' || t.ticketStatus === 'stale',
			lastposttime: parseInt(t.lastposttime, 10) || parseInt(t.timestamp, 10) || 0,
		}))
		.sort((a, b) => (order[a.status] - order[b.status]) || (b.lastposttime - a.lastposttime))
		.map(r => ({
			...r,
			statusLabel: `ticketding:status.${r.status}`,
			statusIcon: sm.ICONS[r.status],
			lastposttimeISO: new Date(r.lastposttime).toISOString(),
		}));
	return { isStaffView: false, tickets: rows, total: rows.length };
}

async function render(req, res) {
	const staff = await permissions.isStaff(req.uid);
	const data = staff ? await staffView(req.uid, req.query) : await userView(req.uid);
	data.title = staff ? '[[ticketding:dashboard.title]]' : '[[ticketding:dashboard.my-tickets]]';
	data.breadcrumbs = helpers.buildBreadcrumbs([{ text: data.title }]);
	data['feeds:disableRSS'] = true;
	res.render('tickets', data);
}

module.exports = { render, staffView, userView, parseParams };
