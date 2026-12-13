'use strict';

const winston = nodebb.require('winston');

const db = nodebb.require('./src/database');

// Cluster-wide lock in the `lock`/`lockedAt` fields of a hash. incrObjectField is atomic on
// every NodeBB backend. A lock not refreshed within ttl belongs to a crashed process and is taken over.
async function acquire(key, ttl) {
	const now = Date.now();
	if (await db.incrObjectField(key, 'lock') === 1) {
		await db.setObjectField(key, 'lockedAt', now);
		return true;
	}
	const lockedAt = parseInt(await db.getObjectField(key, 'lockedAt'), 10);
	if (!lockedAt) {
		await db.setObjectField(key, 'lockedAt', now);
		return false;
	}
	if (now - lockedAt < ttl) {
		return false;
	}
	winston.warn(`[ticketding] lock ${key} expired, taking it over`);
	await db.setObject(key, { lock: 1, lockedAt: now });
	return true;
}

async function refresh(key) {
	await db.setObjectField(key, 'lockedAt', Date.now());
}

async function release(key) {
	await db.deleteObjectFields(key, ['lock', 'lockedAt']);
}

async function isHeld(key, ttl) {
	const lockedAt = parseInt(await db.getObjectField(key, 'lockedAt'), 10);
	return Boolean(lockedAt) && Date.now() - lockedAt < ttl;
}

module.exports = { acquire, refresh, release, isHeld };
