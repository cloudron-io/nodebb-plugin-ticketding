# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Ticket categories, status lifecycle (New, Open, In progress, Waiting for feedback, Stale, Solved, Closed) with automatic changes on replies and an hourly stale/close job.
- Accepted answers with best-answer display and QAPage JSON-LD, ported from nodebb-plugin-question-and-answer.
- Internal notes and user/group assignment on any topic, ported from nodebb-plugin-internalnotes. Assigned topics that are not tickets show in Mine and My groups; `/assigned` redirects there.
- `/tickets` dashboard with queues, filters, search and bulk actions; "My tickets" view for regular users.
- Daily digest for assignees.
- Cluster support: automation runs take a lock in the database, so the hourly job and the ACP button never post the stale reply twice.
- ACP import of Q&A questions from every category and of internal notes/open assignments; imports run in the background and show their progress.
- English and German translations.
- Staff ticket controls in the quick reply and the reply composer: a status picked there is applied with the reply instead of the automatic change; assignee and internal notes buttons as in the ticket bar.

### Security

- Plugin API routes check that the caller can read the topic. Bulk actions report unreadable topics as failed.
- Assigning a topic to a user who cannot read it is refused. Group assignments, note notifications, the daily digest and status notifications go only to users who can read the topic.
- Client HTML escapes quotes, and assignee avatar URLs are escaped.
- Topic titles are escaped on the `/tickets` dashboard.
- Deleted posts are left out of the QAPage JSON-LD.
- QAPage JSON-LD is valid JSON for every title and post, and `[[...]]` in it is no longer translated.
- Deleting the accepted answer reopens a solved ticket.
- The staff dashboard loads solved and closed tickets only when the view shows them.
- Taking over an expired automation or import lock is atomic across NodeBB instances.
- Internal notes are limited to 5000 characters.
- Rewards on "Times answers accepted" are given; each accepted post counts once, and the topic author's own reply does not count.
- Topic titles that are a translation key are shown as typed in notifications.
- Topics cannot be assigned to groups that contain every user (`registered-users` and similar), privilege groups or hidden groups.

### Fixed

- Ticket bar readable on dark Bootswatch skins (Cyborg, Darkly, Quartz, Slate, Solar, Superhero, Vapor): background, text and staff buttons follow the skin colours instead of fixed light ones. The same applies to the "needs reply" rows on the dashboard.
- The ticket bar no longer repeats the status badge that the topic header already shows; it says when the status changed. On mobile the bar text wraps as one line of text. Guests who do not see header badges still get the badge in the bar.
- The internal notes count on the topic buttons updates when a note is added or deleted, without a page reload.
- Internal notes render Markdown and clickable links like post content, through the same parse and sanitize pipeline.
- Global moderators missing from the assignable users list on NodeBB 4.17.0, which renamed the group to `global-moderators`.
