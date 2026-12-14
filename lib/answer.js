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

const keys = require('./keys');
const tickets = require('./tickets');

// Kept from the Q&A plugin so existing reward rules keep counting
const REWARD_CONDITION = 'qanda/question.accepted';

/**
 * Counts each accepted post once, never for the topic author's own reply. core calls `method`
 * once per reward rule and compares its return value with the rule, so it returns the count.
 */
async function rewardAnswer(post, topic) {
	if (parseInt(post.uid, 10) === parseInt(topic.uid, 10)) {
		return;
	}
	if (await db.incrObjectField(keys.rewarded, String(post.pid)) !== 1) {
		return;
	}
	const count = await user.incrementUserFieldBy(post.uid, REWARD_CONDITION, 1);
	await rewards.checkConditionAndRewardUser({
		uid: post.uid,
		condition: REWARD_CONDITION,
		method: async () => count,
	});
}

async function accept(tid, pid, uid) {
	pid = parseInt(pid, 10);
	const [post, topic] = await Promise.all([
		posts.getPostFields(pid, ['pid', 'tid', 'uid', 'deleted']),
		topics.getTopicFields(tid, ['tid', 'uid', 'mainPid', 'isTicket']),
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

	await rewardAnswer(post, topic);
	plugins.hooks.fire('action:ticketding.answer', { tid, pid, uid, accepted: true });
	return { answerPid: pid };
}

async function unaccept(tid, uid) {
	await db.deleteObjectField(`topic:${tid}`, 'ticketAnswerPid');
	await tickets.setStatus(tid, 'open', { uid });
	plugins.hooks.fire('action:ticketding.answer', { tid, pid: 0, uid, accepted: false });
	return { answerPid: 0 };
}

/** action:post.delete / action:posts.purge: a deleted answer no longer solves the ticket. */
async function onPostsRemoved(postsData, uid) {
	for (const post of (postsData || []).filter(p => p && p.tid)) {
		const topic = await topics.getTopicFields(post.tid, ['tid', 'isTicket', 'ticketStatus', 'ticketAnswerPid']);
		if (!topic || !topic.tid || parseInt(topic.ticketAnswerPid, 10) !== parseInt(post.pid, 10)) {
			continue;
		}
		await db.deleteObjectField(`topic:${post.tid}`, 'ticketAnswerPid');
		if (parseInt(topic.isTicket, 10) === 1 && topic.ticketStatus === 'solved') {
			await tickets.setStatus(post.tid, 'open', { uid });
		}
		plugins.hooks.fire('action:ticketding.answer', { tid: post.tid, pid: 0, uid, accepted: false });
	}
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

// JSON in a <script> element: escape what could end it or start markup, and [[ so the
// page translator leaves it alone (the output has no nested arrays, so [[ is always in a string)
function scriptJson(value) {
	return JSON.stringify(value)
		.replace(/\[\[/g, '\\u005b\\u005b')
		.replace(/</g, '\\u003c')
		.replace(/>/g, '\\u003e')
		.replace(/&/g, '\\u0026')
		.replace(/\u2028/g, '\\u2028')
		.replace(/\u2029/g, '\\u2029');
}

function ldAnswer(post, baseUrl) {
	return {
		'@type': 'Answer',
		text: String(post.content || ''),
		dateCreated: post.timestampISO,
		url: `${baseUrl}/post/${post.pid}`,
		author: ldPerson(post.user, baseUrl),
		upvoteCount: parseInt(post.votes, 10) || 0,
	};
}

function ldPerson(userData, baseUrl) {
	return {
		'@type': 'Person',
		name: String((userData && userData.username) || ''),
		url: `${baseUrl}/user/${(userData && userData.userslug) || ''}`,
	};
}

/** filter:topic.build: QAPage structured data in the page head. */
async function addJsonLd(hookData) {
	const data = hookData.templateData;
	const { tid } = data;
	const uid = hookData.req.uid;
	const baseUrl = nconf.get('url');
	const topVoted = await posts.getPidsFromSet(`tid:${tid}:posts:votes`, 0, 0, true);
	const answerPid = parseInt(data.ticketAnswerPid, 10) || 0;
	const pids = [data.mainPid, topVoted[0] || 0, answerPid].map(pid => parseInt(pid, 10) || 0);
	// Soft-deleted posts keep their content and stay in tid:<tid>:posts:votes
	const postsData = (await posts.getPostsByPids(pids.filter(Boolean), uid))
		.filter(p => p.pid === pids[0] || !parseInt(p.deleted, 10));
	await topics.addPostData(postsData, uid);
	const byPid = new Map(postsData.map(p => [p.pid, p]));

	const mainPost = byPid.get(pids[0]) || {};
	const accepted = byPid.get(pids[2]);
	const suggested = byPid.get(pids[1]);
	const ld = {
		'@context': 'https://schema.org',
		'@type': 'QAPage',
		mainEntity: {
			'@type': 'Question',
			// NodeBB 4 stores the title unescaped
			name: String(data.title || ''),
			text: String(mainPost.content || ''),
			url: `${baseUrl}/topic/${data.slug}`,
			answerCount: Math.max(0, (data.postcount || 1) - 1),
			upvoteCount: parseInt(data.votes, 10) || 0,
			dateCreated: data.timestampISO,
			author: ldPerson(mainPost.user, baseUrl),
			acceptedAnswer: accepted ? [ldAnswer(accepted, baseUrl)] : [],
			suggestedAnswer: suggested && suggested.pid !== pids[0] ? [ldAnswer(suggested, baseUrl)] : [],
		},
	};
	const html = `<script type="application/ld+json">${scriptJson(ld)}</script>`;
	hookData.res.locals.postHeader = (hookData.res.locals.postHeader || '') + html;
	return hookData;
}

module.exports = { accept, unaccept, onPostsRemoved, injectAnswer, addJsonLd, REWARD_CONDITION };
