import test from "node:test";
import assert from "node:assert/strict";
import { commandsFor, COMMANDS } from "../src/interactions.js";

// Discord refuses the whole set if any command breaks its rules
function checkOptions(opts, where) {
  let optionalSeen = false;
  const names = new Set();
  for (const o of opts || []) {
    assert.match(o.name, /^[-_\p{Ll}\p{N}]{1,32}$/u, `${where}: name ${o.name}`);
    assert.ok(!names.has(o.name), `${where}: duplicate ${o.name}`); names.add(o.name);
    assert.ok(o.description && o.description.length <= 100, `${where}.${o.name}: description length ${o.description?.length}`);
    if (o.type === 1 || o.type === 2) { checkOptions(o.options, `${where} ${o.name}`); continue; }
    if (o.required) assert.ok(!optionalSeen, `${where}.${o.name}: required option after an optional one`);
    else optionalSeen = true;
    if (o.choices) {
      assert.ok(o.choices.length <= 25, `${where}.${o.name}: ${o.choices.length} choices`);
      assert.ok(!o.autocomplete, `${where}.${o.name}: choices and autocomplete`);
      for (const c of o.choices) assert.ok(c.name.length >= 1 && c.name.length <= 100 && String(c.value).length <= 100, `${where}.${o.name}: choice ${c.name}`);
    }
  }
  assert.ok((opts || []).length <= 25, `${where}: too many options`);
}

test("every command meets Discord's rules", () => {
  for (const c of COMMANDS) {
    assert.match(c.name, /^[-_\p{Ll}\p{N}]{1,32}$/u);
    assert.ok(c.description.length <= 100, c.name);
    checkOptions(c.options, "/" + c.name);
  }
  assert.deepEqual(COMMANDS.map((c) => c.name), ["event", "herald", "muster"]);
  assert.deepEqual(COMMANDS.find((c) => c.name === "event").options.map((o) => o.name), ["create", "image", "delete", "link", "sync", "mirror", "upcoming", "help"], "everything is under /event");
  for (const c of COMMANDS) assert.equal(c.default_member_permissions, undefined, `/${c.name} is open to all; the bot checks roles and permissions`);
  assert.equal(COMMANDS.find((c) => c.name === "event").default_member_permissions, undefined, "/event is open to all; roles are checked by the bot");
});

test("only the test bot has /event chat-check", () => {
  const subs = (env) => commandsFor(env).find((c) => c.name === "event").options.map((o) => o.name);
  assert.ok(subs({ HERALD: "test" }).includes("chat-check"));
  assert.ok(!subs({ HERALD: "live" }).includes("chat-check") && !subs({}).includes("chat-check"));
  for (const c of commandsFor({ HERALD: "test" })) checkOptions(c.options, "/" + c.name);
});
