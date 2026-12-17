import { test, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import worker from "../src/index.js";
import { textReceived, textSent } from "./fixtures/events.js";

// Everything here is made up: secrets, sheet IDs, phone numbers.
const SECRET = "test-webhook-secret";
const TOKEN_URI = "https://oauth2.googleapis.com/token";
const PLATFORM = "https://kapso-platform.test/v1";
const PROXY = "https://kapso-proxy.test";
// The "Don't log" list the stubbed Sheets API returns, the same in every
// test, so the Worker's one-minute list cache can't make tests order-dependent.
const DONT_LOG_ROWS = [["050-765-4321"]];

let serviceAccountKey;

before(async () => {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const b64 = btoa(String.fromCharCode(...der)).match(/.{1,64}/g).join("\n");
  serviceAccountKey = JSON.stringify({
    client_email: "logger@example-project.iam.gserviceaccount.com",
    private_key: `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n`,
    token_uri: TOKEN_URI,
  });
});

let calls;
let logs;
let googleFails;
// The Stop switch (Control!B1) and the Status write, per test.
let controlValues;
let controlStatus;
let statusWriteStatus;
const realFetch = globalThis.fetch;
const realLog = console.log;

beforeEach(() => {
  calls = [];
  logs = [];
  googleFails = false;
  controlValues = [[false]];
  controlStatus = 200;
  statusWriteStatus = 200;
  console.log = (line) => logs.push(line);
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, method: init.method ?? "GET", body: init.body });
    if (url === TOKEN_URI || url.startsWith("https://sheets.googleapis.com/")) {
      if (googleFails) return new Response("{}", { status: 500 });
      if (url === TOKEN_URI) return Response.json({ access_token: "tok", expires_in: 3600 });
      if (url.includes(":append")) return Response.json({});
      if (url.includes("values:batchUpdate")) return Response.json({}, { status: statusWriteStatus });
      if (url.includes("/values/Control")) {
        return controlStatus === 200 ? Response.json({ values: controlValues }) : Response.json({}, { status: controlStatus });
      }
      return Response.json({ values: DONT_LOG_ROWS });
    }
    if (url.startsWith(PLATFORM)) return new Response(null, { status: 204 });
    if (url.startsWith(PROXY)) {
      return Response.json({ messaging_product: "whatsapp", contacts: [], messages: [{ id: "wamid.ECHO" }] });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
  console.log = realLog;
});

function env(overrides = {}) {
  return {
    PERSON: "gavrie",
    LOG_SHEET_ID: "LOG-SHEET",
    DONT_LOG_SHEET_ID: "DONT-LOG-SHEET",
    TIME_ZONE: "Asia/Jerusalem",
    SHEET_LOGGING: "on",
    ECHO: "on",
    KAPSO_WEBHOOK_SECRET: SECRET,
    KAPSO_API_KEY: "test-kapso-key",
    GOOGLE_SERVICE_ACCOUNT_KEY: serviceAccountKey,
    KAPSO_API_BASE_URL: PROXY,
    KAPSO_PLATFORM_BASE_URL: PLATFORM,
    ...overrides,
  };
}

function delivery(event, {
  path = "/gavrie/webhook",
  method = "POST",
  eventName = "whatsapp.message.received",
  secret = SECRET,
} = {}) {
  const body = JSON.stringify(event);
  const headers = {
    "x-webhook-event": eventName,
    "x-webhook-signature": createHmac("sha256", secret).update(body).digest("hex"),
  };
  return new Request(`https://wa.example.com${path}`, method === "GET" ? { method, headers } : { method, headers, body });
}

function ctx() {
  const waits = [];
  return { waits, waitUntil: (p) => waits.push(p) };
}

const appends = () => calls.filter((c) => c.method === "POST" && c.url.includes(":append"));

test("a signed customer message is appended to the log sheet", async () => {
  const c = ctx();
  const res = await worker.fetch(delivery(textReceived), env(), c);
  assert.equal(res.status, 200);
  assert.equal(appends().length, 1);
  assert.match(appends()[0].url, /\/spreadsheets\/LOG-SHEET\/values\/Messages!A%3AL:append\?valueInputOption=RAW/);
  assert.equal(JSON.parse(appends()[0].body).values[0][7], "wamid.TEXT1");
  await Promise.all(c.waits);
});

test("another person's path gets 404", async () => {
  const res = await worker.fetch(delivery(textReceived, { path: "/alice/webhook" }), env(), ctx());
  assert.equal(res.status, 404);
  assert.equal(calls.length, 0);
});

test("GET gets 404", async () => {
  const res = await worker.fetch(delivery(textReceived, { method: "GET" }), env(), ctx());
  assert.equal(res.status, 404);
  assert.equal(calls.length, 0);
});

test("a bad signature gets 401", async () => {
  const res = await worker.fetch(delivery(textReceived, { secret: "wrong" }), env(), ctx());
  assert.equal(res.status, 401);
  assert.equal(calls.length, 0);
});

test("Google failing gets 500 so Kapso retries", async () => {
  googleFails = true;
  const c = ctx();
  const res = await worker.fetch(delivery(textReceived), env(), c);
  assert.equal(res.status, 500);
  assert.equal(c.waits.length, 0);
});

test("with ECHO on, the echo is sent after answering", async () => {
  const c = ctx();
  const res = await worker.fetch(delivery(textReceived), env({ ECHO: "on" }), c);
  assert.equal(res.status, 200);
  assert.ok(c.waits.every((w) => w instanceof Promise));
  await Promise.all(c.waits);
  assert.ok(calls.some((call) => call.url.startsWith(PROXY) && call.method === "POST"));
});

test("with ECHO off, nothing is sent after answering", async () => {
  const c = ctx();
  const res = await worker.fetch(delivery(textReceived), env({ ECHO: "off" }), c);
  assert.equal(res.status, 200);
  await Promise.all(c.waits);
  assert.ok(!calls.some((call) => call.url.startsWith(PROXY)));
});

test("with SHEET_LOGGING off, nothing is appended", async () => {
  const res = await worker.fetch(delivery(textReceived), env({ SHEET_LOGGING: "off", ECHO: "off" }), ctx());
  assert.equal(res.status, 200);
  assert.equal(appends().length, 0);
});

test("a message with someone on the Don't log list erases the contact in Kapso", async () => {
  const c = ctx();
  const res = await worker.fetch(delivery(textSent, { eventName: "whatsapp.message.sent" }), env(), c);
  assert.equal(res.status, 200);
  assert.equal(appends().length, 0);
  const erase = calls.filter((call) => call.method === "DELETE");
  assert.deepEqual(erase.map((call) => call.url), [`${PLATFORM}/whatsapp/contacts/%2B972507654321`]);
  await Promise.all(c.waits);
  assert.ok(!calls.some((call) => call.url.startsWith(PROXY)), "no echo for a friend");
});

test("a batch delivery is handled event by event", async () => {
  const batch = { batch: true, data: [textReceived, { ...textReceived, message: { ...textReceived.message, id: "wamid.TEXT2" } }] };
  const c = ctx();
  const res = await worker.fetch(delivery(batch), env({ ECHO: "off" }), c);
  assert.equal(res.status, 200);
  assert.equal(appends().length, 1);
  assert.equal(JSON.parse(appends()[0].body).values.length, 2);
});

test("a signed body that isn't JSON is acknowledged and ignored", async () => {
  const body = "not json";
  const req = new Request("https://wa.example.com/gavrie/webhook", {
    method: "POST",
    headers: {
      "x-webhook-event": "whatsapp.message.received",
      "x-webhook-signature": createHmac("sha256", SECRET).update(body).digest("hex"),
    },
    body,
  });
  const res = await worker.fetch(req, env(), ctx());
  assert.equal(res.status, 200);
  assert.equal(calls.length, 0);
});

test("log lines carry only event name, message ID and outcome", async () => {
  const c = ctx();
  await worker.fetch(delivery(textReceived), env(), c);
  await Promise.all(c.waits);
  googleFails = true;
  await worker.fetch(delivery({ ...textReceived, message: { ...textReceived.message, id: "wamid.TEXT3" } }), env(), ctx());
  await worker.fetch(delivery(textReceived, { secret: "wrong" }), env(), ctx());

  assert.ok(logs.length >= 3);
  for (const line of logs) {
    const parsed = JSON.parse(line);
    assert.deepEqual(
      Object.keys(parsed).filter((k) => !["event", "messageId", "outcome", "error"].includes(k)),
      [],
    );
    assert.doesNotMatch(line, /972|world|Test Customer/);
  }
  assert.ok(logs.some((l) => JSON.parse(l).outcome === "logged"));
  assert.ok(logs.some((l) => JSON.parse(l).outcome === "failed"));
  assert.ok(logs.some((l) => JSON.parse(l).outcome === "rejected"));
});

test("a broken service-account key gives 500 and is never logged", async () => {
  // Its own PERSON, so no client cached by another test is reused.
  const badKey = '{"private_key": "SECRET-KEY-MATERIAL"';
  const res = await worker.fetch(
    delivery(textReceived, { path: "/broken/webhook" }),
    env({ PERSON: "broken", GOOGLE_SERVICE_ACCOUNT_KEY: badKey }),
    ctx(),
  );
  assert.equal(res.status, 500);
  assert.ok(logs.length >= 1);
  for (const line of logs) assert.doesNotMatch(line, /SECRET-KEY-MATERIAL/);
});

// The Stop switch and the Status tab. Stopped cases use their own PERSON: the
// switch is cached per person for a minute, like the list.

const statusWrites = () => calls.filter((c) => c.url.includes("values:batchUpdate"));
const appendCalls = () => calls.filter((c) => c.url.includes(":append"));

test("a logged customer message updates Status!B1:B3 on the log sheet in one request", async () => {
  const res = await worker.fetch(delivery(textReceived), env(), ctx());
  assert.equal(res.status, 200);
  assert.equal(statusWrites().length, 1);
  const w = statusWrites()[0];
  assert.equal(w.url, "https://sheets.googleapis.com/v4/spreadsheets/LOG-SHEET/values:batchUpdate");
  const { valueInputOption, data } = JSON.parse(w.body);
  assert.equal(valueInputOption, "RAW");
  const byRange = Object.fromEntries(data.map((d) => [d.range, d.values[0][0]]));
  assert.equal(byRange["Status!B1"], "running");
  assert.ok(Number.isFinite(byRange["Status!B2"]));
  assert.ok(Number.isFinite(byRange["Status!B3"]));
});

test("a ticked Stop box: no row, 200, and the status says stopped without a logged time", async () => {
  controlValues = [[true]];
  const res = await worker.fetch(
    delivery(textReceived, { path: "/stopped-one/webhook" }),
    env({ PERSON: "stopped-one" }),
    ctx(),
  );
  assert.equal(res.status, 200);
  assert.equal(appendCalls().length, 0);
  const data = JSON.parse(statusWrites()[0].body).data;
  const byRange = Object.fromEntries(data.map((d) => [d.range, d.values[0][0]]));
  assert.equal(byRange["Status!B1"], "stopped");
  assert.equal("Status!B2" in byRange, false);
  assert.ok(Number.isFinite(byRange["Status!B3"]));
});

test("a missing Control tab (HTTP 400): no row and 200, not a retry", async () => {
  controlStatus = 400;
  const res = await worker.fetch(
    delivery(textReceived, { path: "/stopped-two/webhook" }),
    env({ PERSON: "stopped-two" }),
    ctx(),
  );
  assert.equal(res.status, 200);
  assert.equal(appendCalls().length, 0);
});

test("a missing Status tab (HTTP 400 on the status write) still logs the row and answers 200", async () => {
  statusWriteStatus = 400;
  const res = await worker.fetch(delivery(textReceived), env(), ctx());
  assert.equal(res.status, 200);
  assert.equal(appendCalls().length, 1);
});

test("the status write runs after answering Kapso, in waitUntil", async () => {
  const c = ctx();
  const res = await worker.fetch(delivery(textReceived), env({ ECHO: "off" }), c);
  assert.equal(res.status, 200);
  assert.equal(c.waits.length, 1);
  await Promise.all(c.waits);
  assert.equal(statusWrites().length, 1);
});
