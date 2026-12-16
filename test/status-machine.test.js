'use strict';

const test = require('node:test');
const assert = require('node:assert');

const sm = require('../lib/status-machine');

test('reply transitions', () => {
	const cases = [
		// status, role, locked, reopenOnReply, expected
		['new', 'staff', false, true, 'waiting'],
		['open', 'staff', false, true, 'waiting'],
		['stale', 'staff', false, true, 'waiting'],
		['waiting', 'staff', false, true, null],
		['inprogress', 'staff', false, true, null],
		['solved', 'staff', false, true, null],
		['closed', 'staff', false, true, null],
		['new', 'op', false, true, null],
		['open', 'op', false, true, null],
		['inprogress', 'op', false, true, null],
		['waiting', 'op', false, true, 'open'],
		['stale', 'op', false, true, 'open'],
		['solved', 'op', false, true, 'open'],
		['closed', 'op', false, true, 'open'],
		['closed', 'op', true, true, null],
		['solved', 'op', false, false, null],
		['waiting', 'other', false, true, null],
		['new', 'other', false, true, null],
	];
	for (const [status, role, locked, reopenOnReply, expected] of cases) {
		assert.strictEqual(sm.onReply({ status, role, locked, reopenOnReply }), expected, `${status}/${role}/${locked}/${reopenOnReply}`);
	}
});

test('reply override from the reply editor', () => {
	assert.strictEqual(sm.onReply({ status: 'open', role: 'staff', override: 'solved' }), 'solved');
	assert.strictEqual(sm.onReply({ status: 'open', role: 'staff', override: 'open' }), null);
	assert.strictEqual(sm.onReply({ status: 'new', role: 'staff', override: 'inprogress' }), 'inprogress');
	assert.strictEqual(sm.onReply({ status: 'open', role: 'staff', override: 'bogus' }), 'waiting');
	assert.strictEqual(sm.onReply({ status: 'open', role: 'staff', override: '' }), 'waiting');
	assert.strictEqual(sm.onReply({ status: 'waiting', role: 'op', override: 'closed' }), 'open');
	assert.strictEqual(sm.onReply({ status: 'new', role: 'other', override: 'closed' }), null);
});

test('timer transitions', () => {
	const now = 100 * sm.DAY;
	const opts = { now, staleAfterDays: 7, closeAfterDays: 14 };
	assert.strictEqual(sm.onTimer({ ...opts, status: 'waiting', since: now - (7 * sm.DAY) }), 'stale');
	assert.strictEqual(sm.onTimer({ ...opts, status: 'waiting', since: now - (6 * sm.DAY) }), null);
	assert.strictEqual(sm.onTimer({ ...opts, status: 'stale', since: now - (14 * sm.DAY) }), 'closed');
	assert.strictEqual(sm.onTimer({ ...opts, status: 'stale', since: now - (13 * sm.DAY) }), null);
	assert.strictEqual(sm.onTimer({ ...opts, status: 'open', since: 0 }), null);
	assert.strictEqual(sm.onTimer({ ...opts, status: 'inprogress', since: 0 }), null);
	assert.strictEqual(sm.onTimer({ ...opts, status: 'new', since: 0 }), null);
	assert.strictEqual(sm.onTimer({ ...opts, status: 'solved', since: 0 }), null);
	assert.strictEqual(sm.onTimer({ now, status: 'waiting', since: 0, staleAfterDays: 0, closeAfterDays: 14 }), null);
	assert.strictEqual(sm.onTimer({ now, status: 'stale', since: 0, staleAfterDays: 7, closeAfterDays: 0 }), null);
});

test('answer transitions', () => {
	assert.strictEqual(sm.onAnswer({ accepted: true }), 'solved');
	assert.strictEqual(sm.onAnswer({ accepted: false }), 'open');
});

test('status lists', () => {
	assert.ok(sm.isValid('waiting'));
	assert.ok(!sm.isValid('resolved'));
	assert.deepStrictEqual([...sm.ACTIVE, ...sm.DONE].sort(), [...sm.STATUSES].sort());
});
