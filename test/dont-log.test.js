import { test } from "node:test";
import assert from "node:assert/strict";
import { createDontLogList } from "../src/dont-log.js";

const ROWS = [["050-123-4567"], [], ["Avi"], ["+1 555 123 4567"], ["טלפון"]];

function setup(getValues) {
  let t = 0;
  const calls = [];
  const google = {
    getValues: async (...args) => {
      calls.push(args);
      return getValues(calls.length);
    },
  };
  const list = createDontLogList({ google, spreadsheetId: "sheet1", now: () => t });
  return { list, calls, advance: (ms) => { t += ms; } };
}

test("matches normalized entries and ignores blanks, names and headers", async () => {
  const { list, calls } = setup(() => ROWS);
  assert.equal(await list.has("972501234567"), true);
  assert.equal(await list.has("15551234567"), true);
  assert.equal(await list.has("972500000000"), false);
  assert.deepEqual(calls[0], ["sheet1", "'Don''t log'!A2:A", { valueRenderOption: "UNFORMATTED_VALUE" }]);
});

test("numeric cells that lost an Israeli leading zero still match", async () => {
  const { list } = setup(() => [[501234567], [21234567], [15551234567]]);
  assert.equal(await list.has("972501234567"), true);
  assert.equal(await list.has("97221234567"), true);
  assert.equal(await list.has("15551234567"), true);
  assert.equal(await list.has("501234567"), false);
});

test("caches for under a minute, then reloads", async () => {
  const { list, calls, advance } = setup(() => ROWS);
  await list.has("972501234567");
  advance(30_000);
  await list.has("972501234567");
  assert.equal(calls.length, 1);
  advance(31_000);
  await list.has("972501234567");
  assert.equal(calls.length, 2);
});

test("a failed read rejects and the next call retries", async () => {
  const { list, calls } = setup((n) => {
    if (n === 1) throw new Error("boom");
    return ROWS;
  });
  await assert.rejects(list.has("972501234567"), /boom/);
  assert.equal(await list.has("972501234567"), true);
  assert.equal(calls.length, 2);
});

test("a failed reload after expiry does not fall back to the stale list", async () => {
  const { list, advance } = setup((n) => {
    if (n === 2) throw new Error("boom");
    return ROWS;
  });
  await list.has("972501234567");
  advance(61_000);
  await assert.rejects(list.has("972501234567"), /boom/);
});
