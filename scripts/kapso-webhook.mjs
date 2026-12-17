// kapso-webhook.mjs: point one person's Kapso webhook at their Worker copy.
//
// Usage: node scripts/kapso-webhook.mjs <person> [--dry-run]
//
// Reads people/<person>.json (settings) and people/<person>.secrets.json
// (KAPSO_API_KEY and KAPSO_WEBHOOK_SECRET, git-ignored). Finds the webhook on
// their Kapso number whose URL is https://<WEBHOOK_HOST>/<person>/webhook or
// the old https://<WEBHOOK_HOST>/webhook (WEBHOOK_HOST from .env), then updates it (PATCH) or, if there
// is none, creates it (POST). --dry-run prints the payload with the secret
// hidden, sends nothing and works without the secrets file.
import { readFileSync } from "node:fs";
import { webhookHost } from "./webhook-host.mjs";

const API = "https://api.kapso.ai/platform/v1";
const EVENTS = ["whatsapp.message.received", "whatsapp.message.sent"];

function fail(message) {
  console.error(`kapso-webhook: ${message}`);
  process.exit(1);
}

function readJson(path, what) {
  let text;
  try {
    text = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    fail(`cannot read ${path}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    return fail(`${path} is not valid JSON (${what})`);
  }
}

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const rest = args.filter((a) => a !== "--dry-run");
if (rest.length !== 1) {
  console.error("Usage: node scripts/kapso-webhook.mjs <person> [--dry-run]");
  process.exit(2);
}
const person = rest[0];
if (!/^[a-z0-9-]+$/.test(person)) fail(`"${person}" is not a valid name: use lowercase letters, digits and dashes`);

const settings = readJson(`people/${person}.json`, "settings");
if (!settings) fail(`people/${person}.json does not exist`);
if (settings.person !== person) fail(`people/${person}.json says "person": ${JSON.stringify(settings.person)}`);
const phoneNumberId = settings.kapsoPhoneNumberId;
if (!phoneNumberId) fail(`people/${person}.json has no kapsoPhoneNumberId`);

const secretsPath = `people/${person}.secrets.json`;
// A dry run never opens the secrets file.
const secrets = dryRun ? null : readJson(secretsPath, "secrets");
if (!secrets && !dryRun) fail(`${secretsPath} does not exist (see people/README.md)`);
if (secrets) {
  for (const key of ["KAPSO_API_KEY", "KAPSO_WEBHOOK_SECRET"]) {
    if (!secrets[key]) fail(`${secretsPath} has no ${key}`);
  }
}

let host;
try {
  ({ host } = webhookHost());
} catch (error) {
  fail(error.message);
}
const url = `https://${host}/${person}/webhook`;
const oldUrl = `https://${host}/webhook`;
const body = (secretKey) => ({
  whatsapp_webhook: { url, kind: "kapso", secret_key: secretKey, active: true, events: EVENTS },
});
const base = `${API}/whatsapp/phone_numbers/${encodeURIComponent(phoneNumberId)}/webhooks`;

if (dryRun) {
  console.log(`Dry run: nothing is sent to Kapso (not even a lookup).`);
  console.log(`Would look for a webhook on phone number ${phoneNumberId} with URL ${url} or ${oldUrl}`);
  console.log(`  found: PATCH ${base}/<webhook-id>`);
  console.log(`  none:  POST  ${base}`);
  console.log("Payload:");
  console.log(JSON.stringify(body("<hidden>"), null, 2));
  console.log(`secret_key would come from ${secretsPath} (KAPSO_WEBHOOK_SECRET).`);
  process.exit(0);
}

// Errors name the status only: a response body could echo a secret. A
// network failure prints one line, without the error's message or stack.
// An empty 2xx body (e.g. 204) counts as {}.
async function call(method, path, payload) {
  const where = `${method} ${path.replace(API, "")}`;
  let response, text;
  try {
    response = await fetch(path, {
      method,
      headers: { "X-API-Key": secrets.KAPSO_API_KEY, "Content-Type": "application/json" },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    if (!response.ok) fail(`${where} answered HTTP ${response.status}`);
    text = await response.text();
  } catch {
    fail(`network error on ${where}`);
  }
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    return fail(`${where} answered HTTP ${response.status} with a body that is not JSON`);
  }
}

const list = await call("GET", `${base}?per_page=100`);
const existing = (list.data ?? []).find((w) => w.url === url || w.url === oldUrl);
const payload = body(secrets.KAPSO_WEBHOOK_SECRET);
if (existing) {
  await call("PATCH", `${base}/${encodeURIComponent(existing.id)}`, payload);
  console.log(`Updated webhook ${existing.id}: ${existing.url} -> ${url}`);
} else {
  const created = await call("POST", base, payload);
  console.log(`Created webhook ${created.data?.id ?? created.id ?? ""} at ${url}`);
}
console.log(`Events: ${EVENTS.join(", ")}`);
