// A stand-in for Discord's REST API, for local end-to-end tests.
// Logs every call to stdout and keeps messages in memory; GET /_messages lists them.
import http from "node:http";

const port = Number(process.argv[2] || 8788);
const messages = new Map();
let next = 1000;

http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(obj ? JSON.stringify(obj) : ""); };
    if (req.url === "/_messages") return send(200, [...messages.entries()].map(([id, m]) => ({ id, ...m })));
    const m = req.url.match(/^\/channels\/(\w+)\/messages(?:\/(\w+))?$/);
    if (!m) return send(404, { message: "Unknown" });
    const msg = body ? JSON.parse(body) : null;
    console.log(req.method, req.url, msg?.embeds?.[0]?.title || msg?.content || "");
    if (req.method === "POST") { const id = String(next++); messages.set(id, msg); return send(200, { id }); }
    if (!messages.has(m[2])) return send(404, { message: "Unknown Message" });
    if (req.method === "PATCH") { messages.set(m[2], msg); return send(200, { id: m[2] }); }
    if (req.method === "DELETE") { messages.delete(m[2]); return send(204); }
    send(405, {});
  });
}).listen(port, () => console.log("fake discord on", port));
