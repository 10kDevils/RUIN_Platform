import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanRoster, sortMembers, rosterMessages } from "../src/rosters.js";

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
  const [msg] = rosterMessages(roster([
    { n: "Bob-Realm", l: 40, c: "ROGUE", on: false, h: 3 },
    { n: "Amy-Realm", l: 30, c: "DEATHKNIGHT", on: true },
  ]));
  const d = msg.embeds[0].description.split("\n");
  assert.equal(d[0], "🟢 **Amy-Realm** · Death Knight · 30 · online");
  const seen = Math.floor((T - 3 * 3600) / 3600) * 3600;
  assert.equal(d[1], `**Bob-Realm** · Rogue · 40 · <t:${seen}:R>`);
  assert.match(msg.embeds[0].footer.text, /^2 members · 1 online/);
  assert.deepEqual(msg.allowed_mentions, { parse: [] });
});

test("a big guild splits into several posts, each within Discord's limits", () => {
  const members = [];
  for (let i = 0; i < 400; i++) members.push({ n: `Member${i}-SomeLongRealmName`, l: 60, c: "WARRIOR", on: false, h: i });
  const msgs = rosterMessages(roster(members));
  assert.ok(msgs.length >= 3, `${msgs.length} posts`);
  for (const m of msgs) {
    assert.ok(m.embeds[0].description.length <= 4096);
    const total = m.embeds[0].title.length + m.embeds[0].description.length + m.embeds[0].footer.text.length;
    assert.ok(total <= 6000);
  }
  assert.match(msgs[0].embeds[0].title, /\(1\/\d\)$/);
  const lines = msgs.flatMap((m) => m.embeds[0].description.split("\n"));
  assert.equal(lines.length, 400);
});

test("names can't break formatting or ping anyone", () => {
  const [msg] = rosterMessages(roster([{ n: "@everyone*_x", l: 1, c: "MAGE", on: true }]));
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
