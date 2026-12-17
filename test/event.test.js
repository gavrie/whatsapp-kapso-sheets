import { test } from "node:test";
import assert from "node:assert/strict";
import { LOGGED_EVENTS, otherParty, toSheetsDateTime, eventToRow } from "../src/event.js";
import * as f from "./fixtures/events.js";

const TZ = "Asia/Jerusalem";
// Sheets serial for a wall-clock time, computed independently.
const serial = (y, mo, d, h, mi, s) => Date.UTC(y, mo - 1, d, h, mi, s) / 86400000 + 25569;

test("LOGGED_EVENTS", () => {
  assert.deepEqual([...LOGGED_EVENTS].sort(), ["whatsapp.message.received", "whatsapp.message.sent"]);
});

test("otherParty", () => {
  assert.equal(otherParty(f.textReceived), "972501234567");
  assert.equal(otherParty(f.textSent), "972507654321");
  assert.equal(otherParty(f.usernameOnlyReceived), null);
});

test("otherParty falls back to message.from / message.to", () => {
  const inbound = { message: { from: "972501234567", kapso: { direction: "inbound" } }, conversation: {} };
  const outbound = { message: { to: "972507654321", kapso: { direction: "outbound" } }, conversation: {} };
  assert.equal(otherParty(inbound), "972501234567");
  assert.equal(otherParty(outbound), "972507654321");
});

// An outbound message without kapso.direction: only the delivery's event
// name (the X-Webhook-Event header) says it was sent.
const sentNoDirection = {
  message: {
    id: "wamid.OUT1",
    from: "972520000000",
    to: "972507654321",
    timestamp: "1797519908",
    type: "text",
    text: { body: "hi" },
  },
  conversation: {},
};

test("without kapso.direction, the event name decides the direction", () => {
  assert.equal(otherParty(sentNoDirection, "whatsapp.message.sent"), "972507654321");
  assert.equal(otherParty(sentNoDirection, "whatsapp.message.received"), "972520000000");
  const row = eventToRow(sentNoDirection, TZ, "whatsapp.message.sent");
  assert.equal(row[1], "out");
  assert.equal(row[2], "+972507654321");
});

test("a top-level event field in the body is not used for the direction", () => {
  const event = { ...sentNoDirection, event: "whatsapp.message.sent" };
  assert.equal(otherParty(event, "whatsapp.message.received"), "972520000000");
  assert.equal(eventToRow(event, TZ, "whatsapp.message.received")[1], "in");
});

test("toSheetsDateTime uses local wall-clock time", () => {
  const winter = toSheetsDateTime(1797519908, TZ);
  assert.ok(Math.abs(winter - serial(2026, 12, 17, 17, 5, 8)) < 1 / 86400);
  const july = Date.UTC(2026, 6, 1, 9, 0, 0) / 1000; // 12:00 local, UTC+3
  assert.ok(Math.abs(toSheetsDateTime(july, TZ) - serial(2026, 7, 1, 12, 0, 0)) < 1 / 86400);
});

test("eventToRow for a received text", () => {
  const row = eventToRow(f.textReceived, TZ);
  assert.equal(row.length, 12);
  assert.ok(Math.abs(row[0] - serial(2026, 12, 17, 17, 5, 8)) < 1 / 86400);
  assert.deepEqual(row.slice(1, 11), [
    "in", "+972501234567", "Test Customer", "text", "world", "", "wamid.TEXT1", "", "conv-0001", "cloud_api",
  ]);
  assert.deepEqual(JSON.parse(row[11]), f.textReceived);
});

test("sent event is out with business_app origin", () => {
  const row = eventToRow(f.textSent, TZ);
  assert.equal(row[1], "out");
  assert.equal(row[2], "+972507654321");
  assert.equal(row[10], "business_app");
});

test("audio uses kapso content and media link", () => {
  const row = eventToRow(f.audioReceived, TZ);
  assert.equal(row[5], f.audioReceived.message.kapso.content);
  assert.match(row[5], /Transcript:/);
  assert.equal(row[6], "https://api.kapso.ai/media/x");
});

test("image keeps caption text and media link", () => {
  const row = eventToRow(f.imageReceived, TZ);
  assert.equal(row[4], "image");
  assert.match(row[5], /Photo description/);
  assert.equal(row[6], "https://api.kapso.ai/media/y");
});

test("location text has name, address and coordinates", () => {
  const text = eventToRow(f.locationReceived, TZ)[5];
  assert.match(text, /Test Beach/);
  assert.match(text, /1 Example St, Tel Aviv/);
  assert.match(text, /32\.08,\s?34\.78/);
});

test("reply puts the original message ID in column I", () => {
  assert.equal(eventToRow(f.replyReceived, TZ)[8], "wamid.TEXT0");
});

test("formula-looking text is kept as-is", () => {
  assert.equal(eventToRow(f.formulaReceived, TZ)[5], "=1+1");
});

test("username-only sender gives an empty phone cell", () => {
  const row = eventToRow(f.usernameOnlyReceived, TZ);
  assert.equal(row.length, 12);
  assert.equal(row[2], "");
  assert.equal(row[3], "");
});

test("raw column is cut to 50,000 characters", () => {
  const big = structuredClone(f.textReceived);
  big.message.text.body = "x".repeat(60000);
  const row = eventToRow(big, TZ);
  assert.equal(row[11].length, 50000);
});

test("missing or non-numeric timestamp falls back to the current time", () => {
  const before = toSheetsDateTime(Date.now() / 1000, TZ);
  for (const timestamp of [undefined, "not-a-number"]) {
    const event = structuredClone(f.textReceived);
    if (timestamp === undefined) delete event.message.timestamp;
    else event.message.timestamp = timestamp;
    const row = eventToRow(event, TZ);
    assert.equal(row.length, 12);
    assert.ok(Number.isFinite(row[0]), String(timestamp));
    assert.ok(Math.abs(row[0] - before) < 60 / 86400, String(timestamp));
  }
});
