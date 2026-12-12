'use strict';

const user = require.main.require('./src/user');
const privileges = require.main.require('./src/privileges');
const topics = require.main.require('./src/topics');

const settings = require('./settings');

/**
 * Staff: administrators, plus global moderators and/or moderators of a ticket
 * category when enabled in the ACP. Without ticket categories configured,
 * moderators of any category count (same as internalnotes did).
 */
async function isStaff(uid) {
	uid = parseInt(uid, 10);
	if (!(uid > 0)) {
		return false;
	}
	const [isAdmin, isGlobalMod, conf] = await Promise.all([
		user.isAdministrator(uid),
		user.isGlobalModerator(uid),
		settings.get(),
	]);
	if (isAdmin) {
		return true;
	}
	if (conf.allowGlobalMods && isGlobalMod) {
		return true;
	}
	if (conf.allowCategoryMods) {
		if (!conf.ticketCids.length) {
			return await user.isModeratorOfAnyCategory(uid);
		}
		const mods = await privileges.users.isModerator(uid, conf.ticketCids);
		return mods.some(Boolean);
	}
	return false;
}

async function filterStaff(uids) {
	const flags = await Promise.all(uids.map(isStaff));
	return uids.filter((_, i) => flags[i]);
}

async function canAccept(uid, tid) {
	if (await isStaff(uid)) {
		return true;
	}
	const [conf, ownerUid] = await Promise.all([
		settings.get(),
		topics.getTopicField(tid, 'uid'),
	]);
	return conf.opCanAccept && parseInt(uid, 10) > 0 && parseInt(ownerUid, 10) === parseInt(uid, 10);
}

module.exports = { isStaff, filterStaff, canAccept };
