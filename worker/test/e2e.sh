#!/usr/bin/env sh
# Runs the end-to-end tests against a Worker in Node (test/local-worker.mjs)
# and the stand-in Discord (test/fake-discord.mjs). No wrangler needed.
#   sh test/e2e.sh            every suite (interactions, events, weekly, rosters)
#   sh test/e2e.sh events     just test/e2e-events.mjs
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
node -e '
const c = require("node:crypto"); const fs = require("node:fs");
const { publicKey, privateKey } = c.generateKeyPairSync("ed25519");
fs.writeFileSync(process.argv[1] + "/key.pem", privateKey.export({ type: "pkcs8", format: "pem" }));
fs.writeFileSync(process.argv[1] + "/pub.hex", publicKey.export({ type: "spki", format: "der" }).subarray(12).toString("hex"));
' "$tmp"
status=0
for suite in ${1:-interactions events weekly rosters}; do
  dport=$((18800 + $$ % 500)); wport=$((dport + 1))
  node test/fake-discord.mjs $dport > "$tmp/discord.log" 2>&1 &
  dpid=$!
  node --no-warnings test/local-worker.mjs $wport "http://127.0.0.1:$dport" "$(cat "$tmp/pub.hex")" > "$tmp/worker.log" 2>&1 &
  wpid=$!
  sleep 1
  echo "== e2e-$suite"
  node test/e2e-$suite.mjs "http://127.0.0.1:$wport" "http://127.0.0.1:$dport" "$tmp/key.pem" || status=1
  kill $dpid $wpid 2>/dev/null
  wait $dpid $wpid 2>/dev/null
done
rm -rf "$tmp"
exit $status
