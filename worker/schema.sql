-- RUIN Platform: D1 schema
-- Scribes upload snapshots of RUIN_MusterDB; the Worker merges every
-- scribe's copy of an event into one record and mirrors it to Discord.

CREATE TABLE IF NOT EXISTS scribes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  token_hash  TEXT NOT NULL UNIQUE,      -- SHA-256 of the scribe's token, hex
  created     INTEGER NOT NULL,
  last_snap   INTEGER,                   -- game-file time of the newest upload
  last_seen   INTEGER,                   -- server time of the newest upload
  revoked     INTEGER NOT NULL DEFAULT 0
);

-- Each scribe's latest copy of each event it holds.
CREATE TABLE IF NOT EXISTS copies (
  scribe_id   INTEGER NOT NULL,
  event_id    TEXT NOT NULL,
  snap        INTEGER NOT NULL,          -- when the scribe's file was written
  data        TEXT NOT NULL,             -- the event as JSON
  PRIMARY KEY (scribe_id, event_id)
);

-- A scribe that held an event and then stopped holding it: the event was
-- deleted in game (or pruned). The newest word among scribes wins.
CREATE TABLE IF NOT EXISTS removals (
  scribe_id   INTEGER NOT NULL,
  event_id    TEXT NOT NULL,
  snap        INTEGER NOT NULL,
  PRIMARY KEY (scribe_id, event_id)
);

-- The merged event, and its Discord message.
CREATE TABLE IF NOT EXISTS events (
  id          TEXT PRIMARY KEY,
  data        TEXT NOT NULL,             -- merged event as JSON
  at          INTEGER NOT NULL,          -- start, epoch seconds
  alive       INTEGER NOT NULL DEFAULT 1,
  message_id  TEXT,                      -- Discord message in the events channel
  posted_hash TEXT,                      -- hash of what the message shows now
  reminded    INTEGER NOT NULL DEFAULT 0,
  updated     INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS events_at ON events (at);
CREATE INDEX IF NOT EXISTS copies_event ON copies (event_id);

-- Small settings the Worker keeps for itself (e.g. which slash commands are registered).
CREATE TABLE IF NOT EXISTS settings (
  k           TEXT PRIMARY KEY,
  v           TEXT
);

-- Reminder messages, so they're deleted along with a deleted event.
CREATE TABLE IF NOT EXISTS reminders (
  event_id    TEXT PRIMARY KEY,
  message_id  TEXT
);

-- The newest roster of each guild in the org (from Scribe uploads).
CREATE TABLE IF NOT EXISTS rosters (
  guild       TEXT PRIMARY KEY,
  t           INTEGER NOT NULL,          -- when the roster was taken, epoch seconds
  data        TEXT NOT NULL,             -- the roster as JSON
  updated     INTEGER NOT NULL
);

-- Signing up from Discord: who's linked to which character, open link codes,
-- and the sign-ups made with RUIN Herald's buttons.
CREATE TABLE IF NOT EXISTS links (
  discord_id  TEXT PRIMARY KEY,
  name        TEXT NOT NULL,             -- the character, as the game names it
  guid        TEXT NOT NULL,
  class       TEXT,
  guild       TEXT,
  t           INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS link_codes (
  code        TEXT PRIMARY KEY,
  discord_id  TEXT NOT NULL,
  created     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS dsignups (
  event_id    TEXT NOT NULL,
  discord_id  TEXT NOT NULL,
  guid        TEXT NOT NULL,
  name        TEXT NOT NULL,
  class       TEXT,
  guild       TEXT,
  role        TEXT NOT NULL,             -- T, H, D, or X for withdrawn
  t           INTEGER NOT NULL,
  PRIMARY KEY (event_id, discord_id)
);

-- Private replies RUIN Herald gave to button presses and commands. Discord
-- lets a bot remove one only during the 15 minutes its token is valid, so
-- they are removed when a newer reply replaces them, or after REPLY_LIFE.
CREATE TABLE IF NOT EXISTS replies (
  token       TEXT PRIMARY KEY,          -- the interaction token
  discord_id  TEXT NOT NULL,
  topic       TEXT NOT NULL,             -- what it was about: an event id, "link", "sync"
  t           INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS replies_by_topic ON replies (discord_id, topic);

-- Events made in Discord with /event create: who made them, and whether the
-- game has them yet (until it does, a Scribe's list without one isn't a deletion).
CREATE TABLE IF NOT EXISTS devents (
  event_id     TEXT PRIMARY KEY,
  creator_id   TEXT NOT NULL,            -- Discord user id
  creator_name TEXT,
  created      INTEGER NOT NULL,
  seen_in_game INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS devents_creator ON devents (creator_id);

-- The Discord event (the server's Events list) that matches each event.
CREATE TABLE IF NOT EXISTS sched (
  event_id    TEXT PRIMARY KEY,
  guild       TEXT NOT NULL,
  sched_id    TEXT NOT NULL,
  hash        TEXT
);

-- Event pictures: the Discord event's cover, and who added it.
CREATE TABLE IF NOT EXISTS images (
  event_id    TEXT PRIMARY KEY,
  sched_id    TEXT NOT NULL,             -- the Discord event it's the cover of
  hash        TEXT NOT NULL,             -- Discord's image hash
  by_id       TEXT NOT NULL,
  by_name     TEXT,
  t           INTEGER NOT NULL
);

-- Next weeks of weekly events that the bot made because the game hadn't yet
-- (weekly.js). Until a list from the game holds one, a list without it isn't
-- a deletion.
CREATE TABLE IF NOT EXISTS rolled (
  event_id     TEXT PRIMARY KEY,
  created      INTEGER NOT NULL,
  seen_in_game INTEGER NOT NULL DEFAULT 0
);

-- Events their creators deleted with /event delete: the game deletes them
-- through a Scribe (DiscordInbox.lua); until it has, uploads that still hold
-- one don't bring it back. Kept until a day after the event would have ended.
CREATE TABLE IF NOT EXISTS ddeletes (
  event_id    TEXT PRIMARY KEY,
  guid        TEXT NOT NULL,             -- the creator's character (as linked)
  name        TEXT NOT NULL,
  by_id       TEXT NOT NULL,             -- the Discord user who deleted it
  at          INTEGER NOT NULL,          -- the event's start
  t           INTEGER NOT NULL
);

-- Channels that get copies of the event posts (mirrors.js): which guild's
-- events ('' = all) and an extra role that may sign up there
CREATE TABLE IF NOT EXISTS mirrors ( channel_id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, only_guild TEXT NOT NULL DEFAULT '', role_id TEXT NOT NULL DEFAULT '', by_id TEXT, t INTEGER NOT NULL, error TEXT, error_t INTEGER NOT NULL DEFAULT 0 );

-- Each copy: no message_id while a run is posting it
CREATE TABLE IF NOT EXISTS mposts ( channel_id TEXT NOT NULL, event_id TEXT NOT NULL, message_id TEXT, hash TEXT, t INTEGER NOT NULL, PRIMARY KEY (channel_id, event_id) );

-- Channels that get only the upcoming events message, every few hours (feeds.js)
CREATE TABLE IF NOT EXISTS feeds ( channel_id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, only_guild TEXT NOT NULL DEFAULT '', hours INTEGER NOT NULL, next_t INTEGER NOT NULL, by_id TEXT, t INTEGER NOT NULL, error TEXT, error_t INTEGER NOT NULL DEFAULT 0 );

-- Who's Interested in the Discord events, and when that signed them up (interest.js)
CREATE TABLE IF NOT EXISTS interest ( event_id TEXT NOT NULL, discord_id TEXT NOT NULL, t INTEGER NOT NULL, PRIMARY KEY (event_id, discord_id) );
CREATE TABLE IF NOT EXISTS interest_checks ( event_id TEXT PRIMARY KEY, sched_id TEXT NOT NULL, n INTEGER NOT NULL, t INTEGER NOT NULL );

-- Codes too long for a Discord message, each on a page for 15 minutes (appdata.js)
CREATE TABLE IF NOT EXISTS app_pages ( token TEXT PRIMARY KEY, code TEXT NOT NULL, t INTEGER NOT NULL );

-- Channels linked to a guild's in-game chat, read for RUIN Muster's updates (guildchat.js):
-- last_id = read up to this message; heard/refused = [who, when] of the last update taken / ignored
CREATE TABLE IF NOT EXISTS gchats ( channel_id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, last_id TEXT NOT NULL, by_id TEXT, t INTEGER NOT NULL, heard TEXT, refused TEXT, error TEXT, busy INTEGER NOT NULL DEFAULT 0 );

-- Linked channels whose update lines are deleted once read, and those still to delete (/event auto hide)
CREATE TABLE IF NOT EXISTS gchat_hide ( channel_id TEXT PRIMARY KEY, trash TEXT NOT NULL DEFAULT '[]' );
