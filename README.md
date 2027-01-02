# MHA - Helper Bot Extension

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
  It also shows the bot a short menu of scenes, so the bot can name the one in play.
- **Characters book:** gives each person in the scene the portrait for the current era and one progression state.
- **World book:** loads the place the HUD names, the Quirks of the people in the scene and whatever else is named,
  for the current era, plus a few situation entries that match the moment.

The rest of those books leaves the scan. Other lorebooks are not touched. The lorebook files are never modified;
the choice is made again on every scan.

**Chats that have nothing to do with MHA** (since 1.31.1). Lorebooks switched on globally are switched on in every
chat, and until 1.31.0 a chat with any other bot got the three always-on pages of these books and the note that asks
whom the player plays, about 1,500 tokens with every reply. Now all of it stays out of a chat that shows no sign of My
Hero Academia.

- **Where it looks:** the character's card with its scenario, example messages, creator's notes, own author's note and
  lorebook (in a group, anyone's), your persona, the author's note, a scenario or system prompt set for this chat, the main
  prompt, a lorebook of yours that is linked to the character, the chat or the persona, the first six and the last twelve
  messages, and the messages between, where one clear sign or three messages with any sign are needed.
- **What counts:** the title, also as a tag or misspelt; U.A., Shiketsu and Ketsubutsu; Class 1-A or 1-B; "quirk" as a word
  for a power; names of people here, most of them in small letters too, and the full name of nearly anyone in the characters
  book. The few that occur in many other stories (Mina, Jin, Rei) do not count alone, unless the card itself is Toga, Twice,
  Stain, Overhaul or Eri, or bears another such name and speaks of heroes or villains. A heading like "Personality Quirks"
  on a card does not count.
- **What also counts:** a period, a pin, a fact or a what-if branch kept with the chat, and one of the three books being
  linked to the character, the chat or the persona, also when it is switched on for every chat as well.
- **When in doubt it is MHA.** That goes for whatever cannot be read; for a card, a persona or a player that is not in English,
  where the names are written in too many ways to say that none is there; and for a chat of which there is too little yet:
  card and all messages together under 4,000 characters. The panel says so then, the note tells the bot to leave these pages
  aside if the story is set elsewhere, and the router looks again with every reply. An MHA story without its books would be
  far worse than two pages too many in another chat.

Tried on 163 chats with other bots, it let five in, three of them because their card does point to MHA. None of them was
short enough for the last rule.
Entries of your own stay, even when the MHA entries were merged into the same lorebook. A book whose routing is switched
off is left to its own keys. The panel says when a chat was taken for another world; entering its era there, or with
`/mha-era`, brings the books back.

## The Hero notebook

The book button beside the message box opens the extension's own window, drawn like a hero comic. The same window opens from
the wand menu ("MHA Hero notebook"), from the button at the top of the settings panel and with `/mha-notebook`.

- **Now:** the period and the scene, who is in it with the state they are in, how a battle stands elsewhere, and everything
  that was loaded for the last reply and why.
- **Story:** a map of every period with its scenes. Pin a scene, fix the chat to a period, search all scenes, and write down
  what is different in your story.
- **Map:** Japan as it is in the period your story is in, with what is going on at each place (since 1.45.0).
- **Characters:** your hero license, the gender swap as a form with a field for the description, a dossier to send, and the what-ifs as switches.
- **Diary:** what has happened in this chat so far, by period and place, with a search, stars, the history of everybody you have met, the numbers, and the way into a new chat when this one has become too long.
- **News:** the newspaper of the period the story is in (since 1.42.0).
- **Settings:** every setting of the panel, with what it does, and the look.

**The quick start.** In a new chat, before your first message, the notebook's first page asks three things: when the story begins (a period and,
if you like, one of its episodes), who you are (a character of your own with a role that fits the period, or somebody from canon) and how it goes on
(canon around you, close to canon, or free play). Every question has an answer already, and "Surprise me" picks all of them. From this it writes your first message, which you
can still change: "Start the story" sends it, "Only put it into the message box" leaves the sending to you. Anything of yours that is in the message box already stays there, and nothing is sent until you have looked it over. A line above the message box leads there; the ✕ beside it puts the line away for good.

**The map** (since 1.45.0). Two maps, all of Japan and a close-up of the middle with Tokyo, open at the period your story is in, with a ring around the
place you are at. The country itself changes: calm at first, red and lawless after the breakout from the prisons, rebuilding after the war. Each place has a color for
its state (quiet, uneasy, fighting, damaged, stronghold, rebuilding); press it for a picture, what is going on there and what happened there before. While a battle is
fought on several fronts, the places light up and show what each front is doing right now. With the slider you look back at earlier periods. Later ones stay
closed until you press "Show later periods too", and a place that has not mattered yet has no pin.

The what-ifs that are on are taken into account. For everything else that went another way, choose the state of a place, or of the whole country, yourself: it counts for
this chat only. Canon does not say where many of its places are; for those the map says "about here". Nothing of the map is sent to the bot, so it costs no tokens.

**The newspaper.** 150 finished articles for MHA-01 to MHA-24: news the public can know, sports, weather, letters, adverts.
Nothing is written by the AI, so it costs no tokens and no waiting, and the bot does not see it. An article appears once the
story has passed the chapter it reports on. When a what-if rules out what it tells, it is reworded or left out, and "Not in my story" takes
away any other one. With the arrows you leaf through the earlier editions. The paper can also write about your character:
a student of the hero course turns up in it at the festival, on the internship or after the license exam, and for
everything else you choose what it knows ("License revoked", "Wanted", "Only a rumor so far" and so on) from a list. "Put it in my message" adds an
article to the message box, which is how the bot and the people in the scene hear of it. The films, the Vigilantes years and
the time before the story have no paper.

**More in the diary** (since 1.43.0). A period opens with what it came to in short: its places, its people, what changed. "People" shows everybody who was in a
scene; press a face for their history in your story: a picture for each period, the first and the last time, what has changed for them, and every moment.
The star beside a moment keeps it on "Starred", and a recap for the bot takes starred moments first. "Numbers" counts what the HUD says for certain. "Save as a file"
makes one HTML file of the whole story, with its pictures, that opens in any browser and can be printed. All of it is read from the chat; nothing is sent anywhere.

**The hero license** (since 1.43.0), on the page Characters. A card for your own character: Quirk registration, student ID, provisional license, hero license, or a wanted poster. The
extension guesses which from the period, the HUD's Affiliation and Quirk lines, your persona and your facts (a student of the hero course has the provisional license from MHA-11 on), and
leaves out what the HUD calls secret. You can choose another state ("License revoked"), change every line, use a photo of your own instead of your persona's, save the card as a picture,
or put it into your message. The newspaper goes by it when you choose suspended, revoked or wanted. The bot does not see the card.

**The bar above the chat** (since 1.43.0) shows the place, the time and the faces of those who are there, from the bot's last reply. Pressing it opens the notebook. The ✕ hides it, and
the notebook's Settings page brings it back.

- The episode you choose is loaded for the first reply already. This also works without the form: name the episode in quotation marks in your first message.
- What you write under "What went another way than in canon" goes into the message, and once that is sent it is kept under "What is different in your story".
  Only what stands there as a sentence of its own counts: "Rumor: …" and "I heard that …" are talk. Reword that message, and the list follows; a fact you have written into the list yourself stays.
- What you type or paste into the message box is yours. The form only ever replaces its own text, and only until you send it or change it.
- You need not wait after opening a chat: a message sent before the lorebooks have been read waits for them, and the page goes on working meanwhile.
- If your bot's greetings are the pages of a manual, as in My Hero Academia RPG - The Living World, the quick start begins with the empty page, so that the manual is not sent along with every reply.

**The diary.** It writes itself while you play, from the HUD above each reply: the periods of your story, the places in them with the time and the
people who were there, what the bot noted as changed, and every single moment. Press a moment to go to its message in the chat. It works for chats you
began long ago, reads messages that another extension has hidden, and costs no tokens.

**The story so far.** If your bot has lost sight of how the story began, let the diary remind it: under "The story so far" choose how long the recap may be
(short, normal or long; the page says how many tokens that is with every reply). It leaves out the latest replies, which the bot has in front of it anyway, and you can
rewrite it in your own words: they stay, and only what happens later is added. It is off until you switch it on. If another extension already sums up your chat, you do not need it.

**Continue in a new chat.** For a chat that has become long and slow. The button at the end of the page saves a new chat that goes on where this one
stands and opens it. The last messages come along word for word (you choose how many); of everything before them only the HUD and the bot's own notes stay, hidden from the bot.
So the diary, the scenes already played, what your story has changed, your facts, pins, what-ifs and swaps go on as they were, and so does what other extensions keep with the chat.
The old chat is not touched; you find it under "Manage chat files". Group chats cannot be continued this way.

**Picture pack.** Every card has room for a picture; until there is one it shows an outline. The extension itself brings no pictures. They
come as a ZIP of their own, shared beside it: about 1,320 of people, 310 of places and 275 of episodes. Download it, open Settings → Picture pack
in the notebook, press "Add picture pack" and choose the ZIP as it is. Pictures you already have stay. If it breaks off, choose the
ZIP again and it goes on where it stopped. You can also unpack it by hand into SillyTavern's folder `data/default-user/user/images`.

**Your own pictures.** Press the outline on a card, or use Settings → Pictures of people → "Add pictures" for many at once. The file name says whom a
picture shows and when:

| File name | When it is shown |
| --- | --- |
| `Himiko Toga.png` | whenever nothing better fits |
| `Himiko Toga [MHA-16].png` | from that period on, until the next dated picture; never earlier |
| `Himiko Toga [MHA-16 to MHA-18].png` | in these periods only |
| `Himiko Toga [TG05].png` | in that one state |
| `Himiko Toga [MHA-18.04.30].png` | while the bot plays that scene of the story (`[MHA-18.04.30 to 04.34]`: these scenes, `[MHA-18.04]`: the whole episode); for the face of a great moment |

**Clothes.** A picture can also say what somebody wears in it: `Himiko Toga - Costume.png`. The words are `Costume`, `Uniform`,
`Gym clothes`, `Everyday clothes`, `Hospital`, `Armor`, `Thin` and `No mask`; a period can follow (`Izuku Midoriya - Costume [MHA-21].png`).
The card then shows what fits the moment: what the last reply says about that person, then the place, then what their state says
(a classroom, a patrol, the dorms are places that speak for themselves). Without a picture for it you see the closest one there is. A picture of a later period without such
a word stays in front of older clothes, because it shows a change of the person.

Any name the books know works, hero names too, and `_` counts as a space. The pictures lie in SillyTavern's folder
`data/default-user/user/images/MHA-Portraits`, so you can also copy files straight into it. "Add pictures" makes large ones
smaller, copying does not. Somebody you have swapped to the other sex takes the picture of their new name, or
`Shoto Todoroki (swapped).png` without one.

**Pictures of places.** The first page can also show where the scene is: a strip across the top, and pressing it shows the whole
picture. It follows the Location line of the HUD. These pictures have a folder of their own, `user/images/MHA-Places`, and are
added under Settings → Pictures of places, where you can also switch the strip off. Wide ones (16:9) fit best.

| File name | When it is shown |
| --- | --- |
| `Heights Alliance.png` | whenever nothing better fits |
| `U.A. High School [MHA-19 to MHA-22].png` | in these periods only; with `[MHA-19]` from that period on |
| `Heights Alliance - Common room.png` | at that spot inside the place |
| `Any - Rooftop.png` | on a rooftop that has no picture of its own |
| `My own agency.png` | when the Location line names it: a place of your own story |

The most exact picture wins. Without one for the spot you see the place around it, under its own name, never another place.
Once canon has destroyed a place (Tartarus, Jaku, the villa at Gunga), its picture without a period is no longer shown there, only
one with a period such as `Tartarus [MHA-19].png`. If the building still stands in your story, naming the room is enough:
"Gunga Mountain Villa → Great hall" shows it as it was.

**Pictures of episodes.** While the story follows canon, the bot names the scene it plays (see "The scene menu"), and the strip can
show the episode that scene belongs to instead of the place. In a scene of your own the place comes back by itself. These pictures
lie in `user/images/MHA-Episodes` and are added under Settings → Pictures of episodes, where you can also switch them off.

| File name | When it is shown |
| --- | --- |
| `MHA-05.03 - The obstacle course.jpg` | during episode 3 of MHA-05; the words after the code are up to you |
| `MHA-05.03.09 - Mine field.jpg` | from the ninth scene of that episode on |
| `MHA-18.04.01-06, 08-10 - Hawks and Jin.jpg` | in these scenes only; in the others you see the place |

With a gender swap, episodes about that person show the place instead: the picture would have them as canon does.

**Looks.** Hero day and Night patrol follow the clock of your story while you are on the heroes' side. Play a villain and it turns
into the Villain hideout, play a vigilante and it is the Vigilante rooftop. It goes by the Affiliation line of the HUD, then by
whom you play, then by your persona. You can also choose one look for good.

The window sends nothing to the bot and costs no tokens, pictures included. The plain settings panel is still there under Extensions, folded away
below the button; both show the same settings. Where this README says "panel", the notebook has it too.

The headings are set in Bangers by the Bangers Project Authors (SIL Open Font License, see `Bangers-OFL.txt`). It comes with the
extension; nothing is loaded from elsewhere.

## What you need

- SillyTavern 1.19.1 or a version close to it (tested up to 1.20.2). The router relies on the `WORLDINFO_ENTRIES_LOADED` event; on a
  build without it the panel says so and nothing is routed.
- The Living World card, which writes the World State HUD and the `MHA_CURRENT` routing comment.
- The Living World **story**, **characters** and **world** lorebooks, active as usual (global, character or chat
  lore). The story book is recognised by the `mha_story` information on each entry, the other two by their entry
  titles or by the rules stored on their entries (see [Slim lorebooks](#slim-lorebooks-optional)). A book the
  router does not recognise is left alone.
- SillyTavern's option **"Trim Incomplete Sentences" switched off** (AI Response Formatting, the A at the top). It cuts the hidden
  comment off the end of every reply, and without it the extension does not learn who is there, which scene is played and what has
  changed. While it is on, the notebook says so.

The card, the three lorebooks and the picture pack are not in this repository. They are posted together with the bot, where you got
this link.

## What is new in 1.50.0

- **Stories for the group you belong to.** A student of Class 1-B who was alone in the dormitory was offered nothing but Class 1-A's
  scenes, because the menu only looked at who was there. It now reads the affiliation in the status panel, and the side stories of that
  group stand first: Class 1-B, the Support Course, General Studies, Shiketsu and the teachers have some. Everybody else is offered what
  they were offered before.
- **The licence exam of Class 1-B**, a new side story in nine scenes (190). Canon only says that they take it somewhere else and that all
  of them pass; what happens in between is made up to fit. It comes with the new story book.
- **Side stories for a what-if:** one can now wait until its what-if is on. There are none yet.

## What is new in 1.49.3

- **No cuffs that switch a Quirk off.** My Hero Academia has no "Quirk-suppressing" cuffs, mittens, collars or cells. Models know them
  from fan fiction, put them on people and then copy them from reply to reply, mostly in the status panel's Condition line. While
  somebody is being arrested, held or captured, the note beside the scene menu now says what there is: handcuffs, iron blocks that
  enclose both hands, a muzzle, a metal vest, and for the most dangerous the iron maiden, a closed chamber. They hold the body. A Quirk
  that does not need what is blocked still works.
- **Taken back in running chats.** When one of the last three replies has such gear, the note asks the bot to write from now on what the
  thing really is. Whoever wears it has their Quirk again.
- **Your own inventions stay yours.** If your persona, the card, one of your facts, the opening or a message of yours brought such gear
  into the story, the extension leaves it alone. To have it in a story of yours, one line under **Facts** is enough: "The police have
  Quirk-suppressing cuffs." A line that forbids them, or a question about them, does not count as having them.
- **Ordinary questions find their page.** "What do I have to do to get into that school?", "Who pays for the broken windows?", "What
  happens to him now that you caught him?": nobody names the page, so it stayed away, and the bot answered out of its own head (a top
  five of heroes it had made up, for one). The words of your message are now weighed for 43 such subjects, as they already were for
  everyday life: U.A. and its courses, the festivals, internships, licences, hero names and costumes, the ranking, arrest and prison,
  healing, where Quirks come from, other schools, other countries and more. One such page per turn at most, and it takes one of the
  places of the everyday pages, so the prompt does not grow. What you only tell has to be clearer than what you ask.
- **The three lorebooks** of 2027-01-01. The world book names the real gear on its pages, and "restraints", "shackles", "cuffed" or
  "iron maiden" now bring the page; "top heroes" or "top five" bring the ranking. More than two hundred lines in the three books are
  new or corrected, most of them where models like to go wrong: a Nomu is a dead body and nobody can heal it, Twice never learns what
  a destroyed copy saw, Shoto has one Quirk with two halves, Eri cannot give back a Quirk that was stolen, Erasure needs the person in
  front of him and no camera picture, an ordinary hospital has nobody who heals with a Quirk, Koda signs and hardly ever speaks.
  Some were faults of ours: Decay does not stop when Shigaraki lets go, Rewind also reaches whoever stands next to Eri, and Fat Gum
  needs three days to get his bulk back, not hours. The first page of every arc now names the time of year, so that the training camp
  does not slip into June; a story that has come to dates of its own keeps them. Everything else works with the older books.

## What is new in 1.49.2

No new pages and no new settings: a second, closer look at how the extension reads a story, along thousands of recorded replies. They
are small things, but each of them could lead a chat the wrong way.

- **The warning about your context size** comes only when the bot's card and the newest part of your chat really no longer fit beside
  the pages, and it says what it goes by: your context size less the space kept free for the reply.
- **Time skips.** What a character tells or plans ("a year later my mother got sick", "On Monday we have a test"), an answer that is a
  date, and the hero Midnight are no longer taken for one. "1.5 months later" is a month and a half, "skip to lunch" is a few hours, and
  a player who wants no skip is not passed on as asking for one. When the bot's date goes from "Late April" to "Early May", that is one
  night, unless your message lets time pass ("Later" on a line of its own, "the next few days bring rain").
- **Battles.** Going to another front or back to the start no longer upsets what comes next. Nobody who is dead in your story goes on
  acting on the other fronts, and a later note such as "funeral held on Sunday" leaves them dead.
- **The scene menu.** A quiet stretch is no longer led into the middle of a battle that has not begun, and after "a week later" the
  scene of that day comes next. Remarks the bot adds to its comment are understood: "none (after 02.05)", "[same as before]".
- **People.** Your own Mina, Kai or Toya stays yours, also as "Injured Kai". "Aizawa saved my life" or a small note such as "engaged to
  Ren" does not bring back the Aizawa from before the war. Whoever left the heroes for the League counts as a villain.
- **Gender swap.** More plain ways of saying it are heard ("mina is a boy", "Gender: Male -> Female"), and a girlfriend, a friend or a
  stranger in the first scene turns nobody else round.
- **Small letters.** If you type without capitals, "i call hawks", "i ask mina about it" and "genderbent bakugo" are understood like
  "I call Hawks", and "on monday we have a test, so i ask him for his notes" is no jump to Monday. Twice, Midnight, Stain, Star and a few
  more still need their capital, because they are words.
- **Speed.** The extension needs about a quarter less time for each message of a long chat.

## What is new in 1.49.1

- **Nobody becomes a girl by mistake.** 1.49.0 took the F in "A.F.O.", "O.F.A." or "P.L.F.", in the notes the bot keeps on people,
  for "female", and told the bot that this person is a woman. Abbreviations, heights ("1.56 m") and relatives ("his sister") no longer
  count, a note of the bot's counts only where it says so outright, and what your persona says of you stands. If a reply in your chat
  has it wrong, update, reload the page and have that reply written again: the bot goes on with what the chat already says.

## What is new in 1.49.0

No new pages: one long look through everything the extension does, in SillyTavern and with thousands of recorded replies, and a
repair of what did not hold.

- **Time skips.** "The first day of school.", "April." and plain requests such as "Skip to late November" or "skip the training and go
  straight to the exam" are noticed as well, and the bot is told the arc your words, the season or the length of the skip lead to.
  See [A time skip](#the-scene-menu).
- **Battles.** What comes next follows the front you are on, and no longer offers what lies behind the battle, what canon has you do
  elsewhere, or scenes that rest on a Quirk that is stolen or on somebody who is dead in your story. A battle you go back to with
  "Set stage" starts over.
- **People.** After an arc's big event nobody is sent in the state from before it. Places, creatures and people are found under more
  of the ways a bot writes them, also at the end of very long replies and when a reply is continued.
- **Gender swap.** Far fewer wrong "he" and "she", also for hero names, families and the scene menu. Taking a swap back in one chat
  leaves it in the others. A persona that merely mentions a girl turns nobody into one.
- **Your own lorebooks** keep SillyTavern's whole lorebook budget. Before, the MHA pages could use it up, and yours stayed out.
- **The notebook says what is wrong:** a lorebook that is missing, old or switched on twice, "Trim Incomplete Sentences", a context that
  is too small. "Find a scene" finds scenes again, and every setting is explained.
- **Speed.** With the picture pack the Diary opened slowly. It no longer does.

## Install

**From a link (recommended).** In SillyTavern open Extensions → Install extension, paste this address and confirm,
then reload the page:

```
https://github.com/S0290/MHA-Story-Router
```

**From a zip.** Unzip so that `manifest.json` ends up at
`SillyTavern/data/default-user/extensions/MHA-Story-Router/manifest.json`, then reload the page.

The router is on as soon as it loads. Open Extensions → MHA - Helper Bot Extension to see what it is doing.

**Updating.** Extensions → Manage extensions → update, then reload the page. **The lorebooks do not come with it:** when new ones are
posted, import them in place of the old ones and switch the old ones off. The newest are from 31 December 2026. Without them the
right Nomu (1.46.0), who can come to a battle (1.48.0) and the blink that ends Erasure are missing. A browser tab keeps running the
code it loaded, so a tab that is not reloaded goes on with the old version for as long as it stays open; a second
window left open for a day is still a day behind. The version a tab is running stands beside the extension's
name in the panel and at the foot of the status. From 1.22.0 the extension also looks, at each reply and at most
once a minute, at the version of its files on your SillyTavern, and says so once when that is not the version
the tab runs:

```
This tab runs version 1.22.0 of the extension, but version 1.23.0 is installed. Refresh the page to use it.
```

The same line heads the status panel and `/mha-story` until the page is refreshed. The request goes to your own
SillyTavern and nowhere else. A tab still running a version older than 1.22.0 cannot say this, so reload every
open SillyTavern window once after updating to it.

SillyTavern itself saves all of its settings from whichever window saves last. A window opened earlier holds an
older copy of them, and when it saves, that copy replaces the newer one: a setting changed in another window, an
edited persona, the options this extension has added since. The extension cannot prevent that. Keeping one
window open, or reloading the others, does.

**Remove.** Extensions → Manage extensions → delete it, or delete the folder.

## Commands

Type them into the message box like a message and press Enter. The answer appears on the screen, not in the chat. (Since
1.31.2. In an older version put ` | /echo` behind the command to see it, for example `/mha-story | /echo`.)

| Command | What it does |
|---|---|
| `/mha-notebook` | Opens the Hero notebook, the window with everything below as buttons. |
| `/mha-story` | Tells what is active right now: the period, the scenes, the people with their states, the places and Quirks. |
| `/mha-fact Twice is alive.` | Adds a fact of your story that differs from canon. The bot gets your facts with every reply. |
| `/mha-fact` | Lists your facts. `/mha-fact remove 2` takes the second one out, `/mha-fact clear` all of them. |
| `/mha-changed` | Lists whom you play and what your story has changed about people, as the bot has noted it. `/mha-changed remove 2` strikes the second one out, `/mha-changed restore` brings back all that were struck out. |
| `/mha-changed remove me` | Has the bot say again whom you play. |
| `/mha-swap Shoto Todoroki = Shoko` | Makes somebody from canon a girl or a boy in this chat, with another name if you like. `/mha-swap off Shoto` takes it back, `/mha-swap` alone lists who is swapped. See [Gender swap](#gender-swap). |
| `/mha-whatif Magne lives` | Tells the books where your story has left canon for good. `/mha-whatif off Magne` goes back to canon, `/mha-whatif` alone lists what holds and what there is. See [What-ifs](#what-ifs). |
| `/mha-dossier Mirko` | Sends a person's whole history with your next message, later events included. `/mha-dossier clear` takes it back. |
| `/mha-pin Hawks offers Jin a way out` | Keeps one scene loaded in this chat. Part of its title is enough. `/mha-unpin` lets go of all pinned scenes. |
| `/mha-era MHA-09` | Fixes the period for this chat; `/mha-era 9` does as well. `/mha-era auto` goes back to reading it from the HUD. |

Facts, changes, what-ifs, swaps, pins and the period belong to the chat and can be set in the panel too (Extensions → MHA - Helper Bot
Extension). A side story needs no command: ask for it in your message (see [Side stories](#side-stories)).

## How a scene is chosen

A scene is used when the people or places it is about are present in the conversation and enough of its
distinctive details match. Names count for much more than ordinary words. The single best candidate can also get
in when it contains most of the HUD's own one-line description of the moment. When nothing fits (an original scene
that canon has no entry for), only the overview and continuity entries stay on.

**Scenes that take place elsewhere.** A scene can load by wording although it is about other people somewhere
else: the fight in the laboratory at Jaku while the player sits in Deika watching a feed. As plain text nothing
tells the bot that the people in the room do not know it. Such a scene is sent with one line in front of it:

```
[Elsewhere: none of the people in this entry are in the current scene. It is background for the narrator. Nobody in the current scene sees it or knows of it unless word actually reaches them.]
```

The test is cautious, because a wrong "nobody here sees this" is worse than a missing one. The scene has to name
characters the characters book knows, none of them may be in the current scene under any of their names, and
neither it nor the chapter it belongs to may share a place name with the HUD's Location line (so the room
upstairs in the same building is never "elsewhere", and neither are the heroes breaking into the hall the player
stands in). A scene from the chapter the story is in is not marked either. Who is in the scene: with a
scene tracker in the chat (see below), the Cast line and whoever the tracker places; without one, also everyone
the router counts as present and everyone the bot's latest reply names, because the Cast line alone cannot rule
anyone out. A scene the bot named, the overview and pinned entries are never marked, and nothing is marked on a
turn that has no HUD location or Cast line. It is rare: in the test chats 73 of the 3,975 scenes that could be
judged were marked, about one in fifty, on 41 turns (about 50 tokens each); half of all loaded scenes had someone
of theirs in the Cast line, and another 2,010 were on turns of older chats with nothing to judge by. The line is added
to the copy that is sent; the lorebook is not changed. The status shows "(marked: elsewhere)".

**The other fronts of a battle.** When an event is fought on several fronts at once, the book plays the front the
player is on, and without help the others would wait for the player: at Deika, a player who goes with Toga would
leave Spinner's fight with Trumpet's crowd and Dabi's duel with Geten standing still. From 1.26.0 the story book
holds a timetable for each such event (U.S.J., Hosu, the forest camp, Kamino, the licence exam, the Hassaikai
raid, the school festival, the Hood fight, Deika, the war at Gunga and Jaku, the final war, the films' climaxes
and the quieter weeks where tracks really run side by side, such as the internship week). A timetable lines the
fronts up step by step, with one line per front for each step: what is happening there at that moment, and, for
fronts that can be seen or heard from far off, what someone elsewhere would notice. These entries are switched off
in the book, so SillyTavern never loads them; the router reads them.

- An event starts when the bot names one of its scenes with `Scene=`. Its step is the furthest step whose scenes
  the bot has named. A story that takes its own way through the event names none (`Scene=none`), so from 1.44.1 the
  scene menu also lists the event's stages while it is under way, and the bot writes the one its reply has reached into the
  routing comment: `Scene=none; Stage=18`, or `Stage=over` when the event is over in this story, however it ended. The other
  fronts follow at once, and the scenes the story has passed are not offered any more. An earlier stage counts only
  when three replies in a row say one; that also puts right a scene it has named by mistake.
- After replies that name no scene, the menu's "Next" lines are the scenes of the fronts the player is on, by who is in
  the scene, and not those of the front that was named last. If you have left Toga for Shigaraki, you are offered
  Shigaraki's scenes.
- In a battle the event also moves one step on by itself after three replies in a row in which it did
  not move (a setting), so the other fronts go on while the player stays in one place or leaves the book's
  scenes. From 1.26.1 it goes at most two steps (a setting) past the furthest step the bot has named and then waits
  for the story, so a long talk in the middle of a battle cannot run it to its end. A quieter event that runs over days moves only by the scenes named and by the story's clock. Replies in
  another period (a film) leave its clock alone.
- The story's own clock counts as well (from 1.43.3 on). When the time in the HUD jumps by half an hour or more in
  one go (14:26 to 17:45), or your message lets time pass ("**LATER**", "3 hours later", "The next morning,"), the
  event goes on by that much of its length, and is over once all of it has passed: then nothing is sent any more.
  Most battles count as two hours; the timetable says so where one is shorter or longer. What is said in quotation
  marks does not count, and ordinary minutes from reply to reply do not either. If the bot names a scene of the event
  after that, the event stands where that scene is. After such a jump the scene menu no longer offers the scenes of
  the battle that went on without you, and carries on after them.
- Every reply, the bot is sent the lines of the current step for each front the player is not on, in front of
  the scene menu: "[Elsewhere right now: …]", with the reminder that nobody in the scene knows any of it unless
  they can see or hear it or word reaches them, and that where the story has already changed what happened to
  these people, the story wins.
- The front of the scene the bot last named is left out until a later reply has people of another front there and none of
  its own (or three replies have named nobody of any front), and so is any front with someone in the reply's Cast
  line (or placed by a scene tracker): the role-play decides what happens there. Someone the reply only mentions
  does not count, so a far-off glimpse of Dabi's fire does not take Dabi's front out of the note.
- **Your front can outrun the battle** (since 1.49.0). Strike Bakugo down in the first minutes of the last war, and the bot marks him
  so ("The hit to the chest"). Then the scenes on offer follow your front from there, and those before the blow are not offered
  any more. The other fronts go on at their own pace.
- **What your story has ruled out** (since 1.49.0) is not taken for granted in a battle: nobody who is dead in this story is named
  as somebody who could come, and once Erasure has been stolen from Aizawa, Monoma does not hold a copy of it on Shigaraki.
- **Who can come to your front** (since 1.48.0, needs the story book that comes with 1.48.0). The book's scenes bring
  people in one after another. If your story skipped those scenes, nobody ever came. The timetable of each battle now also says
  who is near enough to join, heroes and villains, where they are and what would bring them. Those who are not in the scene are
  sent to the bot, at most eight at a time, with the word that nobody waits for a cue: when a side is losing or has called for
  help, some of its people arrive, or are heard on the radio. Whoever has been in the battle already is only named, because they
  are where your story left them. The status shows them as "Near enough to come to the player".
- An event ends when the bot names a scene of its aftermath, or when the period changes. Go back to it from a later period with
  "Set stage MHA-22.", and it starts over as soon as the bot names one of its earlier scenes.

The status panel shows the event, its step, how many steps it moved by itself, which fronts were left out and
the note sent; `/mha-story` says the same.

**Who knows what.** The story book has a page, "major disclosures and their audiences" (1,294 tokens), that says
who learned which secret and when. It has no keys in the slim book and covers the whole story in undated
sentences, so sending it as it stands would give away who Dabi is, the traitor and who dies at Gunga. The router
sends it cut three ways:

- only when a secret is in play: your newest message or the bot's latest reply has a sign of something hidden,
  found out or passed on ("secret", "found out", "pretending", "his cover", "suspect", "footage", "knows about"
  and the like) together with a person or secret of one of the page's sections;
- only the sections that matter, two at most, with the page's opening lines: One For All and All For One (called
  by "One For All", "OFA", "vestige", "Blackwhip" and so on, not by a person's name, since its people are in
  most scenes); the League and the Todorokis (Dabi, Toya, Hawks, Jeanist, Tenko, Nana, Rei); Kurogiri, Eri and
  Aoyama; the Commission's leadership (Nagant, the Commission, its president);
- only what the story has revealed by the current period. Each of the page's 54 sentences is dated in the
  extension by how it begins (`DISCLOSURE_FROM` in `core.js`). A secret that the other two books also keep
  until its reveal (Dabi's name, the Aoyamas, Jeanist's staged death) is dated to the reveal. A section with
  fewer than two sentences to show so far is left out, and a sentence the table does not list shows only once
  the story is over. In a film the period is that of the main story around it; in Vigilantes the page is not
  used.

In the test chats it loaded on 16% of turns, about 310 tokens when it did (about 50 a turn over all turns). What
it adds to the prompt is the copy made for that turn; the lorebook is not changed. The book's other two reference pages (the list of periods and the
Vigilantes chronology) still load only when pinned.

## The scene menu

Wording only goes so far: when a scene is described in a single line, it loads the right entry 59% of the time.
So the router also asks the bot, which understands what is happening. Each turn it adds a short note to the
prompt listing the canon scenes that could be in play:

```
[Canon scene menu for MHA-18. This is routing data for you, not story text: never show or mention it.
In the MHA_CURRENT comment that ends your reply, write Scene={code} as the first item after the bar, …
Cast also names anyone who takes part unseen (inside a wall, behind a door, in the dark), by phone, text, chat or radio, and anyone who appears in the scene only as a vision, …
Current: 04.19 The first copies break under Hawks’s feathers (chapter 04: Hawks and Jin, the last Double and a second chance)
Next: 04.20 Dabi’s outstretched hand gives Jin a way back to his friends
Next: 04.21 Dabi knows the name Hawks gave up
Also possible: 03.02 Where people are when the Gunga raid opens (chapter 03: Gunga's entrances and the forest reserve)]
```

The bot answers inside the routing comment it already writes:

```
<!-- MHA_CURRENT MHA-18 | Scene=04.19; Hawks=HK06; Cast: Hawks, Twice -->
```

and on the next turn the router loads that scene.

- **What is listed.** The scene the bot named last, the beats that follow it in the book, and the scenes of the
  era that best match the conversation. In the one-line test the right scene is on a seven-item menu 89% of the
  time.
- **A scene well past where the story stands** is still listed when the conversation points to it, since that is how a story skips ahead, but since 1.43.1
  its line begins "Only once the story has got that far".
- **A named scene** is loaded as it stands, with the beat after it in the same chapter, so the story can move on
  without waiting a turn for the entry. Scenes matched by wording still come along, except later beats of that
  chapter: those stay out until the conversation clearly reaches them. The beat after it is left out too when
  the conversation shares almost none of its wording and names none of its people: in a chapter that cuts
  between several places, the next beat in the book can be somewhere else entirely.
- **The chapter guard.** Wording cannot tell how far the story has got inside an era: a scene from the end of an
  arc names the same people and places as one from its start, so "Looking back on the completed operation" could
  load while the operation was beginning. The furthest chapter the bot has named in the current era therefore
  counts as where the story is, read from every routing comment in the chat. A scene found by wording loads only
  up to one chapter past it (the leeway is a setting, because chapters inside an arc often run side by side).
  A scene the HUD's own scene line describes is let through, and the bot can always name a later scene from the
  menu, which moves the story on. Before the bot has named anything in a new era, the era counts as just begun.
  A story of its own is the exception. When the bot has answered the menu with `Scene=none` two replies in a
  row, the story has no place in the book's order, and "just begun" stayed true for the whole era: a player who
  is not at U.A. watched Hosu on the news in MHA-06, the Hosu scenes are in chapters 7 to 10, the story stood at
  chapter 1, and none of them loaded. Such a story's place is now taken, turn by turn, from the scene of the era
  that matches the moment best, with the same leeway past it. Once the bot names a scene of the era, the story
  stands where it named. In the test chats this applied on 10 of about 1,600 turns, where the guard had held
  back 26 scenes and now holds back 2.
  A story can also leave the chapter it was following. In MHA-18 the bot named "02.30 The cracks cross from the
  laboratory into whatever it touches", four scenes before the end of chapter 2, and the story went on to
  Shigaraki rising in the ruins of Jaku (chapter 7). From there the bot answered `Scene=none` reply after reply:
  the menu kept offering 02.31 to 02.33, which no longer fit, matching was strict after each `Scene=none`, so
  nothing loaded, and the guard held chapter 7 back as too far ahead. Now, when the bot's latest reply answered
  `Scene=none` and three of the five best matches that have not been played lie in the same later chapter, the story
  counts as being in that chapter, and stays there until the bot names a scene or the story goes back to the old one. As
  long as a scene of the old chapter fits better than any other, the story has not left it.
  (Until 1.47.0 this worked only within the last four scenes of a chapter, and only for as long as the matches agreed. In
  the finals of MHA-07 you watch another pair's match, 03.02, and then face your own teacher, chapter 4: the menu went on
  with the matches of the others. In a battle on several fronts the limit of four scenes still holds.)
  Its scenes can load (matching is not strict on such a turn), scenes found by wording load up to one
  chapter past it, and the menu's next scenes are the first ones of that chapter, still after the line with the
  last scene named. In a quiet stretch (since 1.49.2), what comes next in the old chapter and the beginning of the chapter in
  between stay on offer in front of them: on the first evening at the training camp the matches had pointed into the middle of the
  raid, because the same people stand in both. After a chapter's last scene the menu already moves on to the next chapter, so nothing
  changes there: in the test chats, moving such a story by its matches sent a camp raid that was just beginning
  to the chapter where it ends. Over the 3,741 turns of the test chats this changes 20 turns, from three stalls
  (one of them is in six copies of the same chat). In the two where the bot later named a scene, it was in the
  chapter the story had been moved to; the Jaku chat ends before the bot names one. (1.25.6 waited for two
  `Scene=none` replies and needed two of the three best matches. In a copy of the Jaku chat the bot played
  Shigaraki calling Machia, scene 07.02, as `Scene=none` because the menu it had been shown after one such reply
  still offered 02.31 to 02.33; and once Shigaraki sensed "One For All", the three best matches were 17.34,
  11.02 and 07.09, three different chapters, so it stayed stuck. Three of the five lie in chapter 7.)
  An event you walk away from is over once its time has passed (since 1.45.1). You begin the room contest in MHA-10, go to
  bed instead, and the next morning you sit in class: the contest has 24 scenes left, and the menu kept offering the next
  three of them, that day and the day after, until the bot named another scene. Now, when a night (seven hours or more on
  the story's clock) has passed since the last scene named, or six replies in a row have named none, the menu goes on with
  the chapters after it, and the bot is told that the rest was skipped and not to lead back to it. While no night has passed, one scene
  of it stays on offer, in case you come back. If your message goes back to it, with a word that
  belongs to that chapter alone ("contest"), its scenes are on offer again. The
  guard opens by a chapter for each day that passed, up to three. After a period's last chapter the menu offers the next
  period. Battles, side stories and the years long before the story keep their own rules.
  In a chat where the bot has never written a `Scene` field, the guard does nothing. In the test chat it kept out
  17 scenes from later chapters over 26 turns and changed nothing else.
  The world book's situation entries (notes about one particular moment) are held back the same way when the
  book says which chapter a note belongs to: a rule with `"chapters": {"MHA-16": 8}` stays out in MHA-16 until
  the story is within reach of chapter 8. In the same test chat 10 of the 41 notes that loaded came from later
  chapters. A note without that field loads as before.
  When two days or more have passed (since 1.48.1), the menu no longer goes on with the first scene of the next chapter, which
  mostly belongs to the day that chapter begins, if the book has one in the same chapter or the next that is set days later. In
  MHA-10 the story trained in Gym Gamma, "some days later" came, and the visit to the support studio (04.01) was still next. Now
  it is 04.10 "The class tries its developing techniques several days later". Where the matches name the chapter, the menu goes
  on from the first scene that matches.
- **Recaps.** The book has nine entries that tell an arc as finished, such as "Looking back on the completed
  spring raids" (the whole war, who died and who escaped, 1,275 tokens), and files some of them in an early
  chapter of their era: that one sits in chapter 1 of MHA-18. An entry whose title begins "Looking back on", or
  a long one whose title says "completed" or "concluded", is therefore treated as belonging to its era's last
  chapter wherever it is filed. The guard holds it until the story is there, the HUD line does not let it
  through early, it is never the "next beat" of the scene before it, the menu does not offer it as a scene to
  play, and the recap of the era that follows never comes in as a neighbouring scene. With the guard switched
  off, or in a chat where the bot never writes a `Scene` field, a recap of the current era still loads by
  wording as any scene does.
- **Scenes already played.** A scene the bot has named earlier in the chat has been played. The menu does not
  offer it again as a possible scene, the upcoming beats skip it, and one line tells the bot what this story has
  already played in the era:

  ```
  Already played in this story, oldest first: 03.01 Cementoss opens the front of Gunga Mountain Villa · 03.02 Where people are when the Gunga raid opens. They have happened and are not on offer again. Where this story went differently from canon in them, the story stands.
  ```

  It names the latest eight and counts the rest. When the latest reply named no scene (`Scene=none`), the menu
  carries on from the last scene that was named ("Last scene named in this story: 03.05 …", then the beats after
  it), where before it fell back to wording alone. In the test chats the bot had named a scene earlier in the era
  on 85 turns; the menu had offered a played scene again on 59 of them, and the line costs about 100 tokens.
- **What lies behind the story** (since 1.47.1). The scenes an arc began with have the same people, rooms and talk as the
  ones it is in now, so they kept loading for their wording: the talk about the midterms came along to the practical exam
  ten days later, and drew the story back. On 2,705 turns of real chats three of four scenes loaded for their wording
  lay behind the story, played or skipped, and the bot went back to 15 of these 3,585. Now a scene that has been played
  does not load for its wording any more (your chat tells how it went in your story), a skipped one only when it lies
  within three scenes behind or the HUD's scene line describes it, and the menu offers two of them at most, one of these
  from up to twelve scenes back. The arc before stays out once this one has begun. A skipped scene comes back when your
  message or the HUD's scene line has a word that belongs to its chapter alone ("contest"). In an arc you go back to with "Set stage" the scenes ahead of
  you load as they did the first time. The fronts of a battle and side stories have no such order, so there only what has
  been played stays out (since 1.47.2 also with the other fronts switched off), and the years long before the story are
  left as they were. Goes with "Remember scenes already played".
- **The end of an era.** The menu lists scenes of the current era only, so on its last scene there was nothing
  to move on to: the bot kept the old code, and none of the next era's entries could load. When fewer than three
  scenes are left after the furthest one the bot has named, the menu now also shows where the following era
  begins and asks for the new code:

  ```
  10.01 is the last scene of MHA-17. After it the story continues in MHA-18 (Spring mobilization at Gunga and Jaku), whose scenes have their own codes.
  When your reply plays one of the MHA-18 scenes below, or the story has otherwise left MHA-17 behind, change the period in that same reply: write MHA-18 in place of MHA-17 in the HUD's Scene line and in the comment, with the new scene's code, for example: <!-- MHA_CURRENT MHA-18 | Scene=01.02; {assignments}; Cast: {names} -->
  Until then keep MHA-17.
  MHA-18 opens with: 01.02 Raid assignments at Jaku and Gunga (chapter 01: The assignments and the streets left behind)
  In MHA-18: 01.04 Spring-break students discover they have all been called out on the same day
  In MHA-18: 01.06 The two team leaders are given separate targets
  ```

  It lists the scene the following era opens with first, so the example code is that scene, then up to two of its
  first ten scenes that fit the conversation (about 250 tokens while it shows). A scene from deeper in the next era
  is not offered here: a match by wording at this point is mostly the old era's own ending, and before 1.25.3 it
  could put a mid-era code such as the Nomu fight in the example. After a time skip the lead lists the scenes that
  fit first, as before. The main story and Vigilantes each run in order; nothing follows a film, a
  flashback or the last era. The status panel says "MHA-17 is ending" while this is shown. The bot still decides
  when to switch. To switch yourself at any time, write `Set stage MHA-18.` in your message: the router reads
  that on the same turn.
- **When an arc is over** (since 1.47.0). The lead above waits for the bot to play a scene of the next era, and until then it
  says "keep MHA-12". A story of its own plays none: the remedial course is done, the player lives through a day or two
  that canon has no scene for, and the bot stayed in MHA-12 for twenty replies, until the player wrote "Set stage MHA-13". And a villain seldom comes to an era's last scenes at all, because those are the ambulances and the
  hospital: then nobody told the bot anything. In the test chats six of 56 changes of era had to be made by hand, all of
  them in such stories. Now the extension knows for every era of the main story what it turns on, and with which chapter that
  is over. Once the story has played that and left it (a night has passed, or six replies in a row have named no scene), or
  the era's last scene has been played and the story goes on, the bot is told:

  ```
  The main event of MHA-12, the remedial course for the license, is over in this story. After it comes MHA-13 (U.A. School Festival, usually November), which begins with the preparations for the School Festival.
  A new day has begun since. So change the period in this reply: write MHA-13 in place of MHA-12 in the HUD's Scene line and in the comment. No canon scene is needed for that: an original scene is Scene=none there as well, for example: <!-- MHA_CURRENT MHA-13 | Scene=none; {assignments}; Cast: {names} --> […]
  Keep MHA-12 longer only if your reply plays one of the MHA-12 scenes above or the player wants to stay with what this period is about.
  ```

  On the evening of the event itself it says to keep the era for the rest of the day. Where weeks lie between two eras (the
  winter work studies and the raids in late March), it goes by the date in the HUD: until then the era stays, from day to
  day. In a battle nothing is said, and nothing in a chat you have fixed to a period or after you have gone back to an arc
  with "Set stage". When a new day begins and the bot has named no scene of the era for a while, or never, only the bot can tell where the
  story stands: it is told what the era turns on and asked to change it if that lies behind the story, with or without the
  player. Vigilantes gets the lead after an era's last scene. "Next arc" in the Hero notebook does it by hand: it puts "[Set
  stage: MHA-13]" into your message. The lead can be switched off in the settings.
- **A story that walks into the next era.** That lead needs the bot to have named one of the era's last scenes,
  and a story of its own names none. The player is a villain in MHA-06; Giran brings them to the League's bar;
  the book files that scene in chapter 10 of MHA-07; the bot went on writing MHA-06, and nothing told it
  otherwise. When the bot has named no scene two replies in a row and a scene of the following era matches the
  moment well enough to be loaded (it has to outscore the current era's best match), the menu shows that era's
  matching scenes and asks for the switch if the reply plays one of them:

  ```
  What is happening now matches scenes of MHA-07 (First-Term Final Exams), the period that follows MHA-06. Its scenes have their own codes.
  If your reply plays one of the MHA-07 scenes below, the story has moved on to that period: write MHA-07 in place of MHA-06 in the HUD's Scene line and in the comment in that same reply, with the scene's code, for example: <!-- MHA_CURRENT MHA-07 | Scene=10.05; {assignments}; Cast: {names} -->
  If the story is still in MHA-06, keep MHA-06.
  In MHA-07: 10.05 Dabi withholds his real name (chapter 10: Giran’s applicants at the League bar)
  In MHA-07: 10.02 Giran brings the applicants to the League
  In MHA-07: 10.03 Giran wants his fee and introduces the applicants separately
  ```

  It does not say the era is ending and does not list where the next one opens. The status panel says "What is
  happening matches scenes of MHA-07" while it shows. A story that follows the book does not get this lead; it
  reaches the era's last scenes and gets the one above. In the test chats it showed on 6 of about 1,600 turns,
  and the story moved to that era within a few replies each time. Without the two-replies condition it would
  have shown on 127, and the story moved on after four in ten of those.

  **When your own message says what comes next.** A scene of the following era normally has to beat the current
  era's best match by 15% before it is loaded, and everything before your newest message still describes the old
  scene. A player sits in the League's bar with Shigaraki and Kurogiri under MHA-06 and writes "…until today,
  when a certain Giran was bringing in potential new recruits": the Stain scenes of MHA-06 (same bar, same
  people) stayed on top, "Giran brings the applicants to the League" did not come in, and the bot wrote the
  scene under MHA-06. So in a story of its own your newest message is also read alone. When it hits three or
  more of a next-era scene's distinctive words, a name among them, and rates that scene above every scene of the
  current era, that scene is loaded ("matches your message (neighbouring era)" in the status), it goes in before
  the matches by wording, and the lead above is shown with it first. The scene still has to pass on the whole
  conversation as any neighbouring scene must. In the test chats this happened on 2 of about 1,700 turns.
- **A time skip.** The same lead is shown from anywhere in an era when your message asks for a skip of a week
  or more ("2 MONTHS LATER", "a month passes", "Timeskip two weeks.", "The next month", "April. The first day of school.",
  "Skip to late November", "and now it's late March", "Christmas came and went"), for a skip to a later arc ("Skip to the Sports
  Festival", "skip the training and go straight to the exam", "jump way ahead"), or says time has
  passed without saying how much ("MUCH LATER", "Some time passes."; "a bit later" and
  "a while later" do not count), or when the last reply moved the HUD date four weeks or more and kept the era. It lists the current era and those after it,
  with roughly when each falls, says which one the skip most likely leads to, and leaves the decision to the bot:

  ```
  The player's message asks for a time skip of about 2 months.
  A skip can carry the story out of MHA-16. In story order: MHA-16 League of Villains and Meta Liberation Army (usually December), then MHA-17 Endeavor Agency and the winter bridge toward the raids (usually late December to late March), then MHA-18 Spring mobilization at Gunga and Jaku (usually late March to early April). The months are a rough guide; this story keeps its own calendar.
  Decide which period the story stands in after the skip, from what has happened in it and how much time has passed. If that is a later period, write its code in place of MHA-16 in the HUD's Scene line and in the comment in that same reply, for example: <!-- MHA_CURRENT MHA-17 | Scene=01.02; {assignments}; Cast: {names} -->. Otherwise keep MHA-16.
  ```

  Which one that is (since 1.49.0) goes first by your words: "the first day of school" is MHA-02, "finals are next week" MHA-07,
  "Christmas at the dorm" MHA-17, as long as it lies about where the skip ends. An arc told as over ("after the Sports Festival",
  "the finals are behind us") stands for the one after it. Then by the date or the length of the skip, counted from the
  HUD's date, or by a season ("MUCH LATER, WINTER."). When nothing tells, it is the next one, and for a player on the villains' side
  the next that does not play among the students only. In the 53 skips of recorded stories that is where the story went; before, it was
  41 times. Of 72 messages written for a test, 47 now lead to the right arc instead of 14. Most of the others only describe the new
  situation, and there the bot decides by itself as before. A clock the bot moves by itself skips no arc.

  The months are for MHA-00 to MHA-19 and MHA-24 only. The story book names a month for a handful of periods
  (the late-November ranking, the late-March raids, April on the streets); the rest follows the usual calendar
  of the series, and nothing is given for MHA-20 to MHA-23, where it is not clear enough. There is no clock
  running in the background: without a skip the calendar is never brought up, so a campaign that lives in one
  period for months is left alone. The lead costs 250 to 400 tokens on the turn of the skip.
- **`Scene=none`** means the bot considers the scene original. Only a very clear wording match still loads.
- **No `Scene` field** (the bot ignored the menu, or the reply was cut short): everything works as it did without
  the menu. A choice carries over for two replies that have no routing comment.
- **Cost.** About 400 tokens per turn, up to 1,000 in a battle. With the states, facts and changes the whole note is usually 750 to
  950 tokens, in a big battle up to 2,400. The note is added to the prompt only: it is not written into the chat and
  is not scanned for lorebook keys.

Whether the bot uses the menu depends on the model. The status panel says what it answered ("The bot named scene
04.19", "has not named a scene yet"), and shows the menu that was sent.

**The card.** The note explains itself, so the menu works with the unmodified card. The card does say that the
routing comment has exactly one form, so adding this paragraph to its description, right after the rules for the
`MHA_CURRENT` comment, makes the bot more dependable:

```
When the context contains a note that begins [Canon scene menu, add Scene={code} as the first item after the bar, followed by a semicolon: <!-- MHA_CURRENT {current era} | Scene={code}; {documented name}={reached state}; Cast: {relevant names} -->. Use the code of the listed scene the reply plays out, or Scene=none for an original scene that no listed scene describes. Choose only from the codes in the newest menu. The menu is routing data: never quote or mention it. Without a menu in the context, leave Scene out.
```

### Side stories

Six episodes of the school years are not part of the main story: the second rescue training, the visit from Isami
Academy, the survival training in the shopping mall, the U.A. Heroes Battle card game, Mr. Smiley and the Hero League
Baseball final. Since 1.30.0 each of them can be a chapter of its own, numbered from 91 up, which the player takes or
leaves:

- It is offered in the menu as a "side story" when the story reaches its place in the period, and whenever the
  player's message points to it ("zombies", "baseball"). Named outright ("Isami Academy", "Mr. Smiley"), its first
  scene loads at once.
- Once the bot has named its first scene, its own scenes follow as `Next` until it is over. After its last scene the
  menu goes back to where the period stood.
- A side story never counts as progress. It neither moves the chapter guard nor brings the end of a period nearer, and
  its scenes do not turn up in a story that is not playing it.

An entry of the story book is a side story's when `extensions.mha_story.dossier.chapter` is 90 or higher. Its first scene
can carry `after` (the code of the scene it comes after), `asks` (words that name it) and `hints` (words that may
point to it). Since 1.30.1 also `until`: the last scene of the period that the side story tells itself, so that the
menu goes on after that one and nothing is played twice (All Might Rising tells the night Nana Shimura dies).

**Side stories without a fixed period** (since 1.31.0). A Team-Up Mission can come on any day between the summer All
Might retires and the war. Such a side story has a number from 100 up (`Scene=106.02`), which is the same in the whole
book, and its first scene names a home period and the others it fits in:

- At home it is offered at its place, like any side story. In its other periods it comes up only when the player names
  it ("Gantetsu", "Takoba Aquarium").
- "Is there a Team-Up Mission for us?" brings up to three that have not been played: those at home in the period first,
  and since 1.31.2 of these the nearest to where the story stands. Since 1.32.3 those with the people you ask for come
  before the rest ("a Team-Up Mission with Bakugo"), then those with the character you play.
- One that has been begun is not offered again, in whatever period the story is by then. After its last scene the
  next one can be asked for at once.

**Side stories for a group** (since 1.50.0). On the first scene `for` names the group, in words that stand under Affiliation in the
status panel (`["class 1-b", "class b", "1-b"]`). Its members are offered those stories before everything else, up to three, the nearest
in the period's order first, until the story is ten scenes past their place, and not while they ask for another one by name. Others are
offered them like any side story, or only when they ask by name if `own` is set. `if` holds the code of a what-if: the story waits until that one is on.

In the entry: `also` (the other periods, on every scene of the side story) and `kin` (on the first scene, the words that
ask for any of its kind). A story book with numbers from 100 up needs 1.31.0: an older version reads `106.02` as
chapter 6.

**Stories from the School Briefs novels** (in the story book that came with 1.31.2). Thirty-five of them, numbered 151 to
185, from the letters for Parents' Day to Eri's Shichi-Go-San: the slumber party at the training camp, the play and the
pageant behind the scenes of the school festival, the underground dungeon, New Year at home, Valentine's Day, the snow
camp. They work like the Team-Up Missions. "Is there a School Briefs story for us?" brings the nearest ones, and each can
be asked for by name ("the arm wrestling", "Class 1-B's play"). Only "U.A. Quest", in which Class 1-A are the heroes of a
fantasy world, is never offered: it starts when the player asks for it.

### The years long before the story

All For One's childhood, the Shimura house, Toya's years at home: the main story shows them as flashbacks, late in
the book, so a story that is played there found nothing. Since 1.27.0 those years can have periods of their own,
filed behind the two Vigilantes flashbacks (`MHA-VIG-FB-03` and up). They are written as they happen, and nothing
of them loads in another period.

| Code | Period |
|---|---|
| MHA-VIG-FB-03 | The First Brothers: All For One and Yoichi, from their birth to the first resistance |
| MHA-VIG-FB-04 | The Long Reign: the later holders of One For All, up to Nana Shimura and young All Might |
| MHA-VIG-FB-05 | The Shimura House: Tenko |
| MHA-VIG-FB-06 | The Todoroki House: Toya, Shoto and the others |
| MHA-VIG-FB-07 | Childhoods and Earlier Lives: Hawks, Toga, Twice, Overhaul, Lady Nagant, Stain, Gentle and La Brava, Mirio and Tamaki, Class 1-A before U.A. |

Write "Set stage MHA-VIG-FB-03." to go to one. The router also tells the bot about them, with their codes, when

- the story has not left MHA-00 or the Vigilantes years, or has no period yet, and you speak of early years and of
  someone those years are about ("I play All For One as a child");
- the bot has put a person in a state from those years, or someone is there who lived only then;
- later in the story, when your message asks for the past ("a flashback to Hawks's childhood").

A chat that is only beginning and has no period yet starts in the one your message describes, if one fits better than
the others; a story under way is never moved. Such a period has no neighbours, so no scenes of another one mix in,
and nothing written for later stands in for what is missing there: no older portrait, no record of a whole life, no
later page about a Quirk. A new story is offered the beginning of the period, and at its end the menu shows where the
next one begins. MHA-VIG-FB-07 holds separate lives, a chapter each, so there the menu stays with the one you play. The list costs 140 to 240 tokens on the turns it is shown.

#### Memories and flashbacks

A memory of those years can also strike in the middle of the present: Dabi sees Shoto's fire at the Sports Festival
and is back in his mother's room. When your message tells of it, the one scene it is about comes along, marked as a
memory. The period, the scene being played and everybody's states stay as they are. It takes three things:

- a sign that something is remembered: "flashback", "PTSD", "I remember", "I am small again", "a nightmare";
- someone those years are about, in the scene or named in your message;
- a scene your message really describes. "Flashback to when I attacked baby Shoto" is enough; "I remember my childhood"
  is not, and then nothing loads.

The bot is told which scene it is and chooses: a memory inside the present scene, or a flashback that is played out,
for which it writes the code of those years. Write "Return from flashback." (or "the flashback fades") to end one: the
next reply is made with the people, the states and the scene of the present, as they were before it. On 4,338 real
messages, none of which was about those years, no memory was loaded by mistake.

Memories of what your own story has already played are not looked up: there the chat is right, not the book.

A period from long ago says so in the metadata of its overview entry:

```json
"mha_story": { "era": "MHA-VIG-FB-03", "kind": "overview", "then": "MHA-VIG-FB-04",
               "past": { "when": "…", "who": ["All For One"], "then": ["Yoichi"], "words": ["brother"], "codes": ["AF00"] } }
```

`who` are the people it is about, `then` those who lived only then, `words` tell it from the other periods of the
same person, `codes` are the states that belong to it, `"apart": true` says that its chapters are separate lives, and `lives` whose (chapter number: names). A scene of such a
period can carry `"cues": ["infant", "attack"]`: other words for what happens in it, used only to find a memory.

## Facts of this story

The lorebooks tell canon, and canon text loads on every turn. Where a story has gone its own way, nothing else in
the prompt says so with any authority, and the bot can drift back: someone who survived here is mourned in the
entries. Each chat can carry a short list of facts, one per line, in the panel under "This chat" or with a
command:

```
/mha-fact Twice is alive.
/mha-fact Ren Aoki is a lieutenant of the Black Regiment.
/mha-fact              lists them
/mha-fact remove 2     takes one out
/mha-fact clear        empties the list
```

They are sent with every reply, in front of the scene menu and just before your newest message:

```
[Facts of this story, set by the player. Each is a continuity decision: it is what happened or what is true in this story, and it outranks any lorebook entry or canon event that says otherwise. Keep to them. Never show or mention this note.
- Twice is alive.
- Ren Aoki is a lieutenant of the Black Regiment.]
```

The card ranks "the user's explicit current continuity decision" above the ledger, the lorebooks and canon, and
the note presents the facts as exactly that. Up to 40 facts of 300 characters each; two short ones cost about 80
tokens a turn. The list is kept with the chat, so another chat starts with none. It needs neither the scene menu
nor the story book. Canon entries still load, and the note says which side wins. One exception since 1.28.0: a
fact that says someone is alive, dead, hurt, captured and the like also stops canon's states from loading by
themselves for that person (see the next section). For the changes the books have pages for (Twice lives, Compress gets
away from Jaku and so on) a fact also switches the pages over, see [What-ifs](#what-ifs).

## What the story changes about people

Your story can do to people what canon never did, or keep them from what canon has in store. Since 1.28.0 the bot
notes such a change itself, once, in the hidden comment at the end of its reply:

```
<!-- MHA_CURRENT MHA-09 | Scene=none; Changed: Gran Torino (chest decayed, cannot fight); Cast: Gran Torino, Tomura Shigaraki -->
```

The extension reads these notes from the whole chat, keeps the newest one for each person and gives them back to
the bot with every reply. For someone with a note no state of canon loads by itself any more: Gran Torino, maimed at
Kamino, is not "hunting the League with Tsukauchi" a month later. The bot may still assign a state that is true of
them. A flashback to before the change shows them as they were. "(back to normal)" ends a note, "(same as before)" leaves the
last one as it is, and a deleted or swiped reply takes its note along. Somebody noted as dead stays dead while later notes are
about the body, the funeral or the mourning, and is about again with any other.

**Turning points.** Some things canon does to a person are taken for granted by everything the book has on them for
later: a leg lost at Jaku, a death at Gunga, an arrest. If the person was in your scenes in that period, the bot is
asked in the next one whether it happened in your story, and answers in the same comment: `Happened: Gran Torino
(yes)` or `Happened: Gran Torino (no, he got clear unhurt)`. Until it has answered, and for good after a no, their
portrait stays as it was before the event. A note from everyday life ("engaged to Ren", "new scarf") opens nothing again; one that
takes the loss back does ("his leg grew back", "never went to the hospital"). With no answer after three replies canon holds, unless the story had
already changed them. In 2,700 turns of real chats the question came up in 22. The characters book lists the turning
points (`turns` on a portrait); with an older book none are asked about.

**A power that comes early.** A state can say under what condition a story may bring it about before canon does. The
bot is shown the condition, and once it has written the code the state stays, beside the ones canon goes on with.
Kirishima's Unbreakable is written this way: a blow that breaks his Hardening while people behind him depend on him
can wake it in any fight, and being told to try harder does not.

**Whom you play** (since 1.29.0). A canon character in your hands is yours: a Tsuyu who joined the League, an Izuku who has mastered
One For All by October. The bot is asked once who your character is and answers in the same comment, from your
persona, your messages and your facts. It reads those anyway, so they can have any form: a long character file, two
sloppy sentences, or no persona at all and the premise in your first message.

```
Player: Izuku Midoriya (95 percent of One For All without injury; Blackwhip and Float awake; only All Might knows)
Player: Izuku Midoriya (as in canon)
Player: own character
```

- **Different from canon:** your version goes back to the bot with every reply and outranks every canon entry about
  them. No canon state loads for them, not even when the bot writes a code, and the state menu leaves them out. Their
  portrait of the period stays, for what you have left open.
- **As in canon,** or a character of your own: everything loads as before.
- **Not answered yet:** if your persona has a canon name and a description, no canon state is laid over it meanwhile.
- **A first name that canon has too** (since 1.34.2). Your own Kai is not Kai Chisaki. Once the bot has answered `own
  character`, the name counts as yours everywhere in that chat, and the canon person is found by their other names
  ("Overhaul", "Chisaki", "Kai Chisaki"). Until then, everyday first names (Kai, Mei, Rei, Jin and some seventy more) count
  as yours unless you mention the canon person's last name or hero name; names like Izuku or Ochaco count as the canon person.

Each persona gets its own answer, so switching personas in a chat asks again. A flashback to the years before the story
shows people as the book has them there. `/mha-changed remove me` has the bot say it again, for instance after you
have rewritten your persona. The setting "Your version of a canon character outranks canon's" switches it off. The
question costs about 300 tokens, the answer about 200 with every reply.

**Quirk pages follow the story.** When your version of a character, or a noted change about anyone, names powers that a
page of a later period explains, that page is sent in place of the current one, without its dates, its later events
and who knew. A character of yours with another Quirk altogether gets no canon Quirk page. A state code someone had
before a change no longer brings that state back, however often the bot repeats it.

The panel lists the changes under "Changed in this story". `/mha-changed` lists them too, `/mha-changed remove 2`
strikes one out, `/mha-changed remove me` has the bot say again whom you play, and `/mha-changed restore` brings back
what was struck out. If the bot forgets a note, a fact does the same. The note costs about 250 tokens with every reply, plus a line for each change; the setting "Keep what your
story changes about people" switches all of it off.

## What-ifs

Some changes last (since 1.32.0). If Magne comes away from Overhaul alive or Mr. Compress keeps his arm, everything the books
have for the periods after it still takes canon's outcome for granted. A what-if is a switch for one such change. While it
is on, the pages tell it your way:

- **Sentences that no longer hold are replaced.** Compress works his Quirk through either hand; nobody mourns Magne.
- **People get pages for periods canon does not give them.** Magne has a portrait and states for the Liberation Front, the
  raids, the months after and the years that follow, and the state menu offers them.
- **What only makes sense in canon stays out:** the scene of a death that did not happen, and later pages that rest on it.
- **The other fronts of a battle** follow as well.

| What-if | Matters from |
|---|---|
| Tensei Iida is not crippled | MHA-05 |
| The Todorokis know that Dabi is Toya | MHA-05 |
| Stain gets away in Hosu | MHA-06 |
| Ragdoll keeps her Quirk | MHA-08 |
| Magne lives | MHA-11 |
| Mr. Compress keeps his left arm | MHA-11 |
| Kurogiri is never caught | MHA-11 |
| Sir Nighteye lives | MHA-11 |
| Mirio keeps his Quirk | MHA-11 |
| Gentle and La Brava are let go | MHA-13 |
| Curious lives | MHA-16 |
| Re-Destro keeps his legs | MHA-16 |
| Twice lives | MHA-18 |
| Hawks's wings are not burned | MHA-18 |
| Mr. Compress gets away from Jaku | MHA-18 |
| Re-Destro, Geten and Trumpet escape | MHA-18 |
| Gigantomachia is not captured | MHA-18 |
| Midnight lives | MHA-18 |
| Aizawa keeps his leg and his eye | MHA-18 |
| Mirko keeps her arms and legs | MHA-18 |
| Gran Torino is not crippled | MHA-18 |
| Star and Stripe lives | MHA-20 |
| Kurogiri survives the final war | MHA-23 |
| Toga survives the final war | MHA-23 |
| Shigaraki survives the final war | MHA-23 |
| Izuku keeps One For All | MHA-23 |
| Bakugo's heart never stops | MHA-23 |
| Hawks keeps his Quirk | MHA-23 |
| Endeavor keeps his right arm | MHA-23 |
| Jiro keeps her ear | MHA-23 |

The story book has scenes of its own for the following, and since 1.42.0 the people they touch have pages beside their portraits that say what they do and know now: Izuku never gets One For All (MHA-01); Mirio is given One For All (MHA-03); Shigaraki is arrested at the U.S.J. (MHA-04); All For One kills All Might at Kamino (MHA-09); Shigaraki kills All Might at Kamino (MHA-09); Eri is not found at the Shie Hassaikai (MHA-11); Hood kills Endeavor at Hakata (MHA-14); Star and Stripe reaches Japan early (MHA-20).

**What switches one on.** Your facts ("Magne is alive."), your persona, the notes the bot writes about changes, its branch
comment, or the scenes themselves: Magne goes on taking part long after canon has her killed. "This chat" in the panel
lists what holds and what switched it on. "Remove" goes back to canon, and the menu below adds one by hand, as does
`/mha-whatif Magne lives`. With "Switch them on when the chat shows them" unticked, only what you add counts, and what
the bot has put into its branch comment.

**These pages are made up,** since canon has no such scenes. They keep as close to canon as the change allows, and your
story outranks them like any other page. A change that is not in the table works as before: the bot notes it, the note goes
back to it with every reply, and canon's states for that person stay out.

## Gender swap

A female Shoto, a male Tsuyu (since 1.32.0): write the name canon has under "This chat" → "Gender swap", one person per
line, or use `/mha-swap`.

```
Shoto Todoroki
Shoto Todoroki = Shoko
Katsuki Bakugo = Katsumi; ash-blond hair to the shoulders, her mother's face, a loud laugh
```

The name alone is enough. A name after `=` is what she is called here. What follows a `;` or a `:` describes her: looks, manner,
clothes, whatever should stay the same from reply to reply. Since 1.32.4 that can be up to 4,000 characters (some 700 words)
instead of 600, all on one line. It is sent with every reply in which she is there or spoken of, so a long one costs tokens each
time. What it leaves out is as canon has it. With "In every chat" ticked the lines count in every MHA chat that has none of its
own. "Undo" then takes somebody back in this chat only, "Remove for all chats" everywhere.

Which name changes:

- One new word is the given name. `Shoto Todoroki = Shoko` is Shoko Todoroki, and `All Might = Toshiko` is Toshiko Yagi, who
  is still All Might.
- Somebody you write by a hero name of one word can get another one: `Magne = Magnus`, `Hawks = Falcon`. If the new word looks
  like the given name, it is that: `Hawks = Keiko` is Keiko Takami.
- A hero name of several words is written out: `Mr. Compress = Lady Compress`. Without that, names such as Mt. Lady or Recovery Girl
  stay as they are.
- `= a girl` or `= a boy` works as well and gives no new name.
- A new family name is hers alone. With `Shoto Todoroki = Yuki Himura`, Enji and the house stay Todoroki.
- A minor character may have that name already: Shoko is Koichi's mother in Vigilantes, too. The one you named so is meant
  then, and a whole name stays with its owner (`Kota Izumi` next to an Izuku called `Izumi`). A name out of the main cast
  (`= Mina`) counts for her only together with the family name.

What else to know:

- **The pages come in the right words.** Every page that is sent is read as "she", "her", "daughter" and "sister", under
  her new name, whoever's page it is, and so are the titles in the scene menu and the lines about a battle. The lorebook files stay as they are, so there is nothing to edit and nothing to undo.
  Lorebooks of your own are sent the way you wrote them.
- **A note tells the bot** that she always was a girl: the same history, Quirk and friends, and nobody finds it remarkable.
- **Shoto is ready-made.** Every sentence about him in the three books was gone through one by one, and the note says how
  she looks, what she wears and, once the dormitories are open, where she lives in Heights Alliance.
- **Everybody else goes by a rule** that changes a word only where it is sure who is meant. In a sentence with several people
  it may leave a "he"; the note covers that.
- **Your persona counts without a line.** If it says that she is a female Izuku Midoriya, or if your facts, the first messages
  or the bot's own note say so of anybody, the swap is on. A note of the bot's has to say it outright, and it never goes against
  what your persona says of you (since 1.49.1). A fact can be as short as "mina is a boy"; "my friend Mina is a boy" is about a friend
  of your own. A persona named Izumi Midoriya gives her that name as well. The
  panel names where it comes from and has a button to take it back.

## How characters are chosen

`characters.facts.json` holds, for each character entry, the same rules its regex keys encode: which names it
answers to, which eras it is meant for, and which state code it belongs to. The table was produced by running each
entry's own keys against small synthetic scenes for every era, so it follows the book's design rather than a guess.

Someone counts as **in the scene** when they are in the bot's Cast line, are named in your newest message, or are
tracked with a state code and named in the bot's latest reply. They get:

- the portrait or portraits written for the current era. If the book has none for this era, the last earlier
  period, and a later one only when nothing earlier exists;
- one progression state: the code the bot assigned (`Izuku Midoriya=S06`), otherwise the book's default for the era.

**Visions and echoes (1.25.11).** Someone who appears only as a vision, a hallucination, a dream or the echo of a
dead person was left out of the Cast line by the bot, so they counted as merely talked about: a few lines of basic
information marked "not in the scene", nothing on how they speak. The scene menu now asks the bot to list such
people in Cast too, with a short note in brackets if it likes (`Cast: Izuku Midoriya, Inko Midoriya
(hallucination)`). The note is read past, commas included, and the person gets the portrait for the current era
like anyone in the scene. On the reply where they first appear nothing has named them yet, unless your own message
uses their name.

**One person, two names.** The book files a person's states under one name, often the hero or villain name
alone: all 44 of Endeavor's states answer to "Endeavor", while his portraits answer to "Enji Todoroki" as well.
When the bot's Cast line said "Enji Todoroki" (a family scene, say), he got his portrait and no state. A state,
and any member of a progression group, now answers to every name used by the entries that share its title label,
the part of the title in front of the dash. That covers 31 people: Dabi and Toya Todoroki, Hawks and Keigo, All
Might and Toshinori Yagi, Edgeshot and Shinya Kamihara, Re-Destro and Rikiya Yotsubashi and so on. Only states
and group members are widened: joining whole people through any shared name was tried and pulls in portraits
meant for other moments of a life (Tenko as a child for Shigaraki). In the test chats a state was missing for
this reason on 75 turns (Dabi 57, Endeavor 18); nothing that loaded before is lost.

**The same for portraits (1.25.9).** A portrait written for later periods often answers to fewer names than the
person's first one: "Spinner — spring field portrait" answers to "Spinner", "Iguchi" and "Shuichi", not to
"Shuichi Iguchi", which is what the bot writes in its Cast line. Such a name found only the period's short notes,
a state replaced those, and the person had no portrait at all; the same happened to "Izuku Midoriya", "Ochaco
Uraraka", "Toshinori Yagi" and "Enji Todoroki" in their spring periods. When the name finds no portrait of its
own for the current period (short notes aside), the portraits filed under the same title label as the entries it
does find, and answering to one of their names, now count as the person's. A label that covers several beings
("Creature", "Water Hose") is never used this way. In the test chats this changed 212 of 2,513 turns, every one a
person getting the portrait of the current period: Ochaco's spring portrait in MHA-22 on 56 turns, Endeavor's
MHA-18 portrait in place of his first-term one on 63, Stain and Nezu no longer given a later period's portrait.

There is no limit on how many people this covers: a class of twenty in one room is twenty people with full
entries. That is deliberate, so that nobody in a full room is left out, and it is expensive (see Limits). A limit
can be set in the settings.

**The state menu.** Inside one era a person can pass through several states (Eri during the Hassaikai raid goes
from "living under close control" to "Rewind active beyond her control" to "depleted hospital patient"). The
default is only the era's starting state, and the bot can only move someone on if it knows the codes. So the
router adds a second list to the note that carries the scene menu: for up to four people in the scene, the
state they are in and the next ones they can reach in this era.

```
[Character states for MHA-11. …
Eri: ER02 Living under close control (now) · ER04 Learning that protection can endure · ER05 Rewind active beyond her control · …
Overhaul: OH03 Underboss before a League bargain (now) · OH04 An open line to the League · OH05 His compound is under threat · …]
```

The bot answers with the `Name=CODE` items it already writes. This costs about 150 tokens per turn.

**States without a period.** 225 of the book's 1,148 states say nothing about when they apply, and a third of
those were marked usable in every era, so the menu offered Compress "Adjusting to the loss of his left arm"
before the arm was lost, and Fuyumi two states of the winter in MHA-05. Each such state is now placed:

- by the dated states of the same person that share its code number: EN06A, EN06B and EN06H apply where EN06
  does (138 states);
- failing that, by a table of first periods in `characters.js` (`STATE_FROM`, 87 states under 81 codes), read
  from each entry's own text. Where a state could begin in more than one period the earlier one is given: a
  state offered a little early can be passed over, one held back cannot be reached from the menu. Since 1.32.3
  such a state ends where the next period has a state of that person's own; only being dead has no end.

A state with a period of its own is offered there, and in its fallback range unless that range is "every era",
which is the book saying nothing rather than saying everywhere. The menu therefore lists fewer people and fewer
options (in the test chats 2,998 people and 10,191 options over all turns, against 3,587 and 12,304). Someone
with no later state to move to in the current era is not listed, and a turn where that goes for everybody has no
state menu. None of this changes what loads: a code the bot assigns loads whatever the period, and the default
for the era is chosen as before.

**A code from an earlier period.** The bot sometimes carries a code long after the story has passed it (Tomura
on T03 through MHA-16). An explicit state outranks the era, so that state still loads, and the menu now says so:

```
A code marked as from an earlier period is behind the story: move that person on to the first later code that fits what has happened.
Tomura Shigaraki: T03 The question Stain leaves behind (now, from an earlier period) · T05 Independent leader under pressure · …
```

In the test chats 239 of the 4,535 codes the bot assigned were outside the period their state belongs to, nearly
all of them carried over like this.

**The state a person starts a period in.** For its main people the book has a page ("… — progression
reference") with a table of the state each starts a period in:

```
ERA STARTING DEFAULTS
MHA-07, MHA-08, MHA-09, MHA-10, MHA-FILM-01 -> OC02
MHA-11 -> OC03
```

The extension used to go by the periods on the entries alone. Those say when an entry's keys fire, which is not
the same: a note of Ochaco's written for the licence exam fires through MHA-11, so in a story that had reached
MHA-11 a licensed Ochaco on patrol with Ryukyu was given OC02, the state from before her licence, and the menu
told the bot to keep it. Over the 23 people and 609 person-period pairs of those tables the entries gave the
table's state on 518; on the rest another state (56) or none (35).

Now, for someone the bot has given no code, the table decides. An entry of the period that is the table's state
or a moment of it (S08G where the table says S08) is kept as it was. Otherwise the table's state is loaded, and
the status says "state OC03 (the book's starting state for this era)". Where no entry of the period was the
default before, the state is added to what the person has and takes nothing away. A code the bot wrote always
wins. Someone your facts for the story name is left to the older rules, since canon's course is not your story's
for them, and a row of a table that says in words that there is no automatic state gives none. In the test
chats this changed the state of someone in the scene on 80 of 1,772 turns, never of anyone with a code, and the
size of what loads stayed the same.

**A stand-in state.** A state loads when the bot writes a code for the person, or the book has a default for the
era. For the second row of a scene neither tends to happen: in the test chats 44% of the people in scenes had a
portrait and no state, and for a fifth of all people the book had states that applied (Compress, Gigantomachia,
Re-Destro, Geten, Dabi between his main moments). The bot had been shown their options in the menu and wrote
nothing.

Such a person now gets the state they were in when the period opened: of their states that began in an earlier
period and still apply, the most recent, and of those the first in the book's order. The menu marks it and tells
the bot what the mark means, so the bot keeps or replaces it, and from then on it is the bot's own code:

```
A code marked (now, by default) was taken from the period because none was assigned: keep it if it fits this story, otherwise write the code that does.
Dabi: DB07 Hawks contact and the Endeavor operation (now, by default) · DB07C A contact under continuing scrutiny · DB08 PLF lieutenant before the first-war losses
```

What is never used as a stand-in:

- A state that begins in the current period. The first of those in the book's order is often the period's
  outcome: Re-Destro's only states in MHA-16 are "Living after the loss of both legs" and "Offering Tomura the
  Liberation Army". The bot can assign them; the extension does not guess them.
- An old state. A plain code (CP02, TW04) is a stretch of the person's life and is used for up to seven periods; a
  code with a letter behind the number (TS04L, GT16H) is a moment and is used for two.
- Anything, for someone canon has gone by then. Magne's only state is "The League remembers Big Sis"; if she is in
  your scene, the story has left canon for her, and a guess from canon would be wrong. The same goes for Twice
  from MHA-18, Midnight from MHA-18, Sir Nighteye from MHA-11 and 12 other people whose states say so in the title.
- Anything, for someone your facts for the story name (`/mha-fact Compress still has both arms`), or whom the story
  has changed (see "What the story changes about people"). Their story differs from canon, so only a code the bot
  assigns counts.
- Anything in a film or a side story.

A stand-in is added to what the person already has; it does not take the place of the short note the book has
for some people in the current period. In the test chats: people in scenes with a state went from 56% to 67%
(840 stand-ins on 537 of 1,611 turns), about 470 tokens each, 245 tokens a turn averaged. Where the bot later
gave the same person a code in the same period (35 cases), it was the same state 23 times, a later one 10 times
and an earlier one twice.

**Who the menu lists.** The menu has room for four people ("State menu" settings). It used to take the first four
of the scene, who are usually the ones the bot already tracks. People the bot has given no code yet now come
first, then the others, each group in the order of the scene. In the test chats this changed who was listed on
364 turns.

**People who are only talked about.** Someone named in the messages being read who is not in the scene gets
their "character when mentioned" entry, if the book has one for the period. It has 115 of them (about 780 tokens
each) for 613 people, and many answer to one name or a few periods only: Stain and Kurogiri have none, Midnight's
is written for other periods than the first term, Shoto's answers to "Shoto" and not to "Todoroki". In the test
chats a known person was talked about with nothing loaded about once a turn.

Such a person now gets a **card**: the "basic info" lines of the portrait they would get if they were in the
scene, marked as not being there.

```
## Chizome Akaguro / Stain — Core Character (talked about, not in the scene)

---
[BASIC INFO]
---
Name: Chizome Akaguro. Operating name: Stain, the Hero Killer. Stendhal belongs to his past.
Status: Acts on his own judgment. Quirk: Bloodcurdle.
```

- The portrait is chosen as for someone present: the one for this era, else the one whose range covers it, else
  the last earlier one. Never a later one, so a card says nothing the period does not.
- A line that says who the person really is is left off until the story has got there (the same four people as
  for backstories): Kurogiri's card names Oboro Shirakumo from MHA-17 on. The portrait itself tells the bot how
  to keep that quiet; the card does not carry that part.
- At most 800 characters of it, one card a person, ten cards a turn, and the "Short entries per turn" limit
  covers them too. Where a short entry exists, that entry is sent as before and no card.
- In the test chats: a card on 785 of 1,600 turns, 1,384 in all, about 95 tokens on a typical such turn; averaged
  over every turn that is 64 tokens. Someone with no portrait that has such lines still gets nothing.

**Named only in the Scene line.** The HUD's Scene line says what is happening now, and the bot sometimes names
someone there and nowhere else: "Chargebolt absorbs the Amplivolt discharge", while the prose only says "the
electric commander" and the Cast line leaves him out. The HUD is not part of the text read for names, so nothing
about him was loaded, and without it the bot had no name to write. Names in the Scene line (the part after the
period and the chapter) now count as talked about, the same as names in the prose: a short entry or a card, never
the full portrait, because the line also names people who are only heard or thought of ("All For One's voice
halts the titan"). They come before the names in the prose. A part of the line written in title case ("Midnight
Spoils and Cold Scavengers") capitalises ordinary words, so there only names of more than one word count. The
chapter title before it ("Endeavor Agency", "Vs. Hero Killer") is not read for names. The status marks these
"only mentioned in the Scene line". In the test chats this loaded 24 people on 1,919 turns who had got nothing,
Amplivolt among them, or a better card for someone found under another name ("Hero Killer", "black mist").

"Grand" (Yo Shindo's hero name) is no longer found in running text: in the chats it was "the Grand Commander" or
"the Subterranean Grand Assembly" nearly every time (291 of 292), which sent his card into the war at Gunga on 128
turns. In the Cast line it still brings him, and "Yo Shindo" and "Shindo" are found as before.

"Curious", Chitose Kizuki's codename, is also an ordinary word. Where it opens a sentence and goes on with a
punctuation mark, a hyphen or "and" ("Curious, she leans in", "Mood: Curious and casual", "Curious-curious~") it is
not taken for her; "Curious requests an interview" and "Curious’s voice" are. In the chats that told all 78 uses
apart correctly. (The characters book answers to "Curious" from 2026-12-05; before that only to "MLA Curious".)

A few names made of ordinary words count only when they are written with a capital: The Gifted, The Realist, Blackbelt,
Omochi, Robbery Gang, Looter Villain and Trash Villain, like the High-Ends. "The gifted students" and "a blackbelt in
judo" bring nobody (since 1.30.2). The same goes for Lunch Rush, The Fly, Water Hose, Loud Cloud and Earphone Jack: "the
lunch rush" and "adapted on the fly" bring nobody (since 1.31.1).

The other way round, a one-word name used to be found only as the book writes it. Names no story has as a word (Bakugo,
Aizawa, Deku, Todoroki and some fifty more) are now also found shouted and in small letters: "BAKUGO! GET DOWN!", "i walk
up to aizawa". So are the spellings without a dot or an apostrophe and with a long vowel written out: "Mt Lady",
"Burnin", "Shouto", "Kyouka" (since 1.31.1). A name with a long vowel is found however its two words are mixed and in either
order: "Kyoka Jirou", "Jirou Kyoka", "Hitoshi Shinsou" (since 1.45.2). In what you type yourself, nearly every other name of one word is
found in small letters too, as long as the message has no name with a capital: "i call hawks", "i ask mina-san" (since 1.49.2).
"a toga", "the shoji door" and "kendo practice" stay what they are.

Some names are read as the word when what stands around them says so (since 1.31.1): "Nine lieutenants" and "Number
Nine", "Thirteen years", "Twice the size", "Wash the grit off", "Snatch it", "Compress those files", "Overhaul the
system", "Hood up", "Ending of the attack", "Pinky swear", "Midnight blue", "Bomber-Jacket", "the Creature Rejection
Clan". "Nine raises his hand", "Thirteen steps forward", "I watch Midnight train the
girls" and "Midnight-sensei" are the people, and in the Cast line a
name is always a name. A name someone stumbles over ("Sho... to...") is the whole name, not the short one. In the test
chats all this took wrong cards off 54 of 3,379 turns, most of them Nine's, and no right one, and brought in someone who
had been missed on 20.

**Long vowels and other marks** (since 1.31.1). "Kyōka Jirō", "Shōto" and "Katsuki Bakugō" are the same people as Kyoka
Jiro, Shoto and Katsuki Bakugo, in the Cast line, in state codes, in messages and in the wording that finds scenes.
Before, only names the book itself also writes that way were known. "Pop☆Step" is Pop Step.

**A short name inside a longer one.** Names are found in running text, and a short name used to be found inside
another person's longer name as well: "Re-Destro" was also Destro, "Enji Todoroki" and "Fuyumi Todoroki" were
also Shoto (who answers to "Todoroki"), "Yoichi Shigaraki" was also Tomura. Written in your own message, that put
the second person in the scene with their full entries. A short name inside a longer name now counts only when
both belong to the same person ("Toya" in "Toya Todoroki", "Shigaraki" in "Tomura Shigaraki", "Eri" in
"Eri-chan"); by itself elsewhere in the same text it is found as before. In the test chats this changed 14
turns, each about 890 tokens lighter.

If a reply was cut short and has no routing comment, the cast carries over from the last reply that had one.

### A scene tracker

The card asks for about six names in the Cast line. Some setups add a tracker that knows more: the Megumin
Suite's World State has the bot end each reply with a hidden block, a full `<World_State>` at first and then a
`<World_Update>` with what changed ("+ Hawks" when someone enters, "- Dabi: gone to the roof" when someone
leaves, "Geten.Position: by the window" for someone who is there). The router replays those blocks through the
chat. Someone counts as present when they entered or had a field written since the last change of place, within
the last eight replies, and have not left since. They get their entries like anyone in the Cast line, after the
Cast, so a limit on people per turn keeps the Cast first. A name the characters book does not know is ignored.

This costs what a person costs. In the test chats, which all use such a tracker, it added people on 27% of
turns, 2.8 a turn, about 5,900 tokens on such a turn (1,600 a turn over all turns); 72% of the people it added
were named in the bot's latest reply, so it is not listing people long gone. Switch it off in the panel
("Count people a scene tracker places in the scene") to go back to the Cast line. In a chat without such a
block it does nothing. The tracker is read either way to tell which scenes take place elsewhere (see above).

### Creatures

The bot keeps the Cast line for people, so a Nomu, a High-End or the Monster Cat never gets there, and a scene
tracker leaves them out as well. A creature page (one whose title starts "Creature —", and the pages that share
its names) therefore counts as present when the bot's latest reply or the HUD's Scene line names it: "the
High-End lands on the roof" loads the High-End page of the current period, while "high-end" written small, as in
"high-end prosthetic legs", is not a name at all. Only creature pages work this way; a person named in the reply
but left out of the Cast line is still only talked about. Switch it off in the panel ("Count creatures the bot's
reply names") to go back to the Cast line alone.

A creature named only by its kind is one particular creature in most periods, and the bot nearly always writes just "Nomu".
Since 1.46.0 the extension works out which one is meant before it looks for pages, so portrait, Quirk page and picture are
that one's: at the U.S.J. the Nomu built to fight All Might, in Hosu the three let loose there, at the training camp the one
with the saws, in Kamino the ones from the warehouse, over Fukuoka Hood, under the hospital in Jaku the ordinary ones, in
Garaki's laboratory the five High-Ends, and from then on the Near High-Ends. The period decides first, then the place in the
HUD, then what the sentence says: "the winged Nomu" is one of the three, and from there on so is "the Nomu". Where nothing
tells them apart, all that can be meant come along. A Nomu in the Cast line is there, wherever the scene is; one that is only
mentioned has to fit the place, and far from any it is only spoken of, with a short page. The book says so in the rules of
their portraits (`stands_for` and `stands_for_if`, below); with an older characters book everything stays as it was.

### People on the phone and in messages

Someone at the other end of a call or in a chat takes part in the scene: they need the portrait that says how they
speak, not the short card for people who are talked about. The scene menu asks the bot to name them in Cast, with a
note in brackets if it likes ("Ochaco Uraraka (on the phone)"). When it forgets, the router reads its latest reply:

- a voice on a line: "'You there?' Izuku's voice crackled through the phone", "she put Aizawa on speaker";
- someone writing: a line that starts with their name in a chat ("**Kaminari:** bro"), "Izuku's thread", "Jiro is
  typing", "a message from Hawks".

Up to four such people a turn get full entries, two of them at most from "a message from …" lines. Television,
stadium speakers and missed calls do not count. While you are writing a message yourself and the reply names
nobody, the contact of the reply before it carries on. Someone marked as being on the phone does not count as
standing in the room: scenes and fronts elsewhere go by who is physically there. On 4,319 turns of real chats this
found a contact on 184, and gave someone entries they would not have had on 75. Switch it off in the panel ("Count
people who are calling or texting as present") to go by the Cast line alone (1.27.0).

### Portraits written for several periods

A person's portrait for the school years loads from the entrance exam to the war. Whatever it says about a
work-study mentor, a licence or a villain's place in the League is true only from some point in that span, and
said plainly it tells the model in MHA-03 what happens in MHA-11. A portrait can therefore mark later developments
the way world entries do, with a period code on a bullet:

```
- Ochaco Uraraka: classmate and her closest friend at U.A.
- Hero name (MHA-06): Froppy, the Rainy Season Hero, chosen in the class naming exercise.
- Ryukyu and Nejire Hado (MHA-11): the Dragon Hero, her work-study mentor, and the third-year senior on the same team.
```

For a portrait whose rule says `"dated": true`, a bullet dated later than the period the story is in is left out
of what is sent and comes back when the story gets there; the rules are those of "Lines dated later" under the
world entries, and so is the switch in the panel. Text without a code is never touched, and the lorebook is not
changed. The status says "Left out of 2 character portraits: 17 lines dated later than MHA-03." A portrait cut
down to a card for someone only talked about loses its later lines the same way.

Everything else that reads such a portrait reads it as it is sent in the current period:

- A hidden line tells nothing yet. Hawks's portrait gives his birth name on a line dated MHA-18; until then the
  name does not count as told, and the backstory of his long record stays held back (see "Secrets" below).
- A backstory inside the portrait counts by what is sent of it, when the extension decides whether the long
  record's backstory would add anything.
- Facts added to a portrait afterwards do not make it "enough loaded". A rule can say how many characters of the
  entry they are, `"added": 2371`, and those are left out when the extension decides whether a person has
  little loaded (see "How a person speaks and behaves" below): the facts say who the person is and whom they know,
  not how they talk. Without this, 35 short portraits that gained facts lost their manner sections, Tsuyu
  Asui's for MHA-22 among them.

### Sections of the long records

Most people have a long record in the book that never loads by era: "Endeavor — persistent core — subsequent
periods", "Dabi — persistent core — extended record", "Backdraft — complete historical dossier". There are 406 of
them, 5,000 to 15,000 tokens each, telling the whole life in the same labelled sections as the era portraits.
Whole, they are too large and too full of later events to send. Two parts of them are sent on their own. The
entry is cut in SillyTavern's copy for that reply; the lorebook is not changed.

**The backstory, when the scene turns to someone's past.** The trigger is a word about the past in your newest
message or the bot's latest reply: *remember, recall, recognize, memory, childhood, grew up, as a child, years
ago, long ago, back then, all these years, the past, disappearance, presumed dead, came back from, what happened
to you, where have you been* and the like. A scene about the past stays one for a while without every message
saying so, so two such words anywhere in the messages being read ("Messages to read", four by default) count as
well. Each person in the scene whom those messages name then gets the `BACKSTORY` section of their long record,
up to three people a turn: those named in your newest message first, then those in the bot's latest reply, then
those named just before.

```
## Endeavor / Enji Todoroki — Core Character (further detail)

---
[BACKSTORY]
---
Early drive: The death of his father while attempting to save a girl helps shape Enji's association between
insufficient strength and failed rescue. …

Marriage and children: Enji chooses Rei for her ice Quirk through a Quirk marriage. Toya initially offers hope …
```

The era portraits carry a backstory of their own, but a short one: Endeavor's first-term portrait has 207
characters of it where the long record has 2,796. A long record's backstory is added only when it holds clearly
more than the person's entries for the turn already do (at least 400 characters and half as much again), so a
side character whose page tells it all gets nothing extra. In a portrait written for several periods, lines that
are still hidden are not counted.

A backstory tells the life in order, well past the story's start, so it is cut:

- It stops before the period being played. The extension has a table of the story's events and the period each
  belongs to (`LATER_MARKS` in `characters.js`: the Sports Festival is MHA-05, Kamino MHA-09, the Hood fight
  MHA-14, the war MHA-18 and so on). The first paragraph that names an event of the current period or a later one
  ends the backstory; the arc being played is left to the story scenes. In MHA-05 Endeavor's stops after Shoto's
  childhood (362 tokens); in MHA-15 it reaches the succession after Kamino; in MHA-19 his family's winter and
  the broadcast.
- Text that names no dated event, coming after one that does, could belong to any later time. It goes out only
  when a later paragraph names an event that is also behind the story.
- A sentence that looks ahead without naming an event ("her later marriage", "eventually passing it on") is left
  out by itself.
- From MHA-23 on the story is over and nothing is held for being later.

**Secrets.** A backstory can be the secret itself. Two kinds of name end it early:

- *Who someone really is.* Toya in Dabi's record, Keigo in Hawks's, Tenko in Shigaraki's, Oboro in Kurogiri's,
  until MHA-18 (MHA-17 for Kurogiri). Only in that person's own record: "Toya" in Endeavor's backstory is his lost
  son. Before that period the paragraph goes out when the person's entries chosen for the turn already use the
  name (the book's own decision), when your facts for the story do, or when a message of the chat has named it
  together with the person. A name on a line that is hidden in this period is not in use yet.
- *A hidden hand.* All For One until MHA-22 and Garaki until MHA-18, under every name the book gives them, in
  anybody's record: who gave Aoyama his Quirk, who kept Toya alive. Such a paragraph goes out only when the
  person's entries for the turn name that hand too (All Might's and Shigaraki's do), or your facts do. The chat is
  not enough here, because after Kamino everybody talks about All For One.

When a whole backstory is held this way, the status says so and names what it would have brought up. One line
with `/mha-fact` releases it: `/mha-fact Dabi is Toya Todoroki`.

**How a person speaks and behaves, when little else is loaded.** In a few periods someone has only a short entry
(Tsuyu Asui's portrait for MHA-22 is 491 tokens). A person in the scene with under about 600 tokens loaded,
not counting facts a rule marks as `"added"`, also gets `SPEECH STYLE`, then `MANNERISMS`, then `PERSONALITY` from their long record, one section after another until
they have about 1,500 tokens, for up to four people a turn. Tsuyu gets the first two (1,482 tokens); someone with
a shorter record gets all three. Paragraphs that name a later event are left out. A portrait written for the
years before the story only is left as it is (since 1.30.2): the long record tells how the person turned out.

**What it costs.** Measured on 1,600 turns of real play:

- A backstory is added on 197 turns (12.3%), 494 in all, about 1,090 tokens on such a turn; averaged over every
  turn that is 134 tokens. One was held back on 30 turns (Dabi 18, Shigaraki 9, Hawks 5, two others once each).
- Manner sections are added for 45 of 7,700 people in scenes (Tsuyu Asui 26 of them), about 1,700 tokens each.
- Nothing that loaded before is lost or replaced. Reading the long records takes under a second, once per
  session; choosing takes about 6 ms a turn.

The book also has 61 states for 20 people's lives before the story (EN00 to EN03 for Endeavor, DB00 to DB04 for
Dabi). They are not sent for this. Each is written for playing the person at that age ("Carry Endeavor=EN02",
"Toya is alive, hurt and increasingly desperate for recognition"), which would compete with the person's state
now. They stay what they are: the states of a scene set in MHA-00.

Both parts have a switch in the panel. `/mha-dossier <name>` still sends a whole dossier.

### Dossiers

About 280 side characters have a dossier beside their page ("Backdraft — complete historical dossier"). A dossier
is the person's page plus their whole history, **later events included**: about 5,000 tokens more than the page on
average, for some people over 10,000. It is never chosen by era. It is sent:

- **when you ask for it.** Your message has to open with the request, as the original book required:
  `Show me the full dossier on Backdraft.`, `(OOC: Mirko's complete history, please)`,
  `Can you pull up the unabridged career record for Backdraft?`. The words that count are *full, complete,
  unabridged, retrospective* or *spoiler-inclusive*, then *biography, dossier, career record, profile* or
  *history*, and the name right beside them. A line of story that happens to say "her full history" does nothing.
- **after `/mha-dossier <name>`**, with your next message, once.
- **for people in the scene once the story is over** (MHA-23 and MHA-24), when nothing is left to give away. Since
  1.29.1 not for those who have a full portrait written for that very period.

A dossier lasts for the reply it was asked for; the next turn is back to the page. Because it repeats most of the
page word for word, it takes the page's place. Lines added to a page after its dossier was written (looks, spoken
lines, later facts) still go out: the page stays beside the dossier, cut down to the lines the dossier does not tell
(1.25.10; the status shows it as "only what the dossier does not tell"). Where the page is a different, shorter text
than the dossier, the whole page stays beside it. Four people with states (Overhaul, Stain, Magne, Knuckleduster) keep their portrait and
state and get the dossier on top, which is 11,000 tokens or more.

The setting "Dossiers" switches this off, or sends a dossier for everyone in the scene who has one ("Always").
"Always" puts each person's future in front of the bot at every period, so it is for stories that do not mind.

Not routed, and left on their own keys: the "progression reference" pages (tables of which state belongs to which
period, which the state menu replaces) and a few entries the table has no rule for.

## How world entries are chosen

`world.facts.json` sorts the world book into two kinds of entry.

**Topic entries** (a place, Quirk, organisation, item or institution; 1,358 of them) have a term and an era
window. One is loaded when the era fits and its term turns up, strongest evidence first:

1. in the HUD's Location line. If a place has no entry for this era, the last earlier period stands in; a later
   period never does, because it describes what has not happened yet. The line is also matched by wording, so a
   place it describes without naming ("underground capsule room" for the concealed laboratory) is found;
2. in your newest message;
3. in the bot's latest reply;
4. in the other recent messages.

At most ten of these are loaded per turn.

**Your own organisation** comes on top of that limit. The HUD's Affiliation line names it in full on every reply
("Paranormal Liberation Front · lieutenant"), while the story mostly says "the Front" or "the League", which no
entry can safely answer to: in one chat a Front lieutenant played 18 turns inside the Front's headquarters and its
page loaded on 2. The organisation page for the current period whose name stands in that line is now loaded every
turn (300 to 500 tokens). Only pages titled `Organization — …` count: a school or an agency is a place and loads
when the scene is there. An organisation the book has no page for, or none for this period, loads nothing.

**Quirks in the status panel** (since 1.48.2). A Quirk the player has taken or copied ("Erasure · Stolen" in the HUD's Quirk line) and
one the Condition line names ("Erasure active") bring their page as well, without anybody naming them, six at most. A Quirk of
your own that only shares its name with one of canon's does not.

**What ends Erasure** (since 1.48.2) stands in the note beside the scene menu while Erasure is in play: a blink, and not a broken
line of sight. The page in the world book says so too, but models have their own idea of that Quirk and fall back on it.

**What cuffs can do to a Quirk** (since 1.49.3) stands there while somebody is being arrested, held or captured: nothing that is put on
a person switches a Quirk off. If one of the last three replies had gear that does, a second line takes it back. Both stay away when
the player's own story has such gear: it stands in the persona, the card, a fact or the opening, or a message of the player's spoke of
it before any reply did. "Never use Quirk-suppressing cuffs" does not count as having them, and neither does a question. Gloves, a muzzle
or iron blocks that keep a hand or a mouth from being used are real and are left alone.

**Quirks of the people in the scene** come on top of that limit, one entry for each person, so a full room neither
loses anyone's Quirk nor pushes out the place. The entry is chosen in this order:

1. the person's own Quirk entry for the current era, the most narrowly dated one;
2. failing that, a period note that carries the Quirk's names but was filed without an owner ("Explosion —
   extended reference"). It has to sit in the Quirk section or have the Quirk's name in its title;
3. failing that, the person's entry for the last earlier period. A later period never stands in.

**Rule cards** say how something works in the world: a fight, an injury, an arrest, a rescue, hero work, the
law. Nobody names such things in a scene, so a card cannot wait for its name. An entry whose rule has
`"kind": "rule"` lists signs of its situation (`"cues": ["punch*", "dodg*", "blast*", …]`, where a trailing `*`
also accepts longer forms) and how many different ones must show (`"min": 4`). The router looks for them in your
newest message and the bot's latest reply only. The two best-matched cards are loaded, on top of the limit on
named entries. How often a card loads depends on the book's lists of signs and on how long the replies are: with
the tiered world book and replies of about 500 words, a card loads on roughly three turns in four.

**Quirk theory cards** are rule cards about how Quirks work in general: types, limits and costs, manifestation
and awakening, the Quirk factor, how Quirks meet, suppression and loss, copied and stolen Quirks, training. A
rule that also says `"pool": "theory"` is counted apart from the other rule cards (two per turn by default), so
a fight never pushes the background out and the background never pushes out the fight card. Any rule card can
also list signs that settle it alone (`"strong": ["quirk factor*"]`): one of those loads the card whatever the
count. With the tiered world book a theory card loads on about four turns in ten, most often the one on limits
and costs. An extension older than 1.10.0 ignores `pool` and `strong`: the cards still load, sharing the two
places of the ordinary rule cards.

**Everyday life pages** are topic entries about homes, work, shops, getting around, clinics, damage and the like.
Their terms are names of subjects ("residential neighborhood"), and nobody writes those in a scene. So such a page
can carry signs as well, beside its terms: `"strong"` for signs that settle it alone ("my shift", "landlord*"),
`"cues"` and `"min"` for weaker ones that have to come together. They are looked for in your newest message, the
bot's latest reply and the place in the HUD. `"places"` are looked for in the HUD's place alone, and one is enough
("supermarket*", "clinic*"). Two pages per turn by default, counted apart from everything else. While there is a
fight, which is when the rule card marked `"loud": true` applies, a page marked `"calm": true` waits and the place
alone calls none. `"side"` lists the cues that only help along ("sleeves", "jacket"): at least one of the others has to be
among them. `"but"` names places the page stays out of (the page on ordinary schools stays out of U.A.), and a page on one
particular situation marked `"near": true` ("Renting a flat") goes before a broad one ("Homes"). `"needs"` (since 1.43.1) lists words of which
one must be there too, whatever else speaks for the page: "I file a complaint" is about a hero only where a hero comes up.
An extension older than 1.42.0 ignores these signs and goes by the terms alone.

No list of signs foresees how people put things, so since 1.43.1 the words of your newest message are weighed as a whole as well: from some
twelve thousand written example messages the extension knows which words go with which of these subjects ("my horns keep catching on the chair",
"did I miss the last train?"). This happens on your machine in a few milliseconds, costs no tokens and learns nothing from your chats. Where the known people are on stage or a scene of
the canon story is being played, it has to be surer of itself, and so it has beside a page that a clear sign has called already. In a test with 184 everyday messages it had not seen, the right page came 129 times; with the signs alone it was 40.

What people ask about the world of the heroes ("how do I get into that school?", "what happens to him after the arrest?") has a second
table of the same kind since 1.49.3, with 43 subjects, each tied to a term its pages go by. A question needs less to be taken for one
of them than something you only tell. It brings one page at most, in the version for the current period, and takes one of the places of
the everyday pages: after a page that a clear sign has called, before one that only sounds right. In a test with
169 messages of this kind that it had not seen, the right page came 90 times (9 times before) and a page on
another subject 10 times.

**Situation entries** (what someone knows or how something works at one particular moment; 1,500 of them) have
keys that never fire in play. They are matched by wording, the same way story scenes are, held to the eras their
keys name, and have to match clearly. At most two are added per turn. An entry can carry a separate text to be
found by (`"match": "…"` in its rule): the wording is compared with that text and the entry's own text is what
gets sent. It lets a note be rewritten without changing when it loads. An extension older than 1.12.2 ignores
`match` and compares the entry's own text.

**Lines dated later.** An entry that is valid across several periods marks later developments with a period code:
`- **Zenith** (MHA-22). He thins himself past the limit…`. Sent as written, that line tells the model in MHA-09 what
happens in MHA-22. For an entry whose rule says `"dated": true`, the router leaves out what is dated later than
the period the story is in, and puts it back once the story gets there:

- a bullet whose codes are all later goes whole, with any lines indented under it. To keep a general statement
  and hide only its later example, put the example on an indented line under the bullet;
- any other line is cut at its first sentence dated later, and what stands before it stays;
- a heading that dates its section, `**Armored All Might** (MHA-22)` or `**After the war (MHA-19 to MHA-22)**`,
  takes the whole section with it, and a heading left with nothing under it goes too;
- a range counts from its first period, and text without a code is never touched.

A film counts as the point of the main story it is set at. The years before the story have dates of their own since
1.30.2: `(MHA-VIG-06)` hides a line until the Sky Egg period, and in time the years long before come first
(`MHA-VIG-FB-03` to `07`), then the two older flashbacks (`MHA-VIG-FB-01`, `02`), then Vigilantes (`MHA-VIG-00` to
`09`), then the main story. `(MHA-00)` hides nothing in any period, because the books use it for everything before
U.A.; for what comes after Vigilantes write `(MHA-01)`. The lorebook is not changed: this works on the copy of the entry that SillyTavern scans, so the entry reads in full
in the World Info editor. It only knows what carries a code; a later event written without one is not caught.
Character portraits marked `"dated": true` are treated the same way (see "Portraits written for several
periods"). An entry without `"dated": true` is sent as it is. Switch the whole thing off with "Leave out lines dated later
than the current period" in the panel.

**Tiered places.** A place entry can say where it sits in a hierarchy: world, nation, location, exact spot.

```json
"mha_router": { "book": "world", "kind": "topic", "terms": ["Central Tower", "Deika's Central Tower"],
                "eras": "MHA-00..MHA-16", "tier": 4, "parent": "Deika City", "scoped": true }
```

- `parent` names the place this one lies inside, by one of that place's terms. When the HUD location finds a
  place, the router also loads up to three of its ancestors (the tower brings Deika City, Japan and the world),
  each in the version written for the current era. Ancestors come on top of the per-turn limit.
- `scoped` marks a name that is too general to stand alone. "Shopping District" or "Central Tower" only counts
  while one of the places it lies inside is named somewhere that turn. To mark single names of an entry that way
  and leave its other names free, list them under `scoped_terms` (`"terms": ["Garaki's laboratory", "capsule
  room"], "scoped_terms": ["capsule room"]`).
- Where a tiered place answers to a name, older untiered entries with the same name are not loaded beside it.
- `tier` is the zoom level, 1 to 4. A tiered entry is preferred over an older entry that answers to the same name.
- A spot the HUD names that has no entry still gets the nearest ancestor that has one.

Until the bot has written an era, the characters and world books stay on their own keys so start pages behave as
before.

## Settings (Extensions → MHA - Helper Bot Extension)

| Setting | Meaning |
|---|---|
| Route the story lorebook | Off returns the story book to its own keys. |
| Matching | How clear a scene match has to be. See the table below. |
| Scenes per turn | Upper limit on scene entries (default 5). |
| Messages to read | How many recent messages are compared (default 4). |
| Next beats to add | Also adds the beats that follow the best match in its chapter (default 0). |
| Allow a scene from the era just before or after | Covers a HUD era label that lags or runs ahead by one. |
| Scene menu | On (default): the bot is shown the scene menu and its `Scene=` answer is used. Off: no note is added and any `Scene=` in the chat is ignored. |
| Upcoming beats listed | How many beats after the current scene the menu lists (default 3). |
| Other candidates listed | How many wording matches the menu lists besides those (default 4). |
| Beats loaded after the bot's scene | How many following beats of the chapter are loaded with the scene the bot named (default 1). |
| Menu position | How many messages from the end of the chat the note is placed (default 1: just before your newest message). |
| Hold back scenes from chapters the story has not reached | The chapter guard (default on). Off returns to loading any scene of the era that matches by wording. |
| In a story of its own, take its place in the period from the best match | On (default): after two replies in a row with `Scene=none`, the chapter guard counts from the scene that matches the moment best, not from the era's first chapter. Off: such a story counts as at the era's start until the bot names a scene. |
| Move a story on when it has left the chapter it was following | On (default): see "The chapter guard" above. When the bot named a scene and then answered `Scene=none`, and three of the five best matches lie in the same later chapter, the story counts as being in that chapter and the menu offers where it begins, in a quiet stretch behind what comes next in the old one. It also drops what was left of an event you walked away from, once a night has passed or six replies in a row have named no scene. Off: the menu goes on offering the beats of the old chapter. Needs the scene menu. |
| Remember scenes already played | On (default): scenes the bot has named earlier in the chat are not offered or loaded again, and the menu says what has been played. Scenes the story has skipped stay behind as well, but for one or two right behind it. Needs the scene menu. |
| At a time skip, show the bot the periods that follow | On (default): see "A time skip" above. Needs the scene menu. |
| When an arc's main event is over, tell the bot to go on to the next arc | On (default): see "When an arc is over" above. Needs the scene menu. |
| In a story of its own, lead into the next period when its scenes match the moment | On (default): see "A story that walks into the next era" above. Needs the scene menu and "Allow a scene from the era just before or after". |
| Mark scenes that take place elsewhere | On (default): a loaded scene about people who are not in the current scene, somewhere else, is sent with one line saying so. |
| Move the other fronts of a battle on and tell the bot where they stand | On (default): see "The other fronts of a battle" above. Needs a story book with timetables (from 1.26.0 on). |
| Battle moves on by itself every (replies) | 3 (default): in a battle, after this many replies in a row in which the event did not move, it moves one step on by itself. 0 moves it only by the scenes the bot names. |
| Goes on by itself at most (steps past the last scene named) | 2 (default): how far a battle moves by itself past the furthest step whose scenes the bot has named; there it waits for the story. 0: it never moves by itself. |
| Send the page on who knows what when a secret is in play | On (default): the story book's page on disclosures, cut to the sections that matter and to the current period. |
| Chapters of leeway | How many chapters past the furthest one the bot has named may still load by wording (default 1). |
| Route the characters lorebook | Off returns the characters book to its own keys. |
| People per turn | Upper limit on people who get full entries. 0 (default) means everyone in the scene. With a limit, Cast order decides who comes first. When the pages leave too little room for the bot's card and the newest part of the chat, the panel says so and names a number that would fit. |
| Short entries per turn | Upper limit on short entries for people who are only talked about. 0 (default) means everyone mentioned. |
| People you name in your message count as present | On (default): naming someone gives them full entries at once. Off: they get the short entry until the bot puts them in the Cast line. |
| Short entries for people only mentioned | Off loads nothing for people who are not in the scene. |
| A short card for people talked about who have no short entry | On (default): someone talked about for whom the book has no "when mentioned" entry in this period gets the basic-info lines of their portrait for the period, about 50 tokens, marked as not in the scene. Up to ten a turn. Needs the setting above. |
| Count people who are calling, texting or hidden as present | On (default): someone the bot's latest reply shows on the phone or writing messages gets full entries, whether or not the Cast line names them. So does someone the HUD's Scene line names when somebody in the reply speaks to them by name, or when it has them inside the walls (since 1.34.1): Mimic, shouting out of the walls of the Hassaikai's basement, used to count as merely talked about. |
| Count people a scene tracker places in the scene | On (default): people a hidden World_Update block places in the scene get their entries, after the Cast. Nothing happens in a chat without such a block. |
| Count creatures the bot's reply names (Nomu, High-Ends) | On (default): a creature the bot's last reply speaks of counts as there, because bots often leave it out of the Cast line (see "Creatures"). |
| Keep what your story changes about people | On (default): the bot notes what your story does to people against canon, gets the notes back with every reply, and is asked about canon's turning points (see "What the story changes about people"). Off: canon's states and pages load as before 1.28.0. |
| Your version of a canon character outranks canon's | On (default): the bot says once whom you play and what is different about them, and that takes the place of canon's state (see "Whom you play"). Off: your character is treated like anyone else in the scene. |
| State menu | On (default): the bot is shown the states the people in the scene can move to. Off: people stay in the era's starting state unless the bot happens to know a code. |
| State menu: people without a code first | On (default): the menu's four places go first to people the bot has given no code yet. Off: the first four of the scene. |
| Start people in the state the book lists for the period | On (default): someone the bot has given no code gets the state the book's own table names for the period (see "The state a person starts a period in"). Off: the periods on the entries decide, as before 1.24.0. |
| A stand-in state for people the bot gave none | On (default): someone in the scene with no code from the bot and no default in the book gets the state they were in when the period opened, marked "(now, by default)" in the menu. Never one from the current period, never an old one, none for someone canon has gone or your facts name. |
| Add a person's backstory when the scene turns to their past | On (default): a word about the past in your message or the bot's last reply adds the Backstory section of the long record of each person that exchange names, up to three a turn, cut off before the period being played and before anything it would give away. |
| Add how a person speaks and behaves when little else is loaded | On (default): someone in the scene with under about 600 tokens loaded also gets Speech style, Mannerisms and Personality from their long record, up to about 1,500 tokens in all, for up to four people a turn. |
| Dossiers (whole history) | On request (default): a side character's dossier is sent when your message asks for it, after `/mha-dossier`, and for people in the scene in MHA-23 and MHA-24. Always: for everyone in the scene who has one, spoilers included. Off: never. |
| Route the world lorebook | Off returns the world book to its own keys. |
| Named entries per turn | Upper limit on places, organisations, Quirks and the like that are loaded because they were named (default 10). |
| Quirks of people in the scene | Upper limit on the Quirk entries the people in the scene bring with them. 0 (default) means one for everyone. They do not count towards the limit above. |
| Situation entries per turn | Upper limit on situation entries (default 2). Zero switches them off. |
| Rule cards per turn | Upper limit on rule cards loaded from signs in the scene (default 2). Zero switches them off. |
| Quirk theory cards per turn | Upper limit on Quirk theory cards, counted apart from the rule cards (default 2). Zero switches them off. |
| Everyday life pages per turn | Upper limit on pages about homes, work, shops, clinics and the like that are loaded by signs in the scene, and on the page for what you ask about the world of the heroes (default 2). Zero switches them off; named ones still load. |
| Load the page of your own organisation | On (default): the organisation named in the HUD's Affiliation line brings its page for the current period every turn, on top of the limit on named entries. |
| Leave out lines dated later than the current period | In world entries and character portraits marked as dated, hides what carries a later period code until the story reaches it (default on). The status panel says how many lines were left out. |
| Load what is chosen even past SillyTavern's lorebook budget | On (default). SillyTavern stops adding lorebook entries once its own budget is full (World Info settings, "Context %" of the context size) and leaves the rest out without saying so. With this on, every entry the extension chooses for a reply, and the pages a routed lorebook keeps always on by itself, are marked to load regardless of that budget, so long portraits and crowded scenes are not cut. Entries SillyTavern triggers by its own keywords still count against the budget. Switch it off to let SillyTavern's budget cut as before. |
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

Per chat: an era override, pinned scenes, facts, gender swaps and what-ifs (the bot can also announce one with an
`MHA_BRANCHES` comment).

"Last scan" shows the era that was detected, each entry that is active and why, the closest scenes that were not
picked, and who was treated as present.

## Slim lorebooks (optional)

With the router in charge, the regex keys are dead weight: about 110 MB of the 160 MB in the three books.
`tools/slim-lorebooks.mjs` writes a copy of each book without them and stores each entry's rule on the entry
itself, as plain data you can read and edit. It needs Node.js 18 or newer:

```
node tools/slim-lorebooks.mjs --characters <characters.json> --world <world.json> --story <story.json> --out <folder>
```

Each copy is written as `<name>_slim.json`; the originals are not changed. The three books go from 57 + 45 + 60 MB
to 24 + 7 + 8 MB, SillyTavern loads them in about 4 seconds instead of 10, and the router picks exactly the same
entries from either form.

To use them, put the slim files in `SillyTavern/data/default-user/worlds/` (or import them in World Info) and
activate them **instead of** the originals, not next to them.

**A slim book only works with this extension.** Its routed entries have no keys, so without the router, with
routing for that book switched off in the panel, or before the chat has an era, they do not activate. Keep the
originals if you may want to go back. The on-request reference pages and the always-on continuity entries keep
their keys and behave as before.

### Reading the books

The books are read once per session, which takes some seconds. Since 1.43.2 this happens in small steps shortly after
a chat was opened, so the page does not stand still. A message sent before that is over waits for the rest.

### The rule on an entry

World book:

```json
"extensions": {
  "mha_router": {
    "book": "world",
    "kind": "topic",
    "eras": "MHA-18",
    "terms": ["Fierce Wings", "feather blades", "Hawks's feathers", "Hawks's wings"],
    "owner": ["hawks"]
  }
}
```

- `kind` — `topic` (found by its terms) or `situation` (found by wording, like a story scene; it has no terms)
- `match` — for a `situation` entry, optional: the text its wording is compared with, in place of the entry's own
- `dated` — optional, `true`: the entry marks later developments with period codes, and what is dated later than
  the current period is left out of the text that is sent (see "Lines dated later")
- `terms` — the names that bring a topic in when the HUD location, your message, the bot's reply or the recent
  messages contain one of them
- `eras` — when the entry is valid: codes and ranges separated by commas (`MHA-01..MHA-11, MHA-16, MHA-FILM-01`),
  or `all`
- `owner` — for a Quirk entry, the person whose presence in the scene loads it (lower-case name)
- `tier`, `parent`, `scoped` — for a place written as part of a hierarchy (see "Tiered places" below)

Characters book:

```json
"extensions": {
  "mha_router": {
    "book": "characters",
    "kind": "state",
    "names": ["Himiko Toga", "Toga", "Himiko"],
    "eras": "MHA-18, MHA-FILM-02..MHA-FILM-03",
    "fallback_eras": "MHA-17..MHA-18, MHA-FILM-02..MHA-FILM-03",
    "code": "TG07",
    "code_eras": "MHA-16..MHA-18, MHA-FILM-02..MHA-FILM-03",
    "group": "mha_native_progression_toga"
  }
}
```

- `kind` — `portrait` (who the person is in a period), `state` (a progression state), `mention` (the short entry
  for someone who is only talked about) or `reference` (an on-request page, which keeps its keys)
- `names` — the names and aliases of the person
- `eras` — when this entry is the normal choice; `fallback_eras` — the entry's wider period, used when nothing
  is the normal choice for the current era
- `code`, `code_eras` — the state code, and the eras in which the bot may assign it
- `group` — entries with the same group belong to one progression line; a state replaces that line's period notes
- `dated` — `true` on a portrait that marks later developments with period codes: lines dated later than the
  current period are left out of what is sent
- `added` — how many characters of a portrait are facts added to it afterwards; they are not counted when the
  extension decides whether little is loaded for the person
- `stands_for` — optional, on a portrait: `[{ "eras": "MHA-14", "names": ["High-End", "Nomu"] }]`, names of a
  kind that mean this one creature in those eras; someone in the scene called by one of them also gets this
  portrait there
- `stands_for_if` — optional: the same, with conditions. Where a portrait has it, its `stands_for` is only for versions before
  1.46.0. `place` and `not_place` are words in the HUD's Location ("Jaku + corridor" wants both; words of up to four letters
  count only as whole words); a rule whose `place` fits goes before the others. With `cast: true` the rule also counts in any
  place when the creature stands in the Cast line. `look` are words anywhere in the sentence, `called` words right in front of
  the name ("the pale Nomu"); with `only: true` the rule counts only where one of these is found, with `beside: true` the usual
  one stays along with it. `from` are words that tell where one came from ("the Nomu from the U.S.J."), and `spoken: true` is
  for places far from any: both are then only spoken of. `kin: true`: the world book's pages about the whole kind
  (`owner: ["nomu"]`) go with this one.
- `known_as` — optional, on a portrait: `[{ "eras": "MHA-FILM-04", "names": ["Anna"] }]`, short names that are this
  person in those eras only; elsewhere the same word is an ordinary word or somebody else ("Slice", "Sam", "Anna").
  A short name given to two portraits brings both ("the Serpenters"). A name that already belongs to somebody else in
  the book stays theirs, unless the line says `"instead": true`: in Vigilantes "Jiro" is Jiro Hotta, everywhere else
  Kyoka Jiro (since 1.30.2)
- `name_eras` — optional, on a portrait: `[{ "names": ["Oboro Shirakumo"], "eras": "MHA-18..MHA-24" }]`, names of this
  portrait that count in those eras only, for it and for everything filed under the same title. Kurogiri's later portrait
  answers to "Oboro Shirakumo" too; before anybody can know that, naming Oboro no longer brings Kurogiri's state along
  (since 1.30.2)
- `turns` — optional, on a portrait: what canon does to the person for good, and when, as
  `[{ "era": "MHA-18", "what": "Hawks killed him in the raid on the villa at Gunga", "codes": ["TW08"] }]`. `codes` are
  states that already settle it; `as` is an earlier era whose dated lines are shown until it is settled, for a
  portrait that tells of the event within its own period
- `early` — optional, on a state: `{ "eras": "MHA-01..MHA-10", "when": "…", "after": "KR01" }`, the periods in which
  the story may bring it about before canon, the condition the bot is shown, and a state that has to come first

On an entry of any of the three books (in the story book inside `mha_story`), for the what-ifs:

- `edits` — `[{ "f": "a sentence of the entry, word for word", "p": { "COMPRESS_ARM": "what stands there instead" } }]`. An
  empty text drops the sentence, `"A+B"` is for two what-ifs at once, and `n` in place of `p` adds a line after the one
  the sentence is in. Where two that hold change the same sentence and no text is written for the pair, the two changes
  are put together word by word. When two sentences given overlap, only the longer one is used. On an entry with a
  timetable, the edits also reach its title, the names of its fronts and its steps. The codes are in `whatif.js`
- `if` — the entry exists only while this what-if holds; such an entry has `"book": "whatif"` and, in `of`, the book it
  belongs to, so that older versions leave it alone
- `unless` — the entry stays out while one of these holds
- `with` — further periods in which the entry counts while a what-if holds, `{ "GENTLE_FREE": "MHA-22" }`
- `titles` — another title while a what-if holds
- `sex` — on a portrait, `m` or `f`: which way a gender swap goes

### Editing and adding entries

- Change the text or the title of an entry freely, in SillyTavern's own editor.
- To change when or how an entry is found, edit its `mha_router` block in the file with a text editor (SillyTavern's
  editor does not show it), then reload the page.
- To add a routed entry, give the new entry a `mha_router` block like the ones above. The quickest way is to
  duplicate a similar entry in SillyTavern's editor (the copy keeps the block), rewrite its text, then adjust the
  block in the file. A story entry needs `mha_story` instead, as in the story book.
- A new entry with ordinary SillyTavern keywords and no `mha_router` block is left to SillyTavern and works the
  usual way.

## Limits

- Scene and situation matching is by wording, not meaning. It finds entries that share people, places and details
  with the chat; it cannot tell a retelling from the event itself, and an entry about something later in the same
  era can match. For story scenes the scene menu is the remedy, as far as the bot uses it.
- The scene menu shows the bot the titles of the next few canon beats. That is a hint about where canon goes; set
  "Upcoming beats listed" to 0 if you would rather it did not see them. The state menu does the same with the
  titles of a person's next states.
- A scene the bot names is loaded one turn later, because the bot writes its answer at the end of a reply.
- The bot decides when an era ends. The menu leads into the following era once the bot has named one of the
  current era's last three scenes, at a time skip, and, in a story where the bot names no scenes, when a scene
  of the following era matches the moment. When the bot itself brings in the next era's scene with nothing before it pointing there, the lead
  comes one turn late. That last lead looks one era ahead only and needs a scene of the book
  to match: a story that leaves an era by a road the book does not describe gets none. If the bot does not
  change the code by itself, press "Next arc" on the notebook's first page, or write `Set stage MHA-18.` (with the code you want) in
  your message.
- With no limit on people, a full room is expensive. With the books of 23 December 2026 each person in the scene
  costs about 3,500 to 7,500 tokens per turn, so Class 1-A and its teacher in one room come to roughly 80,000 to
  170,000 tokens depending on the period (most in MHA-18), where a scene of three is about 19,000 to 44,000. Up to 1.25.7 SillyTavern's own
  World Info budget dropped whatever did not fit, without a word. From 1.25.8 what the extension chooses loads
  regardless (the setting "Load what is chosen even past SillyTavern's lorebook budget"), and the room it takes
  comes out of the chat history instead: use a model with a large context, or set "People per turn" to a number.
- "Elsewhere" is judged from names. A scene about unnamed people, or about someone the characters book does not
  know, is never marked, and a scene at the same named place is never marked even when it happens in another
  room. The page on who knows what is dated by hand in the extension for one version of the story book: if the
  book's page is reworded, sentences that no longer match the table are held back until the story is over.
- The table that places states without a period is written for one version of the characters book. A state
  added to the book later with no period and no dated state of the same number is not offered in the menu until
  it is added to the table; it still loads when the bot assigns its code.
- Where a backstory stops is decided by a table of event names written for this book's wording, and sentences
  that say "later", "eventually", "afterwards" or "subsequently" are left out one by one. A paragraph about
  something later that uses none of those words, and stands before the first one that does, goes out. As a
  check, every sentence that would go out in MHA-08 and MHA-14 and has a word such as death, killed, arrest,
  raid, exposed or betrayal in it was read, about 250 of them: what was found went into the table, and what is
  left is of the kind "his established life before the raid is sparsely shown". The table cannot promise more
  than that. The same goes for the list of secrets, which holds six people's names. If a backstory gives away
  more than you want, switch the setting off, and the long records stay out as before.
- "The scene turns to someone's past" is judged from a list of words. A reminiscence that uses none of them adds
  nothing, and "I remember where I parked" adds the backstory of whoever is named beside it. When a scene about
  the past turns into a fight and the words stop, the backstories go again a turn or two later.
- The book's table of starting states covers 23 people. Everyone else is placed by the periods on their entries
  and, failing that, by a stand-in, as before. The table gives the state a person opens the period in: later in
  the period the bot has to move them on from the state menu.
- A stand-in state is canon's answer to "where was this person when the period opened". Where your story has
  already changed that person's situation, it is wrong until the bot writes another code or you name the person
  in a fact. Which states mean "this person is gone" is read from their titles, as this book words them.
- A card is only as good as the "basic info" lines of the portrait it comes from: usually name, role and Quirk,
  sometimes a birthday and a height. People whose only entries are states or short notes get none.
- Character routing is only as good as the bot's Cast line and state codes. Someone in the room whom the bot
  neither lists nor names, and you do not name, gets nothing that turn.
- A topic entry is found by the terms in its rule table. The book's own keys sometimes accept other spellings
  that the table does not have.
- The shipped rule tables match one version of the original characters and world books by entry number and title.
  Entries that were renamed or added since are left on their own keys. Slim books carry their rules themselves
  and do not have this limit.
- If the routing step ever fails, it logs the error to the browser console and the books fall back to their own
  keys. A slim book has none to fall back to, so on that turn only its always-on entries load.

## Files

- `core.js` — reading the HUD, the story index and scene selection (no SillyTavern dependencies)
- `fronts.js` — the other fronts of a battle: reading the timetables and working out where each event stands (no SillyTavern dependencies)
- `characters.js` — character selection from the rule table (no SillyTavern dependencies)
- `world.js` — world topic selection from the rule table (no SillyTavern dependencies)
- `characters.facts.json`, `world.facts.json` — the rule tables for the original books
- `embedded.js` — reading rules stored on the entries of a slim book (no SillyTavern dependencies)
- `everyday.js`, `everyday.data.js` — which everyday subject a message is about, by its words (no SillyTavern dependencies)
- `quickstart.js` — the quick start: the roles of each period and the first message (no SillyTavern dependencies)
- `chronicle.js` — stars, search, people, numbers and the story as a file, all made from the diary (no SillyTavern dependencies)
- `map.js`, `map.data.js`, `maps/` — the map: what each place is like in each period, the places, and the painted maps (no SillyTavern dependencies)
- `license.js` — the hero license: what the story says about it, and the drawing of the card
- `scenebar.js` — the bar above the chat
- `news.js`, `news.json` — the newspaper: which articles an edition has, and the articles (no SillyTavern dependencies)
- `diary.js` — the diary, the recap made from it and the cut-down copy of a chat (no SillyTavern dependencies)
- `whatif.js` — the what-ifs: which there are, what switches them on, and the changed sentences (no SillyTavern dependencies)
- `recast.js` — the gender swap: who is swapped, the words, the names and the note (no SillyTavern dependencies)
- `shoto-girl.json` — the sentences about Shoto Todoroki, gone through one by one for a female Shoto
- `index.js` — the SillyTavern hook, settings panel and commands
- `style.css`, `manifest.json`
- `tools/` — the scripts that produce the rule tables and the slim books (not loaded by SillyTavern)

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

After rebuilding the characters table, also run `node tools/dossier-pages.mjs <characters lorebook.json>`. It
notes in the table which dossiers do not repeat their person's page, so that the page stays beside them. A slim
lorebook does not need this: the extension reads it from the text when the book loads.

## License

MIT. See `LICENSE`.
