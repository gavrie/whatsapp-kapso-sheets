import { normalizePhone } from "./phone.js";

const RANGE = "'Don''t log'!A2:A";

// A number typed without dashes (0501234567) into an Automatic-format cell is
// stored as the number 501234567: its leading zero is gone. Read unformatted,
// such a cell comes back as a JS number; 8 or 9 digits means a lost Israeli
// leading zero, so put it back. Strings and longer numbers keep the usual path.
function cellPhone(cell) {
  if (typeof cell === "number" && Number.isInteger(cell) && cell > 0) {
    const digits = String(cell);
    if (digits.length === 8 || digits.length === 9) return normalizePhone("0" + digits);
  }
  return normalizePhone(cell);
}

// Reads the "Don't log" list from its own spreadsheet and keeps it in isolate
// memory only, for at most ttlMs. Errors propagate; a failed read caches nothing.
export function createDontLogList({ google, spreadsheetId, now = Date.now, ttlMs = 60_000 }) {
  let phones = null;
  let loadedAt = 0;

  async function load() {
    const rows = await google.getValues(spreadsheetId, RANGE, { valueRenderOption: "UNFORMATTED_VALUE" });
    const set = new Set();
    for (const row of rows) {
      const phone = cellPhone(row?.[0]);
      if (phone) set.add(phone);
    }
    phones = set;
    loadedAt = now();
  }

  return {
    async has(normalizedPhone) {
      if (!phones || now() - loadedAt >= ttlMs) {
        phones = null;
        await load();
      }
      return phones.has(normalizedPhone);
    },
  };
}
