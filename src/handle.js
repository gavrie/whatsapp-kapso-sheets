import { LOGGED_EVENTS, otherParty, eventToRow } from "./event.js";

// Decide what to do with one Kapso delivery. All side effects come in via
// deps; log lines carry only event name, message ID and an outcome.
//
// While the person's Stop switch is on, message events are dropped: no row,
// no erase, no echo, and Kapso gets 200 so they are never retried. After a
// message delivery that ends in 200, the Status tab is updated: best effort,
// returned as statusWrite for the caller to run after answering Kapso, so a
// slow write can't delay the answer and cause a retry.
export async function handleDelivery(eventName, events, deps) {
  const { dontLog, appendRows, eraseContact, writeStatus, sheetLogging, echo, timeZone, log } = deps;
  const line = (event, outcome, extra = {}) =>
    log({ event: eventName, messageId: event?.message?.id ?? null, outcome, ...extra });

  if (!LOGGED_EVENTS.has(eventName)) {
    log({ event: eventName, messageId: null, outcome: "ignored" });
    return { status: 200, echoes: [] };
  }

  let stopped;
  try {
    stopped = await dontLog.isStopped();
  } catch {
    line(events[0], "failed", { error: "dont_log" });
    return { status: 500, echoes: [] };
  }
  if (stopped) {
    for (const event of events) line(event, "stopped");
    return { status: 200, echoes: [], statusWrite: updateStatus({ state: "stopped", logged: false }) };
  }

  const rows = [];
  const customers = [];
  const outcomes = [];
  let current = null;
  let kind = "dont_log";
  let logged = false;
  try {
    for (const event of events) {
      current = event;
      const phone = otherParty(event, eventName);
      if (!phone) {
        outcomes.push([event, "skipped"]);
        continue;
      }
      kind = "dont_log";
      if (await dontLog.has(phone)) {
        kind = "erase";
        await eraseContact(phone);
        outcomes.push([event, "erased"]);
        continue;
      }
      kind = "row";
      rows.push(eventToRow(event, timeZone, eventName));
      customers.push(event);
      outcomes.push([event, "logged"]);
    }
    if (sheetLogging && rows.length > 0) {
      kind = "append";
      await appendRows(rows);
      logged = true;
    }
  } catch {
    // Nothing from the exception goes into the log: it may echo data.
    line(current, "failed", { error: kind });
    return { status: 500, echoes: [] };
  }

  for (const [event, outcome] of outcomes) line(event, outcome);
  const statusWrite = updateStatus({ state: "running", logged });
  const echoes = echo && eventName === "whatsapp.message.received" ? customers : [];
  return { status: 200, echoes, statusWrite };

  // Best effort: the returned promise never rejects, and nothing from the error
  // is logged.
  async function updateStatus(status) {
    try {
      await writeStatus(status);
    } catch {
      log({ event: eventName, messageId: null, outcome: "status_failed" });
    }
  }
}
