// Lines as RUIN Muster posts them (made by RUIN's own test, tests/run_auto_sync.lua
// with RUIN_LINES=<file>), read and applied.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { assemble, applyRecord } from "../src/guildchat.js";

const lines = fs.readFileSync(new URL("./fixtures/guildchat-lines.txt", import.meta.url), "utf8").trim().split("\n");
const T = 1800000000;
const msg = (content, i, author = "7") => ({ id: String(1000n + BigInt(i)), content, author: { id: author }, timestamp: new Date((T + i) * 1000).toISOString() });
const all = lines.map((l, i) => msg(l, i));

test("every message from the game is read whole", () => {
  const { done, from } = assemble(all, T);
  assert.equal(done.length, lines.filter((l) => /~RM1:\w{3}1/.test(l)).length);
  assert.equal(from, all.at(-1).id);
  const e = done[0].records[0];
  assert.deepEqual([e[0], e[3], e[4]], ["E", "Zul'Gurub – für alle", "Raid"]);
});

test("records change one thing at a time", () => {
  const recs = assemble(all, T).done.flatMap((d) => d.records);
  const id = recs[0][1], at = Number(recs[0][5]), cur = { ev: null, gone: false };
  const mine = recs.filter((r) => r[1] === id), steps = [];
  for (const r of mine) { assert.ok(applyRecord(cur, r, at - 1000), r.join("|")); steps.push(r[0] + Object.keys(cur.ev.signups).length); }
  assert.equal(steps.slice(0, 5).join(" "), "E0 S1 S2 S3 X2");
  assert.ok(cur.gone, "deleted at the end");
  assert.equal(cur.ev.bg.slice(0, 7), "Player-"); assert.deepEqual(cur.ev.need, [2, 5, 13]); assert.deepEqual(cur.ev.needDps, [6, 7]);
  assert.ok(cur.ev.weekly && cur.ev.roster && cur.ev.desc.startsWith("Bring potions"));
  assert.ok(!applyRecord(cur, mine[1], at - 1000), "a sign-up for a deleted event doesn't count");
  assert.ok(!applyRecord({ ev: null }, mine[0], at + 7 * 3600), "nor an event that's over");
});

test("an older sign-up or event doesn't replace a newer one", () => {
  const s = (role, t) => ["S", "e", "1-AA", "Ann", "MAGE", "G", role, String(t)], cur = { ev: null, gone: false };
  const e = (title, t) => ["E", "e", String(t), title, "Raid", String(T + 9999), "Ann", "G"];
  applyRecord(cur, e("One", 10), T); applyRecord(cur, s("T", 20), T);
  assert.ok(!applyRecord(cur, s("H", 15), T)); assert.ok(!applyRecord(cur, e("Old", 5), T));
  assert.ok(applyRecord(cur, e("Two", 30), T));
  assert.equal(cur.ev.title, "Two"); assert.equal(cur.ev.signups["Player-1-AA"].role, "T", "a changed event keeps its sign-ups");
});

test("parts: waited for, then given up on; damage and other chat ignored", () => {
  const first = lines.findIndex((l) => /~RM1:\w{3}12/.test(l)), a = msg(lines[first], 5), b = msg(lines[first + 1], 6);
  const r = assemble([msg("hi all", 1), a, msg("lol", 7)], T + 60);
  assert.equal(r.done.length, 0); assert.equal(r.from, String(BigInt(a.id) - 1n), "read again from its first part");
  assert.equal(assemble([a, msg("lol", 7)], T + 3600).from, "1007", "but not for ever");
  assert.equal(assemble([a, msg(lines[first + 1], 6, "8")], T).done.length, 0, "someone else's part isn't the rest of it");
  assert.equal(assemble([a, b], T).done.length, 1);
  assert.equal(assemble([a, { ...b, content: b.content.slice(0, -3) + "AAA" }], T).done.length, 0);
  assert.equal(assemble([msg("[RUIN] x ~RM1:abc11:not*code", 1), msg("[RUIN] x ~RM1:abc11:AAAA", 2)], T).done.length, 0);
});
