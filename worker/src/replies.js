// RUIN Herald's private replies ("Signed up … as Tank", "Withdrew …", how to
// link) pile up in a member's channel view. They go away:
//   - at once when the same member gets a newer reply on the same topic (the
//     same event's buttons, /link-character, /muster sync), since the newer
//     one says where they stand now;
//   - after REPLY_LIFE otherwise, removed by the 5-minute timer.
// Discord allows removing a reply only while its interaction token is valid
// (15 minutes), so REPLY_LIFE plus the timer's 5 minutes stays inside that.
const now = () => Math.floor(Date.now() / 1000);
export const REPLY_LIFE = 5 * 60;
const TOKEN_LIFE = 15 * 60;

async function removeReply(env, token) {
  const base = env.DISCORD_API || "https://discord.com/api/v10";
  const res = await fetch(`${base}/webhooks/${env.DISCORD_APP_ID}/${token}/messages/@original`, { method: "DELETE" });
  // 404: dismissed already, or the token ran out; either way it's done
  if (!res.ok && res.status !== 404) throw new Error(`removing a reply: ${res.status}`);
}

// Call when answering interaction i; removes older replies on the same topic.
export async function trackReply(env, i, topic) {
  const user = ((i.member && i.member.user) || i.user || {}).id;
  if (!user || !i.token || !env.DISCORD_APP_ID) return;
  const older = (await env.DB.prepare("SELECT token FROM replies WHERE discord_id = ? AND topic = ? AND token != ?").bind(user, topic, i.token).all()).results;
  await env.DB.prepare("INSERT OR REPLACE INTO replies (token, discord_id, topic, t) VALUES (?, ?, ?, ?)").bind(i.token, user, topic, now()).run();
  for (const r of older) {
    try { await removeReply(env, r.token); } catch (e) { console.error(e); continue; }
    await env.DB.prepare("DELETE FROM replies WHERE token = ?").bind(r.token).run();
  }
}

// From the timer: replies older than REPLY_LIFE.
export async function expireReplies(env) {
  const t = now();
  const due = (await env.DB.prepare("SELECT token FROM replies WHERE t <= ? AND t > ?").bind(t - REPLY_LIFE, t - TOKEN_LIFE).all()).results;
  for (const r of due) {
    try { await removeReply(env, r.token); } catch (e) { console.error(e); continue; }
    await env.DB.prepare("DELETE FROM replies WHERE token = ?").bind(r.token).run();
  }
  await env.DB.prepare("DELETE FROM replies WHERE t <= ?").bind(t - TOKEN_LIFE).run();
  return due.length;
}
