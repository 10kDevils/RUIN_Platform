// A stand-in for Discord's REST API, for local end-to-end tests.
// Logs every call to stdout and keeps messages in memory; GET /_messages lists them.
import http from "node:http";
import crypto from "node:crypto";

const port = Number(process.argv[2] || 8788);
const messages = new Map();
let next = 1000;
const replies = [];

const removed = [];
const byToken = {};                     // interaction token -> latest reply text
const sched = new Map();                // Discord events (guild scheduled events)
let forbidSched = false;
// a 1x1 PNG, served as an "attachment" for picture tests
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(obj ? JSON.stringify(obj) : ""); };
    if (req.url === "/_messages") return send(200, [...messages.entries()].map(([id, m]) => ({ id, ...m })));
    if (/^\/guilds\/\w+\/roles$/.test(req.url)) return send(200, [{ id: "r-test", name: "Test Server Role" }, { id: "r-officer", name: "Officer" }, { id: "r-vip", name: "VIP" }]);
    if (req.url === "/_img/cover.png") { res.writeHead(200, { "Content-Type": "image/png" }); return res.end(PNG); }
    if (req.url === "/_sched") return send(200, [...sched.values()]);
    if (req.url === "/_forbid_sched") { forbidSched = !forbidSched; return send(200, { forbidSched }); }
    if (req.url.startsWith("/_reply/")) return send(200, { content: byToken[req.url.slice(8)] ?? null });
    const ch = req.url.match(/^\/channels\/(\w+)$/);
    if (ch && req.method === "GET") return send(200, { id: ch[1], guild_id: "680969721348227075" });
    const se = req.url.match(/^\/guilds\/(\w+)\/scheduled-events(?:\/(\w+))?$/);
    if (se) {
      if (forbidSched) return send(403, { message: "Missing Permissions", code: 50013 });
      const b = body ? JSON.parse(body) : {};
      const withImage = (cur) => {
        if (b.image === null) return { ...cur, ...b, image: null };
        if (typeof b.image === "string") return { ...cur, ...b, image: "h" + crypto.createHash("sha1").update(b.image).digest("hex").slice(0, 10), imageBytes: b.image.length };
        return { ...cur, ...b, image: cur.image ?? null };
      };
      if (req.method === "POST") { const id = "s" + next++; const ev = withImage({ id, guild_id: se[1] }); sched.set(id, ev); console.log("POST scheduled event", ev.name); return send(200, ev); }
      if (!sched.has(se[2])) return send(404, { message: "Unknown Guild Scheduled Event", code: 10070 });
      if (req.method === "PATCH") { const ev = withImage(sched.get(se[2])); sched.set(se[2], ev); console.log("PATCH scheduled event", ev.name); return send(200, ev); }
      if (req.method === "DELETE") { sched.delete(se[2]); console.log("DELETE scheduled event", se[2]); return send(204); }
    }
    if (req.url.startsWith("/applications/")) { console.log(req.method, req.url, "commands:", JSON.parse(body).map((c) => c.name).join(",")); return send(200, JSON.parse(body)); }
    if (req.url === "/_removed") return send(200, removed);
    if (req.url.startsWith("/webhooks/") && req.method === "DELETE") { const tok = req.url.split("/")[3]; console.log("DELETE interaction reply", tok); removed.push(tok); return send(204); }
    if (req.url.startsWith("/webhooks/")) { const msg = JSON.parse(body); console.log(req.method, "interaction reply:", msg.content); replies.push(msg.content); byToken[req.url.split("/")[3]] = msg.content; return send(200, {}); }
    if (req.url === "/_replies") return send(200, replies);
    const m = req.url.match(/^\/channels\/(\w+)\/messages(?:\/(\w+))?$/);
    if (!m) return send(404, { message: "Unknown" });
    const msg = body ? JSON.parse(body) : null;
    console.log(req.method, req.url, msg?.embeds?.[0]?.title || msg?.content || "");
    if (req.method === "POST") { const id = String(next++); messages.set(id, { ...msg, channel: m[1] }); return send(200, { id }); }
    if (!messages.has(m[2])) return send(404, { message: "Unknown Message" });
    if (req.method === "PATCH") { messages.set(m[2], { ...msg, channel: m[1] }); return send(200, { id: m[2] }); }
    if (req.method === "DELETE") { messages.delete(m[2]); return send(204); }
    send(405, {});
  });
}).listen(port, () => console.log("fake discord on", port));
