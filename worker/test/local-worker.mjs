// Runs the Worker in Node, for the end-to-end tests, when wrangler isn't at
// hand: a stand-in for D1 on Node's built-in SQLite (in memory), the Worker's
// fetch handler behind a plain HTTP server, and its cron on demand.
//   node test/local-worker.mjs <port> <fake discord url> <public key hex>
//   POST /__scheduled runs the cron job once.
//   POST /__sql {sql, args} runs SQL on the stand-in D1 (tests only: sets up
//   states that would otherwise take hours, like an event that started long ago).
import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/index.js";

const [port, discordApi, publicKey] = process.argv.slice(2);
const sqlite = new DatabaseSync(":memory:");

class Statement {
  constructor(sql, args = []) { this.sql = sql; this.args = args; }
  bind(...args) { return new Statement(this.sql, args.map((a) => (a === undefined ? null : typeof a === "boolean" ? Number(a) : a))); }
  _stmt() { return sqlite.prepare(this.sql); }
  async first(col) {
    const row = this._stmt().get(...this.args);
    if (!row) return null;
    const out = { ...row };
    return col ? out[col] : out;
  }
  async all() { return { results: this._stmt().all(...this.args).map((r) => ({ ...r })), success: true }; }
  async run() { const r = this._stmt().run(...this.args); return { success: true, meta: { changes: r.changes } }; }
}
const DB = {
  prepare: (sql) => new Statement(sql),
  async batch(stmts) {
    sqlite.exec("BEGIN");
    try {
      const out = [];
      for (const s of stmts) out.push(/^\s*select/i.test(s.sql) ? await s.all() : await s.run());
      sqlite.exec("COMMIT");
      return out;
    } catch (e) { sqlite.exec("ROLLBACK"); throw e; }
  },
};

const env = {
  DB,
  DISCORD_API: discordApi,
  DISCORD_BOT_TOKEN: "test-token",
  DISCORD_APP_ID: "1579888119602225174",
  DISCORD_PUBLIC_KEY: publicKey,
  ADMIN_SECRET: "adminsecret",
  EVENTS_CHANNEL_ID: "111",
  ROSTER_CHANNEL_ID: "222",
  SIGNUP_ROLE: "Citizen, Test Server Role",
  EVENT_ROLES: "Test Server Role, VIP",
  SYNC_ROLES: "Officer",
  DEFAULT_TIMEZONE: "America/Los_Angeles",
};

const pending = new Set();
const ctx = { waitUntil: (p) => { const q = Promise.resolve(p).catch((e) => console.error(e)).finally(() => pending.delete(q)); pending.add(q); } };

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  if (req.url === "/__sql") {
    const { sql, args = [] } = JSON.parse(body.toString() || "{}");
    const st = DB.prepare(sql).bind(...args);
    const out = /^\s*select/i.test(sql) ? await st.all() : await st.run();
    res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify(out));
  }
  if (req.url.startsWith("/__scheduled")) {
    await worker.scheduled({}, env, ctx);
    while (pending.size) await Promise.all([...pending]);
    res.writeHead(200); return res.end("ok");
  }
  const r = await worker.fetch(new Request("http://local" + req.url, {
    method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body,
  }), env, ctx);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(Number(port), () => console.log("local worker on", port));
