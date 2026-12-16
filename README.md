# nodebb-plugin-ticketding

Ticketing for NodeBB. Topics in the categories you choose become tickets with a status, an assignee, internal staff notes and an accepted answer. Staff work from a `/tickets` dashboard and from tools on the topic page.

Ticketding replaces [nodebb-plugin-question-and-answer](https://github.com/NodeBB/nodebb-plugin-question-and-answer) and [nodebb-plugin-internalnotes](https://github.com/BrutalBirdie/nodebb-plugin-internalnotes) and can import their data.

**NodeBB:** 4.14.3 or newer. NodeBB 3 and older are not supported.

## Features

- **Ticket categories**: only topics in the selected categories are tickets. Moving a topic in or out converts it.
- **Statuses**: New, Open, In progress, Waiting for feedback, Stale, Solved, Closed. Everyone sees the status; guests only if enabled.
- **Automatic status changes**:
  - a staff reply sets New, Open or Stale to *Waiting for feedback*
  - an author reply sets Waiting or Stale to *Open*, and reopens Solved or Closed tickets if the topic is not locked
  - *In progress* is set by staff to show someone is working on the ticket; replies do not change it
  - Waiting tickets become *Stale* after 7 days, Stale tickets are *Closed* after 14 more days (both configurable, optional reply posted when a ticket turns stale, optional lock on close)
- **Ticket controls in the reply editor**: staff pick the status the ticket gets with their reply, and open the assignee and internal notes from the quick reply and the composer. *Status: automatic* keeps the automatic change.
- **Accepted answer**: the topic author or staff accept a reply as the answer. The ticket is solved, the answer is shown under the first post and the page gets QAPage structured data.
- **Internal notes**: staff-only notes on any topic, ticket or not, with notifications to staff watching the topic.
- **Assignment**: assign any topic, ticket or not, to a user or a group. Assignees follow the topic and get a notification. On a topic that is not a ticket, staff see a bar with the assignee and notes; nothing changes for other users.
- **Dashboard** at `/tickets`: queues (All, Unassigned, Mine, My groups, Solved, Closed), status filters with counts, category filter, search, sorting, bulk status and assignment changes. Mine and My groups also list assigned topics that are not tickets, marked *Topic*. Regular users see their own tickets there.
- **Daily digest**: optional notification to each staff member listing tickets assigned to them that need attention.
- **Topic history**: every status change, answer and conversion is logged as a topic event.

## Installation

```bash
cd /path/to/nodebb
npm install nodebb-plugin-ticketding
```

Activate the plugin in **ACP > Extend > Plugins**, rebuild and restart. To show **Tickets** in the menu, add it in **ACP > Appearance > Navigation**.

## Configuration

**ACP > Plugins > Ticketding**:

- **Ticket categories**: which categories hold tickets.
- **Staff**: administrators always; optionally global moderators and moderators of ticket categories.
- **Answers and reopening**: whether the author can accept an answer, lock on solve, reopen on author reply.
- **Automation**: days until Stale and Closed (0 turns a step off), lock on close, the reply posted when a ticket turns stale and the user ID that posts it. **Run automation now** runs the hourly job immediately.
- **Daily digest**: on/off, hour and timezone (IANA name, for example `Europe/Berlin`; empty means server time).
- **Visibility**: show the status to guests.

Users choose email delivery for the plugin's notifications in **Settings > Notifications**.

## Moving from Q&A and Internal Notes

1. Install and activate Ticketding next to the old plugins.
2. In **ACP > Plugins > Ticketding**, select the ticket categories and save.
3. Click **Import Q&A questions**, then **Import internal notes and assignments**. Each import shows its progress and runs on even if you leave the page.
4. Deactivate nodebb-plugin-question-and-answer and nodebb-plugin-internalnotes.

What the import does:

- Every Q&A question becomes a ticket, in any category. The ticket categories only decide which new topics become tickets.
- Solved questions keep their accepted answer. Unsolved ones become *Waiting for feedback* when staff posted last, *Open* when someone else did, *New* without replies.
- The stale timer starts at the import: imported tickets that are *Waiting for feedback* get the stale reply after the configured days unless someone replies.
- Notes and open assignments are copied, on tickets and other topics alike. Assignments marked resolved in nodebb-plugin-internalnotes are left out; if an earlier Ticketding build imported them, running the import again removes them. Notification settings carry over because the notification types keep their names.
- Both imports can run again; data that was already imported is skipped. The old plugins' data is left in place.
- Old `/solved`, `/unsolved` and `/assigned` links redirect to the dashboard. Topic history entries written by the Q&A plugin still display.

## License

AGPL-3.0. Contains code from nodebb-plugin-question-and-answer (BSD-2-Clause), see [NOTICE](NOTICE).
