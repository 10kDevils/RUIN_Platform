// End-to-end: events made in Discord, matching Discord events, and pictures.
// A local Worker (wrangler dev --test-scheduled) + test/fake-discord.mjs.
// Run: node test/e2e-events.mjs <worker url> <fake discord url> <private key file>
import fs from "node:fs";
import crypto from "node:crypto";
import { parseWhen } from "../src/when.js";

const [worker, fake, keyFile] = process.argv.slice(2);
const priv = crypto.createPrivateKey(fs.readFileSync(keyFile, "utf8"));
let pass = 0, fail = 0;
const check = (c, l) => { if (c) { pass++; console.log("  ok   " + l); } else { fail++; console.log("  FAIL " + l); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const G = "680969721348227075";
const nowS = () => Math.floor(Date.now() / 1000);
const MANAGE_EVENTS = String(1n << 33n);

async function send(obj) {
  const body = JSON.stringify(obj);
  const ts = String(nowS());
  const sig = crypto.sign(null, Buffer.from(ts + body), priv).toString("hex");
  const res = await fetch(worker + "/interactions", { method: "POST", body, headers: { "Content-Type": "application/json", "X-Signature-Timestamp": ts, "X-Signature-Ed25519": sig } });
  return res.json();
}
const member = (id, roles, permissions = "0") => ({ user: { id, username: "user" + id, global_name: "Member " + id }, roles, permissions });
const tok = () => "t" + crypto.randomUUID().replace(/-/g, "");
async function replyOf(token) {
  for (let k = 0; k < 40; k++) {
    const r = await (await fetch(fake + "/_reply/" + token)).json();
    if (r.content) return r.content;
    await wait(150);
  }
  return "";
}
// /event <sub> as `m`; returns the deferred reply's final text
async function event(sub, options, m, resolved) {
  const token = tok();
  const first = await send({ type: 2, token, guild_id: G, member: m, data: { name: "event", options: [{ type: 1, name: sub, options }], resolved } });
  if (first.type !== 5) return "(not deferred: " + JSON.stringify(first) + ")";
  return replyOf(token);
}
const o = (name, value) => ({ name, value });
const messages = async () => (await (await fetch(fake + "/_messages")).json());
const scheduled = async () => (await (await fetch(fake + "/_sched")).json());
const postOf = (msgs, title) => msgs.find((m) => m.embeds && m.embeds[0].title === title);

const admin = { Authorization: "Bearer adminsecret", "Content-Type": "application/json" };
const sc = await (await fetch(worker + "/admin/scribes", { method: "POST", headers: admin, body: JSON.stringify({ name: "Officer PC" }) })).json();
let lastSnap = nowS() - 100;
const up = (body) => { lastSnap = Math.max(lastSnap + 1, body.snap || nowS()); return fetch(worker + "/ingest", { method: "POST", headers: { Authorization: "Bearer " + sc.token, "Content-Type": "application/json" }, body: JSON.stringify({ events: [], ...body, snap: lastSnap }) }).then((r) => r.json()); };
const inbox = async () => (await fetch(worker + "/discord-signups", { headers: { Authorization: "Bearer " + sc.token } })).json();

const kaelen = member("77", ["r-vip"]);
const other = member("88", ["r-vip"]);
const mod = member("99", ["r-vip"], MANAGE_EVENTS);
const stranger = member("55", []);

console.log("Who may create");
let r = await event("create", [o("title", "Molten Core"), o("date", "tomorrow"), o("time", "8pm")], stranger);
check(/Only members with the .*VIP.* role can create events/.test(r), "without an event role: refused");
r = await event("create", [o("title", "Molten Core"), o("date", "tomorrow"), o("time", "8pm")], kaelen);
const code = (r.match(/\/event link ([A-Z0-9]{6})/) || [])[1];
check(code && /posted in RUIN Muster by your character/.test(r), "not linked: told to link first, with a code");
await up({ links: [{ c: code, n: "Kaelen Dawnstrider", g: "Player-9-0000BBBB", cl: "MAGE", gu: "RUINOUS", t: nowS() }] });

console.log("Making an event");
r = await event("create", [o("title", "Molten Core"), o("date", "today"), o("time", "12am"), o("timezone", "America/New_York")], kaelen);
check(/has already passed/.test(r), "a time that has passed is refused");
const want = parseWhen("tomorrow", "8pm", "America/New_York").at;
const img = { att1: { id: "att1", filename: "mc.png", url: fake + "/_img/cover.png", content_type: "image/png", size: 70 } };
r = await event("create", [o("title", "Molten Core"), o("date", "tomorrow"), o("time", "8pm"), o("timezone", "America/New_York"), o("type", "Raid"), o("size", "40"), o("description", "Bring fire resist"), o("image", "att1")], kaelen, { attachments: img });
check(r.includes(`✅ Made **Molten Core**: <t:${want}:F>`) && /US Eastern/.test(r), "made, at 8pm US Eastern tomorrow");
check(/Posted by \*\*Kaelen Dawnstrider\*\*/.test(r), "posted in Muster by the member's linked character");
check(/Picture added/.test(r), "with its picture");
await wait(800);
let msgs = await messages();
let post = postOf(msgs, "Molten Core");
const d = post?.embeds[0].description || "";
check(post && /Made in Discord by <@77>/.test(d) && /Picture by <@77>/.test(d), "the post says who made it and who added the picture");
check(/Joins RUIN Muster in game/.test(d), "and that the game doesn't have it yet");
check(/^https:\/\/cdn\.discordapp\.com\/guild-events\/s\d+\/h[0-9a-f]+\.png/.test(post?.embeds[0].image?.url || ""), "the picture shows on the post");
check(post?.components?.[0]?.components?.length === 5, "with sign-up buttons");
let se = (await scheduled()).find((x) => x.name === "Molten Core");
check(se && se.scheduled_start_time === new Date(want * 1000).toISOString() && se.scheduled_end_time === new Date((want + 3 * 3600) * 1000).toISOString(), "a matching Discord event, 3 hours for a raid");
check(se && se.image && se.entity_type === 3 && /Bring fire resist/.test(se.description) && se.description.includes(`https://discord.com/channels/${G}/111/${post?.id}`), "with the picture, the note and a link to the post");
r = await event("create", [o("title", "Onyxia"), o("date", "tomorrow"), o("time", "9pm")], kaelen);
check(/US Eastern/.test(r), "the time zone is remembered");

console.log("Into the game");
let box = await inbox();
const made = box.ev?.find((e) => e.title === "Molten Core");
check(made && made.by === "Kaelen Dawnstrider" && made.bg === "Player-9-0000BBBB" && made.at === want && made.size === 40 && /^D[0-9a-f]{15}$/.test(made.id), "the Scribe gets it for RUIN Muster");
const id = made?.id;
await up({ snap: nowS() + 200, events: [] });
await wait(800);
check(postOf(await messages(), "Molten Core"), "a Scribe list without it doesn't delete it while the game doesn't have it yet");
const ony = box.ev?.find((e) => e.title === "Onyxia");
await up({ snap: nowS() + 210, events: [{ ...ony, signups: {} }] });
box = await inbox();
check(!box.ev?.some((e) => e.title === "Onyxia") && box.ev?.some((e) => e.title === "Molten Core"), "once a list from the game holds it, the Scribe stops getting it");
await wait(800);
check(!/Joins RUIN Muster/.test(postOf(await messages(), "Onyxia")?.embeds[0].description || "x Joins RUIN Muster"), "and the post drops the not-yet note");

console.log("Pictures: only the creator (or an event manager)");
r = await event("image", [o("event", id), o("image", "att1")], other, { attachments: img });
check(/Only whoever made \*\*Molten Core\*\* can change its picture/.test(r), "another member can't change it");
const ac = async (m, typed) => (await send({ type: 4, token: tok(), guild_id: G, member: m, data: { name: "event", options: [{ type: 1, name: "image", options: [{ name: "event", value: typed, focused: true }] }] } })).data?.choices || [];
check((await ac(kaelen, "molt")).some((c) => c.value === id), "the creator sees it while typing");
check(!(await ac(other, "")).some((c) => c.value === id), "others don't");
r = await event("image", [o("event", id), o("remove", true)], mod);
check(/Picture removed/.test(r), "an event manager can take a picture down");
await wait(800);
post = postOf(await messages(), "Molten Core");
se = (await scheduled()).find((x) => x.name === "Molten Core");
check(post && !post.embeds[0].image && !/Picture by/.test(post.embeds[0].description) && se && se.image === null, "gone from the post and the Discord event");
r = await event("image", [o("event", id), o("image", "att1")], kaelen, { attachments: { att1: { ...img.att1, content_type: "application/pdf" } } });
check(/must be a PNG, JPEG, GIF or WebP/.test(r), "only pictures");

console.log("Events made in game");
const at2 = nowS() + 2 * 86400;
const bwl = { id: "game1", title: "Blackwing Lair", kind: "Raid", at: at2, t: nowS() - 30, by: "Kaelen", bg: "Player-9-0000BBBB", gu: "RUINOUS", signups: {} };
const zg = { id: "game2", title: "Zul'Gurub", kind: "Raid", at: at2 + 3600, t: nowS() - 30, by: "Someone", bg: "Player-9-0000CCCC", gu: "RUINOUS", signups: {} };
await up({ snap: nowS() + 220, events: [{ ...ony, signups: {} }, bwl, zg] });
await wait(1500);
se = await scheduled();
check(se.some((x) => x.name === "Blackwing Lair") && se.some((x) => x.name === "Zul'Gurub"), "get matching Discord events too");
r = await event("image", [o("event", "game1"), o("image", "att1")], kaelen, { attachments: img });
check(/Picture added/.test(r), "whoever is linked to the posting character can add a picture");
r = await event("image", [o("event", "game2"), o("image", "att1")], kaelen, { attachments: img });
check(/Only whoever made/.test(r), "but not to someone else's");

console.log("Pop-ups");
{
  const ask = (type, m, data, token = tok()) => send({ type, token, guild_id: G, member: m, data });
  const upload = (eventId, file = img.att1) => ({ custom_id: `img:${eventId}`, components: [{ type: 18, component: { type: 19, custom_id: "picture", values: ["att1"] } }], resolved: { attachments: { att1: file } } });
  const image = (m, options) => ask(2, m, { name: "event", options: [{ type: 1, name: "image", options }] });
  let p = await image(kaelen, [o("event", "game1")]);
  check(p.type === 9 && p.data.custom_id === "img:game1" && p.data.title === "Blackwing Lair" && p.data.components[0].component.type === 19, "/event image with just the event opens an upload window");
  check(/Only whoever made/.test((await image(other, [o("event", "game1")])).data.content), "not for someone else's event");
  await event("image", [o("event", "game1"), o("remove", true)], kaelen);
  let token = tok();
  check((await ask(5, kaelen, upload("game1"), token)).type === 5 && /Picture added/.test(await replyOf(token)), "what's uploaded there becomes the picture");
  check(postOf(await messages(), "Blackwing Lair").embeds[0].image, "and shows on the post");
  const second = async (title) => postOf(await messages(), title).components[1]?.components[0];
  check(!(await second("Blackwing Lair")) && (await second("Zul'Gurub")).custom_id === "ip:game2", "posts without one have Add a picture, and only those");
  check(/Only whoever made/.test((await ask(3, kaelen, { custom_id: "ip:game2" })).data.content) && (await ask(3, mod, { custom_id: "ip:game2" })).type === 9, "it opens the window for the creator or an event manager only");
  check(/See the picture\]\(https:\/\/cdn/.test((await ask(3, member("77", ["r-test"]), { custom_id: "op:game1" })).data.components[0].content), "the sign-up pop-up links to the picture");
  token = tok(); await ask(5, other, upload("game1"), token);
  check(/Only whoever made/.test(await replyOf(token)), "checked again when it's sent");
  token = tok();
  await send({ type: 2, token, guild_id: G, member: kaelen, data: { name: "event", options: [{ type: 1, name: "create", options: [o("title", "Pic Later"), o("date", "tomorrow"), o("time", "9pm")] }] } });
  await replyOf(token);
  const b = (await (await fetch(fake + "/_reply/" + token)).json()).components?.[0].components[0];
  p = await ask(3, kaelen, { custom_id: b?.custom_id });
  check(b?.label === "Add a picture" && p.type === 9 && p.data.title === "Pic Later", "an event made without a picture offers the same window");

  const citizen = member("77", ["r-test"]);
  const pick = (ev, role, m = citizen) => ask(5, m, { custom_id: `sg:${ev}`, components: [{ type: 10 }, { type: 18, component: { type: 21, custom_id: "role", value: role } }] });
  check(/role can sign up/.test((await ask(3, stranger, { custom_id: "op:game2" })).data.content), "Sign up on the list: not without the role");
  check(/link your character/.test((await ask(3, member("66", ["r-test"]), { custom_id: "op:game2" })).data.content), "nor without a linked character");
  p = await ask(3, citizen, { custom_id: "op:game2" });
  const radio = () => p.data.components[1].component;
  check(p.type === 9 && p.data.title === "Zul'Gurub" && /^Healer \(0/.test(radio().options[1].label) && !/—/.test(p.data.components[0].content) && radio().options.map((x) => x.value).join("") === "THMR", "it opens the event in a pop-up, with the roles to pick");
  let a = (await pick("game2", "H")).data.content;
  const ev = (await scheduled()).find((x) => x.name === "Zul'Gurub");
  check(/Signed up \*\*Kaelen Dawnstrider\*\* as \*\*Healer/.test(a) && a.includes(`https://discord.com/events/${G}/${ev.id}`), "picking one signs up, with the Discord event to mark Interested");
  await wait(800);
  check(/Kaelen/.test(JSON.stringify(postOf(await messages(), "Zul'Gurub").embeds)), "and the post shows it");
  p = await ask(3, citizen, { custom_id: "op:game2" });
  check(radio().options.find((x) => x.default)?.value === "H" && radio().options.length === 5, "opened again, it has the role picked and Withdraw");
  await fetch(`${fake}/_interested/${ev.id}/77`);
  a = (await pick("game2", "T")).data.content;
  check(/as \*\*Tank/.test(a) && !/Interested/.test(a), "already Interested: not asked again");
  check(/Withdrew/.test((await pick("game2", "X")).data.content) && /ended or was deleted/.test((await pick("nope", "T")).data.content), "withdrawing works there too");
  await wait(500);
}

console.log("Deleted in game");
// Muster added Molten Core from Discord and says so; the officer then deleted it
await up({ snap: nowS() + 240, events: [{ ...ony, signups: {} }, bwl, zg], seen: [id] });
await wait(1500);
check(!postOf(await messages(), "Molten Core"), "its post goes");
check(!(await scheduled()).some((x) => x.name === "Molten Core"), "and its Discord event");
check(!(await inbox()).ev?.some((e) => e.id === id), "and the Scribe no longer offers it to the game");
await up({ snap: nowS() + 250, events: [{ ...ony, signups: {} }, zg] });
await wait(1500);
check(!(await scheduled()).some((x) => x.name === "Blackwing Lair"), "same for events made in game");

console.log("When the bot can't make Discord events");
await fetch(fake + "/_forbid_sched");
r = await event("create", [o("title", "Naxxramas"), o("date", "tomorrow"), o("time", "10pm")], kaelen);
check(/✅ Made \*\*Naxxramas\*\*/.test(r) && /needs the Create Events and Manage Events permissions/.test(r), "the event is still made, and the reply says what's missing");
const health = await (await fetch(worker + "/health")).json();
check(typeof health.discordEvents === "string" && /Create Events/.test(health.discordEvents), "/health says so too");
await fetch(fake + "/_forbid_sched");
await fetch(worker + "/__scheduled?cron=*/5+*+*+*+*");
await wait(2500);
check((await scheduled()).some((x) => x.name === "Naxxramas"), "and the timer makes it once the permission is there");
check((await (await fetch(worker + "/health")).json()).discordEvents === true, "after which /health is clear");

console.log("Deleting from Discord");
const aq = { id: "game3", title: "Ahn'Qiraj", kind: "Raid", at: at2 + 7200, t: nowS() - 30, by: "Kaelen", bg: "Player-9-0000BBBB", gu: "RUINOUS", signups: {} };
await up({ snap: nowS() + 260, events: [{ ...ony, signups: {} }, zg, aq] });
await wait(1500);
check(postOf(await messages(), "Ahn'Qiraj"), "an event posted in game by Kaelen's character has a post");
const suggest = async (m, typed = "") => (await send({ type: 4, guild_id: G, member: m, data: { name: "event", options: [{ type: 1, name: "delete", options: [{ type: 3, name: "event", value: typed, focused: true }] }] } })).data?.choices || [];
let ch = await suggest(kaelen);
check(ch.some((c) => c.value === "game3") && ch.some((c) => /^Naxxramas/.test(c.name)) && !ch.some((c) => c.value === "game2"), "the list offers Kaelen his own events (made in game and in Discord), not others'");
check((await suggest(mod)).length === 0, "an event manager is offered only their own (none)");
const del = (eventId, m) => send({ type: 2, token: tok(), guild_id: G, member: m, data: { name: "event", options: [{ type: 1, name: "delete", options: [o("event", eventId)] }] } });
const press = (customId, m) => send({ type: 3, token: tok(), guild_id: G, member: m, data: { custom_id: customId, component_type: 2 } });
r = await del("game3", other);
check(/Only whoever made \*\*Ahn'Qiraj\*\* can delete it/.test(r.data?.content || ""), "someone else can't delete it");
r = await del("game2", kaelen);
check(/Only whoever made/.test(r.data?.content || ""), "nor can Kaelen delete someone else's");
r = await del("game3", kaelen);
const buttons = r.data?.components?.[0]?.components || [];
check(r.type === 4 && r.data.flags === 64 && /Delete \*\*Ahn'Qiraj\*\*/.test(r.data.content) && buttons.map((b) => b.label).join("/") === "Delete it/Keep it", "Kaelen is asked to confirm, privately");
r = await press("dl-keep", kaelen);
check(r.type === 7 && /Kept it/.test(r.data?.content || "") && postOf(await messages(), "Ahn'Qiraj"), "Keep it deletes nothing");
r = await press("dl:game3", other);
check(r.type === 7 && /Only whoever made/.test(r.data?.content || "") && postOf(await messages(), "Ahn'Qiraj"), "the confirm button checks who presses it");
r = await press("dl:game3", kaelen);
check(r.type === 7 && /Deleted \*\*Ahn'Qiraj\*\*/.test(r.data?.content || "") && /when an officer's RUIN Scribe next syncs/.test(r.data.content), "Delete it deletes it, and says the game follows");
await wait(800);
check(!postOf(await messages(), "Ahn'Qiraj") && !(await scheduled()).some((x) => x.name === "Ahn'Qiraj"), "its post and Discord event go at once");
let box2 = await inbox();
check(box2.del?.some((d) => d.e === "game3" && d.g === "Player-9-0000BBBB" && d.n === "Kaelen Dawnstrider"), "the Scribe gets the deletion for RUIN Muster, with the creator's character");
await up({ snap: nowS() + 270, events: [{ ...ony, signups: {} }, zg, { ...aq, t: nowS() }] });
await wait(1200);
check(!postOf(await messages(), "Ahn'Qiraj"), "an upload that still has it (the game hasn't deleted it yet) doesn't bring it back");
r = await press("dl:game3", kaelen);
check(/already deleted/.test(r.data?.content || ""), "pressing again: already deleted");
const naxId = ch.find((c) => /^Naxxramas/.test(c.name))?.value;
r = await del(naxId, kaelen);
r = await press("dl:" + naxId, kaelen);
check(/Deleted \*\*Naxxramas\*\*/.test(r.data?.content || "") && /hadn't reached the game yet/.test(r.data.content), "an event made in Discord that the game doesn't have yet: deleted, and never sent");
box2 = await inbox();
check(!box2.ev?.some((e) => e.id === naxId), "the Scribe no longer offers it to the game");
await fetch(worker + "/__scheduled?cron=*/5+*+*+*+*");
check((await inbox()).del?.some((d) => d.e === "game3"), "the deletion stays for the game until the event would have ended");

console.log("Posts that had a thread (0.1.21 to 0.1.24)");
{
  const sql = (q, ...args) => fetch(worker + "/__sql", { method: "POST", body: JSON.stringify({ sql: q, args }) }).then((r) => r.json());
  const send = (path, body) => fetch(fake + path, { method: "POST", body: JSON.stringify(body) }).then((r) => r.json());
  const ev = { id: "thr1", title: "Had A Thread", kind: "Raid", at: Math.floor(Date.now() / 1000) + 86400, by: "Alice", gu: "RUINOUS", t: 1, signups: {} };
  const post = await send("/channels/111/messages", { content: "**Had A Thread**" });
  await send(`/channels/111/messages/${post.id}/threads`, { name: "Had A Thread" });
  const page = await send(`/channels/${post.id}/messages`, { content: "details" });
  await send(`/channels/${post.id}/messages`, { content: "someone's chat" });
  await sql("CREATE TABLE ethreads ( thread_id TEXT PRIMARY KEY, page_id TEXT, page_hash TEXT, name TEXT, note TEXT, closing INTEGER NOT NULL DEFAULT 0 )");
  await sql("INSERT INTO ethreads (thread_id, page_id) VALUES (?, ?)", post.id, page.id);
  await sql("INSERT INTO events (id, at, data, alive, updated, message_id, posted_hash) VALUES ('thr1', ?, ?, 1, 1, ?, 'x')", ev.at, JSON.stringify(ev), post.id);
  await fetch(worker + "/__scheduled");
  const all = await messages(), mine = all.filter((m) => m.embeds?.[0]?.title === "Had A Thread");
  check(mine.length === 1 && mine[0].channel === "111" && mine[0].components[0].components.length === 5 && !all.some((m) => m.id === post.id), "the event is posted again in full, once");
  const inside = all.filter((m) => m.channel === post.id);
  check(inside.length === 1 && inside[0].content === "someone's chat" && (await (await fetch(fake + "/_threads")).json())[0].archived, "the thread is closed and keeps only what people wrote");
}

console.log("The timeline of upcoming events");
{
  const sql = (q, ...args) => fetch(worker + "/__sql", { method: "POST", body: JSON.stringify({ sql: q, args }) }).then((r) => r.json());
  const add = (id, title, at) => sql("INSERT INTO events (id, at, data, alive, updated) VALUES (?, ?, ?, 1, 1)", id, at, JSON.stringify({ id, title, kind: "Raid", size: 40, at, by: "Alice", gu: "RUINOUS", t: 1, signups: {} }));
  const lists = async () => (await messages()).filter((m) => m.components?.[0]?.type === 17);
  const words = (m) => JSON.stringify(m.components);
  const tick = () => fetch(worker + "/__scheduled");
  await add("tl2", "Later Raid", nowS() + 9000); await add("tl1", "Sooner [Raid]", nowS() + 7200); await add("tl0", "Started Raid", nowS() - 60);
  await tick();
  let [l, more] = await lists();
  const d = words(l), all = await messages();
  const post = all.find((m) => m.embeds?.[0]?.title === "Later Raid");
  check(!more && l.channel === "111" && d.indexOf("Sooner") < d.indexOf("Later Raid") && !/Started Raid/.test(d), "one message, soonest first, without what has started");
  check(/"op:/.test(d) && d.includes("**0/40** signed up"), "with a sign-up button and how many signed up");
  check(all.filter((m) => m.channel === "111").every((m) => Number(m.id) <= Number(l.id)), "below every event post");
  await tick();
  check((await lists())[0].id === l.id, "it stays put when nothing is new");
  await sql("INSERT INTO links (discord_id, name, guid, class, guild, t) VALUES ('901', 'Cora Elm', 'Player-1-00000009', 'PRIEST', 'RUINOUS', 1)");
  await send({ type: 3, guild_id: G, token: tok(), member: member("901", ["r-test"]), data: { custom_id: "su:tl2:H" } });
  await wait(500);
  check((await lists())[0].id === l.id && /\*\*1\/40\*\* signed up/.test(words((await lists())[0])), "a sign-up updates it at once");
  await add("tl3", "New Raid", nowS() + 8000);
  await tick();
  const after = await lists();
  check(after.length === 1 && after[0].id !== l.id && /New Raid/.test(words(after[0])), "a new event moves it to the bottom, still one message");
  await fetch(fake + "/_delete_message/" + after[0].id);
  await tick(); await tick();
  check((await lists()).length === 1, "deleted by hand, it comes back");
}

console.log("Interested signs up");
{
  const sql = async (q, ...args) => (await fetch(worker + "/__sql", { method: "POST", body: JSON.stringify({ sql: q, args }) })).json();
  const tick = async () => { await fetch(worker + "/__scheduled"); await wait(300); };
  const at = nowS() + 86400, t = nowS() - 500;
  // 701 signed up in Discord before, 702 only in game, 703 lacks the role, 704 never signed up, 705 isn't linked
  for (const [id, n] of [["701", "Ana"], ["702", "Ben"], ["703", "Cy"], ["704", "Dot"]]) await sql("INSERT INTO links (discord_id, name, guid, class, guild, t) VALUES (?, ?, ?, 'MAGE', 'RUINOUS', 1)", id, n, "Player-7-" + id);
  for (const id of ["701", "703"]) await sql("INSERT INTO dsignups (event_id, discord_id, guid, name, role, t) VALUES ('old', ?, ?, 'x', 'H', ?)", id, "Player-7-" + id, t);
  const game = (id, title, signups = {}) => ({ id, title, kind: "Raid", at, t, by: "Zed", bg: "Player-9-Z", gu: "RUINOUS", signups });
  const list = [game("int1", "Interest One"), game("int2", "Interest Two", { "Player-7-702": { n: "Ben", c: "MAGE", role: "R", t } })];
  await up({ events: list });
  await wait(1000); await tick();
  const ev = async () => (await scheduled()).find((x) => x.name === "Interest One");
  const set = async (ids) => { await fetch(`${fake}/_interested/${(await ev()).id}/${ids}`); await tick(); };
  const names = async () => { const f = postOf(await messages(), "Interest One").embeds[0].fields; return f.filter((x) => x.value.trim() && !/^(—|\u200b)$/.test(x.value)).map((x) => x.name.split(" ").at(-2) + ":" + x.value.match(/Ana|Ben|Cy|Dot/g)).join(" "); };
  check(/Interested signs it up/.test((await ev()).description), "the Discord event says so");
  await set("701,702,703,704,705");
  check((await names()) === "Healer:Ana Ranged:Ben", "in the role they last signed up in, in Discord or in game; nobody without a link, the role or an earlier sign-up");
  await sql("UPDATE dsignups SET t = t - 600 WHERE event_id = 'int1'"); await sql("UPDATE interest SET t = t - 600 WHERE t > 0"); await sql("UPDATE interest_checks SET t = t - 500");
  await sql("INSERT INTO dsignups (event_id, discord_id, guid, name, role, t) VALUES ('old', '704', 'Player-7-704', 'Dot', 'T', 5)");
  for (let n = 0; n < 15 && !/Dot/.test(await names()); n++) await tick();
  check(/Tank:Dot/.test(await names()), "later on too, once they have signed up somewhere");
  await set("702,703,704,705");
  check(!/Ana/.test(await names()) && /Ben/.test(await names()), "taking Interested back withdraws");
  await sql("UPDATE dsignups SET t = t - 600 WHERE event_id = 'int1'"); await sql("UPDATE interest SET t = t - 600 WHERE t > 0");
  await set("701,702,703,704,705");
  check(/Healer:Ana/.test(await names()), "and clicking it again signs up again");
  const by = (id, role) => send({ type: 3, token: tok(), guild_id: G, member: member(id, ["r-test"]), data: { custom_id: `su:int1:${role}` } });
  await by("702", "X"); await by("701", "T"); await wait(800); await tick(); await tick();
  check(!/Ben/.test(await names()) && /Tank:Ana|Tank:Dot,Ana|Tank:Ana,Dot/.test(await names()), "withdrawing or changing role by hand stays as it is while Interested");
  await sql("UPDATE interest SET t = t - 5 WHERE discord_id = '701'");
  await set("702,703,704,705");
  check(/Ana/.test(await names()), "and a sign-up changed by hand stays when Interested is taken back");
  const gone = await ev();
  await fetch(`${fake}/guilds/${G}/scheduled-events/${gone.id}`, { method: "DELETE" });
  await sql("UPDATE sched SET hash = 'x' WHERE event_id = 'int1'"); await tick(); await tick();
  check((await ev()).id !== gone.id && /Dot/.test(await names()), "a Discord event made again withdraws nobody");
}

console.log("Sync to App");
{
  const { deserialize, unlzw } = await import("../src/code.js");
  const press = (id, roles) => send({ type: 3, token: tok(), guild_id: G, member: member(id, roles), data: { custom_id: "app" } });
  check(JSON.stringify(await messages()).includes('"custom_id":"app"'), "the upcoming events message has the button");
  const no = await press("703", []);
  check(no.data.flags === 64 && /copy the app data/.test(no.data.content), "without the sign-up role: refused, privately");
  const from = (who, guild = G) => send({ type: 3, token: tok(), guild_id: guild, member: who, data: { custom_id: "fromapp" } });
  check(/"custom_id":"app"[^\]]*"custom_id":"fromapp"/.test(JSON.stringify(await messages())), "Sync from App is to its right");
  const box = await from(member("701", ["r-officer"], "32"));
  check(box.type === 9 && box.data.custom_id === "muster_sync", "it opens the box for Muster's code");
  const notHere = await from(member("703", ["r-test"]));
  check(notHere.type === 4 && notHere.data.flags === 64 && /can sync/.test(notHere.data.content), "only for members who may use /event sync");
  const other = await from(member("701", [], "32"), "999");
  check(other.type === 4 && /main RUIN server/.test(other.data.content), "and only in the main server");
  const read = (code) => {
    const [t, hashes, sig, ...items] = code.replace("RUIN-APP1:", "").split(".");
    return { t: Number(t), hashes, sig, n: Buffer.from(hashes, "base64").length / 16, items: items.map((x) => deserialize(unlzw(Buffer.from(x, "base64")))) };
  };
  const get = async () => {
    const d = (await press("701", ["r-test"])).data;
    if (d.content && d.components) {
      const url = new URL(d.components[0].components[0].url);
      const page = await fetch(worker + url.pathname);
      return { d, page, code: (await page.text()).match(/RUIN-APP1:[^<]+/)[0], path: url.pathname };
    }
    return { d, code: d.components[0].content.match(/RUIN-APP1:[^\n`]+/)[0] };
  };
  const one = await get(), a = read(one.code);
  check((one.d.flags & 64) === 64 && a.n === a.items.length && a.items.length > 1, `a member gets the code, privately (${one.code.length} characters, ${a.items.length} items)`);
  check((await get()).code === one.code, "the same code while nothing changes");
  await fetch(worker + "/__sql", { method: "POST", body: JSON.stringify({ sql: "INSERT OR REPLACE INTO dsignups (event_id, discord_id, guid, name, role, t) VALUES ('int2', '799', 'Player-7-799', 'Newbie', 'T', ?)", args: [nowS()] }) });
  const b = read((await get()).code);
  check(b.t > a.t && b.sig !== a.sig && JSON.stringify(b.items).includes("Newbie"), "a sign-up in Discord makes a newer one");
  for (let n = 0; n < 200; n++) await fetch(worker + "/__sql", { method: "POST", body: JSON.stringify({ sql: "INSERT INTO dsignups (event_id, discord_id, guid, name, role, t) VALUES ('int2', ?, ?, ?, 'T', ?)", args: ["8" + n, "Player-7-8" + n * 977, "Nam" + n * 7919, nowS() - n * 37] }) });
  const long = await get();
  check(long.page && long.page.status === 200 && /no-store/.test(long.page.headers.get("cache-control")) && /nonce-/.test(long.page.headers.get("content-security-policy")) && read(long.code).items.length === b.items.length, "a long code is on a page of its own");
  check((await fetch(worker + "/app-data/" + "x".repeat(32))).status === 404, "a made-up link shows nothing");
  await fetch(worker + "/__sql", { method: "POST", body: JSON.stringify({ sql: "UPDATE app_pages SET t = t - 1000", args: [] }) });
  check((await fetch(worker + long.path)).status === 404, "and its link runs out");
  const h = await (await fetch(worker + "/health")).json();
  check(/^[0-9a-f]{64}$/.test(h.appKey), "/health shows the public key");
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
