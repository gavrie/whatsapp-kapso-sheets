import { test } from "node:test";
import assert from "node:assert/strict";
import { eraseContact, sendEcho } from "../src/kapso.js";

function fakeFetch(status, body = "{}") {
  const calls = [];
  const fn = async (input, init = {}) => {
    calls.push({ url: String(input instanceof Request ? input.url : input), init, request: input });
    return new Response(status === 204 ? null : body, { status, headers: { "content-type": "application/json" } });
  };
  fn.calls = calls;
  return fn;
}

test("eraseContact sends DELETE with the API key to the encoded E.164 URL", async () => {
  const fetch = fakeFetch(204);
  await eraseContact({ apiKey: "k-test", fetch }, "972501234567");
  assert.equal(fetch.calls.length, 1);
  const { url, init } = fetch.calls[0];
  assert.equal(url, "https://api.kapso.ai/platform/v1/whatsapp/contacts/%2B972501234567");
  assert.equal(init.method, "DELETE");
  assert.equal(init.headers["X-API-Key"], "k-test");
});

test("eraseContact honors a custom baseUrl", async () => {
  const fetch = fakeFetch(204);
  await eraseContact({ apiKey: "k", baseUrl: "https://example.test/p", fetch }, "972501234567");
  assert.equal(fetch.calls[0].url, "https://example.test/p/whatsapp/contacts/%2B972501234567");
});

test("eraseContact resolves on 204 and on 404", async () => {
  await eraseContact({ apiKey: "k", fetch: fakeFetch(204) }, "972501234567");
  await eraseContact({ apiKey: "k", fetch: fakeFetch(404, "secret body") }, "972501234567");
});

test("eraseContact rejects on 500 with the status only", async () => {
  await assert.rejects(
    eraseContact({ apiKey: "k", fetch: fakeFetch(500, "secret body") }, "972501234567"),
    (e) => e.message.includes("500") && !e.message.includes("secret"),
  );
});

const received = {
  phone_number_id: "pn-1",
  message: { id: "wamid.TEST1", from: "972501234567", type: "text", text: { body: "hi" } },
};

test("sendEcho replies through the Meta proxy quoting the message", async () => {
  const fetch = fakeFetch(200, JSON.stringify({ messages: [{ id: "wamid.REPLY" }] }));
  await sendEcho({ apiKey: "k", fetch }, received);
  assert.equal(fetch.calls.length, 1);
  assert.match(fetch.calls[0].url, /^https:\/\/api\.kapso\.ai\/meta\/whatsapp\/.*\/messages$/);
  const req = fetch.calls[0].request;
  const body = JSON.parse(req instanceof Request ? await req.text() : fetch.calls[0].init.body);
  assert.equal(body.context.message_id, "wamid.TEST1");
  assert.equal(body.text.body, "Echo: hi");
});

test("sendEcho ignores outbound events", async () => {
  const fetch = fakeFetch(200);
  await sendEcho({ apiKey: "k", fetch }, { ...received, message: { ...received.message, kapso: { direction: "outbound" } } });
  assert.equal(fetch.calls.length, 0);
});

test("sendEcho never throws and logs only the message ID on failure", async (t) => {
  const errors = [];
  t.mock.method(console, "error", (...a) => errors.push(a.join(" ")));
  await sendEcho({ apiKey: "k", fetch: fakeFetch(500, "nope") }, received);
  assert.equal(errors.length, 1);
  assert.ok(errors[0].includes("wamid.TEST1"));
  assert.ok(!errors[0].includes("972501234567"));
  assert.ok(!errors[0].includes("hi"));
});
