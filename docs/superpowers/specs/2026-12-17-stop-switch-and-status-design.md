# Stop switch and status line

Status: draft for approval, 2026-12-17. Builds on
[2026-12-17-sheet-logging-design.md](2026-12-17-sheet-logging-design.md).

## Why

If something goes wrong, the person whose copy it is must be able to stop the
service themselves, without the maintainer. And they should be able to see
whether it is working without asking anyone.

## Goals

- A `Stop` checkbox in the person's own "Don't log" spreadsheet. While it is
  ticked, the Worker does nothing with messages: no rows, no erasing of
  friends in Kapso, no echo. Messages that arrive while stopped are dropped
  for good (answered 200, never logged, not caught up later).
- Unticking it restarts the service. Both take effect within about a minute.
- A `Status` tab in the log spreadsheet shows whether the Worker is running or
  stopped, when it last logged a message, and when it last saw one.
- The Hebrew README explains how to stop and restart and what the status
  means.

## Non-goals

- Stopping Kapso itself: Kapso still receives and stores every message.
- Removing a person's earlier rows when they are added to the "Don't log"
  list. The Worker only adds rows; the person can delete rows by hand.
- A status that updates on its own: the Worker runs only when a message
  arrives, so the status is "as of the last message".

## Anti-goals

- A missing, renamed or unreadable switch lets messages through. It must
  count as stopped.
- A failure to write the status makes a message fail or be retried.
- The status holds names, numbers or message text.

## Approaches

- **Chosen: read the switch with the list, update the status on every
  message.** One read (cached for a minute, as the list is today) and one
  small extra write per message.
- Update the status only when something changes: fewer writes, but "last
  message logged" goes stale and the Worker would have to remember past state,
  which it can't do reliably. Dropped.
- Put the switch in the log spreadsheet as well: one file, but the person's AI
  agent works in that file and could flip it. Dropped.

## Design

### The switch: `Control` tab in the "Don't log" spreadsheet

- `A1`: `Stop / עצור`. `B1`: a checkbox, unticked to run. `A2`: one line of
  help in Hebrew and English: tick to stop all logging, untick to restart.
- The Worker reads `Control!B1` together with the list (same cache, at most
  60 seconds, memory only), with `valueRenderOption=UNFORMATTED_VALUE`.
- Running only if `B1` is exactly `false`. `true`, empty, any other value, or
  a missing `Control` tab all mean stopped. A missing tab is not an error:
  the delivery is answered 200 and dropped, not retried.
- Other read failures (Google unreachable, no access) stay as today: 500, so
  Kapso retries.

### When stopped

- Every message event: no append, no erase, no echo. Answer 200.
- Worker log line: `{event, messageId, outcome: "stopped"}`.
- Receipts and other ignored events stay `ignored`, as today.

### The status: `Status` tab in the log spreadsheet

| Cell | Label (column A) | Value (column B) |
|---|---|---|
| row 1 | `State` | `running` or `stopped` |
| row 2 | `Last message logged` | date-time of the last appended row |
| row 3 | `Last checked` | date-time the Worker last handled a message event |
| row 4 | (help text: updated by the system on each message; a quiet day shows an older time) | |

- Times are Sheets date-times in the spreadsheet's time zone, like `Sent at`.
- On each message delivery the Worker writes `B1` and `B3`, and `B2` when it
  appended rows. One values write after the main work.
- Best effort: a failed status write is logged as `status_failed` and does
  not change the answer to Kapso.
- The Worker now writes to exactly two places: appends to `Messages`, and
  overwrites `Status!B1:B3`. Nothing else.

### Setup and docs

- `docs/adding-a-person.md`: create the `Control` tab (checkbox unticked) in
  the "Don't log" spreadsheet and the `Status` tab in the log spreadsheet.
- `docs/README.he.md`: a section on stopping and restarting and on reading
  the status, including that a quiet day shows an older time.
- `docs/agent-prompts.md`: agents must not edit `Status` or `Control`.
- Gavrie's own sheets get both tabs as part of the change.

## Left to the builder

- How the switch and list are read (one batch request or two) and how a
  missing tab is told apart from other errors.
- Exact help-text wording, within the meaning above.
