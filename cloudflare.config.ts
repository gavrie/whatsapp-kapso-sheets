import { readFileSync } from "node:fs";
import { bindings, defineConfig, triggers } from "cf/config";
import { webhookHost } from "./scripts/webhook-host.mjs";

// One copy of the Worker per person. PERSON picks the settings file
// people/<person>.json; scripts/deploy.sh sets it and uploads that person's
// secrets from people/<person>.secrets.json.
const person = process.env.PERSON;
if (!person) {
  throw new Error("Set PERSON to choose whose copy to build, e.g. PERSON=gavrie (settings in people/<person>.json)");
}
if (!/^[a-z0-9-]+$/.test(person)) {
  throw new Error(`PERSON=${person} is not a valid name: use lowercase letters, digits and dashes`);
}
const settingsFile = new URL(`./people/${person}.json`, import.meta.url);
let settings;
try {
  settings = JSON.parse(readFileSync(settingsFile, "utf8"));
} catch (error) {
  throw new Error(
    (error as { code?: string }).code === "ENOENT"
      ? `No settings for PERSON=${person}: people/${person}.json does not exist`
      : `people/${person}.json is not valid JSON`,
  );
}
if (settings.person !== person) {
  throw new Error(`people/${person}.json says "person": ${JSON.stringify(settings.person)}, expected "${person}"`);
}
// Every field must be there with the right type. The sheet IDs may be empty
// strings (no sheets yet); everything else is checked for type only.
const fieldTypes = {
  person: "string",
  kapsoPhoneNumberId: "string",
  logSheetId: "string",
  dontLogSheetId: "string",
  timeZone: "string",
  sheetLogging: "boolean",
  echo: "boolean",
  cloudflareLogs: "boolean",
} as const;
for (const [field, type] of Object.entries(fieldTypes)) {
  if (typeof settings[field] !== type) {
    throw new Error(
      `people/${person}.json: "${field}" must be a ${type === "string" ? "string" : "boolean (true or false)"}, got ${JSON.stringify(settings[field]) ?? "nothing"}`,
    );
  }
}

// The hostname and zone come from .env (WEBHOOK_HOST, WEBHOOK_ZONE), not the repo.
const { host, zone } = webhookHost();

const onOff = (value: boolean) => bindings.text(value ? "on" : "off");

export default defineConfig({
  worker: {
    name: `kapso-whatsapp-${person}`,
    entrypoint: "./src/index.js",
    compatibilityDate: "2026-12-17",
    // The Kapso SDK's signature check uses node:crypto, and its API calls
    // refuse redirects (fetch redirect: "error"), which Workers only allows
    // with fetch_redirect_error.
    compatibilityFlags: ["nodejs_compat", "fetch_redirect_error"],
    // Each copy owns one path on the shared hostname.
    triggers: [triggers.fetch({ pattern: `${host}/${person}/*`, zone })],
    workersDev: false,
    previewUrls: false,
    observability: { logs: { enabled: settings.cloudflareLogs } },
    env: {
      PERSON: bindings.text(person),
      LOG_SHEET_ID: bindings.text(settings.logSheetId),
      DONT_LOG_SHEET_ID: bindings.text(settings.dontLogSheetId),
      TIME_ZONE: bindings.text(settings.timeZone),
      SHEET_LOGGING: onOff(settings.sheetLogging),
      ECHO: onOff(settings.echo),
      // Shared with this person's Kapso webhook.
      KAPSO_WEBHOOK_SECRET: bindings.secret(),
      // This person's Kapso project: erasing contacts and sending echoes.
      KAPSO_API_KEY: bindings.secret(),
      // The whole service-account key file, as one JSON string.
      GOOGLE_SERVICE_ACCOUNT_KEY: bindings.secret(),
      // Local tests only: `KAPSO_API_BASE_URL=http://localhost:4010 npm run dev`
      // sends the echo replies to a mock instead of Kapso, and
      // KAPSO_PLATFORM_BASE_URL does the same for erasing. Unset, the Worker
      // uses Kapso's API.
      ...(process.env.KAPSO_API_BASE_URL
        ? { KAPSO_API_BASE_URL: bindings.text(process.env.KAPSO_API_BASE_URL) }
        : {}),
      ...(process.env.KAPSO_PLATFORM_BASE_URL
        ? { KAPSO_PLATFORM_BASE_URL: bindings.text(process.env.KAPSO_PLATFORM_BASE_URL) }
        : {}),
    },
  },
});
