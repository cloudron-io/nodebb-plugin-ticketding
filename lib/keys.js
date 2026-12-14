'use strict';

module.exports = {
	all: 'ticketding:tids',
	status: status => `ticketding:status:${status}`,
	unassigned: 'ticketding:unassigned',
	assigneeUid: uid => `ticketding:assignee:uid:${uid}`,
	assigneeGroup: name => `ticketding:assignee:group:${name}`,
	note: noteId => `ticketding:note:${noteId}`,
	notes: tid => `ticketding:notes:tid:${tid}`,
	noteCounter: 'nextTicketdingNoteId',
	cron: 'ticketding:cron',
	rewarded: 'ticketding:rewarded',
	topicFields: [
		'isTicket',
		'ticketStatus',
		'ticketStatusAt',
		'ticketStatusBy',
		'ticketAnswerPid',
		'ticketCreatedAt',
		'ticketFirstResponseAt',
		'ticketLastStaffReplyAt',
		'ticketLastOpReplyAt',
		'ticketLockedByPlugin',
		'ticketAssignee',
		'ticketAssigneeType',
	],
};
