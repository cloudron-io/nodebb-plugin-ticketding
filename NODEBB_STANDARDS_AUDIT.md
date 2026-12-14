# NodeBB Plugin Standards Audit

This document audits **nodebb-plugin-ticketding** against [NodeBB upstream documentation](https://docs.nodebb.org/development/) and the [nodebb-plugin-quickstart](https://github.com/NodeBB/nodebb-plugin-quickstart) template. References: [development](https://docs.nodebb.org/development/), [quickstart](https://docs.nodebb.org/development/quickstart/), [plugins](https://docs.nodebb.org/development/plugins/), [plugin.json](https://docs.nodebb.org/development/plugins/plugin.json/), [hooks](https://docs.nodebb.org/development/plugins/hooks/), [statics](https://docs.nodebb.org/development/plugins/statics/), [libraries](https://docs.nodebb.org/development/plugins/libraries/), [i18n](https://docs.nodebb.org/development/i18n/), [style guide](https://docs.nodebb.org/development/style-guide/), [widgets](https://docs.nodebb.org/development/widgets/).

## How this audit was done

- All ten doc pages above were read on 2026-12-14.
- The quickstart repo was cloned at commit `7d95f55` (2026-12-11). It is now a TypeScript template (`nodebb-plugin-quickstart-ts`, `nbbpm.compatibility: ^4.14.0`).
- Every hook payload was checked against the place where core fires it, in the NodeBB checkout at `.dev/nodebb` (v4.17.0, from its `package.json`).
- Every file in `library.js`, `lib/`, `public/lib/` and `templates/` was read.
- `npm run lint` and `npm test` were run.
- Second pass on 2026-12-14 on master at `f2d326c`, after PR #4 merged: the API routes, every `filterTids`/`filterUids` call and all client HTML sinks were checked again, and the remaining `lib/` behaviour was reviewed for issues the first pass did not cover (findings 6 to 10).
- Third pass on 2026-12-14 on master at `8266248`, after PR #5 merged: every Benchpress output in `templates/` was listed (`grep -oE '\{\{[^{}]*\}\}'`), the remaining client modules (`public/lib/tickets.js`, `public/lib/admin.js`) were read in full, and notification text was compared with how core builds its own (findings 11 and 12).
- Fourth pass on 2026-12-14 on master at `d433cd3`, after PR #6 merged: the data sources behind the JSON-LD and the accepted-answer handling were traced into core, including how core soft-deletes posts (finding 13). Language key parity was checked again (en-GB and de match).
- Fifth pass on 2026-12-14 on master at `bb46bd2`, after PR #8 merged: the reward flow for accepted answers was compared with upstream nodebb-plugin-question-and-answer, the code added in PR #8 was re-read, the GitHub workflows were checked (triggers, permissions, action pins), and the npm package contents were listed with `npm pack --dry-run` (findings 14 to 16).

Where the docs and current core disagree, core v4.17.0 is taken as the reference and the difference is noted.

---

## Findings

All findings are fixed except 7 (withdrawn, it was wrong) and 16 (accepted). Each fix was merged through a pull request after CI passed on NodeBB v4.14.3, v4.17.0, and v4.17.0 on MongoDB with two instances behind `loader.js`:

| PR | Merged as | Findings |
|----|-----------|----------|
| [#4](https://github.com/cloudron-io/nodebb-plugin-ticketding/pull/4) | `f2d326c` | 1, 2, 3, 5 |
| [#5](https://github.com/cloudron-io/nodebb-plugin-ticketding/pull/5) | `8266248` | 6 |
| [#6](https://github.com/cloudron-io/nodebb-plugin-ticketding/pull/6) | `d433cd3` | 11, 12 |
| [#7](https://github.com/cloudron-io/nodebb-plugin-ticketding/pull/7) | `2b6fbbc` | 13 |
| [#8](https://github.com/cloudron-io/nodebb-plugin-ticketding/pull/8) | `bb46bd2` | 4, 8, 9, 10, rest of 13 |
| [#9](https://github.com/cloudron-io/nodebb-plugin-ticketding/pull/9) | `44d34e9` | 14, 15 |

Findings 2 to 6 and 8 to 14 have automated tests: e2e checks in `test/e2e/flow.mjs`, and for 9 a unit test in `test/lock.test.js`. Each of those tests was run against the code before its PR and failed there. Finding 1 is client-side only and has no automated test; finding 15 is packaging, checked with `npm pack --dry-run`.

| # | Severity | Finding | Status |
|---|----------|---------|--------|
| 1 | High | Client HTML escaping did not cover quotes; profile picture URLs were not escaped at all (stored XSS risk) | Fixed |
| 2 | Medium | Per-topic API routes did not check read access to the topic | Fixed |
| 3 | Medium | Assignment, note, digest and status notifications ignored read access, so they could expose topic titles | Fixed |
| 4 | Low | JSON-LD could be invalid JSON for some titles and post contents | Fixed |
| 5 | Medium | Global moderators missing from the assignable users list on NodeBB 4.17.0 | Fixed |
| 6 | Medium | Staff could assign a topic to system groups such as `registered-users` through the API | Fixed |
| 7 | Low | Answer routes return 400 instead of 403 when the caller may not accept an answer | Withdrawn (wrong) |
| 8 | Low | The staff dashboard loaded every ticket on each request | Fixed |
| 9 | Low | Expired-lock takeover was not atomic | Fixed |
| 10 | Info | Note content had no length limit; any staff member can delete any note | Fixed (limit); delete rule accepted |
| 11 | High | Topic titles were printed unescaped on the `/tickets` dashboard (stored XSS against staff) | Fixed |
| 12 | Low | A topic title that is exactly one translation key was translated in notification text | Fixed |
| 13 | Medium | Content of deleted posts was published in the topic page's JSON-LD | Fixed |
| 14 | Medium | Rewards for accepted answers never fired; the counter moved only with a reward rule, once per rule, on repeats and on self-accepts | Fixed |
| 15 | Info | The npm package shipped `NODEBB_STANDARDS_AUDIT.md` and `TECHNICAL.md` | Fixed |
| 16 | Info | The Renovate `workflow_run` trigger does not check which repository the run came from | Accepted |

### 1. Client HTML escaping

- `escapeHtml` in `public/lib/main.js` and `public/lib/modules/assign-modal.js` set `textContent` and read back `innerHTML`. That escapes `&`, `<`, `>` but not `"` or `'`, so every `attr="${escapeHtml(...)}"` could be broken out of.
- `u.picture` was inserted into `<img src="...">` without any escaping (`main.js`, `assign-modal.js`).

Core checks picture URLs with `validator.isURL` (`.dev/nodebb/src/api/users.js` `changePicture`, `.dev/nodebb/src/user/data.js` `isValidUserUrlField`). A local test showed that `validator.isURL('https://a.com/x"onerror=alert(1)//', ...)` returns `true`, so a `"` can reach the attribute. Pictures set by SSO plugins or ActivityPub do not go through `changePicture` at all.

**Fix:** `escapeHtml` now replaces `&`, `<`, `>`, `"`, `'`; `u.picture` goes through it. Not covered by the e2e suite (client-side only).

### 2. API routes did not check topic read access

`lib/api.js` `ensureTopic` only checked `topics.exists`.

- `GET /tickets/:tid`: any logged-in user could read the ticket status and timestamps of any topic, including topics in private categories.
- Staff routes (`notes`, `assignee`, `status`, `convert`, `tickets/bulk`): a staff member, for example a moderator of one category, could read and write notes, assignments and status on topics in categories they cannot read.

**Fix:** `ensureTopic` returns 403 unless `privileges.topics.filterTids('topics:read', [tid], uid)` keeps the tid. `tickets/bulk` reports unreadable tids as `[[error:no-privileges]]`. `filterTids` is used instead of `canRead` because `canRead` goes through `privileges.topics.get`, which fires this plugin's own `filter:topic.thread_tools`. The non-staff "My tickets" list is filtered the same way.

### 3. Notifications ignored read access

Core's `topics.follow` and `notifications.push` do not check privileges (`.dev/nodebb/src/topics/follow.js`, `.dev/nodebb/src/notifications.js`). Assigning a private-category topic to a group sent the title to every member and subscribed them to the topic.

**Fix:** recipients are filtered with `privileges.topics.filterUids('topics:read', ...)` in `lib/assign.js` (group follow and all assignment notifications), `lib/notes.js`, and `lib/automation.js` (status notification, daily digest). Assigning a single user who cannot read the topic is refused with `[[ticketding:error.assignee-cannot-read]]` (added to en-GB and de).

### 4. JSON-LD output (was `templates/partials/ticketding/topic-jsonld.tpl`)

- Post content uses Benchpress `{{...}}`, which is raw output (tested: `{{x}}` is not escaped, `{x}` is). This is safe only because core sanitizes post HTML. A local test showed that `sanitize-html` encodes `<` inside attribute values, so `</script>` cannot come through. Same template as upstream nodebb-plugin-question-and-answer.
- `jsonEscape` in `lib/answer.js` handles `\`, `"`, `\n`, `\t` but not `\r` or other control characters. Title and username are HTML-escaped with `{...}` but not JSON-escaped, so a title containing `\` produces invalid JSON-LD. This affects search engines, not users.

- Found while fixing: the page HTML goes through NodeBB's translator, so a `[[...]]` in a title or post inside the JSON-LD was translated.

**Fix:** the template is removed. `addJsonLd` builds the object in JS and writes `JSON.stringify` output with `<`, `>`, `&`, U+2028, U+2029 and `[[` escaped as `\uXXXX` (the object has no nested arrays, so `[[` only occurs inside strings). User and post URLs are now absolute. e2e checks parse the JSON-LD of a ticket titled `<b>evil</b> [[global:home]]` and expect the raw title back; on the previous code the title came back HTML-escaped.

### 5. Global moderators group renamed in NodeBB 4.17.0

Core renames `Global Moderators` to `global-moderators` in `src/upgrades/4.17.0/rename_global_moderators.js`. `getAssignableUsers` in `lib/assign.js` read members of `'Global Moderators'`, so on 4.17.0 global moderators were missing from the assign quick-select list. Found while writing the e2e test for finding 2.

**Fix:** uses `groups.GLOBAL_MODERATORS || 'Global Moderators'`, which works on both sides of the rename.

### 6. Assigning system groups

`assignGroup` in `lib/assign.js` accepts any name for which `groups.exists` is true. The assign modal searches with `filterHidden: true` and drops privilege groups, so system groups (`registered-users`, `verified-users`, `administrators`, ... from `Groups.systemGroups` in `.dev/nodebb/src/groups/index.js`, all created `hidden: 1` in `src/install.js`) never show there. The API and `tickets/bulk` do not apply the same rule.

A staff member who calls `PUT /api/v3/plugins/ticketding/topics/:tid/assignee` with `{ "type": "group", "id": "registered-users" }`, or the bulk endpoint with that value, subscribes every registered user who can read the topic and sends each of them a notification. The subscription stays, so they also get notified of every later reply. Since PR #4 only users who can read the topic are reached, but on a public topic that is everyone.

**Fix:** `assignGroup` refuses `registered-users`, `verified-users`, `unverified-users`, `banned-users`, the ephemeral groups (`guests`, `spiders`, `fediverse`), privilege groups and hidden groups with `[[ticketding:error.group-not-assignable]]`. That matches what the assign modal's search offers. `administrators` and `global-moderators` stay assignable unless hidden. e2e checks cover the API and bulk paths; on the previous code they fail and the follower count of the topic grew from 3 to 4.

### 7. 400 instead of 403 in the answer routes

Withdrawn. The `reply` wrapper passes 400, but core's `helpers.formatApiResponse` changes the status to 403 for `[[error:no-privileges]]` (`src/controllers/helpers.js:606`). The e2e check now asserts 403, and it passes on the code before this change too. Pass 2 did not read `formatApiResponse` before reporting this.

### 8. Dashboard cost grows with every ticket ever created

`staffView` in `lib/dashboard.js` reads all six status sets, including `solved` and `closed`, loads topic fields for every entry and runs `filterTids` on all of them, then filters and paginates in memory. Fine for hundreds or a few thousand tickets; each staff dashboard load gets slower as closed tickets pile up. Not measured.

**Fix:** solved and closed tickets are loaded only for the Solved and Closed queues and the Solved, Closed and Any status filters. Otherwise the Solved and Closed sidebar counts come from the raw set sizes (`sortedSetsCard`), so they are not narrowed by category or read access, and the Solved, Closed and Any filter pills show no count. e2e checks compare the Solved count with the Solved queue and check which counts are shown.

### 9. Lock takeover

`acquire` in `lib/lock.js` takes over an expired lock with a plain `setObject`. Two nodes that both see the same expired lock can both take it. This needs a crashed run (lock left behind for 15 minutes for automation, 2 for imports) and two nodes starting a run in the same moment. The worst case is a duplicated stale reply. Low.

**Fix:** a takeover first calls `incrObjectField(key, 'takeover:<expired lockedAt>')`, which is atomic on every backend; only the caller that gets 1 takes the lock. `release` deletes those fields. A unit test (`test/lock.test.js`) runs two concurrent takeovers against an in-memory DB that interleaves calls; it fails on the previous code.

### 10. Notes

- `DELETE /topics/:tid/notes/:noteId` lets any staff member delete any note, not only their own. This matches nodebb-plugin-internalnotes; listed so it is a conscious choice.
- `POST /topics/:tid/notes` had no length limit on `content`. Staff only.

**Fix:** notes are capped at 5000 characters (`[[error:content-too-long, 5000]]`, and `maxlength` on the textarea), with an e2e check. The delete rule stays as in internalnotes (accepted).

### 11. Unescaped topic titles on the dashboard

`templates/tickets.tpl` prints the title with `{{./title}}` in the staff view (line 99) and in "My tickets" (line 139). In Benchpress `{{x}}` is raw output (tested in pass 1: `{{x}}` is not escaped, `{x}` is).

Core stores titles unescaped: `src/topics/create.js` only trims them, and `modifyTopic` in `src/topics/data.js` only casts to string. Core's own templates escape on output: harmony renders titles with `{{renderShortcodeEmoji(./title, ./titleEmoji)}}`, and that helper calls `escape(text)` (`public/src/modules/helpers.common.js:553`). `Topics.checkTitle` checks only length.

Any user who can create a topic in a ticket category can put HTML and script into the title, and it runs in the browser of every staff member, including administrators, who opens `/tickets`. In "My tickets" it only reaches the author. Confirmed end-to-end: with a ticket titled `<b>evil</b> [[global:home]]`, the `/tickets` HTML on the previous code contains the raw `<b>evil</b>` for staff and for the author.

Pass 1 marked "Raw output" as fine because its search only matched `{{{ ... }}}` blocks, not `{{...}}`.

**Fix:** `{./title}` in both places. e2e checks for the staff view and "My tickets" fail on the previous code and pass with the fix.

### 12. Titles in notification text

`lib/automation.js`, `lib/assign.js` and `lib/notes.js` passed the raw title to `translator.compile`. Core uses `topics.getNotificationTitle(tid)`, which returns `translator.escape(title)` (`src/topics/index.js:327`). HTML in the title is escaped when the notification is translated, so this is not XSS.

`translator.compile` already escapes `[[` inside an argument, except when the whole argument is a translation key (`Translator.escapeArg`, `public/src/modules/translator.common.js:542`). So only a title that is exactly one key, such as `[[global:home]]`, was translated instead of shown as typed. That allows misleading notification text.

**Fix:** titles (and the group name in group assignment notifications) go through `translator.escape` before `translator.compile`; digest titles in `bodyLong` too. An e2e check reads the stored notification for a ticket titled `[[global:home]]`; it fails on the previous code and passes with the fix.

### 13. Deleted posts in the JSON-LD

`addJsonLd` in `lib/answer.js` loads the main post, the top-voted post (`tid:<tid>:posts:votes`) and the accepted answer with `posts.getPostsByPids` and puts their content into the page head. It never checks `deleted`.

- Core's soft delete (`Posts.delete` in `src/posts/delete.js`) sets `deleted: 1` but leaves the post in `tid:<tid>:posts:votes`; only purge removes it.
- `posts.getPostsByPids` (`src/posts/index.js:45`) returns the full parsed content of deleted posts. Core's topic page hides it later with `topics.modifyPostsByPrivilege`; `addJsonLd` does not call that.
- `accept` refuses a deleted post, but nothing clears `ticketAnswerPid` when the answer is deleted afterwards (no `action:post.delete` listener).

When a moderator deletes the accepted answer or the top-voted reply, for example because it contains credentials or personal data, the content stays in the `<script type="application/ld+json">` of the topic page for every visitor, guests and search engines included. Confirmed end-to-end: on the previous code, after an admin deleted the accepted answer and the top-voted reply, a guest's request for the topic page still returned both texts. The same code is in upstream nodebb-plugin-question-and-answer.

**Fix:** `addJsonLd` drops deleted posts other than the main post (a deleted main post means a deleted topic, whose page only privileged users can open). An e2e check deletes the accepted answer and the top-voted reply and looks for both texts in the guest page HTML; it fails on the previous code and passes with the fix.

Follow-up, fixed in PR #8: `ticketAnswerPid` was not cleared when the answer was deleted, so the ticket stayed solved with a deleted answer. The plugin now listens to `action:post.delete` and `action:posts.purge`; when the removed post is the answer, the field is cleared and a solved ticket goes back to open (a closed one stays closed). e2e check: on the previous code the ticket stayed solved.

### 14. Reward counter for accepted answers

`accept` in `lib/answer.js` calls `rewards.checkConditionAndRewardUser` and increments the answer author's `qanda/question.accepted` user field on every call. Nothing checks whether that post was already the answer, or had been accepted before.

- Calling `PUT /api/v3/plugins/ticketding/tickets/:tid/answer` again with the same pid, or alternating accept and `DELETE`, adds 1 each time.
- With "topic author can accept" on (the default), the topic author can do this for their own reply on their own ticket, or for a friend's.

While fixing this, reading core's `rewards.checkConditionAndRewardUser` (`src/rewards/index.js:12`) showed two more problems, both inherited from upstream Q&A's `markSolved`:

- Core calls `method` only when an enabled reward rule exists for the condition, once per rule, and compares its return value with the rule (`checkCondition`). The plugin's `method` incremented the counter and returned `undefined`. So the counter moved only when a rule existed, moved once per rule, and the comparison never passed: **a reward on "Times answers accepted" was never given.** The reference callers in nodebb-rewards-essentials return the current value.

Confirmed end-to-end with a seeded rule (`greaterorequalthan 1`, unlimited claims): accepting the same reply three times (with unaccepts in between) and then the topic author's own reply gave the answer author +3 on the counter and 0 rewards, and the topic author +1. Severity raised to Medium because the feature did not work at all.

**Fix:** `rewardAnswer` in `lib/answer.js` counts each pid once (atomic `incrObjectField` on `ticketding:rewarded`), skips the topic author's own reply, increments the counter itself, and passes a `method` that returns the new count. With the fix the same e2e check gives +1 on the counter and 1 reward for the answer author, and nothing for the topic author. Counters imported from Q&A keep their values; posts accepted before this change can be counted once more if accepted again.

### 15. npm package contents

`npm pack --dry-run` lists only runtime files plus `CHANGELOG.md`, `LICENSE`, `NOTICE`, `README.md`, `TECHNICAL.md` and this audit file. The audit and `TECHNICAL.md` are not needed at runtime. Harmless.

**Fix:** both are in `.npmignore`; `npm pack --dry-run` lists 31 files.

### 16. Renovate `workflow_run` trigger

`.github/workflows/renovate.yml` starts a Renovate run when the `test` workflow succeeds on a branch named `renovate/*`. It does not check `github.event.workflow_run.head_repository`, so a fork PR on a branch with that name can start a run. The run uses the repository's own Renovate config and the app token; it does not check out or execute fork code. The worst case is an extra Renovate run. Accepted.

Rest of the workflows: actions are pinned by commit SHA; `test.yml` runs with `contents: read`; `release.yml` runs only on version tags, checks the tag against `package.json` and the CHANGELOG entry, and publishes with npm provenance.

---

## 1. plugin.json ([docs](https://docs.nodebb.org/development/plugins/plugin.json/))

| Requirement | Status | Notes |
|-------------|--------|-------|
| **id** | ✅ | `nodebb-plugin-ticketding`, matches the npm name; NodeBB downloads the package with the same name as the id |
| **url** | ✅ | <https://github.com/cloudron-io/nodebb-plugin-ticketding> |
| **library** | ✅ | `./library.js` (quickstart omits it and relies on `package.json` `main`; both work) |
| **hooks** | ✅ | All 19 entries have `hook` and `method`; `priority` omitted (default 10) |
| **scss** | ✅ | `scss/ticketding.scss` |
| **scripts** | ✅ | `public/lib/main.js` |
| **acpScripts** | ⚪ | Not used; ACP code is the `admin/plugins/ticketding` module, loaded only on that page |
| **modules** | ✅ | `../admin/plugins/ticketding.js`, `../client/tickets.js` (same pattern as quickstart), `ticketding/assign-modal.js` loaded with `app.require('ticketding/assign-modal')` |
| **templates / languages** | ✅ | `templates`, `languages` |
| **staticDirs** | ⚪ | None. The statics doc warns that static dirs are public; nothing private is exposed this way |
| **upgrades** | ⚪ | None; see Database |

**Verdict:** Compliant.

---

## 2. package.json & nbbpm ([plugins](https://docs.nodebb.org/development/plugins/))

| Requirement | Status | Notes |
|-------------|--------|-------|
| **name** | ✅ | Prefixed `nodebb-plugin-` (docs: "must be prefixed") |
| **main** | ✅ | `library.js` |
| **nbbpm.compatibility** | ✅ | `^4.14.3`; required for the plugin to appear in nbbpm. CI tests v4.14.3 and v4.17.0 on Redis, and v4.17.0 on MongoDB with two instances (`.github/workflows/test.yml`) |
| **repository / bugs / keywords / license** | ✅ | Present; `AGPL-3.0-only` with `LICENSE` and `NOTICE` (Q&A code is BSD-2) |
| **.npmignore** | ✅ | Excludes dev tooling, tests, `.dev/`, `.devcontainer/`; quickstart ships only `node_modules/` and `sftp-config.json` exclusions |

**Verdict:** Compliant.

---

## 3. Library ([plugins](https://docs.nodebb.org/development/plugins/), [quickstart](https://docs.nodebb.org/development/quickstart/))

| Requirement | Status | Notes |
|-------------|--------|-------|
| **Hook methods** | ✅ | Every hook in `plugin.json` has a matching export |
| **Core modules** | ✅ | `nodebb.require('./src/...')`. The plugins doc still shows `require.main.require`; core v4.17.0 defines `nodebb.require` as its replacement (`.dev/nodebb/nodebb-global.js`: "replaces the deprecated `require.main.require`") and the quickstart uses it. First mentioned under v4.13.0 in the core changelog; covered by `^4.14.3` |
| **Route helpers** | ✅ | `setupAdminPageRoute`, `setupPageRoute`, `setupApiRoute`, as in quickstart |
| **formatApiResponse** | ✅ | Every API handler responds through `helpers.formatApiResponse`. Thrown errors are passed as 400; core turns `[[error:no-privileges]]` into 403 |
| **API paths** | ✅ | Core mounts the `static:api.routes` router at `/api/v3/plugins` (`.dev/nodebb/src/routes/write/index.js:66`). Server `/ticketding/...` and client `api.get('/plugins/ticketding/...')` match |
| **Error isolation** | ✅ | Action hooks are wrapped in `safe()`; JSON-LD errors are caught and logged |
| **Cluster safety** | ✅ | Automation runs through `cron.addJob`; import progress and run locks are stored in the database. Taking over an expired lock is atomic (finding 9). CI runs the e2e flow on two instances behind `loader.js` |
| **Access control** | ✅ | Read access checked on every per-topic route and notification (findings 2, 3); system groups cannot be assigned (finding 6) |

**Verdict:** Compliant.

---

## 4. Client-side ([quickstart](https://docs.nodebb.org/development/quickstart/), [libraries](https://docs.nodebb.org/development/plugins/libraries/), [style guide](https://docs.nodebb.org/development/style-guide/))

| Requirement | Status | Notes |
|-------------|--------|-------|
| **Forum script** | ✅ | `main.js` uses `app.require('hooks' / 'alerts' / 'api' / 'translator')` inside an async IIFE, the quickstart pattern |
| **Page modules** | ✅ | `admin.js` and `tickets.js` export `init()`, loaded by template name as the quickstart doc describes |
| **Named modules** | ✅ | `ticketding/assign-modal` declared in `modules`, as the libraries doc recommends for files that are `require`d by name |
| **ES5 note** | ✅ | The style guide note says client code "must stick with ES5 spec to be minified properly". That note is outdated for v4: core minifies with esbuild (`.dev/nodebb/webpack.prod.js:18`), and the quickstart is written in TypeScript and uses ES modules |
| **XSS** | ✅ | `escapeHtml` escapes quotes and `picture` is escaped (finding 1) |

**Verdict:** Compliant.

---

## 5. Templates

| Requirement | Status | Notes |
|-------------|--------|-------|
| **Admin template** | ✅ | `templates/admin/plugins/ticketding.tpl`, rendered as `admin/plugins/ticketding` |
| **Page template** | ✅ | `templates/tickets.tpl`, with `{{tx(...)}}` for all strings |
| **Partial** | ✅ | Removed; JSON-LD is built in JS (finding 4) |
| **Raw output** | ✅ | Topic titles in `tickets.tpl` are escaped (finding 11). No raw output left |
| **ACP header** | ⚪ | Quickstart imports `admin/partials/settings/header.tpl`; this plugin uses its own header with the same `acp-page-container` layout. Works; differs from the template |

**Verdict:** Compliant.

---

## 6. i18n ([docs](https://docs.nodebb.org/development/i18n/))

| Requirement | Status | Notes |
|-------------|--------|-------|
| **Layout** | ✅ | `languages/en-GB/` and `languages/de/`, matching core's structure |
| **File names** | ✅ | `ticketding.json` (plugin namespace) and `notifications.json`, which the doc says core merges into its own namespace; used for the `notificationType-*` labels core looks up |
| **Key parity** | ✅ | `en-GB` and `de` have the same keys; all statically and dynamically built keys exist |
| **Arguments** | ✅ | Server notifications use `translator.compile` with `translator.escape`d titles, as core does (finding 12) |
| **ACP page** | ⚪ | `ticketding.tpl` and `admin.js` are English only. The quickstart ACP page is English only too |

**Verdict:** Compliant.

---

## 7. Hooks ([docs](https://docs.nodebb.org/development/plugins/hooks/))

The docs require filters to "always `return` the payload" in the same shape. Each filter was checked against where core fires it:

| Hook | Core payload (source) | Status |
|------|-----------------------|--------|
| `static:app.load` | `{ router, middleware }` | ✅ |
| `static:api.routes` | `{ router, middleware, helpers }` (`routes/write/index.js`) | ✅ |
| `filter:admin.header.build` | header object (`middleware/render.js`) | ✅ returns `header` |
| `filter:navigation.available` | array (`navigation/admin.js`) | ✅ returns a new array of the same shape |
| `filter:topics.get` | `{ topics, uid }` (`topics/index.js:162`) | ✅ |
| `filter:topic.build` | `{ req, res, templateData }` (`middleware/render.js:52`) | ✅ Uses only the topic `templateData` |
| `filter:topic.getPosts` | `{ topic, uid, posts }` (`topics/posts.js:71`) | ✅ every branch of `injectAnswer` returns `hookData` |
| `filter:topic.thread_tools` | `{ topic, uid, tools }`, fired in three places | ✅ In `privileges/topics.js:32` the topic has no `isTicket` field; there core only counts the tools, so the wrong label has no effect |
| `filter:post.tools` | `{ pid, post, uid, tools }` (`socket.io/posts/tools.js`) | ✅ |
| `filter:post.getPostSummaryByPids` | `{ posts, uid }` (`posts/summary.js`) | ✅ |
| `filter:topicEvents.init` | `{ types }` (`topics/events.js:96`) | ✅ |
| `filter:user.notificationTypes` | `{ types, privilegedTypes }` | ✅ |
| `filter:rewards.conditions` | array (`rewards/admin.js`) | ✅ |
| `action:topic.save` | `{ topic, data }` | ✅ |
| `action:topic.reply` | `{ post, data }` | ✅ |
| `action:topic.move` | clone of data plus `fromCid`, `toCid`, `tid` (`topics/tools.js`) | ✅ |
| `action:topics.purge` | `{ topics, uid }` | ✅ Uses the new hook; `action:topic.purge` is deprecated since v4.9.0 (`plugins/hooks.js`) |
| `action:post.delete` | `{ post, uid }` (`posts/delete.js`) | ✅ |
| `action:posts.purge` | `{ posts, uid }` (`posts/delete.js:92`) | ✅ |

The hooks doc warns that `filter:<template>.build` may fire outside that page. `onTopicBuild` reads only `templateData` fields that core sets for the topic template.

**Verdict:** Compliant.

---

## 8. Widgets ([docs](https://docs.nodebb.org/development/widgets/))

⚪ Not applicable. No widget is registered; staff UI uses `filter:topic.thread_tools` and `filter:post.tools`.

---

## 9. Static directories & security ([statics](https://docs.nodebb.org/development/plugins/statics/))

- No `staticDirs`.
- All API routes require login; staff and admin routes have their own guards; `/tickets` filters by read access.
- Bulk endpoint caps input at 100 tids.
- Per-topic API routes and notifications check read access (findings 2, 3).
- System, privilege and hidden groups cannot be assigned (finding 6).
- Topic titles are escaped on the dashboard and in notification text (findings 11, 12).

**Verdict:** Compliant.

---

## 10. Database

- NodeBB `database` API only; keys in `lib/keys.js` under the `ticketding:` prefix, plus `ticket*` fields on topic hashes.
- `lib/migrate.js` is an admin-started import from nodebb-plugin-question-and-answer and nodebb-plugin-internalnotes. It leaves the old keys in place and can be run again. It is not a schema upgrade, so `upgrades` is not needed yet.

**Verdict:** Compliant.

---

## 11. Style guide, lint & tests ([style guide](https://docs.nodebb.org/development/style-guide/))

- The style guide says third-party plugins are "free to disregard" the Airbnb style guide but are encouraged to follow it.
- `npm run lint` passes. The config is a minimal custom one with almost no style rules. The quickstart uses `eslint-config-nodebb` (server) and `eslint-config-nodebb/public` (client), which apply core's rules.
- `npm test` passes: 7 unit tests for `lib/status-machine.js` and `lib/lock.js`. CI also runs the e2e flow (`test/e2e/flow.mjs`) against NodeBB v4.14.3 and v4.17.0 on Redis, and v4.17.0 on MongoDB with two instances. Besides the ticket lifecycle, it covers read access on the API, bulk actions, assignments and notifications, escaping of titles on the dashboard, in notifications and in the JSON-LD, deleted posts, the dashboard loading rules, the note length limit and answer rewards. The client-side escaping from finding 1 has no automated test.

**Verdict:** Compliant. Recommended: switch to `eslint-config-nodebb`.

---

## Summary

| Area | Result |
|------|--------|
| plugin.json | ✅ Compliant |
| package.json / nbbpm | ✅ Compliant |
| library.js | ✅ Compliant |
| Client | ✅ Escaping fixed (finding 1) |
| Templates | ✅ Compliant |
| i18n | ✅ Compliant |
| Hooks | ✅ Compliant |
| Widgets | ⚪ Not applicable |
| Security | ✅ Findings 1 to 3, 6 and 11 to 14 fixed |
| Database | ✅ Compliant |
| Style / lint / tests | ✅ Compliant; `eslint-config-nodebb` recommended |
