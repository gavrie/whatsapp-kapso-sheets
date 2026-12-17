// Calls to Kapso: erasing a contact (Platform API) and echoing a reply
// (Meta-compatible proxy, through the SDK). Config is passed in, with an
// injectable `fetch`, so nothing here reads the environment.

import { WhatsAppClient } from "@kapso/whatsapp-cloud-api";

const KAPSO_PROXY_URL = "https://api.kapso.ai/meta/whatsapp";
const KAPSO_PLATFORM_URL = "https://api.kapso.ai/platform/v1";

// Erases a contact and its conversations from Kapso. `normalizedPhone` is
// digits only; the identifier Kapso wants is E.164 ("+" then digits).
// 404 means it is already gone. The error carries the status only.
export async function eraseContact({ apiKey, baseUrl = KAPSO_PLATFORM_URL, fetch }, normalizedPhone) {
  const response = await fetch(`${baseUrl}/whatsapp/contacts/${encodeURIComponent(`+${normalizedPhone}`)}`, {
    method: "DELETE",
    headers: { "X-API-Key": apiKey },
  });
  if (response.status === 204 || response.status === 404) return;
  throw new Error(`Kapso erase failed with status ${response.status}`);
}

function echoText(msg) {
  return msg.type === "text" ? `Echo: ${msg.text?.body ?? ""}` : `Echo: got your ${msg.type} message`;
}

// Reply to an incoming message, quoting it. Only inbound messages get one,
// so the Worker never answers its own replies. Never throws; failures are
// logged with the message ID only.
export async function sendEcho({ apiKey, baseUrl, fetch }, event) {
  const msg = event.message ?? {};
  if (msg.kapso?.direction === "outbound") return;
  const to = msg.from;
  const recipient = to ? undefined : msg.from_user_id;
  if (!msg.id || (!to && !recipient)) {
    console.warn("Not echoing a message without an ID or sender", { id: msg.id });
    return;
  }

  try {
    const client = new WhatsAppClient({
      baseUrl: baseUrl || KAPSO_PROXY_URL,
      kapsoApiKey: apiKey,
      // The SDK stores fetch unbound, which the Workers runtime rejects with
      // "Illegal invocation"; a wrapper keeps the right `this`.
      fetch: (input, init) => fetch(input, init),
    });
    await client.messages.sendText({
      phoneNumberId: event.phone_number_id ?? event.conversation?.phone_number_id,
      ...(to ? { to } : { recipient }),
      contextMessageId: msg.id,
      body: echoText(msg),
    });
  } catch {
    console.error(`Echo to ${msg.id} failed`);
  }
}
