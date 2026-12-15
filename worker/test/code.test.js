import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { decodeCode, payloadEvents, djb2, unlzw } from "../src/code.js";
import { cleanEvent } from "../src/merge.js";

const here = new URL(".", import.meta.url).pathname;
const sample = fs.readFileSync(here + "fixtures/sample-code.txt", "utf8");
const [id, title] = fs.readFileSync(here + "fixtures/sample-code.expect", "utf8").split("\n");

test("reads a code made by RUIN Muster (Sync.lua in the test game)", () => {
  const r = decodeCode(sample);
  assert.equal(r.error, undefined);
  const evs = payloadEvents(r.payload).map(cleanEvent).filter(Boolean);
  const ev = evs.find((e) => e.id === id);
  assert.ok(ev, "event present");
  assert.equal(ev.title, title.slice(0, 40));
  assert.deepEqual(ev.need, [2, 4, 14]);
  assert.equal(ev.size, 20);
  assert.equal(ev.signups["Player-1-00000002"].role, "T");
});

test("whitespace and line breaks from pasting don't matter", () => {
  const spaced = sample.replace(/(.{50})/g, "$1\n  ");
  assert.equal(decodeCode(spaced).error, undefined);
});

test("damaged, partial and foreign codes give a helpful message", () => {
  assert.match(decodeCode("").error, /empty/);
  assert.match(decodeCode("hello there").error, /isn't a RUIN Muster code/);
  assert.match(decodeCode(sample.slice(0, 200)).error, /missing/);
  const body = sample.split(":")[1].split(".")[0];
  const flipped = "RUIN-DISCORD1:" + (body[0] === "A" ? "B" : "A") + body.slice(1) + "." + sample.split(".").pop();
  assert.match(decodeCode(flipped).error, /damaged/);
});

test("djb2 matches RUIN Core's ns.Hash", () => {
  assert.equal(djb2(""), "00001505");          // 5381
  assert.equal(djb2("a"), "0002b606");         // 5381*33+97
});

test("LZW rejects a code that points past its dictionary", () => {
  assert.throws(() => unlzw(Uint8Array.from([0xff, 0xff, 0xff, 0xff])), /damaged/);
});

test("a code says which events made in Discord the game has (sn)", () => {
  const text = fs.readFileSync(new URL("./fixtures/seen-code.txt", import.meta.url), "utf8");
  const d = decodeCode(text);
  assert.ok(!d.error, d.error);
  const sn = Array.isArray(d.payload.sn) ? d.payload.sn : Object.values(d.payload.sn || {});
  assert.deepEqual(sn, ["D0123456789abcd0"]);
});

test("a code from a Muster with Melee and Ranged: the split and the sign-ups", () => {
  const text = fs.readFileSync(new URL("./fixtures/split-code.txt", import.meta.url), "utf8");
  const id = fs.readFileSync(new URL("./fixtures/split-code.txt.expect", import.meta.url), "utf8").trim();
  const d = decodeCode(text);
  assert.ok(!d.error, d.error);
  const ev = cleanEvent(payloadEvents(d.payload).find((e) => e.id === id));
  assert.deepEqual(ev.need, [1, 1, 3]);
  assert.deepEqual(ev.needDps, [2, 1]);
  assert.deepEqual(Object.values(ev.signups).map((s) => s.role).sort(), ["M", "R"]);
});

test("a code says which weekly series an event belongs to", () => {
  const text = fs.readFileSync(new URL("./fixtures/weekly-code.txt", import.meta.url), "utf8");
  const id = fs.readFileSync(new URL("./fixtures/weekly-code.txt.expect", import.meta.url), "utf8").trim();
  const d = decodeCode(text);
  assert.ok(!d.error, d.error);
  const ev = cleanEvent(payloadEvents(d.payload).find((e) => e.id === id));
  assert.equal(ev.weekly, true);
  assert.equal(ev.series, id);
  assert.equal(ev.week, 0);
});
