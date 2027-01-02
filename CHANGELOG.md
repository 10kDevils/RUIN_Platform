# Changelog

## 0.1.43

- **The guild chat route is gone.** `/event auto`, reading and hiding lines in a channel linked to guild chat, and the timer that ran every minute (it's every 5 again). Its lines looked out of place to players without RUIN. Events go between the game and Discord with Sync to App and Sync from App, `/event sync` or a RUIN Scribe. Events that came through guild chat stay.

## 0.1.42

- **Hide the update lines.** `/event auto hide: True` deletes RUIN Muster's `[RUIN] … ~RM1:…` lines from the linked channel once they're read, within about a minute, and the ones already read among its last 100 messages. Off unless switched on; only lines the game sent in that form go. It needs Manage Messages in that channel.

## 0.1.41

- **Events update by themselves from guild chat.** World of Warcraft can link a guild's chat to a Discord channel. An officer's RUIN Muster (with Auto ticked) says there what changed in the game, and RUIN Herald reads it every minute and updates the event posts: new and changed events, sign-ups, withdrawals, published groups and deletions. `/event auto` with the channel sets it up (Manage Server), without one shows how it's going, and `stop` ends it.
- Only lines the game itself sent count, from members with Manage Server or a role in `SYNC_ROLES`. It needs View Channel and Read Message History in that channel, and the application's Message Content Intent.
- Withdrawing in game also takes off a sign-up made in Discord, when it comes this way.
- `/event chat-check`, the trial for this, is gone. The timer now runs every minute; everything but guild chat still happens every 5.

## 0.1.40

- **`/event chat-check`, on the test bot only.** Shows what the bot can read in a channel linked to a guild's in-game chat: a trial for syncing events through guild chat, since Discord lets no bot post there. Nothing is stored, and the live bot doesn't have the command.

## 0.1.39

- **Sync from App**, beside Sync to App on the upcoming events message: opens the box for a Sync to Discord code from RUIN Muster, the same as `/event sync` and for the same members.

## 0.1.38

- **Sync to App.** A button on the upcoming events message gives any member with the sign-up role a code with every event, its sign-ups (made in Discord too) and what was deleted in Discord. Pasted into RUIN Muster (Sync from Discord), it brings that Muster up to date, which passes what's new on to the org. No officer or RUIN Scribe needed.
- The code is signed with a key this bot makes for itself; `/health` shows the public half as `appKey`, which has to be in RUIN Muster (AppData.lua) for that bot's codes to count in game.
- A code too long for a Discord message is on a page with a Copy button, behind a private link that works for 15 minutes.

## 0.1.37

- **Interested signs you up.** Clicking Interested on a Discord event signs up the member's linked character, in the role it last signed up in (in Discord or in game), within about 5 minutes. Taking Interested back withdraws it, unless the sign-up was made or changed by hand. It needs a linked character, the sign-up role and an earlier sign-up; until then nothing happens. The Discord events say so.

## 0.1.36

- **Add a picture from the post.** Event posts without a picture have an Add a picture button, which opens the upload window for the event's creator (or members with Manage Events) and tells anyone else why not. It goes once there's a picture; `/event image` changes or removes it. Copies in other servers don't have it.
- The sign-up pop-up links to the event's picture. Discord can't show one in a pop-up.

## 0.1.35

- The sign-up pop-up is shorter, so the role choices show without scrolling.

## 0.1.34

- **Sign up without leaving the list.** Sign up on an upcoming events message opens a pop-up with the event's details, who's signed up, and a choice of Tank, Healer, Melee, Ranged or Withdraw. Discord allows no buttons in a pop-up, so it's a choice and Submit. It works in every channel with the message, also in servers without event posts.
- **Pictures are easier to add.** `/event image` with just the event opens an upload window, and the reply to `/event create` has an Add a picture button. In `/event create`, the picture is now the first of the optional fields.
- **Interested.** Discord gives bots no way to mark a member Interested in a Discord event. After signing up, the reply has the event's link, where one click does it. Members who already are don't get it.
- The message posted by `/event upcoming` is updated right after a sign-up, not by the timer.

## 0.1.33

- **Upcoming events on a schedule.** `/event upcoming`, used in a channel by someone with Manage Server, posts just the upcoming events message there every 6 hours (`hours` changes that, 1 to 168), for every guild or one (`guild`). Each new one replaces the one before, and it's kept up to date in between. When nothing is planned, no new one is posted. `stop` ends it. Up to 10 channels.

## 0.1.32

- Class icons have a border in their class's color.

## 0.1.31

- The Tank, Healer and Melee icons are brightened to match Ranged.

## 0.1.30

- **Role icons match RUIN Muster.** Event posts, their sign-up buttons and the upcoming events message show the same Tank, Healer, Melee and Ranged icons as the addon. Like the class icons, they belong to the bot.

## 0.1.29

- **Class icons on event posts.** Each sign-up shows its class's WoW icon in front of the name instead of the class's name after it. The icons belong to the bot, so they work on every copy in every server without adding anything there; the bot uploads them itself the first time.
- A role with very many sign-ups no longer risks going over Discord's limit for a list.

## 0.1.28

- **Events can be mirrored to other channels.** `/event mirror`, used in a channel by someone with Manage Server, copies every event post there (or one guild's with `guild`), plus an upcoming events message. It works in this server and in any other the bot is in. Sign-ups are shared: a button on any copy updates them all. `role` lets another role sign up in that server, and `stop` ends it and removes the copies. Up to 10 channels.
- Reminders and Discord events stay with the main channel. In other servers only signing up, linking and mirroring work: events are made, changed and deleted in the main server.

## 0.1.27

- **Rosters are a line per member again** (name, class, level, last online), over as many messages in the guild's thread as it takes. The attached file is gone, and Attach Files isn't needed.
- **The upcoming events message has a new look:** a card per event with its type's icon, a bar for how full it is, what each role still needs, and a Sign up button that jumps to the event's post. Past the first 8, events get a line each.

## 0.1.26

- **Upcoming events in one message.** The events channel has one message listing every upcoming event, soonest first: name (a link to its post), time, type and how many signed up. It updates as events and sign-ups change, and moves below the newest event post so it's what the channel opens on.

## 0.1.25

- **Events are back to one full post each in the channel**, with the sign-up buttons, and no threads. Posts that had a thread are posted again within 5 minutes, and the old threads are emptied and closed. Rosters keep their threads.

## 0.1.24

- Small guilds' rosters no longer ask Discord for anything that needs Attach Files. `/health` shows which request Discord refused when rosters are held up.

## 0.1.23

- **Channel posts no longer repeat their thread.** An event's post is two lines: its name, then the time and how many signed up. The sign-up buttons, role counts and everything else are in the thread, which leaves out the name and time. A guild's roster post is one line: name, members, online, when it was updated. Existing posts are changed in place.

## 0.1.22

- **Each guild's roster is one message in its thread.** A guild of up to about 60 members is listed whole. Discord can't fit more in a message, so a bigger guild's shows who's online, grouped by class, with everyone (class, level, last online) in an attached text file. The extra messages from before are removed.
- The file needs Attach Files in the roster channel. Without it the message goes up without the file, and `/health` says so under `"rosters"`. The invite link in the README asks for it.

## 0.1.21

- **A thread for each event.** The events channel holds one short post per event: when, what type, how full each role is, and the sign-up buttons. Its thread has the rest: description, picture, who signed up, groups, soft reserves, the reminder and any chat. Existing posts are shortened and get their thread within a few minutes.
- Signing up with a button adds you to the event's thread.
- Two hours after the start the post comes down and the thread is closed; it keeps the details and the chat. A weekly event's thread moves on to next week with its post, and is renamed for the new date. Deleting an event closes its thread with a note.
- Needs Create Public Threads and Send Messages in Threads in the events channel. Without them, posts show everything themselves as before, and `/health` says so under `"eventThreads"`.
- The timer keeps to Cloudflare's 50 outside calls a run: events first, then rosters, and the next run carries on.
- The end-to-end suites run side by side.

## 0.1.20

- **A thread for each guild's roster.** The roster channel now holds one short post per guild (members, online, when it was updated) with a thread on it, and the full roster is in the thread. The old roster posts are removed once every guild has its thread. Needs Create Public Threads and Send Messages in Threads; `/health` says if they're missing, and the invite link in the README asks for them.
- Roster updates are spread over several runs when there are many: at most 30 Discord calls a run, guilds updated longest ago first, and a run that stops halfway carries on where it left off. Before, one failure in the middle could repost every guild.

## 0.1.19

- **A live bot beside the test bot.** `worker/wrangler.toml` now describes two bots with the same code and nothing else in common: the test bot (RUIN TEST SERVER, Worker `ruin-platform`, deployed from `main`) and the live bot (the main Discord, Worker `ruin-platform-live`, deployed from `live`). Each has its own database, Discord application, channels and secrets. Changes go to `main` first and reach the live bot when `live` is moved up to it. A test checks the live settings never point at the test server's. `/health` says which bot it is (`"herald"`).
- **One Scribe can feed both bots** (Scribe 0.1.10): `ruin-scribe test-server <address> <token>` also sends every upload to a test bot; `test-server off` stops it. Only the main server's Discord sign-ups, events and deletions go into the game, so nothing tried on the test server reaches the org. The test bot's problems never hold up the live one.
- `ruin-scribe setup` and `test-server` restart the hidden Scribe, so new settings apply at once.

## 0.1.18

- **Uninstall the Scribe from its own window** (Scribe 0.1.9): double-click it and type `uninstall`, either where it shows it's running or at the first question. It stops the Scribe, takes it out of start-up, deletes its program files, and asks whether to delete its settings, token and log as well (keep them for a reinstall). From a command line, `ruin-scribe uninstall --all` does all of it.

## 0.1.17

- **Reminders always come down.** Every "starts soon" reminder is now taken down 2 hours after its event starts, or as soon as the event is deleted, including reminders whose post had already gone and those of events the bot no longer keeps (it used to forget those after 30 days and leave the message up).
- The Node test runner (`test/local-worker.mjs`) takes SQL at `/__sql` for tests that need an event that started hours ago.

## 0.1.16

- **Delete your events from Discord.** `/event delete` lists the upcoming events you made (in Discord, or in game as your linked character) as you type; pick one, then press *Delete it* (or *Keep it*). Its post and Discord event go at once, and an officer's Scribe carries the deletion to RUIN Muster in game, which deletes it for the org if it really is your character's event (Scribe 0.1.8, Muster 0.9.13). Until the game has deleted it, uploads that still hold it don't bring it back. An event made in Discord that hadn't reached the game yet simply never does.
- **Every command is under `/event`:** `/event create`, `/event image`, `/event delete`, `/event link` (was `/link-character`), `/event sync` (was `/muster sync`) and `/event help`. `/herald` and `/muster` list them too. The bot replaces the old commands within 5 minutes of the update.
- **Who can sync:** members with Manage Server, or a role named in `SYNC_ROLES` (Director, Commander, Officer, Lieutenant, Sergeant, Corporal, Technical and WRNT). (Giving `/muster sync` to a role under Server Settings → Integrations no longer applies, since `/event` is open to all and the bot checks each part.)
- In game, `/event link <code>` (and `/event discord`, `/event sync`, `/event scribe`) do what the `/muster` ones did; RUIN Herald's replies say so.
- The end-to-end tests run without wrangler: `npm run e2e` (a Worker in Node, on its built-in SQLite).

## 0.1.15

- **Posts come down 2 hours after the start**, with their reminders (they used to grey out and stay). Matching Discord events go once their run is over.
- **Weekly posts move on to next week** 2 hours after the start: the same post shows next week's event, with its own sign-ups, so each weekly series has one post. Next week's event, which RUIN Muster posts in game when this week's starts, waits for the hand-over instead of getting a post of its own. If nobody who can manage the series has been in game since it started, RUIN Herald makes next week's event itself, with the same id Muster gives it, so they become one when Muster rolls the series over; until the game has it, a list without it isn't a deletion, and stopping the series in game takes it down.
- The bot now keeps each event's weekly series and week (from the Scribe, and from Copy for Discord codes with RUIN Muster 0.9.14).

## 0.1.14

- **Melee and Ranged instead of DPS** (with RUIN Muster 0.9.13): event posts have Tank, Healer, Melee, Ranged and Withdraw buttons and a column for each, with what the event asks for. DPS sign-ups from older versions get their own column; events posted before the split show damage as one DPS column, saying who is melee or ranged. A DPS button on a post that hasn't updated yet says to pick Melee or Ranged.
- **A clearer Healer button:** ❤️‍🩹 instead of a faint ➕.

## 0.1.13

- **Make events in Discord.** `/event create` (title, date, time, time zone, type, size, note, picture) for members with Citizen, VIP, Patreon, Epic, Relic or Legendary (`EVENT_ROLES`). The event is posted in RUIN Muster by the member's linked character, and reaches the game through an officer's Scribe the same way Discord sign-ups do (Scribe 0.1.7, Muster 0.9.12). Dates like 12/20, Dec 20, tomorrow or saturday and times like 8pm or 20:00 are understood; the time zone is remembered per member. Up to 10 upcoming events per member.
- **Matching Discord events.** Every event, made in game or in Discord, gets a Discord event in the server's Events list, updated and deleted along with its post. Needs the bot's Create Events and Manage Events permissions; `/health` says if they're missing.
- **Event pictures.** `/event image` sets or removes a picture: it becomes the Discord event's cover and shows on the post. Only the event's creator can change it, plus members with Manage Events (to take one down). The post names who made the event in Discord and who added the picture.
- Until the game has an event made in Discord, an upload without it isn't taken as a deletion; once Muster has added it (it tells the bot through the Scribe, or in a Copy for Discord code), deleting it in game deletes it everywhere.

## 0.1.12

- **RUIN Herald's private replies tidy themselves up.** The "Signed up … / Withdrew …" confirmations, link instructions and /muster sync results go away on their own after about 5 minutes (5 to 10, on the timer). Pressing a button again on the same event removes your earlier replies about it at once, so only the latest one shows. (Discord lets a bot remove these only within 15 minutes.)

## 0.1.11

- **Scribe uploads no longer time out.** The bot used to update Discord (event posts, then every changed roster post) before answering an upload, and when Discord slowed it down the Scribe gave up after a minute. Now an upload is saved and answered at once; event posts update right after in the background, and roster posts within 5 minutes on the timer, which also catches up on anything left over.

## 0.1.10

- **Character IDs, org-wide.** Rosters from every guild in the org now carry each member's character ID (RUIN Core), the Scribe passes them on (Scribe 0.1.6), and events carry their poster's ID (Muster 0.9.11). Herald shows whole names by exact ID match in any guild's roster, so two members with the same first name, or a member signed up under another guild, come out right. Guilds still on an older RUIN fall back to the first-name match until they update.

## 0.1.9
- **Whole names on event posts and reminders.** Muster saves a sign-up with the name the game gives at that moment, which on WoW Forever is only the first word until RUIN has read the guild roster ("Asterion"). RUIN Herald now fills in the whole name from the guild rosters ("Asterion Sumarr") when exactly one member of that guild matches, for sign-ups, rosters, reserves, reminders and "Posted by".

## 0.1.8
- SIGNUP_ROLE can name several roles, comma-separated. The RUIN TEST SERVER uses "Citizen, Test Server Role", so its Test Server Role can use the sign-up buttons and /link-character.

## 0.1.7
- **Sign up from Discord.** Event posts get Tank / Healer / DPS / Withdraw buttons, for members with the SIGNUP_ROLE role (by name; "Citizen"). The first click (or /link-character) gives a code; the player types /muster link CODE in game once, RUIN checks it's really them, and a Scribe upload or a /muster sync paste confirms the link. Sign-ups show on the post at once (marked 💬) and the newer choice wins, in game or in Discord.
- Scribe 0.1.5 sends link claims with uploads and, every 2 minutes, writes Discord sign-ups into RUIN Muster's DiscordInbox.lua for the game to read at login or reload. GET /discord-signups (Scribe token) serves them.
- Copy for Discord codes can carry link claims too. Needs RUIN Muster 0.9.9.
- The Healer button uses the ➕ emoji (Discord refuses buttons with ✚, which isn't one of its emoji).

## 0.1.6
- **Guild rosters in Discord.** RUIN Herald keeps one post per guild in the roster channel (ROSTER_CHANNEL_ID): every member's full name, class, level and when they were last online (or online), most recently online first. Posts are edited in place as rosters change; a big guild spans several posts, and if the guilds or the number of posts change they're reposted in order. A guild not heard from in 14 days is dropped.
- Scribe 0.1.4 reads the rosters RUIN Core saves (RUIN_Core.lua, next to RUIN_Muster.lua) and sends them with each upload. Needs the RUIN Core that saves your own guild's roster at logout.
- /health shows whether the roster channel is set.

## 0.1.5
- **Deleted events now leave Discord whichever way the update comes.** Before, a deletion only counted if the same source (a Scribe or a /muster sync paste) that first sent the event later sent its list without it, so an event that arrived by paste outlived its deletion when the next update came from a Scribe, and its 15-minute reminder still went out. Now any newer full list without the event deletes it (if it's at least 2 minutes newer than the event's last edit).
- Reminders are deleted along with their event.

## 0.1.4
- Scribe 0.1.3: fixed its window not taking typing on Windows (keys went to File Explorer, and Enter opened another copy). The Scribe is an ordinary console program again; running hidden uses a separate windowless copy, ruin-scribe-hidden.exe, that install writes beside it.

## 0.1.3
- **/muster sync in Discord: no program needed.** RUIN Muster's new Copy for Discord button gives a code for every upcoming event; an officer types /muster sync, pastes it, and RUIN Herald updates all the posts (deleted events disappear too). Long codes come in parts, one per paste box. Discord's Manage Server permission by default; server admins can give it to a role (Server Settings > Integrations > RUIN Herald).
- The Worker answers Discord over HTTP (signed requests only) and registers /muster by itself.
- **Scribe 0.1.2 runs hidden.** Double-click once: it asks to run hidden and start with Windows (or at login on Linux / Steam Deck), with no window. Double-clicking again shows its status, and a newer download updates it. ruin-scribe uninstall stops it.
- /health also shows whether /muster is registered.

## 0.1.2
- Scribe 0.1.1 finds RUIN Muster's saved data: WoW names the file RUIN_Muster.lua (after the addon), not RUIN_MusterDB.lua.

## 0.1.1
- The Worker creates its database tables on first run: no schema step when setting up or handing over.
- Connected to RUIN's Cloudflare database; the Discord channel ID moves to the dashboard and survives deploys.

## 0.1.0
- First version: RUIN Muster events mirrored to Discord (one post per event, updated as people sign up, 15-minute reminders, "Ended" after the event, deleted with the event).
- RUIN Scribe for Windows and Linux / Steam Deck: finds WoW, uploads the newest RUIN_Muster.lua whenever the game saves.
- Cloudflare Worker + D1 backend with scribe tokens and admin routes; merges several scribes by Muster rules.
