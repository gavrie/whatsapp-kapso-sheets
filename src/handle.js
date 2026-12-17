import { LOGGED_EVENTS, otherParty, eventToRow } from "./event.js";

// Decide what to do with one Kapso delivery. All side effects come in via
// deps; log lines carry only event name, message ID and an outcome.
export async function handleDelivery(eventName, events, deps) {
  const { dontLog, appendRows, eraseContact, sheetLogging, echo, timeZone, log } = deps;
  const line = (event, outcome, extra = {}) =>
    log({ event: eventName, messageId: event?.message?.id ?? null, outcome, ...extra });

  if (!LOGGED_EVENTS.has(eventName)) {
    log({ event: eventName, messageId: null, outcome: "ignored" });
    return { status: 200, echoes: [] };
  }

  const rows = [];
  const customers = [];
  const outcomes = [];
  let current = null;
  let kind = "dont_log";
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
    }
  } catch {
    // Nothing from the exception goes into the log: it may echo data.
    line(current, "failed", { error: kind });
    return { status: 500, echoes: [] };
  }

  for (const [event, outcome] of outcomes) line(event, outcome);
  const echoes = echo && eventName === "whatsapp.message.received" ? customers : [];
  return { status: 200, echoes };
}
