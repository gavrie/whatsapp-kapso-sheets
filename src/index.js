// Kapso WhatsApp webhook receiver, running as a Cloudflare Worker.
//
// One copy runs per person, configured from people/<person>.json at deploy
// time. Kapso POSTs events to https://<WEBHOOK_HOST>/<person>/webhook; any
// other path or method gets 404. Each delivery is signed with the webhook
// secret (X-Webhook-Signature); anything unsigned or forged gets 401.
//
// handleDelivery decides per message: log it to the person's Google Sheet,
// erase it from Kapso (someone on the "Don't log" list), or skip it. Kapso is
// answered only once that is done, so a failure becomes a 500 and a retry.
// Echo replies, when on, are sent after answering.
//
// Log lines carry only the event name, message ID and outcome: never phone
// numbers, names, text, or an exception's message.

import { verifyKapsoWebhookSignature } from "@kapso/whatsapp-cloud-api/server";
import { createGoogle } from "./google.js";
import { createDontLogList } from "./dont-log.js";
import { eraseContact, sendEcho } from "./kapso.js";
import { handleDelivery } from "./handle.js";

const LOG_RANGE = "Messages!A:L";

// Looked up at call time, so the Workers runtime keeps the right `this`.
const callFetch = (input, init) => fetch(input, init);

const log = (line) => console.log(JSON.stringify(line));

// The Google client (with its access token) and the "Don't log" list (with
// its one-minute cache) live for the isolate, one pair per person.
const clients = new Map();

function clientsFor(env) {
  let c = clients.get(env.PERSON);
  if (!c) {
    const google = createGoogle({ serviceAccountKey: env.GOOGLE_SERVICE_ACCOUNT_KEY, fetch: callFetch });
    const dontLog = createDontLogList({ google, spreadsheetId: env.DONT_LOG_SHEET_ID });
    c = { google, dontLog };
    clients.set(env.PERSON, c);
  }
  return c;
}

function parseEvents(rawBody) {
  const payload = JSON.parse(new TextDecoder().decode(rawBody));
  // With buffering on, Kapso sends { batch: true, data: [...] }.
  const events = payload.batch ? payload.data : [payload];
  if (!Array.isArray(events)) throw new Error("not a list of events");
  return events;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!env.PERSON || request.method !== "POST" || url.pathname !== `/${env.PERSON}/webhook`) {
      return new Response(null, { status: 404 });
    }

    const rawBody = new Uint8Array(await request.arrayBuffer());
    const ok = verifyKapsoWebhookSignature({
      secret: env.KAPSO_WEBHOOK_SECRET,
      rawBody,
      signatureHeader: request.headers.get("x-webhook-signature") ?? undefined,
    });
    if (!ok) {
      log({ outcome: "rejected" });
      return new Response(null, { status: 401 });
    }

    const eventName = request.headers.get("x-webhook-event") ?? "unknown";

    let events;
    try {
      events = parseEvents(rawBody);
    } catch {
      log({ event: eventName, messageId: null, outcome: "ignored", error: "body" });
      return new Response(null, { status: 200 });
    }

    let google, dontLog;
    try {
      ({ google, dontLog } = clientsFor(env));
    } catch {
      // A broken service-account key: its parse error could quote the key.
      log({ event: eventName, messageId: null, outcome: "failed", error: "config" });
      return new Response(null, { status: 500 });
    }

    const kapso = { apiKey: env.KAPSO_API_KEY, fetch: callFetch };
    const { status, echoes } = await handleDelivery(eventName, events, {
      dontLog,
      appendRows: (rows) => google.appendRows(env.LOG_SHEET_ID, LOG_RANGE, rows),
      eraseContact: (phone) => eraseContact({ ...kapso, baseUrl: env.KAPSO_PLATFORM_BASE_URL }, phone),
      sheetLogging: env.SHEET_LOGGING === "on",
      echo: env.ECHO === "on",
      timeZone: env.TIME_ZONE,
      log,
    });

    // Kapso expects an answer within 10 seconds; the echoes can come after.
    if (echoes.length > 0) {
      ctx.waitUntil(
        Promise.all(echoes.map((event) => sendEcho({ ...kapso, baseUrl: env.KAPSO_API_BASE_URL }, event))),
      );
    }
    return new Response(null, { status });
  },
};
