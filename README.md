# whatsapp-kapso-sheets

Log the WhatsApp messages a small business exchanges with its customers to a
Google Sheet, so that an AI agent (Gemini or any other) can plan the work from
it: which customers are active, who is waiting for an answer, and which dates
and times were agreed.

Messages to and from friends and family are kept out. The owner lists their
numbers in a separate "Don't log" sheet; those messages are never written to
the log, and the contact is erased from Kapso.

It is a Cloudflare Worker that receives [Kapso](https://kapso.ai) webhooks for
a WhatsApp Business number and writes to Google Sheets through a Google service
account. The owner keeps using the WhatsApp Business app on their phone.

## How it works

For each message Kapso delivers (a customer's message, or a reply the owner
sent from the app), the Worker:

1. checks Kapso's signature;
2. reads the owner's "Don't log" list (kept in memory for at most a minute);
3. if the other party is on the list, erases that contact from Kapso and writes
   nothing;
4. otherwise appends one row to the `Messages` tab of the owner's log sheet;
5. answers Kapso with 500 if any of that fails, so Kapso retries.

Nothing about messages is stored on Cloudflare, and the Worker's logs carry
only message IDs and outcomes, never names, numbers or text.

Each person gets a complete, separate copy: their own Kapso project, Worker,
service account and sheets, sharing only this code. A copy is chosen with
`PERSON=<person>` and configured in `people/<person>.json`.

## Repository layout

| Path | What it is |
|---|---|
| `src/` | The Worker: `index.js` (entry point), `handle.js` (what to do with each message), `event.js` (message → row), `dont-log.js`, `google.js`, `kapso.js`, `phone.js` |
| `test/` | Unit tests (`npm test`) |
| `people/` | One settings file per copy, local and git-ignored; `example.json` is the committed template. See [people/README.md](people/README.md) |
| `cloudflare.config.ts` | Worker config, built per person with the `cf` CLI |
| `scripts/deploy.sh` | Deploy one person's copy |
| `scripts/publish-main.sh` | Copy the private `dev` branch to the public `main` as one commit |
| `scripts/kapso-webhook.mjs` | Point a person's Kapso webhook at their copy |
| `docs/adding-a-person.md` | Step-by-step setup for a new person |
| `docs/README.he.md` | A short introduction in Hebrew for the people who use the logs |
| `docs/agent-prompts.md` | Prompts (English and Hebrew) for agents that read the log, and how the log is laid out |
| `docs/superpowers/` | The design document and implementation plan |
| `send.mjs`, `messages.sh` | Small tools: send a test message, follow the Worker's logs |
| `apps-script/`, `sheet-log-workflow.mjs` | An earlier prototype (Kapso workflow + Apps Script), to be removed |

## Using it

- Requirements: Node 22 or later, a Cloudflare account with a zone for the
  webhook hostname, a Kapso project per WhatsApp number, and a Google Cloud
  project with the Sheets API.
- Set `WEBHOOK_HOST` (for example `wa.example.com`) and `WEBHOOK_ZONE` (for
  example `example.com`) in `.env`, as in `.env.example`. Each person's copy
  answers on `https://<WEBHOOK_HOST>/<person>/webhook`. The docs use
  `wa.example.com` as a stand-in.
- Follow [docs/adding-a-person.md](docs/adding-a-person.md) to set up a copy.
- `npm test` runs the tests; `PERSON=<person> npm run dev` runs a copy locally;
  `scripts/deploy.sh <person> --dry-run` builds without deploying.

Secrets and per-person settings live only in git-ignored files (`.env`, `people/<person>.json`, `people/<person>.secrets.json`).
