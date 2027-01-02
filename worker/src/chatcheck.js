// /event chat-check (the test bot only): reads the last messages of a channel
// linked to a guild's in-game chat and says what RUIN Herald can see of them.
// A trial for syncing events through guild chat: bots can't post in a linked
// channel (Discord error 20062), so reading it is the only way in. Nothing is
// stored, and the answer is private. Manage Server.

import { Discord } from "./discord.js";
import { mayManage } from "./mirrors.js";

export const CHAT_CHECK = {
  type: 1, name: "chat-check", description: "Test: what can RUIN Herald read in a channel linked to guild chat?",
  options: [{ type: 7, name: "channel", description: "The linked channel", required: true, channel_types: [0] }],
};
export const isTest = (env) => env.HERALD === "test";

const LOOK = 10, VIEW = 1n << 10n, ADMINISTRATOR = 1n << 3n;
const CONTENT = (1 << 18) | (1 << 19);          // the application's Message Content Intent
const quote = (s, n) => "`" + String(s).replace(/`/g, "'").replace(/\s+/g, " ").slice(0, n) + "`";

export async function chatCheck(env, i, sub) {
  if (!mayManage(i)) return "❌ Only members with Manage Server can use this.";
  const id = String((sub.options || []).find((o) => o.name === "channel")?.value || "");
  const picked = i.data.resolved?.channels?.[id];
  const perms = BigInt(picked?.permissions || "0");
  if (!/^\d+$/.test(id) || !picked || !(perms & (VIEW | ADMINISTRATOR))) return "❌ Pick a channel you can see.";
  const discord = new Discord(env, id);
  let list;
  try { list = await discord.call("GET", `/channels/${id}/messages?limit=${LOOK}`); } catch (e) {
    if (/\b403\b/.test(String(e))) return `❌ Discord won't let RUIN Herald read <#${id}>. It needs View Channel and Read Message History there.\n${quote(String(e.message).split(": ").slice(1).join(": "), 200)}`;
    throw e;
  }
  if (!Array.isArray(list)) return "❌ That channel doesn't exist any more.";
  const app = await discord.call("GET", "/applications/@me").catch(() => ({}));
  const intent = app.flags === undefined ? "unknown" : app.flags & CONTENT ? "on" : "**off**: message text stays hidden until it's on";
  const lines = [`Read ${list.length} message${list.length === 1 ? "" : "s"} in <#${id}>. Message Content Intent: ${intent}.`];
  for (const m of list) {
    const a = m.author || {};
    const facts = [`type ${m.type}`, `flags ${m.flags || 0}`, a.bot && "bot", m.webhook_id && "webhook", m.application_id && `app ${m.application_id}`, m.application?.name && `from ${quote(m.application.name, 30)}`].filter(Boolean);
    const line = `• <t:${Math.floor(Date.parse(m.timestamp) / 1000) || 0}:t> ${quote(a.global_name || a.username || "?", 32)} (${facts.join(", ")}): ${m.content ? quote(m.content, 120) : "*no text*"}`;
    if (lines.join("\n").length + line.length > 1900) break;
    lines.push(line);
  }
  return lines.join("\n");
}
