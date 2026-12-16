# Technical reference

## Database keys

| Key | Type | Description |
|-----|------|-------------|
| `topic:<tid>` → `isTicket` | Field | `1` ticket, `0` was a ticket, missing never was |
| `topic:<tid>` → `ticketStatus`, `ticketStatusAt`, `ticketStatusBy` | Fields | Current status, when and by whom (0 = automation) |
| `topic:<tid>` → `ticketAnswerPid` | Field | Accepted answer |
| `topic:<tid>` → `ticketCreatedAt`, `ticketFirstResponseAt`, `ticketLastStaffReplyAt`, `ticketLastOpReplyAt` | Fields | Timestamps |
| `topic:<tid>` → `ticketLockedByPlugin` | Field | `1` when the plugin locked the topic; reopening unlocks only then |
| `topic:<tid>` → `ticketAssignee`, `ticketAssigneeType` | Fields | uid or group name, `user` or `group` |
| `ticketding:tids` | Sorted set | All tickets, score = created |
| `ticketding:status:<status>` | Sorted set | Tickets per status, score = `ticketStatusAt` |
| `ticketding:unassigned` | Sorted set | Tickets without assignee |
| `ticketding:assignee:uid:<uid>`, `ticketding:assignee:group:<name>` | Sorted set | Assigned topics, score = assignment time |
| `ticketding:note:<id>`, `ticketding:notes:tid:<tid>` | Hash, sorted set | Internal notes |
| `global` → `nextTicketdingNoteId` | Field | Note id counter |
| `ticketding:cron` → `lastDigest` | Field | Local date of the last digest |
| `ticketding:cron` → `lock`, `lockedAt` | Fields | Automation run lock; taken over after 15 minutes if a run crashed |
| `ticketding:import` | Hash | Progress and result per import (`qanda`, `internalnotes`), plus the import lock (`lock`, `lockedAt`) |

## API endpoints

Prefix `/api/v3/plugins/ticketding`. "Staff" per ACP settings.

| Method | Path | Who |
|--------|------|-----|
| GET | `/tickets?queue&status&cid&q&sort&page` | logged in (non-staff: own tickets) |
| POST | `/tickets/bulk` `{ tids, action: status\|assign\|unassign, value }` | staff |
| GET | `/tickets/:tid` | logged in |
| PUT | `/tickets/:tid/status` `{ status }` | staff |
| PUT | `/tickets/:tid/convert` `{ isTicket }` | staff |
| PUT / DELETE | `/tickets/:tid/answer` `{ pid }` | author (if enabled) or staff |
| GET / PUT / DELETE | `/topics/:tid/assignee` `{ type, id }` | staff |
| GET / POST | `/topics/:tid/notes` `{ content }` (notes come back with `contentHtml`, parsed via `filter:parse.raw`) | staff |
| DELETE | `/topics/:tid/notes/:noteId` | staff |
| GET | `/assignable-users`, `/groups/search?query` | staff |
| POST | `/automation/run` | admin |
| GET | `/import` (progress and last result); POST `/import/qanda`, `/import/internalnotes` (starts in the background, returns `started` or `busy`) | admin |

A reply (`POST /api/v3/topics/:tid`) may carry `ticketdingStatus`. From staff it sets that status instead of the automatic one; from anyone else it is ignored. The quick reply adds it through the client `filter:api.options` hook, the composer through `filter:composer.submit`.

## Hooks fired

`action:ticketding.opened`, `action:ticketding.unticket`, `action:ticketding.status` (`{ tid, from, to, uid, auto }`), `action:ticketding.assign`, `action:ticketding.answer`.

## Local development

`npm run dev` starts a forum at <http://localhost:4567> with this plugin linked and the e2e data seeded, then runs NodeBB's watch mode: edits to the plugin rebuild assets and restart NodeBB.

- First run clones the NodeBB version pinned in `.github/workflows/test.yml` into `.dev/nodebb` and seeds the forum (about 5 minutes). Later runs keep the data.
- `npm run dev:reset` wipes Redis and seeds again.
- On the host it needs Docker (Redis runs in the `ticketding-dev-redis` container on port 16379), git and yq.
- In VS Code, "Dev Containers: Reopen in Container" gives Node, Redis and yq; then run `npm run dev` in its terminal.

| User | Password | Role |
| --- | --- | --- |
| admin | `ticketding-dev-1` | admin |
| alex | `ticketding-test-1` | staff (global moderator) |
| mara | `ticketding-test-1` | ticket author |
| tobi | `ticketding-test-1` | other user |

## Tests

- `npm test`: unit tests for the status rules.
- `test/e2e/run.sh <nodebb-checkout>`: wipes the database, installs a fresh forum with the plugin and runs the whole ticket lifecycle over the HTTP API. Needs yq.

| Variable | Default | Purpose |
| --- | --- | --- |
| `NODEBB_DB` | `redis` | `redis` or `mongo`; with `mongo`, Redis is still used for pubsub as on Cloudron |
| `NODEBB_INSTANCES` | `1` | More than 1 starts a cluster through `loader.js`; requests rotate over the instances |
| `REDIS_HOST`, `REDIS_PORT` | `127.0.0.1`, `6379` | Redis database 0 is wiped |
| `MONGO_HOST`, `MONGO_PORT` | `127.0.0.1`, `27017` | MongoDB database `nodebb` is wiped |
| `NODEBB_PORT` | `4599` | First instance; further instances use the next ports |

CI runs three jobs: the newest NodeBB and the oldest supported one on Redis, and the newest NodeBB as a two-instance cluster on MongoDB and Redis, the way the Cloudron package runs it.

## Releases

1. Rename `## [Unreleased]` in `CHANGELOG.md` to `## [x.y.z] - YYYY-MM-DD` and set `version` in `package.json`.
2. Commit, tag `x.y.z` (no `v`), push the tag.
3. `.github/workflows/release.yml` runs the tests, publishes to npm with provenance and creates the GitHub release from the changelog entry.
