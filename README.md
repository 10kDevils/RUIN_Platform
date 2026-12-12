# RUIN Platform

Takes RUIN data out of the game, for org members only. It does two things: **RUIN Muster events show up in Discord**, and **every guild's roster** (name, class, level, last online) is kept up to date in a roster channel. Each event gets its own post with the time in every reader's local time, role counts against what's needed, who signed up, the roster and soft reserves. The post updates as people sign up in game. A reminder goes out 15 minutes before the start, and the post greys out once the event ends. Deleting an event in game deletes its post.

```
 WoW (RUIN Muster) ──saves on logout or /reload──▶ RUIN_Muster.lua
                                                       │
                                     RUIN Scribe (2–5 officers' PCs or Steam Decks)
                                                       │ HTTPS, scribe token
                                                       ▼
                            Cloudflare Worker + D1 database (free tier)
                                                       │ bot token
                                                       ▼
                                          Discord #events channel
```

There are two ways to get events from the game to Discord:

- **Copy for Discord (nothing to install).** In RUIN Muster, press Copy for Discord beside "Upcoming events" (or type `/muster discord`), then in Discord type `/muster sync` and paste. Long codes come in parts; paste each into its own box. Only people with Manage Server can use it unless a server admin gives it to a role (Server Settings → Integrations → RUIN Herald).
- **RUIN Scribe (automatic).** Officers who run it get Discord updated on every reload or logout.

Addons can't reach the internet. Every RUIN client already keeps a copy of the org's events, so only a few officers need to run the **Scribe**, a small app that uploads that copy whenever the game saves. When copies from different scribes disagree, the Worker merges them by Muster's own rules: the newest edit wins, and sign-ups come from the most recent save.

| Folder | What it is |
| --- | --- |
| `worker/` | The Cloudflare Worker: `/ingest` for scribes, admin routes, Discord mirroring, a cron job every 5 minutes (reminders, "Ended", retries) |
| `scribe/` | The Scribe, in Go. Builds one file each for Windows and Linux / Steam Deck |
| `.github/workflows/scribe.yml` | Pushing a tag like `scribe-v0.1.0` builds both Scribes and attaches them to a release |

## Setting it up (once, about 20 minutes)

### 1. The Discord bot
1. Go to <https://discord.com/developers/applications> → **New Application** → name it *RUIN*.
2. **Bot** → **Reset Token** → copy the token and keep it private.
3. Invite the bot with this link, putting your application ID (on **General Information**) in place of `APP_ID`:
   `https://discord.com/oauth2/authorize?client_id=APP_ID&scope=bot&permissions=84992`
   That grants View Channel, Send Messages, Embed Links and Read Message History, nothing else.
4. Make an `#events` channel that only org members can see. Turn on Developer Mode (User Settings → Advanced), then right-click the channel → **Copy Channel ID**.

### 1b. Slash commands
On the Developer Portal, under **General Information**, set **Interactions Endpoint URL** to `https://ruin-platform.<you>.workers.dev/interactions`. Within 5 minutes the Worker registers `/muster` with Discord by itself (`/health` shows `"commands": true`).

### 2. The Worker
The database (`ruin-platform`) already exists, and its ID is in `worker/wrangler.toml`. The Worker creates its own tables the first time it runs.

1. Cloudflare dashboard → **Workers & Pages** → **Create** → **Import a repository** → pick `10kDevils/RUIN_Platform`, with root directory `worker`. Every push to `main` then deploys it.
2. On the Worker's **Settings → Variables and Secrets** page, add:
   - `EVENTS_CHANNEL_ID` (text): the Discord channel ID
   - `DISCORD_BOT_TOKEN` (secret): the bot token
   - `ADMIN_SECRET` (secret): a long random password you make up
3. Open `https://ruin-platform.<you>.workers.dev/health`. It should show `"discord": true`.

Prefer the command line? `npm install`, `npx wrangler login`, `npx wrangler secret put ...` and `npm run deploy` do the same from `worker/`.

### 3. Scribes
Make a token for each officer who will run a Scribe (PowerShell or any terminal):
```
curl.exe -X POST https://ruin-platform.<you>.workers.dev/admin/scribes -H "Authorization: Bearer <ADMIN_SECRET>" -d "{\"name\":\"Tyler\"}"
```
Each officer then double-clicks `ruin-scribe.exe` (Windows) or runs `ruin-scribe-linux` (Steam Deck, in Desktop Mode). The first time, it asks for the address and token, finds WoW on its own, and offers to run hidden: it then starts with Windows (or at login) and shows no window. Double-clicking it again shows whether it's running and when it last uploaded; a newer download updates it. `ruin-scribe uninstall` stops it. Its log is `scribe.log` next to its settings. If it doesn't find your install, run `ruin-scribe add-path "D:\Battle.net\World of Warcraft"`.

To list scribes, send `GET /admin/scribes`. To cut one off, send `POST /admin/scribes/<id>/revoke`. If someone deletes posts in the channel, `POST /admin/resync` reposts everything.

## Handing it over
Everything lives in one Cloudflare account and one Discord application. To hand it over, add the next admin as a member of the Cloudflare account (Manage Account → Members) and of the Discord application's team, and give them `ADMIN_SECRET`. There's no server to keep running. At RUIN's size it stays within the free tiers.

## What leaves the game
Only Muster events: title, type, time, size, description, the rally zone (no coordinates), who signed up with role and class, roster groups and soft reserves. Practice events, officer notes, Watch cases, chat and BattleTag hashes never leave the game. The events channel's Discord permissions decide who can see the posts.

## Development
`cd worker && npm test` runs the merge and formatting tests. `cd scribe && go test ./...` runs the Scribe's tests. For a local run, put `DISCORD_API` (a stand-in such as `node test/fake-discord.mjs`), `DISCORD_BOT_TOKEN`, `ADMIN_SECRET` and `EVENTS_CHANNEL_ID` in `worker/.dev.vars`, then run `npm run db:init:local` and `npm run dev`.

## Coming next
Discord sign-in for a web dashboard (census, roster, attendance, loot history), then signing up from Discord. That second step needs the Scribe to write a small data file that RUIN reads at login.
