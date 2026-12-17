# Adding a person

A checklist for giving a new person (`<person>`: lowercase letters, digits and dashes) their own copy of the sheet-logging setup. Everything is per person; nothing in the code lists people. Do the steps in order. Placeholders like `<person>` and `<service-account-email>` are yours to fill in; never commit real keys or IDs of secrets.

Settings fields and the secrets file are described in `people/README.md`.

Examples below use `wa.example.com` for your `WEBHOOK_HOST` and `example.com` for your `WEBHOOK_ZONE` (both set in `.env`).

1. **Kapso project.**
   - Create a Kapso project for them and connect their WhatsApp number (coexistence with the Business app).
   - When connecting, choose **Don't share chats**.
   - Create a Platform API key for the project; it becomes `KAPSO_API_KEY` in step 6.
   - Note the phone number's ID in Kapso; it becomes `kapsoPhoneNumberId`.

2. **Google Cloud project, Sheets API, service account and key.**
   - Create a Google Cloud project for them and enable the Google Sheets API.
   - Create a service account named `sheets-<person>` (its address is `<service-account-email>`) and download its JSON key. Keep the key file outside the repo (for example `~/.config/whatsapp-kapso-sheets/sheets-<person>.json`, readable only by you); it goes into the secrets file in step 6, never into Git.
   - If key creation is refused, the organisation policy `iam.disableServiceAccountKeyCreation` is on. As Workspace admin, allow key creation for this project only, create the key, and consider turning the policy back on.
   - If the Workspace restricts sharing outside the domain, sharing with the service account (an `iam.gserviceaccount.com` address) needs an exception.

3. **Shared Drive with the two spreadsheets.**
   - Create a Shared Drive of their own, owned by the Workspace domain. Members: the person and `<service-account-email>`. Nobody else.
   - Keep both spreadsheets in a folder named after the person: `WhatsApp Kapso Sheets/<person>/`.
   - Name the spreadsheets after the person too: `WhatsApp message log - <person>` and `WhatsApp Don't log - <person>`.
   - Create the log spreadsheet. Set the spreadsheet time zone to `Asia/Jerusalem` (File > Settings).
     - One tab named `Messages`. Row 1 holds these 12 headers, in columns A to L: `Sent at`, `Direction`, `Customer phone`, `Customer name`, `Type`, `Text`, `Media link`, `Message ID`, `Reply to`, `Conversation ID`, `Origin`, `Raw`.
     - Format column A as date-time `yyyy-mm-dd hh:mm:ss` (Format > Number > Custom date and time).
     - A second tab named `Status`: `A1:A3` = `State`, `Last message logged`, `Last checked`, and in `A4` one line of help (updated on each message; a quiet day shows an older time). Format `B2:B3` as date-time `yyyy-mm-dd hh:mm:ss`. The Worker overwrites `B1:B3`.
   - Create the "Don't log" spreadsheet.
     - One tab named `Don't log`. Row 1 holds `Phone`, `Name or note`.
     - Format column A as Plain text (Format > Number > Plain text), so a number typed without dashes (0501234567) keeps its leading 0. The Worker copes either way, but plain text keeps the sheet readable.
     - A second tab named `Control`: `A1` = `Stop / עצור`, `B1` = a checkbox (Insert > Checkbox), left unticked, and in `A2` one line of help: tick to stop all logging, untick to start again. The Worker runs only while `B1` is unticked; a missing tab or an empty `B1` counts as stopped.
   - Copy each spreadsheet's ID from its URL (`https://docs.google.com/spreadsheets/d/<sheet-id>/edit`).

4. **Sharing.** Share the log spreadsheet with `<service-account-email>` as **Editor**, and the "Don't log" spreadsheet as **Viewer**.

5. **`people/<person>.json`.** Copy `people/example.json` and fill in every field (`people/README.md` describes each one), and keep it local: it is git-ignored and never committed, because it holds private IDs (check with `git status` that it does not show up):

   ```json
   {
     "person": "<person>",
     "kapsoPhoneNumberId": "<from step 1>",
     "logSheetId": "<log spreadsheet ID, from step 3>",
     "dontLogSheetId": "<Don't log spreadsheet ID, from step 3>",
     "timeZone": "Asia/Jerusalem",
     "sheetLogging": true,
     "echo": false,
     "cloudflareLogs": true
   }
   ```

   - `person` must match the file name. All values are strings except the three switches, which are `true` or `false`; the build stops with an error otherwise.
   - `echo` must be `false` for a real number: it replies to every incoming message and is for Sandbox testing only.
   - `cloudflareLogs` turns on Workers Logs (event name, message ID and outcome only).

6. **`people/<person>.secrets.json`** (git-ignored; check with `git status` that it does not show up):

   ```json
   { "KAPSO_WEBHOOK_SECRET": "<a long random string>", "KAPSO_API_KEY": "<from step 1>", "GOOGLE_SERVICE_ACCOUNT_KEY": "<the whole key file, as one JSON string>" }
   ```

   Generate the webhook secret with `openssl rand -hex 32`.

7. **Deploy:** `scripts/deploy.sh <person>`. Add `--dry-run` first to build and check without uploading.

8. **Firewall rule.** The rule on `wa.example.com` blocks everything except `POST` to each person's path. Add `<person>` to its list of paths. Look up the IDs once with `cf rulesets entrypoint get http_request_firewall_custom --zone <zone-id>` (they are `<ruleset-id>` and `<rule-id>`), then update the rule, keeping every existing person in the list. `--validate-only` checks the request without changing anything; drop it to apply.

   ```sh
   cf rulesets rules update <rule-id> --zone <zone-id> --ruleset-id <ruleset-id> --validate-only --body '{
     "action": "block",
     "description": "wa.example.com: only POST to a webhook path",
     "enabled": true,
     "expression": "(http.host eq \"wa.example.com\" and not (http.request.method eq \"POST\" and http.request.uri.path in {\"/gavrie/webhook\" \"/<person>/webhook\"}))"
   }'
   ```

   The path set lists every person, e.g. `{"/gavrie/webhook" "/alice/webhook"}`.

9. **Kapso webhook:** `npm run kapso-webhook -- <person>`. It finds the webhook on their number (the new URL, or the old `https://wa.example.com/webhook`), or creates one, pointing at `https://wa.example.com/<person>/webhook` with the events `whatsapp.message.received` and `whatsapp.message.sent`. Add `--dry-run` first to see what it would send; nothing is sent and the secret stays hidden.

10. **Test with one message.**
    - Send one WhatsApp message to their number from a phone that is not on the "Don't log" list. A row should appear in `Messages` within seconds.
    - Check that Sent at is in `Asia/Jerusalem` time and the phone number starts with `+`.
    - Add that test number to the "Don't log" sheet, wait a minute (the list is cached for up to 60 seconds), send another message: no new row, and the contact is erased in Kapso.
    - `messages.sh` / Cloudflare logs should show only event names, message IDs and outcomes (`logged`, `erased`, `skipped`, `ignored`, `failed`), never message text.
