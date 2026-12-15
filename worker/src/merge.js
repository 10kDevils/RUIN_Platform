// Merging scribes' copies of one Muster event.
//
// Every RUIN client keeps its own copy of the org's events, kept in step by
// the in-game network. Scribes upload theirs at different moments, so the
// copies can disagree. The rules follow Muster's own (Muster.lua OnEvent):
//   - event fields: the copy with the newest edit time (ev.t) wins
//   - roster: the copy with the newest rosterT wins
//   - sign-ups: the newest snapshot's list, plus any sign-up elsewhere that
//     is newer than that snapshot (made after that scribe last saved)
//   - deleted: a source (Scribe upload or /muster sync paste) sent its full
//     list without the event, after the event's last edit, and nobody has
//     sent a copy with it since

export const KEEP_AFTER = 6 * 3600;   // Muster keeps an event this long after its start
export const REMOVAL_GRACE = 120;     // a list must be this much newer than the last edit to count as a deletion

/**
 * @param {{snap:number, ev:object}[]} copies  every scribe's current copy
 * @param {number[]} removalSnaps              when sources sent a full list without it
 * @returns {object|null} the merged event, or null when it is gone
 */
export function mergeEvent(copies, removalSnaps = []) {
  if (!copies.length) return null;
  const newestCopy = Math.max(...copies.map((c) => c.snap));
  const byEdit = [...copies].sort((a, b) => (b.ev.t || 0) - (a.ev.t || 0) || b.snap - a.snap);
  const lastEdit = byEdit[0].ev.t || 0;
  const newestRemoval = removalSnaps.length ? Math.max(...removalSnaps) : -Infinity;
  // a list that left the event out counts once it's newer than every copy and
  // than the last edit (so a source that hadn't heard of a new event yet doesn't delete it)
  if (newestRemoval > newestCopy && newestRemoval >= lastEdit + REMOVAL_GRACE) return null;

  const base = structuredClone(byEdit[0].ev);

  const freshest = copies.find((c) => c.snap === newestCopy);
  const signups = { ...(freshest.ev.signups || {}) };
  for (const c of copies) {
    if (c === freshest) continue;
    for (const [guid, s] of Object.entries(c.ev.signups || {})) {
      if ((s.t || 0) <= newestCopy) continue;
      if (!signups[guid] || (signups[guid].t || 0) < (s.t || 0)) signups[guid] = s;
    }
  }
  for (const [guid, s] of Object.entries(signups)) if (!s || !s.role) delete signups[guid];
  base.signups = signups;

  let roster = null, rosterT = -1;
  for (const c of copies) {
    if (c.ev.roster && (c.ev.rosterT || 0) > rosterT) { roster = c.ev.roster; rosterT = c.ev.rosterT || 0; }
  }
  if (roster) { base.roster = roster; base.rosterT = rosterT; } else { delete base.roster; delete base.rosterT; }
  return base;
}

// Only what the platform needs, checked the way Muster checks it.
export function cleanEvent(e) {
  if (!e || typeof e !== "object" || typeof e.id !== "string" || typeof e.title !== "string" || typeof e.at !== "number") return null;
  if (e.practice) return null;
  const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : undefined);
  const num = (v) => (typeof v === "number" && isFinite(v) ? v : undefined);
  const out = {
    id: e.id.slice(0, 48), title: e.title.slice(0, 40), kind: str(e.kind, 16) || "Raid",
    at: Math.floor(e.at), t: num(e.t) || 0, by: str(e.by, 48), gu: str(e.gu, 48), desc: str(e.desc, 120) || "",
    size: num(e.size), weekly: e.weekly ? true : undefined,
    // a weekly series: the first week's id, and which week this is (weekly.js)
    series: typeof e.series === "string" && e.series.length <= 48 ? e.series : undefined,
    week: Number.isInteger(num(e.week)) && num(e.week) >= 0 && num(e.week) < 10000 ? num(e.week) : undefined,
    bg: typeof e.bg === "string" && /^Player-\d+-[0-9A-Fa-f]+$/.test(e.bg) ? e.bg.slice(0, 32) : undefined,
  };
  if (Array.isArray(e.need)) out.need = e.need.slice(0, 3).map((n) => num(n) || 0);
  if (Array.isArray(e.needDps)) out.needDps = e.needDps.slice(0, 2).map((n) => num(n) || 0);
  if (e.rally && typeof e.rally === "object") out.rally = { zone: str(e.rally.zone, 40) || "" };
  out.signups = {};
  if (e.signups && typeof e.signups === "object") {
    for (const [g, s] of Object.entries(e.signups)) {
      if (!s || typeof s !== "object" || !["T", "H", "M", "R", "D"].includes(s.role)) continue;
      out.signups[g.slice(0, 64)] = { n: str(s.n, 48) || "?", gu: str(s.gu, 48), c: str(s.c, 16), role: s.role, t: num(s.t) || 0, sr: str(s.sr, 120) };
    }
  }
  if (e.roster && typeof e.roster === "object") {
    out.roster = {};
    for (const [g, n] of Object.entries(e.roster)) if (typeof n === "number") out.roster[g.slice(0, 64)] = n;
    out.rosterT = num(e.rosterT) || 0;
  }
  return out;
}
