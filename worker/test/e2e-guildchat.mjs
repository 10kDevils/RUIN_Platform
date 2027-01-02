// End-to-end: events updated from a channel linked to guild chat (/event auto),
// with lines RUIN Muster really posts. Run: sh test/e2e.sh guildchat
import fs from "node:fs";
import crypto from "node:crypto";
const [worker, fake, keyFile] = process.argv.slice(2);
const key = crypto.createPrivateKey(fs.readFileSync(keyFile));
let pass = 0, fail = 0;
const check = (c, l) => { if (c) { pass++; console.log("  ok   " + l); } else { fail++; console.log("  FAIL " + l); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const nowS = () => Math.floor(Date.now() / 1000);
const tick = () => fetch(worker + "/__scheduled");
const HOME = "680969721348227075", MANAGE = String(1n << 5n);
const auto = async (options = {}, { guild = HOME, permissions = MANAGE } = {}) => {
  const token = "t" + crypto.randomUUID().replace(/-/g, "");
  const body = JSON.stringify({ type: 2, token, guild_id: guild, channel_id: "333", member: { user: { id: "50", username: "boss" }, roles: [], permissions }, data: { name: "event", resolved: { channels: { 777: { permissions: "1024" }, 778: { permissions: "0" } } }, options: [{ type: 1, name: "auto", options: Object.entries(options).map(([name, value]) => ({ name, value })) }] } });
  const ts = String(nowS()), sig = crypto.sign(null, Buffer.from(ts + body), key).toString("hex");
  const r = await (await fetch(worker + "/interactions", { method: "POST", headers: { "X-Signature-Ed25519": sig, "X-Signature-Timestamp": ts }, body })).json();
  if (r.type !== 5) return r.data?.content || "";
  for (let k = 0; k < 60; k++) { const c = (await (await fetch(fake + "/_reply/" + token)).json()).content; if (c) return c; await wait(100); }
  return "";
};

// write lines as RUIN Muster does (the other way round is in guildchat.js)
const djb2 = (b) => { let h = 5381; for (const c of b) h = (h * 33 + c) % 4294967296; return h.toString(16).padStart(8, "0"); };
function lzw(bytes) {
  const dict = new Map(); for (let i = 0; i < 256; i++) dict.set(String.fromCharCode(i), i);
  const out = []; let acc = 0n, n = 0n, j = 0, w = "";
  const emit = (c) => { j++; const width = BigInt(Math.min(16, Math.max(9, (256 + j).toString(2).length))); acc |= BigInt(c) << n; n += width; while (n >= 8n) { out.push(Number(acc & 255n)); acc >>= 8n; n -= 8n; } };
  for (const b of bytes) { const c = String.fromCharCode(b); if (dict.has(w + c)) w += c; else { emit(dict.get(w)); dict.set(w + c, dict.size); w = c; } }
  if (w) emit(dict.get(w)); if (n) out.push(Number(acc & 255n));
  return Buffer.from(out);
}
let count = 0;
const linesOf = (...records) => {
  const b = Buffer.from(records.map((r) => r.join("\t")).join("\n")), code = lzw(Buffer.concat([b, Buffer.from("\n" + djb2(b))])).toString("base64").replace(/=/g, "").replace(/\//g, "-");
  const parts = code.match(/.{1,200}/g), id = "a" + String(10 + count++);
  return parts.map((p, i) => `[RUIN] words ~RM1:${id}${i + 1}${parts.length}:${p}`);
};
const say = (content, author = "60", more = {}) => fetch(fake + "/_say/777", { method: "POST", body: JSON.stringify({ content, author: { id: author, username: "u" + author, global_name: "Officer Ann" }, ...more }) });
const send = async (...records) => { for (const l of linesOf(...records)) await say(l); await tick(); };
const posts = async () => (await (await fetch(fake + "/_messages")).json()).filter((m) => m.channel === "111" && m.embeds?.length);
const post = async (title) => (await posts()).find((m) => m.embeds[0].title.includes(title));
const fields = (m) => (m ? m.embeds[0].fields.map((f) => f.name + ": " + f.value).join("\n") : "");

const t0 = nowS(), at = t0 + 86400;
const E = (title, t = t0, id = "ev1") => ["E", id, t, title, "Raid", at, "Ann Ash", "RUIN Gaming", "Bring food", 20, "", "2,5,13", "6,7", "", "1-00AA"];
const S = (g, name, role, t = t0, id = "ev1") => ["S", id, g, name, "MAGE", "RUINOUS", role, t];

await fetch(worker + "/health");
check(/Manage Server/.test(await auto({ channel: "777" }, { permissions: "0" })), "only Manage Server sets it up");
check(/main RUIN server/.test(await auto({ channel: "777" }, { guild: "999" })), "only in the main server");
check(/channel you can see/.test(await auto({ channel: "778" })), "not a channel the member can't see");
check(/don't update/.test(await auto()), "without a channel it says how it's going");
for (const l of linesOf(E("Before"))) await say(l);
check(/now update by themselves/.test(await auto({ channel: "777" })), "/event auto reads a channel");
check((await (await fetch(worker + "/health")).json()).guildChat === 1, "/health counts it");

await say("hello guild"); await tick();
check((await posts()).length === 0, "chat, and lines from before, do nothing");
await send(E("Molten Core"), S("1-00AA", "Ann Ash", "T"), S("1-00BB", "Bob", "H"));
let m = await post("Molten Core");
check(m && /Ann Ash/.test(fields(m)) && /Bob/.test(fields(m)) && /Healer 1\/5/.test(fields(m)), "a new event is posted with its sign-ups");
check((await (await fetch(fake + "/_sched")).json()).some((e) => e.name === "Molten Core"), "and gets its Discord event");
await send(S("1-00CC", "Cara", "R", t0 + 10), ["X", "ev1", "1-00BB", t0 + 10]);
let n = await post("Molten Core");
check(n.id === m.id && /Cara/.test(fields(n)) && !/Bob/.test(fields(n)), "sign-ups and withdrawals update the same post");
await send(["R", "ev1", t0 + 20, "1-00AA=1,1-00CC=0"]);
check(/Group 1:\*\* Ann Ash/.test(fields(await post("Molten Core"))), "the groups show");
await send(E("Molten Core, late", t0 + 30));
n = await post("late");
check(n && n.id === m.id && /Cara/.test(fields(n)), "a changed event keeps its post and sign-ups");

// who and what counts
await send(S("1-00DD", "Spoof", "T", t0 + 40)); // officer: fine
for (const l of linesOf(["D", "ev1", t0 + 50])) await say(l, "61");
await tick();
check(Boolean(await post("late")), "a member without a sync role can't change events");
check(/Ignored an update/.test(await auto()) && /Last update .*Officer Ann/.test(await auto()), "and the status says so");
for (const l of linesOf(["D", "ev1", t0 + 50])) await say(l, "60", { application_id: null, flags: 0 });
await tick();
check(Boolean(await post("late")), "nor can a line typed in Discord");

// with the other ways in: a Discord sign-up withdrawn in game
await fetch(worker + "/__sql", { method: "POST", body: JSON.stringify({ sql: "INSERT INTO dsignups (event_id, discord_id, guid, name, class, guild, role, t) VALUES ('ev1', '70', 'Player-1-00EE', 'Dis Cord', 'MAGE', 'G', 'H', ?)", args: [t0 + 41] }) });
await tick();
check(/Dis Cord/.test(fields(await post("late"))), "(someone signed up in Discord)");
await send(["X", "ev1", "1-00EE", t0 + 60]);
check(!/Dis Cord/.test(fields(await post("late"))), "withdrawing in game takes a Discord sign-up off too");

// parts arriving over two runs
const long = linesOf(E("Two Parts", t0, "ev2"), ...Array.from({ length: 8 }, (_, i) => S("1-0F" + i, "Member Number " + i, "M", t0 + i, "ev2")));
await say(long[0]); await tick();
check(long.length > 1 && !(await post("Two Parts")), "half a message waits");
for (const l of long.slice(1)) await say(l);
await tick();
check(/Melee 8\/6/.test(fields(await post("Two Parts"))), "and counts once the rest is there");

await send(["D", "ev2", t0 + 70]);
check(!(await post("Two Parts")) && Boolean(await post("late")), "a deleted event's post goes, no other");
const before = (await posts()).length; await tick(); await tick();
check((await posts()).length === before, "and it all stays so");

// hiding the lines
const there = async () => (await (await fetch(fake + "/_said")).json());
const lines = async () => (await there()).filter((m) => m.application_id && /~RM1:/.test(m.content)).length;
const others = (await there()).length - await lines();
check((await lines()) > 10, "the lines stay unless asked");
await fetch(fake + "/_shut/nodelete");
check(/needs Manage Messages/.test(await auto({ hide: true })) && (await lines()) > 10, "hide says when it lacks Manage Messages");
await send(E("Hidden", t0 + 80, "ev3"));
check(Boolean(await post("Hidden")) && /Manage Messages/.test(await auto()), "events still update, and the status says so");
await fetch(fake + "/_shut/nodelete"); await tick();
check((await lines()) === 0 && (await there()).length === others, "once it has it, the lines go; other messages, and lines typed in Discord, stay");
check(!/Manage Messages/.test(await auto()) && /deleted there/.test(await auto()), "and the status is clear");
const parts = linesOf(E("In Parts", t0, "ev4"), ...Array.from({ length: 8 }, (_, i) => S("1-0E" + i, "Member Number " + i, "M", t0 + i, "ev4")));
await say(parts[0]); await tick();
check((await lines()) === 1, "a line waiting for the rest of its message stays");
for (const l of parts.slice(1)) await say(l);
await tick();
check((await lines()) === 0 && /Melee 8/.test(fields(await post("In Parts"))), "until it's complete");
check(/stay in/.test(await auto({ hide: false })), "hide can be switched off");
await send(E("Shown", t0, "ev5"));
check((await lines()) >= 1, "and then they stay again");
check(/now deleted/.test(await auto({ hide: true })) && (await lines()) === 0, "switching it on clears the ones already read");

await fetch(fake + "/_shut/777"); await tick();
check(/Read Message History/.test(await auto()), "losing access shows in the status");
await fetch(fake + "/_shut/777"); await tick();
check(!/Read Message History/.test(await auto()), "until it's back");
check(/Stopped/.test(await auto({ stop: true })), "stop ends it");
await send(E("After"));
check(!(await post("After")), "and nothing more is read");
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
