// RUIN Platform Worker
//   POST /ingest                 a scribe uploads its RUIN_MusterDB events
//   POST /admin/scribes          (admin) add a scribe, returns its token once
//   GET  /admin/scribes          (admin) list scribes
//   POST /admin/scribes/:id/revoke
//   GET  /health
// Cron: every minute, updates from guild chat (guildchat.js); every 5
// minutes: 15-minute reminders; posts and reminders taken
// down 2 hours after the start (weekly posts move on: weekly.js); and a retry
// for any Discord message that failed to update.

import { mergeEvent, cleanEvent, KEEP_AFTER } from "./merge.js";
import { Discord, eventMessage, reminderMessage } from "./discord.js";
import { SCHEMA } from "./schema.js";
import { interactions, registerCommands } from "./interactions.js";
import { applyRosters, syncRosters, fullNames } from "./rosters.js";
import { expireReplies } from "./replies.js";
import { syncScheduled, extrasFor, pendingForGame, markSeen, pendingIds, retireScheduled, deletedIds, pendingDeletes, pruneDeletes } from "./events.js";
import { POST_LIFE, retirePosts, dropStoppedSeries, waitsForPrevious, sweepReminders } from "./weekly.js";
import { appKey, appPage } from "./appdata.js";
import { syncInterest } from "./interest.js";
import { syncTimeline } from "./timeline.js";
import { readGuildChats, chatsOf } from "./guildchat.js";
import { syncFeeds, feedsOf } from "./feeds.js";
import { syncMirrors, sweepMirrors, mirrorsOf } from "./mirrors.js";
import { classIcons, uploadClassIcons } from "./classicons.js";
import { applyLinkClaims, withDiscord, discordRowsFor, inbox } from "./signups.js";

const VERSION = "0.1.41";
const REMIND_BEFORE = 15 * 60;
const MAX_EVENTS = 500;

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const now = () => Math.floor(Date.now() / 1000);

async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function randomToken() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return "rs_" + btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function bearer(req) {
  const h = req.headers.get("Authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
}
function safeEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function chunks(list, n) { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; }

// ---------------------------------------------------------------------------
// Ingest
// ---------------------------------------------------------------------------
// The Scribe waits at most a minute for an answer, and Discord can take
// longer than that when it slows the bot down (many posts edited at once,
// e.g. roster posts in a large org). So an upload is saved and answered at
// once, and Discord is brought up to date afterwards: the event posts in the
// background, the roster threads by the 5-minute timer. Whatever the background
// work doesn't finish, the timer catches up on (posts are compared by hash).
async function ingest(req, env, ctx) {
  const token = bearer(req);
  if (!token) return json({ error: "missing token" }, 401);
  const scribe = await env.DB.prepare("SELECT * FROM scribes WHERE token_hash = ? AND revoked = 0").bind(await sha256(token)).first();
  if (!scribe) return json({ error: "unknown or revoked token" }, 401);

  let body;
  try { body = await req.json(); } catch { return json({ error: "bad JSON" }, 400); }
  const snap = Math.floor(Number(body.snap));
  if (!snap || snap > now() + 300) return json({ error: "bad snap time" }, 400);
  if (!Array.isArray(body.events) || body.events.length > MAX_EVENTS) return json({ error: "events must be a list" }, 400);
  const r = await applySnapshot(env, scribe, snap, body.events, { seen: body.seen, defer: (p) => ctx.waitUntil(p.catch((e) => console.error(e))) });
  if (r.ignored) {
    if (Array.isArray(body.links)) { try { await applyLinkClaims(env, body.links); } catch (e) { console.error(e); } }
    return json({ ok: true, ignored: r.ignored });
  }
  if (Array.isArray(body.links)) {
    try { await applyLinkClaims(env, body.links); } catch (e) { console.error(e); }
  }
  let rosters = 0, rosterError;
  if (Array.isArray(body.rosters)) {
    rosters = body.rosters.length;
    try { await applyRosters(env, body.rosters); } catch (e) { console.error(e); rosterError = String(e); }
  }
  return json({ ok: true, events: r.events, dropped: r.dropped, changed: r.changed, discordErrors: rosterError ? 1 : 0, rosters });
}

// One source's full list of upcoming events, from a Scribe upload or a
// /event sync paste. Events it held before and no longer holds were deleted
// in game; the newest word among sources wins (merge.js).
export async function applySnapshot(env, scribe, snap, rawEvents, { defer, seen } = {}) {
  if (scribe.last_snap && snap <= scribe.last_snap) return { ignored: "not newer than the last upload" };
  const events = new Map();
  for (const raw of rawEvents.slice(0, MAX_EVENTS)) { const ev = cleanEvent(raw); if (ev) events.set(ev.id, ev); }

  const old = (await env.DB.prepare("SELECT event_id FROM copies WHERE scribe_id = ?").bind(scribe.id).all()).results.map((r) => r.event_id);
  const dropped = old.filter((id) => !events.has(id));
  // every source holds the whole org's events, so any upcoming event missing
  // from this list was deleted in game, even if this source never sent it before
  const live = (await env.DB.prepare("SELECT id FROM events WHERE alive = 1 AND at > ?").bind(now() - KEEP_AFTER).all()).results.map((r) => r.id);
  // Discord-made events count as in the game once a list from the game holds
  // them or Muster says it added them; before that, a list without one isn't
  // a deletion (the game just doesn't have it yet)
  await markSeen(env, [...events.keys(), ...(Array.isArray(seen) ? seen : [])]);
  const pending = await pendingIds(env);
  const missing = live.filter((id) => !events.has(id) && !dropped.includes(id) && !pending.has(id));

  const stmts = [];
  for (const id of dropped) {
    stmts.push(env.DB.prepare("DELETE FROM copies WHERE scribe_id = ? AND event_id = ?").bind(scribe.id, id));
    stmts.push(env.DB.prepare("INSERT OR REPLACE INTO removals (scribe_id, event_id, snap) VALUES (?, ?, ?)").bind(scribe.id, id, snap));
  }
  for (const id of missing) {
    stmts.push(env.DB.prepare("INSERT OR REPLACE INTO removals (scribe_id, event_id, snap) VALUES (?, ?, ?)").bind(scribe.id, id, snap));
  }
  for (const ev of events.values()) {
    stmts.push(env.DB.prepare("INSERT OR REPLACE INTO copies (scribe_id, event_id, snap, data) VALUES (?, ?, ?, ?)").bind(scribe.id, ev.id, snap, JSON.stringify(ev)));
    stmts.push(env.DB.prepare("DELETE FROM removals WHERE scribe_id = ? AND event_id = ?").bind(scribe.id, ev.id));
  }
  stmts.push(env.DB.prepare("UPDATE scribes SET last_snap = ?, last_seen = ? WHERE id = ?").bind(snap, now(), scribe.id));
  for (const part of chunks(stmts, 50)) await env.DB.batch(part);

  const affected = [...new Set([...old, ...missing, ...events.keys()])];
  const result = await remerge(env, affected);
  if (defer) {
    defer(syncDiscord(env, result.changed));
    return { events: events.size, dropped: dropped.length, changed: result.changed.length, discordErrors: 0 };
  }
  const errors = await syncDiscord(env, result.changed);
  return { events: events.size, dropped: dropped.length, changed: result.changed.length, discordErrors: errors.length };
}

// For the Scribe: Discord sign-ups to write into RUIN Muster's DiscordInbox.lua.
async function scribeInbox(req, env) {
  const token = bearer(req);
  const scribe = token && await env.DB.prepare("SELECT id FROM scribes WHERE token_hash = ? AND revoked = 0").bind(await sha256(token)).first();
  if (!scribe) return json({ error: "unknown or revoked token" }, 401);
  return json({ ...(await inbox(env, KEEP_AFTER)), ev: await pendingForGame(env, KEEP_AFTER), del: await pendingDeletes(env, KEEP_AFTER) });
}

// Recompute the merged record for these event ids; returns those that changed.
async function remerge(env, ids) {
  const changed = [];
  const deleted = await deletedIds(env);    // deleted from Discord: stays gone
  for (const part of chunks(ids, 50)) {
    const q = part.map(() => "?").join(",");
    const copies = (await env.DB.prepare(`SELECT event_id, snap, data FROM copies WHERE event_id IN (${q})`).bind(...part).all()).results;
    const removals = (await env.DB.prepare(`SELECT event_id, snap FROM removals WHERE event_id IN (${q})`).bind(...part).all()).results;
    const current = (await env.DB.prepare(`SELECT id, data, alive, at FROM events WHERE id IN (${q})`).bind(...part).all()).results;
    const cur = new Map(current.map((r) => [r.id, r]));

    for (const id of part) {
      const merged = deleted.has(id) ? null : mergeEvent(
        copies.filter((c) => c.event_id === id).map((c) => ({ snap: c.snap, ev: JSON.parse(c.data) })),
        removals.filter((r) => r.event_id === id).map((r) => r.snap),
      );
      const before = cur.get(id);
      if (merged) {
        const data = JSON.stringify(merged);
        if (before && before.alive && before.data === data) continue;
        await env.DB.prepare(
          "INSERT INTO events (id, data, at, alive, updated) VALUES (?, ?, ?, 1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, at = excluded.at, alive = 1, updated = excluded.updated",
        ).bind(id, data, merged.at, now()).run();
        changed.push(id);
      } else if (before && before.alive) {
        // gone from every scribe: pruned after it ended, or deleted in game (or from Discord)
        const ended = now() >= before.at + KEEP_AFTER - 600 && !deleted.has(id);
        await env.DB.prepare("UPDATE events SET alive = ?, updated = ? WHERE id = ?").bind(ended ? 1 : 0, now(), id).run();
        if (!ended) changed.push(id);
      }
    }
  }
  return { changed };
}

// ---------------------------------------------------------------------------
// Discord mirror
// ---------------------------------------------------------------------------
async function shownEvent(env, row) {
  const ev = await fullNames(env, withDiscord(JSON.parse(row.data), await discordRowsFor(env, row.id)));
  return { ...ev, ...(await extrasFor(env, row.id)), icons: await classIcons(env) };
}
function messageFor(row, ev) {
  return eventMessage(ev, { ended: now() >= row.at + KEEP_AFTER, picture: now() < row.at });
}

// The event's post, then its Discord event. What they show (whole names from
// every roster, Discord sign-ups, picture) is worked out once for both, and
// returned for the copies in other channels (mirrors.js).
async function syncOne(env, discord, row) {
  const ev = row.alive ? await shownEvent(env, row) : null;
  const messageId = await syncPost(env, discord, row, ev);
  // the matching Discord event; its problems never hold up the post
  try { await syncScheduled(env, { ...row, message_id: messageId }, ev); } catch (e) { console.error(e); }
  return { row, ev, messageId };
}

// Returns the post's message id (null once deleted).
async function syncPost(env, discord, row, ev) {
  if (!row.alive) {
    // deleted in game: its post and any reminder go too
    if (row.message_id) await discord.remove(row.message_id);
    const rem = await env.DB.prepare("SELECT message_id FROM reminders WHERE event_id = ?").bind(row.id).first();
    if (rem && rem.message_id) await discord.remove(rem.message_id);
    await env.DB.batch([
      env.DB.prepare("UPDATE events SET message_id = NULL, posted_hash = NULL WHERE id = ?").bind(row.id),
      env.DB.prepare("DELETE FROM reminders WHERE event_id = ?").bind(row.id),
    ]);
    return null;
  }
  const msg = messageFor(row, ev);
  const hash = await sha256(JSON.stringify(msg));
  if (row.message_id && row.posted_hash === hash) return row.message_id;
  // posts come down 2 hours after the start (weekly ones move on: weekly.js)
  if (!row.message_id && now() >= row.at + POST_LIFE) return null;
  if (row.message_id && now() >= row.at + POST_LIFE) return row.message_id;   // the timer takes it down
  // next week of a weekly event: no post of its own while this week's is up
  if (!row.message_id && await waitsForPrevious(env, ev)) return null;
  let id = row.message_id;
  if (id) {
    const r = await discord.edit(id, msg);
    if (r.missing) id = null;               // someone deleted the message: post it again
  }
  if (!id) id = (await discord.post(msg)).id;
  await env.DB.prepare("UPDATE events SET message_id = ?, posted_hash = ? WHERE id = ?").bind(id, hash, row.id).run();
  return id;
}

async function syncDiscord(realEnv, ids) {
  const env = counted(realEnv, CALLS_PER_RUN);
  const discord = new Discord(env);
  if (!discord.ready || !ids.length) return [];
  const errors = [], shown = [];
  for (const part of chunks(ids, 50)) {
    const rows = (await env.DB.prepare(`SELECT * FROM events WHERE id IN (${part.map(() => "?").join(",")})`).bind(...part).all()).results;
    rows.sort((a, b) => a.at - b.at);       // soonest first, so the channel reads in order
    for (const row of rows) {
      try { shown.push(await syncOne(env, discord, row)); } catch (e) { errors.push(String(e)); console.error(e); }
    }
  }
  try { await syncTimeline(env, discord); } catch (e) { console.error(e); }      // the timer catches up
  try { await syncMirrors(env, shown); } catch (e) { console.error(e); }
  try { await syncFeeds(env, { edit: true }); } catch (e) { console.error(e); }
  return errors;
}

// Cloudflare's free plan allows a Worker 50 outside calls a run. Event posts
// go first, roster threads get what's left, and the next run carries on.
const CALLS_PER_RUN = 45;
const FOR_ROSTERS = 8;              // of those, kept back from the copies in other channels

// An env whose Discord calls are counted; max is where the copies stop.
const counted = (env, max) => (env.discordCalls ? env : Object.create(env, { discordCalls: { value: { n: 0, max } } }));

// /event mirror: fill the channel it was used in, or empty it, straight away.
async function mirrorNow(realEnv, channel) {
  const env = counted(realEnv, CALLS_PER_RUN);
  await sweepMirrors(env);
  const rows = (await env.DB.prepare("SELECT * FROM events WHERE alive = 1 AND message_id IS NOT NULL AND at > ? ORDER BY at").bind(now() - POST_LIFE).all()).results;
  const shown = [];
  for (const row of rows) shown.push({ row, ev: await shownEvent(env, row), messageId: row.message_id });
  await syncMirrors(env, shown, { only: channel, post: true });
}

// 0.1.21 to 0.1.24 gave each event a thread. Those posts are taken down, to be
// posted again in full, and their threads emptied of the bot's message and
// closed (deleting a thread would take Manage Threads). Runs until none is left.
async function clearEventThreads(env, discord) {
  if (!(await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ethreads'").first())) return;
  for (const th of (await env.DB.prepare("SELECT * FROM ethreads").all()).results) {
    if (env.discordCalls.n >= CALLS_PER_RUN - 10) return;
    try {
      const opened = await discord.call("PATCH", `/channels/${th.thread_id}`, { archived: false });
      if (!opened.missing) {
        if (th.page_id) await discord.call("DELETE", `/channels/${th.thread_id}/messages/${th.page_id}`);
        await discord.call("PATCH", `/channels/${th.thread_id}`, { archived: true });
      }
      await discord.remove(th.thread_id);            // the post has the thread's id
      await env.DB.batch([
        env.DB.prepare("UPDATE events SET message_id = NULL, posted_hash = NULL WHERE message_id = ?").bind(th.thread_id),
        env.DB.prepare("DELETE FROM ethreads WHERE thread_id = ?").bind(th.thread_id),
      ]);
    } catch (e) { console.error(e); }
  }
  await env.DB.prepare("DELETE FROM settings WHERE k = 'ethread_error'").run();
}

// /event upcoming: the same for its one message.
async function feedNow(realEnv, channel) {
  const env = counted(realEnv, CALLS_PER_RUN);
  await sweepMirrors(env);
  await syncFeeds(env, { only: channel });
}

async function scheduled(realEnv) {
  const env = counted(realEnv, CALLS_PER_RUN - FOR_ROSTERS);
  try { await registerCommands(env); } catch (e) { console.error(e); }
  try { await expireReplies(env); } catch (e) { console.error(e); }
  try { await pruneDeletes(env, KEEP_AFTER); } catch (e) { console.error(e); }
  const discord = new Discord(env);
  if (!discord.ready) return;
  try { await uploadClassIcons(env); } catch (e) { console.error(e); }
  const t = now();
  // reminders
  const soon = (await env.DB.prepare("SELECT * FROM events WHERE alive = 1 AND reminded = 0 AND at > ? AND at <= ?").bind(t, t + REMIND_BEFORE).all()).results;
  for (const row of soon) {
    try {
      const posted = await discord.post(reminderMessage(await fullNames(env, withDiscord(JSON.parse(row.data), await discordRowsFor(env, row.id)))));
      await env.DB.batch([
        env.DB.prepare("UPDATE events SET reminded = 1 WHERE id = ?").bind(row.id),
        env.DB.prepare("INSERT OR REPLACE INTO reminders (event_id, message_id) VALUES (?, ?)").bind(row.id, posted.id || ""),
      ]);
    } catch (e) { console.error(e); }
  }
  // posts 2 hours past the start: taken down, or (weekly) moved on to next week
  try {
    await retirePosts(env, discord, { remerge });
    await sweepReminders(env, discord);
    const stopped = await dropStoppedSeries(env);
    if (stopped.length) await syncDiscord(env, stopped);
    await retireScheduled(env);
  } catch (e) { console.error(e); }
  try { await clearEventThreads(env, discord); } catch (e) { console.error(e); }
  // who clicked Interested since; the posts below then show them
  try { await syncInterest(env); } catch (e) { console.error(e); }
  // anything whose message is out of date: earlier failures, weeks moved on
  const live = (await env.DB.prepare("SELECT * FROM events WHERE alive = 1 AND at > ? ORDER BY at").bind(t - KEEP_AFTER - 86400).all()).results;
  const shown = [];
  for (const row of live) {
    if (env.discordCalls.n >= CALLS_PER_RUN - 5) break;    // the rest on the next run
    try { shown.push(await syncOne(env, discord, row)); } catch (e) { console.error(e); }
  }
  try { await syncTimeline(env, discord, { post: true }); } catch (e) { console.error(e); }
  // the copies in other channels
  try { await sweepMirrors(env); await syncMirrors(env, shown, { post: true }); } catch (e) { console.error(e); }
  // the upcoming events on their own, in channels that get them every few hours
  try { await syncFeeds(env); } catch (e) { console.error(e); }
  // roster threads: bring them up to date, drop guilds gone quiet
  try { await syncRosters(env, Math.max(0, Math.min(30, CALLS_PER_RUN - env.discordCalls.n))); } catch (e) { console.error(e); }
  // forget old events entirely after 30 days (their Discord messages stay)
  const cutoff = t - 30 * 86400;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM copies WHERE event_id IN (SELECT id FROM events WHERE at < ?)").bind(cutoff),
    env.DB.prepare("DELETE FROM removals WHERE event_id IN (SELECT id FROM events WHERE at < ?)").bind(cutoff),
    env.DB.prepare("DELETE FROM reminders WHERE event_id IN (SELECT id FROM events WHERE at < ?)").bind(cutoff),
    env.DB.prepare("DELETE FROM devents WHERE event_id IN (SELECT id FROM events WHERE at < ?)").bind(cutoff),
    env.DB.prepare("DELETE FROM sched WHERE event_id IN (SELECT id FROM events WHERE at < ?)").bind(cutoff),
    env.DB.prepare("DELETE FROM interest WHERE event_id IN (SELECT id FROM events WHERE at < ?)").bind(cutoff),
    env.DB.prepare("DELETE FROM interest_checks WHERE event_id IN (SELECT id FROM events WHERE at < ?)").bind(cutoff),
    env.DB.prepare("DELETE FROM images WHERE event_id IN (SELECT id FROM events WHERE at < ?)").bind(cutoff),
    env.DB.prepare("DELETE FROM rolled WHERE event_id IN (SELECT id FROM events WHERE at < ?)").bind(cutoff),
    env.DB.prepare("DELETE FROM events WHERE at < ?").bind(cutoff),
  ]);
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------
async function admin(req, env, path) {
  if (!env.ADMIN_SECRET || !safeEqual(bearer(req), env.ADMIN_SECRET)) return json({ error: "not allowed" }, 403);
  if (req.method === "GET" && path === "/admin/scribes") {
    const rows = (await env.DB.prepare("SELECT id, name, created, last_snap, last_seen, revoked FROM scribes ORDER BY id").all()).results;
    return json({ scribes: rows });
  }
  if (req.method === "POST" && path === "/admin/scribes") {
    const body = await req.json().catch(() => ({}));
    const name = String(body.name || "").trim().slice(0, 48);
    if (!name) return json({ error: "name required" }, 400);
    const token = randomToken();
    const r = await env.DB.prepare("INSERT INTO scribes (name, token_hash, created) VALUES (?, ?, ?)").bind(name, await sha256(token), now()).run();
    return json({ id: r.meta.last_row_id, name, token, note: "Shown once. Paste it into ruin-scribe setup." });
  }
  const m = path.match(/^\/admin\/scribes\/(\d+)\/revoke$/);
  if (req.method === "POST" && m) {
    await env.DB.prepare("UPDATE scribes SET revoked = 1 WHERE id = ?").bind(Number(m[1])).run();
    return json({ ok: true });
  }
  if (req.method === "POST" && path === "/admin/register-commands") {
    return json(await registerCommands(env, true));
  }
  if (req.method === "POST" && path === "/admin/resync") {
    const ids = (await env.DB.prepare("SELECT id FROM events WHERE alive = 1").all()).results.map((r) => r.id);
    await env.DB.prepare("UPDATE events SET posted_hash = NULL").run();
    return json({ ok: true, errors: await syncDiscord(env, ids) });
  }
  return json({ error: "not found" }, 404);
}

// Create the tables on first use, so a new database needs no setup step.
let schemaReady = null;
function ensureSchema(env) {
  if (!schemaReady) {
    schemaReady = env.DB.batch(SCHEMA.map((sql) => env.DB.prepare(sql))).catch((e) => { schemaReady = null; throw e; });
  }
  return schemaReady;
}

export default {
  async fetch(req, env, ctx) {
    await ensureSchema(env);
    const path = new URL(req.url).pathname.replace(/\/+$/, "") || "/";
    try {
      if (path === "/health") {
        const cmd = await env.DB.prepare("SELECT v FROM settings WHERE k = 'commands_v'").first();
        const se = await env.DB.prepare("SELECT v FROM settings WHERE k = 'sched_error'").first();
        let discordEvents = true;
        try { const e = se && JSON.parse(se.v); if (e) discordEvents = e.why; } catch { /* fine */ }
        // true, false (no channel set), or what's stopping the roster threads
        let rosters = Boolean(env.ROSTER_CHANNEL_ID);
        const re = rosters && await env.DB.prepare("SELECT v FROM settings WHERE k = 'roster_error'").first();
        if (re) { try { rosters = JSON.parse(re.v); } catch { /* fine */ } }
        // how many channels get copies of the events, or what's stopping one
        const all = await mirrorsOf(env), mirrors = all.find((m) => m.error)?.error || all.length;
        const feeds = await feedsOf(env), upcoming = feeds.find((f) => f.error)?.error || feeds.length;
        const chats = await chatsOf(env), guildChat = chats.find((c) => c.error)?.error || chats.length;
        return json({ ok: true, version: VERSION, herald: env.HERALD || "test", discord: new Discord(env).ready, commands: Boolean(cmd), interactions: Boolean(env.DISCORD_PUBLIC_KEY), rosters, mirrors, upcoming, guildChat, discordEvents, appKey: await appKey(env) });
      }
      if (path.startsWith("/app-data/") && req.method === "GET") return await appPage(env, path.slice(10));
      if (path === "/ingest" && req.method === "POST") return await ingest(req, env, ctx);
      if (path === "/discord-signups" && req.method === "GET") return await scribeInbox(req, env);
      if (path === "/interactions" && req.method === "POST") return await interactions(req, env, ctx, { origin: new URL(req.url).origin, applySnapshot, shownEvent, syncDiscord, remerge, mirrorNow: (channel) => mirrorNow(env, channel), feedNow: (channel) => feedNow(env, channel), keepAfter: KEEP_AFTER });
      if (path.startsWith("/admin/")) return await admin(req, env, path);
      return json({ error: "not found" }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: "server error" }, 500);
    }
  },
  async scheduled(event, realEnv, ctx) {
    const env = counted(realEnv, CALLS_PER_RUN - FOR_ROSTERS);
    const fifth = !event.scheduledTime || new Date(event.scheduledTime).getUTCMinutes() % 5 === 0;
    ctx.waitUntil(ensureSchema(env)
      .then(() => readGuildChats(env, { remerge, syncDiscord })).catch((e) => console.error(e))
      .then(() => (fifth ? scheduled(env) : null)));
  },
};
