#!/usr/bin/env sh
# Runs the end-to-end tests against a Worker in Node (test/local-worker.mjs)
# and the stand-in Discord (test/fake-discord.mjs). No wrangler needed.
#   sh test/e2e.sh            every suite (interactions, events, weekly, rosters, mirrors, guildchat)
#   sh test/e2e.sh events     just test/e2e-events.mjs
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
node -e '
const c = require("node:crypto"); const fs = require("node:fs");
const { publicKey, privateKey } = c.generateKeyPairSync("ed25519");
fs.writeFileSync(process.argv[1] + "/key.pem", privateKey.export({ type: "pkcs8", format: "pem" }));
fs.writeFileSync(process.argv[1] + "/pub.hex", publicKey.export({ type: "spki", format: "der" }).subarray(12).toString("hex"));
' "$tmp"
# the suites run side by side, each with its own Worker and Discord
base=$((18000 + $$ % 800 * 10)); n=0; pids=""
for suite in ${1:-interactions events weekly rosters mirrors guildchat}; do
  dport=$((base + n * 2)); wport=$((dport + 1)); n=$((n + 1))
  (
    node test/fake-discord.mjs $dport > "$tmp/$suite.discord.log" 2>&1 &
    dpid=$!
    node --no-warnings test/local-worker.mjs $wport "http://127.0.0.1:$dport" "$(cat "$tmp/pub.hex")" > "$tmp/$suite.worker.log" 2>&1 &
    wpid=$!
    sleep 2
    node test/e2e-$suite.mjs "http://127.0.0.1:$wport" "http://127.0.0.1:$dport" "$tmp/key.pem" > "$tmp/$suite.out" 2>&1
    code=$?
    kill $dpid $wpid 2>/dev/null
    exit $code
  ) &
  pids="$pids $suite:$!"
done
status=0
for p in $pids; do
  wait "${p#*:}" || status=1
  echo "== e2e-${p%%:*}"; cat "$tmp/${p%%:*}.out"
done
rm -rf "$tmp"
exit $status
