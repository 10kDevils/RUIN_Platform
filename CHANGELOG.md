# Changelog

## 0.1.2
- Scribe 0.1.1 finds RUIN Muster's saved data: WoW names the file RUIN_Muster.lua (after the addon), not RUIN_MusterDB.lua.

## 0.1.1
- The Worker creates its database tables on first run: no schema step when setting up or handing over.
- Connected to RUIN's Cloudflare database; the Discord channel ID moves to the dashboard and survives deploys.

## 0.1.0
- First version: RUIN Muster events mirrored to Discord (one post per event, updated as people sign up, 15-minute reminders, "Ended" after the event, deleted with the event).
- RUIN Scribe for Windows and Linux / Steam Deck: finds WoW, uploads the newest RUIN_Muster.lua whenever the game saves.
- Cloudflare Worker + D1 backend with scribe tokens and admin routes; merges several scribes by Muster rules.
