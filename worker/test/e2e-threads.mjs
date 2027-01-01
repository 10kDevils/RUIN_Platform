// End-to-end: short event posts in the channel (111), everything else in a
// thread per event. A local Worker + fake Discord. Run: sh test/e2e.sh threads
import fs from "node:fs";
import crypto from "node:crypto";
const [worker, fake, keyFile] = process.argv.slice(2);
const key = crypto.createPrivateKey(fs.readFileSync(keyFile));
let pass = 0, fail = 0;
const check = (c, l) => { if (c) { pass++; console.log("  ok   " + l); } else { fail++; console.log("  FAIL " + l); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const nowS = () => Math.floor(Date.now() / 1000);
const get = async (p) => (await fetch(fake + p)).json();
const sql = async (q, ...args) => (await fetch(worker + "/__sql", { method: "POST", body: JSON.stringify({ sql: q, args }) })).json();
const tick = () => fetch(worker + "/__scheduled");
const health = async () => (await fetch(worker + "/health")).json();

const admin = { Authorization: "Bearer adminsecret", "Content-Type": "application/json" };
const sc = await (await fetch(worker + "/admin/scribes", { method: "POST", headers: admin, body: JSON.stringify({ name: "Officer PC" }) })).json();
let snap = nowS() - 1000;
const up = async (...events) => {
  snap += 200;
  const r = await (await fetch(worker + "/ingest", { method: "POST", headers: { Authorization: "Bearer " + sc.token, "Content-Type": "application/json" }, body: JSON.stringify({ events, snap: Math.min(snap, nowS() + 250) }) })).json();
  if (!r.ok || r.ignored) throw new Error(JSON.stringify(r));
  await wait(400);
};
// every channel post with this title, each with its thread and what's in it
const look = async (title) => {
  const msgs = await get("/_messages"), threads = await get("/_threads");
  return msgs.filter((m) => m.channel === "111" && (m.content?.startsWith(`**${title}**\n`) || m.embeds?.[0]?.title === title)).map((post) => ({ post, thread: threads.find((t) => t.id === post.id), inside: msgs.filter((m) => m.channel === post.id) }));
};
const press = async (ev, role, user) => {
  const body = JSON.stringify({ type: 3, guild_id: "g1", token: "tok" + Math.random().toString(36).slice(2), application_id: "app", member: { user, roles: ["r-test"], permissions: "0" }, data: { custom_id: `su:${ev}:${role}` } });
  const ts = String(nowS());
  const sig = crypto.sign(null, Buffer.from(ts + body), key).toString("hex");
  const r = await (await fetch(worker + "/interactions", { method: "POST", headers: { "X-Signature-Ed25519": sig, "X-Signature-Timestamp": ts }, body })).json();
  await wait(400);
  return r.data?.content || "";
};

const at = nowS() + 3 * 86400;
const t = nowS() - 5000;
const signups = { "Player-1-00000001": { n: "Alice Ash", c: "WARRIOR", role: "T", t, sr: "Onslaught Girdle" }, "Player-1-00000002": { n: "Bob Oak", c: "MAGE", role: "R", t } };
const mc = { id: "mc1", title: "Molten Core", kind: "Raid", at, by: "Alice Ash", gu: "RUINOUS", t, desc: "Bring fire resist", size: 40, need: [5, 10, 25], needDps: [12, 13], signups };
const day = new Date(at * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Los_Angeles" });

console.log("Without permission to make threads");
await fetch(fake + "/_forbid_threads");
await up(mc);
let [e, more] = await look("Molten Core");
check(e && !more && !e.thread && /Bring fire resist/.test(e.post.embeds[0].description) && /Alice Ash/.test(JSON.stringify(e.post.embeds[0].fields)), "the post shows everything itself, as before");
check(/Create Public Threads/.test((await health()).eventThreads), "/health says what's missing");
const first = e.post.id;
await fetch(fake + "/_forbid_threads");
await sql("UPDATE settings SET v = json_set(v, '$.t', 0) WHERE k = 'ethread_error'");

console.log("Threads");
await tick();
[e, more] = await look("Molten Core");
check(e && !more && e.post.id === first && e.thread && e.thread.name === `Molten Core · ${day}`, "once allowed, the same post gets a thread, named for the event and its day");
check(e.post.content === `**Molten Core**\n<t:${at}:F> · <t:${at}:R> · 2/40 signed up` && !e.post.embeds.length && !e.post.components.length, "the post is cut to name, time and how many signed up");
check(e.inside[0].components[0].components.map((b) => b.label).join("/") === "Tank/Healer/Melee/Ranged/Withdraw", "the sign-up buttons are in the thread");
check(e.inside.length === 1 && /Bring fire resist/.test(e.inside[0].embeds[0].description) && /Alice Ash/.test(JSON.stringify(e.inside[0].embeds[0].fields)) && /Onslaught Girdle/.test(JSON.stringify(e.inside[0].embeds[0].fields)), "with the description, sign-ups and reserves");
check(!/Molten Core|<t:/.test(JSON.stringify(e.inside[0])), "and nothing the post already says");
check((await health()).eventThreads === true, "/health is clear");

console.log("Signing up");
await sql("INSERT INTO links (discord_id, name, guid, class, guild, t) VALUES ('900', 'Cora Elm', 'Player-1-00000003', 'PRIEST', 'RUINOUS', 1)");
check(/Signed up \*\*Cora Elm\*\*/.test(await press("mc1", "H", { id: "900", username: "cora" })), "a press signs you up");
[e] = await look("Molten Core");
check(/3\/40 signed up/.test(e.post.content) && /Cora Elm/.test(JSON.stringify(e.inside[0].embeds[0].fields)) && e.inside.length === 1, "both the post and the thread show it, edited in place");
check(e.thread.members?.join() === "900", "and adds you to the thread");
await press("mc1", "X", { id: "900", username: "cora" });
[e] = await look("Molten Core");
check(e.thread.members.length === 1 && !/Cora Elm/.test(JSON.stringify(e.inside)), "withdrawing doesn't");

console.log("Changes");
await fetch(fake + "/_archive/" + e.post.id);
const mc2 = { ...mc, title: "Molten Core (alts)", at: at + 86400, t: nowS() - 400 };
await up(mc2);
[e] = await look("Molten Core (alts)");
check(e && e.post.id === first && !e.thread.archived && /^Molten Core \(alts\) · /.test(e.thread.name) && e.inside.length === 1, "an edit reaches a thread Discord had tucked away, and renames it");

console.log("Deleted by hand");
await fetch(fake + "/_delete_thread/" + first);
await up({ ...mc2, desc: "New plan", t: nowS() - 300 });
[e, more] = await look("Molten Core (alts)");
check(e && !more && e.post.id !== first && e.thread && /New plan/.test(e.inside[0].embeds[0].description), "a deleted thread: a fresh post and thread, one of each");
const second = e.post.id;
await fetch(fake + "/_delete_message/" + second);
await press("mc1", "T", { id: "900", username: "cora" });
[e, more] = await look("Molten Core (alts)");
check(e && !more && e.post.id !== second && e.thread && e.inside.length === 1, "a deleted post: the same");
check((await get("/_threads")).find((x) => x.id === second)?.archived, "and the old thread is closed");

console.log("Reminder, and after the event");
const soon = { ...mc, id: "soon", title: "Scholomance", at: nowS() + 600, t: nowS() - 200 };
await up({ ...mc2, desc: "New plan", t: nowS() - 300 }, soon);
await tick();
[e] = await look("Scholomance");
check(e.inside.some((m) => /Scholomance.*starts/.test(m.content || "")), "the reminder goes in the thread");
check(!(await get("/_messages")).some((m) => m.channel === "111" && /starts/.test(m.content || "")), "not in the channel");
const sid = e.post.id;
await sql("UPDATE events SET at = ? WHERE id = 'soon'", nowS() - 2 * 3600 - 5);
await tick();
const after = (await get("/_messages")).filter((m) => m.channel === sid);
check((await look("Scholomance")).length === 0 && (await get("/_threads")).find((x) => x.id === sid).archived, "2 hours after the start the post goes and the thread is closed");
check(after.length === 1 && /Alice Ash/.test(JSON.stringify(after[0].embeds)) && after[0].components.length === 0, "it keeps who signed up, without buttons or the reminder");

console.log("Deleted in game");
[e] = await look("Molten Core (alts)");
const gone = e.post.id;
await up(soon);
const left = (await get("/_messages")).filter((m) => m.channel === gone);
check((await look("Molten Core (alts)")).length === 0 && /deleted/.test(left[0]?.content || "") && (await get("/_threads")).find((x) => x.id === gone).archived, "the post goes; the thread says so and is closed");

console.log("Many events at once");
await up(soon, ...Array.from({ length: 25 }, (_, i) => ({ ...mc, id: "many" + i, title: "Event " + i, t: nowS() - 100 })));
for (let i = 0; i < 3; i++) await tick();
const all = (await Promise.all(Array.from({ length: 25 }, (_, i) => look("Event " + i))));
check(all.every((x) => x.length === 1 && x[0].thread && x[0].inside.length === 1), "each has exactly one post and one thread with its details");

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
