// Reading RUIN Muster's "Copy for Discord" codes (Muster's Sync.lua writes them).
//   RUIN-DISCORD1:<base64 of LZW-compressed serialized payload>.<djb2 hash>
// payload = { v = 1, t = export time, by = who, e = { event, ... } }
// event   = { id, title, kind, at, t, by, gu, desc, size, weekly (1/0), need,
//             rally zone, signups { [guid] = { name, class, role, t, reserve } },
//             roster { [guid] = group }, rosterT, poster's character ID,
//             needDps { melee, ranged }, series, week }
// Lua tables come back as plain objects with string keys ("1", "2", ...).

const PREFIX = "RUIN-DISCORD1:";
const MAX_CODE = 5 * 4000;
const MAX_RAW = 512 * 1024;

export function djb2(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = (h * 33 + str.charCodeAt(i)) % 4294967296;
  return h.toString(16).padStart(8, "0");
}

function base64ToBytes(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bitsFor(n) { let b = 0; while (n > 0) { b++; n = Math.floor(n / 2); } return b; }

// Mirrors Sync.lua's lzw(): the j-th code is max(9, bits for 256 + j) bits wide, at most 16.
export function unlzw(bytes) {
  const dict = [];
  for (let i = 0; i < 256; i++) dict.push([i]);
  const out = [];
  let acc = 0, nbits = 0, pos = 0, j = 0, prev = null;
  for (;;) {
    j++;
    const width = Math.min(16, Math.max(9, bitsFor(256 + j)));
    while (nbits < width && pos < bytes.length) { acc += bytes[pos++] * 2 ** nbits; nbits += 8; }
    if (nbits < width) break;                      // only padding left
    const code = acc % 2 ** width;
    acc = Math.floor(acc / 2 ** width);
    nbits -= width;
    let entry;
    if (code < dict.length) entry = dict[code];
    else if (code === dict.length && prev) entry = prev.concat(prev[0]);
    else throw new Error("damaged code");
    for (const b of entry) out.push(b);
    if (out.length > MAX_RAW) throw new Error("code too large");
    if (prev && dict.length < 65536) dict.push(prev.concat(entry[0]));
    prev = entry;
  }
  return Uint8Array.from(out);
}

const utf8 = new TextDecoder("utf-8", { fatal: false });

// RUIN Core's serializer (Util.lua): s<len>:<bytes>  n<number>;  T F N  { key value ... }
export function deserialize(bytes) {
  let pos = 0;
  const find = (ch, from) => { for (let i = from; i < bytes.length; i++) if (bytes[i] === ch) return i; return -1; };
  const ascii = (a, b) => String.fromCharCode(...bytes.subarray(a, b));
  function read(depth) {
    const c = bytes[pos];
    if (c === 115) {                      // s
      const colon = find(58, pos + 1);
      if (colon < 0) throw new Error("bad string");
      const len = Number(ascii(pos + 1, colon));
      if (!Number.isInteger(len) || len < 0 || colon + 1 + len > bytes.length) throw new Error("bad string");
      const s = utf8.decode(bytes.subarray(colon + 1, colon + 1 + len));
      pos = colon + 1 + len;
      return s;
    }
    if (c === 110) {                      // n
      const semi = find(59, pos + 1);
      if (semi < 0) throw new Error("bad number");
      const n = Number(ascii(pos + 1, semi));
      if (!Number.isFinite(n)) throw new Error("bad number");
      pos = semi + 1;
      return n;
    }
    if (c === 84) { pos++; return true; }
    if (c === 70) { pos++; return false; }
    if (c === 78) { pos++; return null; }
    if (c === 123) {                      // {
      if (depth > 20) throw new Error("too deep");
      pos++;
      const t = {};
      for (;;) {
        if (pos >= bytes.length) throw new Error("unterminated table");
        if (bytes[pos] === 125) { pos++; return t; }
        const k = read(depth + 1);
        const v = read(depth + 1);
        if (k !== null && k !== undefined && k !== "__proto__") t[String(k)] = v;
      }
    }
    throw new Error("bad tag");
  }
  const v = read(0);
  if (pos !== bytes.length) throw new Error("trailing data");
  return v;
}

// Paste boxes in, Muster's payload out (or an error message a person can act on).
export function decodeCode(text) {
  const code = String(text || "").replace(/\s+/g, "");
  if (!code) return { error: "The box was empty. In RUIN Muster, press Copy for Discord, then paste here." };
  if (code.length > MAX_CODE) return { error: "That's longer than a Muster code can be." };
  const m = code.match(/^RUIN-DISCORD1:([A-Za-z0-9+/=]+)\.([0-9a-f]{8})$/);
  if (!m) {
    if (code.startsWith(PREFIX)) return { error: "Part of the code is missing. If Muster showed it in parts, paste each part into its own box, in order." };
    return { error: "That isn't a RUIN Muster code. In Muster, press Copy for Discord, then paste it here." };
  }
  if (djb2(m[1]) !== m[2]) return { error: "The code is damaged or incomplete. Copy it from Muster again (Ctrl+A, then Ctrl+C)." };
  let payload;
  try {
    payload = deserialize(unlzw(base64ToBytes(m[1])));
  } catch (e) {
    return { error: "The code couldn't be read (" + e.message + "). Copy it from Muster again." };
  }
  if (!payload || typeof payload !== "object" || payload.v !== 1 || typeof payload.t !== "number") {
    return { error: "This code is from a newer RUIN Muster than RUIN Herald understands." };
  }
  return { payload };
}

// The payload's events, in the shape the scribes upload (cleanEvent checks them).
export function payloadEvents(payload) {
  const events = [];
  for (const e of Object.values(payload.e || {})) {
    if (!e || typeof e !== "object") continue;
    const ev = {
      id: e[1], title: e[2], kind: e[3], at: e[4], t: e[5], by: e[6], gu: e[7], desc: e[8],
      size: e[9], weekly: e[10] === 1, bg: e[16], series: e[18], week: e[19],
    };
    if (e[11] && typeof e[11] === "object") ev.need = [e[11][1], e[11][2], e[11][3]].map((n) => Number(n) || 0);
    if (e[17] && typeof e[17] === "object") ev.needDps = [e[17][1], e[17][2]].map((n) => Number(n) || 0);
    if (typeof e[12] === "string") ev.rally = { zone: e[12] };
    ev.signups = {};
    for (const [guid, s] of Object.entries(e[13] || {})) {
      if (s && typeof s === "object") ev.signups[guid] = { n: s[1], c: s[2], role: s[3], t: s[4], sr: s[5] };
    }
    if (e[14] && typeof e[14] === "object") { ev.roster = e[14]; ev.rosterT = e[15]; }
    events.push(ev);
  }
  return events;
}
