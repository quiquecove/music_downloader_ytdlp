import assert from "node:assert/strict";
import { test } from "node:test";
import { SLEEP_FADE, formatRemaining, sleepIn, sleepRemaining, sleepVolume } from "../src/sleepTimer.ts";

test("cuenta lo que falta desde la hora de fin", () => {
  const t = sleepIn(30, 1000);
  assert.equal(sleepRemaining(t, 1000), 30 * 60_000);
  assert.equal(sleepRemaining(t, 1000 + 31 * 60_000), 0);
  assert.equal(sleepRemaining({ kind: "track" }), null);
  assert.equal(sleepRemaining(null), null);
});

test("no acepta duraciones sin sentido", () => {
  for (const m of [0, -5, NaN, Infinity, 721]) assert.equal(sleepIn(m), null);
});

test("el volumen solo baja al final", () => {
  assert.equal(sleepVolume(SLEEP_FADE * 4), 1);
  assert.equal(sleepVolume(SLEEP_FADE / 2), 0.5);
  assert.equal(sleepVolume(0), 0);
});

test("texto de lo que falta", () => {
  assert.equal(formatRemaining(40_000), "40 s");
  assert.equal(formatRemaining(15 * 60_000), "15 min");
  assert.equal(formatRemaining(59.5 * 60_000), "1 h 00 min");
  assert.equal(formatRemaining(65 * 60_000), "1 h 05 min");
});
