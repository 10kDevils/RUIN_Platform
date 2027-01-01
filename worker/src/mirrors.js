// Copies of the event posts in other channels, in this server or another one
// the bot is in. /event mirror, run in a channel by someone with Manage
// Server, starts, changes or stops it. A mirror gets every event or one
// guild's, and its own "Upcoming events" message linking to its copies.
//
// Sign-ups belong to the event, not the post, so the buttons on every copy
// feed the same list and each change reaches them all. The main channel
// (EVENTS_CHANNEL_ID) always goes first; reminders and Discord events are
// made for it alone. An event has a copy exactly while it has its main post.
//
// Tables: mirrors (one row per channel), mposts (one row per copy; a row with
// no message_id is a claim by a run that is posting it right now, so two
// uploads at once can't post it twice).

import { Discord, eventMessage } from "./discord.js";
import { eventsGuild } from "./events.js";
import { POST_LIFE } from "./weekly.js";
import { syncTimeline } from "./timeline.js";

const now = () => Math.floor(Date.now() / 1000);
const MAX_MIRRORS = 10;              // each is one more message to update per event
const CLAIM = 120;                   // seconds before an unfinished claim is taken over
export const RETRY = 4 * 60;                // a channel that refused is tried again on the next run of the timer
const MANAGE_GUILD = 1n << 5n, ADMINISTRATOR = 1n << 3n;
const NEEDS = [[10n, "View Channel"], [11n, "Send Messages"], [14n, "Embed Links"]];

async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const mirrorsOf = async (env) => (await env.DB.prepare("SELECT * FROM mirrors ORDER BY t").all()).results;
export const wants = (mirror, ev) => !mirror.only_guild || String(ev.gu || "").toLowerCase() === mirror.only_guild.toLowerCase();

export const room = (env) => !env.discordCalls || env.discordCalls.n < env.discordCalls.max;

// Bring the copies of these events up to date.
// shown: [{ row, ev, messageId }] as just synced in the main channel.
// opts.only: a single mirror's channel; opts.post: may post or move the
// mirrors' "Upcoming events" (the timer and /event mirror).
export async function syncMirrors(env, shown, { only, post = false } = {}) {
  const mirrors = (await mirrorsOf(env)).filter((m) => !only || m.channel_id === only);
  if (!mirrors.length) return;
  const posts = (await env.DB.prepare("SELECT * FROM mposts").all()).results;
  const t = now(), main = await eventsGuild(env);
  for (const m of mirrors) {
    if (!only && m.error && m.error_t > t - RETRY) continue;
    const discord = new Discord(env, m.channel_id);
    try {
      for (const { row, ev, messageId } of shown) {
        if (!room(env)) return;
        const cur = posts.find((p) => p.channel_id === m.channel_id && p.event_id === row.id);
        if (ev && messageId && t < row.at + POST_LIFE && wants(m, ev)) await copy(env, discord, m, row.id, cur, eventMessage(ev, { picture: m.guild_id === main && t < row.at }));
        else if (cur) await uncopy(env, cur);
      }
      if (!room(env)) return;
      await syncTimeline(env, discord, { post, mirror: m });
      if (m.error) await env.DB.prepare("UPDATE mirrors SET error = NULL, error_t = 0 WHERE channel_id = ?").bind(m.channel_id).run();
    } catch (e) {
      console.error(e);
      await env.DB.prepare("UPDATE mirrors SET error = ?, error_t = ? WHERE channel_id = ?").bind(why(e), now(), m.channel_id).run();
    }
  }
}

export function why(e) {
  const s = String(e.message || e);
  if (/\b403\b/.test(s)) return "RUIN Herald needs View Channel, Send Messages and Embed Links in that channel.";
  return s.slice(0, 200);
}

async function copy(env, discord, m, eventId, cur, msg) {
  const hash = await sha256(JSON.stringify(msg));
  if (cur && cur.message_id) {
    if (cur.hash === hash) return;
    const r = await discord.edit(cur.message_id, msg);
    if (!r.missing) {
      await env.DB.prepare("UPDATE mposts SET hash = ? WHERE channel_id = ? AND event_id = ?").bind(hash, m.channel_id, eventId).run();
      return;
    }
    // deleted by hand: posted again below
    await env.DB.prepare("DELETE FROM mposts WHERE channel_id = ? AND event_id = ? AND message_id = ?").bind(m.channel_id, eventId, cur.message_id).run();
  }
  const claim = await env.DB.prepare(
    "INSERT INTO mposts (channel_id, event_id, message_id, hash, t) VALUES (?, ?, NULL, NULL, ?) ON CONFLICT(channel_id, event_id) DO UPDATE SET t = excluded.t WHERE message_id IS NULL AND t < ?",
  ).bind(m.channel_id, eventId, now(), now() - CLAIM).run();
  if (!claim.meta.changes) return;                       // another run is on it
  try {
    const r = await discord.post(msg);
    if (!r.id) throw new Error("The mirrored channel no longer exists.");
    await env.DB.prepare("UPDATE mposts SET message_id = ?, hash = ? WHERE channel_id = ? AND event_id = ?").bind(r.id, hash, m.channel_id, eventId).run();
  } catch (e) {
    await env.DB.prepare("DELETE FROM mposts WHERE channel_id = ? AND event_id = ? AND message_id IS NULL").bind(m.channel_id, eventId).run();
    throw e;
  }
}

async function uncopy(env, p) {
  if (p.message_id) await new Discord(env, p.channel_id).remove(p.message_id);
  await env.DB.prepare("DELETE FROM mposts WHERE channel_id = ? AND event_id = ?").bind(p.channel_id, p.event_id).run();
}

// What's left of mirrors and feeds that were stopped, and copies of events that are gone.
export async function sweepMirrors(env) {
  const left = (await env.DB.prepare(
    "SELECT p.* FROM mposts p LEFT JOIN mirrors m ON m.channel_id = p.channel_id LEFT JOIN events e ON e.id = p.event_id WHERE m.channel_id IS NULL OR e.id IS NULL OR e.alive = 0 OR e.at <= ?",
  ).bind(now() - POST_LIFE).all()).results;
  const lists = (await env.DB.prepare("SELECT k, v FROM settings WHERE k LIKE 'timeline:%' AND substr(k, 10) NOT IN (SELECT channel_id FROM mirrors UNION SELECT channel_id FROM feeds)").all()).results;
  const forget = (e) => /\b403\b/.test(String(e));       // the bot was shut out of that channel: nothing more it can do
  for (const p of left) {
    if (!room(env)) return;
    try { await uncopy(env, p); } catch (e) {
      console.error(e);
      if (forget(e)) await env.DB.prepare("DELETE FROM mposts WHERE channel_id = ? AND event_id = ?").bind(p.channel_id, p.event_id).run();
    }
  }
  for (const l of lists) {
    if (!room(env)) return;
    try {
      const st = JSON.parse(l.v), discord = new Discord(env, l.k.slice(9));
      for (const id of [st.old, st.id]) if (id) await discord.remove(id);
    } catch (e) { console.error(e); if (!forget(e)) continue; }
    await env.DB.prepare("DELETE FROM settings WHERE k = ?").bind(l.k).run();
  }
}

// ---------------------------------------------------------------------------
// /event mirror
// ---------------------------------------------------------------------------
export async function knownGuilds(env) {
  const rows = (await env.DB.prepare("SELECT guild AS g FROM rosters UNION SELECT DISTINCT json_extract(data, '$.gu') AS g FROM events WHERE alive = 1").all()).results;
  const by = new Map();
  for (const r of rows) if (r.g && !by.has(r.g.toLowerCase())) by.set(r.g.toLowerCase(), r.g);
  return [...by.values()].sort((a, b) => a.localeCompare(b));
}

// Shared with /event upcoming (feeds.js).
export function mayManage(i) {
  try { return Boolean(BigInt((i.member && i.member.permissions) || "0") & (MANAGE_GUILD | ADMINISTRATOR)); } catch { return false; }
}
// why this channel can't be used, or null
export function badChannel(env, i, command) {
  if (String(i.channel_id) === env.ROSTER_CHANNEL_ID) return `❌ This is the roster channel. Run \`${command}\` in another channel.`;
  if (i.channel && ![undefined, 0, 5].includes(i.channel.type)) return "❌ This only works in an ordinary text channel.";
  if (i.app_permissions === undefined) return null;
  const mine = BigInt(i.app_permissions);
  const missing = mine & ADMINISTRATOR ? [] : NEEDS.filter(([bit]) => !(mine & (1n << bit))).map(([, name]) => name);
  return missing.length ? `❌ RUIN Herald needs ${missing.join(", ")} in this channel first. Then run this again.` : null;
}
// the guild typed, as RUIN spells it ("" for none)
export async function pickGuild(env, typed) {
  const want = String(typed || "").trim();
  if (!want) return { guild: "" };
  const hit = (await knownGuilds(env)).find((g) => g.toLowerCase() === want.toLowerCase());
  return hit ? { guild: hit } : { error: `❌ No guild called "${want.replace(/[*_~`|<>@]/g, "").slice(0, 48)}" in RUIN's rosters or events. Pick one from the list as you type.` };
}

// deps.mirrorNow(channelId): fill (or empty) the channel straight away.
export async function mirrorCommand(env, i, sub, deps) {
  if (!mayManage(i)) return "❌ Only members with Manage Server can mirror events to a channel.";
  const opt = (name) => (sub.options || []).find((o) => o.name === name)?.value;
  const channel = String(i.channel_id || (i.channel && i.channel.id) || "");
  const cur = await env.DB.prepare("SELECT * FROM mirrors WHERE channel_id = ?").bind(channel).first();

  if (opt("stop")) {
    if (!cur) return "ℹ️ Events aren't mirrored to this channel.";
    await env.DB.prepare("DELETE FROM mirrors WHERE channel_id = ?").bind(channel).run();
    await deps.mirrorNow(channel);
    return "✅ Stopped. The copies in this channel are being removed; the events themselves aren't touched.";
  }
  if (!channel || channel === env.EVENTS_CHANNEL_ID) return "ℹ️ This is the main events channel, so the events are already here. Run `/event mirror` in the channel that should get the copies.";
  const bad = badChannel(env, i, "/event mirror");
  if (bad) return bad;
  const g = await pickGuild(env, opt("guild"));
  if (g.error) return g.error;
  const guild = g.guild;
  if (!cur && (await mirrorsOf(env)).length >= MAX_MIRRORS) return `❌ Events are already mirrored to ${MAX_MIRRORS} channels, the most RUIN Herald can keep up to date.`;
  const role = opt("role") ? String(opt("role")) : "";
  await env.DB.prepare(
    "INSERT INTO mirrors (channel_id, guild_id, only_guild, role_id, by_id, t, error, error_t) VALUES (?, ?, ?, ?, ?, ?, NULL, 0) " +
    "ON CONFLICT(channel_id) DO UPDATE SET only_guild = excluded.only_guild, role_id = excluded.role_id, error = NULL, error_t = 0",
  ).bind(channel, String(i.guild_id), guild, role, String(i.member?.user?.id || ""), now()).run();
  await env.DB.prepare("DELETE FROM feeds WHERE channel_id = ?").bind(channel).run();      // a mirror has its own upcoming events
  await deps.mirrorNow(channel);
  const m = await env.DB.prepare("SELECT error FROM mirrors WHERE channel_id = ?").bind(channel).first();
  if (m && m.error) return `⚠️ Set up, but Discord refused: ${m.error} I'll keep trying every 5 minutes.`;
  const main = await eventsGuild(env);
  const who = role ? `Members with <@&${role}>, or the usual sign-up role,` : main && main !== String(i.guild_id) ? "Members with this server's role named as RUIN's sign-up role (set `role` to pick another)" : "Members with the usual sign-up role";
  return `✅ ${guild ? `**${guild}**'s events are` : "Every event is"} mirrored to this channel. ${who} can sign up here, and sign-ups are shared with every copy.\nRun it again to change it, or with \`stop\` to end it.`;
}
