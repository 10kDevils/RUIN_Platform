// Discord slash commands, answered over HTTP (no always-on bot connection).
// Everything is under /event:
//   /event create     makes an event from Discord; /event image sets its
//                     picture; /event delete deletes one you made (events.js).
//   /event link       links a Discord account to a WoW character.
//   /event sync       opens a box to paste RUIN Muster's "Sync to Discord"
//                     code; RUIN Herald then updates every event post from it.
//                     Manage Server, or a role in SYNC_ROLES.
//   /event mirror     copies the event posts to the channel it's used in
//                     (mirrors.js). Manage Server.
//   /event upcoming   posts just the upcoming events in the channel every few
//                     hours (feeds.js). Manage Server.
//   /event help, /herald, /muster   the list of commands.
// Discord sends each interaction to POST /interactions, signed with the
// application's Ed25519 key; anything unsigned is refused.

import { trackReply } from "./replies.js";
import { ROLE } from "./discord.js";
import { EVENT_COMMAND, eventsGuild, createEvent, imageCommand, pictureFor, setPicture, interestedLink, autocomplete, deleteCommand, confirmDelete } from "./events.js";
import { mirrorCommand, knownGuilds } from "./mirrors.js";
import { upcomingCommand } from "./feeds.js";
import { CHAT_CHECK, chatCheck, isTest } from "./chatcheck.js";
import { appReply } from "./appdata.js";
import { signupPopup, picturePopup, chosen } from "./popups.js";
import { decodeCode, payloadEvents } from "./code.js";
import { hasSignupRole, hasRole, issueCode, linkOf, recordSignup, applyLinkClaims } from "./signups.js";

export const COMMANDS_VERSION = "8";
export const COMMANDS = [EVENT_COMMAND, {
  name: "herald",
  description: "The list of RUIN Herald's commands",
  type: 1,
  contexts: [0],                             // servers only
  integration_types: [0],
}, {
  name: "muster",
  description: "The list of RUIN Herald's commands for RUIN Muster events",
  type: 1,
  contexts: [0],
  integration_types: [0],
}];

export const HELP = [
  "**RUIN Herald** — RUIN Muster events, here and in game",
  "`/event create` — make an event: title, date, time, type, size, note, picture",
  "`/event image` — change or remove the picture of an event you made (to add one, use Add a picture on its post)",
  "`/event delete` — delete an event you made (here, or in game as your linked character)",
  "`/event link` — link your Discord account to your WoW character (to sign up and make events)",
  "`/event sync` — paste a Sync to Discord code from RUIN Muster (Manage Server or a sync role)",
  "`/event mirror` — copy the event posts to the channel you use it in, sign-ups shared (Manage Server)",
  "`/event upcoming` — post just the upcoming events in the channel you use it in, every 6 hours or as you choose (Manage Server)",
  "**Sync to App** on the upcoming events message gives a code with every event, to paste into RUIN Muster in game (`/event paste`).",
  "`/event help`, `/herald`, `/muster` — this list",
  "Sign up with the buttons on each event post, or with Sign up on the upcoming events message. Interested on the Discord event works too, in the role you last signed up in.",
  "**In game:** `/event link <code>` links your character, `/event discord` copies Muster's events for `/event sync`, `/muster` opens RUIN Muster.",
].join("\n");

const MANAGE_GUILD = 1n << 5n, ADMINISTRATOR = 1n << 3n;
// /event sync: members with Manage Server, or a role named in SYNC_ROLES.
async function maySync(env, i) {
  try { const p = BigInt((i.member && i.member.permissions) || "0"); if (p & (MANAGE_GUILD | ADMINISTRATOR)) return { ok: true }; } catch { /* not a number */ }
  const names = String(env.SYNC_ROLES || "").split(",").map((r) => r.trim()).filter(Boolean);
  if (!names.length) return { ok: false, why: "Only members with Manage Server can sync Muster's events here." };
  const r = await hasRole(env, i, names, "sync Muster's events");
  return r.ok ? r : { ok: false, why: r.why.replace(/ role can /, " role, or Manage Server, can ") };
}

const EPHEMERAL = 64;
const PARTS = 5;

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

export async function verifySignature(env, req, body) {
  const sig = req.headers.get("X-Signature-Ed25519");
  const ts = req.headers.get("X-Signature-Timestamp");
  if (!sig || !ts || !env.DISCORD_PUBLIC_KEY || !/^[0-9a-f]{128}$/i.test(sig)) return false;
  try {
    const key = await crypto.subtle.importKey("raw", hexToBytes(env.DISCORD_PUBLIC_KEY), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", key, hexToBytes(sig), new TextEncoder().encode(ts + body));
  } catch {
    return false;
  }
}

const reply = (obj) => new Response(JSON.stringify(obj), { headers: { "Content-Type": "application/json" } });

function syncModal() {
  const rows = [];
  for (let i = 1; i <= PARTS; i++) {
    rows.push({ type: 1, components: [{
      type: 4, custom_id: `part${i}`, style: 2, max_length: 4000, required: i === 1,
      label: i === 1 ? "Code from RUIN Muster" : `Part ${i} (only if Muster showed parts)`,
      placeholder: i === 1 ? "In Muster press Sync to Discord, Ctrl+C, then paste here" : undefined,
    }] });
  }
  return { type: 9, data: { custom_id: "muster_sync", title: "Sync RUIN Muster events", components: rows } };
}

function modalText(data) {
  const parts = [];
  for (const row of data.components || []) for (const c of row.components || []) {
    const m = String(c.custom_id || "").match(/^part(\d)$/);
    if (m) parts[Number(m[1])] = c.value || "";
  }
  return parts.filter(Boolean).join("");
}

// One pseudo-scribe per Discord user, so their pastes merge like Scribe uploads.
async function pasteScribe(env, user) {
  const key = "discord:" + user.id;
  let row = await env.DB.prepare("SELECT * FROM scribes WHERE token_hash = ?").bind(key).first();
  if (!row) {
    await env.DB.prepare("INSERT INTO scribes (name, token_hash, created) VALUES (?, ?, ?)")
      .bind(("Discord: " + (user.global_name || user.username || user.id)).slice(0, 48), key, Math.floor(Date.now() / 1000)).run();
    row = await env.DB.prepare("SELECT * FROM scribes WHERE token_hash = ?").bind(key).first();
  }
  return row;
}

function ago(seconds) {
  if (seconds < 90) return "just now";
  if (seconds < 5400) return `${Math.round(seconds / 60)} minutes ago`;
  if (seconds < 129600) return `${Math.round(seconds / 3600)} hours ago`;
  return `${Math.round(seconds / 86400)} days ago`;
}

export async function handlePaste(env, interaction, { applySnapshot }) {
  const user = (interaction.member && interaction.member.user) || interaction.user || {};
  const decoded = decodeCode(modalText(interaction.data));
  if (decoded.error) return "❌ " + decoded.error;
  const p = decoded.payload;
  const nowS = Math.floor(Date.now() / 1000);
  if (p.t > nowS + 300) return "❌ That code's time is in the future. Check your PC's clock and copy it again.";
  const scribe = await pasteScribe(env, user);
  if (scribe.revoked) return "❌ Syncing from your Discord account was turned off by a RUIN admin.";
  if (p.l && typeof p.l === "object") {
    const claims = Object.values(p.l).filter((x) => x && typeof x === "object")
      .map((x) => ({ c: x[1], n: x[2], g: x[3], cl: x[4], gu: x[5], t: x[6] }));
    await applyLinkClaims(env, claims);
  }
  const r = await applySnapshot(env, scribe, Math.floor(p.t), payloadEvents(p), { seen: Array.isArray(p.sn) ? p.sn : (p.sn && typeof p.sn === "object" ? Object.values(p.sn) : []) });
  if (r.ignored) return "ℹ️ Already up to date: you've synced this code, or a newer one, before. Press Sync to Discord again for a fresh code.";
  const from = typeof p.by === "string" ? p.by.split("-")[0] : "Muster";
  let msg = `✅ Synced ${r.events} upcoming event${r.events === 1 ? "" : "s"} from ${from}'s RUIN Muster (copied ${ago(nowS - p.t)}). `;
  msg += r.changed ? `${r.changed} post${r.changed === 1 ? "" : "s"} updated.` : "Discord already matched.";
  if (r.discordErrors) msg += ` ${r.discordErrors} post${r.discordErrors === 1 ? "" : "s"} couldn't be updated; I'll retry within 5 minutes.`;
  return msg;
}

async function editOriginal(env, token, msg) {
  const { content, components } = typeof msg === "string" ? { content: msg } : msg;
  const base = env.DISCORD_API || "https://discord.com/api/v10";
  await fetch(`${base}/webhooks/${env.DISCORD_APP_ID}/${token}/messages/@original`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, ...(components ? { components } : {}), allowed_mentions: { parse: [] } }),
  });
}

// Making, changing and deleting the org's events stays in the main server: in
// another one, anybody could give themselves a role with the right name.
// Anywhere else, the answer that says so.
async function elsewhere(env, i) {
  const main = await eventsGuild(env).catch(() => null);
  if (!main || main === String(i.guild_id)) return null;
  return reply({ type: 4, data: { content: "❌ Use this in the main RUIN server. Here you can sign up with the buttons on the event posts.", flags: EPHEMERAL } });
}
async function openSync(env, i) {
  const ok = await maySync(env, i);
  return reply(ok.ok ? syncModal() : { type: 4, data: { content: "❌ " + ok.why, flags: EPHEMERAL } });
}

export async function interactions(req, env, ctx, deps) {
  const body = await req.text();
  if (!(await verifySignature(env, req, body))) return new Response("invalid request signature", { status: 401 });
  let i;
  try { i = JSON.parse(body); } catch { return new Response("bad JSON", { status: 400 }); }

  if (i.type === 1) return reply({ type: 1 });                                  // PING
  if (!i.guild_id) return reply({ type: 4, data: { content: "Use this in your RUIN server.", flags: EPHEMERAL } });

  if (i.type === 2 && i.data && (i.data.name === "herald" || i.data.name === "muster")) {
    return reply({ type: 4, data: { content: HELP, flags: EPHEMERAL, allowed_mentions: { parse: [] } } });
  }
  if (i.type === 2 && i.data && i.data.name === "event") {
    const sub = (i.data.options || [])[0];
    if (sub && sub.name === "help") return reply({ type: 4, data: { content: HELP, flags: EPHEMERAL, allowed_mentions: { parse: [] } } });
    if (sub && ["create", "image", "delete", "sync"].includes(sub.name)) {
      const no = await elsewhere(env, i);
      if (no) return no;
    }
    if (sub && sub.name === "sync") return openSync(env, i);
    if (sub && sub.name === "link") {
      ctx.waitUntil(trackReply(env, i, "link").catch((e) => console.error(e)));
      return reply({ type: 4, data: { content: await linkReply(env, i), flags: EPHEMERAL, allowed_mentions: { parse: [] } } });
    }
    if (sub && sub.name === "delete") {
      const r = await deleteCommand(env, i, sub);
      return reply({ type: 4, data: { ...r, flags: EPHEMERAL, allowed_mentions: { parse: [] } } });
    }
  }
  // the buttons under /event delete's question: update that reply in place
  if (i.type === 3 && i.data && i.data.custom_id === "dl-keep") {
    return reply({ type: 7, data: { content: "Kept it: nothing was deleted.", components: [] } });
  }
  if (i.type === 3 && i.data && /^dl:/.test(i.data.custom_id || "")) {
    let content;
    try { content = await confirmDelete(env, i, i.data.custom_id.slice(3), deps); }
    catch (e) { console.error(e); content = "❌ Something went wrong on RUIN's server. Try again in a minute."; }
    return reply({ type: 7, data: { content, components: [], allowed_mentions: { parse: [] } } });
  }
  if (i.type === 4 && i.data && i.data.name === "event") {           // suggestions while typing
    let choices = [];
    try {
      const sub = (i.data.options || [])[0];
      if (sub && (sub.name === "mirror" || sub.name === "upcoming")) {
        const typed = String((sub.options || []).find((o) => o.focused)?.value || "").toLowerCase();
        choices = (await knownGuilds(env)).filter((g) => g.toLowerCase().includes(typed)).slice(0, 25).map((g) => ({ name: g, value: g }));
      } else choices = await autocomplete(env, i);
    } catch (e) { console.error(e); }
    return reply({ type: 8, data: { choices } });
  }
  // adding a picture: /event image without one, or the button after /event create
  const opts = i.type === 2 && i.data && i.data.name === "event" && (i.data.options || [])[0];
  const wants = opts && opts.name === "image" && !(opts.options || []).some((o) => o.name === "image" || (o.name === "remove" && o.value))
    ? String((opts.options || []).find((o) => o.name === "event")?.value || "")
    : i.type === 3 && i.data && /^ip:/.test(i.data.custom_id || "") ? i.data.custom_id.slice(3) : null;
  if (wants !== null) {
    const r = await pictureFor(env, i, wants);
    if (r.error) ctx.waitUntil(trackReply(env, i, "image:" + wants).catch((e) => console.error(e)));
    return reply(r.error ? { type: 4, data: { content: r.error, flags: EPHEMERAL, allowed_mentions: { parse: [] } } } : picturePopup(wants, r.ev.title));
  }
  if (i.type === 2 && i.data && i.data.name === "event") {
    const sub = (i.data.options || [])[0];
    if (sub && (["create", "image", "mirror", "upcoming"].includes(sub.name) || (sub.name === CHAT_CHECK.name && isTest(env)))) {
      // answer within Discord's 3 seconds, then do the work and fill in the reply
      const topic = sub.name === "create" ? "event-create" : ["mirror", "upcoming", CHAT_CHECK.name].includes(sub.name) ? sub.name : "image:" + String((sub.options || []).find((o) => o.name === "event")?.value || "");
      ctx.waitUntil(trackReply(env, i, topic).catch((e) => console.error(e)));
      ctx.waitUntil((async () => {
        let msg;
        try { msg = sub.name === CHAT_CHECK.name ? await chatCheck(env, i, sub) : sub.name === "create" ? await createEvent(env, i, sub, deps) : sub.name === "mirror" ? await mirrorCommand(env, i, sub, deps) : sub.name === "upcoming" ? await upcomingCommand(env, i, sub, deps) : await imageCommand(env, i, sub, deps); }
        catch (e) { console.error(e); msg = "❌ Something went wrong on RUIN's server. Try again in a minute."; }
        await editOriginal(env, i.token, msg).catch((e) => console.error(e));
      })());
      return reply({ type: 5, data: { flags: EPHEMERAL } });
    }
  }
  if (i.type === 3 && i.data && /^su:/.test(i.data.custom_id || "")) {
    const content = await signUp(env, i, ctx, deps, i.data.custom_id.slice(3, -2), i.data.custom_id.slice(-1));
    ctx.waitUntil(trackReply(env, i, "ev:" + i.data.custom_id.slice(3, -2)).catch((e) => console.error(e)));
    return reply({ type: 4, data: { content, flags: EPHEMERAL, allowed_mentions: { parse: [] } } });
  }
  // Sync from App on an upcoming events message: /event sync, as a button
  if (i.type === 3 && i.data && i.data.custom_id === "fromapp") {
    return (await elsewhere(env, i)) || (await openSync(env, i));
  }
  // Sync to App on an upcoming events message: for whoever may sign up
  if (i.type === 3 && i.data && i.data.custom_id === "app") {
    const allowed = await hasSignupRole(env, i);
    const r = allowed.ok ? await appReply(env, deps.origin) : { content: "❌ " + allowed.why.replace(/ can sign up /, " can copy the app data ").replace(/ to sign up /, " to copy the app data ") };
    ctx.waitUntil(trackReply(env, i, "app").catch((e) => console.error(e)));
    return reply({ type: 4, data: { ...r, flags: EPHEMERAL | (r.flags || 0), allowed_mentions: { parse: [] } } });
  }
  // Sign up on an upcoming events message: a pop-up, then what was picked in it
  if (i.type === 3 && i.data && /^op:/.test(i.data.custom_id || "")) {
    const r = await mayJoin(env, i, deps, i.data.custom_id.slice(3));
    if (!r.error) return reply(signupPopup(await deps.shownEvent(env, r.row), r.link.guid));
    ctx.waitUntil(trackReply(env, i, "list").catch((e) => console.error(e)));
    return reply({ type: 4, data: { content: r.error, flags: EPHEMERAL, allowed_mentions: { parse: [] } } });
  }
  if (i.type === 5 && i.data && /^sg:/.test(i.data.custom_id || "")) {
    const content = await signUp(env, i, ctx, deps, i.data.custom_id.slice(3), String(chosen(i.data, "role") || ""));
    ctx.waitUntil(trackReply(env, i, "list").catch((e) => console.error(e)));
    return reply({ type: 4, data: { content, flags: EPHEMERAL, allowed_mentions: { parse: [] } } });
  }
  if (i.type === 5 && i.data && /^img:/.test(i.data.custom_id || "")) {
    const eventId = i.data.custom_id.slice(4);
    ctx.waitUntil(trackReply(env, i, "image:" + eventId).catch((e) => console.error(e)));
    ctx.waitUntil((async () => {
      let msg;
      try { msg = await setPicture(env, i, eventId, chosen(i.data, "picture"), deps); }
      catch (e) { console.error(e); msg = "❌ Something went wrong on RUIN's server. Try again in a minute."; }
      await editOriginal(env, i.token, msg).catch((e) => console.error(e));
    })());
    return reply({ type: 5, data: { flags: EPHEMERAL } });
  }
  if (i.type === 5 && i.data && i.data.custom_id === "muster_sync") {
    // answer within Discord's 3 seconds, then do the work and fill in the reply
    ctx.waitUntil(trackReply(env, i, "sync").catch((e) => console.error(e)));
    ctx.waitUntil((async () => {
      let msg;
      try { msg = await handlePaste(env, i, deps); } catch (e) { console.error(e); msg = "❌ Something went wrong on RUIN's server. Try again in a minute."; }
      await editOriginal(env, i.token, msg).catch((e) => console.error(e));
    })());
    return reply({ type: 5, data: { flags: EPHEMERAL } });
  }
  return reply({ type: 4, data: { content: "RUIN Herald doesn't know that command yet.", flags: EPHEMERAL } });
}

// The test bot has one more: /event chat-check (chatcheck.js).
export const commandsFor = (env) => (isTest(env) ? COMMANDS.map((c) => (c === EVENT_COMMAND ? { ...c, options: [...c.options, CHAT_CHECK] } : c)) : COMMANDS);

// Registers the commands with Discord once per COMMANDS_VERSION (called from
// the cron job). The set replaces the old one: /muster sync and
// /link-character are gone, now /event sync and /event link.
export async function registerCommands(env, force = false) {
  if (!env.DISCORD_BOT_TOKEN || !env.DISCORD_APP_ID) return { skipped: "bot token or app id missing" };
  const row = await env.DB.prepare("SELECT v FROM settings WHERE k = 'commands_v'").first();
  if (!force && row && row.v === COMMANDS_VERSION) return { skipped: "already registered" };
  const base = env.DISCORD_API || "https://discord.com/api/v10";
  const res = await fetch(`${base}/applications/${env.DISCORD_APP_ID}/commands`, {
    method: "PUT",
    headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(commandsFor(env)),
  });
  if (!res.ok) throw new Error(`registering commands: ${res.status} ${await res.text()}`);
  await env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES ('commands_v', ?)").bind(COMMANDS_VERSION).run();
  return { registered: COMMANDS.map((c) => c.name) };
}

// ---------------------------------------------------------------------------
// Signing up with the buttons on event posts
// ---------------------------------------------------------------------------
function howToLink(code) {
  return "To sign up from Discord, link your character once:\n" +
    `**1.** In WoW, type \`/event link ${code}\`\n` +
    "**2.** When an officer's RUIN Scribe next syncs (usually within minutes), click again.\n" +
    "The code works for 7 days. Use `/event link` for a new one.";
}

async function linkReply(env, i) {
  const user = (i.member && i.member.user) || {};
  const role = await hasSignupRole(env, i);
  if (!role.ok) return "❌ " + role.why;
  const link = await linkOf(env, user.id);
  const code = await issueCode(env, user);
  return (link ? `You're linked to **${link.name}**. To link another character instead:\n` : "") + howToLink(code);
}

// May this member sign up for this event? { row, link }, or { error } to show.
async function mayJoin(env, i, deps, eventId) {
  const user = (i.member && i.member.user) || {};
  const allowed = await hasSignupRole(env, i);
  if (!allowed.ok) return { error: "❌ " + allowed.why };
  const link = await linkOf(env, user.id);
  if (!link) return { error: howToLink(await issueCode(env, user)) };
  const row = await env.DB.prepare("SELECT * FROM events WHERE id = ?").bind(eventId).first();
  const nowS = Math.floor(Date.now() / 1000);
  if (!row || !row.alive || nowS >= row.at + deps.keepAfter) return { error: "That event has ended or was deleted." };
  return { row, link };
}

async function signUp(env, i, ctx, deps, eventId, role) {
  if (role === "D") return "DPS is now Melee or Ranged: the post's buttons update within a few minutes.";
  if (!["T", "H", "M", "R", "X"].includes(role) || !eventId) return "❌ That button is out of date.";
  const r = await mayJoin(env, i, deps, eventId);
  if (r.error) return r.error;
  const { row, link } = r;
  const ev = JSON.parse(row.data);
  await recordSignup(env, eventId, link, role);
  ctx.waitUntil(deps.syncDiscord(env, [eventId]).catch((e) => console.error(e)));
  const title = String(ev.title || "the event").replace(/[*_~`|]/g, "");
  const later = "\nMuster in game gets it when an officer's RUIN Scribe next syncs.";
  if (role === "X") return `Withdrew **${link.name}** from **${title}**.` + later;
  const event = await interestedLink(env, i, eventId).catch((e) => { console.error(e); return null; });
  return `✅ Signed up **${link.name}** as **${ROLE[role]}** for **${title}** (<t:${ev.at}:f>).` + later +
    (event ? `\nDiscord only lets you mark yourself Interested. One more click does it: ${event}` : "");
}
