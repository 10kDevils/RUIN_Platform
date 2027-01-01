// Clicking Interested on a Discord event signs the member up for it in RUIN
// Muster. Discord doesn't tell a bot without an always-on connection about
// clicks, so the 5-minute timer reads who's Interested:
//   - someone new is signed up as their linked character, in the role that
//     character last signed up in, in Discord or in game. Without a link, the
//     sign-up role or an earlier sign-up, nothing happens yet; it does once
//     they have them.
//   - someone who takes Interested back is withdrawn, if that's what signed
//     them up and they haven't changed it since.
// A sign-up or withdrawal made by hand is never overruled.
//
// One call lists every event with its number of Interested members; only
// events where that changed are read in full, plus the one read longest ago
// (one member may have left as another came).

import { Discord } from "./discord.js";
import { hasSignupRole, linkOf, recordSignup } from "./signups.js";

const now = () => Math.floor(Date.now() / 1000);
const READS = 6;                  // events read in full per run
const PAGE = 100, PAGES = 5;

// The role this character last signed up in, or null.
async function lastRole(env, guid) {
  const d = await env.DB.prepare("SELECT role, t FROM dsignups WHERE guid = ? AND role IN ('T', 'H', 'M', 'R') ORDER BY t DESC LIMIT 1").bind(guid).first();
  let best = d || null;
  const rows = (await env.DB.prepare("SELECT data FROM events WHERE instr(data, ?) > 0 ORDER BY at DESC LIMIT 50").bind(JSON.stringify(guid)).all()).results;
  for (const r of rows) {
    const s = (JSON.parse(r.data).signups || {})[guid];
    if (s && ["T", "H", "M", "R"].includes(s.role) && (!best || (s.t || 0) > best.t)) best = { role: s.role, t: s.t || 0 };
  }
  return best && best.role;
}

// Everyone Interested, as [{ id, roles }]; all: false when there are more than were read.
async function interested(discord, s) {
  const out = [];
  let after = "0";
  for (let p = 0; p < PAGES; p++) {
    const page = await discord.call("GET", `/guilds/${s.guild}/scheduled-events/${s.sched_id}/users?limit=${PAGE}&with_member=true&after=${after}`);
    if (!Array.isArray(page)) return null;                 // the Discord event is gone
    for (const u of page) out.push({ id: String(u.user.id), roles: (u.member && u.member.roles) || [] });
    if (page.length < PAGE) return { users: out, all: true };
    after = out[out.length - 1].id;
  }
  return { users: out, all: false };
}

export async function syncInterest(env) {
  const t = now();
  const rows = (await env.DB.prepare(
    "SELECT s.event_id, s.guild, s.sched_id, e.data, c.sched_id AS seen_id, c.n AS seen_n, c.t AS seen_t FROM sched s JOIN events e ON e.id = s.event_id LEFT JOIN interest_checks c ON c.event_id = s.event_id WHERE e.alive = 1 AND e.at > ?",
  ).bind(t).all()).results;
  if (!rows.length) return;
  const discord = new Discord(env, "");
  const list = await discord.call("GET", `/guilds/${rows[0].guild}/scheduled-events?with_user_count=true`);
  if (!Array.isArray(list)) return;
  const counts = new Map(list.map((x) => [String(x.id), x.user_count || 0]));
  const here = rows.filter((r) => counts.has(r.sched_id)).sort((a, b) => (a.seen_t || 0) - (b.seen_t || 0));
  const changed = here.filter((r) => r.seen_id !== r.sched_id || r.seen_n !== counts.get(r.sched_id));
  const read = [...new Set([...changed.slice(0, READS - 1), ...here.slice(0, 1)])];

  for (const r of read) {
    try { await one(env, discord, r, counts.get(r.sched_id), t); } catch (e) { console.error(e); }
  }
}

async function one(env, discord, r, n, t) {
  const got = await interested(discord, r);
  if (!got) return;
  const game = JSON.parse(r.data).signups || {};
  // made again after someone deleted it: nobody took anything back
  if (r.seen_id && r.seen_id !== r.sched_id) await env.DB.prepare("DELETE FROM interest WHERE event_id = ?").bind(r.event_id).run();
  const known = new Map((await env.DB.prepare("SELECT * FROM interest WHERE event_id = ?").bind(r.event_id).all()).results.map((k) => [k.discord_id, k]));
  const signed = (id) => env.DB.prepare("SELECT * FROM dsignups WHERE event_id = ? AND discord_id = ?").bind(r.event_id, id).first();

  for (const u of got.users) {
    if (known.has(u.id)) continue;
    const link = await linkOf(env, u.id);
    if (!link) continue;
    const mine = await signed(u.id), inGame = game[link.guid];
    const gone = mine && mine.role === "X" && !(inGame && (inGame.t || 0) > mine.t);
    let at = 0;                                            // when this signed them up; 0: it didn't
    // signed up already, or withdrew by hand and may have clicked before that
    if (!(gone ? !r.seen_t || mine.t >= r.seen_t : mine || inGame)) {
      if (!(await hasSignupRole(env, { guild_id: r.guild, member: { roles: u.roles } })).ok) continue;
      const role = await lastRole(env, link.guid);
      if (!role) continue;
      await recordSignup(env, r.event_id, link, role);
      at = (await signed(u.id)).t;
    }
    await env.DB.prepare("INSERT OR REPLACE INTO interest (event_id, discord_id, t) VALUES (?, ?, ?)").bind(r.event_id, u.id, at).run();
  }

  if (got.all) {
    const still = new Set(got.users.map((u) => u.id));
    for (const k of known.values()) {
      if (still.has(k.discord_id)) continue;
      const mine = k.t && await signed(k.discord_id), link = mine && await linkOf(env, k.discord_id);
      const inGame = mine && game[mine.guid];
      if (link && link.guid === mine.guid && mine.role !== "X" && mine.t === k.t && !(inGame && (inGame.t || 0) > k.t)) await recordSignup(env, r.event_id, link, "X");
      await env.DB.prepare("DELETE FROM interest WHERE event_id = ? AND discord_id = ?").bind(r.event_id, k.discord_id).run();
    }
  }
  await env.DB.prepare("INSERT OR REPLACE INTO interest_checks (event_id, sched_id, n, t) VALUES (?, ?, ?, ?)").bind(r.event_id, r.sched_id, n, t).run();
}
