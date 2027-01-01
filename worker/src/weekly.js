// How long event posts stay up, and weekly events moving on to next week.
//
// Two hours after an event starts, its post (and its reminder) is taken down.
// A weekly event's post isn't taken down: it changes to next week's event,
// with that week's (fresh) sign-ups, so the channel shows one post per series.
// Its thread goes along; a one-off event's thread is closed (threads.js).
//
// Next week's event normally exists already: RUIN Muster posts it in game as
// soon as this week's starts, with an id made from the series
// (<series>w<week>). Until the hand-over, that event gets no post of its own.
// If nobody who can manage the series has been in game since it started, the
// bot makes next week's event itself, with the same id Muster would give it,
// so when Muster does roll the series over they're one and the same. Until a
// list from the game holds it, a Scribe's list without it isn't a deletion
// (as for events made in Discord); if the series is stopped in game, it goes.

import { takeDownPost, removeReminder } from "./threads.js";

const now = () => Math.floor(Date.now() / 1000);
export const POST_LIFE = 2 * 3600;
const WEEK = 7 * 86400;
const MAX_CATCH_UP = 12;            // weeks the bot rolls forward at once (posts long overdue)

const seriesOf = (ev) => ev.series || ev.id;
export const nextIdOf = (ev) => `${seriesOf(ev)}w${(Number(ev.week) || 0) + 1}`;
export function prevIdOf(ev) {
  const w = Number(ev.week) || 0;
  if (!ev.series || w < 1) return null;
  return w === 1 ? ev.series : `${ev.series}w${w - 1}`;
}

// Next week's event as RUIN Muster would post it (rollWeekly in Muster.lua).
function nextWeek(ev, t) {
  const out = {
    id: nextIdOf(ev), title: ev.title, kind: ev.kind, at: ev.at + WEEK, by: ev.by, bg: ev.bg, gu: ev.gu,
    signups: {}, t, desc: ev.desc, size: ev.size, need: ev.need, needDps: ev.needDps,
    weekly: true, series: seriesOf(ev), week: (Number(ev.week) || 0) + 1, rally: ev.rally,
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

async function weeklySource(env) {
  const key = "weekly-roll";
  let row = await env.DB.prepare("SELECT * FROM scribes WHERE token_hash = ?").bind(key).first();
  if (!row) {
    await env.DB.prepare("INSERT OR IGNORE INTO scribes (name, token_hash, created) VALUES (?, ?, ?)").bind("Weekly events (next week)", key, now()).run();
    row = await env.DB.prepare("SELECT * FROM scribes WHERE token_hash = ?").bind(key).first();
  }
  return row;
}

// Is this event's previous week still within its 2 hours (posted, or about to
// be: both can arrive in one upload)? Then this one waits for the hand-over.
export async function waitsForPrevious(env, ev) {
  const prev = ev && prevIdOf(ev);
  if (!prev) return false;
  const row = await env.DB.prepare("SELECT message_id, alive, at FROM events WHERE id = ?").bind(prev).first();
  return Boolean(row && row.alive && (row.message_id || now() < row.at + POST_LIFE));
}

// From the 5-minute timer, before posts are synced. deps: remerge(env, ids).
// Returns the ids whose posts need syncing.
export async function retirePosts(env, discord, deps) {
  const t = now();
  const due = (await env.DB.prepare("SELECT * FROM events WHERE alive = 1 AND message_id IS NOT NULL AND at <= ?").bind(t - POST_LIFE).all()).results;
  const touched = [];
  for (const row of due) {
    try {
      const ev = JSON.parse(row.data);
      const reminder = await env.DB.prepare("SELECT message_id FROM reminders WHERE event_id = ?").bind(row.id).first();
      if (reminder && reminder.message_id) { try { await removeReminder(discord, reminder.message_id); } catch (e) { console.error(e); } }
      await env.DB.prepare("DELETE FROM reminders WHERE event_id = ?").bind(row.id).run();

      // the week the post moves on to (rolled forward if long overdue)
      let next = await nextInstance(env, ev, row, t, deps);
      if (!next) {
        await takeDownPost(env, discord, row.message_id, "");
        await env.DB.prepare("UPDATE events SET message_id = NULL, posted_hash = NULL WHERE id = ?").bind(row.id).run();
        continue;
      }
      if (next.message_id && next.message_id !== row.message_id) {
        // it got a post of its own somehow (e.g. before this rule): keep that one
        await takeDownPost(env, discord, row.message_id, "");
      } else {
        await env.DB.prepare("UPDATE events SET message_id = ?, posted_hash = NULL WHERE id = ?").bind(row.message_id, next.id).run();
      }
      await env.DB.prepare("UPDATE events SET message_id = NULL, posted_hash = NULL WHERE id = ?").bind(row.id).run();
      touched.push(next.id);
    } catch (e) { console.error(e); }
  }
  return touched;
}

// The live event a weekly series continues with, or null when it doesn't go on.
async function nextInstance(env, ev, row, t, deps) {
  let cur = ev, curRow = row;
  for (let k = 0; k < MAX_CATCH_UP; k++) {
    const id = nextIdOf(cur);
    let nRow = await env.DB.prepare("SELECT * FROM events WHERE id = ?").bind(id).first();
    if (nRow && !nRow.alive) return null;                   // next week was deleted
    if (!nRow) {
      if (!cur.weekly) return null;                          // not weekly, or the series was stopped
      const nxt = nextWeek(cur, t);
      const src = await weeklySource(env);
      await env.DB.batch([
        env.DB.prepare("INSERT OR IGNORE INTO rolled (event_id, created, seen_in_game) VALUES (?, ?, 0)").bind(nxt.id, t),
        env.DB.prepare("INSERT OR REPLACE INTO copies (scribe_id, event_id, snap, data) VALUES (?, ?, ?, ?)").bind(src.id, nxt.id, t, JSON.stringify(nxt)),
      ]);
      await deps.remerge(env, [nxt.id]);
      nRow = await env.DB.prepare("SELECT * FROM events WHERE id = ?").bind(id).first();
      if (!nRow || !nRow.alive) return null;
    }
    // still in the past by more than the post's life: keep going
    if (nRow.at > t - POST_LIFE) return nRow;
    cur = JSON.parse(nRow.data);
    curRow = nRow;
  }
  return null;
}

// Next weeks the bot made, when the game has since stopped the series (this
// week's event no longer weekly, and the game never posted next week): gone.
export async function dropStoppedSeries(env) {
  const rows = (await env.DB.prepare(
    "SELECT r.event_id, e.data FROM rolled r JOIN events e ON e.id = r.event_id WHERE r.seen_in_game = 0 AND e.alive = 1",
  ).all()).results;
  const gone = [];
  for (const r of rows) {
    const prev = prevIdOf(JSON.parse(r.data));
    const p = prev && await env.DB.prepare("SELECT data, alive FROM events WHERE id = ?").bind(prev).first();
    if (!p) continue;
    const pe = JSON.parse(p.data);
    // the game stops a series by clearing weekly (with a newer edit; the flag
    // is then left out); the bot rolled from a week that was weekly, so a
    // cleared flag is the game's word
    if (!p.alive || !pe.weekly) {
      const copy = await env.DB.prepare("SELECT 1 FROM copies c JOIN scribes s ON s.id = c.scribe_id WHERE c.event_id = ? AND s.token_hash != 'weekly-roll'").bind(r.event_id).first();
      if (copy) continue;                                   // the game has it after all
      await env.DB.prepare("UPDATE events SET alive = 0, updated = ? WHERE id = ?").bind(now(), r.event_id).run();
      gone.push(r.event_id);
    }
  }
  return gone;
}

// Reminders ("starts in 15 minutes") come down 2 hours after their event's
// start, as posts do, and at once when their event is deleted, including
// any whose post already went, or whose event the bot no longer keeps.
export async function sweepReminders(env, discord) {
  const t = now();
  const rows = (await env.DB.prepare(
    "SELECT r.event_id, r.message_id FROM reminders r LEFT JOIN events e ON e.id = r.event_id WHERE e.id IS NULL OR e.alive = 0 OR e.at <= ?",
  ).bind(t - POST_LIFE).all()).results;
  for (const r of rows) {
    try {
      if (r.message_id) await removeReminder(discord, r.message_id);   // already gone is fine
      await env.DB.prepare("DELETE FROM reminders WHERE event_id = ?").bind(r.event_id).run();
    } catch (e) { console.error(e); }
  }
  return rows.length;
}
