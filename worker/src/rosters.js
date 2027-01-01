// Guild rosters in Discord: a thread per guild in the roster channel
// (ROSTER_CHANNEL_ID). The channel itself holds one line per guild (how
// many members, how many online) with the guild's thread on it; the roster is
// one message in the thread, edited in place: full name, class, level and when
// they were last online, most recently online first. A guild too big for one
// message shows who's online there and has everyone in an attached file.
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
      g: typeof m.g === "string" && /^Player-\d+-[0-9A-Fa-f]+$/.test(m.g) ? m.g.slice(0, 32) : undefined,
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

const className = (m) => CLASS[m.c] || (m.c ? m.c[0] + m.c.slice(1).toLowerCase() : "Unknown");

function line(roster, m) {
  const who = `**${plain(m.n)}** · ${className(m)} · ${m.l || "?"}`;
  if (m.on) return `🟢 ${who} · online`;
  const seen = lastSeen(roster, m);
  return `${who} · ${seen ? `<t:${seen}:R>` : "last online unknown"}`;
}

// The whole roster as a text file, in columns (Discord shows a text file's
// contents in the message, and opens it in full on a click).
function rosterFile(roster, members) {
  const rows = members.map((m) => {
    const seen = lastSeen(roster, m);
    return [String(m.n).split("-")[0], className(m), String(m.l || "?"), m.on ? "online" : seen ? new Date(seen * 1000).toISOString().slice(0, 10) : "unknown"];
  });
  rows.unshift(["Name", "Class", "Level", "Last online"]);
  const wide = [0, 1, 2].map((c) => Math.max(...rows.map((r) => [...r[c]].length)) + 2);
  const text = rows.map((r) => r.map((v, c) => (c < 3 ? v + " ".repeat(wide[c] - [...v].length) : v)).join("")).join("\n") + "\n";
  const slug = roster.guild.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "guild";
  return { name: `${slug}-roster.txt`, text };
}

// Who's online, a line per class: "**Druid (2)** Brain Kills 56, Dewm Gir 57".
// If even that is too long, the lowest levels are left to the file.
function onlineByClass(online) {
  const names = (list) => list.map((m) => `${plain(String(m.n).split("-")[0])} ${m.l || "?"}`);
  let kept = [...online].sort((a, b) => b.l - a.l || a.n.localeCompare(b.n));
  for (;;) {
    const by = new Map();
    for (const m of online) by.set(className(m), { total: (by.get(className(m))?.total || 0) + 1, list: [] });
    for (const m of kept) by.get(className(m)).list.push(m);
    const text = [...by.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([cls, { total, list }]) => {
      const more = total - list.length;
      list.sort((a, b) => a.n.localeCompare(b.n));
      return `**${cls} (${total})** ${[...names(list), ...(more ? [`+${more} more`] : [])].join(", ")}`;
    }).join("\n");
    if (text.length <= DESC_LIMIT - 200) return text;
    kept = kept.slice(0, Math.floor(kept.length * 0.95));
  }
}

// The roster as one Discord message. A guild small enough is listed whole.
// Discord allows 4096 characters, about 60 members, so for a bigger one the
// message lists who's online and everyone is in the attached file.
// The guild's name and counts are in the channel's line (rosterHead), which
// Discord shows again at the top of the thread, so they aren't repeated here.
export function rosterMessage(roster, index = 0) {
  const members = sortMembers(roster);
  const whole = members.map((m) => line(roster, m)).join("\n");
  const fits = whole.length <= DESC_LIMIT;
  const msg = {
    content: fits ? "Full roster" : "Who's online, and the full roster as a file",
    embeds: [{
      description: fits ? whole || "No members." : onlineByClass(members.filter((m) => m.on)) || "Nobody was online.",
      color: COLORS[index % COLORS.length],
      footer: { text: "Roster as of" },
      timestamp: new Date(roster.t * 1000).toISOString(),
    }],
    allowed_mentions: { parse: [] },
  };
  return { msg, file: fits ? null : rosterFile(roster, members) };
}

// The same message for when the bot isn't allowed to attach files.
const withoutFile = (msg) => ({ ...msg, content: "Who's online (to attach the full roster, RUIN Herald needs Attach Files here)" });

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

// The guild's line in the channel, which its thread hangs from.
export function rosterHead(roster) {
  const n = roster.members.length, online = roster.members.filter((m) => m.on).length;
  return {
    content: `**${plain(roster.guild)}** · ${n} member${n === 1 ? "" : "s"} · ${online} online · updated <t:${roster.t}:R>`,
    embeds: [],
    allowed_mentions: { parse: [] },
  };
}

const threadName = (guild) => guild.replace(/\s+/g, " ").trim().slice(0, 100) || "Roster";
const KEEP_OPEN = 10080;          // minutes without a message before Discord tucks a thread away (7 days, its longest)
// Discord calls per run. Cloudflare's free plan allows a Worker 50 a run, and
// a guild takes 2 when it changes, 3 when it's new; what's left waits for the
// next run, 5 minutes later, guilds updated longest ago first.
const CALLS_PER_RUN = 30;
class OutOfCalls extends Error {}

async function setting(env, k) {
  const row = await env.DB.prepare("SELECT v FROM settings WHERE k = ?").bind(k).first();
  try { return row ? JSON.parse(row.v) : null; } catch { return null; }
}
const put = (env, k, v) => env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES (?, ?)").bind(k, JSON.stringify(v)).run();

// Bring the roster channel up to date. What's in Discord is kept in the
// setting 'roster_threads' and saved after every call, so a run that stops
// halfway is picked up where it left off and nothing is posted twice:
//   { channel, guilds: { <guild>: { id, hash, thread, at, pages: [{ id, hash }] } } }
// id is the guild's post in the channel; its thread has the same id.
export async function syncRosters(env, calls = CALLS_PER_RUN) {
  const channel = env.ROSTER_CHANNEL_ID || "";
  const discord = new Discord(env, channel);
  if (!discord.ready) return { skipped: "no roster channel" };
  await env.DB.prepare("DELETE FROM rosters WHERE t < ?").bind(now() - STALE_DAYS * 86400).run();
  const rows = (await env.DB.prepare("SELECT guild, data FROM rosters").all()).results
    .sort((a, b) => a.guild.toLowerCase().localeCompare(b.guild.toLowerCase()));

  let state = await setting(env, "roster_threads");
  if (!state || state.channel !== channel) state = { channel, guilds: {} };
  const save = () => put(env, "roster_threads", state);
  const call = (method, path, body, file) => {
    if (calls-- <= 0) throw new OutOfCalls();
    return discord.call(method, path, body, file);
  };
  const inThread = (g, id) => `/channels/${g.id}/messages${id ? "/" + id : ""}`;
  const inChannel = (id) => `/channels/${channel}/messages${id ? "/" + id : ""}`;

  // Edit a message in a guild's thread. Discord refuses edits in a thread it
  // has tucked away for being quiet, so that one is opened again first.
  async function editPage(g, id, msg, file) {
    try { return await call("PATCH", inThread(g, id), msg, file); } catch (e) {
      if (!/\b50083\b/.test(String(e))) throw e;
      const r = await call("PATCH", `/channels/${g.id}`, { archived: false });
      return r.missing ? r : call("PATCH", inThread(g, id), msg, file);
    }
  }

  // Take a guild's post and roster down. The bot can't delete a thread (that
  // takes Manage Threads, a right over everyone's), so it's emptied and closed.
  async function takeDown(name) {
    const g = state.guilds[name];
    while (g.pages.length) {
      await call("DELETE", inThread(g, g.pages[g.pages.length - 1].id));
      g.pages.pop();
      await save();
    }
    if (g.thread) { await call("PATCH", `/channels/${g.id}`, { archived: true }); g.thread = false; await save(); }
    await call("DELETE", inChannel(g.id));
    delete state.guilds[name];
    await save();
  }

  let noFiles = false;                  // the bot may not attach files in the roster channel
  async function syncGuild(roster, index) {
    const name = roster.guild;
    const head = rosterHead(roster), headHash = await sha(JSON.stringify(head));
    let g = state.guilds[name];
    if (g && g.hash !== headHash) {
      const r = await call("PATCH", inChannel(g.id), head);
      if (r.missing) { await takeDown(name); g = null; }       // someone deleted the post: start this guild over
      else { g.hash = headHash; await save(); }
    }
    if (!g) {
      const r = await call("POST", inChannel(), head);
      g = state.guilds[name] = { id: r.id, hash: headHash, thread: false, at: 0, pages: [] };
      await save();
    }
    if (!g.thread) {
      await call("POST", inChannel(g.id) + "/threads", { name: threadName(name), auto_archive_duration: KEEP_OPEN });
      g.thread = true;
      await save();
    }
    const { msg, file } = rosterMessage(roster, index);
    const place = async (m, f) => {
      const hash = await sha(JSON.stringify([m, f || null]));
      if (g.pages[0] && g.pages[0].hash === hash) return true;
      const r = g.pages[0] ? await editPage(g, g.pages[0].id, m, f) : await call("POST", inThread(g), m, f);
      // the message or the whole thread was deleted: put the guild up again on the next pass
      if (r.missing) { await takeDown(name); return false; }
      if (g.pages[0]) g.pages[0].hash = hash; else g.pages.push({ id: r.id, hash });
      if (f) g.pages[0].file = true; else if (f === null) delete g.pages[0].file;
      await save();
      return true;
    };
    let up;
    if (file && !noFiles) {
      try { up = await place(msg, file); } catch (e) {
        if (!/\b403\b/.test(String(e))) throw e;
        noFiles = true;                 // or nothing may be sent here at all: the next try tells
      }
    }
    if (up === undefined) {
      // naming attachments at all, even to take one off, may need Attach Files, so
      // that's only done when there is one (null takes it off)
      up = await place(file ? withoutFile(msg) : msg, !file && g.pages[0] && g.pages[0].file ? null : undefined);
    }
    if (!up) return false;
    // messages from when a roster was spread over several
    while (g.pages.length > 1) {
      await call("DELETE", inThread(g, g.pages[g.pages.length - 1].id));
      g.pages.pop();
      await save();
    }
    g.at = now();
    await save();
    return true;
  }

  let firstError = null, done = 0;
  try {
    const names = new Set(rows.map((r) => r.guild));
    for (const name of Object.keys(state.guilds)) if (!names.has(name)) await takeDown(name);
    const order = rows.map((row, index) => ({ row, index, at: (state.guilds[row.guild] || {}).at || 0 }))
      .sort((a, b) => a.at - b.at || a.index - b.index);
    for (const o of order) {
      const roster = JSON.parse(o.row.data);
      try {
        if (!(await syncGuild(roster, o.index))) await syncGuild(roster, o.index);
        done++;
      } catch (e) {
        if (e instanceof OutOfCalls) throw e;
        console.error(e);
        firstError = firstError || e;
        if (/\b403\b/.test(String(e))) break;       // the others would fail the same way
      }
    }
    // the posts from before threads, once every guild has its thread
    if (!firstError) {
      const old = await setting(env, "roster_layout");
      while (old && old.length) {
        if (old[0].channel === channel) await call("DELETE", inChannel(old[0].id));
        old.shift();
        await put(env, "roster_layout", old);
      }
      if (old) await env.DB.prepare("DELETE FROM settings WHERE k = 'roster_layout'").run();
    }
  } catch (e) {
    if (!(e instanceof OutOfCalls)) throw e;
  }
  if (firstError) {
    const text = String(firstError.message || firstError);
    await put(env, "roster_error", /\b403\b/.test(text)
      ? `RUIN Herald needs View Channel, Send Messages, Create Public Threads and Send Messages in Threads in the roster channel. (Discord refused: ${text.slice(0, 200)})`
      : text.slice(0, 300));
  } else if (noFiles) {
    await put(env, "roster_error", "RUIN Herald needs Attach Files in the roster channel to show the whole roster of a big guild.");
  } else if (done) await env.DB.prepare("DELETE FROM settings WHERE k = 'roster_error'").run();
  return { guilds: done, of: rows.length, more: calls < 0 };
}

// Whole character names from the org's guild rosters. Muster saves a
// sign-up with the name the game gave at that moment, which on WoW Forever is
// only the first word ("Asterion") until RUIN has read the guild roster. The
// rosters carry every member's whole name and character ID, org-wide, so:
//   1. by character ID: sign-ups are keyed by it, events carry the poster's
//      (bg): an exact match in any guild of the org;
//   2. only for rosters from older RUIN versions (no IDs): by first name
//      within the member's guild, and only when exactly one member matches.
const bare = (n) => String(n || "").split("-")[0].trim();
export async function fullNames(env, ev) {
  const rows = (await env.DB.prepare("SELECT guild, data FROM rosters").all()).results;
  const byId = new Map();
  const byGuild = {};
  for (const r of rows) {
    let members;
    try { members = JSON.parse(r.data).members; } catch { continue; }
    byGuild[r.guild] = members.map((m) => bare(m.n));
    for (const m of members) if (m.g) byId.set(m.g, bare(m.n));
  }
  const byName = (n, gu) => {
    const short = bare(n);
    if (!short || !byGuild[gu]) return null;
    const lower = short.toLowerCase();
    const hits = byGuild[gu].filter((m) => m.toLowerCase() === lower || m.toLowerCase().startsWith(lower + " "));
    return hits.length === 1 ? hits[0] : null;
  };
  const whole = (guid, n, gu) => {
    const name = (guid && byId.get(guid)) || byName(n, gu);
    return name && name !== bare(n) ? name : null;
  };
  const out = { ...ev, signups: {} };
  for (const [g, s] of Object.entries(ev.signups || {})) {
    const fn = s && whole(g, s.n, s.gu);
    out.signups[g] = fn ? { ...s, fn } : s;
  }
  const byFull = whole(ev.bg, ev.by, ev.gu);
  if (byFull) out.byFull = byFull;
  return out;
}
