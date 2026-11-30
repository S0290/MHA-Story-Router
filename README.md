# MHA Story Router

A SillyTavern extension for the "My Hero Academia RPG — The Living World" lorebooks.

Those lorebooks decide everything with very large regex keys, and in play that fails in three ways:

- **Story book:** the keys expect an exact canned sentence or an `MHA_SCENE:` marker the bot never writes, so only
  the era overview ever activates.
- **Characters book:** the keys find people, but also load people who are only mentioned, rarely load the
  progression state the bot has assigned, and several hundred entries cannot fire at all.
- **World book:** about half of the entries (the ones describing a particular moment) cannot fire at all, and the
  place the scene is in is often missed.

This extension takes over those three books. Before each World Info scan it reads the era, scene, location, cast
and state codes from the bot's HUD and routing comment
(`<!-- MHA_CURRENT MHA-18 | Hawks=HK06; Cast: Hawks, Twice -->`), then:

- **Story book:** switches on the scene entries that fit the moment, plus the era overview and the continuity entry.
- **Characters book:** gives each person in the scene the portrait for the current era and one progression state.
- **World book:** loads the place the HUD names, the Quirks of the people in the scene and whatever else is named,
  for the current era, plus a few situation entries that match the moment.

The rest of those books leaves the scan. Other lorebooks are not touched. The lorebook files are never modified;
the choice is made again on every scan.

## What you need

- SillyTavern 1.19.1 or a version close to it. The router relies on the `WORLDINFO_ENTRIES_LOADED` event; on a
  build without it the panel says so and nothing is routed.
- The Living World card, which writes the World State HUD and the `MHA_CURRENT` routing comment.
- The Living World **story**, **characters** and **world** lorebooks, active as usual (global, character or chat
  lore). The story book is recognised by the `mha_story` information on each entry, the other two by their entry
  titles. A book the router does not recognise is left alone.

## Install

**From a link (recommended).** In SillyTavern open Extensions → Install extension, paste this address and confirm,
then reload the page:

```
https://github.com/S0290/MHA-Story-Router
```

**From a zip.** Unzip so that `manifest.json` ends up at
`SillyTavern/data/default-user/extensions/MHA-Story-Router/manifest.json`, then reload the page.

The router is on as soon as it loads. Open Extensions → MHA Story Router to see what it is doing.

**Remove.** Extensions → Manage extensions → delete it, or delete the folder.

## How a scene is chosen

A scene is used when the people or places it is about are present in the conversation and enough of its
distinctive details match. Names count for much more than ordinary words. The single best candidate can also get
in when it contains most of the HUD's own one-line description of the moment. When nothing fits (an original scene
that canon has no entry for), only the overview and continuity entries stay on.

## How characters are chosen

`characters.facts.json` holds, for each character entry, the same rules its regex keys encode: which names it
answers to, which eras it is meant for, and which state code it belongs to. The table was produced by running each
entry's own keys against small synthetic scenes for every era, so it follows the book's design rather than a guess.

Someone counts as **in the scene** when they are in the bot's Cast line, are named in your newest message, or are
tracked with a state code and named in the bot's latest reply. They get:

- the portrait or portraits written for the current era. If the book has none for this era, the nearest period;
- one progression state: the code the bot assigned (`Izuku Midoriya=S06`), otherwise the book's default for the era.

Someone who is only talked about gets their short "character when mentioned" entry, if they have one. Everyone
else gets nothing. If a reply was cut short and has no routing comment, the cast carries over from the last reply
that had one.

Not routed, and left on their own keys: the on-request pages ("complete character dossier", "progression
reference") and a few entries the table has no rule for.

## How world entries are chosen

`world.facts.json` sorts the world book into two kinds of entry.

**Topic entries** (a place, Quirk, organisation, item or institution; 1,358 of them) have a term and an era
window. One is loaded when the era fits and its term turns up, strongest evidence first:

1. in the HUD's Location line. A place the scene is in always gets an entry, the nearest period if none fits;
2. in your newest message;
3. as the Quirk of someone in the scene, one per person, for the first four people;
4. in the bot's latest reply;
5. in the other recent messages.

**Situation entries** (what someone knows or how something works at one particular moment; 1,500 of them) have
keys that never fire in play. They are matched by wording, the same way story scenes are, held to the eras their
keys name, and have to match clearly. At most two are added per turn.

Until the bot has written an era, the characters and world books stay on their own keys so start pages behave as
before.

## Settings (Extensions → MHA Story Router)

| Setting | Meaning |
|---|---|
| Route the story lorebook | Off returns the story book to its own keys. |
| Matching | How clear a scene match has to be. See the table below. |
| Scenes per turn | Upper limit on scene entries (default 5). |
| Messages to read | How many recent messages are compared (default 4). |
| Next beats to add | Also adds the beats that follow the best match in its chapter (default 0). |
| Allow a scene from the era just before or after | Covers a HUD era label that lags or runs ahead by one. |
| Route the characters lorebook | Off returns the characters book to its own keys. |
| People per turn | Upper limit on people who get full entries (default 8). Cast order decides who comes first. |
| People you name in your message count as present | On (default): naming someone gives them full entries at once. Off: they get the short entry until the bot puts them in the Cast line. |
| Short entries for people only mentioned | Off loads nothing for people who are not in the scene. |
| Route the world lorebook | Off returns the world book to its own keys. |
| Topic entries per turn | Upper limit on places, Quirks, organisations and the like (default 10). |
| Situation entries per turn | Upper limit on situation entries (default 2). Zero switches them off. |
| Show what was picked on each reply | A small notice listing the chosen scenes and people. |

Matching levels, measured on the story book (4,521 entries) and 52 turns from real play:

| Level | Scene described in one line | Scene half narrated | Scenes on off-canon turns |
|---|---|---|---|
| Strict | 21% | 39% | none |
| Balanced | 41% | 74% | none |
| **High success (default)** | 59% | 80% | none |
| Loose | 67% | 87% | about 1.6 per turn |

The first two columns say how often the right entry was switched on when the chat contained only a one-sentence
description of the scene, or only the first half of it. The last column is how many scenes were injected on
turns where the player was doing something canon has no scene for. With the book's own keys the right entry
fired for 3% of scenes even when the whole scene was on the page.

Characters, measured on 13 real turns replayed with the book's own keys (34 canon characters in the Cast line):

| | Book's own keys | Router |
|---|---|---|
| Cast member got at least one entry | 32 of 34 | 34 of 34 |
| Cast member got the state the bot assigned | 1 of 8 | 8 of 8 |

Per chat: an era override, pinned scenes, and what-if branches (the "Alternate" entries, which the book expected
the bot to announce with an `MHA_BRANCHES` comment).

"Last scan" shows the era that was detected, each entry that is active and why, the closest scenes that were not
picked, and who was treated as present.

## Commands

- `/mha-story` — what is active right now
- `/mha-pin <part of a scene title>` — keep one scene active in this chat
- `/mha-unpin` — remove all pins
- `/mha-era <code>` or `/mha-era auto` — fix the era for this chat, or read it from the HUD again

## Limits

- Scene and situation matching is by wording, not meaning. It finds entries that share people, places and details
  with the chat; it cannot tell a retelling from the event itself, and an entry about something later in the same
  era can match.
- Character routing is only as good as the bot's Cast line and state codes. Someone in the room whom the bot
  neither lists nor names, and you do not name, gets nothing that turn.
- A topic entry is found by the terms in its rule table. The book's own keys sometimes accept other spellings
  that the table does not have.
- The rule tables match one version of the characters and world books by entry number and title. Entries that
  were renamed or added since are left on their own keys.
- If the routing step ever fails, it logs the error to the browser console and the books fall back to their own keys.

## Files

- `core.js` — reading the HUD, the story index and scene selection (no SillyTavern dependencies)
- `characters.js` — character selection from the rule table (no SillyTavern dependencies)
- `world.js` — world topic selection from the rule table (no SillyTavern dependencies)
- `characters.facts.json`, `world.facts.json` — the rule tables
- `index.js` — the SillyTavern hook, settings panel and commands
- `style.css`, `manifest.json`
- `tools/` — the scripts that produce the rule tables (not loaded by SillyTavern)

## Rebuilding the rule tables

If your characters or world lorebook has been edited or regenerated, rebuild its table from it. This needs
Node.js 18 or newer. The characters book takes about half a minute and the world book about five minutes:

```
node tools/probe-characters.mjs <characters lorebook.json> raw-characters.json
node tools/build-character-facts.mjs raw-characters.json characters.facts.json

node tools/probe-world.mjs <world lorebook.json> raw-world.json
node tools/build-world-facts.mjs raw-world.json <world lorebook.json> characters.facts.json world.facts.json
```

The probe scripts run every entry's own keys against synthetic scenes; the build scripts write the compact tables.

## License

MIT. See `LICENSE`.
