// Ticket lifecycle against the running forum
import fs from 'node:fs';
import { login, redis, check, done, ADMIN_PW, USER_PW, BASE, STATE_FILE } from './lib.mjs';

const ids = JSON.parse(fs.readFileSync(STATE_FILE));
const admin = await login('admin', ADMIN_PW);
const mara = await login('mara', USER_PW);
const tobi = await login('tobi', USER_PW);
const alex = await login('alex', USER_PW);
const ticket = async tid => (await admin.api('GET', `/plugins/ticketding/tickets/${tid}`)).ticket;
const status = async tid => ((await ticket(tid)) || {}).status || null;

// Import
const q = await admin.api('POST', '/plugins/ticketding/import/qanda');
check('import qanda: 2 imported, 1 solved', [q.imported, q.solved], [2, 1]);
check('legacy unsolved question: last post by OP -> new', await status(ids.legacyTid), 'new');
check('legacy solved question -> solved', await status(ids.legacySolvedTid), 'solved');
check('legacy answer pid kept', (await ticket(ids.legacySolvedTid)).answerPid, ids.legacyAnswerPid);
const q2 = await admin.api('POST', '/plugins/ticketding/import/qanda');
check('import qanda again skips everything', [q2.imported, q2.skipped], [0, 2]);
const n = await admin.api('POST', '/plugins/ticketding/import/internalnotes');
check('import internalnotes: 1 note, 1 assignment', [n.notes, n.assignments], [1, 1]);
const legacyNotes = await admin.api('GET', `/plugins/ticketding/topics/${ids.legacyTid}/notes`);
check('legacy note readable', legacyNotes.notes.map(x => x.content), ['Legacy note from internalnotes']);
check('legacy assignment', (await admin.api('GET', `/plugins/ticketding/topics/${ids.legacyTid}/assignee`)).assignee.name, 'alex');

// Lifecycle
const t = await mara.api('POST', '/topics', { cid: ids.support, title: 'Backup to S3 fails after update', content: 'Nightly backups stop with SignatureDoesNotMatch.' });
check('new topic in Support is a ticket with status new', await status(t.tid), 'new');
const other = await mara.api('POST', '/topics', { cid: ids.general, title: 'Show your dashboards', content: 'Not a support question at all.' });
check('topic in Discussion is no ticket', await ticket(other.tid), null);

await tobi.api('POST', `/topics/${t.tid}`, { content: 'Same here, following.' });
check('reply by another user: no change', await status(t.tid), 'new');
const staffReply = await alex.api('POST', `/topics/${t.tid}`, { content: 'Use the regional endpoint for eu-central-2 please.' });
check('staff reply -> waiting', await status(t.tid), 'waiting');
await mara.api('POST', `/topics/${t.tid}`, { content: 'Tried it, still failing.' });
check('author reply -> open', await status(t.tid), 'open');
await alex.api('POST', `/topics/${t.tid}`, { content: 'Can you post the full log?' });
check('staff reply again -> waiting', await status(t.tid), 'waiting');

// Answer
let denied = false;
try { await tobi.api('PUT', `/plugins/ticketding/tickets/${t.tid}/answer`, { pid: staffReply.pid }); } catch { denied = true; }
check('other user cannot accept an answer', denied, true);
await mara.api('PUT', `/plugins/ticketding/tickets/${t.tid}/answer`, { pid: staffReply.pid });
check('author accepts answer -> solved', await status(t.tid), 'solved');
const topicPage = (await mara.req('GET', `/api/topic/${t.tid}`)).json;
check('answer copy injected after first post', topicPage.posts.slice(0, 2).map(p => p.pid), [topicPage.mainPid, staffReply.pid]);
check('status icon in topic data', topicPage.icons.some(i => i.classes.includes('ticketding-status-solved')), true);
const html = await (await fetch(`${BASE}/topic/${t.tid}`)).text();
check('QAPage JSON-LD in page', html.includes('"@type": "QAPage"') && html.includes('"acceptedAnswer"'), true);
await mara.api('POST', `/topics/${t.tid}`, { content: 'Thanks, works now. One more question though.' });
check('author reply on solved (unlocked) -> open', await status(t.tid), 'open');
check('answer removed on reopen', (await ticket(t.tid)).answerPid, 0);

// Staff tools
await alex.api('PUT', `/plugins/ticketding/topics/${t.tid}/assignee`, { type: 'group', id: 'support-team' });
check('assigned to group', (await alex.api('GET', `/plugins/ticketding/topics/${t.tid}/assignee`)).assignee.name, 'support-team');
await alex.api('POST', `/plugins/ticketding/topics/${t.tid}/notes`, { content: 'Regional endpoint bug, fixed in next release.' });
check('note count', (await alex.api('GET', `/plugins/ticketding/tickets/${t.tid}`)).noteCount, 1);
let forbidden = false;
try { await mara.api('GET', `/plugins/ticketding/topics/${t.tid}/notes`); } catch { forbidden = true; }
check('customer cannot read notes', forbidden, true);
const maraTopic = (await mara.req('GET', `/api/topic/${t.tid}`)).json;
check('customer topic data has no staff fields', [maraTopic.ticketdingIsStaff, maraTopic.ticketdingStaff], [false, undefined]);

// Dashboard
const dash = await alex.api('GET', '/plugins/ticketding/tickets?queue=groups');
check('dashboard: my groups queue has the ticket', dash.tickets.map(x => x.tid), [t.tid]);
const all = await alex.api('GET', '/plugins/ticketding/tickets');
check('dashboard: active tickets', all.tickets.map(x => x.tid).sort(), [ids.legacyTid, t.tid].sort());
const unassigned = await alex.api('GET', '/plugins/ticketding/tickets?queue=unassigned');
check('dashboard: unassigned queue', unassigned.tickets.map(x => x.tid), []);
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
check('waiting before automation', await status(t.tid), 'waiting');
const eightDaysAgo = Date.now() - (8 * 86400000);
redis('ZADD', 'ticketding:status:waiting', eightDaysAgo, t.tid);
let run = await admin.api('POST', '/plugins/ticketding/automation/run');
check('automation: ticket becomes stale', [run.stale.includes(t.tid), await status(t.tid)], [true, 'stale']);
const afterStale = (await admin.req('GET', `/api/topic/${t.tid}`)).json;
check('stale reply posted by bot user', afterStale.posts.at(-1).content.includes('We have not heard back'), true);
redis('ZADD', 'ticketding:status:stale', Date.now() - (15 * 86400000), t.tid);
run = await admin.api('POST', '/plugins/ticketding/automation/run');
check('automation: stale ticket closed and locked', [await status(t.tid), (await admin.req('GET', `/api/topic/${t.tid}`)).json.locked], ['closed', 1]);
await alex.api('PUT', `/plugins/ticketding/tickets/${t.tid}/status`, { status: 'open' });
check('manual reopen unlocks topic locked by plugin', [await status(t.tid), (await admin.req('GET', `/api/topic/${t.tid}`)).json.locked], ['open', 0]);

// Move out and back in
await admin.api('PUT', `/topics/${t.tid}/move`, { cid: ids.general });
check('moved out of Support -> no ticket', await ticket(t.tid), null);
await admin.api('PUT', `/topics/${t.tid}/move`, { cid: ids.support });
check('moved back -> ticket with previous status', await status(t.tid), 'open');

// Events
const events = redis('ZRANGE', `topic:${t.tid}:events`, 0, -1).split('\n').map(id => redis('HGET', `topicEvent:${id}`, 'type'));
check('topic events logged', ['ticketding.status.waiting', 'ticketding.answer', 'ticketding.status.stale', 'ticketding.status.closed'].every(e => events.includes(e)), true);
done();
