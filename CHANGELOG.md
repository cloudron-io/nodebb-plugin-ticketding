# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Ticket categories, status lifecycle (New, Open, Waiting for feedback, Stale, Solved, Closed) with automatic changes on replies and an hourly stale/close job.
- Accepted answers with best-answer display and QAPage JSON-LD, ported from nodebb-plugin-question-and-answer.
- Internal notes and user/group assignment on any topic, ported from nodebb-plugin-internalnotes. Assigned topics that are not tickets show in Mine and My groups; `/assigned` redirects there.
- `/tickets` dashboard with queues, filters, search and bulk actions; "My tickets" view for regular users.
- Daily digest for assignees.
- Cluster support: automation runs take a lock in the database, so the hourly job and the ACP button never post the stale reply twice.
- ACP import of Q&A questions from every category and of internal notes/open assignments; imports run in the background and show their progress.
- English and German translations.
