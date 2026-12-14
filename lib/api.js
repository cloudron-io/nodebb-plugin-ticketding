'use strict';

const user = nodebb.require('./src/user');
const topics = nodebb.require('./src/topics');
const privileges = nodebb.require('./src/privileges');
const routeHelpers = nodebb.require('./src/routes/helpers');

const permissions = require('./permissions');
const tickets = require('./tickets');
const assign = require('./assign');
const notes = require('./notes');
const answer = require('./answer');
const dashboard = require('./dashboard');
const automation = require('./automation');
const migrate = require('./migrate');
const sm = require('./status-machine');

const BULK_LIMIT = 100;
const NOTE_MAX_LENGTH = 5000;

module.exports = function ({ router, middleware, helpers }) {
	const reply = fn => async (req, res) => {
		try {
			helpers.formatApiResponse(200, res, await fn(req));
		} catch (err) {
			helpers.formatApiResponse(400, res, err);
		}
	};
	const ensureStaff = async (req, res, next) => {
		if (!await permissions.isStaff(req.uid)) {
			return helpers.formatApiResponse(403, res, new Error('[[error:no-privileges]]'));
		}
		next();
	};
	const ensureAdmin = async (req, res, next) => {
		if (!await user.isAdministrator(req.uid)) {
			return helpers.formatApiResponse(403, res, new Error('[[error:no-privileges]]'));
		}
		next();
	};
	const ensureTopic = async (req, res, next) => {
		if (!await topics.exists(req.params.tid)) {
			return helpers.formatApiResponse(404, res, new Error('[[error:no-topic]]'));
		}
		const [readable] = await privileges.topics.filterTids('topics:read', [req.params.tid], req.uid);
		if (!readable) {
			return helpers.formatApiResponse(403, res, new Error('[[error:no-privileges]]'));
		}
		next();
	};
	const loggedIn = middleware.ensureLoggedIn;
	const staff = [loggedIn, ensureStaff];
	const staffTopic = [loggedIn, ensureStaff, ensureTopic];
	const route = (method, path, mw, fn) => routeHelpers.setupApiRoute(router, method, `/ticketding${path}`, mw, reply(fn));

	// Static paths before /:tid paths
	route('get', '/tickets', [loggedIn], async (req) => {
		if (await permissions.isStaff(req.uid)) {
			return await dashboard.staffView(req.uid, req.query);
		}
		return await dashboard.userView(req.uid);
	});

	route('post', '/tickets/bulk', staff, async (req) => {
		const { action, value } = req.body;
		const requested = (Array.isArray(req.body.tids) ? req.body.tids : [])
			.map(tid => parseInt(tid, 10))
			.filter(tid => tid > 0)
			.slice(0, BULK_LIMIT);
		if (!requested.length) {
			throw new Error('[[error:invalid-data]]');
		}
		const readable = new Set((await privileges.topics.filterTids('topics:read', requested, req.uid)).map(Number));
		const results = [];
		for (const tid of requested) {
			try {
				if (!readable.has(tid)) {
					throw new Error('[[error:no-privileges]]');
				}
				if (action === 'status') {
					await tickets.setStatus(tid, value, { uid: req.uid });
				} else if (action === 'assign') {
					await assign.assign(tid, value && value.type, value && value.id, req.uid);
				} else if (action === 'unassign') {
					await assign.unassign(tid);
				} else {
					throw new Error('[[error:invalid-data]]');
				}
				results.push({ tid, ok: true });
			} catch (err) {
				results.push({ tid, ok: false, error: err.message });
			}
		}
		return { results };
	});

	route('get', '/assignable-users', staff, async () => ({ users: await assign.getAssignableUsers() }));

	route('get', '/groups/search', staff, async (req) => {
		const query = String(req.query.query || '').trim();
		return { groups: query ? await assign.searchGroups(query) : [] };
	});

	route('post', '/automation/run', [loggedIn, ensureAdmin], async () => await automation.tick({ force: true }));

	route('get', '/import', [loggedIn, ensureAdmin], async () => await migrate.getState());

	route('post', '/import/:source', [loggedIn, ensureAdmin], async req => await migrate.start(req.params.source));

	route('get', '/tickets/:tid', [loggedIn, ensureTopic], async (req) => {
		const isStaff = await permissions.isStaff(req.uid);
		const ticket = await tickets.getTicket(req.params.tid);
		const result = { ticket, isStaff };
		if (isStaff) {
			result.assignee = await assign.getAssignee(req.params.tid);
			[result.noteCount] = await notes.counts([req.params.tid]);
		}
		return result;
	});

	route('put', '/tickets/:tid/status', staffTopic, async (req) => {
		if (!sm.isValid(req.body.status)) {
			throw new Error('[[error:invalid-data]]');
		}
		await tickets.setStatus(req.params.tid, req.body.status, { uid: req.uid });
		return { ticket: await tickets.getTicket(req.params.tid) };
	});

	route('put', '/tickets/:tid/convert', staffTopic, async (req) => {
		const enable = req.body.isTicket === true || req.body.isTicket === 'true' || parseInt(req.body.isTicket, 10) === 1;
		if (enable) {
			await tickets.makeTicket(req.params.tid, { uid: req.uid });
		} else {
			await tickets.unticket(req.params.tid, { uid: req.uid });
		}
		return { ticket: await tickets.getTicket(req.params.tid) };
	});

	route('put', '/tickets/:tid/answer', [loggedIn, ensureTopic], async (req) => {
		if (!await permissions.canAccept(req.uid, req.params.tid)) {
			throw new Error('[[error:no-privileges]]');
		}
		return await answer.accept(req.params.tid, req.body.pid, req.uid);
	});

	route('delete', '/tickets/:tid/answer', [loggedIn, ensureTopic], async (req) => {
		if (!await permissions.canAccept(req.uid, req.params.tid)) {
			throw new Error('[[error:no-privileges]]');
		}
		return await answer.unaccept(req.params.tid, req.uid);
	});

	route('get', '/topics/:tid/assignee', staffTopic, async req => ({ assignee: await assign.getAssignee(req.params.tid) }));

	route('put', '/topics/:tid/assignee', staffTopic, async (req) => {
		const { type, id } = req.body;
		if (!type || !id) {
			throw new Error('[[error:invalid-data]]');
		}
		return { assignee: await assign.assign(req.params.tid, type, id, req.uid) };
	});

	route('delete', '/topics/:tid/assignee', staffTopic, async (req) => {
		await assign.unassign(req.params.tid);
		return { assignee: null };
	});

	route('get', '/topics/:tid/notes', staffTopic, async req => ({ notes: await notes.list(req.params.tid) }));

	route('post', '/topics/:tid/notes', staffTopic, async (req) => {
		const content = String(req.body.content || '').trim();
		if (!content) {
			throw new Error('[[error:invalid-data]]');
		}
		if (content.length > NOTE_MAX_LENGTH) {
			throw new Error(`[[error:content-too-long, ${NOTE_MAX_LENGTH}]]`);
		}
		return { note: await notes.create(req.params.tid, req.uid, content) };
	});

	route('delete', '/topics/:tid/notes/:noteId', staffTopic, async (req) => {
		await notes.remove(req.params.tid, req.params.noteId);
		return {};
	});
};
