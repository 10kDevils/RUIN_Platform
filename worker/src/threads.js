// A thread for each event. The events channel holds one line per event
// (name, time, how many signed up); its thread holds the rest: the sign-up
// buttons, description, picture, who signed up, groups, reserves, the reminder, and any chat about it.
//
// Discord gives a thread the id of the post it hangs from, so a thread is
// known by the event's message_id, and a weekly post that moves on to next
// week takes its thread (and the chat in it) along. The table ethreads says
// what's in each: the message with the details (page_id, page_hash), the
// thread's name, and, when its event is over, that it has to be closed
// (closing, with a note) until Discord has done it.
//
// Without permission to make threads, posts show everything themselves, as
// they did before, and /health says what's missing.

import { eventMessage, eventPage, eventPost, plain } from "./discord.js";

const now = () => Math.floor(Date.now() / 1000);
const KEEP_OPEN = 10080;             // minutes without a message before Discord tucks a thread away (7 days, its longest)
const RETRY = 4 * 60;                // after a refusal, try again on the next run of the timer

async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const threadOf = (env, messageId) => messageId
  ? env.DB.prepare("SELECT * FROM ethreads WHERE thread_id = ? AND closing = 0").bind(messageId).first()
  : null;

// "Molten Core · Jan 2", the day in the org's time zone
export function threadName(ev, tz) {
  const day = new Date(ev.at * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: tz || "America/New_York" });
  const title = plain(ev.title).replace(/\\/g, "").replace(/\s+/g, " ").trim() || "Event";
  return `${title.slice(0, 100 - day.length - 3)} · ${day}`;
}

export async function threadError(env) {
  const row = await env.DB.prepare("SELECT v FROM settings WHERE k = 'ethread_error'").first();
  try { return row ? JSON.parse(row.v) : null; } catch { return null; }
}

// Make the thread for a post. Returns its row, null if Discord refuses, or
// "gone" if the post itself was deleted.
async function makeThread(env, discord, messageId, name) {
  const err = await threadError(env);
  if (err && err.t > now() - RETRY) return null;
  try {
    const r = await discord.call("POST", `/channels/${discord.channel}/messages/${messageId}/threads`, { name, auto_archive_duration: KEEP_OPEN });
    if (r.missing) return "gone";
  } catch (e) {
    if (/\b403\b/.test(String(e))) {
      const why = "RUIN Herald needs Create Public Threads and Send Messages in Threads in the events channel.";
      await env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES ('ethread_error', ?)").bind(JSON.stringify({ t: now(), why })).run();
      return null;
    }
    if (!/\b160004\b/.test(String(e))) throw e;      // 160004: the post already has its thread
  }
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO ethreads (thread_id, name, closing) VALUES (?, ?, 0)").bind(messageId, name),
    env.DB.prepare("DELETE FROM settings WHERE k = 'ethread_error'"),
  ]);
  return threadOf(env, messageId);
}

// Edit a message in a thread, opening the thread again if Discord has tucked it away.
async function editIn(discord, thread, id, msg) {
  const path = `/channels/${thread}/messages/${id}`;
  try { return await discord.call("PATCH", path, msg); } catch (e) {
    if (!/\b50083\b/.test(String(e))) throw e;
    const r = await discord.call("PATCH", `/channels/${thread}`, { archived: false });
    return r.missing ? r : discord.call("PATCH", path, msg);
  }
}

// Bring an event's post and thread up to date. row: the events row; ev: the
// event as shown. Returns the post's id.
export async function syncPostAndThread(env, discord, row, ev, again = true) {
  const name = threadName(ev, env.DEFAULT_TIMEZONE);
  const short = eventPost(ev), page = eventPage(ev);
  const save = (id, hash) => env.DB.prepare("UPDATE events SET message_id = ?, posted_hash = ? WHERE id = ?").bind(id, hash, row.id).run();
  let id = row.message_id, hash = row.posted_hash;

  // the post: short when it has a thread, everything when it can't have one
  const show = async (msg) => {
    const h = await sha256(JSON.stringify(msg));
    if (id && hash === h) return;
    if (id) {
      const r = await discord.edit(id, msg);
      if (r.missing) { await closeThread(env, discord, id, ""); id = null; }   // someone deleted the post: start over
    }
    if (!id) id = (await discord.post(msg)).id;
    hash = h;
    await save(id, h);
  };

  let th = await threadOf(env, id);
  if (!id) await show(short);
  if (!th) th = await makeThread(env, discord, id, name);
  if (th === "gone") {
    await save(null, null);
    return again ? syncPostAndThread(env, discord, { ...row, message_id: null, posted_hash: null }, ev, false) : null;
  }
  if (!th) { await show({ content: "", ...eventMessage(ev) }); return id; }

  // the details, in the thread
  const pageHash = await sha256(JSON.stringify(page));
  if (th.page_hash !== pageHash) {
    let r = th.page_id ? await editIn(discord, id, th.page_id, page) : { missing: true };
    if (r.missing) r = await discord.call("POST", `/channels/${id}/messages`, page);
    if (r.missing) {
      // the thread was deleted: a new post and a new thread
      await discord.remove(id);
      await env.DB.prepare("DELETE FROM ethreads WHERE thread_id = ?").bind(id).run();
      await save(null, null);
      return again ? syncPostAndThread(env, discord, { ...row, message_id: null, posted_hash: null }, ev, false) : null;
    }
    await env.DB.prepare("UPDATE ethreads SET page_id = ?, page_hash = ? WHERE thread_id = ?").bind(r.id || th.page_id, pageHash, id).run();
  }
  const was = id;
  await show(short);
  if (id !== was) return again ? syncPostAndThread(env, discord, { ...row, message_id: id, posted_hash: hash }, ev, false) : id;
  if (th.name !== name) {
    // Discord allows few renames, so this comes last and never holds up the rest
    try {
      await discord.call("PATCH", `/channels/${id}`, { name, archived: false });
      await env.DB.prepare("UPDATE ethreads SET name = ? WHERE thread_id = ?").bind(name, id).run();
    } catch (e) { console.error(e); }
  }
  return id;
}

// Close a thread whose event is over or deleted. It keeps the details and the
// chat; the buttons go. (Deleting threads would take Manage Threads, a right
// over everyone's.) Anything that fails is tried again by sweepThreads.
export async function closeThread(env, discord, threadId, note) {
  const r = await env.DB.prepare("UPDATE ethreads SET closing = 1, note = ? WHERE thread_id = ?").bind(note || "", threadId).run();
  if (r.meta && r.meta.changes === 0) return;
  try { await finishClosing(env, discord, threadId); } catch (e) { console.error(e); }
}

async function finishClosing(env, discord, threadId) {
  const th = await env.DB.prepare("SELECT * FROM ethreads WHERE thread_id = ?").bind(threadId).first();
  if (!th) return;
  if (th.page_id) await editIn(discord, threadId, th.page_id, { content: th.note || "", components: [] });
  await discord.call("PATCH", `/channels/${threadId}`, { archived: true });
  await env.DB.prepare("DELETE FROM ethreads WHERE thread_id = ?").bind(threadId).run();
}

export async function sweepThreads(env, discord) {
  const rows = (await env.DB.prepare("SELECT thread_id FROM ethreads WHERE closing = 1").all()).results;
  for (const r of rows) { try { await finishClosing(env, discord, r.thread_id); } catch (e) { console.error(e); } }
}

// Take an event's post down and close its thread.
export async function takeDownPost(env, discord, messageId, note) {
  await discord.remove(messageId);
  await closeThread(env, discord, messageId, note);
}

// Whoever signs up with a button joins the thread, so they can find it and
// see the reminder. (Leaving it is up to them; only a new press adds them back.)
export async function joinThread(env, discord, eventId, userId) {
  if (!/^\w+$/.test(String(userId || ""))) return;
  const row = await env.DB.prepare("SELECT message_id FROM events WHERE id = ? AND alive = 1").bind(eventId).first();
  const th = row && await threadOf(env, row.message_id);
  if (th) await discord.call("PUT", `/channels/${th.thread_id}/thread-members/${userId}`);
}

// Reminders go in the event's thread, or the channel if it has none. The
// reminders table keeps "<thread>/<message>", or just "<message>" for the channel.
export async function postReminder(env, discord, row, msg) {
  const th = await threadOf(env, row.message_id);
  if (th) {
    const r = await discord.call("POST", `/channels/${th.thread_id}/messages`, msg);
    if (!r.missing) return `${th.thread_id}/${r.id}`;
  }
  return (await discord.post(msg)).id || "";
}
export function removeReminder(discord, ref) {
  const [a, b] = String(ref).split("/");
  return b ? discord.call("DELETE", `/channels/${a}/messages/${b}`) : discord.remove(a);
}
