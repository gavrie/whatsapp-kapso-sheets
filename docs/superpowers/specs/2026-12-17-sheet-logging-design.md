# Logging customer WhatsApp messages to Google Sheets

Status: draft for review, 2026-12-17

## Why

Alice is a tradesperson (an electrician, say). Customers reach her on her WhatsApp Business number.
She wants every customer conversation in a Google Sheet so that her own AI
agent can plan her week from it: see which customers are active, judge how
likely each one is to follow up, and put dates and times customers mention
into her calendar, which the agent will manage.

Friends and family also write to that number. Their messages must not be
logged or stored anywhere we control, and should be removed from Kapso too.
Alice decides who counts as friends and family.

The same setup is needed for three people: Alice, Bob and Carol. Each has
their own number, their own log, and their own "Don't log" list. None of them
may see another's data. Later each will have their own service account and
permissions, so that Gavrie could in principle remove themselves as well.
"Alice" below stands for any of them.

This repo is the prototype. It runs on Kapso's shared Sandbox number and on
Gavrie's own Google files today, as Gavrie's own test copy, and is then set
up once per person.

## Goals

- Every customer message, and every reply Alice sends from her phone, becomes
  one row in a log spreadsheet.
- The log is raw material for Alice's agent: as complete and flexible as
  possible, with no analysis done here.
- Alice keeps a "Don't log" list of phone numbers in a separate spreadsheet
  that she edits herself. Messages to or from those numbers are never written
  to the log, and the Worker erases that contact from Kapso.
- Nothing about messages is stored on Cloudflare. The Worker's own logs carry
  IDs and outcomes only, never names, numbers or text, and can be turned off.
- Sheet logging and Cloudflare logging can each be switched off. (The echo,
  a Sandbox test feature, was later removed: the Worker never replies.)
- Each person's setup is a complete, separate copy that shares only the code
  with the others, so it can later be handed to that person entirely.

## Non-goals

- Sentiment analysis, follow-up scoring, scheduling or calendar management.
  Alice's agent does those from the log.
- Reading or answering messages. Alice uses the WhatsApp Business app on her
  phone; the Kapso inbox isn't used.
- Logging delivery or read receipts.
- Keeping friends' messages out of Meta, or out of Kapso for the few seconds
  before the erase runs. Kapso has no way to block a number.

## Anti-goals (would count as failure even if it works)

- A message from a number on the "Don't log" list appears in the log, in
  Cloudflare logs, or in any Cloudflare storage.
- The Worker erases a customer from Kapso.
- The Worker changes anything in the log spreadsheet other than appending
  rows to `Messages` and overwriting `Status!B1:B3` (the status line, added by
  the stop-switch design), so Alice's agent can't rely on the rest of the file.
- One person's messages reach another person's log, or one person's copy
  holds another person's keys or data.

## Constraints

- Kapso delivers events to the existing Worker at
  `https://wa.example.com/webhook`, signed with `KAPSO_WEBHOOK_SECRET`. It
  expects a 2xx within 10 seconds and retries otherwise.
- Kapso's free plan keeps all messages indefinitely; a retention window is a
  paid feature. Erasing a contact (`DELETE /platform/v1/whatsapp/contacts/{identifier}`,
  identifier = E.164 number) deletes its conversations, messages and media,
  asynchronously.
- On the real number, the WhatsApp Business app and Kapso share it (Meta's
  "coexistence"). Replies Alice sends from the app reach Kapso as outbound
  messages with `message.kapso.origin = "business_app"`.
- When Alice connects her number, she must choose "Don't share chats", or her
  whole chat history, friends included, is imported into Kapso. Meta asks
  once and the choice can't be changed.
- Meta is rolling out WhatsApp usernames. For some senders the phone number
  can be missing, with only a business-scoped user ID.
- The Worker is deployed with the `cf` CLI from `cloudflare.config.ts`;
  deploys need Gavrie's approval.
- Kapso's free plan allows one connected number per project.
- While Gavrie owns the Kapso projects and the Cloudflare account, and
  administers the Google Workspace the files live in, they can reach everyone's
  data: Kapso shows all messages to the project owner, and a Workspace admin
  can reach any file in the domain. The design makes removing them possible by
  handing those pieces over; it doesn't make it automatic.

## Approaches considered

1. **The Worker does everything per event (chosen).** It already receives
   every Kapso event and sends the echo. It reads the "Don't log" list,
   appends to the log, or erases the contact. One path, all code in this repo,
   retries come from Kapso.
2. **Kapso workflow posting to an Apps Script web app (current prototype,
   dropped).** Kapso can't follow the redirect Apps Script answers with, so
   every run is marked failed and no step after it can run; the code lives
   outside the repo, and the secret sits in plain text in the workflow.
3. **Log everything and let Alice's agent filter (dropped).** Friends'
   messages would reach the Sheet.
4. **A Cloudflare queue for retries (dropped).** It stores messages on
   Cloudflare. Kapso's retries cover the same need.

For serving several people, Gavrie chose **one complete copy per person**
over one shared setup that routes by phone number. The shared setup needs
less setup and Kapso Pro (three numbers in one project), but one Worker would
hold everyone's keys, a routing bug could put one person's messages in
another's log, and Gavrie could never step out of it.

For addresses, Gavrie chose **one hostname with a path per person**
(`wa.example.com/alice/webhook`) over a subdomain each
(`wa-alice.example.com`): it looks cleaner and needs one DNS record and one
firewall rule. A misrouted event can't leak, because each person's Kapso
project signs with its own secret and the wrong Worker rejects it with 401.
Handing a copy to someone's own Cloudflare account means a new URL on their
domain either way.

For the list, Gavrie chose a **separate spreadsheet** over a tab inside the
log, so Alice's agent can have full access to the log without being able to
change or see who is filtered.

For reading the list, Gavrie chose to **keep it in the Worker's memory for one
minute**: it absorbs bursts while Alice's edits still apply almost at once.
It is never written to KV, the Cache API, or any other Cloudflare storage.

## Design

### One copy per person

Each person (and Gavrie's Sandbox test copy, `gavrie`) gets their own:

| Piece | Alice's copy, for example |
|---|---|
| Kapso project | one number, its own API key, webhook and webhook secret |
| Worker | `kapso-whatsapp-alice`, on the route `wa.example.com/alice/*`, answering only `POST /alice/webhook` |
| Google service account | its own key, shared only on Alice's two spreadsheets |
| Spreadsheets | Alice's log and Alice's "Don't log" list |
| Settings | sheet IDs and switches, below |

- All copies run the same code from this repo. A copy is chosen at deploy
  time by a person name (for example `PERSON=alice`), which picks that
  person's settings and secrets file. Secrets files stay git-ignored. How the
  settings are laid out is the builder's call.
- Nothing in the code lists the people; adding a person is settings and
  setup only.
- The Worker reads its own path prefix from its settings and answers 404 to
  anything else, as today.
- The firewall rule on `wa.example.com` allows only `POST` to each copy's
  `/<name>/webhook` and is updated when a person is added.
- Today's Worker (`kapso-whatsapp-webhook` on the whole hostname
  `wa.example.com`, a "custom domain") becomes the `gavrie` copy on a path
  route, and the Sandbox webhook URL changes to
  `https://wa.example.com/gavrie/webhook`.

### Flow for each Kapso delivery

1. Check the signature as today; reject with 401 if it fails.
2. Ignore events other than `whatsapp.message.received` and
   `whatsapp.message.sent`, answering 200.
3. Find the other party: `conversation.phone_number`, else `message.from`
   (inbound) or `message.to` (outbound). Normalize it (below).
4. No phone number (username-only sender): do nothing, answer 200. See Later.
5. Load the "Don't log" list (cached for one minute).
6. On the list: erase the contact in Kapso, write nothing, answer 200. No echo.
7. Otherwise, if Sheet logging is on: append one row to the log, answer 200.
   Then, if the echo is on and the message is inbound, send the echo after
   answering, as today.
8. If reading the list, erasing or appending fails: answer 500 so Kapso
   retries. Nothing about the message is kept between attempts.

The Sheet work happens before answering Kapso (not in `waitUntil`), so a
failure can turn into a retry. It must finish well within Kapso's 10 seconds.

Duplicates (Gavrie's call): a retry can append a message that was already
written, for example when the first attempt wrote the row but answered Kapso
too late. These rare duplicate rows are accepted. The Worker doesn't check
for them; Alice's agent treats Message ID as unique.

Batches (builder's call): the Kapso webhook was created with buffering off,
so each delivery holds one event, and it stays that way. If a batch
(`{ batch: true, data: [...] }`) arrives anyway, the Worker erases every
friend in it, then writes all the batch's customer rows in a single append
call, so the rows are written all together or not at all.

### The "Don't log" spreadsheet

- A separate spreadsheet, one tab named `Don't log`.
- Column A: phone number, in any format Alice likes. Column B: optional name
  or note, ignored by the Worker. Row 1 is a header.
- The service account gets Viewer access.
- Normalizing, for both the list and incoming numbers: keep digits only;
  a leading `00` is dropped (international prefix); a leading single `0`
  becomes `972` (an Israeli local number); the result is compared as digits,
  e.g. `972501234567`. Entries that end up empty or shorter than 8 digits are
  ignored.

### The log spreadsheet

- The Worker appends to one tab, `Messages`, columns A–L, and touches nothing
  else. Alice's agent can add its own tabs; it shouldn't add columns to
  `Messages`.
- Values are written as-is (Sheets API `valueInputOption=RAW`), so text
  starting with `=` stays text and numbers keep their `+`.
- Columns:

| Column | Content | From |
|---|---|---|
| Sent at | The message's own time, as a Sheets date-time in the spreadsheet's time zone | `message.timestamp` |
| Direction | `in` or `out` | `message.kapso.direction` |
| Customer phone | `+` and digits | step 3 |
| Customer name | WhatsApp profile name | `conversation.contact_name` |
| Type | `text`, `audio`, `image`, `location`, … | `message.type` |
| Text | Text, caption, voice-note transcript, or location name and address | `message.kapso.content`; for locations, `message.location` |
| Media link | Kapso's link to the file, if any | `message.kapso.media_url` |
| Message ID | WhatsApp message ID | `message.id` |
| Reply to | ID of the message it replies to, if any | `message.context.id` |
| Conversation ID | Kapso conversation ID | `conversation.id` |
| Origin | `business_app`, `cloud_api`, … | `message.kapso.origin` |
| Raw | The whole event as JSON, cut to 50,000 characters | the event |

- The service account gets Editor access.

### Google access

- A service account in a Google Cloud project with the Sheets API enabled.
  Its JSON key is a Worker secret, `GOOGLE_SERVICE_ACCOUNT_KEY`.
- The Worker signs a JWT with the key (WebCrypto, RS256) for the
  `https://www.googleapis.com/auth/spreadsheets` scope, exchanges it at
  `https://oauth2.googleapis.com/token`, and keeps the access token in memory
  until shortly before it expires.
- No domain-wide delegation: the account only reaches files shared with it.

### Kapso access

- Erasing uses the Platform API with that copy's `KAPSO_API_KEY`.
- Each copy's Kapso webhook sends `whatsapp.message.received` and
  `whatsapp.message.sent`, so replies from the person's phone arrive.
  The Sandbox webhook gains `sent` and can drop `delivered`,
  `read` and `failed`.

### Switches and settings (per copy)

- `LOG_SHEET_ID`, `DONT_LOG_SHEET_ID`: spreadsheet IDs, plain text.
- `SHEET_LOGGING`: `on` or `off`. When off, nothing is appended; filtering
  and erasing still run.
- `ECHO`: `on` or `off`. On for the Sandbox, off for Alice's number.
- Workers Logs: the existing `observability.logs.enabled`, to turn
  Cloudflare logging off entirely.
- Worker log lines carry only the event name, message ID and outcome
  (`logged`, `erased`, `skipped`, `failed`). `messages.sh` then shows that
  instead of message text.

### Removing the current prototype

Once the Worker version works:

- Turn off the Kapso workflow "Log messages to Google Sheet", then delete it
  once Gavrie agrees.
- Gavrie removes the Apps Script web app deployment.
- Delete `apps-script/`, `sheet-log-workflow.mjs`, its npm script, and
  `SHEET_LOG_*` from `.env` and `.env.example`.
- The existing log spreadsheet is reused. Its current tab is renamed
  `Apps Script test` and kept; the Worker writes to a new `Messages` tab.

### Adding a person

- Create their Kapso project and connect their number with "Don't share
  chats".
- Create their service account and key.
- Put their two spreadsheets in a Shared Drive of their own, owned by the
  Workspace domain, with them and their service account as members. Nobody
  else's account is a member.
- Write their settings and secrets file (`ECHO` off), deploy their Worker,
  add their path to the firewall rule, and create their Kapso webhook at
  `https://wa.example.com/<name>/webhook`.
- The repo should carry a short checklist for these steps.

### Handing a copy over (later, optional)

To take Gavrie out of someone's copy: transfer their Kapso project to their
account, deploy their Worker from their own Cloudflare account on a domain
of theirs and change their Kapso webhook URL, and move their spreadsheets out
of any Drive Gavrie administers. No code changes are needed.

## Risks to check during testing

- Whether `whatsapp.message.sent` fires for replies sent from the Business
  app. This can only be tested on a real coexistence number, not the Sandbox.
  If it doesn't, Alice's replies aren't logged, and a friend's conversation
  is only erased when the friend next writes.
- Whether the voice-note transcript is already present when
  `whatsapp.message.received` arrives, or only later.
- Whether Kapso's media links open without a Kapso login.
- Google Cloud organisations created since 2024 block service account key
  creation by default (`iam.disableServiceAccountKeyCreation`). Gavrie, as
  Workspace admin, may need to allow it for this project.
- If the Workspace restricts sharing outside the domain, sharing with the
  service account (an `iam.gserviceaccount.com` address) needs an exception.
- Whether the `cf` config can attach a Worker to a path route
  (`wa.example.com/alice/*`) the way it attaches custom domains. If not,
  the route is created with the Cloudflare API.
- Erasing on the Sandbox: putting Gavrie's own number on the list erases their
  Sandbox tester contact; they probably has to message the Sandbox number again
  to keep testing.

## Later

- **Username-only senders.** When Meta's usernames roll out, some customers
  and friends will arrive without a phone number. For now their messages are
  neither logged nor erased. Decide whether to log them, and whether the
  "Don't log" list should accept usernames.

## Left to the builder

- Code structure, tests, and how to mock Google and Kapso locally.
- Exact Worker log wording.
- Handling a missing header row or missing `Messages` tab (create it, or
  fail loudly).
