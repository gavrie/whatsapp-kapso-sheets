// Sets up the Kapso workflow that logs each received WhatsApp message to the
// Google Sheet, by posting it to the Apps Script web app (apps-script/Code.gs).
// The workflow uses a WhatsApp event trigger, which only observes messages, so
// the Worker's webhook and echo keep working as before.
//
//   npm run sheet-log -- --dry-run      show what would be sent (secret hidden)
//   npm run sheet-log                   create or update it; a new one stays off
//   npm run sheet-log -- --activate     turn it on
//   npm run sheet-log -- --deactivate   turn it off

const API = "https://api.kapso.ai/platform/v1";
const SLUG = "sheet-log";

const args = new Set(process.argv.slice(2));
const dryRun = args.has("--dry-run");
const switchTo = args.has("--activate") ? true : args.has("--deactivate") ? false : null;

const { KAPSO_API_KEY, KAPSO_PHONE_NUMBER_ID, SHEET_LOG_SECRET, SHEET_LOG_URL } = process.env;
const missing = Object.entries({ KAPSO_PHONE_NUMBER_ID, SHEET_LOG_SECRET, SHEET_LOG_URL, ...(dryRun ? {} : { KAPSO_API_KEY }) })
  .filter(([, v]) => !v)
  .map(([k]) => k);
if (missing.length) {
  console.error(`Missing in .env: ${missing.join(", ")}`);
  process.exit(1);
}

const workflow = {
  name: "Log messages to Google Sheet",
  slug: SLUG,
  description: "Posts each received WhatsApp message to the Apps Script web app that appends it to the Sheet.",
  definition: {
    nodes: [
      { id: "start", position: { x: 100, y: 100 }, data: { node_type: "start", config: {}, display_name: "Start" } },
      {
        id: "log_to_sheet",
        position: { x: 360, y: 100 },
        data: {
          node_type: "webhook",
          display_name: "Log to Google Sheet",
          config: {
            url: SHEET_LOG_URL,
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body_template: {
              secret: SHEET_LOG_SECRET,
              // Field names as they appear in a real run's system.event (the
              // docs' message.type / message.text.body stay unresolved).
              from: "+{{system.event.conversation.phone_number}}",
              type: "{{system.event.message.message_type}}",
              text: "{{system.event.message.content}}",
              message_id: "{{system.event.message.whatsapp_message_id}}",
              conversation_id: "{{system.event.conversation.id}}",
            },
          },
        },
      },
    ],
    edges: [{ source: "start", target: "log_to_sheet", label: "next" }],
  },
};

const trigger = {
  trigger_type: "whatsapp_event",
  event: "whatsapp.message.received",
  phone_number_id: KAPSO_PHONE_NUMBER_ID,
  active: false,
};

if (dryRun) {
  const shown = structuredClone(workflow);
  shown.definition.nodes[1].data.config.body_template.secret = "<SHEET_LOG_SECRET>";
  console.log(JSON.stringify({ workflow: shown, trigger }, null, 2));
  process.exit(0);
}

async function api(method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: { "X-API-Key": KAPSO_API_KEY, "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(json)}`);
  return json?.data;
}

const existing = (await api("GET", "/workflows")).find((w) => w.slug === SLUG);
let current;
if (existing) {
  const full = await api("GET", `/workflows/${existing.id}`);
  current = await api("PATCH", `/workflows/${existing.id}`, {
    workflow: { ...workflow, lock_version: full.lock_version },
  });
  console.log(`Updated workflow ${current.id} (${current.status})`);
} else {
  current = await api("POST", "/workflows", { workflow });
  console.log(`Created workflow ${current.id} (${current.status})`);
}

let [trig] = await api("GET", `/workflows/${current.id}/triggers`);
if (!trig) {
  trig = await api("POST", `/workflows/${current.id}/triggers`, { trigger });
  console.log(`Created trigger ${trig.id} on ${trigger.event} (off)`);
}

if (switchTo !== null) {
  const latest = await api("GET", `/workflows/${current.id}`);
  await api("PATCH", `/workflows/${current.id}`, {
    workflow: { status: switchTo ? "active" : "draft", lock_version: latest.lock_version },
  });
  await api("PATCH", `/triggers/${trig.id}`, { trigger: { active: switchTo } });
  console.log(switchTo ? "Workflow and trigger are on." : "Workflow and trigger are off.");
}
