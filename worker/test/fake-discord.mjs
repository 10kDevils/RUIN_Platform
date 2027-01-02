// A stand-in for Discord's REST API, for local end-to-end tests.
// Logs every call to stdout and keeps messages in memory; GET /_messages lists them.
import http from "node:http";
import crypto from "node:crypto";

const port = Number(process.argv[2] || 8788);
const messages = new Map();
let next = 1000;
const replies = [], said = [];

const removed = [];
const buttons = {};
const byToken = {};                     // interaction token -> latest reply text
const sched = new Map();                // Discord events (guild scheduled events)
let forbidSched = false;
const threads = new Map();              // id -> { name, parent, archived }
const goneThreads = new Set();
const emojis = [{ id: "77", name: "class_warrior" }, { id: "79", name: "warrior" }, { id: "78", name: "tank" }];     // one already there, as after an interrupted upload
const shut = new Set();                 // channels the bot may not use
let forbidThreads = false, forbidFiles = false;
const fits = (m) => (m?.embeds?.[0]?.description || "").length <= 4096;
// a 1x1 PNG, served as an "attachment" for picture tests
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", async () => {
    let body = Buffer.concat(chunks).toString(), file = null;
    if (/^multipart/.test(req.headers["content-type"] || "")) {
      const form = await new Response(Buffer.concat(chunks), { headers: { "Content-Type": req.headers["content-type"] } }).formData();
      body = form.get("payload_json");
      file = { name: form.get("files[0]").name, text: await form.get("files[0]").text() };
    }
    const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(obj ? JSON.stringify(obj) : ""); };
    if (req.url === "/_messages") return send(200, [...messages.entries()].map(([id, m]) => ({ id, ...m })));
    // guild chat (e2e-guildchat): lines said in a linked channel, members and the server
    if (req.url.startsWith("/_say/")) { const m = { id: String(1000000 + said.length), type: 0, flags: 65536, application_id: "1384671873593512078", timestamp: new Date().toISOString(), ...JSON.parse(body) }; said.push({ ...m, on: req.url.slice(6) }); return send(200, m); }
    const rd = req.url.match(/^\/channels\/(\w+)\/messages\?limit=(\d+)(?:&after=(\d+))?$/);
    if (rd && req.method === "GET") {
      if (shut.has(rd[1])) return send(403, { message: "Missing Access", code: 50001 });
      const there = said.filter((m) => m.on === rd[1] && (!rd[3] || BigInt(m.id) > BigInt(rd[3])));
      return send(200, (rd[3] ? there.slice(0, +rd[2]) : there.slice(-rd[2])).reverse());
    }
    const del = req.url.match(/^\/channels\/(777)\/messages\/([\w-]+)$/);
    if (del && (req.method === "DELETE" || del[2] === "bulk-delete")) {
      if (shut.has("nodelete")) return send(403, { message: "Missing Permissions", code: 50013 });
      const ids = del[2] === "bulk-delete" ? JSON.parse(body).messages : [del[2]];
      if (del[2] === "bulk-delete" && (ids.length < 2 || ids.length > 100)) return send(400, { message: "Invalid Form Body" });
      for (const id of ids) { const k = said.findIndex((m) => m.id === id); if (k >= 0) said[k].on = "gone"; }
      return send(204);
    }
    if (req.url === "/_said") return send(200, said.filter((m) => m.on === "777"));
    if (req.url === "/applications/@me") return send(200, { flags: 1 << 19 });
    if (/^\/guilds\/\w+$/.test(req.url)) return send(200, { id: req.url.slice(8), owner_id: "1", roles: [{ id: req.url.slice(8), name: "@everyone", permissions: "1024" }, { id: "r-officer", name: "Officer", permissions: "0" }, { id: "r-test", name: "Test Server Role", permissions: "0" }] });
    const gm = req.url.match(/^\/guilds\/\w+\/members\/(\w+)$/);
    if (gm) return gm[1] === "404" ? send(404, { message: "Unknown Member" }) : send(200, { roles: gm[1] === "60" ? ["r-officer"] : ["r-test"] });
    if (/^\/guilds\/\w+\/roles$/.test(req.url)) return send(200, [{ id: "r-test", name: "Test Server Role" }, { id: "r-officer", name: "Officer" }, { id: "r-vip", name: "VIP" }]);
    if (req.url === "/_img/cover.png") { res.writeHead(200, { "Content-Type": "image/png" }); return res.end(PNG); }
    if (req.url === "/_sched") return send(200, [...sched.values()]);
    if (req.url === "/_forbid_sched") { forbidSched = !forbidSched; return send(200, { forbidSched }); }
    if (req.url.startsWith("/_reply/")) return send(200, { content: byToken[req.url.slice(8)] ?? null, components: buttons[req.url.slice(8)] });
    if (req.url === "/_threads") return send(200, [...threads.entries()].map(([id, t]) => ({ id, ...t })));
    if (req.url === "/_forbid_threads") { forbidThreads = !forbidThreads; return send(200, { forbidThreads }); }
    if (req.url === "/_forbid_files") { forbidFiles = !forbidFiles; return send(200, { forbidFiles }); }
    if (req.url.startsWith("/_shut/")) { const c = req.url.slice(7); if (!shut.delete(c)) shut.add(c); return send(200, {}); }
    if (req.url.startsWith("/_archive/")) { threads.get(req.url.slice(10)).archived = true; return send(200, {}); }
    if (req.url.startsWith("/_delete_thread/")) { const id = req.url.slice(16); threads.delete(id); goneThreads.add(id); for (const [k, m] of messages) if (m.channel === id) messages.delete(k); return send(200, {}); }
    if (req.url.startsWith("/_delete_message/")) { messages.delete(req.url.slice(17)); return send(200, {}); }
    const st = req.url.match(/^\/channels\/(\w+)\/messages\/(\w+)\/threads$/);
    if (st && req.method === "POST") {
      if (forbidThreads) return send(403, { message: "Missing Permissions", code: 50013 });
      if (!messages.has(st[2])) return send(404, { message: "Unknown Message", code: 10008 });
      if (threads.has(st[2])) return send(400, { message: "A thread has already been created for this message", code: 160004 });
      threads.set(st[2], { name: JSON.parse(body).name, parent: st[1], archived: false });
      console.log("POST thread", JSON.parse(body).name);
      return send(200, { id: st[2] });
    }
    const mb = req.url.match(/^\/channels\/(\w+)\/thread-members\/(\w+)$/);
    if (mb && req.method === "PUT") {
      const t = threads.get(mb[1]);
      if (!t) return send(404, { message: "Unknown Channel", code: 10003 });
      (t.members = t.members || []).push(mb[2]);
      return send(204);
    }
    const ch = req.url.match(/^\/channels\/(\w+)$/);
    if (ch && goneThreads.has(ch[1])) return send(404, { message: "Unknown Channel", code: 10003 });
    if (ch && req.method === "PATCH") { Object.assign(threads.get(ch[1]), JSON.parse(body)); console.log("PATCH thread", body); return send(200, { id: ch[1] }); }
    if (ch && req.method === "GET") return send(200, { id: ch[1], guild_id: "680969721348227075" });
    if (req.url.startsWith("/_interested/")) { const [, , ev, u] = req.url.split("/"); sched.get(ev).users = u.split(",").filter(Boolean); return send(200, {}); }
    if (/^\/guilds\/\w+\/scheduled-events\?with_user_count=true$/.test(req.url)) return send(200, [...sched.values()].map((e) => ({ ...e, user_count: (e.users || []).length })));
    const all = req.url.match(/^\/guilds\/\w+\/scheduled-events\/(\w+)\/users\?limit=100&with_member=true&after=(\d+)$/);
    if (all) return send(200, (sched.get(all[1])?.users || []).filter((u) => BigInt(u) > BigInt(all[2])).sort((a, b) => a - b).slice(0, 100).map((u) => ({ user: { id: u }, member: { roles: u === "703" ? [] : ["r-test"] } })));
    const eu = req.url.match(/^\/guilds\/\w+\/scheduled-events\/(\w+)\/users\?limit=1&after=(\d+)$/);
    if (eu) return send(200, (sched.get(eu[1])?.users || []).filter((u) => BigInt(u) > BigInt(eu[2])).slice(0, 1).map((u) => ({ guild_scheduled_event_id: eu[1], user: { id: u } })));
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
    if (/^\/applications\/\w+\/emojis$/.test(req.url)) {
      if (req.method === "GET") return send(200, { items: emojis });
      const e = JSON.parse(body);
      if (emojis.some((x) => x.name === e.name) || !/^data:image\/png;base64,iVBOR/.test(e.image)) return send(400, { message: "Invalid Form Body", code: 50035 });
      emojis.push({ id: String(next++), name: e.name });
      return send(201, emojis[emojis.length - 1]);
    }
    const de = req.url.match(/^\/applications\/\w+\/emojis\/(\w+)$/);
    if (de && req.method === "DELETE") { const k = emojis.findIndex((e) => e.id === de[1]); if (k >= 0) emojis.splice(k, 1); return send(204); }
    if (req.url === "/_emojis") return send(200, emojis);
    if (req.url.startsWith("/applications/")) { console.log(req.method, req.url, "commands:", JSON.parse(body).map((c) => c.name).join(",")); return send(200, JSON.parse(body)); }
    if (req.url === "/_removed") return send(200, removed);
    if (req.url.startsWith("/webhooks/") && req.method === "DELETE") { const tok = req.url.split("/")[3]; console.log("DELETE interaction reply", tok); removed.push(tok); return send(204); }
    if (req.url.startsWith("/webhooks/")) { const msg = JSON.parse(body); console.log(req.method, "interaction reply:", msg.content); replies.push(msg.content); byToken[req.url.split("/")[3]] = msg.content; buttons[req.url.split("/")[3]] = msg.components; return send(200, {}); }
    if (req.url === "/_replies") return send(200, replies);
    const m = req.url.match(/^\/channels\/(\w+)\/messages(?:\/(\w+))?$/);
    if (!m) return send(404, { message: "Unknown" });
    if (goneThreads.has(m[1])) return send(404, { message: "Unknown Channel", code: 10003 });
    if (shut.has(m[1])) return send(403, { message: "Missing Access", code: 50001 });
    const msg = body ? JSON.parse(body) : null;
    if (!fits(msg)) return send(400, { message: "Invalid Form Body", code: 50035 });
    if (msg?.attachments && forbidFiles) return send(403, { message: "Missing Permissions", code: 50013 });
    if (msg && msg.attachments) { msg.file = file; delete msg.attachments; }
    const th = threads.get(m[1]);
    if (th && th.archived && req.method === "PATCH") return send(400, { message: "Thread is archived", code: 50083 });
    if (th && th.archived && req.method === "POST") th.archived = false;
    console.log(req.method, req.url, msg?.embeds?.[0]?.title || msg?.content || "");
    if (req.method === "POST") { const id = String(next++); messages.set(id, { ...msg, channel: m[1] }); return send(200, { id }); }
    if (!messages.has(m[2])) return send(404, { message: "Unknown Message" });
    if (req.method === "PATCH") { messages.set(m[2], { ...messages.get(m[2]), ...msg, channel: m[1] }); return send(200, { id: m[2] }); }
    if (req.method === "DELETE") { messages.delete(m[2]); return send(204); }
    send(405, {});
  });
}).listen(port, () => console.log("fake discord on", port));
