import test from "node:test";
import assert from "node:assert/strict";
import { chatCheck } from "../src/chatcheck.js";

const MANAGE = String(1n << 5n), VIEW = String(1n << 10n);
const ask = (permissions = MANAGE, seen = VIEW) => [{ member: { permissions }, data: { resolved: { channels: { 5: { permissions: seen } } } } }, { options: [{ name: "channel", value: "5" }] }];
const env = { HERALD: "test", DISCORD_BOT_TOKEN: "x" };
async function withDiscord(answers, run) {
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => { const a = answers[new URL(url).pathname.replace("/api/v10", "")]; return new Response(JSON.stringify(a.body), { status: a.status || 200 }); };
  try { return await run(); } finally { globalThis.fetch = real; }
}
const line = (content) => ({ type: 0, flags: 0, timestamp: "2027-01-02T05:00:00Z", author: { username: "Evan `Ash`" }, application_id: "9", content });

test("shows what was read, private and short", async () => {
  const r = await withDiscord({ "/channels/5/messages": { body: [line("RUIN test 123"), ...Array(9).fill(line("x".repeat(2000)))] }, "/applications/@me": { body: { flags: 1 << 19 } } }, () => chatCheck(env, ...ask()));
  assert.match(r, /Intent: on/); assert.match(r, /RUIN test 123/); assert.match(r, /app 9/); assert.ok(r.length <= 2000);
});
test("says when text is hidden", async () => {
  const r = await withDiscord({ "/channels/5/messages": { body: [line("")] }, "/applications/@me": { body: { flags: 0 } } }, () => chatCheck(env, ...ask()));
  assert.match(r, /\*\*off\*\*/); assert.match(r, /no text/);
});
test("refusals", async () => {
  assert.match(await chatCheck(env, ...ask("0")), /Manage Server/);
  assert.match(await chatCheck(env, ...ask(MANAGE, "0")), /you can see/);
  const r = await withDiscord({ "/channels/5/messages": { status: 403, body: { message: "Missing Access", code: 50001 } } }, () => chatCheck(env, ...ask()));
  assert.match(r, /Read Message History/); assert.match(r, /50001/);
});
