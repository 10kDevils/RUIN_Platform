# Changelog

## 0.1.0
- First version: RUIN Muster events mirrored to Discord (one post per event, updated as people sign up, 15-minute reminders, "Ended" after the event, deleted with the event).
- RUIN Scribe for Windows and Linux / Steam Deck: finds WoW, uploads the newest RUIN_MusterDB.lua whenever the game saves.
- Cloudflare Worker + D1 backend with scribe tokens and admin routes; merges several scribes by Muster rules.
