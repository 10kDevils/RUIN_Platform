// Reading the date and time someone typed in /event create.
// Dates:  2026-12-20 · 12/20 · 12/20/2026 · Dec 20 · 20 December · today ·
//         tomorrow · saturday (the next one, today included) · sat
// Times:  8pm · 8 pm · 8:30pm · 20:00 · 2030 · 20 · noon · midnight
// Both are read as wall-clock time in the chosen time zone (IANA name).

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

// Time zones offered in the command (Discord allows 25 choices).
export const ZONES = [
  ["US Pacific", "America/Los_Angeles"],
  ["US Mountain", "America/Denver"],
  ["US Arizona", "America/Phoenix"],
  ["US Central", "America/Chicago"],
  ["US Eastern", "America/New_York"],
  ["US Alaska", "America/Anchorage"],
  ["US Hawaii", "Pacific/Honolulu"],
  ["Atlantic (Halifax)", "America/Halifax"],
  ["Brazil (São Paulo)", "America/Sao_Paulo"],
  ["UK and Ireland", "Europe/London"],
  ["Central Europe", "Europe/Berlin"],
  ["Eastern Europe", "Europe/Helsinki"],
  ["Moscow", "Europe/Moscow"],
  ["India", "Asia/Kolkata"],
  ["Singapore / Philippines", "Asia/Singapore"],
  ["Japan / Korea", "Asia/Tokyo"],
  ["Australia West (Perth)", "Australia/Perth"],
  ["Australia Central (Adelaide)", "Australia/Adelaide"],
  ["Australia East (Sydney)", "Australia/Sydney"],
  ["New Zealand", "Pacific/Auckland"],
  ["UTC", "UTC"],
];
export const zoneLabel = (tz) => (ZONES.find((z) => z[1] === tz) || [tz])[0];

// The wall-clock parts of instant `ms` in time zone tz.
function partsIn(ms, tz) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", weekday: "short" });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, wd: DAYS.indexOf(p.weekday.slice(0, 3).toLowerCase()) };
}

// Epoch seconds for a wall-clock time in tz (DST-aware: settles in two steps).
export function zonedToEpoch(y, m, d, h, mi, tz) {
  const want = Date.UTC(y, m - 1, d, h, mi);
  let t = want;
  for (let k = 0; k < 3; k++) {
    const p = partsIn(t, tz);
    const shown = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi);
    if (shown === want) break;
    t += want - shown;
  }
  return Math.floor(t / 1000);
}

export function parseTime(text) {
  const s = String(text || "").trim().toLowerCase().replace(/\s+/g, "").replace(/\./g, "");
  if (s === "noon") return { h: 12, mi: 0 };
  if (s === "midnight") return { h: 0, mi: 0 };
  let m = s.match(/^(\d{1,2})(?::?(\d{2}))?(am|pm|a|p)?$/);
  if (!m) return null;
  let h = +m[1];
  const mi = m[2] ? +m[2] : 0;
  const ap = m[3] ? m[3][0] : null;
  if (mi > 59) return null;
  if (ap) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (ap === "p" ? 12 : 0);
  } else if (h > 23) {
    return null;
  }
  return { h, mi };
}

// Returns {y, m, d} or null. `today` is the wall-clock date in the zone.
export function parseDate(text, today) {
  const s = String(text || "").trim().toLowerCase().replace(/,/g, " ").replace(/(\d)(st|nd|rd|th)\b/g, "$1").replace(/\s+/g, " ");
  const add = (n) => { const x = new Date(Date.UTC(today.y, today.m - 1, today.d + n)); return { y: x.getUTCFullYear(), m: x.getUTCMonth() + 1, d: x.getUTCDate() }; };
  if (s === "today" || s === "tonight") return add(0);
  if (s === "tomorrow" || s === "tmrw") return add(1);
  const FULL = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const wd = /^[a-z]{3,}$/.test(s) ? FULL.findIndex((d) => d.startsWith(s) || (s === "tues" && d === "tuesday") || (s === "thurs" && d === "thursday")) : -1;
  if (wd >= 0) return add((wd - today.wd + 7) % 7);
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/);
  if (m) return withYear(+m[1], +m[2], m[3]);
  m = s.match(/^([a-z]+) (\d{1,2})(?: (\d{4}))?$/);
  if (m && month(m[1])) return withYear(month(m[1]), +m[2], m[3]);
  m = s.match(/^(\d{1,2}) ([a-z]+)(?: (\d{4}))?$/);
  if (m && month(m[2])) return withYear(month(m[2]), +m[1], m[3]);
  return null;

  function month(w) { const i = MONTHS.indexOf(w.slice(0, 3)); return i >= 0 && ("january february march april may june july august september october november december".split(" ")[i].startsWith(w)) ? i + 1 : 0; }
  // no year: this year, or next year if that date has passed
  function withYear(mo, d, y) {
    if (y) return valid(y.length === 2 ? 2000 + +y : +y, mo, d);
    const thisYear = valid(today.y, mo, d);
    if (!thisYear) return null;
    const past = mo < today.m || (mo === today.m && d < today.d);
    return past ? valid(today.y + 1, mo, d) : thisYear;
  }
  function valid(y, mo, d) {
    const x = new Date(Date.UTC(y, mo - 1, d));
    return x.getUTCFullYear() === y && x.getUTCMonth() === mo - 1 && x.getUTCDate() === d ? { y, m: mo, d } : null;
  }
}

// {at} (epoch seconds) or {error}.
export function parseWhen(dateText, timeText, tz, nowMs = Date.now()) {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); } catch { return { error: "Unknown time zone." }; }
  const today = partsIn(nowMs, tz);
  const date = parseDate(dateText, today);
  if (!date) return { error: `Couldn't read the date "${String(dateText).slice(0, 40)}". Try 2026-12-20, 12/20, Dec 20, tomorrow or saturday.` };
  const time = parseTime(timeText);
  if (!time) return { error: `Couldn't read the time "${String(timeText).slice(0, 40)}". Try 8pm, 8:30pm or 20:00.` };
  return { at: zonedToEpoch(date.y, date.m, date.d, time.h, time.mi, tz) };
}
