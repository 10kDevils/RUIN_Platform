// One message in the events channel listing every upcoming event, soonest
// first, each linked to its post. It's edited in place as events and sign-ups
// change, and drops an event when it starts. When a new event is posted below
// it, the timer posts it again at the bottom, where the channel opens.
//
// Setting 'timeline': { channel, id, hash, old } (old: an earlier copy that
// still has to be deleted).

import { plain } from "./discord.js";
import { eventsGuild } from "./events.js";
import { withDiscord } from "./signups.js";

const now = () => Math.floor(Date.now() / 1000);
const LIMIT = 3900;                // Discord allows 4096 characters in an embed's description

// events: [{ id, title, kind, size, at, signups, message_id }], soonest first
export function timelineMessage(events, guild, channel) {
  const entries = events.map((ev) => {
    const title = plain(ev.title).replace(/[[\]]/g, "\\$&");
    const name = ev.message_id && guild ? `[${title}](https://discord.com/channels/${guild}/${channel}/${ev.message_id})` : title;
    const n = Object.keys(ev.signups || {}).length;
    return `**${name}**\n<t:${ev.at}:F> · <t:${ev.at}:R>\n${[ev.kind, `${ev.size ? `${n}/${ev.size}` : n} signed up`, ev.weekly ? "weekly" : null].filter(Boolean).join(" · ")}`;
  });
  const shown = [];
  let len = 0;
  for (const e of entries) {
    if (len + e.length + 2 > LIMIT) break;
    shown.push(e);
    len += e.length + 2;
  }
  if (shown.length < entries.length) shown.push(`…and ${entries.length - shown.length} more`);
  return {
    embeds: [{
      title: "📅 Upcoming events",
      description: shown.join("\n\n") || "Nothing planned yet. Make one with `/event create`, or in game with /muster.",
      color: 0xe6b862,
    }],
    allowed_mentions: { parse: [] },
  };
}

const later = (a, b) => BigInt(a) > BigInt(b);        // Discord ids count up with time

// post: whether it may be posted or moved (the timer only, so that two uploads
// at once can't post it twice); otherwise it's only edited.
export async function syncTimeline(env, discord, { post = false } = {}) {
  const row = await env.DB.prepare("SELECT v FROM settings WHERE k = 'timeline'").first();
  let st = null;
  try { st = row && JSON.parse(row.v); } catch { /* start over */ }
  if (!st || st.channel !== discord.channel) st = { channel: discord.channel, id: null, hash: null, old: null };
  if (!post && !st.id) return;
  const save = () => env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES ('timeline', ?)").bind(JSON.stringify(st)).run();

  const rows = (await env.DB.prepare("SELECT id, data, at, message_id FROM events WHERE alive = 1 AND at > ? ORDER BY at, id").bind(now()).all()).results;
  const dsign = (await env.DB.prepare("SELECT d.* FROM dsignups d JOIN events e ON e.id = d.event_id WHERE e.alive = 1 AND e.at > ?").bind(now()).all()).results;
  const events = rows.map((r) => ({ ...withDiscord(JSON.parse(r.data), dsign.filter((d) => d.event_id === r.id)), at: r.at, message_id: r.message_id }));
  const msg = timelineMessage(events, await eventsGuild(env), discord.channel);
  const hash = JSON.stringify(msg);

  const buried = st.id && rows.some((r) => r.message_id && later(r.message_id, st.id));
  if (st.id && !(post && buried)) {
    if (post || st.hash !== hash) {                   // the timer always asks, to notice if it was deleted
      const r = await discord.edit(st.id, msg);
      if (r.missing) st.id = null;                    // deleted by hand: the timer posts it again
      st.hash = hash;
      await save();
    }
  }
  if (!post) return;
  if (!st.id || buried) {
    const id = (await discord.post(msg)).id;
    st = { channel: discord.channel, id, hash, old: st.id || st.old };
    await save();
  }
  if (st.old) { await discord.remove(st.old); st.old = null; await save(); }
}
