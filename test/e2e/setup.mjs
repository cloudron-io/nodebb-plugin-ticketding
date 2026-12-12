// Users, categories, and data as the Q&A and internalnotes plugins leave it
import fs from 'node:fs';
import { login, redis, ADMIN_PW, USER_PW, STATE_FILE } from './lib.mjs';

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
const alex = await login('alex', USER_PW);
const answer = await alex.api('POST', `/topics/${legacySolved.tid}`, { content: 'Restart the app, then it works.' });
ids.legacyAnswerPid = answer.pid;

// NodeBB fires action:topic.save and action:topic.reply without awaiting them; wait for the
// plugin to finish before removing its data again (run.sh restarts NodeBB to drop its cache)
const waitFor = async (fn) => {
	for (let i = 0; i < 50 && !fn(); i += 1) {
		await new Promise(r => setTimeout(r, 100));
	}
};
await waitFor(() => redis('HGET', `topic:${legacy.tid}`, 'ticketStatus') === 'new');
await waitFor(() => redis('HGET', `topic:${legacySolved.tid}`, 'ticketStatus') === 'waiting');

// Make the two topics look like they were created before ticketding was installed
for (const tid of [legacy.tid, legacySolved.tid]) {
	redis('HDEL', `topic:${tid}`, 'isTicket', 'ticketStatus', 'ticketStatusAt', 'ticketStatusBy', 'ticketCreatedAt', 'ticketFirstResponseAt', 'ticketLastStaffReplyAt');
	for (const key of ['ticketding:tids', 'ticketding:unassigned', ...['new', 'open', 'waiting', 'stale', 'solved', 'closed'].map(s => `ticketding:status:${s}`)]) {
		redis('ZREM', key, tid);
	}
}

// What nodebb-plugin-question-and-answer leaves in the DB
redis('HSET', `topic:${legacy.tid}`, 'isQuestion', 1, 'isSolved', 0);
redis('ZADD', 'topics:unsolved', Date.now(), legacy.tid);
redis('HSET', `topic:${legacySolved.tid}`, 'isQuestion', 1, 'isSolved', 1, 'solvedPid', answer.pid);
redis('ZADD', 'topics:solved', Date.now(), legacySolved.tid);
// What nodebb-plugin-internalnotes leaves in the DB
redis('HSET', 'internalnote:1', 'noteId', 1, 'tid', legacy.tid, 'uid', ids.alex, 'content', 'Legacy note from internalnotes', 'timestamp', Date.now());
redis('ZADD', `internalnotes:tid:${legacy.tid}`, Date.now(), 1);
redis('HSET', 'global', 'nextInternalNoteId', 1);
redis('HSET', `topic:${legacy.tid}`, 'assignee', ids.alex, 'assigneeType', 'user', 'assigneeStatus', 'open');
redis('ZADD', `uid:${ids.alex}:assignedTids`, Date.now(), legacy.tid);

fs.writeFileSync(STATE_FILE, JSON.stringify(ids, null, 2));
console.log(ids);
