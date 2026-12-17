// Send a WhatsApp text message through Kapso, using Kapso's SDK.
//
//   npm run send -- "Hello from Kapso"
//   npm run send -- --dry-run "Hello"   (prints what would be sent, sends nothing)
//
// Settings come from .env (see .env.example).

import { WhatsAppClient } from "@kapso/whatsapp-cloud-api";

const KAPSO_PROXY_URL = "https://api.kapso.ai/meta/whatsapp";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const body = args.filter((a) => a !== "--dry-run").join(" ") || "Hello from my Kapso app 👋";

const { KAPSO_API_KEY, KAPSO_PHONE_NUMBER_ID, WHATSAPP_TO } = process.env;

const missing = Object.entries({ KAPSO_API_KEY, KAPSO_PHONE_NUMBER_ID, WHATSAPP_TO })
  .filter(([, value]) => !value)
  .map(([name]) => name);

const message = { phoneNumberId: KAPSO_PHONE_NUMBER_ID, to: WHATSAPP_TO, body };

if (dryRun) {
  console.log("Would send:", JSON.stringify(message, null, 2));
  if (missing.length) console.log(`(still missing in .env: ${missing.join(", ")})`);
  process.exit(0);
}

if (missing.length) {
  console.error(`Missing in .env: ${missing.join(", ")}`);
  process.exit(1);
}

const client = new WhatsAppClient({ baseUrl: KAPSO_PROXY_URL, kapsoApiKey: KAPSO_API_KEY });

try {
  const result = await client.messages.sendText(message);
  console.log(`Sent. Message ID: ${result.messages?.[0]?.id ?? "(none returned)"}`);
} catch (error) {
  console.error(`Send failed: ${error.message}`);
  process.exit(1);
}
