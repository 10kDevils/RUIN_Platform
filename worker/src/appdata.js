// Sync to App: every upcoming event, as Discord has it, in a code that
// any player can paste into RUIN Muster (Sync from Discord). The code is
// signed, and every copy of Muster checks the signature for itself, so it
// counts whoever pastes it and whoever passes it on in game (AppData.lua).
//
//   RUIN-APP1:<time>.<hashes>.<signature>.<item>.<item>...
//   item      = base64 of a compressed, serialized table: an event with its
//               sign-ups, or the events deleted in Discord
//   hashes    = base64 of the first 16 bytes of each item's SHA-256, in order
//   signature = of "RUIN-APP1\n<time>\n<hashes>" (sign.js)
//
// In game only the items that changed are passed on, with the hashes and the
// signature. So the time stays the same until something changes: a code with
// a time a Muster already has is nothing new.
//
// The key is made on first use and never leaves this bot's own database; its
// public half is on /health ("appKey") and in RUIN Muster (AppData.lua, KEYS).

import { Buffer } from "node:buffer";
import { publicKey, sign, sha256 } from "./sign.js";
import { KEEP_AFTER } from "./merge.js";

const now = () => Math.floor(Date.now() / 1000);
const MAX_EVENTS = 100;
const CODE_FITS = 3600;            // Discord shows 4000 characters in a message
const PAGE_LIFE = 15 * 60;
const SIGN_AGAIN = 3 * 86400;      // Muster refuses a code more than a week old

// RUIN Core's serializer (Util.lua), with keys in order so that the same data
// is always the same text.
export function serialize(v) {
  if (typeof v === "string") return [Buffer.from(`s${Buffer.byteLength(v)}:${v}`)];
  if (typeof v === "number") return [Buffer.from(`n${v};`)];
  if (typeof v === "boolean") return [Buffer.from(v ? "T" : "F")];
  const out = [Buffer.from("{")];
  const pairs = Array.isArray(v) ? v.map((x, i) => [i + 1, x]) : Object.keys(v).sort().map((k) => [k, v[k]]);
  for (const [k, x] of pairs) if (x !== undefined && x !== null) out.push(...serialize(k), ...serialize(x));
  out.push(Buffer.from("}"));
  return out;
}

const bitsFor = (n) => 32 - Math.clz32(n);
// The same LZW as RUIN Muster's Sync to Discord (Sync.lua), which code.js reads.
export function lzw(bytes) {
  const dict = new Map(), out = [];
  let size = 256, acc = 0, nbits = 0, j = 0, w = -1;
  const emit = (code) => {
    j++;
    acc += code * 2 ** nbits;
    nbits += Math.min(16, Math.max(9, bitsFor(256 + j)));
    while (nbits >= 8) { out.push(acc % 256); acc = Math.floor(acc / 256); nbits -= 8; }
  };
  for (const c of bytes) {
    if (w < 0) { w = c; continue; }
    const key = w * 256 + c, hit = dict.get(key);
    if (hit !== undefined) { w = hit; continue; }
    emit(w);
    if (size < 65536) dict.set(key, size++);
    w = c;
  }
  if (w >= 0) emit(w);
  if (nbits > 0) out.push(acc % 256);
  return Buffer.from(out);
}

const pack = (item) => lzw(Buffer.concat(serialize(item))).toString("base64");

// One event: as the game's copies have it, with the Discord sign-ups that are
// newer. x: who withdrew in Discord, and when.
export function eventItem(ev, dsignups) {
  const s = {}, x = {};
  for (const [g, u] of Object.entries(ev.signups || {})) s[g] = { n: u.n, c: u.c || "", r: u.role, t: Math.floor(u.t || 0), gu: u.gu, sr: u.sr };
  for (const d of dsignups) {
    const cur = s[d.guid];
    if (cur && cur.t >= d.t) continue;
    delete s[d.guid];
    if (d.role === "X") x[d.guid] = d.t;
    else s[d.guid] = { n: d.name, c: d.class || "", r: d.role, t: d.t, gu: d.guild, d: 1 };
  }
  return {
    k: "E", id: ev.id, title: ev.title, kind: ev.kind, at: ev.at, t: Math.floor(ev.t || 0), by: ev.by, bg: ev.bg, gu: ev.gu, desc: ev.desc || "",
    size: ev.size, weekly: ev.weekly ? 1 : undefined, series: ev.series, week: ev.week, need: ev.need, needDps: ev.needDps,
    rz: ev.rally && ev.rally.zone ? ev.rally.zone : undefined, ro: ev.roster, rt: ev.roster ? Math.floor(ev.rosterT || 0) : undefined, s, x,
  };
}

async function seedOf(env) {
  const get = () => env.DB.prepare("SELECT v FROM settings WHERE k = 'app_seed'").first();
  let row = await get();
  if (!row) {
    const b = new Uint8Array(32);
    crypto.getRandomValues(b);
    await env.DB.prepare("INSERT OR IGNORE INTO settings (k, v) VALUES ('app_seed', ?)").bind(Buffer.from(b).toString("hex")).run();
    row = await get();
  }
  return Buffer.from(row.v, "hex");
}
export async function appKey(env) {
  const row = await env.DB.prepare("SELECT v FROM settings WHERE k = 'app_key'").first();
  if (row) return row.v;
  const key = publicKey(await seedOf(env)).toString("hex");
  await env.DB.prepare("INSERT OR IGNORE INTO settings (k, v) VALUES ('app_key', ?)").bind(key).run();
  return key;
}

// The code for what Discord has now: { code, t, events }.
export async function appCode(env) {
  const t = now();
  const rows = (await env.DB.prepare("SELECT id, data FROM events WHERE alive = 1 AND at > ? ORDER BY at, id LIMIT ?").bind(t - KEEP_AFTER, MAX_EVENTS).all()).results;
  const signups = (await env.DB.prepare("SELECT d.* FROM dsignups d JOIN events e ON e.id = d.event_id WHERE e.alive = 1 AND e.at > ? ORDER BY d.t").bind(t - KEEP_AFTER).all()).results;
  const dels = (await env.DB.prepare("SELECT * FROM ddeletes WHERE at > ? ORDER BY event_id").bind(t - KEEP_AFTER).all()).results;
  const items = rows.map((r) => eventItem(JSON.parse(r.data), signups.filter((d) => d.event_id === r.id)));
  if (dels.length) items.push({ k: "X", d: dels.map((d) => ({ e: d.event_id, g: d.guid, n: d.name })) });
  const packed = items.map(pack);
  const hashes = Buffer.concat(packed.map((p) => sha256(p).subarray(0, 16))).toString("base64");

  const row = await env.DB.prepare("SELECT v FROM settings WHERE k = 'app_data'").first();
  let last = null;
  try { last = row && JSON.parse(row.v); } catch { /* signed afresh */ }
  if (!last || last.hashes !== hashes || last.t < t - SIGN_AGAIN) {
    const at = Math.max(t, last ? last.t + 1 : 0);
    const sig = sign(await seedOf(env), Buffer.from(await appKey(env), "hex"), `RUIN-APP1\n${at}\n${hashes}`).toString("base64");
    last = { t: at, hashes, sig };
    await env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES ('app_data', ?)").bind(JSON.stringify(last)).run();
  }
  return { t: last.t, events: rows.length, code: `RUIN-APP1:${[last.t, hashes, last.sig, ...packed].join(".")}` };
}

// The button's private reply. A short code is in it, with Discord's own copy
// button; a longer one is on a page that only its link opens, for 15 minutes.
export async function appReply(env, origin) {
  const { code, t, events } = await appCode(env);
  if (!events) return { content: "Nothing is planned, so there's nothing to copy." };
  const how = "In game, open **RUIN > Muster > Events**, press **Sync from Discord** (or type `/event paste`), press Ctrl+V and then OK.\n" +
    "Your Muster takes in what's new and passes it on to the rest of the org.";
  const head = `**App data: ${events} event${events === 1 ? "" : "s"}**, last changed <t:${t}:R>.`;
  if (code.length <= CODE_FITS) {
    return { flags: 1 << 15, components: [{ type: 10, content: `${head}\n**1.** Copy this code (the button in its corner).\n\`\`\`\n${code}\n\`\`\`` }, { type: 10, content: `**2.** ${how}` }] };
  }
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  const token = Buffer.from(b).toString("base64url");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM app_pages WHERE t < ?").bind(now() - PAGE_LIFE),
    env.DB.prepare("INSERT INTO app_pages (token, code, t) VALUES (?, ?, ?)").bind(token, code, now()),
  ]);
  return {
    content: `${head}\n**1.** Open the code and press Copy. The link works for 15 minutes; keep it to yourself.\n**2.** ${how}`,
    components: [{ type: 1, components: [{ type: 2, style: 5, label: "Open the code", url: `${origin}/app-data/${token}` }] }],
  };
}

export async function appPage(env, token) {
  const row = /^[\w-]{32}$/.test(token) && await env.DB.prepare("SELECT code FROM app_pages WHERE token = ? AND t >= ?").bind(token, now() - PAGE_LIFE).first();
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString("base64");
  const body = row
    ? `<h1>RUIN app data</h1><p>Copy this, then in game press <b>Sync from Discord</b> in RUIN Muster (or type <b>/event paste</b>).</p><button id="b">Copy</button><textarea id="c" readonly>${row.code}</textarea>
<script nonce="${nonce}">const b=document.getElementById("b"),c=document.getElementById("c");b.addEventListener("click",async()=>{c.select();try{await navigator.clipboard.writeText(c.value)}catch{document.execCommand("copy")}b.textContent="Copied"})</script>`
    : "<h1>RUIN app data</h1><p>This link has run out. Press <b>Sync to App</b> in Discord again for a new one.</p>";
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>RUIN app data</title>
<style>body{font:16px system-ui,sans-serif;max-width:640px;margin:48px auto;padding:0 16px;background:#14161c;color:#e8e6e0}h1{color:#e6b862;font-size:24px}button{font:inherit;font-weight:600;padding:10px 28px;border:0;border-radius:6px;background:#e6b862;color:#14161c;cursor:pointer}textarea{display:block;box-sizing:border-box;width:100%;height:220px;margin-top:16px;padding:8px;background:#0c0d11;color:#9a978f;border:1px solid #333;border-radius:6px;font:12px monospace;word-break:break-all}</style>
${body}</html>`, { status: row ? 200 : 404, headers: {
    "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex",
    "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'`,
  } });
}
