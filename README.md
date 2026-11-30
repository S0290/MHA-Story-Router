# MHA Story Router

A SillyTavern extension for the "My Hero Academia RPG — The Living World" story lorebook.

The story book gates every scene entry behind very large regex keys that expect an exact canned sentence or an
`MHA_SCENE:` marker the bot never writes, so in normal play only the era overview ever activates. This extension
takes over that one book. Before each World Info scan it:

1. reads the era from the bot's routing comment (`<!-- MHA_CURRENT MHA-18 | … -->`) or the HUD's Scene line;
2. compares that era's scene entries with the HUD's scene, location and cast and the last few messages;
3. switches on the scenes that fit, plus the era overview and the continuity entry, and leaves the rest of the
   story book out of the scan.

Your other lorebooks are not touched. The lorebook file itself is never modified; the choice is made again on
every scan.

## What you need

- SillyTavern 1.19.1 or a version close to it. The router relies on the `WORLDINFO_ENTRIES_LOADED` event; on a
  build without it the panel says so and nothing is routed.
- The Living World card, which writes the World State HUD and the `MHA_CURRENT` routing comment.
- The Living World **story** lorebook, active as usual (global, character or chat lore). The router recognises it
  by the `mha_story` information stored on each entry. If the panel says "No story lorebook is active here", the
  copy you have does not carry that information.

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

## Settings (Extensions → MHA Story Router)

| Setting | Meaning |
|---|---|
| Route the story lorebook | Off returns the book to its own keys. |
| Matching | How clear a match has to be. See the table below. |
| Scenes per turn | Upper limit on scene entries (default 5). |
| Messages to read | How many recent messages are compared (default 4). |
| Next beats to add | Also adds the beats that follow the best match in its chapter (default 0). |
| Allow a scene from the era just before or after | Covers a HUD era label that lags or runs ahead by one. |
| Show what was picked on each reply | A small notice listing the chosen scenes. |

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

Per chat: an era override, pinned scenes, and what-if branches (the "Alternate" entries, which the book expected
the bot to announce with an `MHA_BRANCHES` comment).

"Last scan" shows the era that was detected, each entry that is active and why, and the closest scenes that were
not picked.

## Commands

- `/mha-story` — what is active right now
- `/mha-pin <part of a scene title>` — keep one scene active in this chat
- `/mha-unpin` — remove all pins
- `/mha-era <code>` or `/mha-era auto` — fix the era for this chat, or read it from the HUD again

## Limits

- Matching is by wording, not meaning. It finds scenes that share people, places and details with the chat; it
  cannot tell a retelling from the event itself.
- It only routes the story book. The characters and world books still run their own keys, and those still take
  most of the scan time.
- If the routing step ever fails, it logs the error to the browser console and the book falls back to its own keys.

## Files

- `core.js` — reading the HUD, the index and the selection logic (no SillyTavern dependencies)
- `index.js` — the SillyTavern hook, settings panel and commands
- `style.css`, `manifest.json`

## License

MIT. See `LICENSE`.
