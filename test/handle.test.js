import { test } from "node:test";
import assert from "node:assert/strict";
import { handleDelivery } from "../src/handle.js";
import { textReceived, textSent, usernameOnlyReceived } from "./fixtures/events.js";

const FRIEND = "972501234567";

function setup({
  friends = [],
  sheetLogging = true,
  echo = true,
  stopped = false,
  failDontLog,
  failStopped,
  failAppend,
  failErase,
  failStatus,
} = {}) {
  const calls = { append: [], erase: [], logs: [], status: [], has: 0 };
  const deps = {
    dontLog: {
      has: async (p) => {
        calls.has += 1;
        if (failDontLog) throw new Error("boom +972501234567");
        return friends.includes(p);
      },
      isStopped: async () => {
        if (failStopped) throw new Error("boom +972501234567");
        return stopped;
      },
    },
    writeStatus: async (s) => {
      calls.status.push(s);
      if (failStatus) throw new Error("status boom +972501234567");
    },
    appendRows: async (rows) => {
      if (failAppend) throw new Error("boom");
      calls.append.push(rows);
    },
    eraseContact: async (p) => {
      if (failErase) throw new Error("boom");
      calls.erase.push(p);
    },
    sheetLogging,
    echo,
    timeZone: "Asia/Jerusalem",
    log: (l) => calls.logs.push(l),
  };
  return { deps, calls };
}

const RECEIVED = "whatsapp.message.received";

test("customer received: one row, echo when enabled", async () => {
  const { deps, calls } = setup();
  const r = await handleDelivery(RECEIVED, [textReceived], deps);
  assert.equal(r.status, 200);
  assert.equal(calls.append.length, 1);
  assert.equal(calls.append[0].length, 1);
  assert.deepEqual(r.echoes, [textReceived]);
  assert.equal(calls.erase.length, 0);
});

test("received event without a top-level event field is echoed", async () => {
  assert.equal("event" in textReceived, false);
  const { deps } = setup();
  const r = await handleDelivery(RECEIVED, [textReceived], deps);
  assert.deepEqual(r.echoes, [textReceived]);
});

test("echo disabled gives no echoes", async () => {
  const { deps } = setup({ echo: false });
  const r = await handleDelivery(RECEIVED, [textReceived], deps);
  assert.deepEqual(r.echoes, []);
});

test("friend received: erased, no append, no echo", async () => {
  const { deps, calls } = setup({ friends: [FRIEND] });
  const r = await handleDelivery(RECEIVED, [textReceived], deps);
  assert.equal(r.status, 200);
  assert.deepEqual(calls.erase, [FRIEND]);
  assert.equal(calls.append.length, 0);
  assert.deepEqual(r.echoes, []);
});

test("friend outbound is erased", async () => {
  const { deps, calls } = setup({ friends: ["972507654321"] });
  const r = await handleDelivery("whatsapp.message.sent", [textSent], deps);
  assert.equal(r.status, 200);
  assert.deepEqual(calls.erase, ["972507654321"]);
  assert.equal(calls.append.length, 0);
});

test("outbound customer is logged but never echoed", async () => {
  const { deps, calls } = setup();
  const r = await handleDelivery("whatsapp.message.sent", [textSent], deps);
  assert.equal(calls.append[0].length, 1);
  assert.deepEqual(r.echoes, []);
});

test("sent event without kapso.direction is logged as out to the recipient", async () => {
  const event = structuredClone(textSent);
  delete event.message.kapso.direction;
  delete event.conversation.phone_number;
  const { deps, calls } = setup();
  const r = await handleDelivery("whatsapp.message.sent", [event], deps);
  assert.equal(r.status, 200);
  const row = calls.append[0][0];
  assert.equal(row[1], "out");
  assert.equal(row[2], "+972507654321");
  assert.deepEqual(r.echoes, []);
});

test("username-only sender: nothing happens", async () => {
  const { deps, calls } = setup();
  const r = await handleDelivery(RECEIVED, [usernameOnlyReceived], deps);
  assert.equal(r.status, 200);
  assert.equal(calls.append.length, 0);
  assert.equal(calls.erase.length, 0);
  assert.deepEqual(r.echoes, []);
  assert.equal(calls.logs[0].outcome, "skipped");
});

test("other event names are ignored", async () => {
  const { deps, calls } = setup({ failDontLog: true });
  const r = await handleDelivery("whatsapp.message.delivered", [textReceived], deps);
  assert.deepEqual(r, { status: 200, echoes: [] });
  assert.equal(calls.append.length + calls.erase.length, 0);
  assert.equal(calls.logs[0].outcome, "ignored");
});

test("sheetLogging off: no append, friend still erased, echo still decided", async () => {
  const off = setup({ sheetLogging: false });
  const r = await handleDelivery(RECEIVED, [textReceived], off.deps);
  assert.equal(off.calls.append.length, 0);
  assert.deepEqual(r.echoes, [textReceived]);
  const f = setup({ sheetLogging: false, friends: [FRIEND] });
  await handleDelivery(RECEIVED, [textReceived], f.deps);
  assert.deepEqual(f.calls.erase, [FRIEND]);
});

test("failures give 500 and no echoes", async () => {
  for (const opt of [{ failDontLog: true }, { failAppend: true }, { failErase: true, friends: [FRIEND] }]) {
    const { deps, calls } = setup(opt);
    const r = await handleDelivery(RECEIVED, [textReceived], deps);
    assert.deepEqual(r, { status: 500, echoes: [] });
    assert.equal(calls.logs.at(-1).outcome, "failed");
    assert.ok(!JSON.stringify(calls.logs).includes("boom"));
  }
});

test("each failure is logged with its own error kind", async () => {
  const cases = [
    [{ failDontLog: true }, "dont_log"],
    [{ failAppend: true }, "append"],
    [{ failErase: true, friends: [FRIEND] }, "erase"],
  ];
  for (const [opt, kind] of cases) {
    const { deps, calls } = setup(opt);
    await handleDelivery(RECEIVED, [textReceived], deps);
    assert.equal(calls.logs.at(-1).error, kind);
  }
});

test("a row that cannot be built is logged as error kind row", async () => {
  const { deps, calls } = setup({ sheetLogging: false });
  deps.timeZone = "Not/AZone"; // makes eventToRow throw
  const r = await handleDelivery(RECEIVED, [textReceived], deps);
  assert.deepEqual(r, { status: 500, echoes: [] });
  assert.deepEqual(calls.logs, [
    { event: RECEIVED, messageId: textReceived.message.id, outcome: "failed", error: "row" },
  ]);
});

test("batch: one erase, one append with 2 rows, erase before append", async () => {
  const friendEvent = { ...textReceived, conversation: { ...textReceived.conversation, phone_number: "+972509990000" }, message: { ...textReceived.message, id: "wamid.F" } };
  const second = { ...textReceived, message: { ...textReceived.message, id: "wamid.T2" } };
  const { deps, calls } = setup({ friends: ["972509990000"] });
  const order = [];
  const { eraseContact, appendRows } = deps;
  deps.eraseContact = async (p) => { order.push("erase"); await eraseContact(p); };
  deps.appendRows = async (r) => { order.push("append"); await appendRows(r); };
  const r = await handleDelivery(RECEIVED, [textReceived, friendEvent, second], deps);
  assert.equal(r.status, 200);
  assert.deepEqual(calls.erase, ["972509990000"]);
  assert.equal(calls.append.length, 1);
  assert.equal(calls.append[0].length, 2);
  assert.deepEqual(order, ["erase", "append"]);
  assert.equal(r.echoes.length, 2);
});

test("log lines hold only event, messageId, outcome (and error kind)", async () => {
  const { deps, calls } = setup({ friends: [FRIEND] });
  await handleDelivery(RECEIVED, [textReceived, usernameOnlyReceived], deps);
  const f = setup({ failAppend: true });
  await handleDelivery(RECEIVED, [textReceived], f.deps);
  const all = [...calls.logs, ...f.calls.logs];
  for (const l of all) {
    assert.deepEqual(Object.keys(l).filter((k) => !["event", "messageId", "outcome", "error"].includes(k)), []);
  }
  const text = JSON.stringify(all);
  for (const s of ["972501234567", "501234567", "Test Customer", "world"]) {
    assert.ok(!text.includes(s), s);
  }
});

// The Stop switch and the status line.

test("stopped: a customer message is dropped and the status says stopped", async () => {
  const { deps, calls } = setup({ stopped: true });
  const r = await handleDelivery(RECEIVED, [textReceived], deps);
  assert.equal(r.status, 200);
  assert.deepEqual(r.echoes, []);
  assert.equal(calls.append.length, 0);
  assert.equal(calls.has, 0);
  assert.deepEqual(calls.logs, [{ event: RECEIVED, messageId: textReceived.message.id, outcome: "stopped" }]);
  await r.statusWrite;
  assert.deepEqual(calls.status, [{ state: "stopped", logged: false }]);
});

test("stopped: a friend is not erased", async () => {
  const { deps, calls } = setup({ stopped: true, friends: [FRIEND] });
  await handleDelivery(RECEIVED, [textReceived], deps);
  assert.equal(calls.erase.length, 0);
});

test("running: a logged customer message writes running and logged", async () => {
  const { deps, calls } = setup();
  const r = await handleDelivery(RECEIVED, [textReceived], deps);
  await r.statusWrite;
  assert.deepEqual(calls.status, [{ state: "running", logged: true }]);
});

test("running with sheet logging off: status says not logged", async () => {
  const { deps, calls } = setup({ sheetLogging: false });
  const r = await handleDelivery(RECEIVED, [textReceived], deps);
  await r.statusWrite;
  assert.deepEqual(calls.status, [{ state: "running", logged: false }]);
});

test("running, friend only: status says not logged", async () => {
  const { deps, calls } = setup({ friends: [FRIEND] });
  const r = await handleDelivery(RECEIVED, [textReceived], deps);
  await r.statusWrite;
  assert.deepEqual(calls.status, [{ state: "running", logged: false }]);
});

test("a failed status write does not change the result and logs nothing from the error", async () => {
  const { deps, calls } = setup({ failStatus: true });
  const r = await handleDelivery(RECEIVED, [textReceived], deps);
  assert.equal(r.status, 200);
  assert.deepEqual(r.echoes, [textReceived]);
  assert.equal(calls.append.length, 1);
  await r.statusWrite;
  const statusLine = calls.logs.find((l) => l.outcome === "status_failed");
  assert.deepEqual(statusLine, { event: RECEIVED, messageId: null, outcome: "status_failed" });
  assert.ok(!JSON.stringify(calls.logs).includes("972501234567"));
});

test("a failed switch read answers 500 and writes no status", async () => {
  const { deps, calls } = setup({ failStopped: true });
  const r = await handleDelivery(RECEIVED, [textReceived], deps);
  assert.equal(r.status, 500);
  assert.deepEqual(calls.status, []);
  assert.deepEqual(calls.logs, [{ event: RECEIVED, messageId: textReceived.message.id, outcome: "failed", error: "dont_log" }]);
});

test("receipts check neither the switch nor the status", async () => {
  const { deps, calls } = setup({ failStopped: true, failStatus: true });
  const r = await handleDelivery("whatsapp.message.delivered", [textReceived], deps);
  assert.equal(r.status, 200);
  assert.deepEqual(calls.status, []);
});

test("a delivery that fails writes no status", async () => {
  const { deps, calls } = setup({ failAppend: true });
  const r = await handleDelivery(RECEIVED, [textReceived], deps);
  assert.equal(r.status, 500);
  assert.deepEqual(calls.status, []);
});

test("the answer to Kapso does not wait for the status write", async () => {
  const { deps } = setup();
  deps.writeStatus = () => new Promise(() => {}); // never settles
  const r = await Promise.race([
    handleDelivery(RECEIVED, [textReceived], deps),
    new Promise((resolve) => setTimeout(() => resolve("timed out"), 200)),
  ]);
  assert.notEqual(r, "timed out");
  assert.equal(r.status, 200);
  assert.ok(r.statusWrite instanceof Promise);
});

test("stopped: a batch with a friend logs stopped for each event and erases no one", async () => {
  const friendEvent = { ...textReceived, conversation: { ...textReceived.conversation, phone_number: "+972509990000" } };
  const { deps, calls } = setup({ stopped: true, friends: ["972509990000"] });
  const r = await handleDelivery(RECEIVED, [textReceived, friendEvent], deps);
  assert.equal(r.status, 200);
  assert.equal(calls.erase.length, 0);
  assert.equal(calls.logs.filter((l) => l.outcome === "stopped").length, 2);
});
