import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanRoster, sortMembers, rosterHead, rosterMessage } from "../src/rosters.js";

const T = 1797000000;
const roster = (members) => cleanRoster({ guild: "Ashen Order", t: T, members });

test("most recently online first: online, then by last seen, unknown last", () => {
  const r = roster([
    { n: "Zed-Realm", l: 60, c: "MAGE", on: false, h: 200 },
    { n: "Amy-Realm", l: 30, c: "PRIEST", on: true },
    { n: "Bob-Realm", l: 40, c: "ROGUE", on: false, h: 2 },
    { n: "Cat-Realm", l: 10, c: "DRUID", on: false },
    { n: "Ann-Realm", l: 55, c: "WARRIOR", on: true },
  ]);
  assert.deepEqual(sortMembers(r).map((m) => m.n), ["Amy-Realm", "Ann-Realm", "Bob-Realm", "Zed-Realm", "Cat-Realm"]);
});

test("each line has full name, class, level and last online as a Discord time", () => {
  const { msg } = rosterMessage(roster([
    { n: "Bob-Realm", l: 40, c: "ROGUE", on: false, h: 3 },
    { n: "Amy-Realm", l: 30, c: "DEATHKNIGHT", on: true },
  ]));
  const d = msg.embeds[0].description.split("\n");
  assert.equal(d[0], "🟢 **Amy-Realm** · Death Knight · 30 · online");
  const seen = Math.floor((T - 3 * 3600) / 3600) * 3600;
  assert.equal(d[1], `**Bob-Realm** · Rogue · 40 · <t:${seen}:R>`);
  assert.equal(rosterHead(roster([{ n: "Amy", on: true }, { n: "Bob" }])).content, `**Ashen Order** · 2 members · 1 online · updated <t:${T}:R>`);
  assert.deepEqual(msg.allowed_mentions, { parse: [] });
});

test("a big guild is one message: who's online by class, everyone in the file", () => {
  const members = [];
  for (let i = 0; i < 1000; i++) members.push({ n: `Member${i} Lastname-SomeRealm`, l: i % 60 + 1, c: i % 2 ? "WARRIOR" : "DRUID", on: i < 160, h: i < 160 ? undefined : i });
  const { msg, file } = rosterMessage(roster(members));
  const d = msg.embeds[0].description;
  assert.ok(d.length <= 4096);
  assert.match(d, /^\*\*Druid \(80\)\*\* Member0 Lastname 1, /);
  assert.equal(d.match(/Lastname/g).length, 160);
  assert.equal(file.name, "Ashen-Order-roster.txt");
  const rows = file.text.trim().split("\n");
  assert.equal(rows.length, 1001);
  assert.match(rows[1], /^Member0 Lastname +Druid +1 +online$/);
  assert.match(rows[1000], /^Member999 Lastname +Warrior +40 +\d{4}-\d\d-\d\d$/);
});

test("too many online for one message: the lowest levels are left to the file", () => {
  const members = [];
  for (let i = 0; i < 600; i++) members.push({ n: `Member${i} Lastname`, l: i < 100 ? 60 : 20, c: "MAGE", on: true });
  const { msg, file } = rosterMessage(roster(members));
  const d = msg.embeds[0].description;
  assert.ok(d.length <= 4096);
  assert.equal(d.match(/Lastname 60/g).length, 100);
  assert.match(d, /\*\*Mage \(600\)\*\*.*, \+\d+ more$/);
  assert.equal(file.text.trim().split("\n").length, 601);
});

test("names can't break formatting or ping anyone", () => {
  const { msg } = rosterMessage(roster([{ n: "@everyone*_x", l: 1, c: "MAGE", on: true }]));
  assert.ok(!msg.embeds[0].description.includes("@everyone"));
  assert.ok(msg.embeds[0].description.includes("\\*\\_x"));
});

test("junk is dropped", () => {
  assert.equal(cleanRoster({ guild: "", t: T, members: [] }), null);
  assert.equal(cleanRoster({ guild: "G", members: [] }), null);
  const r = cleanRoster({ guild: "G", t: T, members: [{ n: "" }, { n: "Ok", l: 999, c: "lower" }, null] });
  assert.equal(r.members.length, 1);
  assert.equal(r.members[0].l, 0);
  assert.equal(r.members[0].c, "");
});

import { fullNames } from "../src/rosters.js";
import { eventMessage } from "../src/discord.js";

function fakeDB(rosters) {
  const rows = rosters.map((r) => ({ guild: r.guild, data: JSON.stringify(r) }));
  return { prepare: () => ({ all: async () => ({ results: rows }), bind: () => ({ all: async () => ({ results: rows }) }) }) };
}

test("whole names by character ID, in any guild of the org; first names only for rosters without IDs", async () => {
  const env = { DB: fakeDB([
    { guild: "RUINOUS", t: T, members: [{ n: "Asterion Sumarr", g: "Player-6926-000512FC" }, { n: "Abbey Normal", g: "Player-6926-0000AB01" }, { n: "Abbey Road", g: "Player-6926-0000AB02" }] },
    { guild: "Briar Fang", t: T, members: [{ n: "Sovereign Lightbrínger-Realm", g: "Player-6926-0000CAFE" }] },
    { guild: "Old Guild", t: T, members: [{ n: "Hoodlum Live" }, { n: "Jack Anarch" }, { n: "Jack Sparrow" }] },
  ]) };
  const ev = { id: "e", title: "Test", kind: "Raid", at: T + 9000, by: "Asterion", bg: "Player-6926-000512FC", gu: "RUINOUS", signups: {
    "Player-6926-0000AB02": { n: "Abbey", gu: "RUINOUS", c: "PRIEST", role: "D", t: 2 },
    "Player-6926-0000CAFE": { n: "Sovereign", gu: "SOMEWHERE ELSE", c: "PALADIN", role: "T", t: 4 },
    "Player-6926-00000001": { n: "Hoodlum", gu: "Old Guild", c: "ROGUE", role: "D", t: 3 },
    "Player-6926-00000002": { n: "Jack", gu: "Old Guild", c: "ROGUE", role: "D", t: 5 },
    "Player-6926-00000003": { n: "Nobody", gu: "Nowhere", c: "MAGE", role: "D", t: 6 },
  } };
  const out = await fullNames(env, ev);
  assert.equal(out.signups["Player-6926-0000AB02"].fn, "Abbey Road", "two Abbeys: the ID says which");
  assert.equal(out.signups["Player-6926-0000CAFE"].fn, "Sovereign Lightbrínger", "found by ID in another guild's roster, realm left off");
  assert.equal(out.signups["Player-6926-00000001"].fn, "Hoodlum Live", "older roster without IDs: by first name");
  assert.equal(out.signups["Player-6926-00000002"].fn, undefined, "two Jacks and no IDs: left as it is");
  assert.equal(out.signups["Player-6926-00000003"].fn, undefined);
  assert.equal(out.byFull, "Asterion Sumarr", "the poster by their ID");
  const msg = eventMessage(out);
  assert.match(msg.embeds[0].fields.find((f) => /DPS/.test(f.name)).value, /Abbey Road \*Priest\*/);
  assert.match(msg.embeds[0].footer.text, /^Posted by Asterion Sumarr <RUINOUS>/);
});
