'use strict';

const meta = require.main.require('./src/meta');

const HASH = 'ticketding';

const DEFAULTS = {
	allowGlobalMods: 'on',
	allowCategoryMods: 'off',
	opCanAccept: 'on',
	lockOnSolve: 'off',
	reopenOnReply: 'on',
	staleAfterDays: '7',
	closeAfterDays: '14',
	lockOnClose: 'on',
	staleReplyText: '',
	staleReplyUid: '',
	digestEnabled: 'off',
	digestHour: '15',
	digestTimezone: '',
	badgeForGuests: 'on',
};

function toInt(value, fallback) {
	const n = parseInt(value, 10);
	return Number.isFinite(n) ? n : fallback;
}

// meta.settings.get is cached and invalidated over pubsub, so reading it per call is cluster-safe
async function get() {
	const raw = { ...DEFAULTS, ...(await meta.settings.get(HASH)) };
	const on = key => raw[key] === 'on';
	const ticketCids = Object.keys(raw)
		.filter(key => key.startsWith('cid_') && raw[key] === 'on')
		.map(key => parseInt(key.slice(4), 10))
		.filter(cid => cid > 0);
	const hour = toInt(raw.digestHour, 15);
	return {
		ticketCids,
		allowGlobalMods: on('allowGlobalMods'),
		allowCategoryMods: on('allowCategoryMods'),
		opCanAccept: on('opCanAccept'),
		lockOnSolve: on('lockOnSolve'),
		reopenOnReply: on('reopenOnReply'),
		staleAfterDays: Math.max(0, toInt(raw.staleAfterDays, 7)),
		closeAfterDays: Math.max(0, toInt(raw.closeAfterDays, 14)),
		lockOnClose: on('lockOnClose'),
		staleReplyText: String(raw.staleReplyText || '').trim(),
		staleReplyUid: Math.max(0, toInt(raw.staleReplyUid, 0)),
		digestEnabled: on('digestEnabled'),
		digestHour: hour >= 0 && hour <= 23 ? hour : 15,
		digestTimezone: String(raw.digestTimezone || '').trim(),
		badgeForGuests: on('badgeForGuests'),
	};
}

async function isTicketCid(cid) {
	const { ticketCids } = await get();
	return ticketCids.includes(parseInt(cid, 10));
}

module.exports = { HASH, DEFAULTS, get, isTicketCid };
