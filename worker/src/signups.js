// Signing up from Discord: the buttons on RUIN Herald's event posts.
//   - Only members with the sign-up role (SIGNUP_ROLE, by name, e.g. "Citizen").
//   - A Discord account is linked to one character first: Herald gives a code,
//     the player types /event link CODE in game, RUIN checks it really is
//     that character, and a Scribe or a Copy for Discord paste brings the
//     claim here.
//   - Discord sign-ups show on the post at once, and go to the game through
//     the Scribe (GET /discord-signups -> DiscordInbox.lua in RUIN Muster).
// The newer choice wins, in game or in Discord.

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // no 0/O or 1/I
const CODE_DAYS = 7;
const ROLE_CACHE = 600;
const now = () => Math.floor(Date.now() / 1000);

export function newCode() {
  const b = new Uint8Array(6);
  crypto.getRandomValues(b);
  return [...b].map((x) => CODE_CHARS[x % CODE_CHARS.length]).join("");
}

// A fresh link code for this Discord user (replaces any earlier one).
export async function issueCode(env, user) {
  const code = newCode();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM link_codes WHERE discord_id = ? OR created < ?").bind(user.id, now() - CODE_DAYS * 86400),
    env.DB.prepare("INSERT INTO link_codes (code, discord_id, created) VALUES (?, ?, ?)").bind(code, user.id, now()),
  ]);
  return code;
}

export async function linkOf(env, discordId) {
  return env.DB.prepare("SELECT * FROM links WHERE discord_id = ?").bind(discordId).first();
}

// Claims from the game: { c: code, n: name, g: guid, cl: class, gu: guild, t }.
// A claim only counts if it was made after its code was given out.
export async function applyLinkClaims(env, claims) {
  if (!Array.isArray(claims)) return 0;
  let linked = 0;
  for (const c of claims.slice(0, 200)) {
    if (!c || typeof c.c !== "string" || !/^[A-Z0-9]{6}$/.test(c.c) || typeof c.n !== "string" || typeof c.g !== "string") continue;
    const row = await env.DB.prepare("SELECT * FROM link_codes WHERE code = ?").bind(c.c).first();
    if (!row || row.created < now() - CODE_DAYS * 86400 || Number(c.t) < row.created - 60) continue;
    await env.DB.batch([
      env.DB.prepare("INSERT OR REPLACE INTO links (discord_id, name, guid, class, guild, t) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(row.discord_id, c.n.slice(0, 48), c.g.slice(0, 64), typeof c.cl === "string" ? c.cl.slice(0, 16) : null,
          typeof c.gu === "string" ? c.gu.slice(0, 48) : null, now()),
      env.DB.prepare("DELETE FROM link_codes WHERE code = ?").bind(c.c),
    ]);
    linked++;
  }
  return linked;
}

// Does this member have a sign-up role? SIGNUP_ROLE names one or more roles,
// comma-separated ("Citizen, Test Server Role"). Names are looked up through
// the bot (cached for 10 minutes), so the same setting works on any server.
export function roleNames(env) {
  return String(env.SIGNUP_ROLE || "").split(",").map((r) => r.trim()).filter(Boolean);
}

function listNames(names) {
  return names.length <= 1 ? names.join("") : names.slice(0, -1).join(", ") + " or " + names[names.length - 1];
}

export async function hasSignupRole(env, interaction) {
  // a role picked with /event mirror in this server counts as well
  const picked = (await env.DB.prepare("SELECT role_id FROM mirrors WHERE guild_id = ? AND role_id != ''").bind(String(interaction.guild_id)).all()).results.map((r) => r.role_id);
  const roles = (interaction.member && interaction.member.roles) || [];
  if (picked.some((r) => roles.includes(r))) return { ok: true };
  const usual = await hasRole(env, interaction, roleNames(env), "sign up");
  return usual.ok || !picked.length ? usual : { ok: false, why: `You need the ${[...new Set(picked)].map((r) => `<@&${r}>`).join(" or ")} role to sign up here.` };
}

// Roles that may create events in Discord and add their images.
export function eventRoleNames(env) {
  return String(env.EVENT_ROLES || "").split(",").map((r) => r.trim()).filter(Boolean);
}

// Does the member who sent this interaction hold one of these roles (by name)?
// Role names are looked up once per 10 minutes per server.
export async function hasRole(env, interaction, names, action) {
  if (!names.length) return { ok: true };
  const want = names.map((n) => n.toLowerCase());
  const gid = interaction.guild_id;
  const key = "roles:" + gid;
  let all = null;
  const cached = await env.DB.prepare("SELECT v FROM settings WHERE k = ?").bind(key).first();
  if (cached) {
    try { const c = JSON.parse(cached.v); if (c.t > now() - ROLE_CACHE && Array.isArray(c.all)) all = c.all; } catch { /* refetch */ }
  }
  if (!all) {
    const base = env.DISCORD_API || "https://discord.com/api/v10";
    const res = await fetch(`${base}/guilds/${gid}/roles`, { headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}` } });
    if (!res.ok) return { ok: false, why: "RUIN Herald couldn't check your roles right now. Try again in a minute." };
    all = (await res.json()).map((r) => ({ id: r.id, name: String(r.name).trim().toLowerCase() }));
    await env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES (?, ?)").bind(key, JSON.stringify({ t: now(), all })).run();
  }
  const ids = all.filter((r) => want.includes(r.name)).map((r) => r.id);
  if (!ids.length) return { ok: false, why: `This server has no ${listNames(names.map((n) => `"${n}"`))} role, so nobody can ${action} here yet.` };
  const roles = (interaction.member && interaction.member.roles) || [];
  return roles.some((r) => ids.includes(r)) ? { ok: true } : { ok: false, why: `Only members with the ${listNames(names)} role can ${action} here.` };
}

export async function recordSignup(env, eventId, link, role) {
  await env.DB.prepare(
    "INSERT OR REPLACE INTO dsignups (event_id, discord_id, guid, name, class, guild, role, t) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).bind(eventId, link.discord_id, link.guid, link.name, link.class, link.guild, role, now()).run();
}

// The event with its Discord sign-ups folded in (newer choice wins).
export function withDiscord(ev, rows) {
  if (!rows || !rows.length) return ev;
  const out = { ...ev, signups: { ...(ev.signups || {}) } };
  for (const d of rows) {
    const cur = out.signups[d.guid];
    if (cur && (cur.t || 0) >= d.t) continue;
    if (d.role === "X") delete out.signups[d.guid];
    else out.signups[d.guid] = { n: d.name, c: d.class || "", gu: d.guild, role: d.role, t: d.t, via: "discord" };
  }
  return out;
}

export async function discordRowsFor(env, eventId) {
  return (await env.DB.prepare("SELECT * FROM dsignups WHERE event_id = ?").bind(eventId).all()).results;
}

// For the Scribe: every Discord sign-up on upcoming events, for DiscordInbox.lua.
export async function inbox(env, keepAfter) {
  const rows = (await env.DB.prepare(
    "SELECT d.* FROM dsignups d JOIN events e ON e.id = d.event_id WHERE e.alive = 1 AND e.at > ?",
  ).bind(now() - keepAfter).all()).results;
  return { t: now(), s: rows.map((d) => ({ e: d.event_id, g: d.guid, n: d.name, c: d.class, gu: d.guild, r: d.role, t: d.t })) };
}
