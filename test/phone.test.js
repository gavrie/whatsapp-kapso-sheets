import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizePhone } from "../src/phone.js";

test("local Israeli number becomes international", () => {
  assert.equal(normalizePhone("050-123-4567"), "972501234567");
});

test("plus prefix and spaces are removed", () => {
  assert.equal(normalizePhone("+972 50 123 4567"), "972501234567");
});

test("00 international prefix is dropped", () => {
  assert.equal(normalizePhone("00972501234567"), "972501234567");
});

test("already normalized number is unchanged", () => {
  assert.equal(normalizePhone("972501234567"), "972501234567");
});

test("RTL/LTR marks are ignored", () => {
  assert.equal(normalizePhone("‏+972 50-123-4567‎"), "972501234567");
});

test("non-Israeli number keeps its country code", () => {
  assert.equal(normalizePhone("+1 (555) 123-4567"), "15551234567");
});

test("numbers are accepted", () => {
  assert.equal(normalizePhone(972501234567), "972501234567");
});

test("invalid input returns null", () => {
  assert.equal(normalizePhone("טלפון"), null);
  assert.equal(normalizePhone(""), null);
  assert.equal(normalizePhone("123"), null);
  assert.equal(normalizePhone(null), null);
});
