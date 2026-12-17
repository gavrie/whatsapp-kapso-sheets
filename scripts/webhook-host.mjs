// The hostname the Workers answer on (each person at https://<host>/<person>/webhook)
// and the Cloudflare zone it belongs to. They are kept out of the repo: set
// WEBHOOK_HOST and WEBHOOK_ZONE in the environment or in the git-ignored .env.

import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const envFile = new URL("../.env", import.meta.url);

export function webhookHost() {
  // Only these two values are read from .env; nothing else in it is loaded.
  const fromFile = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};
  const host = process.env.WEBHOOK_HOST || fromFile.WEBHOOK_HOST;
  const zone = process.env.WEBHOOK_ZONE || fromFile.WEBHOOK_ZONE;
  if (!host || !zone) {
    throw new Error(
      "Set WEBHOOK_HOST (e.g. wa.example.com) and WEBHOOK_ZONE (e.g. example.com) in .env or the environment",
    );
  }
  if (!/^[a-z0-9.-]+$/.test(host) || !/^[a-z0-9.-]+$/.test(zone)) {
    throw new Error("WEBHOOK_HOST and WEBHOOK_ZONE must be bare hostnames, without https:// or a path");
  }
  return { host, zone };
}
