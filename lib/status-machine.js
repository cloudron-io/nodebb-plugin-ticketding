'use strict';

const STATUSES = ['new', 'open', 'inprogress', 'waiting', 'stale', 'solved', 'closed'];
const ACTIVE = ['new', 'open', 'inprogress', 'waiting', 'stale'];
const DONE = ['solved', 'closed'];

const DAY = 86400000;

const ICONS = {
	new: 'fa-inbox',
	open: 'fa-circle-exclamation',
	inprogress: 'fa-screwdriver-wrench',
	waiting: 'fa-hourglass-half',
	stale: 'fa-clock',
	solved: 'fa-check',
	closed: 'fa-lock',
};

function isValid(status) {
	return STATUSES.includes(status);
}

/**
 * Status after a reply. `role` is 'op' (topic author), 'staff' or 'other'.
 * The author wins over staff, so a staff member's own ticket behaves like a customer's.
 * In progress only changes by hand: replies on a claimed ticket keep it claimed.
 * `override` is a status staff picked in the reply editor; it replaces the automatic step.
 * Returns the new status, or null for no change.
 */
function onReply({ status, role, locked = false, reopenOnReply = true, override }) {
	if (role === 'staff' && isValid(override)) {
		return override === status ? null : override;
	}
	if (role === 'op') {
		if (status === 'waiting' || status === 'stale') {
			return 'open';
		}
		if (DONE.includes(status) && reopenOnReply && !locked) {
			return 'open';
		}
		return null;
	}
	if (role === 'staff') {
		if (status === 'new' || status === 'open' || status === 'stale') {
			return 'waiting';
		}
		return null;
	}
	return null;
}

/**
 * Status after time passes. `since` is when the current status was set.
 * A days value <= 0 disables that step.
 */
function onTimer({ status, since, now, staleAfterDays, closeAfterDays }) {
	const age = now - since;
	if (status === 'waiting' && staleAfterDays > 0 && age >= staleAfterDays * DAY) {
		return 'stale';
	}
	if (status === 'stale' && closeAfterDays > 0 && age >= closeAfterDays * DAY) {
		return 'closed';
	}
	return null;
}

function onAnswer({ accepted }) {
	return accepted ? 'solved' : 'open';
}

module.exports = {
	STATUSES,
	ACTIVE,
	DONE,
	DAY,
	ICONS,
	isValid,
	onReply,
	onTimer,
	onAnswer,
};
