// Ticket lifecycle against the running forum
import fs from 'node:fs';
import { login, db, check, done, ADMIN_PW, USER_PW, BASE, URLS, STATE_FILE } from './lib.mjs';

const ids = JSON.parse(fs.readFileSync(STATE_FILE));
const admin = await login('admin', ADMIN_PW);
const mara = await login('mara', USER_PW);
const tobi = await login('tobi', USER_PW);
const alex = await login('alex', USER_PW);
const ticket = async tid => (await admin.api('GET', `/plugins/ticketding/tickets/${tid}`)).ticket;
const status = async tid => ((await ticket(tid)) || {}).status || null;
// Reply hooks run after NodeBB has answered the request
const settled = async (tid, want) => {
	let got;
	for (let i = 0; i < 30; i += 1) {
		got = await status(tid);
		if (got === want) {
			break;
		}
		await new Promise(r => setTimeout(r, 100));
	}
	return got;
};

// Import
const runImport = async (source) => {
	const started = await admin.api('POST', `/plugins/ticketding/import/${source}`);
	let state = { status: 'running' };
	for (let i = 0; i < 100 && state.status === 'running'; i += 1) {
		await new Promise(r => setTimeout(r, 100));
		state = (await admin.api('GET', '/plugins/ticketding/import'))[source] || state;
	}
	return { ...state, started: started.started };
};
const q = await runImport('qanda');
check('import qanda runs in the background and finishes', [q.started, q.status, q.total], [true, 'done', 3]);
check('import qanda: 3 imported, 1 solved', [q.imported, q.solved, q.failed], [3, 1, 0]);
check('legacy unsolved question: last post by OP -> new', await status(ids.legacyTid), 'new');
check('legacy solved question -> solved', await status(ids.legacySolvedTid), 'solved');
check('legacy answer pid kept', (await ticket(ids.legacySolvedTid)).answerPid, ids.legacyAnswerPid);
check('Q&A question outside ticket categories becomes a ticket', await status(ids.legacyOutsideTid), 'new');
const q2 = await runImport('qanda');
check('import qanda again skips everything', [q2.imported, q2.skipped], [0, 3]);
const n = await runImport('internalnotes');
check('import internalnotes: 2 notes, 2 open assignments, 1 resolved one cleared', [n.status, n.notes, n.assignments, n.resolvedCleared], ['done', 2, 2, 1]);
check('resolved legacy assignment removed', (await admin.api('GET', `/plugins/ticketding/topics/${ids.legacySolvedTid}/assignee`)).assignee, null);
const legacyNotes = await admin.api('GET', `/plugins/ticketding/topics/${ids.legacyTid}/notes`);
check('legacy note readable', legacyNotes.notes.map(x => x.content), ['Legacy note from internalnotes']);
check('legacy assignment', (await admin.api('GET', `/plugins/ticketding/topics/${ids.legacyTid}/assignee`)).assignee.name, 'alex');

// Assigned topic outside the ticket categories
const assignedTid = ids.assignedTopicTid;
const assignedPage = (await alex.req('GET', `/api/topic/${assignedTid}`)).json;
check('assigned topic is no ticket but staff see assignee and notes', [assignedPage.ticketding, assignedPage.ticketdingStaff.assignee.name, assignedPage.ticketdingStaff.noteCount], [null, 'alex', 1]);
let mineQueue = await alex.api('GET', '/plugins/ticketding/tickets?queue=mine');
const topicRow = mineQueue.tickets.find(x => x.tid === assignedTid);
check('Mine lists the assigned topic as a topic', topicRow && [topicRow.status, topicRow.isTicket], ['topic', false]);
check('Mine leaves out the resolved assignment', mineQueue.tickets.some(x => x.tid === ids.legacySolvedTid), false);
check('All leaves out assigned topics', (await alex.api('GET', '/plugins/ticketding/tickets')).tickets.some(x => x.tid === assignedTid), false);
const topicBulk = await alex.api('POST', '/plugins/ticketding/tickets/bulk', { tids: [assignedTid], action: 'status', value: 'closed' });
check('status change on a topic is refused', topicBulk.results[0].ok, false);
await alex.api('DELETE', `/plugins/ticketding/topics/${assignedTid}/assignee`);
mineQueue = await alex.api('GET', '/plugins/ticketding/tickets?queue=mine');
check('unassigned topic leaves Mine', mineQueue.tickets.some(x => x.tid === assignedTid), false);
const oldAssigned = await fetch(`${BASE}/assigned`, { redirect: 'manual' });
check('/assigned redirects to Mine', (oldAssigned.headers.get('location') || '').endsWith('/tickets?queue=mine'), true);

// Lifecycle
const t = await mara.api('POST', '/topics', { cid: ids.support, title: 'Backup to S3 fails after update', content: 'Nightly backups stop with SignatureDoesNotMatch.' });
check('new topic in Support is a ticket with status new', await settled(t.tid, 'new'), 'new');
const other = await mara.api('POST', '/topics', { cid: ids.general, title: 'Show your dashboards', content: 'Not a support question at all.' });
check('topic in Discussion is no ticket', await ticket(other.tid), null);

await tobi.api('POST', `/topics/${t.tid}`, { content: 'Same here, following.' });
check('reply by another user: no change', await status(t.tid), 'new');
const staffReply = await alex.api('POST', `/topics/${t.tid}`, { content: 'Use the regional endpoint for eu-central-2 please.' });
check('staff reply -> waiting', await settled(t.tid, 'waiting'), 'waiting');
await mara.api('POST', `/topics/${t.tid}`, { content: 'Tried it, still failing.' });
check('author reply -> open', await settled(t.tid, 'open'), 'open');
await alex.api('POST', `/topics/${t.tid}`, { content: 'Can you post the full log?' });
check('staff reply again -> waiting', await settled(t.tid, 'waiting'), 'waiting');
await mara.api('POST', `/topics/${t.tid}`, { content: 'Log attached below.', ticketdingStatus: 'closed' });
check('author reply ignores ticketdingStatus -> open', await settled(t.tid, 'open'), 'open');
await tobi.api('POST', `/topics/${t.tid}`, { content: 'Same log here.', ticketdingStatus: 'closed' });
check('other user reply ignores ticketdingStatus', await settled(t.tid, 'closed'), 'open');
await alex.api('POST', `/topics/${t.tid}`, { content: 'Reproduced, working on it.', ticketdingStatus: 'inprogress' });
check('staff reply with ticketdingStatus replaces the automatic step', await settled(t.tid, 'inprogress'), 'inprogress');
await alex.api('PUT', `/plugins/ticketding/tickets/${t.tid}/status`, { status: 'inprogress' });
check('staff sets in progress', await status(t.tid), 'inprogress');
await alex.api('POST', `/topics/${t.tid}`, { content: 'Looking into the signing code now.' });
await mara.api('POST', `/topics/${t.tid}`, { content: 'Thanks, here is the log.' });
check('replies keep in progress', await status(t.tid), 'inprogress');
const progressView = await alex.api('GET', '/plugins/ticketding/tickets?status=inprogress');
check('in progress filter lists the ticket', progressView.tickets.some(x => x.tid === t.tid), true);
await alex.api('POST', `/topics/${t.tid}`, { content: 'Can you post the full log?' });
await alex.api('PUT', `/plugins/ticketding/tickets/${t.tid}/status`, { status: 'waiting' });

// Answer
let denied = false;
try { await tobi.api('PUT', `/plugins/ticketding/tickets/${t.tid}/answer`, { pid: staffReply.pid }); } catch (err) { denied = err.message.includes(' -> 403 '); }
check('other user cannot accept an answer (403)', denied, true);
await mara.api('PUT', `/plugins/ticketding/tickets/${t.tid}/answer`, { pid: staffReply.pid });
check('author accepts answer -> solved', await status(t.tid), 'solved');
const topicPage = (await mara.req('GET', `/api/topic/${t.tid}`)).json;
check('answer copy injected after first post', topicPage.posts.slice(0, 2).map(p => p.pid), [topicPage.mainPid, staffReply.pid]);
check('status icon in topic data', topicPage.icons.some(i => i.classes.includes('ticketding-status-solved')), true);
const html = await (await fetch(`${BASE}/topic/${t.tid}`)).text();
// Core can add its own ld+json blocks; pick ours. Unparseable JSON counts as missing.
const jsonLd = page => [...page.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
	.map(([, json]) => {
		try { return JSON.parse(json); } catch { return null; }
	})
	.find(data => data && data['@type'] === 'QAPage') || null;
const qa = jsonLd(html);
check('QAPage JSON-LD in page with the accepted answer', [qa && qa['@type'], qa && qa.mainEntity.acceptedAnswer.length], ['QAPage', 1]);
await mara.api('POST', `/topics/${t.tid}`, { content: 'Thanks, works now. One more question though.' });
check('author reply on solved (unlocked) -> open', await settled(t.tid, 'open'), 'open');
check('answer removed on reopen', (await ticket(t.tid)).answerPid, 0);

// Staff tools
await alex.api('PUT', `/plugins/ticketding/topics/${t.tid}/assignee`, { type: 'group', id: 'support-team' });
check('assigned to group', (await alex.api('GET', `/plugins/ticketding/topics/${t.tid}/assignee`)).assignee.name, 'support-team');
await alex.api('POST', `/plugins/ticketding/topics/${t.tid}/notes`, { content: 'Regional endpoint bug, fixed in next release.' });
check('note count', (await alex.api('GET', `/plugins/ticketding/tickets/${t.tid}`)).noteCount, 1);
const mdNote = (await alex.api('POST', `/plugins/ticketding/topics/${t.tid}/notes`, { content: 'See **this** https://example.com/x <script>alert(1)</script>' })).note;
check('note renders markdown, links and strips scripts', [mdNote.contentHtml.includes('<strong>this</strong>'), mdNote.contentHtml.includes('href="https://example.com/x"'), mdNote.contentHtml.includes('<script')], [true, true, false]);
const mdListed = (await alex.api('GET', `/plugins/ticketding/topics/${t.tid}/notes`)).notes.find(x => parseInt(x.noteId, 10) === parseInt(mdNote.noteId, 10));
check('listed note carries contentHtml', mdListed.contentHtml, mdNote.contentHtml);
await alex.api('DELETE', `/plugins/ticketding/topics/${t.tid}/notes/${mdNote.noteId}`);
let forbidden = false;
try { await mara.api('GET', `/plugins/ticketding/topics/${t.tid}/notes`); } catch { forbidden = true; }
check('customer cannot read notes', forbidden, true);
const maraTopic = (await mara.req('GET', `/api/topic/${t.tid}`)).json;
check('customer topic data has no staff fields', [maraTopic.ticketdingIsStaff, maraTopic.ticketdingStaff], [false, undefined]);

// Dashboard
const dash = await alex.api('GET', '/plugins/ticketding/tickets?queue=groups');
check('dashboard: my groups queue has the ticket', dash.tickets.map(x => x.tid), [t.tid]);
const all = await alex.api('GET', '/plugins/ticketding/tickets');
check('dashboard: active tickets', all.tickets.map(x => x.tid).sort(), [ids.legacyTid, ids.legacyOutsideTid, t.tid].sort());
const unassigned = await alex.api('GET', '/plugins/ticketding/tickets?queue=unassigned');
check('dashboard: unassigned queue', unassigned.tickets.map(x => x.tid), [ids.legacyOutsideTid]);
const mine = await mara.api('GET', '/plugins/ticketding/tickets');
check('customer sees own tickets only', [mine.isStaffView, mine.tickets.length], [false, 3]);
const page = await alex.req('GET', '/api/tickets');
check('/tickets page renders for staff', [page.status, page.json.isStaffView], [200, true]);
const guest = await fetch(`${BASE}/tickets`, { redirect: 'manual' });
check('/tickets redirects guests to login', [guest.status, (guest.headers.get('location') || '').includes('login')], [302, true]);
const bulk = await alex.api('POST', '/plugins/ticketding/tickets/bulk', { tids: [ids.legacyTid], action: 'status', value: 'waiting' });
check('bulk status change', [bulk.results[0].ok, await status(ids.legacyTid)], [true, 'waiting']);

// Automation: age the waiting ticket past 7 days, then the stale one past 14 days
await alex.api('POST', `/topics/${t.tid}`, { content: 'Please send the log file.' });
check('waiting before automation', await settled(t.tid, 'waiting'), 'waiting');
const eightDaysAgo = Date.now() - (8 * 86400000);
db(['sortedSetAdd', 'ticketding:status:waiting', eightDaysAgo, t.tid]);
// The hourly job and the ACP button can overlap; with several URLs each run lands on another instance
const runs = await Promise.all([0, 1].map(() => admin.api('POST', '/plugins/ticketding/automation/run')));
check('automation: ticket becomes stale', [runs.some(r => r.stale.includes(t.tid)), await status(t.tid)], [true, 'stale']);
const afterStale = (await admin.req('GET', `/api/topic/${t.tid}`)).json;
check('stale reply posted once by bot user', afterStale.posts.filter(p => p.content.includes('We have not heard back')).length, 1);
db(['sortedSetAdd', 'ticketding:status:stale', Date.now() - (15 * 86400000), t.tid]);
await admin.api('POST', '/plugins/ticketding/automation/run');
check('automation: stale ticket closed and locked', [await status(t.tid), (await admin.req('GET', `/api/topic/${t.tid}`)).json.locked], ['closed', 1]);
await alex.api('PUT', `/plugins/ticketding/tickets/${t.tid}/status`, { status: 'open' });
check('manual reopen unlocks topic locked by plugin', [await status(t.tid), (await admin.req('GET', `/api/topic/${t.tid}`)).json.locked], ['open', 0]);

// Move out and back in
await admin.api('PUT', `/topics/${t.tid}/move`, { cid: ids.general });
check('moved out of Support -> no ticket', await ticket(t.tid), null);
await admin.api('PUT', `/topics/${t.tid}/move`, { cid: ids.support });
check('moved back -> ticket with previous status', await status(t.tid), 'open');

// Events
const events = (await admin.api('GET', `/topics/${t.tid}/events`)).events.map(e => e.type);
check('topic events logged', ['ticketding.status.waiting', 'ticketding.answer', 'ticketding.status.stale', 'ticketding.status.closed'].every(e => events.includes(e)), true);
const assignable = await alex.api('GET', '/plugins/ticketding/assignable-users');
check('global moderators are in the assignable users list', assignable.users.some(u => u.uid === ids.alex), true);

// Read access: a category only admins can read
const hidden = await admin.api('POST', '/categories', { name: 'Staff only' });
const [newModName] = db(['isSortedSetMember', 'groups:createtime', 'global-moderators']);
for (const group of ['registered-users', newModName ? 'global-moderators' : 'Global Moderators', 'guests']) {
	for (const priv of ['groups:read', 'groups:topics:read']) {
		await admin.api('DELETE', `/categories/${hidden.cid}/privileges/${priv}/${encodeURIComponent(group)}`);
	}
}
const secret = await admin.api('POST', '/topics', { cid: hidden.cid, title: 'Internal: pricing change', content: 'Not for customers.' });
const refused = async (fn, status = 403) => {
	try { await fn(); } catch (err) { return err.message.includes(` -> ${status} `); }
	return false;
};
check('customer cannot read ticket data of an unreadable topic', await refused(() => mara.api('GET', `/plugins/ticketding/tickets/${secret.tid}`)), true);
check('staff cannot read notes of an unreadable topic', await refused(() => alex.api('GET', `/plugins/ticketding/topics/${secret.tid}/notes`)), true);
const hiddenBulk = await alex.api('POST', '/plugins/ticketding/tickets/bulk', { tids: [secret.tid], action: 'unassign' });
check('bulk refuses an unreadable topic', [hiddenBulk.results[0].ok, hiddenBulk.results[0].error], [false, '[[error:no-privileges]]']);
check('assigning a user who cannot read the topic is refused', await refused(() => admin.api('PUT', `/plugins/ticketding/topics/${secret.tid}/assignee`, { type: 'user', id: ids.mara }), 400), true);
await admin.api('PUT', `/plugins/ticketding/topics/${secret.tid}/assignee`, { type: 'group', id: 'support-team' });
const [alexFollows] = db(['isSetMember', `tid:${secret.tid}:followers`, ids.alex]);
check('group assignment skips members who cannot read the topic', alexFollows, false);
const followerCount = () => db(['setCount', `tid:${t.tid}:followers`])[0];
const followersBefore = followerCount();
check('assigning registered-users is refused', await refused(() => alex.api('PUT', `/plugins/ticketding/topics/${t.tid}/assignee`, { type: 'group', id: 'registered-users' }), 400), true);
const everyoneBulk = await alex.api('POST', '/plugins/ticketding/tickets/bulk', { tids: [t.tid], action: 'assign', value: { type: 'group', id: 'registered-users' } });
check('bulk assign to registered-users is refused', [everyoneBulk.results[0].ok, everyoneBulk.results[0].error], [false, '[[ticketding:error.group-not-assignable]]']);
check('refused assignment leaves followers and assignee unchanged', [followerCount(), (await alex.api('GET', `/plugins/ticketding/topics/${t.tid}/assignee`)).assignee.name], [followersBefore, 'support-team']);

// Titles are user input
const evil = await mara.api('POST', '/topics', { cid: ids.support, title: '<b>evil</b> [[global:home]]', content: 'Title with HTML and a translation key.' });
await settled(evil.tid, 'new');
const pageHtml = async s => (await s.req('GET', '/tickets')).json;
const staffHtml = await pageHtml(alex);
const ownHtml = await pageHtml(mara);
check('dashboard escapes titles for staff', [staffHtml.includes('<b>evil</b>'), staffHtml.includes('&lt;b&gt;evil&lt;')], [false, true]);
check('my tickets escapes titles', [ownHtml.includes('<b>evil</b>'), ownHtml.includes('&lt;b&gt;evil&lt;')], [false, true]);
// translator.compile leaves an argument alone when the whole argument is a translation key
const keyTitle = await mara.api('POST', '/topics', { cid: ids.support, title: '[[global:home]]', content: 'Title that is a translation key.' });
await settled(keyTitle.tid, 'new');
await alex.api('PUT', `/plugins/ticketding/topics/${keyTitle.tid}/assignee`, { type: 'user', id: ids.mara });
const [notif] = db(['getObject', `notifications:ticketding:assign:${keyTitle.tid}:uid:${ids.mara}`]);
check('notification text escapes translation keys in titles', [notif.bodyShort.includes('[[global:home]]'), notif.bodyShort.includes('&lsqb;&lsqb;global:home&rsqb;&rsqb;')], [false, true]);

// Deleted posts leave the JSON-LD
const ld = await mara.api('POST', '/topics', { cid: ids.support, title: 'Mail delivery stuck in queue', content: 'Outgoing mail stays queued.' });
await settled(ld.tid, 'new');
const ldAnswer = await alex.api('POST', `/topics/${ld.tid}`, { content: 'Answer-with-a-secret-7f3a in the relay settings.' });
const ldVoted = await tobi.api('POST', `/topics/${ld.tid}`, { content: 'Upvoted-reply-with-a-secret-91bc here.' });
await mara.api('PUT', `/posts/${ldVoted.pid}/vote`, { delta: 1 });
await mara.api('PUT', `/plugins/ticketding/tickets/${ld.tid}/answer`, { pid: ldAnswer.pid });
const guestPage = async () => (await fetch(`${BASE}/topic/${ld.tid}`)).text();
const before = await guestPage();
check('JSON-LD has the answer and the top-voted reply', [before.includes('Answer-with-a-secret-7f3a'), before.includes('Upvoted-reply-with-a-secret-91bc')], [true, true]);
await admin.api('DELETE', `/posts/${ldAnswer.pid}/state`);
await admin.api('DELETE', `/posts/${ldVoted.pid}/state`);
const after = await guestPage();
check('deleted posts are not in the page', [after.includes('Answer-with-a-secret-7f3a'), after.includes('Upvoted-reply-with-a-secret-91bc')], [false, false]);
check('deleting the answer reopens the solved ticket', [await settled(ld.tid, 'open'), (await ticket(ld.tid)).answerPid], ['open', 0]);
const evilPage = await (await fetch(`${BASE}/topic/${evil.tid}`)).text();
const evilLd = jsonLd(evilPage);
check('JSON-LD is valid JSON and keeps the raw title', evilLd && evilLd.mainEntity.name, '<b>evil</b> [[global:home]]');
let longNote = false;
try { await alex.api('POST', `/plugins/ticketding/topics/${ld.tid}/notes`, { content: 'x'.repeat(5001) }); } catch (err) { longNote = err.message.includes(' -> 400 '); }
check('notes longer than 5000 characters are refused', longNote, true);

// Accepted answers: one reward per post, none for the topic author's own reply
const REWARD = 'qanda/question.accepted';
db(
	['setAdd', 'conditions:active', REWARD],
	['setAdd', `condition:${REWARD}:rewards`, 'e2e'],
	['setObject', 'rewards:id:e2e', { id: 'e2e', rid: 'e2e/noop', condition: REWARD, conditional: 'greaterorequalthan', value: 1, claimable: 0, disabled: 'false' }],
);
const rw = await mara.api('POST', '/topics', { cid: ids.support, title: 'Reward check for accepted answers', content: 'Which reply helps?' });
await settled(rw.tid, 'new');
const rwReply = await alex.api('POST', `/topics/${rw.tid}`, { content: 'This reply is the answer.' });
const rwOwn = await mara.api('POST', `/topics/${rw.tid}`, { content: 'My own reply.' });
const accepted = uid => parseInt(db(['getObjectField', `user:${uid}`, REWARD])[0], 10) || 0;
const rewarded = uid => db(['sortedSetScore', `uid:${uid}:rewards`, 'e2e'])[0] || 0;
const rwBefore = [accepted(ids.alex), rewarded(ids.alex), accepted(ids.mara), rewarded(ids.mara)];
for (let i = 0; i < 3; i += 1) {
	await mara.api('PUT', `/plugins/ticketding/tickets/${rw.tid}/answer`, { pid: rwReply.pid });
	await mara.api('DELETE', `/plugins/ticketding/tickets/${rw.tid}/answer`);
}
await mara.api('PUT', `/plugins/ticketding/tickets/${rw.tid}/answer`, { pid: rwOwn.pid });
const rwAfter = [accepted(ids.alex), rewarded(ids.alex), accepted(ids.mara), rewarded(ids.mara)];
check('answer author counted and rewarded once, topic author not at all', rwAfter.map((v, i) => v - rwBefore[i]), [1, 1, 0, 0]);

// Dashboard loads solved and closed tickets only when the view shows them
const activeView = await alex.api('GET', '/plugins/ticketding/tickets');
const solvedView = await alex.api('GET', '/plugins/ticketding/tickets?queue=solved');
const anyView = await alex.api('GET', '/plugins/ticketding/tickets?status=any');
const pill = (view, id) => view.statusFilters.find(f => f.id === id);
check('solved queue lists only solved tickets', solvedView.tickets.length > 0 && solvedView.tickets.every(x => x.status === 'solved'), true);
check('solved count in the active view matches the solved queue', activeView.queues.find(q => q.id === 'solved').count, solvedView.total);
check('done status counts are hidden until loaded', [pill(activeView, 'solved').hasCount, pill(activeView, 'any').hasCount, pill(anyView, 'any').hasCount], [false, false, true]);
check('any view includes solved tickets', anyView.tickets.some(x => x.status === 'solved'), true);

// Cluster: a settings change made through one instance reaches the others
if (URLS.length > 1) {
	db(['setObjectField', 'settings:ticketding', 'staleAfterDays', 9], ['cacheDel', 'settings:ticketding']);
	const seen = [];
	for (let i = 0; i < URLS.length; i += 1) {
		seen.push((await admin.req('GET', `/api/topic/${t.tid}`)).json.ticketding.staleAfterDays);
	}
	check('cluster: every instance reads the new setting', seen, URLS.map(() => 9));
	db(['setObjectField', 'settings:ticketding', 'staleAfterDays', 7], ['cacheDel', 'settings:ticketding']);
}
done();
