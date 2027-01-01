// End-to-end: a thread per guild in the roster channel (222). A local Worker +
// fake Discord. Run: sh test/e2e.sh rosters
const [worker, fake] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (c, l) => { if (c) { pass++; console.log("  ok   " + l); } else { fail++; console.log("  FAIL " + l); } };
const nowS = () => Math.floor(Date.now() / 1000);
const get = async (p) => (await fetch(fake + p)).json();
const sql = async (q, ...args) => (await fetch(worker + "/__sql", { method: "POST", body: JSON.stringify({ sql: q, args }) })).json();
const tick = () => fetch(worker + "/__scheduled");
const health = async () => (await fetch(worker + "/health")).json();

const admin = { Authorization: "Bearer adminsecret", "Content-Type": "application/json" };
const sc = await (await fetch(worker + "/admin/scribes", { method: "POST", headers: admin, body: JSON.stringify({ name: "Officer PC" }) })).json();
let t = nowS() - 5000;
const roster = (guild, n, online = 1) => ({ guild, t, members: Array.from({ length: n }, (_, i) => ({ n: `${guild} Member${i}`, l: 60, c: "WARRIOR", on: i < online, h: i < online ? undefined : i })) });
const up = async (...rosters) => {
  t += 10;
  for (const r of rosters) r.t = t;
  const r = await (await fetch(worker + "/ingest", { method: "POST", headers: { Authorization: "Bearer " + sc.token, "Content-Type": "application/json" }, body: JSON.stringify({ events: [], snap: t, rosters }) })).json();
  if (!r.ok || r.ignored) throw new Error(JSON.stringify(r));
};
// what Discord holds: channel posts, and each thread by name with its messages
const look = async () => {
  const msgs = await get("/_messages"), threads = await get("/_threads");
  return {
    posts: msgs.filter((m) => m.channel === "222"),
    threads: threads.map((x) => ({ ...x, pages: msgs.filter((m) => m.channel === x.id) })),
    open: (name) => look.last.threads.filter((x) => x.name === name && !x.archived),
  };
};
const see = async () => (look.last = await look());

console.log("Without permission to make threads");
// two posts from before threads
for (const id of ["a", "b"]) {
  const r = await (await fetch(fake + "/channels/222/messages", { method: "POST", body: JSON.stringify({ content: "old roster " + id }) })).json();
  look[id] = r.id;
}
await sql("INSERT INTO settings (k, v) VALUES ('roster_layout', ?)", JSON.stringify([look.a, look.b].map((id) => ({ guild: "X", id, hash: "x", channel: "222" }))));
await fetch(fake + "/_forbid_threads");
await up(roster("Ashen Order", 3), roster("Briar Fang", 2));
await tick();
let d = await see();
check(/Create Public Threads/.test((await health()).rosters), "/health says what's missing");
check(d.posts.filter((m) => /^old roster/.test(m.content)).length === 2, "the old posts stay until the threads are up");
await tick();
d = await see();
check(d.posts.filter((m) => /^\*\*/.test(m.content)).length === 1, "retrying doesn't post the guild again");
await fetch(fake + "/_forbid_threads");

console.log("Threads");
await tick();
d = await see();
check((await health()).rosters === true, "/health is clear once it's allowed");
check(d.threads.length === 2 && d.open("Ashen Order").length === 1 && d.open("Briar Fang").length === 1, "one thread per guild, named after it");
check(d.posts.length === 2 && d.posts.every((m) => d.threads.some((x) => x.id === m.id && x.parent === "222")), "the channel holds one post per guild with its thread, and the old posts are gone");
const ash = d.open("Ashen Order")[0];
check(ash.pages.length === 1 && /Ashen Order Member0/.test(ash.pages[0].embeds[0].description) && !/Briar/.test(JSON.stringify(ash.pages)), "each thread has its own guild's roster only");
check(/3 members · 1 online/.test(d.posts.find((m) => m.id === ash.id).content), "the channel post shows members and who's online");

console.log("Updates");
await up(roster("Ashen Order", 4, 2), roster("Briar Fang", 2));
await tick();
d = await see();
check(d.threads.length === 2 && d.posts.length === 2 && d.open("Ashen Order")[0].pages[0].id === ash.pages[0].id, "edited in place");
check(/Member3/.test(d.open("Ashen Order")[0].pages[0].embeds[0].description) && /4 members · 2 online/.test(d.posts.find((m) => m.id === ash.id).content), "with the new roster");
await fetch(fake + "/_archive/" + ash.id);
await up(roster("Ashen Order", 5), roster("Briar Fang", 2));
await tick();
d = await see();
check(d.open("Ashen Order").length === 1 && /Member4/.test(d.open("Ashen Order")[0].pages[0].embeds[0].description), "a thread Discord tucked away is opened again and updated");

console.log("Deleted by hand");
await fetch(fake + "/_delete_thread/" + ash.id);
await up(roster("Ashen Order", 6), roster("Briar Fang", 2));
await tick();
d = await see();
check(d.open("Ashen Order").length === 1 && d.open("Ashen Order")[0].id !== ash.id && d.posts.length === 2, "a deleted thread is made again, without a leftover post");
const before = d.open("Briar Fang")[0];
await fetch(fake + "/_delete_message/" + before.id);
await up(roster("Ashen Order", 6), roster("Briar Fang", 3));
await tick();
d = await see();
check(d.open("Briar Fang").length === 1 && d.open("Briar Fang")[0].id !== before.id && d.open("Briar Fang")[0].pages.length === 1, "so is a guild whose channel post was deleted; the old thread is emptied and closed");
check(d.threads.find((x) => x.id === before.id)?.pages.length === 0, "nothing is left in the old one");

console.log("A guild of 1,000, and many guilds");
// left over from when a roster was spread over several messages
await sql("UPDATE settings SET v = json_set(v, '$.guilds.\"Briar Fang\".pages[1]', json(?)) WHERE k = 'roster_threads'", JSON.stringify({ id: (await (await fetch(fake + `/channels/${d.open("Briar Fang")[0].id}/messages`, { method: "POST", body: JSON.stringify({ content: "page 2" }) })).json()).id, hash: "x" }));
const many = Array.from({ length: 12 }, (_, i) => roster("Guild " + i, 200));
await fetch(fake + "/_forbid_files");
await up(roster("RUINOUS", 1000, 160), roster("Briar Fang", 4));
await tick();
d = await see();
check(/Member3/.test(d.open("Briar Fang")[0].pages[0].embeds[0].description), "a small guild's roster doesn't need Attach Files");
check(d.open("Briar Fang")[0].pages.length === 1, "extra messages from before are removed");
check(d.open("RUINOUS")[0].pages.length === 1 && !d.open("RUINOUS")[0].pages[0].file && /Attach Files/.test((await health()).rosters), "without Attach Files the message still goes up, and /health says so");
await fetch(fake + "/_forbid_files");
await tick();
d = await see();
check(d.open("RUINOUS")[0].pages[0].file && (await health()).rosters === true, "once it's allowed the file is added");
await up(roster("RUINOUS", 1000, 160), ...many, roster("Ashen Order", 6), roster("Briar Fang", 3));
let runs = 0, full = false;
const members = (p) => ((p.file ? p.file.text : p.embeds[0].description).match(/Member\d+/g) || []).length;
while (!full && runs < 12) {
  await tick(); runs++;
  d = await see();
  const size = { RUINOUS: 1000, "Ashen Order": 6, "Briar Fang": 3, ...Object.fromEntries(many.map((g) => [g.guild, 200])) };
  full = Object.entries(size).every(([g, n]) => { const x = d.open(g)[0]; return x && x.pages.length === 1 && members(x.pages[0]) === n; });
}
check(full && runs > 1, `every roster is whole, in one message each, after ${runs} runs`);
check(/^\*\*Warrior \(160\)\*\* /.test(d.open("RUINOUS")[0].pages[0].embeds[0].description) && d.open("RUINOUS")[0].pages[0].file.name === "RUINOUS-roster.txt", "a big guild's message lists who's online, with everyone in the file");
check(!d.open("Ashen Order")[0].pages[0].file, "a small one needs no file");
check(d.threads.filter((x) => !x.archived).length === 15 && d.posts.length === 15, "nothing was made twice");
// keeps up when everything changes at once: no guild is left behind
await up(roster("RUINOUS", 1000, 21), ...many.map((g) => roster(g.guild, 200, 2)), roster("Ashen Order", 6, 2), roster("Briar Fang", 3, 2));
for (let i = 0; i < 4; i++) await tick();
d = await see();
check(d.posts.every((m) => /· (2|21) online/.test(m.content)), "a change to every guild reaches them all");

console.log("Shrinking and leaving");
await up(roster("RUINOUS", 50, 1));
for (let i = 0; i < 3; i++) await tick();
d = await see();
check(d.open("RUINOUS")[0].pages.length === 1 && !d.open("RUINOUS")[0].pages[0].file && members(d.open("RUINOUS")[0].pages[0]) === 50, "a guild that shrinks is listed whole again, without the file");
await sql("UPDATE rosters SET t = ? WHERE guild = 'Guild 3'", nowS() - 15 * 86400);
await tick();
d = await see();
check(d.open("Guild 3").length === 0 && d.posts.length === 14, "a guild gone quiet for 14 days loses its post; its thread is emptied and closed");

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
