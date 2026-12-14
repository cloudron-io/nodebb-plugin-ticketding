'use strict';

// Best-answer injection and QAPage JSON-LD are ported from nodebb-plugin-question-and-answer (BSD-2, see NOTICE)

const nconf = nodebb.require('nconf');

const db = nodebb.require('./src/database');
const posts = nodebb.require('./src/posts');
const topics = nodebb.require('./src/topics');
const user = nodebb.require('./src/user');
const rewards = nodebb.require('./src/rewards');
const privileges = nodebb.require('./src/privileges');
const social = nodebb.require('./src/social');
const plugins = nodebb.require('./src/plugins');

const tickets = require('./tickets');

// Kept from the Q&A plugin so existing reward rules keep counting
const REWARD_CONDITION = 'qanda/question.accepted';

async function accept(tid, pid, uid) {
	pid = parseInt(pid, 10);
	const [post, topic] = await Promise.all([
		posts.getPostFields(pid, ['pid', 'tid', 'uid', 'deleted']),
		topics.getTopicFields(tid, ['tid', 'mainPid', 'isTicket']),
	]);
	if (!post || !post.pid || parseInt(post.tid, 10) !== parseInt(tid, 10) || post.deleted) {
		throw new Error('[[error:invalid-pid]]');
	}
	if (parseInt(topic.mainPid, 10) === pid) {
		throw new Error('[[ticketding:error.main-post-answer]]');
	}
	if (parseInt(topic.isTicket, 10) !== 1) {
		throw new Error('[[ticketding:error.not-a-ticket]]');
	}
	await tickets.setStatus(tid, 'solved', { uid, event: false });
	await db.setObjectField(`topic:${tid}`, 'ticketAnswerPid', pid);
	await topics.events.log(tid, { type: 'ticketding.answer', uid: parseInt(uid, 10) });

	await rewards.checkConditionAndRewardUser({
		uid: post.uid,
		condition: REWARD_CONDITION,
		method: async () => {
			await user.incrementUserFieldBy(post.uid, REWARD_CONDITION, 1);
		},
	});
	plugins.hooks.fire('action:ticketding.answer', { tid, pid, uid, accepted: true });
	return { answerPid: pid };
}

async function unaccept(tid, uid) {
	await db.deleteObjectField(`topic:${tid}`, 'ticketAnswerPid');
	await tickets.setStatus(tid, 'open', { uid });
	plugins.hooks.fire('action:ticketding.answer', { tid, pid: 0, uid, accepted: false });
	return { answerPid: 0 };
}

/** filter:topic.getPosts: show a copy of the accepted answer right after the first post. */
async function injectAnswer(hookData) {
	const answerPid = parseInt(hookData.topic.ticketAnswerPid, 10);
	if (!answerPid || parseInt(hookData.topic.isTicket, 10) !== 1) {
		return hookData;
	}
	const list = hookData.posts;
	const showAnswer = list.length && list[0] && list[0].index === 0;
	if (!showAnswer) {
		list.forEach((p) => {
			if (p && p.pid === answerPid) {
				p.allowDupe = true;
			}
		});
		return hookData;
	}

	const answerIsFirstReply = list.length > 1 && list[1] && list[1].pid === answerPid;
	if (!answerIsFirstReply) {
		const found = list.find(p => p && p.pid === answerPid);
		let copy;
		if (found) {
			copy = { ...found, eventStart: 0, eventEnd: 0 };
		} else {
			copy = await loadPost(hookData, answerPid);
		}
		if (copy) {
			copy.allowDupe = true;
			copy.navigatorIgnore = true;
			copy.ticketdingAnswerCopy = true;
			list.splice(1, 0, copy);
		}
	}
	list.forEach((p) => {
		if (p) {
			p.ticketdingAnswer = p.pid === answerPid;
		}
	});
	return hookData;
}

async function loadPost(hookData, pid) {
	const answers = await posts.getPostsByPids([pid], hookData.uid);
	const [postsData, postSharing] = await Promise.all([
		topics.addPostData(answers, hookData.uid),
		social.getActivePostSharing(),
	]);
	if (!postsData[0]) {
		return null;
	}
	const topicCopy = { ...hookData.topic, posts: postsData, postSharing };
	const topicPrivileges = await privileges.topics.get(hookData.topic.tid, hookData.uid);
	await topics.modifyPostsByPrivilege(topicCopy, topicPrivileges);
	const post = topicCopy.posts[0];
	const [index] = await posts.getPostIndices([post], hookData.uid);
	post.index = index;
	return post;
}

function jsonEscape(value) {
	return String(value || '')
		.replace(/\\/g, '\\\\')
		.replace(/\n/g, '\\n')
		.replace(/"/g, '\\"')
		.replace(/\t/g, '\\t');
}

/** filter:topic.build: QAPage structured data in the page head. */
async function addJsonLd(hookData) {
	const data = hookData.templateData;
	const { tid } = data;
	const uid = hookData.req.uid;
	const topVoted = await posts.getPidsFromSet(`tid:${tid}:posts:votes`, 0, 0, true);
	const answerPid = parseInt(data.ticketAnswerPid, 10) || 0;
	const pids = [data.mainPid, topVoted[0] || 0, answerPid].map(pid => parseInt(pid, 10) || 0);
	// Soft-deleted posts keep their content and stay in tid:<tid>:posts:votes
	const postsData = (await posts.getPostsByPids(pids.filter(Boolean), uid))
		.filter(p => p.pid === pids[0] || !parseInt(p.deleted, 10));
	await topics.addPostData(postsData, uid);
	const byPid = new Map(postsData.map(p => [p.pid, p]));
	postsData.forEach((p) => {
		p.content = jsonEscape(p.content);
	});

	const mainPost = { ...(byPid.get(pids[0]) || {}) };
	// NodeBB 4 has no titleRaw any more; `title` is the raw title and the template escapes it
	mainPost.title = String(data.titleRaw !== undefined ? data.titleRaw : (data.title || ''));
	const suggested = byPid.get(pids[1]);
	const ld = {
		...data,
		mainPost,
		acceptedAnswer: byPid.get(pids[2]) || {},
		suggestedAnswer: suggested && suggested.pid !== pids[0] ? suggested : {},
		answerCount: Math.max(0, (data.postcount || 1) - 1),
		topicURL: `${nconf.get('url')}/topic/${data.slug}`,
	};
	// renderAsync writes the whole translation dictionary into the object it gets; render a copy
	const html = await hookData.req.app.renderAsync('partials/ticketding/topic-jsonld', ld);
	hookData.res.locals.postHeader = (hookData.res.locals.postHeader || '') + html;
	return hookData;
}

module.exports = { accept, unaccept, injectAnswer, addJsonLd, REWARD_CONDITION };
