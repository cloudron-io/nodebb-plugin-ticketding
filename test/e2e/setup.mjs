// Users, categories, and data as the Q&A and internalnotes plugins leave it
import fs from 'node:fs';
import { login, db, ADMIN_PW, USER_PW, STATE_FILE } from './lib.mjs';

const admin = await login('admin', ADMIN_PW);
const mkUser = async username => (await admin.api('POST', '/users', { username, password: USER_PW })).uid;
const ids = {};
ids.mara = await mkUser('mara');
ids.tobi = await mkUser('tobi');
ids.alex = await mkUser('alex');
await admin.api('PUT', `/groups/global-moderators/membership/${ids.alex}`);
await admin.api('POST', '/groups', { name: 'support-team' });
await admin.api('PUT', `/groups/support-team/membership/${ids.alex}`);

ids.support = (await admin.api('POST', '/categories', { name: 'Support', description: 'Every new topic here becomes a ticket.' })).cid;
ids.general = (await admin.api('POST', '/categories', { name: 'Discussion' })).cid;
if (ids.support !== 5) {
	throw new Error(`Support got cid ${ids.support}; run.sh configures cid 5 as ticket category`);
}

const mara = await login('mara', USER_PW);
const legacy = await mara.api('POST', '/topics', { cid: ids.support, title: 'Old Q&A question: backups stopped', content: 'Imported from the Q&A plugin.' });
ids.legacyTid = legacy.tid;
const legacySolved = await mara.api('POST', '/topics', { cid: ids.support, title: 'Old Q&A question that was solved', content: 'This one has an accepted answer.' });
ids.legacySolvedTid = legacySolved.tid;
const tobi = await login('tobi', USER_PW);
const legacyOutside = await tobi.api('POST', '/topics', { cid: ids.general, title: 'Old Q&A question outside Support', content: 'Q&A was on in every category.' });
ids.legacyOutsideTid = legacyOutside.tid;
const assignedTopic = await tobi.api('POST', '/topics', { cid: ids.general, title: 'Feature idea with a staff follow-up', content: 'Not a ticket, but staff assigned it.' });
ids.assignedTopicTid = assignedTopic.tid;
const alex = await login('alex', USER_PW);
const answer = await alex.api('POST', `/topics/${legacySolved.tid}`, { content: 'Restart the app, then it works.' });
ids.legacyAnswerPid = answer.pid;

// NodeBB fires action:topic.save and action:topic.reply without awaiting them; wait for the
// plugin to finish before removing its data again (run.sh restarts NodeBB to drop its cache)
const status = async tid => ((await admin.api('GET', `/plugins/ticketding/tickets/${tid}`)).ticket || {}).status;
const waitFor = async (tid, want) => {
	for (let i = 0; i < 50 && await status(tid) !== want; i += 1) {
		await new Promise(r => setTimeout(r, 100));
	}
};
await waitFor(legacy.tid, 'new');
await waitFor(legacySolved.tid, 'waiting');

const now = Date.now();
const ticketSets = ['ticketding:tids', 'ticketding:unassigned', ...['new', 'open', 'waiting', 'stale', 'solved', 'closed'].map(s => `ticketding:status:${s}`)];
const ticketFields = ['isTicket', 'ticketStatus', 'ticketStatusAt', 'ticketStatusBy', 'ticketCreatedAt', 'ticketFirstResponseAt', 'ticketLastStaffReplyAt'];
db(
	// Make the two topics look like they were created before ticketding was installed
	...[legacy.tid, legacySolved.tid].flatMap(tid => [
		['deleteObjectFields', `topic:${tid}`, ticketFields],
		['sortedSetsRemove', ticketSets, tid],
	]),
	// What nodebb-plugin-question-and-answer leaves in the DB
	['setObject', `topic:${legacy.tid}`, { isQuestion: 1, isSolved: 0 }],
	['sortedSetAdd', 'topics:unsolved', now, legacy.tid],
	['setObject', `topic:${legacySolved.tid}`, { isQuestion: 1, isSolved: 1, solvedPid: answer.pid }],
	['sortedSetAdd', 'topics:solved', now, legacySolved.tid],
	['setObject', `topic:${legacyOutside.tid}`, { isQuestion: 1, isSolved: 0 }],
	['sortedSetAdd', 'topics:unsolved', now, legacyOutside.tid],
	// What nodebb-plugin-internalnotes leaves in the DB
	['setObject', 'internalnote:1', { noteId: 1, tid: legacy.tid, uid: ids.alex, content: 'Legacy note from internalnotes', timestamp: now }],
	['sortedSetAdd', `internalnotes:tid:${legacy.tid}`, now, 1],
	['setObject', 'internalnote:2', { noteId: 2, tid: assignedTopic.tid, uid: ids.alex, content: 'Check with upstream first', timestamp: now }],
	['sortedSetAdd', `internalnotes:tid:${assignedTopic.tid}`, now, 2],
	['setObjectField', 'global', 'nextInternalNoteId', 2],
	['setObject', `topic:${legacy.tid}`, { assignee: ids.alex, assigneeType: 'user', assigneeStatus: 'open' }],
	['sortedSetAdd', `uid:${ids.alex}:assignedTids`, now, legacy.tid],
	['setObject', `topic:${assignedTopic.tid}`, { assignee: ids.alex, assigneeType: 'user', assigneeStatus: 'open' }],
	['sortedSetAdd', `uid:${ids.alex}:assignedTids`, now, assignedTopic.tid],
	['setObject', `topic:${legacySolved.tid}`, { assignee: ids.alex, assigneeType: 'user', assigneeStatus: 'resolved' }],
	['sortedSetAdd', `uid:${ids.alex}:assignedTids`, now, legacySolved.tid],
	// A resolved assignment that an earlier ticketding build imported as active
	['setObject', `topic:${legacySolved.tid}`, { ticketAssignee: ids.alex, ticketAssigneeType: 'user' }],
	['sortedSetAdd', `ticketding:assignee:uid:${ids.alex}`, now, legacySolved.tid],
);

fs.writeFileSync(STATE_FILE, JSON.stringify(ids, null, 2));
console.log(ids);
