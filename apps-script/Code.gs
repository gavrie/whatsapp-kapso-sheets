// Logs WhatsApp messages that a Kapso workflow posts here, one row per message.
//
// Lives in the "WhatsApp message log" Sheet (Extensions > Apps Script) and is
// deployed as a web app. Set the script property LOG_SECRET to the same value
// as SHEET_LOG_SECRET in the repo's .env; requests without it are ignored.
// Apps Script can't read request headers, so the secret travels in the body.

const SHEET_NAME = "Messages";

function doPost(e) {
  let data;
  try {
    data = JSON.parse(e.postData.contents);
  } catch (err) {
    return reply({ ok: false, error: "invalid JSON" });
  }

  const secret = PropertiesService.getScriptProperties().getProperty("LOG_SECRET");
  if (!secret || data.secret !== secret) {
    return reply({ ok: false, error: "unauthorized" });
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);

    // The same message can be delivered twice; keep one row per message ID.
    if (data.message_id) {
      const seen = sheet
        .getRange("E:E")
        .createTextFinder(String(data.message_id))
        .matchEntireCell(true)
        .findNext();
      if (seen) return reply({ ok: true, duplicate: true });
    }

    sheet.appendRow([
      new Date(),
      asText(data.from),
      asText(data.type),
      asText(data.text),
      asText(data.message_id),
      asText(data.conversation_id),
    ]);
  } finally {
    lock.releaseLock();
  }
  return reply({ ok: true });
}

// Store values as plain text, so a message starting with "=" isn't run as a
// formula and a "+972…" number isn't turned into a number.
function asText(value) {
  const s = value == null ? "" : String(value);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function reply(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(
    ContentService.MimeType.JSON,
  );
}
