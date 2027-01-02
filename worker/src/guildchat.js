// Updates from a guild's in-game chat. World of Warcraft can link a guild's
// chat to a Discord channel; linked players' lines show there as messages from
// their own Discord accounts, sent through the game's Discord application.
// RUIN Muster (AutoSync.lua) says in guild chat what changed, and every minute
// this reads the channel and updates the events. Bots can't post in a linked
// channel (Discord error 20062), so it's one way: the game to Discord.
//
//   [RUIN] <in words> ~RM1:<3 letters: which message><part><parts>:<base64>
// The parts joined are base64 (+ and -, no padding) of LZW-compressed text:
// records, one a line, fields between tabs, then a djb2 hash of them:
//   E id t title kind at by guild desc size weekly need needDps rally poster series week
//   S id guid name class guild role t reserve
//   X id guid t              a sign-up withdrawn
//   R id t guid=group,...    the published roster
//   D id t                   deleted
//
// Only lines the game sent count, and only from members who may use
// /event sync: anyone in the guild could type one. Nothing else in the channel
// is kept. Needs View Channel, Read Message History and the application's
// Message Content Intent.
//
// Nobody but RUIN Herald needs those lines: with /event auto hide, it deletes
// each once it's read (Manage Messages), and nothing else.
//
// Unlike a Scribe's upload, a message isn't the whole list: each record changes
// one thing on top of what's known (held as one more source, "guild-chat").

import { Discord } from "./discord.js";
import { cleanEvent, KEEP_AFTER, REMOVAL_GRACE } from "./merge.js";
import { unlzw, djb2 } from "./code.js";
import { eventsGuild, markSeen } from "./events.js";
import { mayManage } from "./mirrors.js";

const now = () => Math.floor(Date.now() / 1000);
const WOW_APP = "1384671873593512078";     // World of Warcraft's Discord application
const PAGE = 100, PAGES = 5;
const WAIT_PARTS = 600;                    // a message with parts missing is waited for this long
const TRUST = 600;                         // how long a member's permission is remembered
const BUSY = 120;
const MAX_CHANNELS = 10;
const MANAGE_GUILD = 1n << 5n, ADMINISTRATOR = 1n << 3n, VIEW = 1n << 10n;
const CONTENT = (1 << 18) | (1 << 19);     // the application's Message Content Intent
const LINE = /^\[RUIN\] .*~RM1:([A-Za-z0-9]{3})([1-9a-z])([1-9a-z]):([A-Za-z0-9+-]+)\s*$/s;

export const chatsOf = async (env) => (await env.DB.prepare("SELECT * FROM gchats ORDER BY t").all()).results;

// ---------------------------------------------------------------------------
// Reading lines
// ---------------------------------------------------------------------------
export function decodeLines(code) {
  let b64 = code.replace(/-/g, "/");
  b64 += "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = unlzw(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
  const cut = raw.lastIndexOf(10);
  const body = raw.subarray(0, cut);
  // the hash is over bytes, as the game counts them
  const bytes = Array.from(body, (b) => String.fromCharCode(b)).join("");
  if (cut < 0 || djb2(bytes) !== String.fromCharCode(...raw.subarray(cut + 1))) throw new Error("damaged");
  return new TextDecoder("utf-8").decode(body).split("\n").map((l) => l.split("\t"));
}

// messages, oldest first -> { done: [{ author, t, records }], from: id to read on from }
export function assemble(messages, t = now()) {
  const groups = new Map(), done = [];
  for (const m of messages) {
    const x = String(m.content || "").match(LINE);
    if (!x) continue;
    const [, id, part, parts, chunk] = x;
    const n = parseInt(part, 36), of = parseInt(parts, 36), at = Math.floor(Date.parse(m.timestamp) / 1000) || t;
    if (n > of) continue;
    const key = m.author.id + ":" + id + parts;
    let g = groups.get(key);
    if (!g) groups.set(key, g = { first: m.id, t: at, got: new Map(), of });
    g.got.set(n, chunk);
    if (g.got.size < of) continue;
    groups.delete(key);
    try {
      done.push({ author: m.author, t: at, records: decodeLines([...g.got].sort((a, b) => a[0] - b[0]).map((p) => p[1]).join("")) });
    } catch (e) { console.error("guild chat line: " + e.message); }
  }
  let from = messages.length ? messages[messages.length - 1].id : null;
  // the rest of a message may still be on its way: read it again next time
  for (const g of groups.values()) {
    if (t - g.t < WAIT_PARTS && BigInt(g.first) <= BigInt(from)) from = String(BigInt(g.first) - 1n);
  }
  return { done, from };
}

// ---------------------------------------------------------------------------
// Applying records
// ---------------------------------------------------------------------------
const ints = (s) => (s ? s.split(",").map((n) => Number(n) || 0) : undefined);
const guidOf = (s) => (s ? "Player-" + s : "");

// One record on top of what's known: cur = { ev, gone }; returns true if it counted.
export function applyRecord(cur, r, t) {
  const ev = cur.ev, f = (i) => r[i] || undefined;
  if (r[0] === "E") {
    const fresh = cleanEvent({
      id: r[1], t: Number(r[2]), title: r[3], kind: f(4), at: Number(r[5]), by: f(6), gu: f(7), desc: f(8), size: Number(r[9]) || undefined,
      weekly: r[10] === "1", need: ints(r[11]), needDps: ints(r[12]), rally: r[13] ? { zone: r[13] } : undefined, bg: guidOf(r[14]),
      series: f(15), week: r[16] ? Number(r[16]) : undefined,
    });
    if (!fresh || !fresh.title || !(fresh.at + KEEP_AFTER > t)) return false;
    if (ev && !cur.gone) {
      if (fresh.t < (ev.t || 0)) return false;
      fresh.signups = ev.signups || {};
      if (ev.roster) { fresh.roster = ev.roster; fresh.rosterT = ev.rosterT; }
    }
    cur.ev = fresh; cur.gone = false;
    return true;
  }
  if (!ev || cur.gone) return false;
  if (r[0] === "S") {
    const guid = guidOf(r[2]), s = { n: f(3) || "?", gu: f(5), c: f(4), role: r[6], t: Number(r[7]) || 0, sr: f(8) };
    if (!guid || !["T", "H", "M", "R", "D"].includes(s.role) || (ev.signups[guid]?.t || 0) > s.t) return false;
    ev.signups[guid] = s;
    return true;
  }
  if (r[0] === "X") {
    const guid = guidOf(r[2]), at = Number(r[3]) || 0;
    (cur.out = cur.out || []).push([guid, at]);
    if (ev.signups[guid] && (ev.signups[guid].t || 0) <= at) delete ev.signups[guid];
    return true;
  }
  if (r[0] === "R") {
    const at = Number(r[2]) || 0;
    if (at <= (ev.rosterT || 0)) return false;
    ev.roster = {}; ev.rosterT = at;
    for (const p of (r[3] || "").split(",")) { const [g, n] = p.split("="); if (g && /^\d+$/.test(n || "")) ev.roster[guidOf(g)] = Number(n); }
    return true;
  }
  if (r[0] === "D") { cur.gone = true; return true; }
  return false;
}

async function source(env) {
  const key = "guild-chat";
  await env.DB.prepare("INSERT OR IGNORE INTO scribes (name, token_hash, created) VALUES (?, ?, ?)").bind("Guild chat (/event auto)", key, now()).run();
  return (await env.DB.prepare("SELECT id FROM scribes WHERE token_hash = ?").bind(key).first()).id;
}

// Returns the ids of the events the messages touched, saved and merged.
async function applyMessages(env, done, { remerge }) {
  const known = new Map(), seen = new Set();
  let newest = 0;
  for (const m of done) for (const r of m.records) {
    const id = r[1];
    if (!id || id.length > 48) continue;
    if (!known.has(id)) {
      const row = await env.DB.prepare("SELECT data, alive FROM events WHERE id = ?").bind(id).first();
      known.set(id, { ev: row ? JSON.parse(row.data) : null, gone: row ? !row.alive : false, touched: 0 });
    }
    const cur = known.get(id);
    if (applyRecord(cur, r, now())) { cur.touched = Math.max(cur.touched, m.t); seen.add(id); newest = Math.max(newest, m.t); }
  }
  if (!seen.size) return [];
  const src = await source(env), stmts = [];
  await markSeen(env, [...seen]);
  for (const id of seen) {
    const cur = known.get(id);
    const last = (await env.DB.prepare("SELECT MAX(snap) AS s FROM copies WHERE event_id = ?").bind(id).first())?.s || 0;
    // on top of everything known so far, so newer than every copy of it
    const snap = Math.max(cur.touched, last + 1);
    if (cur.gone) {
      stmts.push(env.DB.prepare("DELETE FROM copies WHERE scribe_id = ? AND event_id = ?").bind(src, id));
      stmts.push(env.DB.prepare("INSERT OR REPLACE INTO removals (scribe_id, event_id, snap) VALUES (?, ?, ?)").bind(src, id, Math.max(snap, (cur.ev?.t || 0) + REMOVAL_GRACE)));
      continue;
    }
    stmts.push(env.DB.prepare("INSERT OR REPLACE INTO copies (scribe_id, event_id, snap, data) VALUES (?, ?, ?, ?)").bind(src, id, snap, JSON.stringify(cur.ev)));
    stmts.push(env.DB.prepare("DELETE FROM removals WHERE scribe_id = ? AND event_id = ?").bind(src, id));
    // withdrawn in game after signing up in Discord
    for (const [guid, at] of cur.out || []) stmts.push(env.DB.prepare("DELETE FROM dsignups WHERE event_id = ? AND guid = ? AND t <= ?").bind(id, guid, at));
  }
  for (let k = 0; k < stmts.length; k += 50) await env.DB.batch(stmts.slice(k, k + 50));
  await remerge(env, [...seen]);
  return [...seen];
}

// ---------------------------------------------------------------------------
// Deleting the lines that are read
// ---------------------------------------------------------------------------
const BULK_DAYS = 13;                      // Discord deletes many at once only up to two weeks back
const fromGame = (env, m) => m.application_id === (env.WOW_APP_ID || WOW_APP) && Boolean(m.author) && !m.author.bot;
// The update lines among these messages, up to one that has been read.
export function readLines(env, messages, upTo, t = now()) {
  return messages.filter((m) => fromGame(env, m) && LINE.test(String(m.content || "")) && BigInt(m.id) <= BigInt(upTo)
    && Date.parse(m.timestamp) / 1000 > t - BULK_DAYS * 86400).map((m) => m.id);
}
// Deletes these and what couldn't be deleted before. Throws when it can't; they wait for the next run.
async function sweep(env, channel, ids) {
  const row = await env.DB.prepare("SELECT trash FROM gchat_hide WHERE channel_id = ?").bind(channel).first();
  if (!row) return;
  const all = [...new Set([...JSON.parse(row.trash), ...ids])].slice(-500);
  if (!all.length) return;
  const save = (left) => env.DB.prepare("UPDATE gchat_hide SET trash = ? WHERE channel_id = ?").bind(JSON.stringify(left), channel).run();
  const discord = new Discord(env, channel);
  let done = 0;
  try {
    while (done < all.length) {
      const some = all.slice(done, done + 100);
      try {
        if (some.length === 1) await discord.remove(some[0]);
        else await discord.call("POST", `/channels/${channel}/messages/bulk-delete`, { messages: some });
      } catch (e) { if (!/: 400 /.test(String(e))) throw e; console.error(e); }      // too old by now: they stay
      done += some.length;
    }
  } catch (e) {
    await save(all.slice(done));
    throw /\b403\b/.test(String(e)) ? new Error(NO_DELETE) : e;
  }
  await save([]);
}
const NO_DELETE = "RUIN Herald can't hide the update lines: it needs Manage Messages in that channel.";

// ---------------------------------------------------------------------------
// The timer
// ---------------------------------------------------------------------------
// May this member use /event sync (Manage Server, or a role in SYNC_ROLES)?
async function trusted(env, discord, guild, user, facts) {
  const key = `gchat:${guild}:${user.id}`;
  const row = await env.DB.prepare("SELECT v FROM settings WHERE k = ?").bind(key).first();
  if (row) { try { const c = JSON.parse(row.v); if (c.t > now() - TRUST) return c.ok; } catch { /* ask again */ } }
  const g = facts.guild = facts.guild || await discord.call("GET", `/guilds/${guild}`);
  const member = await discord.call("GET", `/guilds/${guild}/members/${user.id}`);
  const names = String(env.SYNC_ROLES || "").split(",").map((r) => r.trim().toLowerCase()).filter(Boolean);
  const mine = (g.roles || []).filter((r) => r.id === String(guild) || (member.roles || []).includes(r.id));
  const ok = !member.missing && (g.owner_id === user.id || mine.some((r) => names.includes(String(r.name).trim().toLowerCase())
    || Boolean(BigInt(r.permissions || "0") & (MANAGE_GUILD | ADMINISTRATOR))));
  await env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES (?, ?)").bind(key, JSON.stringify({ t: now(), ok })).run();
  return ok;
}

// deps: { remerge, syncDiscord }
export async function readGuildChats(env, deps) {
  for (const c of await chatsOf(env)) {
    const claim = await env.DB.prepare("UPDATE gchats SET busy = ? WHERE channel_id = ? AND busy < ?").bind(now() + BUSY, c.channel_id, now()).run();
    if (!claim.meta.changes) continue;                     // another run is on it
    try {
      const discord = new Discord(env, c.channel_id);
      let list = [], after = c.last_id;
      for (let p = 0; p < PAGES; p++) {
        const page = await discord.call("GET", `/channels/${c.channel_id}/messages?limit=${PAGE}&after=${after}`);
        if (!Array.isArray(page)) throw new Error("That channel doesn't exist any more.");
        page.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
        list = list.concat(page);
        if (page.length) after = page[page.length - 1].id;
        if (page.length < PAGE) break;
      }
      const { done, from } = assemble(list.map((m) => (fromGame(env, m) ? m : { ...m, content: "" })));
      const facts = {}, take = [];
      let heard = null, refused = null;
      for (const m of done) {
        const name = String(m.author.global_name || m.author.username || m.author.id).slice(0, 48);
        if (await trusted(env, discord, c.guild_id, m.author, facts)) { take.push(m); heard = [name, m.t]; } else refused = [name, m.t];
      }
      const ids = take.length ? await applyMessages(env, take, deps) : [];
      await env.DB.prepare("UPDATE gchats SET last_id = ?, heard = COALESCE(?, heard), refused = COALESCE(?, refused), error = NULL WHERE channel_id = ?")
        .bind(from || c.last_id, heard && JSON.stringify(heard), refused && JSON.stringify(refused), c.channel_id).run();
      if (ids.length) await deps.syncDiscord(env, ids);
      await sweep(env, c.channel_id, readLines(env, list, from || c.last_id));
    } catch (e) {
      console.error(e);
      await env.DB.prepare("UPDATE gchats SET error = ? WHERE channel_id = ?").bind(why(e), c.channel_id).run();
    } finally {
      await env.DB.prepare("UPDATE gchats SET busy = 0 WHERE channel_id = ?").bind(c.channel_id).run();
    }
  }
}

function why(e) {
  const s = String(e.message || e);
  return /\b403\b/.test(s) ? "RUIN Herald needs View Channel and Read Message History in that channel." : s.slice(0, 200);
}

// ---------------------------------------------------------------------------
// /event auto
// ---------------------------------------------------------------------------
const plainName = (s) => String(s).replace(/[*_~`|<>@#]/g, "");
function status(c, hidden) {
  const lines = [`**<#${c.channel_id}>**`];
  const say = (v, text) => { try { const [n, t] = JSON.parse(v); lines.push(text(plainName(n), `<t:${t}:R>`)); } catch { /* none yet */ } };
  if (c.error) lines.push(`⚠️ ${c.error}`);
  if (c.heard) say(c.heard, (n, t) => `Last update ${t}, from ${n}'s RUIN Muster.`);
  else lines.push("No updates heard yet.");
  if (c.refused) say(c.refused, (n, t) => `Ignored an update from ${n} ${t}: they need Manage Server or a role that may use \`/event sync\`.`);
  if (hidden) lines.push("Update lines are deleted there once they're read.");
  return lines.join("\n");
}
const HOW = "In game, an officer ticks **Auto** in RUIN Muster (or types `/event auto`). Their guild chat must be linked to this channel, and their own Discord account to the game.";

export async function autoCommand(env, i, sub) {
  if (!mayManage(i)) return "❌ Only members with Manage Server can set this up.";
  const opt = (name) => (sub.options || []).find((o) => o.name === name)?.value;
  const id = String(opt("channel") || ""), chats = await chatsOf(env);
  const hide = opt("hide");
  if (!id && hide !== undefined && !opt("stop")) {
    if (chats.length === 1) return await setHide(env, chats[0], hide);
    return chats.length ? "❌ Pick the channel too." : "❌ Run `/event auto` with the channel your guild chat is linked to first.";
  }
  if (!id) {
    if (opt("stop") && chats.length === 1) return await stop(env, chats[0].channel_id);
    if (opt("stop") && chats.length) return "❌ Pick the channel to stop reading.";
    return chats.length ? (await Promise.all(chats.map(async (c) => status(c, await hides(env, c.channel_id))))).join("\n\n") : `Events don't update from guild chat yet. Run \`/event auto\` with the channel your guild chat is linked to.`;
  }
  const cur = chats.find((c) => c.channel_id === id);
  if (opt("stop")) return cur ? await stop(env, id) : "ℹ️ That channel isn't read.";
  if (cur && hide !== undefined) return await setHide(env, cur, hide);
  if (String(i.guild_id) !== String(await eventsGuild(env))) return "❌ Use this in the main RUIN server.";
  const picked = i.data.resolved?.channels?.[id];
  if (!/^\d+$/.test(id) || !picked || !(BigInt(picked.permissions || "0") & (VIEW | ADMINISTRATOR))) return "❌ Pick a channel you can see.";
  if (!cur && chats.length >= MAX_CHANNELS) return `❌ ${MAX_CHANNELS} channels are read already, the most RUIN Herald can.`;
  const discord = new Discord(env, id);
  let last;
  try { last = await discord.call("GET", `/channels/${id}/messages?limit=1`); } catch (e) {
    if (/\b403\b/.test(String(e))) return `❌ RUIN Herald can't read <#${id}>. It needs View Channel and Read Message History there.`;
    throw e;
  }
  if (!Array.isArray(last)) return "❌ That channel doesn't exist any more.";
  const app = await discord.call("GET", "/applications/@me").catch(() => ({}));
  if (app.flags !== undefined && !(app.flags & CONTENT)) return "❌ RUIN Herald can't see message text yet: switch on Message Content Intent for the bot in Discord's Developer Portal.";
  await env.DB.prepare("INSERT INTO gchats (channel_id, guild_id, last_id, by_id, t) VALUES (?, ?, ?, ?, ?) ON CONFLICT(channel_id) DO UPDATE SET error = NULL")
    .bind(id, String(i.guild_id), last.length ? last[0].id : "0", String(i.member?.user?.id || ""), now()).run();
  if (hide) await env.DB.prepare("INSERT OR IGNORE INTO gchat_hide (channel_id) VALUES (?)").bind(id).run();
  return `✅ Event posts now update by themselves from <#${id}>, within about a minute.\n${HOW}\nRun \`/event auto\` to see how it's going, or with \`stop\` to end it.`;
}

async function stop(env, id) {
  await env.DB.batch(["gchats", "gchat_hide"].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE channel_id = ?`).bind(id)));
  return `✅ Stopped reading <#${id}>.`;
}

const hides = async (env, id) => Boolean(await env.DB.prepare("SELECT 1 AS x FROM gchat_hide WHERE channel_id = ?").bind(id).first());

// Switching it on also clears the lines already read, among the channel's last 100 messages.
async function setHide(env, c, on) {
  const id = c.channel_id;
  if (!on) {
    await env.DB.prepare("DELETE FROM gchat_hide WHERE channel_id = ?").bind(id).run();
    return `✅ RUIN Muster's update lines stay in <#${id}> from now on.`;
  }
  await env.DB.prepare("INSERT OR IGNORE INTO gchat_hide (channel_id) VALUES (?)").bind(id).run();
  try {
    const list = await new Discord(env, id).call("GET", `/channels/${id}/messages?limit=100`);
    await sweep(env, id, Array.isArray(list) ? readLines(env, list, c.last_id) : []);
  } catch (e) { return `⚠️ ${why(e)} Once it has that, the lines go by themselves.`; }
  return `✅ RUIN Muster's update lines are now deleted from <#${id}> within about a minute, once they're read. Other messages stay.`;
}
