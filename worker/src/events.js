// Events made in Discord, matching Discord events, and event images.
//
//   /event create   makes a RUIN Muster event from Discord. The poster is the
//                   member's linked character, so in game it belongs to them
//                   like any event they posted (they, or an officer, can edit
//                   or delete it). It reaches the game the same way Discord
//                   sign-ups do: an officer's RUIN Scribe writes it into
//                   Muster's DiscordInbox.lua and their Muster shares it with
//                   the org. Until the game has it, a Scribe's list without it
//                   doesn't count as a deletion.
//   /event image    sets or removes an event's image. Only the event's creator
//                   (whoever made it in Discord, or the member linked to the
//                   character that posted it in game) can, plus members with
//                   Discord's Manage Events permission, to take one down.
//   /event delete   deletes an event its creator made (in Discord, or in game
//                   by their linked character), after a confirm button. Its
//                   post and Discord event go at once; an officer's Scribe
//                   then carries the deletion to RUIN Muster in game
//                   (DiscordInbox.lua), whose Muster deletes it for the org
//                   if it really is that character's event. Until the game
//                   has deleted it, uploads that still hold it don't bring
//                   it back.
//
// Every event, from the game or from Discord, also gets a Discord event (the
// server's Events list): made, updated and deleted along with its post. An
// event's image is that Discord event's cover, and shows on the post too.
// Who made an event in Discord, and who added its image, is kept and shown.

import { Buffer } from "node:buffer";
import { Discord } from "./discord.js";
import { eventRoleNames, hasRole, linkOf, issueCode } from "./signups.js";
import { parseWhen, ZONES, zoneLabel } from "./when.js";

const now = () => Math.floor(Date.now() / 1000);
export const KINDS = ["Raid", "Dungeon", "PvP", "Leveling", "Social"];
const SIZES = ["Open", "5", "10", "20", "40"];
const MAX_AHEAD = 90 * 86400;          // as RUIN Muster
const MAX_OPEN_PER_MEMBER = 10;        // upcoming events one member may have made in Discord
const IMAGE_MAX = 4 * 1024 * 1024;     // Discord's own cover limit is larger; this keeps the bot quick
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const MANAGE_EVENTS = 1n << 33n;
const HOURS = { Raid: 3 };             // how long the Discord event runs; 2 hours otherwise

export const EVENT_COMMAND = {
  name: "event",
  description: "RUIN Muster events: make, picture, delete, link your character, sync, help",
  type: 1,
  contexts: [0],
  integration_types: [0],
  options: [{
    type: 1, name: "create", description: "Make an event; it joins RUIN Muster in game and the server's Events",
    options: [
      { type: 3, name: "title", description: "What it is, e.g. Molten Core", required: true, max_length: 40 },
      { type: 3, name: "date", description: "e.g. 2026-12-20, 12/20, Dec 20, tomorrow, saturday", required: true, max_length: 30 },
      { type: 3, name: "time", description: "e.g. 8pm, 8:30pm, 20:00", required: true, max_length: 12 },
      { type: 11, name: "image", description: "A picture for the event (wide images look best, 800×320)" },
      { type: 3, name: "timezone", description: "The time zone you typed the time in (remembered for next time)", choices: ZONES.map(([name, value]) => ({ name, value })) },
      { type: 3, name: "type", description: "Raid if left out", choices: KINDS.map((k) => ({ name: k, value: k })) },
      { type: 3, name: "size", description: "Open if left out", choices: SIZES.map((s) => ({ name: s === "Open" ? "Open" : `${s}-player`, value: s })) },
      { type: 3, name: "description", description: "A short note shown with the event", max_length: 120 },
    ],
  }, {
    type: 1, name: "image", description: "Add, change or remove the picture of an event you made",
    options: [
      { type: 3, name: "event", description: "Start typing its name", required: true, autocomplete: true },
      { type: 11, name: "image", description: "The new picture. Leave it out to get an upload window" },
      { type: 5, name: "remove", description: "Remove the picture instead" },
    ],
  }, {
    type: 1, name: "delete", description: "Delete an event you made (in Discord, or in game as your linked character)",
    options: [
      { type: 3, name: "event", description: "Start typing its name, or pick it from the list", required: true, autocomplete: true },
    ],
  }, {
    type: 1, name: "link", description: "Link your Discord account to your WoW character, to sign up and make events here",
  }, {
    type: 1, name: "sync", description: "Paste a Sync to Discord code from RUIN Muster to update the event posts",
  }, {
    type: 1, name: "auto", description: "Update events by themselves from a channel linked to guild chat (Manage Server)",
    options: [
      { type: 7, name: "channel", description: "The channel the game's guild chat is linked to. Leave it out to see how it's going", channel_types: [0] },
      { type: 5, name: "stop", description: "Stop reading that channel" },
      { type: 5, name: "hide", description: "Delete RUIN Muster's update lines there once they're read (needs Manage Messages)" },
    ],
  }, {
    type: 1, name: "mirror", description: "Copy the event posts to this channel, with shared sign-ups (Manage Server)",
    options: [
      { type: 3, name: "guild", description: "Only this guild's events (every event if left out)", autocomplete: true, max_length: 48 },
      { type: 8, name: "role", description: "A role that may sign up in this server, besides the usual one" },
      { type: 5, name: "stop", description: "Stop copying events to this channel and remove the copies" },
    ],
  }, {
    type: 1, name: "upcoming", description: "Post just the upcoming events in this channel every few hours (Manage Server)",
    options: [
      { type: 4, name: "hours", description: "How often, in hours (6 if left out)", min_value: 1, max_value: 168 },
      { type: 3, name: "guild", description: "Only this guild's events (every event if left out)", autocomplete: true, max_length: 48 },
      { type: 5, name: "stop", description: "Stop posting them in this channel and remove the message" },
    ],
  }, {
    type: 1, name: "help", description: "The list of RUIN Herald's commands",
  }],
};

const opt = (sub, name) => ((sub && sub.options) || []).find((o) => o.name === name)?.value;
const userOf = (i) => (i.member && i.member.user) || i.user || {};
const displayName = (u) => String(u.global_name || u.username || u.id || "someone").slice(0, 48);
const plain = (s) => String(s || "").replace(/[*_~`|<>@#]/g, "");

// The source that Discord-made events are held under (like a Scribe that
// never sends a full list, so it never deletes anything).
async function discordSource(env) {
  const key = "discord-events";
  let row = await env.DB.prepare("SELECT * FROM scribes WHERE token_hash = ?").bind(key).first();
  if (!row) {
    await env.DB.prepare("INSERT OR IGNORE INTO scribes (name, token_hash, created) VALUES (?, ?, ?)").bind("Discord (/event create)", key, now()).run();
    row = await env.DB.prepare("SELECT * FROM scribes WHERE token_hash = ?").bind(key).first();
  }
  return row;
}

// ---------------------------------------------------------------------------
// /event create
// ---------------------------------------------------------------------------
// Answered with a deferred private reply; this does the work and returns the text.
export async function createEvent(env, i, sub, deps) {
  const user = userOf(i);
  const allowed = await hasRole(env, i, eventRoleNames(env), "create events");
  if (!allowed.ok) return "❌ " + allowed.why;
  const link = await linkOf(env, user.id);
  if (!link) {
    const code = await issueCode(env, user);
    return "Events you make here are posted in RUIN Muster by your character, so link it once first:\n" +
      `**1.** In WoW, type \`/event link ${code}\`\n` +
      "**2.** When an officer's RUIN Scribe next syncs (usually within minutes), run `/event create` again.\n" +
      "The code works for 7 days.";
  }

  const tzRow = await env.DB.prepare("SELECT v FROM settings WHERE k = ?").bind("tz:" + user.id).first();
  const tz = opt(sub, "timezone") || (tzRow && tzRow.v) || env.DEFAULT_TIMEZONE || "America/New_York";
  const when = parseWhen(opt(sub, "date"), opt(sub, "time"), tz);
  if (when.error) return "❌ " + when.error;
  const t = now();
  if (when.at < t + 60) return `❌ <t:${when.at}:F> (${zoneLabel(tz)}) has already passed. Pick a time in the future${opt(sub, "timezone") ? "" : ", or set the timezone option if that's the wrong zone"}.`;
  if (when.at > t + MAX_AHEAD) return "❌ Events can be made up to 90 days ahead.";
  if (opt(sub, "timezone")) await env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES (?, ?)").bind("tz:" + user.id, tz).run();

  const open = await env.DB.prepare("SELECT COUNT(*) AS n FROM devents d JOIN events e ON e.id = d.event_id WHERE d.creator_id = ? AND e.alive = 1 AND e.at > ?").bind(user.id, t).first();
  if (open && open.n >= MAX_OPEN_PER_MEMBER) return `❌ You already have ${open.n} upcoming events made in Discord. Wait until one has happened, or delete one in game.`;

  const title = String(opt(sub, "title") || "").trim().slice(0, 40);
  if (!title) return "❌ The event needs a title.";
  const kind = KINDS.includes(opt(sub, "type")) ? opt(sub, "type") : "Raid";
  const size = SIZES.includes(opt(sub, "size")) && opt(sub, "size") !== "Open" ? Number(opt(sub, "size")) : undefined;
  const id = "D" + crypto.randomUUID().replace(/-/g, "").slice(0, 15);
  const ev = { id, title, kind, at: when.at, by: link.name, bg: link.guid, gu: link.guild, signups: {}, t, desc: String(opt(sub, "description") || "").trim().slice(0, 120), size };

  const src = await discordSource(env);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO devents (event_id, creator_id, creator_name, created, seen_in_game) VALUES (?, ?, ?, ?, 0)").bind(id, user.id, displayName(user), t),
    env.DB.prepare("INSERT OR REPLACE INTO copies (scribe_id, event_id, snap, data) VALUES (?, ?, ?, ?)").bind(src.id, id, t, JSON.stringify(ev)),
  ]);
  await deps.remerge(env, [id]);
  const errors = await deps.syncDiscord(env, [id]);

  let msg = `✅ Made **${plain(title)}**: <t:${when.at}:F> (<t:${when.at}:R>), read as ${zoneLabel(tz)} time.`;
  msg += `\nPosted by **${plain(link.name)}** in RUIN Muster; it joins the game when an officer's RUIN Scribe next syncs.`;
  if (errors.length) msg += "\n⚠️ The post couldn't be made just now; RUIN Herald retries within 5 minutes.";
  const sched = await scheduledStatus(env, id);
  if (sched) msg += "\n⚠️ " + sched;
  const att = imageOption(i, sub);
  if (att) msg += "\n" + await setImage(env, id, att, user, deps);
  if (!opt(sub, "timezone") && !tzRow) msg += `\n(Times are read as ${zoneLabel(tz)} until you pick a timezone; it's remembered after that.)`;
  if (!att) return { content: msg, components: [{ type: 1, components: [{ type: 2, style: 2, label: "Add a picture", emoji: { name: "🖼️" }, custom_id: `ip:${id}` }] }] };
  return msg;
}

// ---------------------------------------------------------------------------
// /event image
// ---------------------------------------------------------------------------
function imageOption(i, sub) {
  const id = opt(sub, "image");
  return id && i.data.resolved && i.data.resolved.attachments ? i.data.resolved.attachments[id] : null;
}

// May this member change this event's image? The creator, or a Discord event manager.
async function mayChangeImage(env, i, eventId, ev) {
  const user = userOf(i);
  try { if (i.member && (BigInt(i.member.permissions || "0") & MANAGE_EVENTS)) return true; } catch { /* not a number */ }
  const made = await env.DB.prepare("SELECT creator_id FROM devents WHERE event_id = ?").bind(eventId).first();
  if (made) return made.creator_id === user.id;
  const link = await linkOf(env, user.id);
  return Boolean(link && ev.bg && link.guid === ev.bg);
}

export async function imageCommand(env, i, sub, deps) {
  const eventId = String(opt(sub, "event") || "");
  if (!opt(sub, "remove")) return setPicture(env, i, eventId, imageOption(i, sub), deps);
  const r = await pictureFor(env, i, eventId);
  return r.error || removeImage(env, eventId, deps);
}

// The event, if this member may change its picture: { ev }, or { error } to show.
export async function pictureFor(env, i, eventId) {
  const allowed = await hasRole(env, i, eventRoleNames(env), "add event images");
  if (!allowed.ok) return { error: "❌ " + allowed.why };
  const row = await env.DB.prepare("SELECT id, data, at, alive FROM events WHERE id = ?").bind(eventId).first();
  if (!row || !row.alive || row.at <= now()) return { error: "❌ Only upcoming events can get a picture. Pick one from the list as you type." };
  const ev = JSON.parse(row.data);
  if (!(await mayChangeImage(env, i, eventId, ev))) return { error: `❌ Only whoever made **${plain(ev.title)}** can change its picture.` };
  return { ev };
}

export async function setPicture(env, i, eventId, att, deps) {
  const r = await pictureFor(env, i, eventId);
  if (r.error) return r.error;
  return att ? setImage(env, eventId, att, userOf(i), deps) : "❌ That picture didn't arrive. Try again.";
}

// Discord has no way for a bot to mark a member Interested, only to read who
// is. So someone who signs up gets the Discord event's link, whose card has the
// Interested button, unless they've pressed it already.
export async function interestedLink(env, i, eventId) {
  const s = await env.DB.prepare("SELECT * FROM sched WHERE event_id = ?").bind(eventId).first();
  if (!s || s.guild !== String(i.guild_id)) return null;          // not in this server's Events
  const id = String(userOf(i).id), base = env.DISCORD_API || "https://discord.com/api/v10";
  try {
    // the first one after the id just below theirs; they're waiting, so not for long
    const res = await fetch(`${base}/guilds/${s.guild}/scheduled-events/${s.sched_id}/users?limit=1&after=${BigInt(id) - 1n}`, { headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}` }, signal: AbortSignal.timeout(1000) });
    if (res.status === 404) return null;
    if (res.ok && (await res.json()).some((u) => String(u.user_id || (u.user && u.user.id)) === id)) return null;
  } catch { /* unknown: show it */ }
  return `https://discord.com/events/${s.guild}/${s.sched_id}`;
}

// Suggestions while typing the event name: upcoming events this member may
// change. Discord waits 3 seconds at most, so: one look-up for the member's
// link, one for who made what in Discord, one for the events.
export async function autocomplete(env, i) {
  const sub = (i.data.options || [])[0];
  const typed = String((sub && (sub.options || []).find((o) => o.focused)?.value) || "").toLowerCase();
  const user = userOf(i);
  let manager = false;
  try { manager = Boolean(i.member && (BigInt(i.member.permissions || "0") & MANAGE_EVENTS)); } catch { /* not a number */ }
  if (sub && sub.name === "delete") manager = false;     // only your own events, even for event managers
  const t = now();
  const [rows, made, link] = await Promise.all([
    env.DB.prepare("SELECT id, data, at FROM events WHERE alive = 1 AND at > ? ORDER BY at LIMIT 200").bind(t).all().then((r) => r.results),
    env.DB.prepare("SELECT d.event_id, d.creator_id FROM devents d JOIN events e ON e.id = d.event_id WHERE e.alive = 1 AND e.at > ?").bind(t).all().then((r) => new Map(r.results.map((x) => [x.event_id, x.creator_id]))),
    linkOf(env, user.id),
  ]);
  const out = [];
  for (const row of rows) {
    const ev = JSON.parse(row.data);
    if (typed && !String(ev.title).toLowerCase().includes(typed)) continue;
    const mine = made.has(row.id) ? made.get(row.id) === user.id : Boolean(link && ev.bg && link.guid === ev.bg);
    if (!manager && !mine) continue;
    const d = new Date(row.at * 1000).toISOString().slice(0, 16).replace("T", " ");
    out.push({ name: `${ev.title} · ${d} UTC`.slice(0, 100), value: row.id });
    if (out.length >= 25) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// /event delete
// ---------------------------------------------------------------------------
// Did this member make this event: in Discord (/event create), or in game as
// the character they've linked?
async function madeByMember(env, userId, eventId, ev) {
  const made = await env.DB.prepare("SELECT creator_id FROM devents WHERE event_id = ?").bind(eventId).first();
  if (made) return made.creator_id === userId;
  const link = await linkOf(env, userId);
  return Boolean(link && ev.bg && link.guid === ev.bg);
}

const CONFIRM = 4, KEEP = 2;           // button styles: red, grey

// Answers /event delete with the event and a confirm button (nothing is
// deleted until it's pressed).
export async function deleteCommand(env, i, sub) {
  const user = userOf(i);
  const link = await linkOf(env, user.id);
  const eventId = String(opt(sub, "event") || "");
  const row = await env.DB.prepare("SELECT id, data, at, alive FROM events WHERE id = ?").bind(eventId).first();
  if (!row || !row.alive || row.at <= now()) {
    return { content: "❌ Pick an upcoming event you made from the list as you type." + (link ? "" : "\nEvents you posted in game show here once your character is linked: `/event link`.") };
  }
  const ev = JSON.parse(row.data);
  if (!(await madeByMember(env, user.id, eventId, ev))) return { content: `❌ Only whoever made **${plain(ev.title)}** can delete it. In game, its creator or an officer can.` };
  return {
    content: `Delete **${plain(ev.title)}** (<t:${row.at}:F>)? Its post, its Discord event and its sign-ups go for everyone, here and in game.`,
    components: [{ type: 1, components: [
      { type: 2, style: CONFIRM, label: "Delete it", custom_id: `dl:${eventId}` },
      { type: 2, style: KEEP, label: "Keep it", custom_id: "dl-keep" },
    ] }],
  };
}

// The confirm button: deletes the event and returns the reply's new text.
export async function confirmDelete(env, i, eventId, deps) {
  const user = userOf(i);
  const row = await env.DB.prepare("SELECT id, data, at, alive FROM events WHERE id = ?").bind(eventId).first();
  if (!row || !row.alive) return "That event was already deleted.";
  const ev = JSON.parse(row.data);
  if (!(await madeByMember(env, user.id, eventId, ev))) return `❌ Only whoever made **${plain(ev.title)}** can delete it.`;
  const link = await linkOf(env, user.id);
  const made = await env.DB.prepare("SELECT seen_in_game FROM devents WHERE event_id = ?").bind(eventId).first();
  const inGame = !made || made.seen_in_game;
  const t = now();
  await env.DB.batch([
    env.DB.prepare("INSERT OR REPLACE INTO ddeletes (event_id, guid, name, by_id, at, t) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(eventId, (link && link.guid) || ev.bg || "", (link && link.name) || ev.by || "", user.id, row.at, t),
    env.DB.prepare("UPDATE events SET alive = 0, updated = ? WHERE id = ?").bind(t, eventId),
  ]);
  const errors = await deps.syncDiscord(env, [eventId]);
  let msg = `🗑️ Deleted **${plain(ev.title)}**: its post and Discord event are gone.`;
  msg += inGame ? "\nRUIN Muster in game deletes it when an officer's RUIN Scribe next syncs." : " It hadn't reached the game yet, so it never will.";
  if (errors.length) msg += "\n⚠️ The post couldn't be taken down just now; RUIN Herald retries within 5 minutes.";
  return msg;
}

// Events deleted from Discord: kept until they'd have ended, so uploads from
// players who haven't heard yet don't bring them back.
export async function deletedIds(env) {
  return new Set((await env.DB.prepare("SELECT event_id FROM ddeletes").all()).results.map((r) => r.event_id));
}

// For the Scribe: deletions for RUIN Muster to carry out in game.
export async function pendingDeletes(env, keepAfter) {
  const rows = (await env.DB.prepare("SELECT * FROM ddeletes WHERE at > ?").bind(now() - keepAfter).all()).results;
  return rows.map((d) => ({ e: d.event_id, g: d.guid, n: d.name, t: d.t }));
}

export async function pruneDeletes(env, keepAfter) {
  await env.DB.prepare("DELETE FROM ddeletes WHERE at <= ?").bind(now() - keepAfter - 86400).run();
}

// Node's base64 runs natively: a few MB in a millisecond or two, well inside
// the free plan's CPU allowance.
const toBase64 = (bytes) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString("base64");

async function setImage(env, eventId, att, user, deps) {
  const type = String(att.content_type || "").split(";")[0];
  if (!IMAGE_TYPES.includes(type)) return "❌ The picture must be a PNG, JPEG, GIF or WebP image.";
  if (att.size > IMAGE_MAX) return "❌ The picture must be under 4 MB.";
  const sched = await ensureScheduled(env, eventId);
  if (sched.error) return "❌ Couldn't add the picture: " + sched.error;
  // in production, only from Discord's own file servers
  let host = "";
  try { host = new URL(att.url).hostname; } catch { /* bad url */ }
  if (!env.DISCORD_API && !["cdn.discordapp.com", "media.discordapp.net"].includes(host)) return "❌ That picture didn't come from Discord.";
  const res = await fetch(att.url);
  if (!res.ok) return "❌ Couldn't download the picture from Discord. Try again.";
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > IMAGE_MAX) return "❌ The picture must be under 4 MB.";
  const discord = new Discord(env, "");
  let r;
  try {
    r = await discord.call("PATCH", `/guilds/${sched.guild}/scheduled-events/${sched.id}`, { image: `data:${type};base64,${toBase64(bytes)}` });
  } catch (e) {
    console.error(e);
    return "❌ Discord didn't take the picture: " + String(e.message || e).replace(/^Discord [A-Z]+ \S+: /, "").slice(0, 200);
  }
  if (!r || !r.image) return "❌ Discord didn't take the picture. Try a different one.";
  await env.DB.prepare("INSERT OR REPLACE INTO images (event_id, sched_id, hash, by_id, by_name, t) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(eventId, sched.id, r.image, user.id, displayName(user), now()).run();
  await deps.syncDiscord(env, [eventId]);
  return "🖼️ Picture added. It shows on the event post and in the server's Events.";
}

async function removeImage(env, eventId, deps) {
  const img = await env.DB.prepare("SELECT * FROM images WHERE event_id = ?").bind(eventId).first();
  if (!img) return "That event has no picture.";
  const s = await env.DB.prepare("SELECT * FROM sched WHERE event_id = ?").bind(eventId).first();
  if (s && s.sched_id === img.sched_id) {
    try { await new Discord(env, "").call("PATCH", `/guilds/${s.guild}/scheduled-events/${s.sched_id}`, { image: null }); } catch (e) { console.error(e); }
  }
  await env.DB.prepare("DELETE FROM images WHERE event_id = ?").bind(eventId).run();
  await deps.syncDiscord(env, [eventId]);
  return "🗑️ Picture removed.";
}

// ---------------------------------------------------------------------------
// What the event post shows besides the event itself
// ---------------------------------------------------------------------------
export async function extrasFor(env, eventId) {
  const [made, img, s] = await Promise.all([
    env.DB.prepare("SELECT creator_id, creator_name, seen_in_game FROM devents WHERE event_id = ?").bind(eventId).first(),
    env.DB.prepare("SELECT * FROM images WHERE event_id = ?").bind(eventId).first(),
    env.DB.prepare("SELECT sched_id FROM sched WHERE event_id = ?").bind(eventId).first(),
  ]);
  const out = {};
  if (made) out.madeBy = { id: made.creator_id, name: made.creator_name, pending: !made.seen_in_game };
  // the picture lives on the Discord event; if that was deleted, so was the picture
  if (img && s && s.sched_id === img.sched_id) {
    out.image = { url: `https://cdn.discordapp.com/guild-events/${img.sched_id}/${img.hash}.png?size=1024`, by: { id: img.by_id, name: img.by_name } };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Matching Discord events (the server's Events list)
// ---------------------------------------------------------------------------
export async function eventsGuild(env) {
  const row = await env.DB.prepare("SELECT v FROM settings WHERE k = 'events_guild'").first();
  if (row && row.v) return row.v;
  if (!env.EVENTS_CHANNEL_ID) return null;
  const ch = await new Discord(env, "").call("GET", `/channels/${env.EVENTS_CHANNEL_ID}`);
  if (!ch || !ch.guild_id) return null;
  await env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES ('events_guild', ?)").bind(ch.guild_id).run();
  return ch.guild_id;
}

const iso = (s) => new Date(s * 1000).toISOString();

function scheduledBody(ev, row, guild) {
  const lines = [];
  if (ev.desc) lines.push(ev.desc, "");
  lines.push([ev.kind, ev.size ? `${ev.size}-player` : "open size"].join(" · ") + ` · posted by ${String(ev.byFull || ev.by || "?").split("-")[0]}${ev.gu ? ` <${ev.gu}>` : ""}`);
  if (row.message_id && row.channel) lines.push(`Sign up: https://discord.com/channels/${guild}/${row.channel}/${row.message_id}`);
  lines.push("Or in game: /muster", "Linked your character? Interested signs it up in the role it last signed up in.");
  return {
    name: String(ev.title || "Event").slice(0, 100),
    privacy_level: 2,
    entity_type: 3,
    entity_metadata: { location: `WoW Forever · ${ev.kind || "Event"}`.slice(0, 100) },
    scheduled_start_time: iso(ev.at),
    scheduled_end_time: iso(ev.at + (HOURS[ev.kind] || 2) * 3600),
    description: lines.join("\n").slice(0, 1000),
  };
}

async function hash(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

async function recordError(env, e) {
  const text = String((e && e.message) || e);
  const why = /\b403\b/.test(text) ? "RUIN Herald needs the Create Events and Manage Events permissions in this server to add Discord events." : text.slice(0, 300);
  await env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES ('sched_error', ?)").bind(JSON.stringify({ t: now(), why })).run();
  return why;
}

async function scheduledStatus(env, eventId) {
  const have = await env.DB.prepare("SELECT 1 FROM sched WHERE event_id = ?").bind(eventId).first();
  if (have) return null;
  const err = await env.DB.prepare("SELECT v FROM settings WHERE k = 'sched_error'").first();
  try { const e = err && JSON.parse(err.v); if (e && e.t > now() - 600) return e.why; } catch { /* none */ }
  return null;
}

// Bring the Discord event for this event row up to date (called after its post is synced).
// ev is the event as the post shows it (whole names filled in).
export async function syncScheduled(env, row, ev) {
  const t = now();
  const have = await env.DB.prepare("SELECT * FROM sched WHERE event_id = ?").bind(row.id).first();
  const discord = new Discord(env, "");
  if (!row.alive) {
    if (have) {
      try { await discord.call("DELETE", `/guilds/${have.guild}/scheduled-events/${have.sched_id}`); } catch (e) { console.error(e); }
      await env.DB.batch([
        env.DB.prepare("DELETE FROM sched WHERE event_id = ?").bind(row.id),
        env.DB.prepare("DELETE FROM images WHERE event_id = ?").bind(row.id),
      ]);
    }
    return;
  }
  if (row.at <= t + 60) return;                 // started (or about to): Discord runs it from here
  const guild = have ? have.guild : await eventsGuild(env);
  if (!guild) return;
  const body = scheduledBody(ev, { ...row, channel: env.EVENTS_CHANNEL_ID }, guild);
  const h = await hash(JSON.stringify(body));
  if (have && have.hash === h) return;
  try {
    if (have) {
      const r = await discord.call("PATCH", `/guilds/${guild}/scheduled-events/${have.sched_id}`, body);
      if (!r.missing) {
        await env.DB.prepare("UPDATE sched SET hash = ? WHERE event_id = ?").bind(h, row.id).run();
        return;
      }
      // someone deleted the Discord event: make it again (its picture went with it)
      await env.DB.prepare("DELETE FROM images WHERE event_id = ?").bind(row.id).run();
    }
    const r = await discord.call("POST", `/guilds/${guild}/scheduled-events`, body);
    if (!r || !r.id) throw new Error("Discord made no event");
    await env.DB.prepare("INSERT OR REPLACE INTO sched (event_id, guild, sched_id, hash) VALUES (?, ?, ?, ?)").bind(row.id, guild, r.id, h).run();
    await env.DB.prepare("DELETE FROM settings WHERE k = 'sched_error'").run();
  } catch (e) {
    console.error(e);
    await recordError(env, e);
  }
}

// The Discord event for an event, made now if it isn't yet (for adding a picture).
async function ensureScheduled(env, eventId) {
  let s = await env.DB.prepare("SELECT * FROM sched WHERE event_id = ?").bind(eventId).first();
  if (!s) {
    const row = await env.DB.prepare("SELECT * FROM events WHERE id = ?").bind(eventId).first();
    if (!row || !row.alive) return { error: "that event was deleted." };
    if (row.at <= now() + 60) return { error: "that event has started." };
    await syncScheduled(env, row, JSON.parse(row.data));
    s = await env.DB.prepare("SELECT * FROM sched WHERE event_id = ?").bind(eventId).first();
    if (!s) return { error: (await scheduledStatus(env, eventId)) || "the server's Discord event couldn't be made. Try again in a few minutes." };
  }
  return { id: s.sched_id, guild: s.guild };
}

// ---------------------------------------------------------------------------
// For the Scribe: Discord-made events the game doesn't have yet
// ---------------------------------------------------------------------------
export async function pendingForGame(env, keepAfter) {
  const rows = (await env.DB.prepare(
    "SELECT e.data FROM devents d JOIN events e ON e.id = d.event_id WHERE d.seen_in_game = 0 AND e.alive = 1 AND e.at > ?",
  ).bind(now() - keepAfter).all()).results;
  return rows.map((r) => {
    const ev = JSON.parse(r.data);
    return { id: ev.id, title: ev.title, kind: ev.kind, at: ev.at, by: ev.by, bg: ev.bg, gu: ev.gu, t: ev.t, desc: ev.desc || "", size: ev.size || 0 };
  });
}

// The game has these Discord-made events now (a Scribe's or a paste's list
// held them, or Muster says it added them): from here on, a list without one
// means it was deleted in game.
// (Next weeks the bot made for weekly events, weekly.js, are treated the same.)
export async function markSeen(env, ids) {
  const all = [...new Set((ids || []).filter((x) => typeof x === "string" && x.length <= 64))].slice(0, 1000);
  const made = all.filter((x) => /^D[0-9a-f]{15}$/.test(x));
  for (let k = 0; k < made.length; k += 50) {
    const part = made.slice(k, k + 50);
    await env.DB.prepare(`UPDATE devents SET seen_in_game = 1 WHERE seen_in_game = 0 AND event_id IN (${part.map(() => "?").join(",")})`).bind(...part).run();
  }
  const waiting = (await env.DB.prepare("SELECT event_id FROM rolled WHERE seen_in_game = 0").all()).results.map((r) => r.event_id);
  const seen = waiting.filter((id) => all.includes(id));
  for (let k = 0; k < seen.length; k += 50) {
    const part = seen.slice(k, k + 50);
    await env.DB.prepare(`UPDATE rolled SET seen_in_game = 1 WHERE event_id IN (${part.map(() => "?").join(",")})`).bind(...part).run();
  }
}

export async function pendingIds(env) {
  const [a, b] = await Promise.all([
    env.DB.prepare("SELECT event_id FROM devents WHERE seen_in_game = 0").all(),
    env.DB.prepare("SELECT event_id FROM rolled WHERE seen_in_game = 0").all(),
  ]);
  return new Set([...a.results, ...b.results].map((r) => r.event_id));
}

// Discord events whose run is over: deleted, as their posts are.
export async function retireScheduled(env) {
  const t = now();
  const rows = (await env.DB.prepare("SELECT s.*, e.at, e.data FROM sched s JOIN events e ON e.id = s.event_id WHERE e.at < ?").bind(t).all()).results;
  const discord = new Discord(env, "");
  for (const r of rows) {
    let kind;
    try { kind = JSON.parse(r.data).kind; } catch { /* default */ }
    if (r.at + (HOURS[kind] || 2) * 3600 > t) continue;
    try { await discord.call("DELETE", `/guilds/${r.guild}/scheduled-events/${r.sched_id}`); } catch (e) { console.error(e); continue; }
    await env.DB.batch([
      env.DB.prepare("DELETE FROM sched WHERE event_id = ?").bind(r.event_id),
      env.DB.prepare("DELETE FROM images WHERE event_id = ?").bind(r.event_id),
    ]);
  }
}
