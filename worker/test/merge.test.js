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

const fieldNamed = (msg, re) => msg.embeds[0].fields.find((f) => re.test(f.name));

test("Melee and Ranged: buttons, columns and what each event asks for", () => {
  const msg = eventMessage(ev({ need: [2, 3, 5], needDps: [2, 3], signups: {
    a: s("Tyler", "T", 1), b: s("Hana", "H", 2), c: s("Mel", "M", 3), d: s("Ray", "R", 4), e: s("Rob", "R", 5),
  } }));
  const buttons = msg.components[0].components;
  assert.deepEqual(buttons.map((b) => b.label), ["Tank", "Healer", "Melee", "Ranged", "Withdraw"]);
  assert.deepEqual(buttons.map((b) => b.emoji?.name), ["🛡️", "❤️‍🩹", "⚔️", "🏹", undefined]);
  assert.deepEqual(buttons.slice(0, 4).map((b) => b.custom_id.slice(-1)), ["T", "H", "M", "R"]);
  assert.match(fieldNamed(msg, /Healer/).name, /^❤️‍🩹 Healer 1\/3$/);
  assert.match(fieldNamed(msg, /Melee/).name, /^⚔️ Melee 1\/2$/);
  assert.match(fieldNamed(msg, /Ranged/).name, /^🏹 Ranged 2\/3$/);
  assert.match(fieldNamed(msg, /Ranged/).value, /Ray[\s\S]*Rob/);
  assert.equal(fieldNamed(msg, /DPS/), undefined, "no DPS column without old-style sign-ups");
  // two rows of two: Tank, Healer / Melee, Ranged
  assert.deepEqual(msg.embeds[0].fields.map((f) => f.name.replace(/ .*/, "")), ["🛡️", "❤️‍🩹", "\u200b", "⚔️", "🏹", "\u200b"]);
});

test("events posted before the split: damage as one column, naming who's melee or ranged", () => {
  const msg = eventMessage(ev({ need: [1, 1, 3], signups: { c: s("Mel", "M", 3), d: s("Ray", "R", 4), e: s("Old", "D", 5) } }));
  const dps = fieldNamed(msg, /DPS/);
  assert.match(dps.name, /DPS 3\/3$/);
  assert.match(dps.value, /Mel \*Mage\* \(melee\)/);
  assert.match(dps.value, /Ray \*Mage\* \(ranged\)/);
  assert.match(dps.value, /Old \*Mage\*$/m);
  assert.equal(fieldNamed(msg, /Melee/), undefined);
});

test("DPS sign-ups from older versions get their own column", () => {
  const msg = eventMessage(ev({ signups: { c: s("Mel", "M", 3), e: s("Old", "D", 5) } }));
  assert.match(fieldNamed(msg, /Melee/).name, /Melee 1$/);
  assert.match(fieldNamed(msg, /DPS/).value, /Old/);
});

test("cleanEvent keeps Melee and Ranged sign-ups and the split", () => {
  const c = cleanEvent(ev({ need: [1, 1, 3], needDps: [1, 2, 9], signups: { a: s("A", "M", 1), b: s("B", "R", 2), c: s("C", "Z", 3) } }));
  assert.deepEqual(Object.keys(c.signups).sort(), ["a", "b"]);
  assert.deepEqual(c.needDps, [1, 2]);
});

test("sign-ups show their class's icon, or its name while there isn't one", () => {
  const e = ev({ signups: { a: s("Mel", "M", 3) } });
  e.signups.a.c = "ROGUE";
  assert.equal(fieldNamed(eventMessage(e), /Melee/).value, "Mel *Rogue*");
  assert.equal(fieldNamed(eventMessage({ ...e, icons: { ROGUE: "<:rogue:1>" } }), /Melee/).value, "<:rogue:1> Mel");
});

test("the timeline's role counts use the bot's icons", () => {
  const e = { id: "a", title: "MC", kind: "Raid", size: 40, need: [5, 10, 25], at: 1797000000, signups: {} };
  assert.match(JSON.stringify(timelineMessage([e], "1", "2", { T: "<:tank:1>", M: "<:melee:3>" })), /<:tank:1> 0\/5 {2}❤️‍🩹 0\/10 {2}<:melee:3> 0\/25/u);
});

test("a full role stays within Discord's 1024 characters", () => {
  const signups = Object.fromEntries(Array.from({ length: 40 }, (_, i) => ["g" + i, { ...s("Somebody Withalongname" + i, "M", i), c: "WARLOCK" }]));
  const v = fieldNamed(eventMessage(ev({ signups, icons: { WARLOCK: "<:warlock:1588636222660542516>" } })), /Melee/).value;
  assert.ok(v.length <= 1024);
  assert.match(v, /…and (\d+) more$/);
  assert.equal(v.split("\n").length - 1 + Number(v.match(/and (\d+) more/)[1]), 40);
});

import { timelineMessage } from "../src/timeline.js";
const all = (c) => [c, ...(c.components || []).flatMap(all), ...(c.accessory ? [c.accessory] : [])];
test("the timeline stays within Discord's limits and counts what's left out", () => {
  const events = Array.from({ length: 60 }, (_, i) => ({ id: "e" + i, title: "A Fairly Long Event Name For Testing " + i, kind: "Dungeon", size: 5, gu: "RUINOUS", weekly: true, need: [1, 1, 3], needDps: [1, 2], at: 1797000000 + i, signups: {}, message_id: "1588636222660542516" }));
  for (const count of [0, 1, 7, 8, 9, 20, 60]) {
    const parts = timelineMessage(events.slice(0, count), "680969721348227075", "1579895325185937409").components.flatMap(all);
    const words = parts.filter((p) => p.type === 10).map((p) => p.content).join("");
    assert.ok(parts.length <= 40 && words.length <= 4000, `${count} events: ${parts.length} parts, ${words.length} characters`);
    const shown = (words.match(/For Testing \d+/g) || []).length, more = Number((words.match(/and (\d+) more/) || [0, 0])[1]);
    assert.equal(shown + more, count);
  }
});

test("a timeline card: time, how full it is, what each role needs, and a button to the post", () => {
  const sign = Object.fromEntries(Array.from({ length: 12 }, (_, i) => ["g" + i, { n: "P" + i, role: i < 2 ? "T" : "M" }]));
  const [card] = timelineMessage([{ id: "a", title: "Molten Core", kind: "Raid", size: 40, need: [5, 10, 25], needDps: [12, 13], at: 1797000000, signups: sign, message_id: "77" }], "1", "2").components.flatMap(all).filter((p) => p.type === 9);
  assert.match(card.components[0].content, /^### 🐉 Molten Core\n<t:1797000000:F> · \*\*<t:1797000000:R>\*\*\n▰▰▰▱▱▱▱▱▱▱ \*\*12\/40\*\* signed up\n🛡️ 2\/5 {2}❤️‍🩹 0\/10 {2}⚔️ 10\/12 {2}🏹 0\/13\n-# Raid$/u);
  assert.equal(card.accessory.url, "https://discord.com/channels/1/2/77");
});
