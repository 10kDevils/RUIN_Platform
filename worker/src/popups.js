// The pop-up windows (Discord modals).
//   op:<event>   the Sign up button on an upcoming events message: the event as
//                its post shows it, and a choice of role. Discord allows no
//                buttons in a pop-up, so it's a choice and Submit (sg:<event>).
//   ip:<event>   Add a picture, on event posts without one: a place to upload one (img:<event>).

import { ROLE, eventMessage, plain } from "./discord.js";

const label = (title, component, description) => ({ type: 18, label: title, ...(description ? { description } : {}), component });
// a pop-up's title shows as typed, without formatting
const heading = (s) => (plain(String(s || "").replace(/\s+/g, " ").trim()).replace(/\\(?=[*_~`>|])/g, "") || "Event").slice(0, 45);

// ev: the event as its post shows it; guid: the member's character
export function signupPopup(ev, guid) {
  const e = eventMessage(ev).embeds[0];
  // the choices below count every role, so only those with people are listed
  const fields = e.fields.filter((f) => f.name !== "\u200b" && f.value !== "—").map((f) => `**${f.name}**\n${f.value}`);
  const signups = Object.values(ev.signups || {}), mine = (ev.signups || {})[guid];
  const [t, h] = ev.need || [], [m, r] = Array.isArray(ev.needDps) ? ev.needDps : [];
  const want = { T: t, H: h, M: m, R: r };
  const options = ["T", "H", "M", "R"].map((k) => {
    const n = signups.filter((s) => s.role === k).length;
    return { value: k, label: `${ROLE[k]} (${want[k] ? `${n} of ${want[k]}` : n})`, ...(mine && mine.role === k ? { default: true } : {}) };
  });
  if (mine) options.push({ value: "X", label: "Withdraw" });
  return { type: 9, data: { custom_id: `sg:${ev.id}`, title: heading(ev.title), components: [
    // a pop-up can't show a picture, only link to it
    { type: 10, content: [e.description, ...(ev.image && ev.image.url ? [`🖼️ [See the picture](${ev.image.url})`] : []), ...fields].join("\n").slice(0, 3900) },
    label(mine ? "Change your sign-up" : "Sign up as", { type: 21, custom_id: "role", options, required: true }),
  ] } };
}

export function picturePopup(eventId, title) {
  return { type: 9, data: { custom_id: `img:${eventId}`, title: heading(title), components: [
    label("Picture", { type: 19, custom_id: "picture", min_values: 1, max_values: 1, required: true, file_types: ["image"] }, "PNG, JPEG, GIF or WebP, under 4 MB. Wide ones look best (800×320)."),
  ] } };
}

// What was chosen in a pop-up's box: a value, or the uploaded file.
export function chosen(data, id) {
  const c = (data.components || []).map((x) => x.component).find((x) => x && x.custom_id === id);
  if (!c) return null;
  if (c.type === 19) return (data.resolved && data.resolved.attachments && data.resolved.attachments[(c.values || [])[0]]) || null;
  return c.value ?? null;
}
