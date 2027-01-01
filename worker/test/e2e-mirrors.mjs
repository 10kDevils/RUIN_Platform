// End-to-end: event posts copied to other channels, in this server and another
// one, with shared sign-ups. A local Worker + fake Discord. Run: sh test/e2e.sh mirrors
import fs from "node:fs";
import crypto from "node:crypto";
const [worker, fake, keyFile] = process.argv.slice(2);
const key = crypto.createPrivateKey(fs.readFileSync(keyFile));
let pass = 0, fail = 0;
const check = (c, l) => { if (c) { pass++; console.log("  ok   " + l); } else { fail++; console.log("  FAIL " + l); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const nowS = () => Math.floor(Date.now() / 1000);
const sql = async (q, ...args) => (await fetch(worker + "/__sql", { method: "POST", body: JSON.stringify({ sql: q, args }) })).json();
const tick = () => fetch(worker + "/__scheduled");
const health = async () => (await fetch(worker + "/health")).json();
const HOME = "680969721348227075", AWAY = "999", MANAGE = String(1n << 5n), CAN = String((1n << 10n) | (1n << 11n) | (1n << 14n));

const send = async (obj) => {
  const body = JSON.stringify(obj), ts = String(nowS());
  const sig = crypto.sign(null, Buffer.from(ts + body), key).toString("hex");
  return (await fetch(worker + "/interactions", { method: "POST", headers: { "X-Signature-Ed25519": sig, "X-Signature-Timestamp": ts }, body })).json();
};
const event = async (sub, options, { guild = HOME, channel = "333", permissions = MANAGE, roles = [], app = CAN } = {}) => {
  const token = "t" + crypto.randomUUID().replace(/-/g, "");
  const r = await send({ type: 2, token, guild_id: guild, channel_id: channel, channel: { id: channel, type: 0 }, app_permissions: app, member: { user: { id: "50", username: "boss" }, roles, permissions }, data: { name: "event", options: [{ type: 1, name: sub, options: Object.entries(options).map(([name, value]) => ({ name, value })) }] } });
  if (r.type !== 5) return r.data?.content || "";
  for (let k = 0; k < 60; k++) { const c = (await (await fetch(fake + "/_reply/" + token)).json()).content; if (c) return c; await wait(100); }
  return "";
};
const press = async (ev, role, user, roles, guild = HOME) => {
  const r = await send({ type: 3, guild_id: guild, token: "tok" + Math.random().toString(36).slice(2), member: { user: { id: user, username: "u" + user }, roles, permissions: "0" }, data: { custom_id: `su:${ev}:${role}` } });
  await wait(500);
  return r.data?.content || "";
};
const inChannel = async (c) => {
  const all = (await (await fetch(fake + "/_messages")).json()).filter((m) => m.channel === c);
  return { posts: all.filter((m) => m.embeds?.length), lists: all.filter((m) => m.components?.[0]?.type === 17), titles: all.filter((m) => m.embeds?.length).map((m) => m.embeds[0].title), all };
};

const admin = { Authorization: "Bearer adminsecret", "Content-Type": "application/json" };
const sc = await (await fetch(worker + "/admin/scribes", { method: "POST", headers: admin, body: JSON.stringify({ name: "Officer PC" }) })).json();
let snap = nowS() - 2000;
const up = async (...events) => {
  snap += 100;
  const r = await (await fetch(worker + "/ingest", { method: "POST", headers: { Authorization: "Bearer " + sc.token, "Content-Type": "application/json" }, body: JSON.stringify({ events, snap }) })).json();
  if (!r.ok || r.ignored) throw new Error(JSON.stringify(r));
  await wait(600);
};
const t = nowS() - 5000, at = nowS() + 86400;
const mc = { id: "mc", title: "Molten Core", kind: "Raid", at, by: "Alice", gu: "RUINOUS", t, size: 40, signups: {} };
const bwl = { id: "bwl", title: "Blackwing Lair", kind: "Raid", at: at + 3600, by: "Bob", gu: "Briar Fang", t, size: 40, signups: {} };
await up(mc, bwl);
await tick();
await sql("INSERT INTO links (discord_id, name, guid, class, guild, t) VALUES ('900', 'Cora Elm', 'Player-1-00000003', 'PRIEST', 'RUINOUS', 1)");

console.log("Setting it up");
check(/Manage Server/.test(await event("mirror", {}, { permissions: "0" })) && !(await inChannel("333")).all.length, "only for Manage Server");
check(/main events channel/.test(await event("mirror", {}, { channel: "111" })), "not in the main events channel");
check(/needs Send Messages, Embed Links/.test(await event("mirror", {}, { app: String(1n << 10n) })), "it says what the bot is missing in the channel");
check(/No guild called/.test(await event("mirror", { guild: "Nobody" })), "an unknown guild is refused");
check(/Every event is/.test(await event("mirror", {})), "set up in another channel of this server");
let c = await inChannel("333");
check(c.titles.join() === "Molten Core,Blackwing Lair" && c.posts.every((m) => m.components[0].components.length === 5), "it has every event at once, with buttons");
check(c.posts.every((m) => m.components[1]?.components[0].label === "Add a picture"), "and Add a picture, as in the main channel");
check(c.lists.length === 1 && /"op:mc".*"op:bwl"/.test(JSON.stringify(c.lists[0])), "and its own upcoming events, with sign-up buttons");
check(/Briar Fang.*events are/.test(await event("mirror", { guild: "briar fang", role: "r-raider" }, { guild: AWAY, channel: "444" })), "set up in another server, for one guild");
c = await inChannel("444");
check(c.titles.join() === "Blackwing Lair" && !/Molten/.test(JSON.stringify(c.all)) && JSON.stringify(c.lists).includes("op:bwl"), "only that guild's events there");
check(c.posts[0].components.length === 1, "without Add a picture, which is for the main server");
check((await health()).mirrors === 2, "/health counts them");
const ids = (await inChannel("333")).all.map((m) => m.id).join();
await tick();
check((await inChannel("333")).all.map((m) => m.id).join() === ids, "the timer posts nothing twice");

console.log("Sign-ups");
const everywhere = async (title, re) => { for (const ch of ["111", "333", "444"]) { const p = (await inChannel(ch)).posts.find((m) => m.embeds[0].title === title); if (!p || !re.test(JSON.stringify(p.embeds))) return false; } return true; };
check(/role/.test(await press("bwl", "H", "900", ["r-nobody"], AWAY)), "not without a role that may");
check(/Signed up/.test(await press("bwl", "H", "900", ["r-raider"], AWAY)) && await everywhere("Blackwing Lair", /Cora Elm/), "a press in the other server shows on every copy");
const em = await (await fetch(fake + "/_emojis")).json();
check(em.length === 14 && !em.some((e) => ["tank", "warrior"].includes(e.name)) && em.filter((e) => e.name === "class_warrior").length === 1, "the icons are uploaded once, keeping what was there, and a replaced one is deleted");
check(await everywhere("Blackwing Lair", new RegExp(`<:class_priest:${em.find((e) => e.name === "class_priest").id}> Cora Elm`)), "the class shows as its icon on every copy");
{
  const id = (n) => em.find((e) => e.name === n).id, x = await inChannel("444"), p = x.posts[0];
  check(p.components[0].components.slice(0, 4).map((b) => b.emoji.id).join() === ["role_tank", "role_healer", "role_melee", "ranged"].map(id).join(), "the buttons have Muster's role icons");
  check(["role_tank", "role_healer", "role_melee", "ranged"].every((n) => p.embeds[0].fields.some((f) => f.name.startsWith(`<:${n}:${id(n)}> `))), "and so do the lists");
}
check(/<@&r-raider>/.test(await press("bwl", "H", "900", ["r-nobody"], AWAY)), "the refusal names the role picked there");
check(/Withdrew/.test(await press("bwl", "X", "900", ["r-test"])) && !(await everywhere("Blackwing Lair", /Cora Elm/)), "and withdrawing here takes it off");
check(/\*\*0\/40\*\*/.test(JSON.stringify((await inChannel("444")).lists)), "the upcoming events follow");

console.log("What another server can't do");
for (const cmd of ["create", "image", "delete", "sync"]) check(/main RUIN server/.test(await event(cmd, { title: "X", event: "mc" }, { guild: AWAY, channel: "444", permissions: "8", roles: ["r-vip"] })), `/event ${cmd}`);

console.log("Changes");
await up({ ...mc, title: "Molten Core (alts)", t: t + 50 }, bwl);
check((await inChannel("333")).titles.join() === "Molten Core (alts),Blackwing Lair", "an edit reaches the copies in place");
const gone = (await inChannel("333")).posts[0].id;
await fetch(fake + "/_delete_message/" + gone);
await up({ ...mc, title: "Molten Core", t: t + 60 }, bwl);
c = await inChannel("333");
check(c.titles.filter((x) => x === "Molten Core").length === 1, "a copy deleted by hand comes back, once");
await tick();
c = await inChannel("333");
check(c.lists.length === 1 && c.posts.every((m) => Number(m.id) < Number(c.lists[0].id)), "the upcoming events move below it");
await Promise.all([up({ ...mc, t: t + 70 }, bwl, { ...bwl, id: "zg", title: "Zul'Gurub", at: at + 7200 }), tick()]);
await tick();
check((await inChannel("333")).titles.filter((x) => x === "Zul'Gurub").length === 1, "an upload and the timer at once don't post twice");

console.log("A channel that stops working");
await fetch(fake + "/_shut/444");
await up({ ...mc, desc: "x", t: t + 80 }, { ...bwl, desc: "Bring cloaks", t: t + 80 }, { ...bwl, id: "zg", title: "Zul'Gurub", at: at + 7200 });
check(/needs View Channel/.test((await health()).mirrors) && /Bring cloaks/.test(JSON.stringify((await inChannel("333")).posts)) && /Bring cloaks/.test(JSON.stringify((await inChannel("111")).posts)), "/health says so, and the other channels carry on");
await fetch(fake + "/_shut/444");
await sql("UPDATE mirrors SET error_t = 0");
await tick();
check((await health()).mirrors === 2 && /Bring cloaks/.test(JSON.stringify((await inChannel("444")).posts)), "it catches up when it works again");

console.log("Just the upcoming events, every few hours");
{
  const up2 = (o, w) => event("upcoming", o, { channel: "600", ...w });
  check(/Manage Server/.test(await up2({}, { permissions: "0" })) && /already keeps/.test(await up2({}, { channel: "111" })) && /already keeps/.test(await up2({}, { channel: "333" })), "not without Manage Server, nor where the event posts already are");
  check(/every 6 hours/.test(await up2({})), "every 6 hours unless told otherwise");
  let x = await inChannel("600");
  const first = x.lists[0]?.id;
  check(x.all.length === 1 && /"op:mc".*"op:bwl"/.test(JSON.stringify(x.lists[0])), "posted at once, alone, with sign-up buttons");
  await tick(); await tick();
  check((await inChannel("600")).all.map((m) => m.id).join() === first, "not again before its time");
  await press("bwl", "H", "900", ["r-test"]);
  x = await inChannel("600");
  check(x.lists[0].id === first && /\*\*1\/40\*\*/.test(JSON.stringify(x.lists)), "but kept up to date, right after a sign-up");
  await press("bwl", "X", "900", ["r-test"]);
  await sql("UPDATE feeds SET next_t = ? WHERE channel_id = '600'", nowS() - 7 * 3600);
  await tick();
  x = await inChannel("600");
  check(x.all.length === 1 && x.all[0].id !== first, "when it's time, a new one replaces it");
  await tick();
  check((await inChannel("600")).all[0].id === x.all[0].id, "once, even if the timer missed a turn");
  await fetch(fake + "/_delete_message/" + x.all[0].id);
  await up({ ...mc, desc: "y", t: t + 85 }, { ...bwl, title: "BWL", desc: "Bring cloaks", t: t + 85 }, { ...bwl, id: "zg", title: "Zul'Gurub", at: at + 7200 });
  await tick(); await tick();
  check((await inChannel("600")).all.length === 0, "deleted by hand, it stays away until its next time");
  check(/Briar Fang.*every 2 hours/.test(await up2({ hours: 2, guild: "Briar Fang" })) && !/Molten/.test(JSON.stringify((await inChannel("600")).lists)), "run again: other hours, one guild");
  check(/every hour/.test(await up2({ hours: 1 }, { guild: AWAY, channel: "601" })) && JSON.stringify((await inChannel("601")).lists).includes("op:mc"), "in another server too");
  check((await health()).upcoming === 2, "/health counts them");
  check(/Stopped/.test(await up2({ stop: true }, { guild: AWAY, channel: "601" })) && !(await inChannel("601")).all.length, "stop removes it");
  await event("mirror", {}, { channel: "600" });
  x = await inChannel("600");
  check(x.lists.length === 1 && x.posts.length === 3 && (await health()).upcoming === 0, "mirroring to the channel takes over, with one list");
  await event("mirror", { stop: true }, { channel: "600" });
  await sql("UPDATE events SET alive = 0 WHERE 1"); await up2({ hours: 3 }, { channel: "602" });
  const quiet = (await inChannel("602")).all[0];
  await sql("UPDATE feeds SET next_t = 1"); await tick();
  check(/Nothing planned/.test(JSON.stringify(quiet)) && (await inChannel("602")).all.map((m) => m.id).join() === quiet.id, "with nothing planned, no new one is posted");
  await up2({ stop: true }, { channel: "602" });
  await sql("UPDATE events SET alive = 1 WHERE 1"); await tick();
}

console.log("Ending");
await up({ ...mc, desc: "x", t: t + 80 }, { ...bwl, desc: "Bring cloaks", t: t + 80 });
check(!(await inChannel("333")).titles.includes("Zul'Gurub") && !(await inChannel("444")).titles.includes("Zul'Gurub"), "deleting an event in game removes its copies");
await sql("UPDATE events SET at = ? WHERE id = 'mc'", nowS() - 2 * 3600 - 5);
await tick();
check(!(await inChannel("333")).titles.includes("Molten Core"), "2 hours after the start the copy goes with the post");
check(/Every event is/.test(await event("mirror", {}, { guild: AWAY, channel: "444" })), "running it again changes it");
check(/Stopped/.test(await event("mirror", { stop: true })) && !(await inChannel("333")).all.length && (await inChannel("111")).posts.length > 0 && (await inChannel("444")).posts.length > 0, "stop empties that channel and leaves the others");
check((await health()).mirrors === 1, "and it's off the list");

console.log("Many events and channels");
const many = Array.from({ length: 12 }, (_, i) => ({ ...bwl, id: "m" + i, title: "Event " + i, t }));
await up(bwl, ...many);
for (const ch of ["501", "502", "503", "504"]) await event("mirror", {}, { channel: ch });
for (let i = 0; i < 5; i++) await tick();
const counts = await Promise.all(["444", "501", "502", "503", "504"].map(async (ch) => { const x = await inChannel(ch); return `${new Set(x.titles).size}/${x.titles.length}/${x.lists.length}`; }));
check(counts.every((x) => x === "13/13/1"), `every channel has each event once (${counts.join(" ")})`);

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
