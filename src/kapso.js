// Calls to Kapso: erasing a contact (Platform API). Config is passed in,
// with an injectable `fetch`, so nothing here reads the environment. The
// Worker never sends WhatsApp messages.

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
