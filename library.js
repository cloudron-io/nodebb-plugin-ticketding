'use strict';

const winston = nodebb.require('winston');

const meta = nodebb.require('./src/meta');
const topics = nodebb.require('./src/topics');
const categories = nodebb.require('./src/categories');
const routeHelpers = nodebb.require('./src/routes/helpers');
const controllerHelpers = nodebb.require('./src/controllers/helpers');

const settings = require('./lib/settings');
const permissions = require('./lib/permissions');
const tickets = require('./lib/tickets');
const assign = require('./lib/assign');
const notes = require('./lib/notes');
const answer = require('./lib/answer');
const automation = require('./lib/automation');
const dashboard = require('./lib/dashboard');
const sm = require('./lib/status-machine');

const plugin = module.exports;

const STATUS_ICONS = sm.ICONS;

plugin.init = async ({ router, middleware }) => {
	await meta.settings.setOnEmpty(settings.HASH, settings.DEFAULTS);
	routeHelpers.setupAdminPageRoute(router, '/admin/plugins/ticketding', renderAdmin);
	routeHelpers.setupPageRoute(router, '/tickets', [middleware.ensureLoggedIn], dashboard.render);
	// Old links of the Q&A and internalnotes plugins
	routeHelpers.setupPageRoute(router, '/unsolved', [], (req, res) => controllerHelpers.redirect(res, '/tickets?status=active'));
	routeHelpers.setupPageRoute(router, '/solved', [], (req, res) => controllerHelpers.redirect(res, '/tickets?queue=solved'));
	routeHelpers.setupPageRoute(router, '/assigned', [], (req, res) => controllerHelpers.redirect(res, '/tickets?queue=mine'));

	const cron = nodebb.require('./src/cron');
	await cron.addJob({
		name: 'ticketding:automation',
		cronTime: '0 * * * *',
		onTick: () => automation.tick(),
	});
};

plugin.addRoutes = async (params) => {
	require('./lib/api')(params);
};

async function renderAdmin(req, res) {
	const cids = await categories.getAllCidsFromSet('categories:cid');
	const data = await categories.getCategoriesFields(cids, ['cid', 'name', 'parentCid', 'icon', 'bgColor', 'color']);
	const flat = [];
	(function walk(list, depth) {
		(list || []).forEach((c) => {
			flat.push({ cid: c.cid, name: c.name, depth, indent: depth * 24 });
			walk(c.children, depth + 1);
		});
	}(categories.getTree(data), 0));
	res.render('admin/plugins/ticketding', { title: 'Ticketding', categories: flat });
}

plugin.addAdminNavigation = (header) => {
	header.plugins.push({ route: '/plugins/ticketding', icon: 'fa-ticket', name: 'Ticketding' });
	return header;
};

plugin.addNavigation = menu => menu.concat([{
	route: '/tickets',
	title: '[[ticketding:menu.tickets]]',
	iconClass: 'fa-ticket',
	textClass: 'visible-xs-inline',
	text: '[[ticketding:menu.tickets]]',
}]);

function statusIcon(status) {
	return {
		icon: STATUS_ICONS[status] || 'fa-inbox',
		label: `[[ticketding:status.${status}]]`,
		classes: `ticketding-status ticketding-status-${status}`,
	};
}

function isTicketTopic(topic) {
	return topic && parseInt(topic.isTicket, 10) === 1 && sm.isValid(topic.ticketStatus);
}

async function showBadges(uid) {
	if (parseInt(uid, 10) > 0) {
		return true;
	}
	return (await settings.get()).badgeForGuests;
}

plugin.onTopicsGet = async (data) => {
	if (!data || !Array.isArray(data.topics) || !data.topics.length) {
		return data;
	}
	const list = data.topics.filter(Boolean);
	if (await showBadges(data.uid)) {
		list.filter(isTicketTopic).forEach((topic) => {
			topic.icons = topic.icons || [];
			topic.icons.unshift(statusIcon(topic.ticketStatus));
		});
	}
	if (await permissions.isStaff(data.uid)) {
		const tids = list.map(t => t.tid);
		const [assignees, noteCounts] = await Promise.all([assign.getAssignees(tids), notes.counts(tids)]);
		list.forEach((topic, i) => {
			topic.ticketdingStaff = { assignee: assignees[i], noteCount: noteCounts[i] || 0 };
		});
	}
	return data;
};

plugin.onTopicBuild = async (hookData) => {
	const data = hookData.templateData;
	const uid = hookData.req.uid;
	const isStaff = await permissions.isStaff(uid);
	data.ticketdingIsStaff = isStaff;
	if (isStaff) {
		const [assignee, [noteCount]] = await Promise.all([assign.getAssignee(data.tid), notes.counts([data.tid])]);
		data.ticketdingStaff = { assignee, noteCount: noteCount || 0 };
	}
	if (!isTicketTopic(data)) {
		data.ticketding = null;
		return hookData;
	}
	const [conf, canAccept] = await Promise.all([settings.get(), permissions.canAccept(uid, data.tid)]);
	data.ticketding = {
		...tickets.toTicket(data),
		canAccept,
		staleAfterDays: conf.staleAfterDays,
		closeAfterDays: conf.closeAfterDays,
	};
	if (await showBadges(uid)) {
		data.icons = data.icons || [];
		data.icons.unshift(statusIcon(data.ticketStatus));
	}
	try {
		await answer.addJsonLd(hookData);
	} catch (err) {
		winston.warn(`[ticketding] JSON-LD for topic ${data.tid} failed: ${err.message}`);
	}
	return hookData;
};

plugin.onTopicGetPosts = async hookData => await answer.injectAnswer(hookData);

plugin.addThreadTools = async (hookData) => {
	if (!await permissions.isStaff(hookData.uid)) {
		return hookData;
	}
	const ticket = parseInt(hookData.topic.isTicket, 10) === 1;
	hookData.tools.push(
		{ class: 'ticketding-open-notes', title: '[[ticketding:tool.notes]]', icon: 'fa-note-sticky' },
		{ class: 'ticketding-open-assign', title: '[[ticketding:tool.assign]]', icon: 'fa-user-plus' },
		ticket ?
			{ class: 'ticketding-convert', title: '[[ticketding:tool.unticket]]', icon: 'fa-comments' } :
			{ class: 'ticketding-convert', title: '[[ticketding:tool.make-ticket]]', icon: 'fa-ticket' }
	);
	return hookData;
};

plugin.addPostTools = async (hookData) => {
	const topic = await topics.getTopicDataByPid(hookData.pid);
	if (!isTicketTopic(topic) || parseInt(hookData.pid, 10) === parseInt(topic.mainPid, 10)) {
		return hookData;
	}
	if (!await permissions.canAccept(hookData.uid, topic.tid)) {
		return hookData;
	}
	const isAnswer = parseInt(topic.ticketAnswerPid, 10) === parseInt(hookData.pid, 10);
	hookData.tools.push(isAnswer ?
		{ action: 'ticketding/unaccept', html: '[[ticketding:post.unaccept]]', icon: 'fa-xmark' } :
		{ action: 'ticketding/accept', html: '[[ticketding:post.accept]]', icon: 'fa-check' });
	return hookData;
};

plugin.onPostSummaries = async (hookData) => {
	const tids = hookData.posts.map(p => p && p.tid);
	const topicData = await topics.getTopicsFields(tids, ['isTicket', 'ticketStatus']);
	hookData.posts.forEach((p, i) => {
		if (p && p.topic && isTicketTopic(topicData[i])) {
			p.topic.ticketStatus = topicData[i].ticketStatus;
		}
	});
	return hookData;
};

plugin.registerTopicEvents = async ({ types }) => {
	const simple = (icon, key) => ({
		icon,
		translation: async (event, language) => topics.events.translateSimple(event, language, `ticketding:event.${key}`),
	});
	sm.STATUSES.forEach((status) => {
		types[`ticketding.status.${status}`] = simple(STATUS_ICONS[status], `status-${status}`);
	});
	types['ticketding.opened'] = simple('fa-ticket', 'opened');
	types['ticketding.unticket'] = simple('fa-comments', 'unticket');
	types['ticketding.answer'] = simple('fa-check', 'answer');
	// History written by nodebb-plugin-question-and-answer before the migration
	types['qanda.as_question'] = simple('fa-question', 'qanda-as-question');
	types['qanda.make_normal'] = simple('fa-question', 'qanda-make-normal');
	types['qanda.solved'] = simple('fa-check', 'qanda-solved');
	types['qanda.unsolved'] = simple('fa-question', 'qanda-unsolved');
	return { types };
};

plugin.registerNotificationTypes = async (data) => {
	// Ids kept from nodebb-plugin-internalnotes so users keep their notification preferences
	['notificationType_topic-assign', 'notificationType_topic-assign-stale', 'notificationType_internalnotes-note', 'notificationType_ticketding-status']
		.forEach((type) => {
			if (!data.types.includes(type)) {
				data.types.push(type);
			}
		});
	return data;
};

plugin.getRewardConditions = async (conditions) => {
	if (!conditions.some(c => c.condition === answer.REWARD_CONDITION)) {
		conditions.push({ name: 'Times answers accepted', condition: answer.REWARD_CONDITION });
	}
	return conditions;
};

// Action hooks: log and swallow so a ticket bookkeeping error never breaks posting
const safe = (name, fn) => async (data) => {
	try {
		await fn(data);
	} catch (err) {
		winston.error(`[ticketding] ${name}: ${err.stack}`);
	}
};
plugin.onTopicSave = safe('topic.save', automation.onTopicSave);
plugin.onTopicReply = safe('topic.reply', automation.onReply);
plugin.onTopicMove = safe('topic.move', automation.onTopicMove);
plugin.onTopicsPurge = safe('topics.purge', automation.onTopicsPurge);
plugin.onPostDelete = safe('post.delete', ({ post, uid }) => answer.onPostsRemoved([post], uid));
plugin.onPostsPurge = safe('posts.purge', ({ posts, uid }) => answer.onPostsRemoved(posts, uid));
