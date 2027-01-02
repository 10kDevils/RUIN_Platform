// One message in the events channel listing every upcoming event, soonest
// first. Sign up opens a pop-up (popups.js), so nobody is moved to the post;
// the ones listed a line each link to theirs. It's edited in place as events and sign-ups
// change, and drops an event when it starts. When a new event is posted below
// it, the timer posts it again at the bottom, where the channel opens.
//
// A mirrored channel (mirrors.js) has one of its own, and so does a channel
// that gets only this list (feeds.js), both in 'timeline:<channel>'.
//
// Setting 'timeline': { channel, id, hash, look, old } (old: an earlier copy that
// still has to be deleted).

import { plain, roleIcon } from "./discord.js";
import { eventsGuild } from "./events.js";
import { classIcons } from "./classicons.js";
import { withDiscord } from "./signups.js";

const now = () => Math.floor(Date.now() / 1000);
const LOOK = 2;                    // goes up when the message has to be posted afresh to look right

const KIND = { Raid: "🐉", Dungeon: "🗝️", PvP: "⚔️", Leveling: "📈", Social: "🍻" };
// Discord allows 40 components and 4000 characters of text in a message. An
// event takes up to 4 components (line, section, text, button), so the first
// few get the full treatment and the ones after that a line each.
const CARDS = 8;
const LIMIT = 3800;

const text = (content) => ({ type: 10, content });
const line = { type: 14, divider: true, spacing: 1 };

const bar = (n, size) => {
  const full = Math.min(10, n ? Math.max(1, Math.round((n / size) * 10)) : 0);
  return "▰".repeat(full) + "▱".repeat(10 - full);
};

// How full each role is, for the roles the event asks for.
function roles(ev, icons) {
  const have = { T: 0, H: 0, M: 0, R: 0, D: 0 };
  for (const s of Object.values(ev.signups || {})) if (s.role in have) have[s.role]++;
  const [t, h, dps] = ev.need || [0, 0, 0];
  const split = Array.isArray(ev.needDps) ? ev.needDps : null;
  return [
    t && `${roleIcon(icons, "T")} ${have.T}/${t}`,
    h && `${roleIcon(icons, "H")} ${have.H}/${h}`,
    ...(split ? [split[0] && `${roleIcon(icons, "M")} ${have.M}/${split[0]}`, split[1] && `${roleIcon(icons, "R")} ${have.R}/${split[1]}`]
      : [dps && `${roleIcon(icons, "D")} ${have.M + have.R + have.D}/${dps}`]),
  ].filter(Boolean).join("  ");
}

// events: [{ id, title, kind, size, at, signups, message_id }], soonest first
export function timelineMessage(events, guild, channel, icons = {}) {
  const link = (ev) => (ev.message_id && guild ? `https://discord.com/channels/${guild}/${channel}/${ev.message_id}` : null);
  const title = (ev) => plain(String(ev.title || "").replace(/\s+/g, " ").trim()) || "Event";
  const inner = [text("## 📅 Upcoming events")];
  let len = 0;
  const cards = [];
  for (const ev of events.slice(0, CARDS)) {
    const n = Object.keys(ev.signups || {}).length, need = roles(ev, icons);
    const body = [
      `### ${KIND[ev.kind] || "📌"} ${title(ev)}`,
      `<t:${ev.at}:F> · **<t:${ev.at}:R>**`,
      ev.size ? `${bar(n, ev.size)} **${n}/${ev.size}** signed up` : `**${n}** signed up`,
      need,
      `-# ${[ev.kind, ev.weekly ? "every week" : null, ev.gu ? `<${plain(ev.gu)}>` : null].filter(Boolean).join(" · ")}`,
    ].filter((x) => x && x !== "-# ").join("\n");
    if (len + body.length > LIMIT - 700) break;
    len += body.length;
    cards.push(line, { type: 9, components: [text(body)], accessory: { type: 2, style: 2, label: "Sign up", custom_id: `op:${ev.id}` } });
  }
  inner.push(...cards);
  const rest = events.slice(cards.length / 2), lines = [];
  for (const ev of rest) {
    const name = title(ev).replace(/[[\]]/g, "\\$&");
    const l = `${KIND[ev.kind] || "📌"} ${link(ev) ? `[${name}](${link(ev)})` : `**${name}**`} · <t:${ev.at}:f>`;
    if (len + l.length + 40 > LIMIT) break;
    len += l.length + 1;
    lines.push(l);
  }
  if (rest.length) {
    if (lines.length < rest.length) lines.push(`…and ${rest.length - lines.length} more`);
    inner.push(line, text(`**Later on**\n${lines.join("\n")}`));
  }
  if (!events.length) inner.push(line, text("Nothing planned yet. Make one with `/event create`, or in game with /muster."));
  // Discord lines buttons up from the left: Sync from App can only be beside the other, not at the far right
  const fromApp = { type: 2, style: 2, label: "Sync from App", emoji: { name: "📤" }, custom_id: "fromapp" };
  inner.push(line, { type: 1, components: events.length ? [{ type: 2, style: 2, label: "Sync to App", emoji: { name: "📥" }, custom_id: "app" }, fromApp] : [fromApp] });
  return {
    flags: 1 << 15,                // made of components (Discord's IS_COMPONENTS_V2)
    components: [{ type: 17, accent_color: 0xe6b862, components: inner }],
    allowed_mentions: { parse: [] },
  };
}

const later = (a, b) => BigInt(a) > BigInt(b);        // Discord ids count up with time

// post: whether it may be posted or moved (the timer only, so that two uploads
// at once can't post it twice); otherwise it's only edited.
// mirror: a mirrored channel's own list. feed: a channel that gets only this
// list, every few hours (feeds.js): { channel_id, guild_id, only_guild, due,
// from: the channel its links go to, ids: that channel's posts by event, or
// null for the main channel's }.
export async function syncTimeline(env, discord, { post = false, mirror = null, feed = null } = {}) {
  const own = mirror || feed;
  const key = own ? `timeline:${own.channel_id}` : "timeline";
  const row = await env.DB.prepare("SELECT v FROM settings WHERE k = ?").bind(key).first();
  let st = null;
  try { st = row && JSON.parse(row.v); } catch { /* start over */ }
  if (!st || st.channel !== discord.channel) st = { channel: discord.channel, id: null, hash: null, old: null };
  const restyle = st.id && st.look !== LOOK;
  if (!post && (!st.id || restyle)) return;
  const save = () => env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES (?, ?)").bind(key, JSON.stringify(st)).run();

  let rows = (await env.DB.prepare("SELECT id, data, at, message_id FROM events WHERE alive = 1 AND at > ? ORDER BY at, id").bind(now()).all()).results;
  if (own) {
    const ids = mirror ? await copiesIn(env, mirror.channel_id) : feed.ids;       // a mirror lists its own copies
    const only = own.only_guild.toLowerCase();
    rows = rows.filter((r) => !only || String(JSON.parse(r.data).gu || "").toLowerCase() === only);
    if (ids) rows = rows.map((r) => ({ ...r, message_id: ids.get(r.id) || null }));
  }
  const dsign = (await env.DB.prepare("SELECT d.* FROM dsignups d JOIN events e ON e.id = d.event_id WHERE e.alive = 1 AND e.at > ?").bind(now()).all()).results;
  const events = rows.map((r) => ({ ...withDiscord(JSON.parse(r.data), dsign.filter((d) => d.event_id === r.id)), at: r.at, message_id: r.message_id }));
  const msg = timelineMessage(events, own ? own.guild_id : await eventsGuild(env), feed ? feed.from : discord.channel, await classIcons(env));
  const hash = JSON.stringify(msg);

  // posted afresh: a feed when its time comes (not just to say nothing's
  // planned), the others when an event was posted below
  const again = restyle || (st.id && (feed ? feed.due && events.length > 0 : rows.some((r) => r.message_id && later(r.message_id, st.id))));
  if (st.id && !(post && again)) {
    if ((post && !feed) || st.hash !== hash) {         // the timer always asks, to notice if it was deleted
      const r = await discord.edit(st.id, msg);
      if (r.missing) st.id = null;                     // deleted by hand: posted again below, a feed when it's next due
      st.hash = hash;
      await save();
    }
  }
  if (!post || (feed && !st.id && !feed.due)) return;
  if (!st.id || again) {
    const id = (await discord.post(msg)).id;
    if (!id) throw new Error("The channel no longer exists.");
    st = { channel: discord.channel, id, hash, look: LOOK, old: st.id || st.old };
    await save();
  }
  if (st.old) { await discord.remove(st.old); st.old = null; await save(); }
}

export async function copiesIn(env, channel) {
  return new Map((await env.DB.prepare("SELECT event_id, message_id FROM mposts WHERE channel_id = ? AND message_id IS NOT NULL").bind(channel).all()).results.map((p) => [p.event_id, p.message_id]));
}
