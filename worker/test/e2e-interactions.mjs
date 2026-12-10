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
const cmd = await send({ type: 2, guild_id: "1", member, data: { name: "muster", options: [{ type: 1, name: "sync" }] } });
check(cmd.json?.type === 9 && cmd.json.data.components.length === 5, "/muster sync opens a box with five paste fields");

// split the code like Muster does for long ones: three parts
const third = Math.ceil(code.length / 3);
const r1 = await send(modal([code.slice(0, third), code.slice(third, 2 * third), code.slice(2 * third)]));
check(r1.json?.type === 5 && r1.json.data.flags === 64, "a paste is acknowledged privately at once");
await wait(1500);
let rs = await replies();
check(/Synced 1 upcoming event from Alice Ash's RUIN Muster/.test(rs.at(-1) || ""), "the reply says what was synced: " + rs.at(-1));
const msgs = await (await fetch(fake + "/_messages")).json();
check(msgs.some((m) => m.embeds && /Zul'Gurub/.test(m.embeds[0].title)), "RUIN Herald posted the event in the channel");
const post = msgs.find((m) => m.embeds && /Zul'Gurub/.test(m.embeds[0].title));
check(post && /Bob/.test(post.embeds[0].fields[0].value), "the post lists the sign-up from the code");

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
check(!all.some((m) => /Ony/.test(m.content || "") || (m.embeds && /^Ony/.test(m.embeds[0].title))), "deleting the event removes its post and its reminder");
check(!all.some((m) => m.embeds && /Zul'Gurub/.test(m.embeds[0].title)), "the pasted event the Scribe's list lacks is removed too");
await fetch(worker + "/__scheduled?cron=*/5+*+*+*+*");
await wait(1000);
all = await (await fetch(fake + "/_messages")).json();
check(!all.some((m) => /Ony/.test(m.content || "")), "and no new reminder for it afterwards");

const dm = await send({ type: 2, user: member.user, data: { name: "muster", options: [{ type: 1, name: "sync" }] } });
check(/Use this in your RUIN server/.test(dm.json?.data?.content || ""), "refuses outside a server");
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
