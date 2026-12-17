# Sheet Logging Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Cloudflare Worker logs each person's customer WhatsApp messages to that person's Google Sheet, skips and erases friends and family listed in their "Don't log" sheet, and can be deployed as one separate copy per person.

**Architecture:** One codebase, deployed once per person (`PERSON=gavrie|alice|bob|carol`). Each copy answers `POST /<person>/webhook` on `wa.example.com`, reads its "Don't log" list through a Google service account (cached in memory for 60 s), appends rows to its log with the Sheets API, and erases friends with Kapso's Platform API. Small modules with injected `fetch` and clock so everything runs under `node --test`.

**Tech Stack:** Cloudflare Workers (`cf` CLI 1.1, `cloudflare.config.ts`), plain JavaScript ES modules, WebCrypto (RS256 JWT), Google Sheets API v4, Kapso Platform API, `@kapso/whatsapp-cloud-api` 0.4 (signature check and echo), `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-17-sheet-logging-design.md`. Read it before starting. Agent-facing column docs: `docs/agent-prompts.md`.

## Global Constraints

- Nothing about messages is stored on Cloudflare: no KV, Cache API, D1, R2 or queues. The "Don't log" list lives only in isolate memory, for at most 60 seconds.
- Worker log lines carry only the event name, the message ID (`wamid…`) and an outcome: `logged`, `erased`, `skipped`, `ignored`, `failed`. Never names, phone numbers, or text.
- The Worker only appends to the `Messages` tab (columns A–L) of the log sheet, with `valueInputOption=RAW`. It never edits, deletes or creates anything else.
- Sheet logging failures, list-read failures and erase failures answer Kapso with 500, so Kapso retries. Rare duplicate rows are accepted; no duplicate check.
- No per-person names in code. Everything per person comes from `people/<person>.json` (committed) and `people/<person>.secrets.json` (git-ignored).
- Commits are signed with `~/.ssh/id_ed25519_claude_code` via the settings env; check with `git config --show-scope --get user.signingkey` (scope `command`). No co-author lines in commit messages. Check `git status` is clean before starting each task.
- Anything that deploys, changes Kapso, Cloudflare DNS/WAF, or Google sharing needs Gavrie's explicit approval at that step.

## Review Focus

1. Numbers Alice types or pastes in many shapes (`050-123-4567`, `+972 50 123 4567`, `00972501234567`, with invisible RTL marks from a phone's contacts) must all match `972501234567`. Test in Task 1.
2. Junk in the "Don't log" column A (a Hebrew header, a name typed in the wrong column, blank rows) must be ignored, not crash the Worker or match everyone. Test in Task 4.
3. A friend who writes several messages in a row: the second erase returns 404 because the contact is already gone; that must count as success, not loop on retries. Test in Task 5.
4. A Google access token that expires while the isolate is still alive must be refreshed, not reused. Test in Task 3.
5. Message times around Israel's daylight-saving changes must land on the right local hour in "Sent at". Test in Task 2.

---

### Task 1: Test runner and phone normalization

**Files:**
- Modify: `package.json` (add `"test": "node --test test/"`)
- Create: `src/phone.js`
- Test: `test/phone.test.js`

**Interfaces:**
- Produces: `normalizePhone(raw: unknown): string | null`: digits only, international form without `+` (e.g. `"972501234567"`); `null` when fewer than 8 digits remain or input isn't a string/number.

- [ ] **Step 1: Write the failing tests** in `test/phone.test.js` (`node:test`, `node:assert/strict`):
  - `normalizePhone("050-123-4567") === "972501234567"`
  - `normalizePhone("+972 50 123 4567") === "972501234567"`
  - `normalizePhone("00972501234567") === "972501234567"`
  - `normalizePhone("972501234567") === "972501234567"`
  - `normalizePhone("‏+972 50-123-4567‎") === "972501234567"` (RTL/LTR marks)
  - `normalizePhone("+1 (555) 123-4567") === "15551234567"`
  - `normalizePhone(972501234567) === "972501234567"`
  - `normalizePhone("טלפון")`, `normalizePhone("")`, `normalizePhone("123")`, `normalizePhone(null)` all `=== null`
- [ ] **Step 2: Run** `npm test` and confirm the tests fail (module not found).
- [ ] **Step 3: Implement `normalizePhone` in `src/phone.js`.** Order: stringify numbers, keep digits only, drop a leading `00`, else turn a single leading `0` into `972`, then apply the 8-digit minimum.
- [ ] **Step 4: Run** `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** `src/phone.js test/phone.test.js package.json`: "Add phone number normalization".

### Task 2: From a Kapso event to a log row

**Files:**
- Create: `src/event.js`
- Test: `test/event.test.js`, `test/fixtures/events.js` (made-up numbers and names only, never real ones; payloads shaped like the spec's Kapso docs examples: text received, text sent with `origin: "business_app"`, audio with transcript, image, location, a reply with `message.context.id`, a username-only sender with no phone fields)

**Interfaces:**
- Consumes: `normalizePhone` (Task 1).
- Produces:
  - `LOGGED_EVENTS: Set<string>` = `whatsapp.message.received`, `whatsapp.message.sent`.
  - `otherParty(event): string | null`: normalized phone of the customer/friend: `conversation.phone_number`, else `message.from` (inbound) or `message.to` (outbound).
  - `toSheetsDateTime(epochSeconds: number, timeZone: string): number`: a Sheets date serial (days since 1899-12-30) of the local wall-clock time in `timeZone`.
  - `eventToRow(event, timeZone: string): Array<string|number>`: exactly 12 cells in spec column order A–L.

- [ ] **Step 1: Write the failing tests.**
  - `otherParty` returns `"972501234567"` for the received fixture, the recipient for the sent fixture, `null` for the username-only fixture.
  - `toSheetsDateTime(1797519908, "Asia/Jerusalem")` equals the serial for 2026-12-17 17:05:08 (winter, UTC+2); a July 2026 timestamp is UTC+3; `Math.abs(result - expected) < 1/86400`.
  - `eventToRow(textReceived)` deep-equals `[serial, "in", "+972501234567", "Test Customer", "text", "world", "", "wamid…", "", "<conv id>", "cloud_api", JSON]`, where the last cell parses back to the fixture.
  - Sent fixture → direction `"out"`, origin `"business_app"`.
  - Audio fixture → Text is `message.kapso.content` (includes `Transcript:`), Media link is `message.kapso.media_url`.
  - Location fixture → Text contains name, address and `32.0,34.7`-style coordinates.
  - Reply fixture → column I is `message.context.id`.
  - A fixture whose text is `"=1+1"` keeps `"=1+1"` in column F.
  - An event padded to 60,000 characters → column L has length 50,000.
- [ ] **Step 2: Run** `npm test`; the new tests fail.
- [ ] **Step 3: Implement `src/event.js`.** For `toSheetsDateTime`, read the local parts with `Intl.DateTimeFormat(…, { timeZone, hourCycle: "h23", year…second })`, build `Date.UTC(parts)`, then `ms / 86400000 + 25569`. Missing values become `""`.
- [ ] **Step 4: Run** `npm test`; all pass.
- [ ] **Step 5: Commit**: "Turn Kapso message events into log rows".

### Task 3: Google service-account auth and Sheets calls

**Files:**
- Create: `src/google.js`
- Test: `test/google.test.js`

**Interfaces:**
- Produces:
  - `createGoogle({ serviceAccountKey: string, fetch, now = Date.now })` → `{ getValues(spreadsheetId, range): Promise<string[][]>, appendRows(spreadsheetId, range, rows): Promise<void> }`. `serviceAccountKey` is the JSON key file contents.
  - The access token is cached inside the returned object and refreshed when less than 60 s remain.
  - Non-2xx responses throw an `Error` whose message has the status but no response body.

- [ ] **Step 1: Write the failing tests** with a fake `fetch` that records requests and a test key made by `crypto.subtle.generateKey` (RSASSA-PKCS1-v1_5, SHA-256), exported as PKCS#8 PEM inside a fake key JSON (`client_email`, `private_key`, `token_uri`).
  - The first `getValues` POSTs to `https://oauth2.googleapis.com/token` with `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer`. The JWT's claims are `iss = client_email`, `scope = "https://www.googleapis.com/auth/spreadsheets"`, `aud = token_uri`, and `exp - iat === 3600`. Its signature verifies with the public key.
  - `getValues("S", "'Don''t log'!A2:A")` GETs `https://sheets.googleapis.com/v4/spreadsheets/S/values/'Don''t%20log'!A2%3AA` (or an equivalent encoding) with `Authorization: Bearer <token>`, and returns `values` (or `[]` when absent).
  - `appendRows("S", "Messages!A:L", rows)` POSTs to `…/values/Messages!A%3AL:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS` with body `{ values: rows }`.
  - Two calls 10 minutes apart make one token request. A call after `now` passes `expires_in - 30` seconds makes a second one (Review Focus 4).
  - A 403 from Sheets rejects with a message containing `403`.
- [ ] **Step 2: Run** `npm test`; the new tests fail.
- [ ] **Step 3: Implement `src/google.js`.** Import the key with `crypto.subtle.importKey("pkcs8", …, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" })`. Base64url-encode the header and claims, sign, and exchange the JWT for a token.
- [ ] **Step 4: Run** `npm test`; all pass.
- [ ] **Step 5: Commit**: "Add Google service-account auth and Sheets calls".

### Task 4: "Don't log" list with a one-minute memory cache

**Files:**
- Create: `src/dont-log.js`
- Test: `test/dont-log.test.js`

**Interfaces:**
- Consumes: `normalizePhone`; `google.getValues`.
- Produces: `createDontLogList({ google, spreadsheetId, now = Date.now, ttlMs = 60_000 })` → `{ has(normalizedPhone: string): Promise<boolean> }`. Reads range `'Don''t log'!A2:A`. Errors propagate; a failed read leaves no cached list behind.

- [ ] **Step 1: Write the failing tests** with a fake `google`:
  - Rows `[["050-123-4567"], [], ["Avi"], ["+1 555 123 4567"], ["טלפון"]]`: `has("972501234567")` and `has("15551234567")` are true; `has("972500000000")` is false (Review Focus 2).
  - Two `has` calls 30 s apart → one `getValues`. A call 61 s later → a second one.
  - `getValues` rejects → `has` rejects. The next call retries instead of using a stale or empty list.
- [ ] **Step 2: Run** `npm test`; the new tests fail.
- [ ] **Step 3: Implement** `src/dont-log.js` (a `Set` plus a load timestamp in a closure).
- [ ] **Step 4: Run** `npm test`; all pass.
- [ ] **Step 5: Commit**: "Read the Don't log list with a one-minute cache".

### Task 5: Kapso calls: erase and echo

**Files:**
- Create: `src/kapso.js` (the echo moves here from `src/index.js`, unchanged in behavior)
- Test: `test/kapso.test.js`

**Interfaces:**
- Produces:
  - `eraseContact({ apiKey, baseUrl = "https://api.kapso.ai/platform/v1", fetch }, normalizedPhone: string): Promise<void>`. Sends `DELETE {baseUrl}/whatsapp/contacts/%2B<digits>` with `X-API-Key`. 204 and 404 resolve; anything else throws with the status only.
  - `sendEcho({ apiKey, baseUrl, fetch }, event): Promise<void>`: today's `echo()` behavior. It never throws; failures go to `console.error` with the message ID only.

- [ ] **Step 1: Write the failing tests:**
  - The erase request has method, URL and header as above.
  - Erase on 204 resolves. Erase on 404 resolves (Review Focus 3). Erase on 500 rejects with `500` in the message.
  - `sendEcho` with a received text event calls the Meta proxy `…/messages` with `context.message_id` set to the event's message ID. `sendEcho` with an outbound event makes no request.
- [ ] **Step 2: Run** `npm test`; the new tests fail.
- [ ] **Step 3: Implement** `src/kapso.js`. Keep the SDK `fetch` wrapper comment from today's code.
- [ ] **Step 4: Run** `npm test`; all pass.
- [ ] **Step 5: Commit**: "Add Kapso erase, move echo into its own module".

### Task 6: Handling one delivery

**Files:**
- Create: `src/handle.js`
- Test: `test/handle.test.js`

**Interfaces:**
- Consumes: `LOGGED_EVENTS`, `otherParty`, `eventToRow` (Task 2); a `dontLog.has` (Task 4); `appendRows` (Task 3); `eraseContact` (Task 5).
- Produces: `handleDelivery(eventName: string, events: object[], deps) → Promise<{ status: 200 | 500, echoes: object[] }>`.
  - `deps = { dontLog, appendRows(rows), eraseContact(phone), sheetLogging: boolean, echo: boolean, timeZone, log(line: object) }`.
  - `echoes` lists the inbound customer events to echo after answering.

Behavior (spec "Flow for each Kapso delivery"):
- An event name not in `LOGGED_EVENTS`: log outcome `ignored` and return 200.
- For each event:
  - No other party: `skipped`.
  - Listed: erase, outcome `erased`.
  - Otherwise: collect its row and mark it `logged`.
- All collected rows go in one `appendRows` call, and only if `sheetLogging` is on.
- Any thrown error: log `failed` and return 500.
- Erases happen before the append.

- [ ] **Step 1: Write the failing tests** with fakes:
  - Customer received → one append with one row, status 200, `echoes` has the event when `echo` is true and is empty when false.
  - Friend received → `eraseContact("972…")`, no append, no echo.
  - Friend outbound (`whatsapp.message.sent`, `to` is the friend) → erase.
  - Username-only → no append, no erase, status 200.
  - `whatsapp.message.delivered` → status 200, nothing called.
  - `sheetLogging: false` → no append; a friend is still erased.
  - `dontLog.has` rejects → 500. `appendRows` rejects → 500. `eraseContact` rejects → 500.
  - A batch of [customer, friend, customer] → one erase, one `appendRows` call with 2 rows.
  - Every `log` call's JSON contains none of the fixture's phone digits, contact name or message text.
- [ ] **Step 2: Run** `npm test`; the new tests fail.
- [ ] **Step 3: Implement** `src/handle.js`.
- [ ] **Step 4: Run** `npm test`; all pass.
- [ ] **Step 5: Commit**: "Decide per delivery: log, erase or skip".

### Task 7: Worker entry point and per-person config

**Files:**
- Modify: `src/index.js` (rewrite around `handleDelivery`)
- Modify: `cloudflare.config.ts`
- Create: `people/gavrie.json`, `people/README.md` (file format, one paragraph)
- Create: `scripts/deploy.sh` (usage `scripts/deploy.sh <person> [--dry-run]`)
- Modify: `.gitignore` (add `people/*.secrets.json`), `package.json` (drop `deploy`; `dev` becomes `PERSON=${PERSON:-gavrie} cf dev`)
- Test: `test/index.test.js`

**Interfaces:**
- Consumes: everything above.
- `people/<person>.json`: `{ "person", "kapsoPhoneNumberId", "logSheetId", "dontLogSheetId", "timeZone": "Asia/Jerusalem", "sheetLogging": true, "echo": true, "cloudflareLogs": true }`.
- `people/<person>.secrets.json` (git-ignored): `{ "KAPSO_WEBHOOK_SECRET", "KAPSO_API_KEY", "GOOGLE_SERVICE_ACCOUNT_KEY" }`. The last one is the whole key file as one JSON string.
- Worker env:
  - From settings, as text bindings: `PERSON`, `LOG_SHEET_ID`, `DONT_LOG_SHEET_ID`, `TIME_ZONE`, `SHEET_LOGGING` (`on`/`off`), `ECHO` (`on`/`off`).
  - Secrets: the three above, plus the existing optional `KAPSO_API_BASE_URL` for local mocks. Add a matching optional `KAPSO_PLATFORM_BASE_URL`.
- Config:
  - `name: "kapso-whatsapp-" + person`.
  - `triggers: [triggers.fetch({ pattern: "wa.example.com/" + person + "/*", zone: "example.com" })]`.
  - No `domains`.
  - `observability.logs.enabled` comes from `cloudflareLogs`.
  - Without `PERSON`, or with no matching file, it throws with a clear message.

- [ ] **Step 1: Write the failing tests** for `default.fetch` in `test/index.test.js`. Stub `globalThis.fetch` for Google and Kapso; sign bodies with HMAC-SHA256 hex like today's tests.
  - `POST /gavrie/webhook` with a valid signature and a customer event → 200, and the Sheets append was called.
  - The same request to `/alice/webhook` → 404. `GET /gavrie/webhook` → 404.
  - A bad signature → 401.
  - With Google failing → 500.
  - With `ECHO: "on"`, `ctx.waitUntil` received a promise. With `"off"` it was not called.
- [ ] **Step 2: Run** `npm test`; the new tests fail.
- [ ] **Step 3: Implement** `src/index.js`. It builds `deps` from `env` once per isolate (the Google client and list cache live at module scope, keyed by `PERSON`), then calls `handleDelivery`, binding `appendRows: rows => google.appendRows(LOG_SHEET_ID, "Messages!A:L", rows)` and `eraseContact: phone => eraseContact({ apiKey, baseUrl: KAPSO_PLATFORM_BASE_URL, fetch }, phone)`. Also update `cloudflare.config.ts`, the people files, and `scripts/deploy.sh`, which runs `PERSON=<person> cf deploy --secrets-file people/<person>.secrets.json` and passes `--dry-run` through.
- [ ] **Step 4: Run** `npm test` (all pass), then `PERSON=gavrie npx cf deploy --dry-run`. Expected: the build succeeds and shows Worker `kapso-whatsapp-gavrie` with route `wa.example.com/gavrie/*` and no custom domain. `cf deploy --dry-run` without `PERSON` fails with the clear message.
- [ ] **Step 5: Commit**: "One Worker copy per person, configured from people/<person>.json".

### Task 8: Kapso webhook script and the add-a-person checklist

**Files:**
- Create: `scripts/kapso-webhook.mjs` (usage `node scripts/kapso-webhook.mjs <person> [--dry-run]`)
- Create: `docs/adding-a-person.md`
- Modify: `package.json`: add `"kapso-webhook": "node scripts/kapso-webhook.mjs"`

**Interfaces:**
- `kapso-webhook.mjs` reads `people/<person>.json` and `.secrets.json`. On `https://api.kapso.ai/platform/v1/whatsapp/phone_numbers/{kapsoPhoneNumberId}/webhooks` it finds the webhook whose URL is `https://wa.example.com/<person>/webhook` or the old `https://wa.example.com/webhook`. It then updates or creates it with `{ whatsapp_webhook: { url, kind: "kapso", secret_key, active: true, events: ["whatsapp.message.received", "whatsapp.message.sent"] } }`. Check the update method (PATCH `/whatsapp/webhooks/{id}`) in Kapso's API reference before writing it. `--dry-run` prints the payload with `secret_key` hidden and sends nothing.

- [ ] **Step 1: Write the script.** Verify with `node scripts/kapso-webhook.mjs gavrie --dry-run`: it prints the new URL and the two events, with the secret hidden.
- [ ] **Step 2: Write `docs/adding-a-person.md`**, one numbered checklist covering the spec's "Adding a person" section:
  - Kapso project, with "Don't share chats" in bold.
  - Google Cloud project, Sheets API, service account and key. Note the `iam.disableServiceAccountKeyCreation` policy and the external-sharing exception.
  - Shared Drive with the two spreadsheets, and their tabs and headers:
    - `Messages`: row 1 holds the spec's 12 column names, column A uses date-time format `yyyy-mm-dd hh:mm:ss`, and the spreadsheet time zone is `Asia/Jerusalem`.
    - `Don't log`: row 1 holds `Phone`, `Name or note`.
  - Sharing: the service account is Editor on the log and Viewer on the list.
  - `people/<person>.json` and `.secrets.json`.
  - `scripts/deploy.sh <person>`.
  - Firewall rule update: the exact `cf rulesets` command, with an expression that allows `POST` to each `/<person>/webhook` (`http.request.uri.path in {…}`).
  - `npm run kapso-webhook -- <person>`.
  - Testing with one message.
- [ ] **Step 3: Commit**: "Add Kapso webhook script and add-a-person checklist".

### Task 9: Set up Gavrie's copy on Google (needs Gavrie)

**Files:**
- Create: `people/gavrie.secrets.json` (git-ignored; never printed)
- Modify: `people/gavrie.json` (sheet IDs)

- [ ] **Step 1: Gavrie** creates the Google Cloud project, enables the Sheets API, creates the service account and a JSON key, and saves it at a path they tell you. Never print the key.
- [ ] **Step 2: Reorganise the existing log** "WhatsApp message log" spreadsheet with the Google Sheets connector:
  - Rename tab `Messages` to `Apps Script test`, and keep it.
  - Add a new `Messages` tab with the 12-column header and the date-time format on column A.
  - Read it back to verify.
- [ ] **Step 3: Create** the "WhatsApp Don't log" spreadsheet with the Drive connector, with a `Don't log` tab and its header. Ask Gavrie which numbers to put in it; for the first test, leave it empty except the header.
- [ ] **Step 4: Ask Gavrie** for approval to share both files with the service account's email (Editor on the log, Viewer on the list), then share them.
- [ ] **Step 5: Write** `people/gavrie.secrets.json`. `KAPSO_WEBHOOK_SECRET` and `KAPSO_API_KEY` come from `.env`; `GOOGLE_SERVICE_ACCOUNT_KEY` comes from the key file. Use `jq`, without printing values. Fill the sheet IDs into `people/gavrie.json`.
- [ ] **Step 6: Check locally against the real sheets.** Run `PERSON=gavrie KAPSO_PLATFORM_BASE_URL=http://localhost:4010 npm run dev` with a mock on port 4010 that records erase calls, then POST signed fake events:
  - a customer event: a row appears in `Messages`;
  - an event from a number added to the list: no row, and the mock received one `DELETE`;
  - `/alice/webhook`: 404.
  
  Afterwards, delete the test rows and remove the test number from the list.
- [ ] **Step 7: Commit** `people/gavrie.json`: "Point Gavrie's copy at its sheets".

### Task 10: Switch the Sandbox to the new Worker (needs approval at each step)

- [ ] **Step 1: Show Gavrie** the steps below and get approval to run them.
- [ ] **Step 2: Deploy** with `scripts/deploy.sh gavrie`. A route Worker runs in front of a Custom Domain Worker, so `wa.example.com/gavrie/*` is served by the new Worker as soon as it is deployed. Nothing changes for Kapso yet: it still posts to `/webhook` until Step 5.
- [ ] **Step 3: Switch the hostname over.**
  - Remove the custom domain from the old Worker `kapso-whatsapp-webhook`, then delete that Worker.
  - If its DNS record went with it, create a proxied `AAAA wa → 100::` record for `wa.example.com`.
  - Check that `curl -X POST https://wa.example.com/gavrie/webhook` without a signature returns 401.
- [ ] **Step 4: Update the WAF rule** `<rule-id>` in ruleset `<ruleset-id>` so it only lets `POST /gavrie/webhook` through. Check:
  - `GET` on that path → 403;
  - `POST /webhook` → 403;
  - an unsigned `POST /gavrie/webhook` → 401.
- [ ] **Step 5: Run** `npm run kapso-webhook -- gavrie`, so the Sandbox webhook points at the new URL and sends received and sent events.
- [ ] **Step 6: Update** `messages.sh` to tail `kapso-whatsapp-${1:-gavrie}`, and check that it shows outcome lines.
- [ ] **Step 7: Gavrie sends** a WhatsApp text message and a voice note to the Sandbox number. Record in the spec's risk list whether the voice note's row already has its transcript and whether its media link opens without a Kapso login. Check for:
  - a row in the new `Messages` tab;
  - the echo arriving;
  - the echo's own `sent` row with origin `cloud_api`;
  - Worker log lines without text or numbers.
- [ ] **Step 8: Commit** `messages.sh`: "Tail per-person Workers".

### Task 11: Remove the Apps Script prototype

- [ ] **Step 1: Turn off** the Kapso workflow with `npm run sheet-log -- --deactivate`. Ask Gavrie before deleting the workflow (`DELETE /platform/v1/workflows/<workflow-id>`, after checking the endpoint in the API reference).
- [ ] **Step 2: Ask Gavrie** to archive the Apps Script web app deployment (Deploy → Manage deployments).
- [ ] **Step 3: Delete** `apps-script/`, `sheet-log-workflow.mjs` and its npm script. Remove `SHEET_LOG_*` from `.env.example`, and from `.env` with `sed`, without printing it.
- [ ] **Step 4: Run** `npm test` (all pass) and `rg -n "sheet-log|SHEET_LOG|apps-script"`, which should only match docs that describe history.
- [ ] **Step 5: Commit**: "Remove the Apps Script prototype".
