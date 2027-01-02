# RUIN Platform

Takes RUIN data out of the game, for org members only. It does two things: **RUIN Muster events show up in Discord**, and **every guild's roster** (name, class, level, last online) is kept up to date in a roster channel, with a thread for each guild. Each event gets its own post with the time in every reader's local time, role counts against what's needed, who signed up, the roster and soft reserves. The post updates as people sign up in game. A reminder goes out 15 minutes before the start. Two hours after the start the post and its reminder come down; a weekly event's post instead changes to next week's event (with fresh sign-ups), so each series has one post. If nobody who can manage the series has been in game since it started, RUIN Herald posts next week itself, with the id RUIN Muster would give it. Deleting an event in game deletes its post. Every event also gets a matching **Discord event** in the server's Events list.

Members can also work from Discord: sign up with the buttons on a post or in a pop-up from the upcoming events message (the reply then links the Discord event, as only members themselves can press Interested), or by pressing Interested on the Discord event (within 5 minutes, in the role their character last signed up in; taking it back withdraws them), **make events** with `/event create`, give an event a picture with `/event image`, and **delete** one they made with `/event delete`. Every command starts with `/event`; `/herald` or `/muster` lists them. Events made in Discord reach RUIN Muster in game through an officer's Scribe, so the whole org sees them in both places.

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

- **Sync to Discord (nothing to install).** In RUIN Muster, press Sync to Discord beside "Upcoming events" (or type `/event discord`), then in Discord type `/event sync` and paste. Long codes come in parts; paste each into its own box. Only people with Manage Server can use it, or roles named in `SYNC_ROLES`.
- **By itself, through guild chat.** In World of Warcraft, link the guild's chat to a Discord channel, and have RUIN Herald read it with `/event auto` (it needs View Channel and Read Message History there, and Message Content Intent in the Developer Portal). Then an officer with a linked Discord account ticks Auto in RUIN Muster. While they're online, their Muster posts what changed in guild chat (`[RUIN] … ~RM1:…`; RUIN users don't see those lines), for every guild of the org, and the posts follow within about a minute. Only members who may use `/event sync` count. Discord's own sign-ups still reach the game as before. Press Sync to Discord once at the start, so both sides have the same list.
- **RUIN Scribe (automatic).** Officers who run it get Discord updated on every reload or logout.

Addons can't reach the internet. Every RUIN client already keeps a copy of the org's events, so only a few officers need to run the **Scribe**, a small app that uploads that copy whenever the game saves. When copies from different scribes disagree, the Worker merges them by Muster's own rules: the newest edit wins, and sign-ups come from the most recent save.

| Folder | What it is |
| --- | --- |
| `worker/` | The Cloudflare Worker: `/ingest` for scribes, admin routes, Discord mirroring, a cron job every minute (updates from guild chat) and every 5 minutes (reminders, taking posts and reminders down 2 hours after the start, weekly posts moving on, retries) |
| `scribe/` | The Scribe, in Go. Builds one file each for Windows and Linux / Steam Deck |
| `.github/workflows/scribe.yml` | Pushing a tag like `scribe-v0.1.0` builds both Scribes and attaches them to a release |

## Test bot and live bot

| | Test | Live |
| --- | --- | --- |
| Discord | RUIN TEST SERVER | the main Discord |
| Deployed by a push to | `main` | `live` |
| Worker and database | `ruin-platform` | `ruin-platform-live` |
| Settings in `worker/wrangler.toml` | the top half | `[env.live]` |

They share the code and nothing else. A change goes to `main`, gets tried on the test server, and then goes live with:
```
git push origin main:live
```
To undo a bad release, use **Deployments → Rollback** on the live Worker in Cloudflare.

### Putting the live bot in the main Discord
1. **Application:** at <https://discord.com/developers/applications>, make a second application named *RUIN Herald* (one application can't serve both bots: Discord sends its button presses and commands to one address). Turn off **Public Bot**. Rename the first one *RUIN Herald (Test)*.
2. **Worker:** create the D1 database `ruin-platform-live` and put its ID under `[[env.live.d1_databases]]`. Create a Worker named `ruin-platform-live` from this repository: root directory `worker`, production branch `live`, deploy command `npx wrangler deploy --env live`, builds for other branches off. On the test Worker, builds for other branches must be off too.
3. **Settings:** put the new application's `DISCORD_APP_ID` and `DISCORD_PUBLIC_KEY`, and the main Discord's `EVENTS_CHANNEL_ID` and `ROSTER_CHANNEL_ID`, in the live Worker's dashboard or `[env.live.vars]`. Add `DISCORD_BOT_TOKEN` and a new `ADMIN_SECRET` as secrets.
4. **Invite and address:** invite the new application with the link in step 1 of the setup below, using its own ID, and set its Interactions Endpoint URL to `https://ruin-platform-live.<you>.workers.dev/interactions`.
5. **Scribes:** make each officer a token on the live Worker. An officer already running a Scribe runs `ruin-scribe setup <live address> <live token>`. To keep the test bot fed as well, one of them also runs `ruin-scribe test-server <test address> <test token>`.

The first upload posts every upcoming event and, over the next few 5-minute runs, a roster thread for every guild. Members link their characters again with `/event link`, since links are kept per bot.

## Setting it up (once, about 20 minutes)

### 1. The Discord bot
1. Go to <https://discord.com/developers/applications> → **New Application** → name it *RUIN*.
2. **Bot** → **Reset Token** → copy the token and keep it private.
3. Invite the bot with this link, putting your application ID (on **General Information**) in place of `APP_ID`:
   `https://discord.com/oauth2/authorize?client_id=APP_ID&scope=bot&permissions=17910013709312`
   That grants View Channel, Send Messages, Embed Links, Read Message History, Create Public Threads, Send Messages in Threads, Create Events and Manage Events, nothing else. (A bot already in the server can get any it lacks from its role: Server Settings → Roles → RUIN Herald.)
4. Make an `#events` channel that only org members can see. Turn on Developer Mode (User Settings → Advanced), then right-click the channel → **Copy Channel ID**.

### 1b. Slash commands
On the Developer Portal, under **General Information**, set **Interactions Endpoint URL** to `https://ruin-platform.<you>.workers.dev/interactions`. Within 5 minutes the Worker registers its commands with Discord by itself (`/health` shows `"commands": true`):

| Command | Who | What |
| --- | --- | --- |
| `/event create` | `EVENT_ROLES` | Make an event: title, date, time, time zone (remembered), type, size, note, picture |
| `/event image` | `EVENT_ROLES` | Add, change or remove an event's picture (with just the event, it opens an upload window): only its creator, or members with Manage Events |
| `/event delete` | the event's creator | Delete an event you made (in Discord, or in game as your linked character), after a confirm button |
| `/event link` | `SIGNUP_ROLE` | Link a Discord account to a WoW character (needed to sign up or make events); in game, `/event link <code>` |
| `/event sync` | Manage Server, or `SYNC_ROLES` | Paste a Sync to Discord code |
| `/event auto` | Manage Server | Update events by themselves from a channel linked to guild chat. `hide: True` deletes RUIN Muster's update lines there once they're read (needs Manage Messages in that channel) |
| `/event mirror` | Manage Server | Copy the event posts to the channel it's used in (1e) |
| `/event upcoming` | Manage Server | Post just the upcoming events message in the channel every few hours (1d) |
| `/event help`, `/herald`, `/muster` | everyone | The list of commands |

`SIGNUP_ROLE`, `EVENT_ROLES`, `SYNC_ROLES` and `DEFAULT_TIMEZONE` are in `worker/wrangler.toml`; role names are matched without regard to case.

### 1c. Events made in Discord
An event made with `/event create` is posted in RUIN Muster by the member's linked character, so in game it's theirs like any event they post: they (or an officer) can edit or delete it there, and they can delete it from Discord with `/event delete`. A deletion reaches the game through an officer's Scribe, whose Muster deletes the event for the org if the member's linked character posted it. It reaches the game the way Discord sign-ups do: an officer's Scribe writes it into Muster's `DiscordInbox.lua`, and that officer's Muster adds it and shares it with the org at their next login or reload. Until then the post says it hasn't reached the game, and an upload without it isn't taken as a deletion. Each member can have up to 10 upcoming events made in Discord.

An event's picture is the cover of its Discord event and shows on its post. Until it has one, the post has an Add a picture button. The post names who made the event in Discord and who added the picture. If the bot lacks Create Events or Manage Events, events are still made and posted; `/health` shows `"discordEvents"` with what's missing, and the Discord events appear within 5 minutes of the permission being given.

### 1d. Upcoming events
The events channel also has one message listing every upcoming event, soonest first. Sign up opens a pop-up with the event and a choice of role. It's edited as things change, and posted again at the bottom within 5 minutes of a new event post. If it's deleted by hand, it comes back the same way.

**Sync from App**, at the bottom of that message, opens the box for a Sync to Discord code, the same as `/event sync` and for the same members.

**Sync to App**, beside it, gives any member with the sign-up role a code with every event, its sign-ups and what was deleted in Discord, to paste into RUIN Muster (Sync from Discord, or `/event paste`). Their Muster passes what's new on to the org, so it works without an officer or a Scribe. Each bot signs its codes with a key it makes on first use and keeps in its database; the public half is `appKey` on `/health`, and RUIN Muster only takes codes from the bots whose keys are in its `AppData.lua`. Long codes open on a page with a Copy button; its link works for 15 minutes.

`/event upcoming` in any other text channel posts just this message there every 6 hours. Options: `hours` (1 to 168), `guild` (only that guild's events), `stop`. Each new one replaces the one before, and it's kept up to date in between. Its Sign up buttons work in any server. `/health` shows how many channels get it under `"upcoming"`, or what's stopping one.

### 1e. Mirrored channels
`/event mirror` in a text channel copies the event posts there and keeps them up to date, with an upcoming events message of its own. Options: `guild` (only that guild's events), `role` (a role that may sign up in that server, besides the ones in `SIGNUP_ROLE`), `stop` (end it and remove the copies). Running it again changes the options. Sign-ups belong to the event, so every copy shows and feeds the same list. The bot needs View Channel, Send Messages and Embed Links in the channel; `/health` shows how many channels are mirrored under `"mirrors"`, or what's stopping one.

For another server, invite the bot there first (a private application can only be invited by its owner, who needs Manage Server in it). Anyone with Manage Server there can then mirror events to its channels, so only invite it to servers that may see them. Making, changing, deleting and syncing events only works in the main server (the one with `EVENTS_CHANNEL_ID`). Reminders and Discord events are made for the main channel only.

### 1f. Roster threads
In the roster channel (`ROSTER_CHANNEL_ID`, an ordinary text channel) each guild has a one-line post, with how many members it has and how many are online, and a thread on it that holds the roster, over as many messages as it takes (Discord fits about 60 to 80 members in one). If a thread or post is deleted by hand, the bot makes it again. Discord hides a thread after 7 quiet days; the bot opens it again at the next roster change. If a guild hasn't been heard from in 14 days, its post is removed and its thread emptied and closed (deleting threads would take Manage Threads, which the bot doesn't ask for). If the bot can't make threads, `/health` says which permissions are missing under `"rosters"`.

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
Each officer then double-clicks `ruin-scribe.exe` (Windows) or runs `ruin-scribe-linux` (Steam Deck, in Desktop Mode). The first time, it asks for the address and token, finds WoW on its own, and offers to run hidden: it then starts with Windows (or at login) and shows no window. Double-clicking it again shows whether it's running and when it last uploaded; a newer download updates it. To remove it, double-click it and type `uninstall` (in the window that shows it's running, or at the first question); it stops it, takes it out of start-up, deletes its program files and offers to delete its settings, token and log too. From a command line: `ruin-scribe uninstall` (keeps the settings) or `ruin-scribe uninstall --all`. Its log is `scribe.log` next to its settings. `ruin-scribe test-server <address> <token>` sends the same uploads to a test bot as well (nothing comes back from it into the game). If it doesn't find your install, run `ruin-scribe add-path "D:\Battle.net\World of Warcraft"`.

To list scribes, send `GET /admin/scribes`. To cut one off, send `POST /admin/scribes/<id>/revoke`. If someone deletes posts in the channel, `POST /admin/resync` reposts everything.

## Handing it over
Everything lives in one Cloudflare account and one Discord application. To hand it over, add the next admin as a member of the Cloudflare account (Manage Account → Members) and of the Discord application's team, and give them `ADMIN_SECRET`. There's no server to keep running. At RUIN's size it stays within the free tiers.

## What leaves the game
Muster events (title, type, time, size, description, the rally zone but no coordinates, who signed up with role and class, roster groups and soft reserves) and each guild's roster (name, class, level, last online). Practice events, officer notes, Watch cases, chat and BattleTag hashes never leave the game. The events channel's Discord permissions decide who can see the posts.

## Development
`cd worker && npm test` runs the unit tests (merging, codes, rosters, dates and times, command definitions, the two bots' settings). The end-to-end tests run a local Worker against `test/fake-discord.mjs` (`npm run e2e` runs both in Node, no wrangler needed): `test/e2e-interactions.mjs` (paste, buttons, linking, replies) and `test/e2e-events.mjs` (events made in Discord, Discord events, pictures), `test/e2e-weekly.mjs` `test/e2e-mirrors.mjs` (mirrored channels, scheduled upcoming events) and `test/e2e-rosters.mjs` (roster threads). `cd scribe && go test ./...` runs the Scribe's tests. For a local run, put `DISCORD_API` (a stand-in such as `node test/fake-discord.mjs`), `DISCORD_BOT_TOKEN`, `ADMIN_SECRET` and `EVENTS_CHANNEL_ID` in `worker/.dev.vars`, then run `npm run db:init:local` and `npm run dev`.

## Coming next
Discord sign-in for a web dashboard (census, roster, attendance, loot history).
