// End-to-end: a local Worker (wrangler dev) + fake Discord, with requests
// signed like Discord's. Run: node test/e2e-interactions.mjs <worker url> <fake discord url> <private key file>
import fs from "node:fs";
import crypto from "node:crypto";
const [worker, fake, keyFile] = process.argv.slice(2);
const priv = crypto.createPrivateKey(fs.readFileSync(keyFile, "utf8"));
const here = new URL(".", import.meta.url).pathname;
const code = fs.readFileSync(here + "fixtures/sample-code.txt", "utf8");
let pass = 0, fail = 0;
const check = (c, l) => { if (c) { pass++; console.log("  ok   " + l); } else { fail++; console.log("  FAIL " + l); } };

async function send(obj, { sign = true } = {}) {
  const body = JSON.stringify(obj);
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto.sign(null, Buffer.from(ts + body), priv).toString("hex");
  const res = await fetch(worker + "/interactions", { method: "POST", body,
    headers: { "Content-Type": "application/json", "X-Signature-Timestamp": ts, "X-Signature-Ed25519": sign ? sig : "00".repeat(64) } });
  return { status: res.status, json: res.headers.get("content-type")?.includes("json") ? await res.json() : null };
}
const member = { user: { id: "42", username: "tex.red", global_name: "Tyler" }, permissions: "32" };
const modal = (parts) => ({ type: 5, token: "tok" + Math.random(), guild_id: "680969721348227075", member,
  data: { custom_id: "muster_sync", components: parts.map((v, i) => ({ type: 1, components: [{ type: 4, custom_id: "part" + (i + 1), value: v }] })) } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const replies = async () => (await (await fetch(fake + "/_replies")).json());

check((await send({ type: 1 })).json?.type === 1, "answers Discord's PING (endpoint check)");
check((await send({ type: 1 }, { sign: false })).status === 401, "refuses unsigned requests");
const cmd = await send({ type: 2, guild_id: "1", member, data: { name: "event", options: [{ type: 1, name: "sync" }] } });
check(cmd.json?.type === 9 && cmd.json.data.components.length === 5, "/event sync opens a box with five paste fields (Manage Server)");
const noSync = await send({ type: 2, guild_id: "680969721348227075", member: { user: { id: "61" }, roles: ["r-test"], permissions: "0" }, data: { name: "event", options: [{ type: 1, name: "sync" }] } });
check(noSync.json?.type === 4 && /Only members with the Officer role, or Manage Server, can sync/.test(noSync.json.data.content || ""), "without Manage Server or a sync role: refused");
const roleSync = await send({ type: 2, guild_id: "680969721348227075", member: { user: { id: "62" }, roles: ["r-officer"], permissions: "0" }, data: { name: "event", options: [{ type: 1, name: "sync" }] } });
check(roleSync.json?.type === 9, "with a sync role (SYNC_ROLES): opens the box");
for (const [name, options] of [["herald"], ["muster"], ["event", [{ type: 1, name: "help" }]]]) {
  const h = await send({ type: 2, guild_id: "1", member, data: { name, options } });
  const t = h.json?.data?.content || "";
  check(h.json?.data?.flags === 64 && ["/event create", "/event image", "/event delete", "/event link", "/event sync"].every((c) => t.includes(c)),
    `/${name}${options ? " help" : ""} lists the commands, privately`);
}

// split the code like Muster does for long ones: three parts
const third = Math.ceil(code.length / 3);
const r1 = await send(modal([code.slice(0, third), code.slice(third, 2 * third), code.slice(2 * third)]));
check(r1.json?.type === 5 && r1.json.data.flags === 64, "a paste is acknowledged privately at once");
await wait(1500);
let rs = await replies();
check(/Synced 1 upcoming event from Alice Ash's RUIN Muster/.test(rs.at(-1) || ""), "the reply says what was synced: " + rs.at(-1));
const msgs = await (await fetch(fake + "/_messages")).json();
// the sample code was made when the RUIN suite last ran; its event may have started more than 2 hours ago since (then it is never posted)
const { decodeCode, payloadEvents } = await import(here + "../src/code.js");
const sampleAt = payloadEvents(decodeCode(code).payload)[0].at;
if (Date.now() / 1000 < sampleAt + 2 * 3600) {
  check(msgs.some((m) => /^\*\*Zul'Gurub/.test(m.content || "")), "RUIN Herald posted the event in the channel");
  const post = msgs.find((m) => m.channel !== "111" && msgs.some((p) => p.id === m.channel && p.content?.startsWith("**Zul'Gurub")));
  check(post && /Bob/.test(post.embeds[0].fields[0].value), "the post lists the sign-up from the code");
} else {
  console.log("  skip the sample code's event started over 2 hours ago, so it isn't posted (regenerate it with RUIN_CODE_OUT from the RUIN suite's run_sync.lua)");
}

await send(modal([code]));
await wait(1500);
rs = await replies();
check(/Already up to date/.test(rs.at(-1) || ""), "the same code twice: already up to date");

await send(modal(["not a code"]));
await wait(1000);
rs = await replies();
check(/isn't a RUIN Muster code/.test(rs.at(-1) || ""), "a wrong paste gets a helpful message");

// the event arrived by paste; the Scribe, which never sent it, now uploads without it
const admin = { "Authorization": "Bearer adminsecret", "Content-Type": "application/json" };
const sc = await (await fetch(worker + "/admin/scribes", { method: "POST", headers: admin, body: JSON.stringify({ name: "PC" }) })).json();
const up = (snap, events) => fetch(worker + "/ingest", { method: "POST", headers: { Authorization: "Bearer " + sc.token, "Content-Type": "application/json" }, body: JSON.stringify({ snap, events }) }).then((r) => r.json());
const nowS = Math.floor(Date.now() / 1000);
const soon = { id: "soon1", title: "Ony", kind: "Raid", at: nowS + 600, t: nowS - 600, by: "Tyler", signups: { "Player-1": { n: "Asterion", c: "WARRIOR", role: "T", t: nowS - 500 } } };
await up(nowS - 300, [soon]);
await fetch(worker + "/__scheduled?cron=*/5+*+*+*+*");
await wait(1500);
let all = await (await fetch(fake + "/_messages")).json();
check(all.some((m) => /Ony/.test(m.content || "")), "a reminder goes out 10 minutes before");
const before = all.length;
// a second source (a paste) holds it too, then the Scribe uploads without it: deleted in game
await up(nowS - 60, []);
await wait(1500);
all = await (await fetch(fake + "/_messages")).json();
check(!all.some((m) => /Ony/.test(m.content || "") || (m.channel === "111" && /^\*\*Ony/.test(m.content || ""))), "deleting the event removes its post and its reminder");
check(!all.some((m) => m.channel === "111" && /Zul'Gurub/.test(m.content || "")), "the pasted event the Scribe's list lacks is removed too");
await fetch(worker + "/__scheduled?cron=*/5+*+*+*+*");
await wait(1000);
all = await (await fetch(fake + "/_messages")).json();
check(!all.some((m) => /Ony/.test(m.content || "")), "and no new reminder for it afterwards");

// ---- signing up with the buttons
{
  const evId = "bwl1";
  const bwl = { id: evId, title: "Blackwing Lair", kind: "Raid", at: nowS + 7200, t: nowS - 30, by: "Tyler", signups: {} };
  await up(nowS - 20, [bwl]);
  await wait(800);
  let msgs = await (await fetch(fake + "/_messages")).json();
  const post = () => msgs.find((m) => m.channel !== "111" && msgs.some((p) => p.id === m.channel && p.content?.startsWith("**Blackwing Lair**")));
  check(post() && post().components?.[0]?.components?.map((b) => b.label).join("/") === "Tank/Healer/Melee/Ranged/Withdraw", "event posts have Tank / Healer / Melee / Ranged / Withdraw buttons");
  const tokens = [];
  const click = (roleBtn, roles = ["r-test"], uid = "77") => { const token = "t" + Math.random().toString(36).slice(2); tokens.push(token);
    return send({ type: 3, token, guild_id: "680969721348227075",
    member: { user: { id: uid, username: "aster" }, roles }, data: { custom_id: `su:${evId}:${roleBtn}`, component_type: 2 } }); };
  let r = await click("H", ["r-officer"]);
  check(/Only members with the Citizen or Test Server Role role/.test(r.json?.data?.content || ""), "without a sign-up role: refused");
  r = await click("H");
  const text = r.json?.data?.content || "";
  const code = (text.match(/\/event link ([A-Z0-9]{6})/) || [])[1];
  check(r.json?.data?.flags === 64 && code, "not linked yet: a private reply with a link code (" + code + ")");
  // the claim arrives with a Scribe upload (the game checked it's really Asterion)
  await up(nowS - 10, [bwl]).then(() => 0);
  const withLink = await fetch(worker + "/ingest", { method: "POST", headers: { Authorization: "Bearer " + sc.token, "Content-Type": "application/json" },
    body: JSON.stringify({ snap: nowS - 5, events: [bwl], links: [{ c: code, n: "Asterion Sumarr", g: "Player-9-AAAA", cl: "PRIEST", gu: "RUIN", t: nowS }] }) }).then((x) => x.json());
  check(withLink.ok, "a Scribe upload carries the link claim");
  r = await click("H");
  check(/Signed up \*\*Asterion Sumarr\*\* as \*\*Healer\*\* for \*\*Blackwing Lair/.test(r.json?.data?.content || ""), "linked: Healer sign-up confirmed privately");
  await wait(1200);
  msgs = await (await fetch(fake + "/_messages")).json();
  const healers = post()?.embeds[0].fields.find((f) => /Healer/.test(f.name));
  check(healers && /Asterion Sumarr \*Priest\* 💬/.test(healers.value) && /Healer 1/.test(healers.name), "the post shows it at once, marked as from Discord");
  const box = await (await fetch(worker + "/discord-signups", { headers: { Authorization: "Bearer " + sc.token } })).json();
  check(box.s?.some((x) => x.e === evId && x.g === "Player-9-AAAA" && x.r === "H"), "the Scribe can fetch it for the game");
  const noAuth = await fetch(worker + "/discord-signups");
  check(noAuth.status === 401, "and nobody else can");
  // the game catches up (the officer's Muster shared it): same sign-up, now in game
  await new Promise((res) => setTimeout(res, 1100));
  const later = Math.floor(Date.now() / 1000);
  await up(later, [{ ...bwl, signups: { "Player-9-AAAA": { n: "Asterion Sumarr", c: "PRIEST", role: "D", t: later } } }]);
  await wait(1200);
  msgs = await (await fetch(fake + "/_messages")).json();
  const dps = post()?.embeds[0].fields.find((f) => /DPS/.test(f.name));
  check(dps && /Asterion/.test(dps.value) && !/💬/.test(dps.value), "a newer choice made in game wins over the Discord one");
  await new Promise((res) => setTimeout(res, 1100));
  r = await click("R");
  check(/Signed up \*\*Asterion Sumarr\*\* as \*\*Ranged\*\*/.test(r.json?.data?.content || ""), "Ranged from Discord");
  await wait(1200);
  msgs = await (await fetch(fake + "/_messages")).json();
  const ranged = post()?.embeds[0].fields.find((f) => /Ranged/.test(f.name));
  check(ranged && /Asterion Sumarr \*Priest\* 💬/.test(ranged.value) && !post()?.embeds[0].fields.some((f) => /DPS/.test(f.name)), "shows under Ranged (and the old DPS sign-up is replaced)");
  r = await click("D");
  check(/DPS is now Melee or Ranged/.test(r.json?.data?.content || ""), "a DPS button on a post not yet updated says to pick Melee or Ranged");
  await new Promise((res) => setTimeout(res, 1100));
  await new Promise((res) => setTimeout(res, 1100));
  r = await click("X");
  await wait(1200);
  msgs = await (await fetch(fake + "/_messages")).json();
  check(/Withdrew/.test(r.json?.data?.content || "") && !post()?.embeds[0].fields.some((f) => /Asterion/.test(f.value)), "Withdraw (newer) takes them off the post");
  const removedNow = await (await fetch(fake + "/_removed")).json();
  check(tokens.slice(0, -1).every((t) => removedNow.includes(t)) && !removedNow.includes(tokens.at(-1)),
    "each newer reply on the same event removes the member's older ones; the newest stays");
  const lc = await send({ type: 2, guild_id: "680969721348227075", member: { user: { id: "77" }, roles: ["r-test"] }, data: { name: "event", options: [{ type: 1, name: "link" }] } });
  check(/linked to \*\*Asterion Sumarr\*\*/.test(lc.json?.data?.content || "") && /\/event link [A-Z0-9]{6}/.test(lc.json?.data?.content || ""), "/event link shows who you're linked to and gives a new code");
  const reg = (await (await fetch(fake + "/_replies")).json());
}

const dm = await send({ type: 2, user: member.user, data: { name: "event", options: [{ type: 1, name: "sync" }] } });
check(/Use this in your RUIN server/.test(dm.json?.data?.content || ""), "refuses outside a server");
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
