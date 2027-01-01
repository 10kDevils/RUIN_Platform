// End-to-end: posts come down 2 hours after the start; weekly posts move on to
// next week. A local Worker (wrangler dev --test-scheduled) + fake Discord.
// Run: node test/e2e-weekly.mjs <worker url> <fake discord url> <private key file>
const [worker, fake] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (c, l) => { if (c) { pass++; console.log("  ok   " + l); } else { fail++; console.log("  FAIL " + l); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const nowS = () => Math.floor(Date.now() / 1000);
const WEEK = 7 * 86400;

const admin = { Authorization: "Bearer adminsecret", "Content-Type": "application/json" };
const sc = await (await fetch(worker + "/admin/scribes", { method: "POST", headers: admin, body: JSON.stringify({ name: "Officer PC" }) })).json();
let lastSnap = nowS() - 100;
const up = (events, snap) => {
  lastSnap = Math.max(lastSnap + 1, snap || nowS());
  return fetch(worker + "/ingest", { method: "POST", headers: { Authorization: "Bearer " + sc.token, "Content-Type": "application/json" }, body: JSON.stringify({ events, snap: lastSnap }) }).then((r) => r.json());
};
const tick = async () => { await fetch(worker + "/__scheduled?cron=*/5+*+*+*+*"); await wait(2500); };
const messages = async () => (await (await fetch(fake + "/_messages")).json());
const postsFor = (msgs, title) => msgs.filter((m) => m.channel === "111" && m.embeds && m.embeds[0].title === title);
// the details of a post: the first message in its thread
const detailsOf = (msgs, post) => msgs.find((m) => m.channel === post?.id && m.embeds);
const showsTime = (m, at) => (m?.embeds[0].description || "").includes(`<t:${at}:F>`);

// all of these started 2 hours ago, less 25 seconds: posted now, due shortly
const T0 = nowS() - 2 * 3600 + 25;
const base = { kind: "Raid", by: "Alice Ash", gu: "RUINOUS", t: nowS() - 60 };
const sign = { "Player-1-00000001": { n: "Alice Ash", c: "MAGE", role: "R", t: nowS() - 60 } };
const oneOff = { ...base, id: "oneoff1", title: "Ragefire", at: T0, signups: sign };
const notRolled = { ...base, id: "wk1", title: "Strat Run", at: T0, weekly: true, signups: sign, need: [1, 1, 3], needDps: [1, 2] };
const rolledPrev = { ...base, id: "wk2", title: "Scholo Run", at: T0, weekly: false, series: "wk2", week: 0, signups: sign };
const rolledNext = { ...base, id: "wk2w1", title: "Scholo Run", at: T0 + WEEK, weekly: true, series: "wk2", week: 1, signups: {} };
const stopped = { ...base, id: "wk3", title: "Dire Maul", at: T0, weekly: false, signups: {} };
const toStop = { ...base, id: "wk4", title: "Zul'Farrak", at: T0, weekly: true, signups: {} };
const all = [oneOff, notRolled, rolledPrev, rolledNext, stopped, toStop];

console.log("Before the 2 hours are up");
await up(all);
await wait(1500);
let msgs = await messages();
check(["Ragefire", "Strat Run", "Dire Maul", "Zul'Farrak"].every((t) => postsFor(msgs, t).length === 1), "each event has its post");
const scholo = postsFor(msgs, "Scholo Run");
check(scholo.length === 1 && showsTime(scholo[0], T0), "next week of a weekly event gets no post of its own while this week's is up");
const ids = Object.fromEntries(["Strat Run", "Scholo Run"].map((t) => [t, postsFor(msgs, t)[0]?.id]));

await wait(Math.max(0, (T0 + 2 * 3600 - nowS() + 3) * 1000));
console.log("2 hours after the start");
await tick();
msgs = await messages();
check(postsFor(msgs, "Ragefire").length === 0, "a one-off event's post comes down");
check(postsFor(msgs, "Dire Maul").length === 0, "so does a weekly event whose series was stopped");
let strat = postsFor(msgs, "Strat Run");
check(strat.length === 1 && strat[0].id === ids["Strat Run"] && showsTime(strat[0], T0 + WEEK), "a weekly post moves on to next week (same post)");
const stratIn = detailsOf(msgs, strat[0]);
check(stratIn && !/Alice Ash/.test(JSON.stringify(stratIn.embeds[0].fields)), "with next week's (empty) sign-ups");
check(stratIn && stratIn.embeds[0].fields.some((f) => /Ranged 0\/2/.test(f.name)), "and what it asks for");
let sch = postsFor(msgs, "Scholo Run");
check(sch.length === 1 && sch[0].id === ids["Scholo Run"] && showsTime(sch[0], T0 + WEEK), "when the game already posted next week, the post moves on to that one");

console.log("Next week the bot made, until the game has it");
// the officer's game hasn't rolled Strat Run over: a list without wk1w1
await up([oneOff, notRolled, rolledPrev, rolledNext, stopped, toStop], nowS() + 200);
await tick();
strat = postsFor(await messages(), "Strat Run");
check(strat.length === 1 && showsTime(strat[0], T0 + WEEK), "a list from the game without it doesn't delete it");
// a manager logs in: Muster rolls the series over, with the same id
const gameNext = { ...notRolled, id: "wk1w1", at: T0 + WEEK, series: "wk1", week: 1, weekly: true, signups: {}, t: nowS() + 100 };
await up([oneOff, { ...notRolled, weekly: false, t: nowS() + 100 }, gameNext, rolledPrev, rolledNext, stopped, toStop], nowS() + 210);
await tick();
strat = postsFor(await messages(), "Strat Run");
check(strat.length === 1 && strat[0].id === ids["Strat Run"] && showsTime(strat[0], T0 + WEEK), "when Muster rolls it over too, they're the same event: still one post");
// ...and once the game has it, deleting it in game deletes it
await up([oneOff, { ...notRolled, weekly: false, t: nowS() + 100 }, rolledPrev, rolledNext, stopped, toStop], nowS() + 280);
await tick();
check(postsFor(await messages(), "Strat Run").length === 0, "after that, deleting it in game takes the post down");

console.log("A series stopped in game after the bot moved it on");
const zf = postsFor(await messages(), "Zul'Farrak");
check(zf.length === 1 && showsTime(zf[0], T0 + WEEK), "Zul'Farrak moved on to next week");
await up([oneOff, rolledPrev, rolledNext, stopped, { ...toStop, weekly: false, t: nowS() + 285 }], nowS() + 290);
await tick();
check(postsFor(await messages(), "Zul'Farrak").length === 0, "stopping the series in game takes down the week the bot made");

console.log("Reminders come down too");
const sql = (q, ...args) => fetch(worker + "/__sql", { method: "POST", body: JSON.stringify({ sql: q, args }) }).then((r) => r.json());
const soonAt = nowS() + 600;
const gnomer = { ...base, id: "rem1", title: "Gnomeregan", at: soonAt, signups: {}, t: nowS() + 290 };
const mara = { ...base, id: "rem2", title: "Maraudon", at: soonAt, signups: {}, t: nowS() + 290 };
const uld = { ...base, id: "rem3", title: "Uldaman", at: soonAt, signups: {}, t: nowS() + 290 };
await up([gnomer, mara, uld], nowS() + 295);
await tick();
let msgs2 = await messages();
const has = (title) => msgs2.some((m) => JSON.stringify(m).includes(title) && !(m.embeds && m.embeds[0]?.title === title));
check(["Gnomeregan", "Maraudon", "Uldaman"].every(has), "each event's reminder goes out 15 minutes before");
// Gnomeregan started over 2 hours ago (post and reminder both up)
await sql("UPDATE events SET at = ? WHERE id = 'rem1'", nowS() - 2 * 3600 - 60);
// Maraudon's post is already gone, its reminder isn't
await sql("UPDATE events SET at = ?, message_id = NULL WHERE id = 'rem2'", nowS() - 2 * 3600 - 60);
// Uldaman the bot no longer keeps at all (as after 30 days)
await sql("DELETE FROM events WHERE id = 'rem3'");
await tick();
msgs2 = await messages();
check(!has("Gnomeregan") && !postsFor(msgs2, "Gnomeregan").length, "2 hours after the start, the reminder comes down with the post");
check(!has("Maraudon"), "a reminder whose post already went comes down too");
check(!has("Uldaman"), "and one whose event the bot no longer keeps");
check((await sql("SELECT COUNT(*) AS n FROM reminders")).results[0].n === 0, "no reminders left to track");

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
