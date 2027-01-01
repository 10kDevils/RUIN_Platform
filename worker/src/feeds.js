// The "Upcoming events" message on its own, in channels that don't get the
// event posts. /event upcoming, used in a channel by someone with Manage
// Server, has it posted there every few hours: a new one at the bottom, the
// one before it deleted. In between, the timer edits it as events and
// sign-ups change. When nothing is planned, no new one is posted.
//
// Its Sign up buttons open a pop-up, as everywhere. Events listed a line each
// link to their posts in the same server: the main channel's, or a mirrored
// channel's, if there is one.

import { Discord } from "./discord.js";
import { eventsGuild } from "./events.js";
import { syncTimeline, copiesIn } from "./timeline.js";
import { mirrorsOf, mayManage, badChannel, pickGuild, why, room, RETRY } from "./mirrors.js";

const now = () => Math.floor(Date.now() / 1000);
const MAX_FEEDS = 10;
export const HOURS = 6, MAX_HOURS = 168;

export const feedsOf = async (env) => (await env.DB.prepare("SELECT * FROM feeds ORDER BY t").all()).results;

// edit: after a sign-up, only bring the messages up to date (the timer posts).
// only: a single channel, tried even if it just failed (/event upcoming).
export async function syncFeeds(env, { only, edit } = {}) {
  const feeds = (await feedsOf(env)).filter((f) => !only || f.channel_id === only);
  if (!feeds.length) return;
  const main = await eventsGuild(env), mirrors = await mirrorsOf(env), t = now();
  for (const f of feeds) {
    if (!room(env)) return;
    if (!only && f.error && f.error_t > t - RETRY) continue;
    try {
      let from = env.EVENTS_CHANNEL_ID, ids = null;
      if (f.guild_id !== main) {
        // the mirror there that has the most to link to: one with every event, or this guild's
        const there = mirrors.filter((m) => m.guild_id === f.guild_id);
        const m = there.find((x) => !x.only_guild) || there.find((x) => x.only_guild === f.only_guild) || there[0];
        from = m ? m.channel_id : f.channel_id;
        ids = m ? await copiesIn(env, m.channel_id) : new Map();
      }
      const due = t >= f.next_t;
      if (edit) { await syncTimeline(env, new Discord(env, f.channel_id), { feed: { ...f, due: false, from, ids } }); continue; }
      await syncTimeline(env, new Discord(env, f.channel_id), { post: true, feed: { ...f, due, from, ids } });
      const step = f.hours * 3600;
      const next = due ? f.next_t + (Math.floor((t - f.next_t) / step) + 1) * step : f.next_t;
      if (due || f.error) await env.DB.prepare("UPDATE feeds SET next_t = ?, error = NULL, error_t = 0 WHERE channel_id = ?").bind(next, f.channel_id).run();
    } catch (e) {
      console.error(e);
      await env.DB.prepare("UPDATE feeds SET error = ?, error_t = ? WHERE channel_id = ?").bind(why(e), now(), f.channel_id).run();
    }
  }
}

// deps.feedNow(channelId): post in (or clear) the channel straight away.
export async function upcomingCommand(env, i, sub, deps) {
  if (!mayManage(i)) return "❌ Only members with Manage Server can have upcoming events posted to a channel.";
  const opt = (name) => (sub.options || []).find((o) => o.name === name)?.value;
  const channel = String(i.channel_id || (i.channel && i.channel.id) || "");
  const cur = await env.DB.prepare("SELECT * FROM feeds WHERE channel_id = ?").bind(channel).first();
  if (opt("stop")) {
    if (!cur) return "ℹ️ Upcoming events aren't posted to this channel on a schedule.";
    await env.DB.prepare("DELETE FROM feeds WHERE channel_id = ?").bind(channel).run();
    await deps.feedNow(channel);
    return "✅ Stopped, and the message is removed from this channel.";
  }
  if (channel === env.EVENTS_CHANNEL_ID || (await mirrorsOf(env)).some((m) => m.channel_id === channel)) return "ℹ️ This channel gets the event posts, and already keeps an upcoming events message below them. Run `/event upcoming` in another channel.";
  const bad = badChannel(env, i, "/event upcoming");
  if (bad) return bad;
  const g = await pickGuild(env, opt("guild"));
  if (g.error) return g.error;
  if (!cur && (await feedsOf(env)).length >= MAX_FEEDS) return `❌ Upcoming events are already posted to ${MAX_FEEDS} channels, the most RUIN Herald can keep up to date.`;
  const hours = Math.min(MAX_HOURS, Math.max(1, Math.floor(Number(opt("hours")) || HOURS)));
  await env.DB.prepare(
    "INSERT INTO feeds (channel_id, guild_id, only_guild, hours, next_t, by_id, t, error, error_t) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0) " +
    "ON CONFLICT(channel_id) DO UPDATE SET only_guild = excluded.only_guild, hours = excluded.hours, next_t = excluded.next_t, error = NULL, error_t = 0",
  ).bind(channel, String(i.guild_id), g.guild, hours, now(), String(i.member?.user?.id || ""), now()).run();
  await deps.feedNow(channel);
  const f = await env.DB.prepare("SELECT error, next_t FROM feeds WHERE channel_id = ?").bind(channel).first();
  if (f && f.error) return `⚠️ Set up, but Discord refused: ${f.error} I'll keep trying every 5 minutes.`;
  return `✅ ${g.guild ? `**${g.guild}**'s upcoming events` : "Upcoming events"} will be posted here every ${hours === 1 ? "hour" : `${hours} hours`}, replacing the one before. Next: <t:${f ? f.next_t : now() + hours * 3600}:t>.\nRun it again to change it, or with \`stop\` to end it.`;
}
