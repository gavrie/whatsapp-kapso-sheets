import { test } from "node:test";
import assert from "node:assert/strict";
import { eraseContact } from "../src/kapso.js";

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
