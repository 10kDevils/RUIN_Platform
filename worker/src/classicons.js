// The icons on event posts: WoW's class icons by each sign-up, and the role
// icons RUIN Muster shows in game. They're emoji that belong to the
// bot's own application, so they work in every server it's in, with nothing
// to add to any of them. Each bot (test, live) uploads its own, once, from the
// timer; until then, posts show the class's name and plain emoji.
//
// Setting 'class_icons': { v, icons: { WARRIOR: "<:class_warrior:id>", ..., T: "<:role_tank:id>", ... }, old }
// (old: ids of retired emoji, deleted on the run after, when no post shows them) }

import { Discord } from "./discord.js";
import { ICONS, ROLE_ART } from "./iconart.js";

const VERSION = 4;                 // up when the art or the names change

// Discord can't change an emoji's picture, so new art takes a new name and the
// old one goes in RETIRED.
const NAMES = { T: "role_tank", H: "role_healer", M: "role_melee", R: "ranged" };
const RETIRED = ["tank", "healer", "melee", ...Object.keys(ICONS).map((c) => c.toLowerCase())];

async function load(env) {
  const row = await env.DB.prepare("SELECT v FROM settings WHERE k = 'class_icons'").first();
  try { return row ? JSON.parse(row.v) : null; } catch { return null; }
}

export const classIcons = async (env) => (await load(env))?.icons || {};

export async function uploadClassIcons(env) {
  const have = await load(env);
  if (!env.DISCORD_BOT_TOKEN || !env.DISCORD_APP_ID) return;
  const save = (v) => env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES ('class_icons', ?)").bind(JSON.stringify(v)).run();
  const discord = new Discord(env, "");
  const path = `/applications/${env.DISCORD_APP_ID}/emojis`;
  if (have && have.v === VERSION) {
    if (!have.old || !have.old.length) return;
    for (const id of have.old) await discord.call("DELETE", `${path}/${id}`);
    await save({ ...have, old: [] });
    return;
  }
  const there = new Map(((await discord.call("GET", path)).items || []).map((e) => [e.name, e.id]));
  const icons = {};
  for (const [cls, png] of Object.entries({ ...ICONS, ...ROLE_ART })) {
    const name = NAMES[cls] || "class_" + cls.toLowerCase();
    const id = there.get(name) || (await discord.call("POST", path, { name, image: "data:image/png;base64," + png })).id;
    if (!id) throw new Error(`no emoji for ${name}`);
    icons[cls] = `<:${name}:${id}>`;
  }
  await save({ v: VERSION, icons, old: RETIRED.map((n) => there.get(n)).filter(Boolean) });
}
