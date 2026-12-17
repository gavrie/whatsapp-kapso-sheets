import { test } from "node:test";
import assert from "node:assert/strict";
import { createDontLogList } from "../src/dont-log.js";

const ROWS = [["050-123-4567"], [], ["Avi"], ["+1 555 123 4567"], ["טלפון"]];

const LIST = "'Don''t log'!A2:A";
const CONTROL = "Control!B1";

// The fake answers by range. list(n) and control(n) get the 1-based count of
// reads of that range so far, and may throw.
function setup({ list = () => ROWS, control = () => [[false]] } = {}) {
  let t = 0;
  const calls = [];
  const count = { [LIST]: 0, [CONTROL]: 0 };
  const google = {
    getValues: async (...args) => {
      calls.push(args);
      const range = args[1];
      count[range] += 1;
      return range === CONTROL ? control(count[range]) : list(count[range]);
    },
  };
  const dontLog = createDontLogList({ google, spreadsheetId: "sheet1", now: () => t });
  const listReads = () => calls.filter((c) => c[1] === LIST).length;
  return { list: dontLog, calls, listReads, advance: (ms) => { t += ms; } };
}

test("matches normalized entries and ignores blanks, names and headers", async () => {
  const { list, calls } = setup();
  assert.equal(await list.has("972501234567"), true);
  assert.equal(await list.has("15551234567"), true);
  assert.equal(await list.has("972500000000"), false);
  assert.deepEqual(calls.find((c) => c[1] === LIST), ["sheet1", LIST, { valueRenderOption: "UNFORMATTED_VALUE" }]);
});

test("numeric cells that lost an Israeli leading zero still match", async () => {
  const { list } = setup({ list: () => [[501234567], [21234567], [15551234567]] });
  assert.equal(await list.has("972501234567"), true);
  assert.equal(await list.has("97221234567"), true);
  assert.equal(await list.has("15551234567"), true);
  assert.equal(await list.has("501234567"), false);
});

test("caches for under a minute, then reloads", async () => {
  const { list, listReads, advance } = setup();
  await list.has("972501234567");
  advance(30_000);
  await list.has("972501234567");
  assert.equal(listReads(), 1);
  advance(31_000);
  await list.has("972501234567");
  assert.equal(listReads(), 2);
});

test("a failed read rejects and the next call retries", async () => {
  const { list, listReads } = setup({
    list: (n) => {
      if (n === 1) throw new Error("boom");
      return ROWS;
    },
  });
  await assert.rejects(list.has("972501234567"), /boom/);
  assert.equal(await list.has("972501234567"), true);
  assert.equal(listReads(), 2);
});

test("a failed reload after expiry does not fall back to the stale list", async () => {
  const { list, advance } = setup({
    list: (n) => {
      if (n === 2) throw new Error("boom");
      return ROWS;
    },
  });
  await list.has("972501234567");
  advance(61_000);
  await assert.rejects(list.has("972501234567"), /boom/);
});

// The Stop switch: Control!B1, read with the list. Only the boolean false runs.

test("an unticked Stop box (false) means running", async () => {
  const { list, calls } = setup({ control: () => [[false]] });
  assert.equal(await list.isStopped(), false);
  assert.deepEqual(calls.find((c) => c[1] === CONTROL), ["sheet1", CONTROL, { valueRenderOption: "UNFORMATTED_VALUE" }]);
});

test("a ticked Stop box (true) means stopped", async () => {
  const { list } = setup({ control: () => [[true]] });
  assert.equal(await list.isStopped(), true);
});

test("an empty Stop cell (checkbox deleted) means stopped", async () => {
  assert.equal(await setup({ control: () => [] }).list.isStopped(), true);
  assert.equal(await setup({ control: () => undefined }).list.isStopped(), true);
  assert.equal(await setup({ control: () => [[]] }).list.isStopped(), true);
});

test("the text FALSE typed by hand means stopped; only the boolean false runs", async () => {
  assert.equal(await setup({ control: () => [["FALSE"]] }).list.isStopped(), true);
});

test("a missing Control tab (HTTP 400) means stopped, and the list still works", async () => {
  const { list } = setup({
    control: () => {
      throw Object.assign(new Error("Google Sheets GET failed: HTTP 400"), { status: 400, source: "sheets" });
    },
  });
  assert.equal(await list.isStopped(), true);
  assert.equal(await list.has("972501234567"), true);
});

test("any other failure reading the switch rejects", async () => {
  const { list } = setup({
    control: () => {
      throw Object.assign(new Error("Google Sheets GET failed: HTTP 503"), { status: 503, source: "sheets" });
    },
  });
  await assert.rejects(list.isStopped(), /503/);
});

test("one load serves has() and isStopped(); after a minute a flipped switch is seen", async () => {
  const { list, listReads, advance } = setup({ control: (n) => [[n === 1]] });
  assert.equal(await list.isStopped(), true);
  assert.equal(await list.has("972501234567"), true);
  assert.equal(listReads(), 1);
  advance(61_000);
  assert.equal(await list.isStopped(), false);
  assert.equal(listReads(), 2);
});

test("a ticked box wins even when the list read fails: stopped, not an error", async () => {
  const { list } = setup({
    control: () => [[true]],
    list: () => {
      throw Object.assign(new Error("Google Sheets GET failed: HTTP 503"), { status: 503, source: "sheets" });
    },
  });
  assert.equal(await list.isStopped(), true);
});

test("a failed list read while running still rejects", async () => {
  const { list } = setup({
    list: () => {
      throw Object.assign(new Error("Google Sheets GET failed: HTTP 503"), { status: 503, source: "sheets" });
    },
  });
  await assert.rejects(list.isStopped(), /503/);
});

test("a sign-in failure (token HTTP 400) is an error, not a missing Control tab", async () => {
  const tokenError = () => {
    throw Object.assign(new Error("Google token request failed: HTTP 400"), { status: 400, source: "token" });
  };
  const { list } = setup({ control: tokenError, list: tokenError });
  await assert.rejects(list.isStopped(), /token/);
});

test("a failed reload after the box is ticked does not fall back to running", async () => {
  const { list, advance } = setup({
    control: (n) => {
      if (n === 2) throw Object.assign(new Error("Google Sheets GET failed: HTTP 503"), { status: 503, source: "sheets" });
      return [[false]];
    },
  });
  assert.equal(await list.isStopped(), false);
  advance(61_000);
  await assert.rejects(list.isStopped(), /503/);
});
