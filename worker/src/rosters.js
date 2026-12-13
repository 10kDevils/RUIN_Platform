// Guild rosters in Discord: one post per guild in the roster channel
// (ROSTER_CHANNEL_ID), edited in place. Each member shows full name, class,
// level and when they were last online, most recently online first.
// Rosters come from Scribe uploads: RUIN Core shares every guild's roster
// with the org, and saves them where the Scribe can read them.

import { Discord, CLASS, plain } from "./discord.js";

const MAX_GUILDS = 60;
const MAX_MEMBERS = 1000;
const DESC_LIMIT = 3900;          // Discord allows 4096 per embed description
const STALE_DAYS = 14;            // a guild not heard from in this long has left the org (or stopped using RUIN)

const COLORS = [0xe6b862, 0x54b7d9, 0x9b7fd1, 0x5fbf6a, 0xd98c54, 0xc0392b];

export function cleanRoster(r) {
  if (!r || typeof r !== "object" || typeof r.guild !== "string" || !r.guild.trim()) return null;
  const t = Math.floor(Number(r.t));
  if (!t || !Array.isArray(r.members)) return null;
  const members = [];
  for (const m of r.members.slice(0, MAX_MEMBERS)) {
    if (!m || typeof m.n !== "string" || !m.n) continue;
    const level = Number(m.l);
    const hours = m.h === undefined || m.h === null ? null : Math.floor(Number(m.h));
    members.push({
      n: m.n.slice(0, 48),
      l: Number.isFinite(level) && level >= 0 && level <= 100 ? Math.floor(level) : 0,
      c: typeof m.c === "string" && /^[A-Z_]{3,16}$/.test(m.c) ? m.c : "",
      on: m.on === true,
      h: Number.isFinite(hours) && hours >= 0 ? hours : null,
    });
  }
  return { guild: r.guild.trim().slice(0, 48), t, members };
}

// When each member was last online, as a moment (to the hour, so posts don't
// change every upload just because time passed).
function lastSeen(roster, m) {
  if (m.on || m.h === null) return null;
  return Math.floor((roster.t - m.h * 3600) / 3600) * 3600;
}

export function sortMembers(roster) {
  return [...roster.members].sort((a, b) => {
    if (a.on !== b.on) return a.on ? -1 : 1;
    if (a.on) return a.n.localeCompare(b.n);
    const sa = lastSeen(roster, a), sb = lastSeen(roster, b);
    if (sa === null || sb === null) return sa === null ? (sb === null ? a.n.localeCompare(b.n) : 1) : -1;
    return sb - sa || a.n.localeCompare(b.n);
  });
}

function line(roster, m) {
  const cls = CLASS[m.c] || (m.c ? m.c[0] + m.c.slice(1).toLowerCase() : "?");
  const who = `**${plain(m.n)}** · ${cls} · ${m.l || "?"}`;
  if (m.on) return `🟢 ${who} · online`;
  const seen = lastSeen(roster, m);
  return `${who} · ${seen ? `<t:${seen}:R>` : "last online unknown"}`;
}

// The roster as one or more Discord messages (one embed each).
export function rosterMessages(roster, index = 0) {
  const members = sortMembers(roster);
  const online = members.filter((m) => m.on).length;
  const pages = [];
  let cur = [];
  let len = 0;
  for (const m of members) {
    const l = line(roster, m);
    if (len + l.length + 1 > DESC_LIMIT && cur.length) { pages.push(cur); cur = []; len = 0; }
    cur.push(l);
    len += l.length + 1;
  }
  if (cur.length || !pages.length) pages.push(cur);
  return pages.map((lines, i) => ({
    embeds: [{
      title: plain(roster.guild) + (pages.length > 1 ? ` (${i + 1}/${pages.length})` : ""),
      description: lines.join("\n") || "No members.",
      color: COLORS[index % COLORS.length],
      footer: { text: `${members.length} member${members.length === 1 ? "" : "s"} · ${online} online · roster as of` },
      timestamp: new Date(roster.t * 1000).toISOString(),
    }],
    allowed_mentions: { parse: [] },
  }));
}

const now = () => Math.floor(Date.now() / 1000);

async function sha(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}

// Keep the newest copy of each guild's roster. Returns how many changed.
export async function applyRosters(env, raw) {
  if (!Array.isArray(raw)) return 0;
  let changed = 0;
  for (const r of raw.slice(0, MAX_GUILDS)) {
    const roster = cleanRoster(r);
    if (!roster || roster.t > now() + 300) continue;
    const cur = await env.DB.prepare("SELECT t FROM rosters WHERE guild = ?").bind(roster.guild).first();
    if (cur && cur.t >= roster.t) continue;
    await env.DB.prepare("INSERT OR REPLACE INTO rosters (guild, t, data, updated) VALUES (?, ?, ?, ?)")
      .bind(roster.guild, roster.t, JSON.stringify(roster), now()).run();
    changed++;
  }
  return changed;
}

// Make the roster channel match: edit posts in place; if the guilds or the
// number of posts changed, repost them all so they stay in order.
export async function syncRosters(env) {
  const discord = new Discord(env, env.ROSTER_CHANNEL_ID || "");
  if (!discord.ready) return { skipped: "no roster channel" };
  await env.DB.prepare("DELETE FROM rosters WHERE t < ?").bind(now() - STALE_DAYS * 86400).run();
  const rows = (await env.DB.prepare("SELECT guild, data FROM rosters").all()).results
    .sort((a, b) => a.guild.toLowerCase().localeCompare(b.guild.toLowerCase()));
  const want = [];
  rows.forEach((row, i) => {
    for (const msg of rosterMessages(JSON.parse(row.data), i)) want.push({ guild: row.guild, msg });
  });
  for (const w of want) w.hash = await sha(JSON.stringify(w.msg));

  const saved = await env.DB.prepare("SELECT v FROM settings WHERE k = 'roster_layout'").first();
  let layout = [];
  try { layout = saved ? JSON.parse(saved.v) : []; } catch { layout = []; }
  const sameShape = layout.length === want.length && layout.every((l, i) => l.guild === want[i].guild && l.channel === discord.channel);

  let edited = 0, posted = 0;
  const out = [];
  if (sameShape) {
    for (let i = 0; i < want.length; i++) {
      if (layout[i].hash === want[i].hash) { out.push(layout[i]); continue; }
      const r = await discord.edit(layout[i].id, want[i].msg);
      if (r.missing) return repostAll();             // someone deleted a post: start over in order
      out.push({ guild: want[i].guild, id: layout[i].id, hash: want[i].hash, channel: discord.channel });
      edited++;
    }
    await save(out);
    return { edited, posted };
  }
  return repostAll();

  async function repostAll() {
    for (const l of layout) {
      if (l.channel === discord.channel) { try { await discord.remove(l.id); } catch (e) { console.error(e); } }
    }
    const fresh = [];
    for (const w of want) {
      const r = await discord.post(w.msg);
      fresh.push({ guild: w.guild, id: r.id, hash: w.hash, channel: discord.channel });
      posted++;
    }
    await save(fresh);
    return { edited, posted, reposted: true };
  }
  async function save(list) {
    await env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES ('roster_layout', ?)").bind(JSON.stringify(list)).run();
  }
}

// Full character names from the guild rosters. Muster saves a sign-up with
// the name the game gave at that moment, which on WoW Forever is only the
// first word ("Asterion") until RUIN has read the guild roster; the roster
// has the whole name ("Asterion Sumarr"). Adds fn to sign-ups (and byFull to
// the event) when exactly one member of that guild matches.
const bare = (n) => String(n || "").split("-")[0].trim();
export async function fullNames(env, ev) {
  const signups = Object.values(ev.signups || {});
  const guilds = [...new Set([ev.gu, ...signups.map((s) => s.gu)].filter((g) => typeof g === "string" && g))];
  if (!guilds.length) return ev;
  const rows = (await env.DB.prepare(`SELECT guild, data FROM rosters WHERE guild IN (${guilds.map(() => "?").join(",")})`).bind(...guilds).all()).results;
  const names = {};
  for (const r of rows) {
    try { names[r.guild] = JSON.parse(r.data).members.map((m) => bare(m.n)); } catch { /* skip */ }
  }
  const full = (n, gu) => {
    const short = bare(n);
    if (!short || !names[gu]) return null;
    const lower = short.toLowerCase();
    const hits = names[gu].filter((m) => m.toLowerCase() === lower || m.toLowerCase().startsWith(lower + " "));
    return hits.length === 1 && hits[0] !== short ? hits[0] : null;
  };
  const out = { ...ev, signups: {} };
  for (const [g, s] of Object.entries(ev.signups || {})) {
    const fn = s && full(s.n, s.gu);
    out.signups[g] = fn ? { ...s, fn } : s;
  }
  const byFull = full(ev.by, ev.gu);
  if (byFull) out.byFull = byFull;
  return out;
}
