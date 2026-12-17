# Stop Switch and Status Line Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `Stop` checkbox in each person's "Don't log" spreadsheet halts the Worker for that person, and a `Status` tab in their log spreadsheet shows whether it is running and when it last logged and checked a message.

**Architecture:** The "Don't log" list module also reads `Control!B1` (same one-minute memory cache) and answers `isStopped()`. `handleDelivery` checks it first and, when stopped, drops every message event. After handling, it asks the caller to write the status. The Worker entry turns that into one Sheets `values:batchUpdate` on `Status!B1:B3`. Status writes are best effort.

**Tech Stack:** Cloudflare Worker (plain JS ES modules), Google Sheets API v4, `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-17-stop-switch-and-status-design.md` (builds on `docs/superpowers/specs/2026-12-17-sheet-logging-design.md`).

## Global Constraints

- Running only if `Control!B1` is exactly the boolean `false` (read with `valueRenderOption=UNFORMATTED_VALUE`). Anything else, or a missing `Control` tab, means stopped.
- When stopped: no append, no erase, no echo. Answer 200. Log `{event, messageId, outcome: "stopped"}` per message event.
- Other Google read failures keep today's behavior: 500.
- Status cells: `Status!B1` = `"running"` or `"stopped"`; `Status!B2` = Sheets date-time of the last append (only when rows were appended); `Status!B3` = Sheets date-time of this handling. Written with `valueInputOption=RAW` in one `values:batchUpdate`.
- A failed status write logs `{event, messageId: null, outcome: "status_failed"}` and never changes the answer to Kapso.
- The Worker writes only appends to `Messages` and the `Status!B1:B3` cells. Nothing is stored on Cloudflare. Log lines never carry names, numbers, text or exception messages.
- Repo rules: work on `dev`; signed commits with Claude's key; no attribution lines; never read `.env` or `people/*.json`; no deploys; no live API calls in tests.

## Review Focus

1. A checkbox the person deleted, leaving `B1` empty, must mean stopped, not running. Test in Task 2.
2. The text `FALSE` typed into `B1` instead of a checkbox must mean stopped; only the boolean `false` runs. Test in Task 2.
3. A missing or renamed `Control` tab (Sheets answers 400) must mean stopped and answer 200, not 500 with endless retries. Test in Task 2, and end to end in Task 4.
4. A missing `Status` tab must not make a message fail. Test in Task 4.
5. A friend writing while stopped must not be erased. Test in Task 3.

---

### Task 1: Google client: error status, batch value updates

**Files:**
- Modify: `src/google.js`
- Test: `test/google.test.js`

**Interfaces:**
- Produces:
  - Errors thrown for non-2xx Sheets or token responses carry a numeric `status` property; the message is unchanged (status only, no body).
  - `google.batchUpdateValues(spreadsheetId: string, data: Array<{ range: string, values: any[][] }>): Promise<void>`: `POST {SHEETS}/{id}/values:batchUpdate` with body `{ valueInputOption: "RAW", data }`.

- [ ] **Step 1: Write the failing tests**
  - `getValues` on a 400 response rejects with an error whose `.status === 400` and whose message contains `400` but not the response body.
  - `batchUpdateValues("S", [{ range: "Status!B1", values: [["running"]] }])` POSTs to `https://sheets.googleapis.com/v4/spreadsheets/S/values:batchUpdate` with the bearer token and JSON body `{ valueInputOption: "RAW", data: [{ range: "Status!B1", values: [["running"]] }] }`.
- [ ] **Step 2: Run** `npm test`. The new tests fail.
- [ ] **Step 3: Implement** both changes in `src/google.js`.
- [ ] **Step 4: Run** `npm test`. All pass.
- [ ] **Step 5: Commit**: "Google client: error status codes and batch value updates".

### Task 2: Read the stop switch with the list

**Files:**
- Modify: `src/dont-log.js`
- Test: `test/dont-log.test.js`

**Interfaces:**
- Consumes: `google.getValues(id, range, { valueRenderOption })`; errors with `.status` (Task 1).
- Produces: `createDontLogList(...)` returns `{ has(normalizedPhone): Promise<boolean>, isStopped(): Promise<boolean> }`.
  - Both use the same load and the same cache: at most `ttlMs`, memory only, and a failed load caches nothing.
  - One load reads `'Don''t log'!A2:A` and `Control!B1`, both `UNFORMATTED_VALUE`.
  - Stopped unless `Control!B1` is the boolean `false`.
  - A `Control!B1` read failing with `.status === 400` means stopped and is cached like a normal load. Any other failure propagates.

- [ ] **Step 1: Write the failing tests.** The fake `getValues` is keyed by range.
  - `B1` = `false` → `isStopped()` is false.
  - `B1` = `true` → true.
  - `B1` cell absent (`[]`, or values missing) → true.
  - `B1` = `"FALSE"` (a string) → true.
  - Control read rejects with `{ status: 400 }` → `isStopped()` is true, and `has()` still answers from the list.
  - Control read rejects with `{ status: 503 }` → `isStopped()` rejects.
  - One load serves `has()` and `isStopped()` within 60 s. After 61 s both reload, and the switch flipping from `true` to `false` is seen.
- [ ] **Step 2: Run** `npm test`. The new tests fail.
- [ ] **Step 3: Implement** in `src/dont-log.js`. Keep the existing `has()` behavior and tests.
- [ ] **Step 4: Run** `npm test`. All pass.
- [ ] **Step 5: Commit**: "Read the Stop switch with the Don't log list".

### Task 3: Stop and status in the delivery handler

**Files:**
- Modify: `src/handle.js`
- Test: `test/handle.test.js`

**Interfaces:**
- Consumes: `deps.dontLog.isStopped()` (Task 2).
- Produces: new dependency `deps.writeStatus({ state: "running" | "stopped", logged: boolean }): Promise<void>`.
  - It is called once per delivery of a message event (`LOGGED_EVENTS`) that ends with status 200: after the work, before returning. `logged` is true when `appendRows` was called and succeeded.
  - It is not called for ignored events or on the 500 path.
  - If it rejects: log `{ event, messageId: null, outcome: "status_failed" }` and still return the same result.

Behavior:
- For a message event, `isStopped()` comes first. If it rejects: 500, logged as `failed` with `error: "dont_log"`.
- If it is true:
  - log `stopped` for each event;
  - call no `has`, `eraseContact` or `appendRows`;
  - write the status as `{ state: "stopped", logged: false }`;
  - return `{ status: 200, echoes: [] }`.

- [ ] **Step 1: Write the failing tests.**
  - Stopped: a customer event gives status 200, no append, `echoes` empty, a log line `outcome: "stopped"`, and `writeStatus` called with `{ state: "stopped", logged: false }`.
  - Stopped: a friend event calls no erase (Review Focus 5).
  - Running: a customer event calls `writeStatus` with `{ state: "running", logged: true }`. With `sheetLogging: false` it gets `logged: false`.
  - Running: a friend-only delivery calls `writeStatus` with `{ state: "running", logged: false }`.
  - `writeStatus` rejects: the result is unchanged, and a log line `{ outcome: "status_failed" }` holds no exception text.
  - `isStopped` rejects: status 500, `writeStatus` not called.
  - `whatsapp.message.delivered`: neither `isStopped` nor `writeStatus` is called.
  - Every existing test gets fakes `isStopped: async () => false` and `writeStatus: async () => {}`.
- [ ] **Step 2: Run** `npm test`. The new tests fail.
- [ ] **Step 3: Implement** in `src/handle.js`.
- [ ] **Step 4: Run** `npm test`. All pass.
- [ ] **Step 5: Commit**: "Stop switch and status writes in the delivery handler".

### Task 4: Wire the status write in the Worker

**Files:**
- Modify: `src/index.js`
- Test: `test/index.test.js`

**Interfaces:**
- Consumes: `google.batchUpdateValues` (Task 1); `toSheetsDateTime(epochSeconds, timeZone)` from `src/event.js`; `deps.writeStatus` (Task 3).
- `writeStatus({ state, logged })` is bound to one `google.batchUpdateValues(env.LOG_SHEET_ID, data)` call, where `data` holds:
  - `Status!B1` = `[[state]]`;
  - `Status!B3` = `[[now]]`;
  - when `logged`, also `Status!B2` = `[[now]]`;
  - `now` = `toSheetsDateTime(Date.now() / 1000, env.TIME_ZONE)`.

- [ ] **Step 1: Write the failing tests**, using the existing stubbed-`fetch` setup:
  - A customer delivery makes one `values:batchUpdate` request to the log sheet, with ranges `Status!B1` (`"running"`), `Status!B2` and `Status!B3` (finite numbers).
  - With the stubbed Control read answering `true`: status 200, no append request, and a batchUpdate with `"stopped"` and no `Status!B2`.
  - The Control read answering HTTP 400: status 200, no append (Review Focus 3).
  - The batchUpdate answering HTTP 400 (no `Status` tab): status 200, and the row is still appended (Review Focus 4).
- [ ] **Step 2: Run** `npm test`. The new tests fail.
- [ ] **Step 3: Implement** in `src/index.js`. Update the header comment to name the two places the Worker writes.
- [ ] **Step 4: Run** `npm test` (all pass) and `PERSON=gavrie npx cf deploy --dry-run` (builds).
- [ ] **Step 5: Commit**: "Write the Status tab after each message".

### Task 5: Sheets, docs and a live local check (controller, with the Google connectors)

- [ ] **Step 1:** In Gavrie's "Don't log" spreadsheet, add a `Control` tab:
  - `A1` = `Stop / עצור`;
  - `B1` = an unticked checkbox (data validation `BOOLEAN`, value `FALSE`);
  - `A2` = a short help line in Hebrew and English.

  In his log spreadsheet, add a `Status` tab:
  - labels `State`, `Last message logged`, `Last checked` in `A1:A3`;
  - a help line in `A4`;
  - `B2:B3` formatted `yyyy-mm-dd hh:mm:ss`.

  Read both back.
- [ ] **Step 2:** Docs:
  - `docs/README.he.md`: a section on stopping and restarting, and reading the status, as in the spec.
  - `docs/adding-a-person.md`: the two tabs.
  - `docs/agent-prompts.md`: agents leave `Status` and `Control` alone, in both the Hebrew intro and the English context prompt.
  - The sheet-logging spec's anti-goal line: the Worker also writes `Status!B1:B3`.
- [ ] **Step 3:** Local check against the real sheets, as in the earlier test: `cf dev`, a Kapso mock, signed fake events.
  - Unticked: a row is logged and `Status` shows `running` with both times.
  - Ticked: no row and no erase, `Status` shows `stopped`, and the log line says `stopped`.
  - Unticked again: logging resumes.

  Remove the test rows afterwards, and leave the box unticked.
- [ ] **Step 4:** Commit on `dev`, then `scripts/publish-main.sh` (not pushed).
