// Discord: how a Muster event looks in the events channel, and the REST calls.

const KIND_COLOR = { Raid: 0xe6b862, Dungeon: 0x54b7d9, PvP: 0xc0392b, Leveling: 0x5fbf6a, Social: 0x9b7fd1 };
const ROLE = { T: "Tank", H: "Healer", D: "DPS" };
const ROLE_ICON = { T: "🛡️", H: "✚", D: "⚔️" };
export const CLASS = {
  WARRIOR: "Warrior", PALADIN: "Paladin", HUNTER: "Hunter", ROGUE: "Rogue", PRIEST: "Priest",
  SHAMAN: "Shaman", MAGE: "Mage", WARLOCK: "Warlock", DRUID: "Druid", DEATHKNIGHT: "Death Knight",
};

// "|cffa335ee|Hitem:19019::::|h[Thunderfury]|h|r" -> "Thunderfury"; strips any other UI escape
export function plain(text) {
  if (!text) return "";
  return String(text)
    .replace(/\|H[^|]*\|h\[?([^\]|]*)\]?\|h/g, "$1")
    .replace(/\|c[0-9a-fA-F]{8}/g, "").replace(/\|r/g, "")
    .replace(/\|T[^|]*\|t/g, "")
    .replace(/[*_~`>|]/g, (m) => "\\" + m)
    .replace(/@/g, "@​");
}
const short = (n) => plain(String(n || "?").split("-")[0]);
// a sign-up's name: the whole name from the guild roster when known
const who = (s) => short(s.fn || s.n);

export function eventMessage(ev, { ended = false } = {}) {
  const signups = Object.values(ev.signups || {});
  const have = { T: 0, H: 0, D: 0 };
  for (const s of signups) have[s.role]++;

  const lines = [];
  lines.push(`🕒 <t:${ev.at}:F> · <t:${ev.at}:R>`);
  const meta = [ev.kind, ev.size ? `${ev.size}-player` : "Open size", ev.weekly ? "weekly" : null].filter(Boolean).join(" · ");
  lines.push(meta);
  if (ev.rally && ev.rally.zone) lines.push(`📍 Rally: ${plain(ev.rally.zone)}`);
  if (ev.desc) lines.push("", plain(ev.desc));
  // made in Discord / picture: who did it (mentions show the member, never ping)
  const credits = [];
  if (ev.madeBy && /^\d+$/.test(ev.madeBy.id)) credits.push(`🛠️ Made in Discord by <@${ev.madeBy.id}>`);
  if (ev.image && ev.image.by && /^\d+$/.test(ev.image.by.id)) credits.push(`🖼️ Picture by <@${ev.image.by.id}>`);
  if (credits.length) lines.push("", credits.join(" · "));
  if (ev.madeBy && ev.madeBy.pending && !ended) lines.push("⏳ Joins RUIN Muster in game when an officer's RUIN Scribe next syncs.");

  const need = ev.need || [0, 0, 0];
  const fields = ["T", "H", "D"].map((r, i) => {
    const people = signups.filter((s) => s.role === r).sort((a, b) => (a.t || 0) - (b.t || 0));
    const head = need[i] ? `${have[r]}/${need[i]}` : `${have[r]}`;
    const names = people.slice(0, 25).map((s) => `${who(s)}${s.c ? ` *${CLASS[s.c] || plain(s.c)}*` : ""}${s.via === "discord" ? " 💬" : ""}`);
    if (people.length > 25) names.push(`…and ${people.length - 25} more`);
    return { name: `${ROLE_ICON[r]} ${ROLE[r]} ${head}`, value: names.join("\n") || "—", inline: true };
  });

  if (ev.roster && Object.keys(ev.roster).length) {
    const groups = {};
    for (const [guid, g] of Object.entries(ev.roster)) {
      const s = ev.signups[guid];
      if (s) (groups[g] = groups[g] || []).push(who(s));
    }
    const keys = Object.keys(groups).map(Number).sort((a, b) => (a || 99) - (b || 99));
    const text = keys.map((g) => `**${g === 0 ? "Bench" : "Group " + g}:** ${groups[g].join(", ")}`).join("\n");
    if (text) fields.push({ name: "Roster", value: text.slice(0, 1024), inline: false });
  }

  const reserves = signups.filter((s) => s.sr).map((s) => `${who(s)}: ${plain(s.sr)}`);
  if (reserves.length) fields.push({ name: "Soft reserves", value: reserves.join("\n").slice(0, 1024), inline: false });

  return {
    embeds: [{
      title: (ended ? "Ended · " : "") + plain(ev.title),
      description: lines.join("\n").slice(0, 4000),
      color: ended ? 0x4a5568 : KIND_COLOR[ev.kind] || 0xe6b862,
      fields,
      ...(ev.image && ev.image.url ? { image: { url: ev.image.url } } : {}),
      footer: { text: `Posted by ${short(ev.byFull || ev.by)}${ev.gu ? ` <${ev.gu}>` : ""} · sign up below or in game: /muster${signups.some((x) => x.via === "discord") ? " · 💬 signed up in Discord" : ""}` },
    }],
    components: ended ? [] : [{ type: 1, components: [
      { type: 2, style: 2, label: "Tank", emoji: { name: "🛡️" }, custom_id: `su:${ev.id}:T` },
      { type: 2, style: 2, label: "Healer", emoji: { name: "➕" }, custom_id: `su:${ev.id}:H` },
      { type: 2, style: 2, label: "DPS", emoji: { name: "⚔️" }, custom_id: `su:${ev.id}:D` },
      { type: 2, style: 4, label: "Withdraw", custom_id: `su:${ev.id}:X` },
    ] }],
    allowed_mentions: { parse: [] },
  };
}

export function reminderMessage(ev) {
  const names = Object.values(ev.signups || {}).map((s) => who(s));
  return {
    content: `⏰ **${plain(ev.title)}** starts <t:${ev.at}:R>.` + (names.length ? `\nSigned up: ${names.join(", ")}` : ""),
    allowed_mentions: { parse: [] },
  };
}

export class Discord {
  constructor(env, channel) {
    this.base = env.DISCORD_API || "https://discord.com/api/v10";
    this.token = env.DISCORD_BOT_TOKEN;
    this.channel = channel === undefined ? env.EVENTS_CHANNEL_ID : channel;
  }
  get ready() { return Boolean(this.token && this.channel); }

  async call(method, path, body) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetch(this.base + path, {
        method,
        headers: { Authorization: `Bot ${this.token}`, "Content-Type": "application/json", "User-Agent": "RUIN-Platform (https://github.com/10kDevils, 0.1)" },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.status === 429) {
        const wait = Number((await res.json().catch(() => ({}))).retry_after || 1);
        await new Promise((r) => setTimeout(r, Math.min(wait, 5) * 1000));
        continue;
      }
      if (res.status === 404) return { missing: true };
      if (!res.ok) throw new Error(`Discord ${method} ${path}: ${res.status} ${await res.text()}`);
      return res.status === 204 ? {} : res.json();
    }
    throw new Error(`Discord ${method} ${path}: rate limited`);
  }

  post(msg) { return this.call("POST", `/channels/${this.channel}/messages`, msg); }
  edit(id, msg) { return this.call("PATCH", `/channels/${this.channel}/messages/${id}`, msg); }
  remove(id) { return this.call("DELETE", `/channels/${this.channel}/messages/${id}`); }
}
