'use strict';

const test = require('node:test');
const assert = require('node:assert');

// In-memory hashes; every call yields first so concurrent callers interleave like on a real DB
const hashes = new Map();
const tick = () => new Promise(setImmediate);
const hash = key => hashes.get(key) || hashes.set(key, {}).get(key);
const db = {
	async incrObjectField(key, field) {
		await tick();
		const h = hash(key);
		h[field] = (parseInt(h[field], 10) || 0) + 1;
		return h[field];
	},
	async getObjectField(key, field) {
		await tick();
		return hash(key)[field];
	},
	async setObjectField(key, field, value) {
		await tick();
		hash(key)[field] = value;
	},
	async setObject(key, data) {
		await tick();
		Object.assign(hash(key), data);
	},
	async getObject(key) {
		await tick();
		return hashes.has(key) ? { ...hashes.get(key) } : null;
	},
	async deleteObjectFields(key, fields) {
		await tick();
		fields.forEach(field => delete hash(key)[field]);
	},
};
globalThis.nodebb = { require: name => (name === 'winston' ? { warn() {} } : db) };

const lock = require('../lib/lock');

const TTL = 1000;

test('one of two concurrent acquires wins a free lock', async () => {
	hashes.clear();
	const results = await Promise.all([lock.acquire('k', TTL), lock.acquire('k', TTL)]);
	assert.deepStrictEqual(results.filter(Boolean).length, 1);
});

test('one of two concurrent takeovers wins an expired lock', async () => {
	hashes.clear();
	hashes.set('k', { lock: 1, lockedAt: Date.now() - (2 * TTL) });
	const results = await Promise.all([lock.acquire('k', TTL), lock.acquire('k', TTL)]);
	assert.deepStrictEqual(results.filter(Boolean).length, 1);
});

test('release clears the lock and takeover fields', async () => {
	hashes.clear();
	hashes.set('k', { lock: 1, lockedAt: Date.now() - (2 * TTL), other: 'kept' });
	assert.strictEqual(await lock.acquire('k', TTL), true);
	await lock.release('k');
	assert.deepStrictEqual(hashes.get('k'), { other: 'kept' });
	assert.strictEqual(await lock.acquire('k', TTL), true);
});
