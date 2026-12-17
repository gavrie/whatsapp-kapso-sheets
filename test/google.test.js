import { test } from "node:test";
import assert from "node:assert/strict";
import { createGoogle } from "../src/google.js";

const TOKEN_URI = "https://oauth2.googleapis.com/token";
const EMAIL = "logger@example-project.iam.gserviceaccount.com";

async function makeKey() {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const b64 = btoa(String.fromCharCode(...der)).match(/.{1,64}/g).join("\n");
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n`;
  return {
    publicKey: pair.publicKey,
    json: JSON.stringify({ client_email: EMAIL, private_key: pem, token_uri: TOKEN_URI }),
  };
}

function b64urlToBytes(s) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function setup({ expiresIn = 3600, sheetsStatus = 200, sheetsBody = { values: [["a"]] } } = {}) {
  const calls = [];
  let tokenCount = 0;
  const fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url) === TOKEN_URI) {
      tokenCount += 1;
      return new Response(
        JSON.stringify({ access_token: `tok${tokenCount}`, expires_in: expiresIn }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify(sheetsBody), { status: sheetsStatus });
  };
  return { calls, fetch, tokenCalls: () => calls.filter((c) => c.url === TOKEN_URI) };
}

test("token request carries a valid signed JWT", async () => {
  const key = await makeKey();
  const { fetch, calls, tokenCalls } = setup();
  const g = createGoogle({ serviceAccountKey: key.json, fetch, now: () => 1_700_000_000_000 });
  await g.getValues("S", "A1:A");

  assert.equal(tokenCalls().length, 1);
  const req = tokenCalls()[0];
  assert.equal(req.init.method, "POST");
  const params = new URLSearchParams(req.init.body);
  assert.equal(params.get("grant_type"), "urn:ietf:params:oauth:grant-type:jwt-bearer");
  const [h, c, s] = params.get("assertion").split(".");
  const claims = JSON.parse(new TextDecoder().decode(b64urlToBytes(c)));
  assert.equal(claims.iss, EMAIL);
  assert.equal(claims.scope, "https://www.googleapis.com/auth/spreadsheets");
  assert.equal(claims.aud, TOKEN_URI);
  assert.equal(claims.exp - claims.iat, 3600);
  assert.equal(claims.iat, 1_700_000_000);
  const header = JSON.parse(new TextDecoder().decode(b64urlToBytes(h)));
  assert.equal(header.alg, "RS256");
  const ok = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key.publicKey,
    b64urlToBytes(s),
    new TextEncoder().encode(`${h}.${c}`),
  );
  assert.equal(ok, true);
  assert.equal(calls.length, 2);
});

test("getValues GETs the encoded range with bearer token and returns values", async () => {
  const key = await makeKey();
  const { fetch, calls } = setup();
  const g = createGoogle({ serviceAccountKey: key.json, fetch, now: () => 0 });
  const values = await g.getValues("S", "'Don''t log'!A2:A");
  assert.deepEqual(values, [["a"]]);
  const call = calls[1];
  assert.equal(
    call.url,
    "https://sheets.googleapis.com/v4/spreadsheets/S/values/'Don''t%20log'!A2%3AA",
  );
  assert.equal(call.init.headers.Authorization, "Bearer tok1");
});

test("getValues adds valueRenderOption as a query parameter when given", async () => {
  const key = await makeKey();
  const { fetch, calls } = setup();
  const g = createGoogle({ serviceAccountKey: key.json, fetch, now: () => 0 });
  await g.getValues("S", "A2:A", { valueRenderOption: "UNFORMATTED_VALUE" });
  assert.equal(
    calls[1].url,
    "https://sheets.googleapis.com/v4/spreadsheets/S/values/A2%3AA?valueRenderOption=UNFORMATTED_VALUE",
  );
});

test("getValues returns [] when values is absent", async () => {
  const key = await makeKey();
  const { fetch } = setup({ sheetsBody: { range: "x" } });
  const g = createGoogle({ serviceAccountKey: key.json, fetch, now: () => 0 });
  assert.deepEqual(await g.getValues("S", "A:A"), []);
});

test("appendRows POSTs rows with RAW and OVERWRITE (fills the preformatted empty rows)", async () => {
  const key = await makeKey();
  const { fetch, calls } = setup();
  const g = createGoogle({ serviceAccountKey: key.json, fetch, now: () => 0 });
  const rows = [["a", "b"], ["c", "d"]];
  const result = await g.appendRows("S", "Messages!A:L", rows);
  assert.equal(result, undefined);
  const call = calls[1];
  assert.equal(
    call.url,
    "https://sheets.googleapis.com/v4/spreadsheets/S/values/Messages!A%3AL:append?valueInputOption=RAW&insertDataOption=OVERWRITE",
  );
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.headers.Authorization, "Bearer tok1");
  assert.deepEqual(JSON.parse(call.init.body), { values: rows });
});

test("token is cached across calls 10 minutes apart", async () => {
  const key = await makeKey();
  const { fetch, tokenCalls } = setup();
  let t = 1_000_000;
  const g = createGoogle({ serviceAccountKey: key.json, fetch, now: () => t });
  await g.getValues("S", "A:A");
  t += 10 * 60 * 1000;
  await g.getValues("S", "A:A");
  assert.equal(tokenCalls().length, 1);
});

test("token is refreshed once less than 60s remain", async () => {
  const key = await makeKey();
  const { fetch, tokenCalls, calls } = setup({ expiresIn: 3600 });
  let t = 1_000_000;
  const g = createGoogle({ serviceAccountKey: key.json, fetch, now: () => t });
  await g.getValues("S", "A:A");
  t += (3600 - 30) * 1000;
  await g.getValues("S", "A:A");
  assert.equal(tokenCalls().length, 2);
  assert.equal(calls.at(-1).init.headers.Authorization, "Bearer tok2");
});

test("non-2xx from Sheets throws with status and without body", async () => {
  const key = await makeKey();
  const { fetch } = setup({ sheetsStatus: 403, sheetsBody: { error: "SECRET-BODY-TEXT" } });
  const g = createGoogle({ serviceAccountKey: key.json, fetch, now: () => 0 });
  await assert.rejects(
    () => g.getValues("S", "A:A"),
    (err) => err.message.includes("403") && !err.message.includes("SECRET-BODY-TEXT"),
  );
});

test("non-2xx from the token endpoint throws with status and without body", async () => {
  const key = await makeKey();
  const fetch = async () => new Response("SECRET-BODY-TEXT", { status: 401 });
  const g = createGoogle({ serviceAccountKey: key.json, fetch, now: () => 0 });
  await assert.rejects(
    () => g.getValues("S", "A:A"),
    (err) => err.message.includes("401") && !err.message.includes("SECRET-BODY-TEXT"),
  );
});

test("a failed Sheets call rejects with the HTTP status as a number, not the body", async () => {
  const key = await makeKey();
  const { fetch } = setup({ sheetsStatus: 400, sheetsBody: { error: "SECRET-BODY-TEXT" } });
  const g = createGoogle({ serviceAccountKey: key.json, fetch, now: () => 0 });
  await assert.rejects(
    () => g.getValues("S", "Control!B1"),
    (err) => err.status === 400 && err.source === "sheets" && err.message.includes("400") && !err.message.includes("SECRET-BODY-TEXT"),
  );
});

test("batchUpdateValues POSTs RAW values for several ranges in one request", async () => {
  const key = await makeKey();
  const { fetch, calls } = setup({ sheetsBody: {} });
  const g = createGoogle({ serviceAccountKey: key.json, fetch, now: () => 0 });
  await g.batchUpdateValues("S", [{ range: "Status!B1", values: [["running"]] }]);
  const call = calls.find((c) => c.url !== TOKEN_URI);
  assert.equal(call.url, "https://sheets.googleapis.com/v4/spreadsheets/S/values:batchUpdate");
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.headers.Authorization, "Bearer tok1");
  assert.deepEqual(JSON.parse(call.init.body), {
    valueInputOption: "RAW",
    data: [{ range: "Status!B1", values: [["running"]] }],
  });
});

test("a failed token request is marked as coming from sign-in, not Sheets", async () => {
  const key = await makeKey();
  const fetch = async (url) =>
    String(url) === TOKEN_URI ? new Response("{}", { status: 400 }) : Response.json({ values: [] });
  const g = createGoogle({ serviceAccountKey: key.json, fetch, now: () => 0 });
  await assert.rejects(() => g.getValues("S", "Control!B1"), (err) => err.status === 400 && err.source === "token");
});
