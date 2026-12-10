import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeEvent, cleanEvent } from "../src/merge.js";
import { eventMessage, plain } from "../src/discord.js";

const ev = (over = {}) => ({ id: "e1", title: "MC", kind: "Raid", at: 2000, t: 100, by: "Tyler-Realm", signups: {}, ...over });
const s = (n, role, t) => ({ n, role, t, c: "MAGE" });

test("newest edit wins for fields", () => {
  const m = mergeEvent([{ snap: 500, ev: ev({ title: "Old", t: 100 }) }, { snap: 400, ev: ev({ title: "New", t: 200 }) }]);
  assert.equal(m.title, "New");
});

test("sign-ups come from the freshest snapshot, plus newer ones elsewhere", () => {
  const a = { snap: 500, ev: ev({ signups: { g1: s("A", "T", 300) } }) };              // g2 withdrew before 500
  const b = { snap: 400, ev: ev({ signups: { g1: s("A", "T", 300), g2: s("B", "H", 350), g3: s("C", "D", 450) } }) };
  const c = { snap: 600, ev: ev({ signups: {} }) };
  // c is freshest and empty, so only sign-ups made after 600 survive from others
  assert.deepEqual(Object.keys(mergeEvent([a, b, c]).signups), []);
  // without c: a is freshest; g3 (450) is older than a's snap, g2 too -> only g1
  assert.deepEqual(Object.keys(mergeEvent([a, b]).signups), ["g1"]);
  const d = { snap: 400, ev: ev({ signups: { g4: s("D", "D", 550) } }) };   // signed after a saved
  assert.deepEqual(Object.keys(mergeEvent([a, d]).signups).sort(), ["g1", "g4"]);
});

test("a list without the event, newer than every copy, deletes it", () => {
  assert.equal(mergeEvent([{ snap: 500, ev: ev() }], [600]), null);
  assert.ok(mergeEvent([{ snap: 700, ev: ev() }], [600]));
});

test("a list saved right after an event was made doesn't delete it (that source may not have heard of it yet)", () => {
  assert.ok(mergeEvent([{ snap: 500, ev: ev({ t: 480 }) }], [550]));       // 70s after the last edit
  assert.equal(mergeEvent([{ snap: 500, ev: ev({ t: 480 }) }], [700]), null);
});

test("roster follows rosterT", () => {
  const m = mergeEvent([
    { snap: 500, ev: ev({ roster: { g1: 1 }, rosterT: 10 }) },
    { snap: 400, ev: ev({ roster: { g1: 2 }, rosterT: 20 }) },
  ]);
  assert.deepEqual(m.roster, { g1: 2 });
});

test("cleanEvent drops practice events and junk sign-ups", () => {
  assert.equal(cleanEvent(ev({ practice: true })), null);
  assert.equal(cleanEvent({ id: 1 }), null);
  const c = cleanEvent(ev({ signups: { g1: s("A", "T", 1), g2: { n: "x" }, g3: "bad" } }));
  assert.deepEqual(Object.keys(c.signups), ["g1"]);
});

test("Discord text strips WoW escapes and can't ping", () => {
  assert.equal(plain("|cffa335ee|Hitem:19019::::|h[Thunderfury]|h|r"), "Thunderfury");
  assert.equal(plain("@everyone"), "@​everyone");
  const msg = eventMessage(ev({ need: [1, 1, 3], signups: { g1: s("Tyler-Realm", "T", 1) }, desc: "Bring pots" }));
  assert.match(msg.embeds[0].fields[0].name, /Tank 1\/1/);
  assert.match(msg.embeds[0].fields[0].value, /Tyler \*Mage\*/);
  assert.deepEqual(msg.allowed_mentions, { parse: [] });
});
