// The test and live bots come from one wrangler.toml and must share nothing
// but code. Asks wrangler's own reader what each would deploy with.
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { unstable_readConfig as readConfig } from "wrangler";

const config = fileURLToPath(new URL("../wrangler.toml", import.meta.url));
const testBot = readConfig({ config }, { hideWarnings: true });
const live = readConfig({ config, env: "live" }, { hideWarnings: true });

// not known until the live bot is in the main Discord, or set in the dashboard
const LATER = ["ROSTER_CHANNEL_ID"];

test("the live bot is a Worker of its own, with its own timer", () => {
  assert.equal(testBot.name, "ruin-platform");
  assert.equal(live.name, "ruin-platform-live");
  assert.deepEqual(live.triggers.crons, testBot.triggers.crons);
  assert.equal(live.keep_vars, true);
  assert.equal(live.main, testBot.main);
});

test("the live bot has its own database", () => {
  assert.equal(live.d1_databases.length, 1);
  assert.equal(live.d1_databases[0].binding, "DB");
  assert.notEqual(live.d1_databases[0].database_name, testBot.d1_databases[0].database_name);
  assert.notEqual(live.d1_databases[0].database_id, testBot.d1_databases[0].database_id);
});

test("the live bot has every setting, none of them the test server's", () => {
  for (const k of Object.keys(testBot.vars)) if (!LATER.includes(k)) assert.ok(live.vars[k], `${k} is missing from [env.live.vars]`);
  for (const k of [...LATER, "HERALD", "DISCORD_APP_ID", "DISCORD_PUBLIC_KEY"]) assert.notEqual(live.vars[k], testBot.vars[k], `${k} is the test bot's`);
  assert.ok(!JSON.stringify(live.vars).includes("Test Server"), "a test server role is on the live bot");
});
