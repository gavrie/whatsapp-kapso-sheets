import { normalizePhone } from "./phone.js";

const RANGE = "'Don''t log'!A2:A";
// The Stop switch: a checkbox on the Control tab. Only an unticked box (the
// boolean false) means running; anything else, or no Control tab, means stopped.
const CONTROL = "Control!B1";
const UNFORMATTED = { valueRenderOption: "UNFORMATTED_VALUE" };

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

// Reads the "Don't log" list and the Stop switch from the person's "Don't log"
// spreadsheet and keeps both in isolate memory only, for at most ttlMs. Errors
// propagate and a failed read caches nothing, with two exceptions that both
// mean stopped: a missing Control tab (a Sheets HTTP 400), and a list read that
// fails while the switch itself reads as stopped (the list isn't needed then).
export function createDontLogList({ google, spreadsheetId, now = Date.now, ttlMs = 60_000 }) {
  let phones = null;
  let stopped = true;
  let loadedAt = 0;

  async function readStopped() {
    let rows;
    try {
      rows = await google.getValues(spreadsheetId, CONTROL, UNFORMATTED);
    } catch (error) {
      if (error?.status === 400 && error?.source === "sheets") return true;
      throw error;
    }
    return rows?.[0]?.[0] !== false;
  }

  async function load() {
    const [list, control] = await Promise.allSettled([
      google.getValues(spreadsheetId, RANGE, UNFORMATTED),
      readStopped(),
    ]);
    if (control.status === "rejected") throw control.reason;
    const isStopped = control.value;
    if (list.status === "rejected" && !isStopped) throw list.reason;
    const rows = list.status === "fulfilled" ? list.value : [];
    const set = new Set();
    for (const row of rows) {
      const phone = cellPhone(row?.[0]);
      if (phone) set.add(phone);
    }
    phones = set;
    stopped = isStopped;
    loadedAt = now();
  }

  async function fresh() {
    if (!phones || now() - loadedAt >= ttlMs) {
      phones = null;
      await load();
    }
  }

  return {
    async has(normalizedPhone) {
      await fresh();
      return phones.has(normalizedPhone);
    },
    async isStopped() {
      await fresh();
      return stopped;
    },
  };
}
