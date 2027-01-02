import test from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { eventItem, lzw, serialize } from "../src/appdata.js";
import { publicKey, sign } from "../src/sign.js";
import { deserialize, unlzw } from "../src/code.js";

test("what the game unpacks is what was packed", () => {
  const item = { k: "E", title: "Zul'Gurub – für alle", at: 1798900000, need: [2, 3, 5], weekly: undefined, s: { "Player-1-A": { n: "Ana", r: "T" } }, x: {} };
  const text = Buffer.concat(serialize(item));
  const back = Buffer.from(unlzw(lzw(text)));
  assert.deepEqual(back, text);
  const big = Buffer.from(Array.from({ length: 60000 }, (_, i) => (i * i * 31 + (i >> 5)) & 255));
  assert.deepEqual(Buffer.from(unlzw(lzw(big))), big);
  assert.equal(Buffer.concat(serialize({ b: 1, a: [true, "x"] })).toString(), "{s1:a{n1;Tn2;s1:x}s1:bn1;}");
  assert.ok(deserialize);
});

test("signatures: RUIN Core's variant, the same each time", () => {
  const seed = createHash("sha256").update("RUIN test").digest();
  const pk = publicKey(seed);
  assert.equal(pk.length, 32);
  // checked against RUIN Core's Crypto.Verify (run_app_data.lua in the suite has the same pair)
  assert.deepEqual([pk.toString("hex"), sign(seed, pk, "RUIN-APP1").toString("hex")], ["645de5c599e23c771d409896d2eb7faf00086220c20737ce86bb2e179f5a2f46", "d276d5e33ba5c4c3dd2234fca82e2ff81881d751932117ea54fd5c47ce12c59f99244253f4ec1cdc1087f6462485e06c29f27400a2b3577b07899261c0d5ac0d"]);
});

test("an event's item: the newest of game and Discord for each sign-up", () => {
  const ev = { id: "e", title: "MC", at: 9, t: 1, signups: { a: { n: "A", role: "T", t: 5 }, b: { n: "B", role: "H", t: 5 }, c: { n: "C", role: "M", t: 5 } } };
  const d = (guid, role, t) => ({ guid, name: guid, role, t });
  const it = eventItem(ev, [d("a", "R", 9), d("b", "X", 9), d("c", "R", 2), d("n", "H", 3), d("z", "X", 3)]);
  assert.deepEqual(Object.entries(it.s).map(([g, s]) => g + s.r + (s.d || "")).sort(), ["aR1", "cM", "nH1"]);
  assert.deepEqual(it.x, { b: 9, z: 3 });
});
