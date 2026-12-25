/**
 * MHA - Helper Bot Extension — SillyTavern glue.
 *
 * The MHA lorebooks gate their entries behind enormous regex keys. Many never match in real play, and the rest
 * cost seconds per scan. Just before every World Info scan this extension reads the era, scene, cast and state
 * codes from the bot's HUD and routing comment, then:
 *   - story book: picks the scene entries that fit, and shows the bot a short menu of scenes so it can name the
 *     one in play with Scene=<code> in its routing comment (core.js);
 *   - characters book: gives the people in the scene their portrait and state from a rule table (characters.js);
 *   - world book: loads the places, Quirks and organisations in play from a rule table, and matches its
 *     situation entries by wording (world.js).
 * Chosen entries are switched on and the rest of those books leaves the scan. Other lorebooks are untouched.
 */
import { DEFAULT_SETTINGS, SENSITIVITY, ERA_CALENDAR, buildIndex, showsThisWorld, isNotEnglish, isFewWords, isTooLittle, NOT_SURE_NOTE, readState, readChanges, readProgress, sceneTrail, readTracker, select, rankScenes, searchTitles, storyView, normalizeEra, scenesElsewhere, earlierYears, memoryScene, afterFlashback, ELSEWHERE_NOTE, MEMORY_NOTE, cleanFacts, formatFacts, FACTS_LIMIT } from './core.js';
import { CHARACTER_DEFAULTS, buildCharacterIndex, selectCharacters, isCharactersBook, findDossier, dossierPagesToKeep, dossierPageExtras, findMentions, namesSomeone, normalizeName, addRecordInfo, addStartingStates, cutRecord, whatIfsNow, whoIsPlayed } from './characters.js';
import { WORLD_DEFAULTS, buildWorldIndex, buildPlaceIndex, selectWorld, worldView, isWorldBook, matchTextOf, hideLaterLines, periodNumber, undatedQuirkPage } from './world.js';
import { FRONTS_DEFAULTS, readTimetables, frontsNow } from './fronts.js';
import { hasEmbeddedRules, charactersFactsFromEntries, worldFactsFromEntries } from './embedded.js';
import { WHATIF_DEFAULTS, WHAT_IFS, BY_ID, BRANCHES, allowed, applyEdits } from './whatif.js';
import { NOTEBOOK_DEFAULTS } from './looks.js';
import { createNotebook } from './notebook.js';
import { LOOKS_MAX, canonNames, formatSwaps, pageOwners, parseSwaps, peopleTable, personOf, recastText, renameIn, swapsNow } from './recast.js';

const MODULE = 'mha_story_router';
const LOG = '[MHA - Helper Bot Extension]';
const SCENE_BASE_ORDER = 210;
/**
 * The version of the code in this file, the same as in manifest.json (tests/version_try.mjs checks that they
 * agree). A browser tab keeps running the code it loaded: after an update the files on disk are newer than the
 * tab until the page is refreshed, and a tab left open runs the old code for as long as it stays open.
 */
const VERSION = '1.34.1';
/** How often, at most, the files on disk are looked at. */
const VERSION_CHECK_MS = 60000;
/** Bumped when a default changes, so settings saved by an older version are brought up to date once. */
const SETTINGS_VERSION = 3;
const FRESH_MS = 120000;

/** @type {Map<string, {index: ReturnType<typeof buildIndex>, count: number}>} */
const indexCache = new Map();
/** Rule tables shipped with the extension, for the original regex-keyed characters and world books. */
const shipped = { characters: null, world: null };
/** What was worked out line by line for people whose pages are often read in the other sex (see recastText in recast.js). */
let wordTables = {};
/** Pages already read for the people who are of the other sex in this chat. */
let turned = { who: '', table: null, pages: new Map() };
/** @type {Map<string, {index: ReturnType<typeof buildIndex>, count: number}>} Wording index of each world book's situation entries */
const situationCache = new Map();
const SITUATION_ERA = 'WORLD';
/** @type {Map<string, {index: ReturnType<typeof buildPlaceIndex>, count: number}>} Wording index of each world book's place entries */
const placeCache = new Map();
/** A situation entry is extra colour, so it has to match clearly before it is used. */
const SITUATION_MIN_SCORE = 35;
/**
 * The full text of each world book's dated entries, as last scanned, by entry number. The status panel is also
 * redrawn between scans, and needs it to say how much of the chosen entries is dated later than the period.
 * @type {Map<string, Map<number, string>>}
 */
const datedText = new Map();

/**
 * How much of the chosen entries is dated later than the story's period, and so left out of what is sent: world
 * entries, and character portraits written for several periods.
 */
function countLater(decision, cfg) {
    const later = { lines: 0, entries: 0, portraitLines: 0, portraits: 0 };
    const period = cfg.hideLater ? periodNumber(decision.state?.era) : null;
    if (period === null) return later;
    const count = (books, lines, entries) => {
        for (const { world, result } of books ?? []) {
            const texts = datedText.get(world);
            if (!texts || !result.active) continue;
            for (const p of result.picks) {
                const text = texts.get(p.uid);
                // A portrait cut down to a card or to some sections is not counted: what is left out of the whole
                // says nothing about the part that is sent.
                if (text === undefined || p.cut || p.ahead) continue;
                const hidden = hideLaterLines(text, p.asOf ?? period).hidden;
                if (!hidden) continue;
                p.hidden = hidden;
                later[lines] += hidden;
                later[entries]++;
            }
        }
    };
    count(decision.atlas, 'lines', 'entries');
    count(decision.characters, 'portraitLines', 'portraits');
    return later;
}
/**
 * The known characters each story scene names, by book and entry number, worked out the first time the scene is
 * chosen. The status panel is redrawn between scans, when the entries' text is not at hand.
 * @type {Map<string, string[]>}
 */
const scenePeople = new Map();

/** Marks the chosen story scenes that take place away from the current scene (see scenesElsewhere in core.js). */
function markElsewhere(decision, cfg) {
    const present = new Set(decision.present ?? []);
    let marked = 0;
    for (const { world, result } of decision.books ?? []) {
        const index = indexCache.get(world)?.index;
        const away = cfg.markElsewhere && index ? scenesElsewhere(index, result, decision.state, present, uid => scenePeople.get(`${world}.${uid}`)) : new Set();
        for (const p of result.picks) p.elsewhere = away.has(p.uid);
        marked += away.size;
    }
    return marked;
}

/** @type {Map<string, {count: number, kind: string, index: any, source: string, loaded: string}>} What each active lorebook is, and its rules */
const bookInfo = new Map();
/** The generation currently in flight, so the scan can use exactly the messages SillyTavern will send. */
let generation = null;
/** Names given to /mha-dossier: their dossiers go out with the next reply, then the list is emptied. */
let dossierAsk = [];
/** What the last scan decided, for the status panel and /mha-story. */
let lastDecision = null;
/** False when this SillyTavern build does not offer the hook the router needs. */
let supported = true;
/** True when saved settings were brought up to date and still have to be written back. */
let settingsUpgraded = false;
/** The version in manifest.json on disk when it is not the one running here, else null. */
let installedVersion = null;
let versionCheckedAt = 0;
/** The installed version the player has already been told about, so that the notice comes once. */
let versionWarned = '';

const ctx = () => globalThis.SillyTavern.getContext();

function settings() {
    const store = ctx().extensionSettings;
    store[MODULE] ??= { version: SETTINGS_VERSION };
    const saved = store[MODULE];
    for (const [key, value] of Object.entries({ ...DEFAULT_SETTINGS, ...CHARACTER_DEFAULTS, ...WORLD_DEFAULTS, ...FRONTS_DEFAULTS, ...WHATIF_DEFAULTS, ...NOTEBOOK_DEFAULTS })) {
        if (saved[key] === undefined) saved[key] = value;
    }
    if ((saved.version ?? 1) < 2) {
        // Version 1 defaulted to "balanced"; the default is now the higher-success level.
        if (saved.sensitivity === 'balanced') saved.sensitivity = DEFAULT_SETTINGS.sensitivity;
    }
    if ((saved.version ?? 1) < 3) {
        // Versions 1 and 2 capped a turn at 8 people, 4 short entries for people mentioned and 4 Quirks, which
        // buried people in a full room. The defaults are now "everyone"; a limit someone chose is kept.
        if (saved.maxPeople === 8) saved.maxPeople = CHARACTER_DEFAULTS.maxPeople;
        if (saved.maxMentions === 4) saved.maxMentions = CHARACTER_DEFAULTS.maxMentions;
        if (saved.maxQuirks === 4) saved.maxQuirks = WORLD_DEFAULTS.maxQuirks;
    }
    if (saved.version !== SETTINGS_VERSION) {
        saved.version = SETTINGS_VERSION;
        settingsUpgraded = true;
    }
    if (!SENSITIVITY[saved.sensitivity]) saved.sensitivity = DEFAULT_SETTINGS.sensitivity;
    return saved;
}

function chatPrefs() {
    const saved = ctx().chatMetadata?.[MODULE] ?? {};
    return {
        eraOverride: typeof saved.eraOverride === 'string' ? saved.eraOverride : '',
        pins: Array.isArray(saved.pins) ? saved.pins : [],
        branches: Array.isArray(saved.branches) ? saved.branches : [],
        // Where this story differs from canon, in the player's words (see formatFacts in core.js).
        facts: cleanFacts(Array.isArray(saved.facts) ? saved.facts : []),
        // Changes the bot has noted (see readChanges in core.js) that the player has struck out.
        struck: Array.isArray(saved.struck) ? saved.struck.map(String) : [],
        // What-ifs the player has switched off: nothing in the chat switches them on again (see whatif.js).
        off: Array.isArray(saved.off) ? saved.off.map(String) : [],
        // Who is of the other sex or goes by another name here, line by line (see recast.js); null: whoever is in every chat.
        swaps: Array.isArray(saved.swaps) ? saved.swaps.map(String) : null,
        swapsOff: Array.isArray(saved.swapsOff) ? saved.swapsOff.map(String) : [],
        // How often the bot was asked about a turning point that this chat had behind it before it could be asked.
        asked: saved.asked && typeof saved.asked === 'object' && !Array.isArray(saved.asked) ? { ...saved.asked } : {},
    };
}

/** What a struck-out change is remembered by: the same note under the same name, wherever it stands in the chat. */
const changeKey = c => `${c.name}|${c.text}`;

/** The lines of the "Gender swap" field that count in this chat. */
const swapLines = prefs => prefs.swaps ?? (Array.isArray(settings().swapsEverywhere) ? settings().swapsEverywhere.map(String) : []);

function saveChatPrefs(prefs) {
    const c = ctx();
    if (!c.chatMetadata) return;
    c.chatMetadata[MODULE] = prefs;
    c.saveMetadataDebounced();
}

// ---------------------------------------------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------------------------------------------

const isStoryEntry = e => !!(e && typeof e === 'object' && e.extensions && typeof e.extensions.mha_story === 'object' && e.extensions.mha_story);

function getIndex(world, entries) {
    const cached = indexCache.get(world);
    if (cached && cached.count === entries.length) return cached.index;
    const started = performance.now();
    // The timetables of the events fought on several fronts are not scenes: they are read apart (see fronts.js).
    const isTimetable = e => e.extensions.mha_story.kind === 'timetable';
    const index = buildIndex(entries.filter(e => !isTimetable(e)).map(e => ({ uid: e.uid, comment: e.comment, content: e.content, meta: e.extensions.mha_story })));
    index.timetables = readTimetables(entries.filter(isTimetable).map(e => ({ uid: e.uid, meta: e.extensions.mha_story })));
    indexCache.set(world, { index, count: entries.length });
    console.log(LOG, `indexed "${world}": ${index.size} entries, ${index.eras.size} eras in ${Math.round(performance.now() - started)} ms`);
    return index;
}

/**
 * The world book's situation entries have keys that never fire, so they are matched by wording like story scenes.
 * They all go into one index under a single pseudo-era.
 */
function getSituationIndex(world, entries) {
    const cached = situationCache.get(world);
    if (cached && cached.count === entries.length) return cached.index;
    const rules = bookInfo.get(world).index;
    const started = performance.now();
    const notes = entries.filter(e => { const fact = rules.byUid.get(e.uid); return fact && fact.kind === 's' && fact.comment === e.comment; });
    // A note is found by its "match" wording when it has one (see matchTextOf); its size is that of the text sent.
    const docs = notes.map(e => ({ uid: e.uid, comment: e.comment, content: matchTextOf(e), meta: { id: `world-${e.uid}`, era: SITUATION_ERA, kind: 'scene', dossier: { chapter: 0, title: '', position: 0 } } }));
    const index = buildIndex(docs);
    for (const e of notes) { const doc = index.docs.get(e.uid); if (doc) doc.chars = String(e.content ?? '').length; }
    situationCache.set(world, { index, count: entries.length });
    console.log(LOG, `indexed "${world}": ${docs.length} situation entries in ${Math.round(performance.now() - started)} ms`);
    return index;
}

/** The wording of the world book's place entries, so the HUD location can find a place it does not name. */
function getPlaceIndex(world, entries) {
    const cached = placeCache.get(world);
    if (cached && cached.count === entries.length) return cached.index;
    const index = buildPlaceIndex(bookInfo.get(world).index, entries);
    placeCache.set(world, { index, count: entries.length });
    return index;
}

/**
 * Works out what a lorebook is and where its rules come from: stored on the entries (a slim book) or the rule
 * table shipped with the extension (an original, regex-keyed book). Anything else is left alone.
 */
function classify(world, entries) {
    const loaded = `${!!shipped.characters}${!!shipped.world}`;
    const cached = bookInfo.get(world);
    if (cached && cached.count === entries.length && (cached.kind !== 'other' || cached.loaded === loaded)) return cached;
    const info = { count: entries.length, kind: 'other', index: null, source: '', loaded };
    if (entries.some(isStoryEntry)) {
        info.kind = 'story';
    } else if (hasEmbeddedRules(entries, 'characters')) {
        // The entries are at hand here, so which dossiers repeat their person's page is read from the text itself.
        const facts = charactersFactsFromEntries(entries);
        facts.dossierKeepsPage = dossierPagesToKeep(entries);
        // And what each standalone page tells besides, sent beside the dossier that takes its place.
        facts.dossierPageExtras = dossierPageExtras(entries);
        Object.assign(info, { kind: 'characters', source: 'rules on the entries', index: buildCharacterIndex(facts) });
    } else if (hasEmbeddedRules(entries, 'world')) {
        Object.assign(info, { kind: 'world', source: 'rules on the entries', index: buildWorldIndex(worldFactsFromEntries(entries)) });
    } else if (shipped.characters && isCharactersBook(shipped.characters, entries)) {
        Object.assign(info, { kind: 'characters', source: 'shipped rule table', index: shipped.characters });
    } else if (shipped.world && isWorldBook(shipped.world, entries)) {
        Object.assign(info, { kind: 'world', source: 'shipped rule table', index: shipped.world });
    }
    if (info.kind === 'characters') {
        // The long records are read once, so that single sections of them can be sent (see characters.js).
        try {
            const started = performance.now();
            const records = addRecordInfo(info.index, entries);
            console.log(LOG, `read ${records.long.size} long records of "${world}" in ${Math.round(performance.now() - started)} ms`);
        } catch (error) {
            console.error(LOG, 'could not read the long records; no sections of them will be sent', error);
        }
        // The book's own tables of the state each person starts a period in.
        try {
            const starts = addStartingStates(info.index, entries);
            console.log(LOG, `read the starting states of ${starts.people} people from "${world}"`);
        } catch (error) {
            console.error(LOG, 'could not read the tables of starting states; the entries\' own periods decide', error);
        }
    }
    bookInfo.set(world, info);
    if (info.index) console.log(LOG, `"${world}" is the ${info.kind} book (${info.source})`);
    return info;
}

/** The visible messages the next reply is based on, oldest first. */
function currentMessages() {
    const fresh = generation && Date.now() - generation.at < FRESH_MS;
    if (fresh && generation.core) return generation.core;
    let messages = (ctx().chat ?? []).filter(m => m && !m.is_system).map(m => ({ mes: String(m.mes ?? ''), is_user: !!m.is_user }));
    // On a swipe the reply being replaced is still in the chat; it must not describe the scene to itself.
    if (fresh && generation.type === 'swipe' && messages.length && !messages[messages.length - 1].is_user) messages = messages.slice(0, -1);
    return messages;
}

/**
 * Every message of the chat, hidden ones included: where the story has been, as opposed to what is being read
 * for the next reply. Used to see how far the bot has taken the story in the current era.
 */
function wholeChat() {
    let messages = (ctx().chat ?? []).filter(m => m && typeof m === 'object');
    const fresh = generation && Date.now() - generation.at < FRESH_MS;
    // On a swipe the reply being replaced does not count: it is about to be discarded.
    if (fresh && generation.type === 'swipe' && messages.length && !messages[messages.length - 1].is_user) messages = messages.slice(0, -1);
    return messages;
}

/** SillyTavern's own lorebook module, for the additional lorebooks of a character, which getContext() does not show. */
let worldInfo = null;
import(new URL('../../../world-info.js', import.meta.url).href).then(m => { worldInfo = m; }, () => {});

/** How many messages at the start and at the end of a chat are looked at for any sign of this world. */
const SIGN_FIRST = 6;
const SIGN_LAST = 12;
/** In so many messages of the rest any sign will do: one "Hawks" in a long chat says nothing, a story full of first names does. */
const SIGN_MIDDLE = 3;
/** The name SillyTavern files a character under, for its own author's note and its additional lorebooks. */
const fileOf = card => String(card?.avatar ?? '').replace(/\.[^/.]+$/, '');
/** The open character's card, or everyone's in the open group; empty in a chat with no character, null when they cannot be found. */
function openCards() {
    const c = ctx();
    const group = c.groupId ? (c.groups ?? []).find(g => String(g.id) === String(c.groupId)) : null;
    if (c.groupId && !group) return null;
    if (!group && 'characterId' in c && (c.characterId === undefined || c.characterId === null)) return [];
    const open = group ? (c.characters ?? []).filter(x => (group.members ?? []).includes(x?.avatar)) : [c.characters?.[c.characterId]];
    return open.length ? open : null;
}

/** The text of the open cards; null when one of them cannot be read in full. */
function cardText() {
    const open = openCards();
    if (!open || open.some(card => !card || card.shallow)) return null;
    const parts = [];
    for (const card of open) {
        const d = card.data ?? {};
        parts.push(card.name, card.description, card.personality, card.scenario, card.first_mes, card.mes_example, ...(Array.isArray(card.tags) ? card.tags : []),
            d.system_prompt, d.post_history_instructions, d.creator_notes, d.extensions?.depth_prompt?.prompt, ...(d.alternate_greetings ?? []).slice(0, 6));
    }
    return parts.filter(x => typeof x === 'string').join('\n');
}

/**
 * Whether one of the MHA books is linked to the open character, chat or persona. SillyTavern hands over a book that is
 * also switched on for all chats as one of those only, so the links themselves are read here.
 */
function isLinked(worlds) {
    const c = ctx();
    const cards = (openCards() ?? []).filter(Boolean);
    const more = (worldInfo?.world_info?.charLore ?? []).filter(x => cards.some(card => fileOf(card) === x?.name)).flatMap(x => x.extraBooks ?? []);
    const links = [...cards.map(card => card.data?.extensions?.world), ...more, c.chatMetadata?.world_info, c.powerUserSettings?.persona_description_lorebook].filter(x => typeof x === 'string' && x);
    return links.some(name => [...worlds.story, ...worlds.characters, ...worlds.world].includes(name));
}

/**
 * Texts that go with the open chat but are long or made for many chats, so only clear signs count in them: the main
 * prompt, a character's own author's note, and the lorebook inside a card.
 */
function standingTexts() {
    const c = ctx();
    const out = [c.powerUserSettings?.sysprompt?.enabled ? c.powerUserSettings.sysprompt.content : '', c.chatCompletionSettings?.prompts?.find(p => p?.identifier === 'main')?.content];
    for (const card of openCards() ?? []) {
        const book = card?.data?.character_book;
        out.push(c.extensionSettings?.note?.chara?.find(n => n?.useChara && n.name === fileOf(card))?.prompt, book?.name, ...Object.values(book?.entries ?? {}).map(e => e?.content));
    }
    return out.filter(x => typeof x === 'string' && x);
}

/**
 * Whether the open chat is a story of this world. The books are usually switched on for all chats at once, and a bot
 * from somewhere else has no use for them: neither for the pages that are always on, nor for the note asking whom the
 * player plays. Anything that points to this world is enough, and so is anything that cannot be read or judged: leaving
 * a story of this world without its books would be far worse than a few pages too many in another.
 * @returns {boolean|'unsure'} 'unsure' when nothing points here but too little has been said to tell: the books stay in
 */
function isThisWorld(worlds, era, prefs, dossiers) {
    // Attached to the character, the chat or the persona, rather than switched on for everything.
    if (era || worlds.attached || prefs.facts.length || prefs.pins.length || prefs.branches.length || dossiers.length || isLinked(worlds)) return true;
    const card = cardText();
    if (card === null) return true;
    const p = persona();
    const meta = ctx().chatMetadata ?? {};
    const chat = wholeChat();
    const long = chat.length > SIGN_FIRST + SIGN_LAST;
    const near = long ? [...chat.slice(0, SIGN_FIRST), ...chat.slice(-SIGN_LAST)] : chat;
    // The author's note, and what SillyTavern sends for this chat in place of the card's own fields.
    const texts = [card, p.name, p.text, meta.note_prompt, meta.scenario, meta.system_prompt, meta.mes_example, ...near.map(m => m.mes)].filter(x => typeof x === 'string' && x);
    if (showsThisWorld(texts.join('\n'))) return true;
    const said = near.map(m => String(m.mes ?? ''));
    // The player's language goes by what they write. A persona without English words may be a mere list ("Pirate. Eyepatch. Rum."),
    // so that alone says something only as long as they have hardly said a word.
    const own = near.filter(m => m.is_user).map(m => m.mes ?? '').join('\n');
    if ([card, said.join('\n'), own].some(x => isNotEnglish(x)) || [own, p.text].some(x => isNotEnglish(x, true)) || (isFewWords(own) && isNotEnglish(`${p.text ?? ''}\n${own}`))) return true;
    let some = 0;
    if (long && chat.slice(SIGN_FIRST, -SIGN_LAST).some(m => showsThisWorld(m.mes, true) || (showsThisWorld(m.mes) && ++some === SIGN_MIDDLE))) return true;
    if (standingTexts().some(x => showsThisWorld(x, true))) return true;
    const rules = bookInfo.get(worlds.characters[0])?.index ?? shipped.characters;
    // A card that is one of these people: "Toga", or a name of the book on a card that speaks of heroes or villains.
    const names = (openCards() ?? []).map(x => String(x?.name ?? '').trim());
    if (names.some(x => /^(?:Toga|Twice|Stain|Overhaul|Eri)\b/.test(x) || (!x.includes(' ') && rules?.byName?.has(normalizeName(x)) && /\b(?:hero(?:es)?|villains?)\b/i.test(card)))) return true;
    if (texts.some(x => namesSomeone(rules, x)) || worlds.ownLore?.()) return true;
    return isTooLittle([card, ...chat.map(m => String(m.mes ?? ''))]) ? 'unsure' : false;
}

/** "I ask Aizawa if there is a Team-Up Mission for us": the one who is asked is not the one who is to go along. */
const RE_ASKED_OF = /\b(?:ask(?:s|ed|ing)?|tell(?:s|ing)?|told|(?:say|says|said|turn|turns|turned|walk|walks|walked|go|goes|went|talk|talks) (?:up )?to|(?:look|looks|looked|nod|nods|nodded) (?:at|to))\s+(?:Mr\.?\s+|Ms\.?\s+)?[A-Z][\w'’-]*(?:[ -](?:sensei|san|kun|[A-Z][\w'’-]*))*/g;
/**
 * Who is to be in the side story the player asks for: those named in that sentence, and the character the player plays.
 * @returns {{names: string[], weight: number}[]} Each with all of their names
 */
function sideCompany(people, text, kin, played) {
    if (!people?.byName) return [];
    const withNames = (name, weight) => ({ names: [...new Set([name, ...(people.byName.get(normalizeName(name)) ?? []).flatMap(e => e.names)])], weight });
    const asked = String(text ?? '').split(/(?<=[.!?])\s+|\n+/).filter(s => kin.some(k => s.toLowerCase().includes(k))).join('\n').replace(RE_ASKED_OF, ' ');
    return [...findMentions(people, asked).map(n => withNames(n, 2)), ...(played?.name ? [withNames(played.name, 1)] : [])];
}

/**
 * Decides what fits the current moment in each MHA book.
 * @param {{story: string[], characters: string[], world: string[], attached?: boolean}} worlds Names of the active books of each kind
 */
function decide(worlds) {
    const cfg = settings();
    const started = performance.now();
    const prefs = chatPrefs();
    // Who is of the other sex here, or goes by another name. The chat calls them by that name and the books do not, so
    // everything below reads it with the name of the books.
    const people = bookInfo.get(worlds.characters[0])?.index ?? shipped.characters;
    const recast = whoIsRecast(people, prefs);
    const asCanon = recast.names ? m => (m ? { ...m, mes: recast.names(m.mes), ...(m.name ? { name: recast.names(m.name) } : {}) } : m) : null;
    let heard = null;
    const chat = () => (asCanon ? heard ??= wholeChat().map(asCanon) : wholeChat());
    const me = asCanon ? { name: recast.names(persona().name), text: recast.names(persona().text) } : persona();
    // The reply that ends a flashback is written in the present again: read the chat as it stood before it.
    const read = asCanon ? currentMessages().map(asCanon) : currentMessages();
    const backNow = cfg.enabled && cfg.sceneMenu && !normalizeEra(prefs.eraOverride) ? afterFlashback(read) : null;
    const messages = backNow ?? read;
    const state = readState(messages, { readDepth: cfg.readDepth });
    if (backNow) state.eraSource = 'return from flashback';
    let era = normalizeEra(prefs.eraOverride) ?? state.era;
    // The years long before the story are periods of their own. The bot hears of them when the moment calls for
    // it, and a story with no period yet starts in the one the player's message describes.
    const storyBook = cfg.enabled && cfg.sceneMenu ? indexCache.get(worlds.story[0])?.index : null;
    // A memory of those years comes along as one scene, while the story stays where it is.
    const before = messages.slice(0, -1).filter(m => m.is_user).pop()?.mes ?? '';
    const memory = storyBook ? memoryScene(storyBook, era, state, before) : null;
    let earlier = storyBook ? earlierYears(storyBook, era, state, chat().filter(m => m && !m.is_user).length, memory) : null;
    // A period guessed from "I was a child" and an everyday name says nothing about the world the chat is set in.
    const settled = era ?? (earlier?.sure ? earlier.guess : null);
    const here = isThisWorld(worlds, settled, prefs, dossierAsk);
    // Nor does it as long as nothing at all has pointed to this one.
    if (here !== true) earlier = null;
    if (!era && earlier?.guess) {
        era = state.era = earlier.guess;
        state.eraSource = 'your message';
        earlier = earlierYears(storyBook, era, state);
    }
    // A chat from another world, with the books switched on for every chat: nothing of them goes along.
    if (!here) return {
        at: Date.now(), ms: performance.now() - started, otherWorld: true, worlds, sources: {},
        storyOn: !!cfg.enabled, charactersOn: !!cfg.routeCharacters, worldOn: !!cfg.routeWorld,
        books: [], characters: [], atlas: [], present: [],
        fronts: null, earlier: null, backTo: null, tracker: null, removed: null, changed: null, player: null, on: new Set(), whatIfs: [], swaps: [], swapNote: '',
        state: { era: null, eraSource: state.eraSource, sceneTitle: '', beat: '', location: '', cast: [] },
        duplicateBooks: false,
    };
    // A scene tracker in the bot's replies, when the chat has one, says who else is physically there.
    // Whether they also get entries is a setting; who is physically there is read either way.
    const tracker = readTracker(backNow ?? chat());
    // What has come up in this story so far, for releasing a backstory that would otherwise give a secret away:
    // the messages of the whole chat, read only when a backstory is about to be held, and the player's facts.
    const chatTexts = () => chat().map(m => String(m.mes ?? ''));
    const changes = cfg.storyChanges || cfg.playerCharacter || cfg.autoWhatIfs ? readChanges(chat()) : null;
    if (changes) changes.struck = prefs.struck;
    const routed = { ...state, era, changes, persona: me, setup: firstWords(chat()), askedBefore: prefs.asked, dossierRequests: dossierAsk, trackerPresent: cfg.trackerPresence ? tracker.present : [], trackerSeen: tracker.present, chatTexts, facts: prefs.facts ?? [] };
    const rulesOf = world => bookInfo.get(world)?.index ?? null;
    // What-ifs: where this story has left canon for good, from the player's choices and from what the chat shows.
    const whatIfs = cfg.autoWhatIfs ? whatIfsNow(people, routed, prefs)
        : new Map([...prefs.branches.map(id => [id, 'you']), ...(state.branches ?? []).filter(id => !prefs.off.includes(id) && !prefs.branches.includes(id)).map(id => [id, 'the bot'])]);
    routed.whatIfs = whatIfs;
    const on = new Set(whatIfs.keys());

    const books = [];
    if (cfg.enabled) {
        const seenIds = new Set();
        for (const world of worlds.story) {
            const cached = indexCache.get(world);
            if (!cached) continue;
            // How far the bot has taken the story in this era, so that scenes from well past it stay out (when
            // that setting is on) and the menu can tell when the era is ending.
            const progress = cfg.sceneMenu ? readProgress(chat(), era) : null;
            const companyFor = kin => sideCompany(people, state.userText, kin, cfg.playerCharacter ? whoIsPlayed(people, changes?.players, me, routed.setup) : null);
            const result = select(storyView(cached.index, on), state, cfg, { ...prefs, active: [...on], progress, companyFor });
            if (result.menu?.text) result.menu.text = recast.say(result.menu.text);
            if (memory && cached.index === storyBook && !result.picks.some(p => p.uid === memory.doc.uid)) {
                const { uid, id, era: from, kind, title, chapterTitle, chapter, position, chars } = memory.doc;
                result.picks.push({ uid, id, era: from, kind, title, chapterTitle, chapter, position, chars: chars + MEMORY_NOTE.length + 1, reason: 'a memory in your message', score: memory.score, memory: true });
            }
            // Two copies of the story book active at once would inject every scene twice: the first book wins.
            result.picks = result.picks.filter(p => !seenIds.has(p.id));
            for (const p of result.picks) seenIds.add(p.id);
            books.push({ world, result, total: cached.count });
        }
    }

    // Who is in the scene is worked out even when character routing is off: the world book needs it for Quirks.
    const castRules = rulesOf(worlds.characters[0]) ?? shipped.characters;
    const cast = castRules ? selectCharacters(castRules, routed, cfg) : null;
    const characters = [];
    if (cfg.routeCharacters) {
        const seen = new Set();
        worlds.characters.forEach((world, i) => {
            const rules = rulesOf(world);
            if (!rules) return;
            const result = i === 0 ? { ...cast } : selectCharacters(rules, routed, cfg);
            // A second copy of the characters book would repeat everyone: the first book wins.
            if (i > 0) result.picks = [];
            for (const p of result.picks) seen.add(p.uid);
            if (result.stateMenuText) result.stateMenuText = result.stateMenuText.split('\n').map(line => recast.say(line, /^([^:[]{2,60}?)(?: \([^)]*\))?:/.exec(line)?.[1])).join('\n');
            characters.push({ world, result });
        });
    }

    const atlas = [];
    if (cfg.routeWorld) {
        worlds.world.forEach((world, i) => {
            const rules = rulesOf(world);
            if (!rules) return;
            const eraIdx = era ? rules.eraIndex.get(era) : undefined;
            const result = selectWorld(worldView(rules, on), routed, cfg, { presentPeople: cast?.presentPeople ?? [], places: placeCache.get(world)?.index });
            const situations = situationCache.get(world)?.index;
            if (result.active && situations && cfg.maxSituations > 0) {
                const matching = rankScenes(situations, SITUATION_ERA, state, { ...cfg, neighbourEras: false })
                    .filter(x => x.passes && x.combined >= SITUATION_MIN_SCORE && allowed(rules.byUid.get(x.doc.uid).whatIf, on) && ((rules.byUid.get(x.doc.uid).def >> BigInt(eraIdx)) & 1n) === 1n);
                // The chapter guard covers moment notes too: a note that belongs to a chapter the story has not
                // reached stays out, as a story scene would. Notes with no known chapter are not affected.
                const progress = cfg.holdAhead ? books.find(b => b.result?.progress)?.result.progress : null;
                const tooFar = x => { const ch = rules.byUid.get(x.doc.uid).chapters?.[era]; return !!progress && ch !== undefined && ch > progress.limit; };
                if (progress) progress.heldNotes = matching.slice(0, cfg.maxSituations).filter(tooFar).length;
                const fits = matching.filter(x => !tooFar(x)).slice(0, cfg.maxSituations);
                for (const x of fits) {
                    result.picks.push({ uid: x.doc.uid, title: x.doc.title, chars: x.doc.chars, reason: 'matches the moment', score: x.combined, hits: x.hits.map(t => situations.labels.get(t) ?? t) });
                }
            }
            if (i > 0) result.picks = [];
            atlas.push({ world, result });
        });
    }

    // What is happening on the other fronts of a battle at this moment, for the fronts the player is not on. Who is
    // on a front is read from the Cast line (and a scene tracker) only: someone the reply merely mentions, a far-off
    // blast of Dabi's fire for one, is not with the player.
    const present = (tracker.used ? cast?.physical : cast?.around) ?? [];
    const timetables = cfg.enabled && cfg.otherFronts ? indexCache.get(worlds.story[0])?.index?.timetables : null;
    const fronts = timetables?.size ? frontsNow(timetables, sceneTrail(chat()), era, new Set(cast?.physical ?? []), cfg, on) : null;
    if (fronts?.text) fronts.text = recast.say(fronts.text);
    // The note on who is of the other sex goes into detail for people who are in the scene or spoken of.
    const about = new Set(cast?.around ?? []), lately = `${state.userText ?? ''}\n${state.botText ?? ''}`;
    const isHere = s => s.names.some(n => about.has(normalizeName(n)) || lately.includes(n));

    return {
        unsure: here === 'unsure',
        at: Date.now(),
        ms: performance.now() - started,
        fronts,
        earlier,
        // The period a flashback has just been left for, which the bot's own last replies do not carry.
        backTo: backNow && era ? era : null,
        worlds,
        sources: Object.fromEntries([...worlds.characters, ...worlds.world].map(w => [w, bookInfo.get(w)?.source ?? ''])),
        storyOn: !!cfg.enabled,
        charactersOn: !!cfg.routeCharacters,
        worldOn: !!cfg.routeWorld,
        books, characters, atlas,
        // Every name of everyone in the scene, for telling which loaded scenes take place elsewhere.
        present,
        tracker: tracker.used ? tracker.present.length : null,
        removed: null,
        changed: cast ? { list: cast.changes ?? [], text: cast.changesText ?? '' } : null,
        // The what-ifs that hold, each with what switched it on, and who is of the other sex or goes by another name.
        on, whatIfs: [...whatIfs],
        asked: cast?.asked ?? [],
        swaps: recast.swaps,
        swapNote: formatSwaps(recast.swaps, isHere, era),
        player: cast?.player ? { ...cast.player, note: cast.playerText } : null,
        state: { era: state.era, eraSource: state.eraSource, sceneTitle: state.sceneTitle, beat: state.beat, location: state.location, cast: state.cast, time: state.time, affiliation: state.affiliation },
        duplicateBooks: worlds.story.length > 1 || worlds.characters.length > 1 || worlds.world.length > 1,
    };
}

/** What the player opened the chat with. */
const firstWords = messages => messages.filter(m => m?.is_user).slice(0, 2).map(m => String(m.mes ?? '').slice(0, 6000)).join('\n');

/**
 * Who is of the other sex in this chat, or goes by another name (see recast.js).
 * @returns {{swaps: object[], names: ((text: string) => string)|null, say: (text: string, owner?: string) => string}} `names`
 *   puts the names of the books back into what the chat says, `say` turns a text of the books into this story's
 */
function whoIsRecast(people, prefs) {
    const none = { swaps: [], names: null, say: text => text };
    if (!people?.byName || !people.eras) return none;
    try {
        const cfg = settings();
        const raw = readChanges(wholeChat());
        const p = persona(), setup = firstWords(wholeChat());
        const played = cfg.playerCharacter ? whoIsPlayed(people, raw.players, p, setup) : null;
        const swaps = swapsNow(people, { set: parseSwaps(swapLines(prefs)), off: prefs.swapsOff, facts: prefs.facts, persona: p, setup, played, notes: [...raw.players, ...raw.notes] });
        if (!swaps.length) return none;
        const table = peopleTable(people);
        return { swaps, names: canonNames(swaps, table), say: (text, owner) => recastText(text, swaps, table, { kind: owner ? 'characters' : 'story', owners: owner ? pageOwners(table, [owner]) : undefined }, wordTables) };
    } catch (error) {
        console.error(LOG, 'could not work out who is of the other sex here', error);
        return none;
    }
}

/** The player's persona as SillyTavern sends it: a description set to go nowhere is one the bot has not read. */
function persona() {
    const c = ctx();
    const p = c.powerUserSettings;
    return { name: String(c.name1 ?? ''), text: p && Number(p.persona_description_position) !== 9 ? String(p.persona_description ?? '') : '' };
}

/** Recomputes the status panel from what is already loaded, without touching SillyTavern's lorebook loading. */
function preview() {
    // Another chat has been opened since: it can have other books, so it needs a real rescan too.
    if (lastDecision?.stale) return false;
    const worlds = lastDecision?.worlds;
    if (!worlds || !(worlds.story.length + worlds.characters.length + worlds.world.length)) return false;
    // A book that was just switched on but has not been indexed yet needs a real rescan.
    const cfg = settings();
    if (cfg.enabled && worlds.story.some(w => !indexCache.has(w))) return false;
    if (cfg.routeWorld && worlds.world.some(w => !situationCache.has(w))) return false;
    lastDecision = decide(worlds);
    lastDecision.later = countLater(lastDecision, cfg);
    markElsewhere(lastDecision, cfg);
    applyMenu(lastDecision);
    renderStatus();
    renderChatControls();
    return true;
}

/** Marks a chosen entry as always on for this scan. Its regex keys are dropped so nothing evaluates or copies them. */
function switchOn(entry, pastBudget = true) {
    entry.constant = true;
    entry.selective = false;
    entry.key = [];
    entry.keysecondary = [];
    entry.useProbability = false;
    entry.group = '';
    // SillyTavern leaves out whatever comes after its lorebook budget is full, without a word. What was chosen for
    // this reply is meant to load whole, so it is marked to load regardless of that budget.
    if (pastBudget) entry.ignoreBudget = true;
}

/** An entry with no mark of its own, such as the characters book's always-on page, says in its title that it is one of these ("MHA — ...", or a period's code). */
const SAYS_MHA = /^\s*MHA(?: Story)?\s*[—–-]|\bMHA-(?:FILM-|VIG-(?:FB-)?)?\d\d(?!\d)/;
/** Whether an entry of one of these books is a page of theirs. A player's own entries, merged into the same lorebook, are not. */
const isOurs = (e, rules) => isStoryEntry(e) || !!e.extensions?.mha_router || !!e.extensions?.mha_atlas || (!!rules && rules.byUid.get(e.uid)?.comment === e.comment) || SAYS_MHA.test(e.comment ?? '');

/**
 * Takes the MHA entries out of a scan for a chat from another world. A lorebook that holds other things as well (several
 * books merged into one) keeps those. Only books whose routing is switched on are touched.
 * @returns {{story: number, characters: number, world: number}} How many were taken out
 */
function takeOut(allLists, worlds, cfg) {
    const removed = { story: 0, characters: 0, world: 0 };
    const kinds = [...(cfg.enabled ? ['story'] : []), ...(cfg.routeCharacters ? ['characters'] : []), ...(cfg.routeWorld ? ['world'] : [])];
    const out = new Map();
    for (const kind of kinds) for (const world of worlds[kind]) {
        const rules = bookInfo.get(world)?.index;
        out.set(world, { kind, ours: e => isOurs(e, rules) });
    }
    for (const list of allLists) {
        let write = 0;
        for (const e of [...list]) {
            const from = out.get(e?.world);
            if (from?.ours(e)) removed[from.kind]++;
            else list[write++] = e;
        }
        list.length = write;
    }
    return removed;
}

/** Name of the scene menu among SillyTavern's extension prompts. */
const MENU_KEY = 'mha_story_router_menu';

/** Hands the scene menu to SillyTavern as a note inside the chat history, or removes it when there is none. */
function applyMenu(decision) {
    const cfg = settings();
    const menu = cfg.enabled && cfg.sceneMenu ? decision?.books?.[0]?.result?.menu : null;
    // The state menu rides in the same note: one list of scenes, one list of the states people can move to.
    const states = cfg.routeCharacters && cfg.stateMenu ? decision?.characters?.[0]?.result?.stateMenuText : '';
    // The player's facts of this story go out with every reply, whether or not the scene menu is in use.
    const facts = decision ? formatFacts(chatPrefs().facts) : '';
    if (decision) decision.facts = facts ? { lines: chatPrefs().facts.length, chars: facts.length } : null;
    // What is happening on the other fronts of a battle goes before the menu, whose instructions stay last.
    const fronts = cfg.enabled && cfg.otherFronts ? decision?.fronts?.text : '';
    const earlier = cfg.enabled && cfg.sceneMenu ? decision?.earlier?.text : '';
    const back = cfg.enabled && cfg.sceneMenu && decision?.backTo ? `[The flashback is over and the scene is back in ${decision.backTo}: write that code in the HUD's Scene line and in the MHA_CURRENT comment again, with the people and the states of the present.]` : '';
    // What the story has changed about people, whether or not character routing is on.
    const changed = cfg.enabled && cfg.storyChanges ? decision?.changed?.text : '';
    // Whom the player plays: the question, or their own version of a canon person.
    const played = cfg.enabled && cfg.playerCharacter ? decision?.player?.note : '';
    // Who is of the other sex here goes with every reply, right after the player's facts. The other notes call them by their
    // new name; the facts are the player's own words and stay as they are.
    const pairs = (decision?.swaps ?? []).flatMap(s => s.rename);
    const named = [played, changed, fronts, earlier, back, menu?.text, states].map(x => (x && pairs.length ? renameIn(x, pairs) : x));
    const parts = [facts, decision?.swapNote, ...named].filter(Boolean);
    if (decision?.unsure && parts.length) parts.unshift(NOT_SURE_NOTE);
    const text = parts.join('\n');
    try {
        const c = ctx();
        if (text && typeof c.setExtensionPrompt === 'function') {
            // Position 1 is "in chat" and role 0 is "system". The note is not scanned for lorebook keys.
            c.setExtensionPrompt(MENU_KEY, text, 1, Math.max(0, Math.round(Number(cfg.menuDepth)) || 0), false, 0);
        } else if (c.extensionPrompts && MENU_KEY in c.extensionPrompts) {
            delete c.extensionPrompts[MENU_KEY];
        }
        if (decision) decision.menuShown = !!text && typeof c.setExtensionPrompt === 'function';
    } catch (error) {
        console.error(LOG, 'could not set the scene menu', error);
    }
}

function onEntriesLoaded(lists) {
    const cfg = settings();
    const allLists = [lists?.globalLore, lists?.characterLore, lists?.chatLore, lists?.personaLore].filter(Array.isArray);

    const byWorld = new Map();
    for (const list of allLists) {
        for (const e of list) {
            if (!e || typeof e !== 'object') continue;
            if (!byWorld.has(e.world)) byWorld.set(e.world, []);
            byWorld.get(e.world).push(e);
        }
    }
    const worlds = { story: [], characters: [], world: [], attached: false };
    for (const [world, entries] of byWorld) {
        const { kind } = classify(world, entries);
        if (Array.isArray(worlds[kind])) worlds[kind].push(world);
    }
    // A book linked to the character, the chat or the persona is meant for this chat, whatever the chat shows.
    const linked = new Set([lists?.characterLore, lists?.chatLore, lists?.personaLore].filter(Array.isArray).flat().map(e => e?.world));
    worlds.attached = [...worlds.story, ...worlds.characters, ...worlds.world].some(w => linked.has(w));
    // A lorebook of the player's own that is linked to the character, the chat or the persona may say it. Read only when nothing else has.
    worlds.ownLore = () => [lists?.characterLore, lists?.chatLore, lists?.personaLore].filter(Array.isArray).flat().some(e => !e?.disable && showsThisWorld(`${e?.world}\n${e?.comment}\n${e?.content}`, true));

    if (cfg.enabled) for (const world of worlds.story) getIndex(world, byWorld.get(world).filter(isStoryEntry));
    if (cfg.routeWorld) {
        for (const world of worlds.world) {
            getSituationIndex(world, byWorld.get(world));
            getPlaceIndex(world, byWorld.get(world));
        }
    }
    // Remember the full text of the dated entries, world and characters, before anything is cut from the copies below.
    for (const world of [...worlds.world, ...worlds.characters]) {
        datedText.set(world, new Map(byWorld.get(world).filter(e => e.extensions?.mha_router?.dated === true).map(e => [e.uid, String(e.content ?? '')])));
    }
    const decision = decide(worlds);
    if (decision.otherWorld) {
        lastDecision = { ...decision, removed: takeOut(allLists, worlds, cfg), later: countLater(decision, cfg) };
        applyMenu(lastDecision);
        renderStatus();
        renderChatControls();
        return;
    }

    // Who each chosen scene is about, so that scenes about other people somewhere else can be marked as such.
    const castRules = bookInfo.get(worlds.characters[0])?.index ?? shipped.characters;
    if (castRules && cfg.markElsewhere) {
        for (const { world, result } of decision.books) {
            const wanted = new Set(result.picks.filter(p => p.era).map(p => p.uid));
            for (const e of byWorld.get(world) ?? []) {
                const key = `${world}.${e.uid}`;
                if (wanted.has(e.uid) && !scenePeople.has(key)) scenePeople.set(key, [...new Set(findMentions(castRules, String(e.content ?? ''), true).map(normalizeName))]);
            }
        }
    }
    markElsewhere(decision, cfg);

    // Story: chosen entries stay, reference pages keep their own keys, the rest leave the scan.
    const storyKeep = new Map();
    const storyNative = new Set();
    for (const { world, result } of decision.books) {
        for (const p of result.picks) storyKeep.set(`${world}.${p.uid}`, p);
        for (const doc of indexCache.get(world).index.special.reference) storyNative.add(`${world}.${doc.uid}`);
    }
    const sceneRank = new Map();
    [...storyKeep.entries()].filter(([, p]) => p.era && p.kind !== 'overview').forEach(([key], i) => sceneRank.set(key, i));
    const storyRouted = new Set(decision.books.map(b => b.world));

    // Characters and world: only entries their rules cover are routed, and only once the era is known.
    const tableKeep = new Map();
    for (const { world, result } of decision.characters) {
        const rules = bookInfo.get(world).index;
        // A dossier has no rule of its own (it is never chosen by era), so it is covered only when it was picked.
        const picks = new Map(result.picks.map(p => [p.uid, p]));
        if (result.active) tableKeep.set(world, { picks, rules, covers: e => { const rule = rules.byUid.get(e.uid); return rule?.comment === e.comment && (rules.routable.has(e.uid) || picks.has(e.uid) || !!rule.whatIf?.when.length); }, whatIfOf: e => rules.byUid.get(e.uid)?.whatIf, counter: 'characters' });
    }
    for (const { world, result } of decision.atlas) {
        const rules = bookInfo.get(world).index;
        if (result.active) tableKeep.set(world, { picks: new Map(result.picks.map(p => [p.uid, p])), covers: e => rules.byUid.get(e.uid)?.comment === e.comment, whatIfOf: () => null, counter: 'world' });
    }

    const removed = { story: 0, characters: 0, world: 0 };
    // Entries written for several periods ("dated" in their rule: world entries, and character portraits) lose
    // what is dated later than now. The entries in these lists are SillyTavern's copies for this scan, so the
    // lorebook itself stays as it is.
    const period = cfg.hideLater ? periodNumber(decision.state?.era) : null;
    const later = countLater(decision, cfg);
    // Every page reads as this story has it: the what-ifs that hold, then who is of the other sex or has another name.
    const table = decision.swaps.length ? peopleTable(castRules) : null;
    const who = JSON.stringify(decision.swaps.map(s => [s.id, s.to, s.rename]));
    if (turned.who !== who || turned.table !== table) turned = { who, table, pages: new Map() };
    const asHere = (e, text, edited = false) => {
        const out = edited ? text : applyEdits(text, (e.extensions?.mha_story || e.extensions?.mha_router)?.edits, decision.on);
        if (!table) return out;
        const kind = isStoryEntry(e) ? 'story' : e.extensions?.mha_router?.book === 'world' ? 'world' : 'characters';
        const label = String(e.comment ?? '').split(/\s+[—–]\s+/)[0];
        const owners = kind === 'characters' ? [label, ...label.split(/\s+\/\s+/)] : kind === 'world' ? bookInfo.get(e.world)?.index?.byUid.get(e.uid)?.owners ?? [] : [];
        // The same pages go out reply after reply, so what was made of them is kept.
        const key = `${e.world}.${e.uid}`, kept = turned.pages.get(key);
        if (kept?.from === out) return kept.text;
        const ids = pageOwners(table, owners);
        const read = recastText(out, decision.swaps, table, { kind, owners: ids.size > 2 ? undefined : ids, ownerSex: ids.size === 1 ? table.get(normalizeName(label))?.sex : '' }, wordTables);
        if (turned.pages.size >= 600) turned.pages.clear();
        turned.pages.set(key, { from: out, text: read });
        return read;
    };
    // A page a routed lorebook keeps always on by itself (its continuity page) is needed as much as what was chosen:
    // once the chosen entries fill SillyTavern's budget, an unmarked always-on page would be the one left out.
    // One with keys of its own reads as this story has it too, if SillyTavern may find it: its keys are looked for in the
    // latest messages here, because turning all these long pages for every reply would take seconds.
    const latest = ` ${currentMessages().slice(-20).map(m => m.mes).join('\n')}\n${persona().text} `, latestLow = latest.toLowerCase();
    const mayFire = e => e.constant || (e.key ?? []).some(k => {
        const re = /^\/(.+)\/([a-z]*)$/s.exec(String(k));
        if (!re) return latestLow.includes(String(k).toLowerCase());
        try { return new RegExp(re[1], re[2].replace(/[gy]/g, '')).test(latest); } catch { return true; }
    });
    // What the player has written in a lorebook of their own already says it their way, and stays as it is.
    const mhaBooks = new Set([...worlds.story, ...worlds.characters, ...worlds.world]);
    const alwaysOn = e => { if ((decision.on.size || table) && e?.content && !e.disable && mhaBooks.has(e.world) && isOurs(e, bookInfo.get(e.world)?.index) && mayFire(e)) e.content = asHere(e, e.content); if (cfg.pastBudget !== false && e?.constant && !e.disable && (storyRouted.has(e.world) || tableKeep.has(e.world))) e.ignoreBudget = true; };
    for (const list of allLists) {
        let write = 0;
        for (let read = 0; read < list.length; read++) {
            const e = list[read];
            const world = e?.world;
            if (storyRouted.has(world) && isStoryEntry(e)) {
                const key = `${world}.${e.uid}`;
                const pick = storyKeep.get(key);
                // A reference page that was not chosen keeps its own keys.
                if (storyNative.has(key) && !pick) {
                    if (mayFire(e)) e.content = asHere(e, e.content);
                    list[write++] = e;
                    continue;
                }
                if (!pick || e.disable) {
                    if (pick) pick.skipped = 'disabled in the lorebook';
                    removed.story++;
                    continue;
                }
                switchOn(e, cfg.pastBudget !== false);
                // (The text of a page cut to fit the moment has its what-ifs in already, see storyView.)
                e.content = asHere(e, pick.text ?? e.content, !!pick.text);
                // These are SillyTavern's copies for this scan, so the lorebook itself stays as it is. The page on
                // who knows what goes out cut to the secrets in play and to this period; a scene that takes place
                // away from the current one gets a line saying so.
                if (pick.text) pick.chars = e.content.length;
                else if (pick.memory) e.content = `${MEMORY_NOTE}\n${e.content}`;
                else if (pick.elsewhere) {
                    e.content = `${ELSEWHERE_NOTE}\n${e.content}`;
                    pick.chars = e.content.length;
                }
                // Later beats sit closer to the chat than earlier ones.
                if (sceneRank.has(key)) e.order = SCENE_BASE_ORDER + sceneRank.get(key) / 100;
                list[write++] = e;
                continue;
            }
            const route = tableKeep.get(world);
            if (route) {
                if (!route.covers(e)) {
                    // One that tells canon's course of somebody whose course is another here stays out as well.
                    if (!allowed(route.whatIfOf(e), decision.on)) {
                        removed[route.counter]++;
                        continue;
                    }
                    alwaysOn(e);
                    list[write++] = e; // no rule for it: keeps its own keys
                    continue;
                }
                const pick = route.picks.get(e.uid);
                if (!pick || e.disable) {
                    if (pick) pick.skipped = 'disabled in the lorebook';
                    removed[route.counter]++;
                    continue;
                }
                // A long record chosen for some of its sections goes out cut down to them. This is SillyTavern's
                // copy for this scan, so the lorebook itself stays as it is.
                if (pick.cut) {
                    // (What a dossier leaves out of its page is read once for all chats, so it is turned afterwards.)
                    const text = pick.cut.besideDossier ? asHere(e, cutRecord(route.rules, e.content, pick.cut)) : cutRecord(route.rules, asHere(e, e.content), pick.cut);
                    if (!text) {
                        pick.skipped = 'nothing of it may go out yet';
                        removed[route.counter]++;
                        continue;
                    }
                    e.content = text;
                    pick.chars = text.length;
                } else {
                    e.content = asHere(e, e.content);
                }
                switchOn(e, cfg.pastBudget !== false);
                // A Quirk page of a later period, for someone who has those powers already in this story.
                if (pick.ahead) {
                    e.content = undatedQuirkPage(e.content);
                    pick.chars = e.content.length;
                    list[write++] = e;
                    continue;
                }
                // Someone held before a turning point of canon (see characters.js) is shown as of then.
                const until = pick.asOf ?? period;
                if (until !== null && e.extensions?.mha_router?.dated === true) {
                    const cut = hideLaterLines(e.content, until);
                    if (cut.hidden) {
                        e.content = cut.text;
                        pick.chars = cut.text.length;
                    }
                }
                list[write++] = e;
                continue;
            }
            alwaysOn(e);
            list[write++] = e;
        }
        list.length = write;
    }

    lastDecision = { ...decision, removed, later };
    // A turning point this chat had long behind it is asked about a few times and no more, so that is counted.
    const late = decision.asked.filter(x => x.late);
    if (late.length && generation && !generation.dryRun && generation.type !== 'quiet' && !generation.counted) {
        generation.counted = true;
        const next = chatPrefs();
        for (const x of late) next.asked[x.key] = (next.asked[x.key] ?? 0) + 1;
        saveChatPrefs(next);
    }
    applyMenu(lastDecision);
    renderStatus();
    renderChatControls();

    if (cfg.notify && generation && !generation.dryRun && !generation.notified && (decision.books.length || decision.characters.length || decision.atlas.length)) {
        generation.notified = true;
        const scenes = decision.books.flatMap(b => b.result.picks).filter(p => p.reason.startsWith('matches') || p.reason.startsWith('chosen') || p.reason === 'pinned' || p.reason === 'next beat' || p.memory);
        const people = decision.characters.flatMap(c => c.result.people ?? []).filter(p => p.entries?.length).map(p => p.label);
        const topics = decision.atlas.flatMap(a => a.result.picks).length;
        const lines = [];
        if (decision.books.length) lines.push(scenes.length ? scenes.map(p => escapeHtml(p.title)).join('<br>') : 'No canon scene matches this moment.');
        if (people.length) lines.push(`<i>${escapeHtml(people.join(', '))}</i>`);
        if (topics) lines.push(`${topics} world ${topics === 1 ? 'entry' : 'entries'}`);
        globalThis.toastr?.info(lines.join('<br>'), `Story router · ${decision.books[0]?.result.era ?? decision.state.era ?? 'no era'}`, { escapeHtml: false, timeOut: 6000 });
    }
}

/** Loads what ships with the extension: the rule tables for the original regex-keyed books, and the word tables. */
async function loadFacts() {
    const load = async (file, build) => {
        const response = await fetch(new URL(`./${file}`, import.meta.url));
        if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
        return build(await response.json());
    };
    try {
        wordTables = await load('shoto-girl.json', x => x);
    } catch (error) {
        console.error(LOG, 'could not load the word table; the general rule stands in', error);
    }
    try {
        shipped.characters = await load('characters.facts.json', buildCharacterIndex);
        console.log(LOG, `character rules loaded: ${shipped.characters.routable.size} of ${shipped.characters.size} entries routable`);
    } catch (error) {
        console.error(LOG, 'could not load the character rule table; an original characters book keeps its own keys', error);
    }
    try {
        shipped.world = await load('world.facts.json', buildWorldIndex);
        console.log(LOG, `world rules loaded: ${shipped.world.size} entries, ${shipped.world.byTerm.size} terms`);
    } catch (error) {
        console.error(LOG, 'could not load the world rule table; an original world book keeps its own keys', error);
    }
}

/** What to tell the player when this tab runs other code than is installed. */
function staleText() {
    return `This tab runs version ${VERSION} of the extension, but version ${installedVersion} is installed. Refresh the page to use it.`;
}

/**
 * Looks at manifest.json on disk, at most once a minute, and says so once when it is a different version from
 * the code running in this tab. A request to the player's own SillyTavern; nothing leaves the machine.
 */
async function checkVersion() {
    const now = Date.now();
    if (now - versionCheckedAt < VERSION_CHECK_MS) return;
    versionCheckedAt = now;
    try {
        const url = new URL('./manifest.json', import.meta.url);
        url.searchParams.set('t', String(now));
        const response = await fetch(url, { cache: 'no-store' });
        if (!response.ok) return;
        const found = String((await response.json())?.version ?? '');
        const was = installedVersion;
        installedVersion = found && found !== VERSION ? found : null;
        if (installedVersion && versionWarned !== installedVersion) {
            versionWarned = installedVersion;
            console.warn(LOG, staleText());
            globalThis.toastr?.warning(staleText(), 'MHA - Helper Bot Extension', { timeOut: 20000, extendedTimeOut: 10000 });
        }
        if (was !== installedVersion) renderStatus();
    } catch {
        // The files could not be read just now: nothing to say, and the next check tries again.
    }
}

// ---------------------------------------------------------------------------------------------------------------
// Settings panel
// ---------------------------------------------------------------------------------------------------------------

function escapeHtml(text) {
    return String(text ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[ch]));
}

const PANEL_HTML = `
<div id="mha_router_panel" class="mha-router">
  <div class="inline-drawer">
    <div class="inline-drawer-toggle inline-drawer-header">
      <b>MHA - Helper Bot Extension <small class="mha-router-dim" title="The version this tab is running. After an update, refresh the page to load the new one.">${VERSION}</small></b>
      <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
    </div>
    <div class="inline-drawer-content">
      <div class="mha-router-row"><div id="mha_router_notebook" class="menu_button menu_button_icon"><i class="fa-solid fa-book-open"></i><span>Open the Hero notebook</span></div></div>
      <small class="mha-router-hint">Everything is in there: the scene, the story map, the characters and all settings. The book button beside the message box opens it too.</small>
      <details id="mha_router_old">
      <summary>The plain settings panel</summary>
      <div id="mha_router_plain">
      <label class="checkbox_label" for="mha_router_enabled">
        <input id="mha_router_enabled" type="checkbox">
        <span>Route the story lorebook</span>
      </label>
      <small class="mha-router-hint">Picks scene entries from the HUD's era and what is happening, instead of the book's own keys.</small>

      <div class="mha-router-grid">
        <label for="mha_router_sensitivity">Matching</label>
        <select id="mha_router_sensitivity" class="text_pole">
          <option value="strict">Strict — only very clear matches</option>
          <option value="balanced">Balanced — fewer scenes, fewer misses</option>
          <option value="high">High success — recommended</option>
          <option value="loose">Loose — most scenes, some off-topic</option>
        </select>
        <label for="mha_router_max">Scenes per turn</label>
        <input id="mha_router_max" class="text_pole" type="number" min="0" max="12" step="1">
        <label for="mha_router_depth">Messages to read</label>
        <input id="mha_router_depth" class="text_pole" type="number" min="1" max="10" step="1">
        <label for="mha_router_lookahead">Next beats to add</label>
        <input id="mha_router_lookahead" class="text_pole" type="number" min="0" max="3" step="1">
      </div>
      <label class="checkbox_label" for="mha_router_neighbours">
        <input id="mha_router_neighbours" type="checkbox">
        <span>Allow a scene from the era just before or after</span>
      </label>
      <label class="checkbox_label" for="mha_router_menu">
        <input id="mha_router_menu" type="checkbox">
        <span>Scene menu: let the bot name the canon scene</span>
      </label>
      <small class="mha-router-hint">Adds a short list of this era's scenes to the prompt. The bot answers with Scene=05.02 in its routing comment, and that scene is loaded on the next turn.</small>
      <div class="mha-router-grid">
        <label for="mha_router_menu_next">Upcoming beats listed</label>
        <input id="mha_router_menu_next" class="text_pole" type="number" min="0" max="8" step="1">
        <label for="mha_router_menu_others">Other candidates listed</label>
        <input id="mha_router_menu_others" class="text_pole" type="number" min="0" max="12" step="1">
        <label for="mha_router_menu_load">Beats loaded after the bot's scene</label>
        <input id="mha_router_menu_load" class="text_pole" type="number" min="0" max="3" step="1">
        <label for="mha_router_menu_depth">Menu position (messages from the end)</label>
        <input id="mha_router_menu_depth" class="text_pole" type="number" min="0" max="6" step="1">
      </div>
      <label class="checkbox_label" for="mha_router_skip_hint" title="When your message asks for a time skip of a week or more (&quot;2 months later&quot;, &quot;Timeskip three weeks.&quot;), or the last reply jumped the clock and kept the era, the scene menu lists the periods that follow with roughly when each falls, and asks the bot to set the period that fits where the story stands. About 250 tokens on those turns only.">
        <input id="mha_router_skip_hint" type="checkbox">
        <span>At a time skip, show the bot the periods that follow</span>
      </label>
      <label class="checkbox_label" for="mha_router_lead_match" title="A story of its own does not pass through a period's last scenes, so the usual lead into the next period never comes up. With this on, once the bot has named no scene two replies in a row, whenever a scene of the following period matches the moment well enough to be loaded, or your newest message points at one (it names three or more of the scene's distinctive words, a name among them), the menu also lists that period's matching scenes and tells the bot to switch the period code if its reply plays one.">
        <input id="mha_router_lead_match" type="checkbox">
        <span>In a story of its own, lead into the next period when its scenes match the moment</span>
      </label>
      <label class="checkbox_label" for="mha_router_elsewhere" title="About a third of the canon scenes that load are about other people somewhere else. With this on, such a scene is sent with one line saying that nobody in the current scene sees it or knows of it. It is added to the copy that is sent; the lorebook is not changed.">
        <input id="mha_router_elsewhere" type="checkbox">
        <span>Mark scenes that take place elsewhere</span>
      </label>
      <label class="checkbox_label" for="mha_router_fronts" title="When an event is fought on several fronts at once (U.S.J., Kamino, Deika, the war at Gunga and Jaku, the final war, the films' climaxes), the story book has a timetable that lines the fronts up. With this on, every reply the bot is sent what is happening at this moment on the fronts the player is not on, so the rest of the battle goes on: one line per front, about 150 to 400 tokens. A front whose people are in the scene is left out, because the role-play decides what happens there.">
        <input id="mha_router_fronts" type="checkbox">
        <span>Move the other fronts of a battle on and tell the bot where they stand</span>
      </label>
      <div class="mha-router-grid">
        <label for="mha_router_fronts_every" title="The event moves to its next step when the bot names a scene of that step. In a battle it also moves one step on by itself after this many replies in a row in which it did not, so the other fronts go on while the player stays in one place or leaves the book's scenes. 0 moves it only by the scenes named.">Battle moves on by itself every (replies)</label>
        <input id="mha_router_fronts_every" class="text_pole" type="number" min="0" max="20" step="1">
        <label for="mha_router_fronts_ahead" title="A battle that moves on by itself goes at most this many steps past the furthest step whose scenes the bot has named, then waits for the story, so a long talk in the middle of a battle cannot run it to its end. Naming a later scene still brings every front up to it. 0: it never moves by itself.">Goes on by itself at most (steps past the last scene named)</label>
        <input id="mha_router_fronts_ahead" class="text_pole" type="number" min="0" max="20" step="1">
      </div>
      <label class="checkbox_label" for="mha_router_disclosures" title="The story book has a page on who knows which secret. It covers the whole story, so it is sent only when a secret is being talked about, only the sections that matter, and only what has been revealed by the current period (300 to 600 tokens when it loads).">
        <input id="mha_router_disclosures" type="checkbox">
        <span>Send the page on who knows what when a secret is in play</span>
      </label>
      <label class="checkbox_label" for="mha_router_played" title="A scene the bot has named earlier in this chat has been played. With this on, the menu does not offer it again, the upcoming beats skip it, the menu carries on from the last scene named when the latest reply named none, and one line tells the bot what has been played.">
        <input id="mha_router_played" type="checkbox">
        <span>Remember scenes already played</span>
      </label>
      <label class="checkbox_label" for="mha_router_hold_ahead">
        <input id="mha_router_hold_ahead" type="checkbox">
        <span>Hold back scenes from chapters the story has not reached</span>
      </label>
      <label class="checkbox_label" for="mha_router_guard_match" title="When the bot answers the menu with Scene=none reply after reply, the story has no place in the book's order, and it used to count as standing at the period's first chapter for good. With this on, after two such replies its place is taken from the scene of the period that matches the moment best.">
        <input id="mha_router_guard_match" type="checkbox">
        <span>In a story of its own, take its place in the period from the best match</span>
      </label>
      <label class="checkbox_label" for="mha_router_move_stall" title="A story can leave the chapter it was following: the bot names a scene near the end of a chapter, then answers Scene=none. The menu kept offering that chapter's last beats, which no longer fit, and the chapter the story had walked into was held back. With this on, from the first such reply, when three of the five best matches lie in the same later chapter, the story counts as being in that chapter: its scenes can load, and the menu offers where that chapter begins.">
        <input id="mha_router_move_stall" type="checkbox">
        <span>Move a story on when it has left the chapter it was following</span>
      </label>
      <small class="mha-router-hint">The furthest chapter the bot has named in this era counts as where the story is. Scenes found by wording from further on than the leeway below stay out, so the bot is not shown how an arc ends while it is beginning. Needs the scene menu.</small>
      <div class="mha-router-grid">
        <label for="mha_router_ahead_chapters">Chapters of leeway</label>
        <input id="mha_router_ahead_chapters" class="text_pole" type="number" min="0" max="20" step="1">
      </div>

      <hr>
      <label class="checkbox_label" for="mha_router_chars">
        <input id="mha_router_chars" type="checkbox">
        <span>Route the characters lorebook</span>
      </label>
      <small class="mha-router-hint">People in the scene get the portrait for the current era and the state the bot assigned. People only talked about get their short entry. A limit of 0 means everyone.</small>
      <div class="mha-router-grid">
        <label for="mha_router_people">People per turn (0 = everyone)</label>
        <input id="mha_router_people" class="text_pole" type="number" min="0" max="60" step="1">
        <label for="mha_router_mention_max">Short entries per turn (0 = everyone)</label>
        <input id="mha_router_mention_max" class="text_pole" type="number" min="0" max="60" step="1">
      </div>
      <label class="checkbox_label" for="mha_router_named">
        <input id="mha_router_named" type="checkbox">
        <span>People you name in your message count as present</span>
      </label>
      <label class="checkbox_label" for="mha_router_mentions">
        <input id="mha_router_mentions" type="checkbox">
        <span>Short entries for people only mentioned</span>
      </label>
      <label class="checkbox_label" for="mha_router_cards" title="The book has a short entry for people who are talked about, but only for some periods (All Might's applies in MHA-16 and the films). In the others such a person got nothing. With this on they get a card: the basic-info lines of their portrait for the current period, about 50 tokens, marked as talked about and not in the scene. Up to ten a turn.">
        <input id="mha_router_cards" type="checkbox">
        <span>A short card for people talked about who have no short entry</span>
      </label>
      <label class="checkbox_label" for="mha_router_tracker" title="Some setups have the bot end each reply with a hidden World_Update block that tracks who is in the scene (the Megumin Suite does). The Cast line stops at about six names; the tracker lists everyone. With this on, people it places in the scene get their entries too, after the Cast, at the usual cost per person. Without such a block in the chat this does nothing.">
        <input id="mha_router_tracker" type="checkbox">
        <span>Count people a scene tracker places in the scene</span>
      </label>
      <label class="checkbox_label" for="mha_router_creatures" title="The bot keeps the Cast line and the tracker for people, so Nomu and High-Ends fighting in a scene are never listed there. With this on, a creature page (Nomu, High-End Nomu, the Monster Cat) loads when the bot's latest reply or the HUD's Scene line names it. These pages are short, about 100 to 250 tokens.">
        <input id="mha_router_creatures" type="checkbox">
        <span>Count creatures the bot's reply names (Nomu, High-Ends)</span>
      </label>
      <label class="checkbox_label" for="mha_router_contacts" title="The bot often leaves whoever is on the phone or writing messages out of the Cast line, and they then count as merely talked about. With this on, someone the bot's latest reply shows speaking over a phone, a radio or an earpiece, or writing in a chat, gets their portrait and state like everyone else in the scene. Up to four people a turn. The same goes for someone hidden: inside a wall, in the dark or behind a door, when the HUD's Scene line names them and somebody in the reply speaks to them by name.">
        <input id="mha_router_contacts" type="checkbox">
        <span>Count people who are calling, texting or hidden as present</span>
      </label>
      <label class="checkbox_label" for="mha_router_backstory" title="Most people have a long record in the book that never loads: 5,000 to 15,000 tokens telling their whole life. When your message or the bot's last reply turns to the past (remember, years ago, as a child, came back…), or the last few messages do so twice, each person in the scene whom they name gets the Backstory section of that record, for up to three people per turn, about 200 to 800 tokens each. It stops before the period being played, and before anything that would give away who someone really is or a tie to All For One, unless this period's entries or your facts for the story (/mha-fact) have already brought that up.">
        <input id="mha_router_backstory" type="checkbox">
        <span>Add a person's backstory when the scene turns to their past</span>
      </label>
      <label class="checkbox_label" for="mha_router_manner" title="A few people have only a short entry in some periods (under about 600 tokens). They then also get Speech style, then Mannerisms, then Personality from their long record, one section after another until they have about 1,500 tokens, without the paragraphs about later events. Up to four people per turn.">
        <input id="mha_router_manner" type="checkbox">
        <span>Add how a person speaks and behaves when little else is loaded for them</span>
      </label>
      <label class="checkbox_label" for="mha_router_states">
        <input id="mha_router_states" type="checkbox">
        <span>State menu: let the bot move people on to their next state</span>
      </label>
      <small class="mha-router-hint">Lists, for up to four people in the scene, the states they can reach in this era. Without it the bot only advances people whose codes it happens to know.</small>
      <label class="checkbox_label" for="mha_router_need_first" title="The menu has room for four people. With this on, people the bot has given no code yet are listed before those who already have one, so the second row of a scene gets its turn.">
        <input id="mha_router_need_first" type="checkbox">
        <span>State menu: people without a code first</span>
      </label>
      <label class="checkbox_label" for="mha_router_book_starts" title="The characters book has, for its main people, a table of the state each starts a period in (ERA STARTING DEFAULTS on their progression page). With this on, someone the bot has given no code gets that state. Off: the periods on the entries decide, as before 1.24.0; they say when an entry's keys fire, and for about one person-period in seven that is another state or none (a licensed Ochaco started MHA-11 unlicensed).">
        <input id="mha_router_book_starts" type="checkbox">
        <span>Start people in the state the book lists for the period</span>
      </label>
      <label class="checkbox_label" for="mha_router_changes" title="When your story takes someone off canon's course (a lasting injury, a power that comes early, a death or a rescue canon does not have), the bot notes it once and the note goes back to it with every reply. From then on no canon state loads by itself for that person. About 250 tokens with every reply, plus one line per change."><input id="mha_router_changes" type="checkbox"><span>Keep what your story changes about people</span></label>
      <label class="checkbox_label" for="mha_router_player" title="The bot says once whom you play and what is different about them, from your persona, your messages or your facts, whatever form they are in. Your version of a canon character then takes the place of canon's: none of their canon states load, and their Quirk page follows the powers you have. For a character of your own nothing changes. About 300 tokens until it has answered, about 200 after that for a changed canon character, none otherwise."><input id="mha_router_player" type="checkbox"><span>Your version of a canon character outranks canon's</span></label>
      <label class="checkbox_label" for="mha_router_stand_in" title="A state loads when the bot writes a code for the person or the book has a default for the period. Otherwise the person has a portrait and no state: in the test chats that was one person in five. With this on they get the state they were in when the period opened (about 400 tokens), and the menu marks it (now, by default) so the bot keeps or replaces it. Never a state that begins in the current period, never an old one (seven periods at most, two for a state that describes a single moment), none for someone canon has dead by now, and none for someone your facts for the story name.">
        <input id="mha_router_stand_in" type="checkbox">
        <span>A stand-in state for people the bot gave none</span>
      </label>
      <div class="mha-router-grid">
        <label for="mha_router_dossiers" title="A dossier is a side character's page plus their whole history, later events included (about 2,600 tokens more than the page). On request: sent for one reply when your message opens with a request such as &quot;Show me the full dossier on Mirko&quot;, or after /mha-dossier Mirko, and for people in the scene once the story is over (MHA-23 and MHA-24). Always: sent for everyone in the scene who has one.">Dossiers (whole history)</label>
        <select id="mha_router_dossiers" class="text_pole">
          <option value="off">Off</option>
          <option value="request">On request</option>
          <option value="always">Always (spoilers)</option>
        </select>
      </div>

      <hr>
      <label class="checkbox_label" for="mha_router_world">
        <input id="mha_router_world" type="checkbox">
        <span>Route the world lorebook</span>
      </label>
      <small class="mha-router-hint">Loads the place the HUD names, the Quirks of the people in the scene, and whatever else is named, for the current era. Situation entries describe one particular moment and are matched by wording. Rule cards say how fights, injuries, arrests and the like work, and load when the scene shows several signs of one. Quirk theory cards (types, limits, awakening and so on) load the same way and are counted apart.</small>
      <div class="mha-router-grid">
        <label for="mha_router_world_max">Named entries per turn</label>
        <input id="mha_router_world_max" class="text_pole" type="number" min="0" max="30" step="1">
        <label for="mha_router_world_quirks">Quirks of people in the scene (0 = everyone)</label>
        <input id="mha_router_world_quirks" class="text_pole" type="number" min="0" max="60" step="1">
        <label for="mha_router_world_sit">Situation entries per turn</label>
        <input id="mha_router_world_sit" class="text_pole" type="number" min="0" max="6" step="1">
        <label for="mha_router_world_rules">Rule cards per turn (0 = off)</label>
        <input id="mha_router_world_rules" class="text_pole" type="number" min="0" max="6" step="1">
        <label for="mha_router_world_theory">Quirk theory cards per turn (0 = off)</label>
        <input id="mha_router_world_theory" class="text_pole" type="number" min="0" max="6" step="1">
      </div>
      <label class="checkbox_label" for="mha_router_own_org" title="The HUD's Affiliation line names your organisation in full on every reply, while the story mostly says &quot;the Front&quot; or &quot;the League&quot;. With this on, that organisation's page for the current period is loaded every turn, on top of the limit on named entries (about 300 to 500 tokens). Only organisation pages count, not schools or agencies.">
        <input id="mha_router_own_org" type="checkbox">
        <span>Load the page of your own organisation (HUD Affiliation line)</span>
      </label>
      <label class="checkbox_label" for="mha_router_hide_later" title="An entry written for several periods marks later developments with a period code, such as (MHA-22). With this on, those lines are left out until the story reaches that period. It applies to world entries and to character portraits whose rule says they are dated. The lorebook itself is not changed.">
        <input id="mha_router_hide_later" type="checkbox">
        <span>Leave out lines dated later than the current period</span>
      </label>
      <label class="checkbox_label" for="mha_router_past_budget" title="SillyTavern stops adding lorebook entries once its own budget is full (World Info settings, Context %), and leaves the rest out without saying so. With this on, every entry chosen here for a reply, and the pages a routed lorebook keeps always on by itself, are marked to load regardless of that budget, so long portraits and crowded scenes are not cut. Entries SillyTavern triggers by its own keywords still count against the budget.">
        <input id="mha_router_past_budget" type="checkbox">
        <span>Load what is chosen even past SillyTavern's lorebook budget</span>
      </label>

      <hr>
      <label class="checkbox_label" for="mha_router_notify">
        <input id="mha_router_notify" type="checkbox">
        <span>Show what was picked on each reply</span>
      </label>

      <hr>
      <div class="mha-router-heading">This chat</div>
      <div class="mha-router-grid">
        <label for="mha_router_era">Era</label>
        <input id="mha_router_era" class="text_pole" type="text" placeholder="Automatic">
      </div>
      <div class="mha-router-row">
        <input id="mha_router_find" class="text_pole" type="text" placeholder="Find a scene to pin…">
        <div id="mha_router_find_button" class="menu_button">Find</div>
      </div>
      <div id="mha_router_find_results" class="mha-router-list"></div>
      <div id="mha_router_pins" class="mha-router-list"></div>
      <label for="mha_router_facts" title="Where this story differs from canon, one fact per line: who is alive, who knows what, what your character is. The lorebooks tell canon and load every turn; these lines are sent with every reply as your continuity decisions, which the card ranks above any lorebook entry. They are kept with this chat only.">Facts of this story (one per line)</label>
      <textarea id="mha_router_facts" class="text_pole" rows="4" placeholder="Twice is alive.&#10;Ren Aoki is a lieutenant of the Black Regiment."></textarea>
      <small id="mha_router_facts_note" class="mha-router-hint"></small>
      <label for="mha_router_swaps" title="One person per line, by the name canon has. &quot;Shoto Todoroki&quot; alone makes him a girl, &quot;Shoto Todoroki = Shoko&quot; gives her another name as well, and what stands after a semicolon or a colon tells the bot how she looks and is, in as many words as you like (up to 4,000 characters, all on one line). Works for everybody in the books, both ways. The pages are read in the right words before they go to the bot; the lorebooks themselves stay as they are. What your persona, your facts or your first messages say about somebody counts without a line here.">Gender swap (one person per line)</label>
      <textarea id="mha_router_swaps" class="text_pole" rows="2" placeholder="Shoto Todoroki = Shoko; short hair, quiet, blunt"></textarea>
      <label class="checkbox_label" for="mha_router_swaps_all" title="On: these lines count in every MHA chat that has none of its own. Off: in this chat only."><input id="mha_router_swaps_all" type="checkbox"><span>In every chat</span></label>
      <div id="mha_router_swaps_list" class="mha-router-list"></div>
      <details id="mha_router_branches_box">
        <summary>What-ifs <span id="mha_router_whatif_count" class="mha-router-dim"></span></summary>
        <small class="mha-router-hint">Where this story has left canon for good. The pages then tell it your way, and what canon did instead stays out.</small>
        <label class="checkbox_label" for="mha_router_whatif_auto" title="On: a what-if is switched on when your facts, your persona, the bot's notes or the scenes so far show that it holds (Magne has gone on taking part after the period in which canon has her killed). Off: only what you add here, and what the bot has written into its branch comment."><input id="mha_router_whatif_auto" type="checkbox"><span>Switch them on when the chat shows them</span></label>
        <div id="mha_router_branches" class="mha-router-list"></div>
        <select id="mha_router_whatif_add" class="text_pole"></select>
      </details>

      <hr>
      <div class="mha-router-row mha-router-spread">
        <div class="mha-router-heading">Last scan</div>
        <div id="mha_router_refresh" class="menu_button">Check now</div>
      </div>
      <div id="mha_router_status" class="mha-router-status">Open an MHA chat to see what the router picks.</div>
      </div>
      </details>
    </div>
  </div>
</div>`;

/** The story index behind the pin search and the what-if list. */
function firstIndex() {
    return indexCache.get(lastDecision?.worlds?.story?.[0])?.index ?? [...indexCache.values()][0]?.index;
}

/** Whom the player plays, as the bot has said it. */
const playedLine = p => (!p ? '' : p.kind === 'custom' ? `You play ${p.name}, not as in canon: ${p.text}` : p.kind === 'canon' ? `You play ${p.name}, as in canon.` : p.kind === 'own' ? 'You play a character of your own.' : p.name ? `You play ${p.name}, by the name of your persona. The bot is asked what is different about them.` : 'The bot is asked whom you play.');
const whatIfLine = d => `What-ifs that hold: ${d.whatIfs.map(([id, from]) => `${whatIfTitle(id)}${comesFrom(from)}`).join('; ')}.`;
const changesList = list => list.map((c, i) => `${i + 1}. ${c.name}: ${c.text}${c.era ? ` (since ${c.era})` : ''}`).join('\n');

function renderChatControls() {
    const prefs = chatPrefs();
    const index = firstIndex();
    const eraInput = document.getElementById('mha_router_era');
    if (!eraInput) return;
    if (document.activeElement !== eraInput) eraInput.value = prefs.eraOverride;
    const factsBox = document.getElementById('mha_router_facts');
    if (factsBox && document.activeElement !== factsBox) factsBox.value = prefs.facts.join('\n');
    const note = formatFacts(prefs.facts);
    $('#mha_router_facts_note').text(prefs.facts.length ? `${prefs.facts.length} ${prefs.facts.length === 1 ? 'fact' : 'facts'}, about ${Math.round(note.length / 4)} tokens with every reply.` : 'Nothing is sent while this is empty.');

    const pins = $('#mha_router_pins').empty();
    for (const uid of prefs.pins) {
        const doc = index?.docs.get(Number(uid));
        const row = $('<div class="mha-router-item"></div>');
        row.append($('<span></span>').text(`Pinned: ${doc ? `${doc.era ?? ''} ${doc.title}` : `entry ${uid}`}`));
        row.append($('<div class="menu_button mha-router-small">Unpin</div>').on('click', () => {
            const next = chatPrefs();
            next.pins = next.pins.filter(x => Number(x) !== Number(uid));
            saveChatPrefs(next);
            renderChatControls();
        }));
        pins.append(row);
    }

    renderSwaps(prefs);
    renderWhatIfs(prefs);
    notebook.refresh();
}

/** A line of a list in "This chat", with a button at its end. */
function listRow(text, button, act) {
    const row = $('<div class="mha-router-item"></div>');
    row.append($('<span></span>').text(text));
    if (button) row.append($('<div class="menu_button mha-router-small"></div>').text(button).on('click', act));
    return row;
}
const changePrefs = async change => {
    const next = chatPrefs();
    change(next);
    saveChatPrefs(next);
    renderChatControls();
    await rescan();
};

/** The characters book in use, or the rules that ship with the extension. */
const peopleBook = () => bookInfo.get(lastDecision?.worlds?.characters?.[0])?.index ?? shipped.characters;
const comesFrom = from => (from === 'you' ? '' : ` (from ${from})`);
const swapText = s => `${s.shown ?? s.label}${s.to !== s.sex ? ` is ${s.to === 'f' ? 'female' : 'male'}` : ''}${s.rename.length ? `${s.to !== s.sex ? ',' : ' is'} called ${s.rename.map(([, to]) => to).join(' ')}` : ''}${s.looks ? ', with your description' : ''}${comesFrom(s.from)}`;
/** A canon name as somebody may type it, for the lines of the "Gender swap" field. */
const swapPerson = line => { const p = peopleBook(), s = parseSwaps([line])[0]; return p?.byName && s ? personOf(p, s.name) : null; };

/** Who is of the other sex in this chat: where that comes from, and a way to take it back. */
function renderSwaps(prefs) {
    const field = document.getElementById('mha_router_swaps');
    if (!field) return;
    const lines = swapLines(prefs);
    if (document.activeElement !== field) field.value = lines.join('\n');
    $('#mha_router_swaps_all').prop('checked', prefs.swaps === null && lines.length > 0);
    const list = $('#mha_router_swaps_list').empty();
    for (const s of lastDecision?.swaps ?? []) {
        if (s.from !== 'you') list.append(listRow(swapText(s), 'Remove', () => changePrefs(next => { next.swapsOff = [...new Set([...next.swapsOff, s.id])]; })));
    }
    const people = peopleBook();
    if (!people?.byName) return;
    for (const line of lines) if (line.trim() && !swapPerson(line)) list.append(listRow(`Not in the books: ${parseSwaps([line])[0]?.name ?? line}. Use the name canon has.`));
    for (const s of parseSwaps(lines)) if (s.cut) list.append(listRow(`${s.newName || s.name}: the description is longer than ${LOOKS_MAX.toLocaleString('en')} characters. The rest is left out.`));
    for (const id of prefs.swapsOff) list.append(listRow(`As in canon here: ${personOf(people, id)?.label ?? id}`, 'Undo', () => changePrefs(next => { next.swapsOff = next.swapsOff.filter(x => x !== id); })));
}

/** The what-ifs the books in use have pages for, by code: their title and the period from which on they matter. */
function whatIfsHere() {
    const story = firstIndex();
    const out = new Map();
    const written = new Set([...(peopleBook()?.whatIfs ?? []), ...(story?.whatIfs ?? []), ...(story?.branches.keys() ?? [])]);
    const era = n => `MHA-${String(n).padStart(2, '0')}`;
    for (const w of WHAT_IFS) if (written.has(w.id)) out.set(w.id, { title: w.title, era: era(w.war ? w.from + 1 : w.from) });
    for (const [code, docs] of story?.branches ?? []) if (!out.has(code)) out.set(code, BRANCHES[code] ? { title: BRANCHES[code][0], era: era(BRANCHES[code][1]) } : { title: docs[0]?.chapterTitle ?? code, era: '' });
    return out;
}
const whatIfTitle = id => BY_ID.get(id)?.title ?? whatIfsHere().get(id)?.title ?? id;

/** The what-ifs that hold, what switched each on, and the ones that can be added. */
function renderWhatIfs(prefs) {
    const box = $('#mha_router_branches').empty();
    const all = whatIfsHere();
    const now = new Map((lastDecision?.whatIfs ?? []).filter(([id]) => !prefs.off.includes(id)));
    for (const id of prefs.branches) if (!now.has(id)) now.set(id, 'you');
    $('#mha_router_whatif_count').text(now.size ? `(${now.size})` : '');
    $('#mha_router_whatif_auto').prop('checked', settings().autoWhatIfs !== false);
    const menu = $('#mha_router_whatif_add').empty();
    if (!all.size) {
        box.append('<small>The MHA lorebooks in use have no what-if pages.</small>');
        menu.hide();
        return;
    }
    for (const [id, from] of now) box.append(listRow(`${whatIfTitle(id)}${comesFrom(from)}`, 'Remove', () => changePrefs(next => {
        next.branches = next.branches.filter(x => x !== id);
        if (from !== 'you') next.off = [...new Set([...next.off, id])];
    })));
    for (const id of prefs.off) box.append(listRow(`As in canon here: not "${whatIfTitle(id)}"`, 'Undo', () => changePrefs(next => { next.off = next.off.filter(x => x !== id); })));
    menu.show().append('<option value="">Add a what-if…</option>');
    const story = firstIndex(), groups = new Map();
    for (const [id, w] of all) if (!now.has(id) && !prefs.off.includes(id)) groups.set(w.era, [...(groups.get(w.era) ?? []), [id, w.title]]);
    for (const [era, list] of [...groups].sort((a, b) => String(a[0]).localeCompare(String(b[0])))) {
        const name = story?.eras.get(era)?.overview?.title;
        const group = $('<optgroup></optgroup>').attr('label', [era, name].filter(Boolean).join(' · ') || 'Other');
        for (const [id, title] of list) group.append($('<option></option>').attr('value', id).text(title));
        menu.append(group);
    }
}

/** Where the chapter guard puts the story, and what it kept out this turn. */
function progressText(result) {
    const p = result.progress;
    if (!p) return '';
    const where = p.moved ? `the bot named no scene after one near the end of its chapter, and the best matches agree that the story has moved on to chapter ${p.chapter}`
        : p.named ? `the story has reached chapter ${p.chapter}`
        : p.own ? `the bot names no scene in ${result.era} (a story of its own), so its place is taken from the best match of the moment (chapter ${p.chapter})`
        : `the bot has named no scene in ${result.era} yet, so the story counts as at its start (chapter ${p.chapter})`;
    const held = p.heldBack ? ` ${p.heldBack} ${p.heldBack === 1 ? 'scene' : 'scenes'} from later chapters held back.` : '';
    const notes = p.heldNotes ? ` ${p.heldNotes} moment ${p.heldNotes === 1 ? 'note' : 'notes'} of the world book held back with them.` : '';
    return ` Chapter guard: ${where}; scenes found by wording load up to chapter ${p.limit}.${held}${notes}`;
}

/** What the status says while the era is ending and the menu leads into the following one. */
function endingText(result) {
    const next = result.menu.ending.era;
    if (result.menu.ending.skip) return `Time skip: the menu shows the bot the periods that follow ${result.era} and asks it to set the one the story now stands in. To set it yourself, write "Set stage ${next}." (or another code) in your message.`;
    if (result.menu.ending.byMatch) return `What is happening matches scenes of ${next}, the period after ${result.era}: the menu shows them to the bot and asks it to switch the code if its reply plays one. To switch it yourself, write "Set stage ${next}." in your message.`;
    return `${result.era} is ending: the menu also shows the bot where ${next} begins and asks it to switch the code when the story gets there. To switch it yourself, write "Set stage ${next}." in your message.`;
}

/** What the bot answered to the scene menu, and where that puts the story. */
/** What of a long record goes out: "Backstory only, about 460 tokens". */
function sectionsText(pick) {
    if (pick.cut.besideDossier) return `only what the dossier does not tell, about ${Math.round(pick.chars / 4).toLocaleString("en-US")} tokens`;
    const names = pick.cut.sections.map(s => s.charAt(0) + s.slice(1).toLowerCase());
    return `${names.join(', ')} only, about ${Math.round(pick.chars / 4).toLocaleString('en-US')} tokens`;
}

/** Backstories kept back this turn because they would give something away. */
function heldText(result) {
    return (result.sections ?? []).filter(s => s.held?.length).map(s =>
        `Backstory of ${s.label} held back: it would bring up ${s.held.join(', ')} before the story has. To release it, name that in your facts for this story (/mha-fact).`);
}

function choiceText(result) {
    const line = choiceLine(result);
    return line ? line + progressText(result) : line;
}

function choiceLine(result) {
    const c = result.choice;
    if (!c) return '';
    if (c.status === 'chosen') {
        const when = c.age === 0 ? '' : c.age === 1 ? ' one reply ago' : ` ${c.age} replies ago`;
        const held = c.heldBack ? ` ${c.heldBack} later ${c.heldBack === 1 ? 'beat' : 'beats'} of that chapter held back.` : '';
        const next = c.nextHeld ? ' The beat after it in the book has nothing to do with the conversation yet and was left out.' : '';
        return `The bot named scene ${c.code}${when}: ${c.title}.${c.loaded ? '' : ' That is too long ago to load it.'}${held}${next}`;
    }
    if (c.status === 'none') return 'The bot marked its last reply as an original scene (Scene=none).';
    if (c.status === 'unknown') return `The bot wrote Scene=${c.raw}, which is not a scene of ${result.era}. It is ignored.`;
    return 'The bot has not named a scene yet (no Scene= in its last routing comment).';
}

/** One line on where an event on several fronts stands. */
function earlierLine(e) {
    return `Years long before the story, shown to the bot with their codes: ${e.periods.map(p => `${p.era} ${p.title}`).join(', ')}. To go there yourself, write "Set stage ${e.periods[0].era}." in your message.`;
}

function frontsHead(f) {
    const by = f.moved ? `, ${f.moved} ${f.moved === 1 ? 'step' : 'steps'} on by itself${f.held ? ', as far as it goes until the bot names a later scene' : ''}` : '';
    return `Other fronts: ${f.title}, step ${f.step + 1} of ${f.steps}${by}: ${f.label}`;
}

/** Said in the panel and by /mha-story in a chat that shows no sign of this world. */
const OTHER_WORLD = 'Nothing here points to My Hero Academia (not the bot, not your persona, not the chat), so the MHA lorebooks stay out of this chat. If it is an MHA story after all, enter its era above, under "This chat", or with /mha-era.';
const UNSURE = 'Nothing here points to My Hero Academia yet, but too little has been said to tell, so the MHA lorebooks stay in for now.';
const OTHER_WORLD_ALL_OFF = 'Nothing here points to My Hero Academia (not the bot, not your persona, not the chat).';
/** Said between opening a chat and its next reply: what was decided last belongs to the chat before. */
const NOT_YET = 'Nothing has been picked for this chat yet. That happens with the next reply, or at once with "Check now".';
/** The books a chat from another world still gets, because their routing is switched off, by what they hold. */
const leftAlone = d => [['Story', d.worlds.story, d.storyOn], ['Character', d.worlds.characters, d.charactersOn], ['World', d.worlds.world, d.worldOn]].filter(([, names, on]) => names.length && !on);
/** What to say in such a chat: the books stay out, but for those whose routing is off. */
function otherWorldLines(d) {
    const off = leftAlone(d);
    const kinds = [d.worlds.story, d.worlds.characters, d.worlds.world].filter(names => names.length).length;
    return [off.length < kinds ? OTHER_WORLD : OTHER_WORLD_ALL_OFF, ...off.map(([what, names]) => `${names.join(', ')}: ${what.toLowerCase()} routing is off, so this book is using its own keys here too.`)];
}

function renderStatus() {
    showNotebookButton();
    notebook.refresh();
    const box = $('#mha_router_status');
    if (!box.length) return;
    const d = lastDecision;
    // A tab running other code than is installed says so above everything else.
    const notice = installedVersion ? `<div class="mha-router-warn">${escapeHtml(staleText())}</div>` : '';
    const say = text => box.html(`${notice}<div>${escapeHtml(text)}</div>`);
    if (!supported) {
        say('This SillyTavern version is too old for the router (it has no WORLDINFO_ENTRIES_LOADED event). Update SillyTavern to use it.');
        return;
    }
    if (!d) {
        say('Open an MHA chat to see what the router picks.');
        return;
    }
    if (!(d.worlds.story.length + d.worlds.characters.length + d.worlds.world.length)) {
        say('No MHA story, characters or world lorebook is active here, so there is nothing to route.');
        return;
    }
    if (d.stale) {
        say(NOT_YET);
        return;
    }
    if (d.otherWorld) {
        box.html(`${notice}${otherWorldLines(d).map(line => `<div>${escapeHtml(line)}</div>`).join('')}`);
        return;
    }
    const lines = notice ? [notice] : [];
    if (d.unsure) lines.push(`<div class="mha-router-dim">${UNSURE}</div>`);
    if (d.player && d.storyOn) lines.push(`<div class="mha-router-menu">${escapeHtml(playedLine(d.player))}</div>${['custom', 'canon', 'own'].includes(d.player.kind) ? '<div class="mha-router-dim">Said by the bot once. Not right? /mha-changed remove me has it say it again.</div>' : ''}`);
    if (d.swaps?.length) lines.push(`<div class="mha-router-menu">${escapeHtml(d.swaps.map(swapText).join('\n'))}</div>`);
    if (d.whatIfs?.length) lines.push(`<div class="mha-router-menu">${escapeHtml(whatIfLine(d))}</div>`);
    if (d.changed?.list.length) lines.push(`<details open><summary>Changed in this story (${d.changed.list.length})</summary><div class="mha-router-menu">${escapeHtml(changesList(d.changed.list))}</div><div class="mha-router-dim">Noted by the bot. /mha-changed remove 1 strikes one out; a line in the facts box outranks it.</div></details>`);
    const off = (names, what) => `<div class="mha-router-book">${escapeHtml(names.join(', '))}</div><div class="mha-router-dim">${what} routing is off. The book is using its own keys.</div>`;

    // ---- story ----
    if (d.worlds.story.length && !d.storyOn) lines.push(off(d.worlds.story, 'Story'));
    for (const book of d.books) {
        const r = book.result;
        const eraLine = r.era
            ? (r.eraKnown ? `Era ${r.era}, from ${r.eraSource}.` : `Era ${r.era} (from ${r.eraSource}) is not in the story book, so only the always-on entry is active.`)
            : 'No era found yet: the bot has not written a HUD or routing comment in this chat.';
        lines.push(`<div class="mha-router-book">${escapeHtml(book.world)}</div>`);
        lines.push(`<div>${escapeHtml(eraLine)}</div>`);
        if (d.state.beat || d.state.sceneTitle) lines.push(`<div class="mha-router-dim">HUD: ${escapeHtml([d.state.sceneTitle, d.state.beat].filter(Boolean).join(' | '))}</div>`);
        if (r.eraKnown && r.choice && r.choice.status !== 'off') lines.push(`<div class="mha-router-dim">${escapeHtml(choiceText(r))}</div>`);
        for (const p of r.picks) {
            const detail = p.score ? ` <span class="mha-router-dim">score ${p.score.toFixed(0)} · ${escapeHtml((p.hits ?? []).slice(0, 6).join(', '))}</span>` : '';
            const skipped = p.skipped ? ` <span class="mha-router-warn">(${escapeHtml(p.skipped)})</span>` : '';
            const away = p.elsewhere ? ' <span class="mha-router-dim">(marked: elsewhere)</span>' : '';
            lines.push(`<div class="mha-router-pick"><span class="mha-router-tag">${escapeHtml(p.reason)}</span> ${escapeHtml(p.era ? `${p.era} · ` : '')}${escapeHtml(p.title)}${away}${detail}${skipped}</div>`);
        }
        if (d.earlier) lines.push(`<div class="mha-router-dim">${escapeHtml(earlierLine(d.earlier))}</div>`);
        const sceneCount = r.picks.filter(p => p.era && p.kind !== 'overview').length;
        if (r.eraKnown && !sceneCount) lines.push('<div class="mha-router-dim">No canon scene matches this moment closely enough.</div>');
        if (r.menu?.text) {
            const offered = (r.menu.current ? 1 : 0) + r.menu.next.length + r.menu.opening.length + r.menu.others.length + (r.menu.ending?.scenes.length ?? 0);
            const playedCount = (r.menu.played?.length ?? 0) + (r.menu.playedEarlier ?? 0);
            if (playedCount) lines.push(`<div class="mha-router-dim">${escapeHtml(`${playedCount} ${playedCount === 1 ? 'scene' : 'scenes'} of ${r.era} already played in this chat: not offered again.`)}</div>`);
            const sent = d.menuShown ? `Scene menu sent to the bot (${offered} scenes)` : `Scene menu (${offered} scenes; this SillyTavern build cannot add it to the prompt)`;
            if (r.menu.ending) lines.push(`<div class="mha-router-dim">${escapeHtml(endingText(r))}</div>`);
            lines.push(`<details><summary>${sent}</summary><div class="mha-router-menu">${escapeHtml(r.menu.text)}</div></details>`);
        }
        if (r.nearMisses.length) {
            lines.push(`<details><summary>Closest scenes not picked</summary>${r.nearMisses.map(n => `<div class="mha-router-dim">${escapeHtml(`${n.era} · ${n.title}`)} — score ${n.score.toFixed(0)}, ${escapeHtml(n.hits.slice(0, 5).join(', '))}</div>`).join('')}</details>`);
        }
    }
    if (d.fronts) {
        const f = d.fronts;
        lines.push(`<div class="mha-router-pick"><b>${escapeHtml(frontsHead(f))}</b></div>`);
        if (f.here.length) lines.push(`<div class="mha-router-dim">${escapeHtml(`Left out, the player is there: ${f.here.join('; ')}`)}</div>`);
        if (f.text && d.menuShown) lines.push(`<details><summary>Sent to the bot (${f.shown.length} ${f.shown.length === 1 ? 'front' : 'fronts'})</summary><div class="mha-router-menu">${escapeHtml(f.text)}</div></details>`);
        else if (!f.text) lines.push('<div class="mha-router-dim">Every front with a line at this step is one the player is on: nothing to send.</div>');
    }
    if (d.duplicateBooks) lines.push('<div class="mha-router-warn">Two copies of the same MHA lorebook are active (for example an original and its slim copy). Only the first is used; switch the other off.</div>');

    // ---- characters ----
    if (d.worlds.characters.length && !d.charactersOn) lines.push(off(d.worlds.characters, 'Character'));
    for (const { world, result } of d.characters) {
        lines.push(`<div class="mha-router-book">${escapeHtml(world)} <span class="mha-router-dim">${escapeHtml(d.sources?.[world] ?? '')}</span></div>`);
        if (!result.active) {
            lines.push('<div class="mha-router-dim">No era yet, so nothing from the characters book is routed for now.</div>');
            continue;
        }
        const byUid = new Map(result.picks.map(p => [p.uid, p]));
        const listed = new Set();
        for (const person of result.people ?? []) {
            const note = person.skipped ? ` <span class="mha-router-warn">(${escapeHtml(person.skipped)})</span>` : '';
            lines.push(`<div class="mha-router-pick"><b>${escapeHtml(person.label)}</b> <span class="mha-router-dim">${escapeHtml(person.source)}</span>${note}</div>`);
            for (const uid of person.entries ?? []) {
                const p = byUid.get(uid);
                if (!p) continue;
                listed.add(uid);
                const skipped = p.skipped ? ` <span class="mha-router-warn">(${escapeHtml(p.skipped)})</span>` : '';
                const part = p.cut ? ` <span class="mha-router-dim">(${escapeHtml(sectionsText(p))})</span>` : '';
                lines.push(`<div class="mha-router-sub"><span class="mha-router-tag">${escapeHtml(p.reason)}</span> ${escapeHtml(p.title)}${part}${skipped}</div>`);
            }
        }
        for (const line of heldText(result)) lines.push(`<div class="mha-router-dim">${escapeHtml(line)}</div>`);
        const mentioned = (result.picks ?? []).filter(p => !listed.has(p.uid));
        if (mentioned.length) {
            lines.push('<div class="mha-router-pick"><b>Only mentioned</b></div>');
            for (const p of mentioned) lines.push(`<div class="mha-router-sub">${escapeHtml(p.title)}${p.cut ? ` <span class="mha-router-dim">(${escapeHtml(sectionsText(p))})</span>` : ''}</div>`);
        }
        if (!(result.people ?? []).length && !mentioned.length) lines.push('<div class="mha-router-dim">Nobody from the book is in this scene.</div>');
        if ((result.unknown ?? []).length) lines.push(`<div class="mha-router-dim">Not in the book: ${escapeHtml(result.unknown.join(', '))}</div>`);
        if ((result.dossierMisses ?? []).length) lines.push(`<div class="mha-router-dim">No dossier exists for: ${escapeHtml(result.dossierMisses.join(', '))}</div>`);
        if (dossierAsk.length) lines.push(`<div class="mha-router-dim">Dossier going out with the next reply (/mha-dossier): ${escapeHtml(dossierAsk.join(', '))}</div>`);
        if (settings().stateMenu && result.stateMenuText) {
            const n = result.stateMenu.length;
            lines.push(`<details><summary>State menu sent to the bot (${n} ${n === 1 ? 'person' : 'people'})</summary><div class="mha-router-menu">${escapeHtml(result.stateMenuText)}</div></details>`);
        }
    }

    // ---- world ----
    if (d.worlds.world.length && !d.worldOn) lines.push(off(d.worlds.world, 'World'));
    for (const { world, result } of d.atlas) {
        lines.push(`<div class="mha-router-book">${escapeHtml(world)} <span class="mha-router-dim">${escapeHtml(d.sources?.[world] ?? '')}</span></div>`);
        if (!result.active) {
            lines.push('<div class="mha-router-dim">No era yet, so nothing from the world book is routed for now.</div>');
            continue;
        }
        for (const p of result.picks) {
            const why = p.term && p.reason !== 'Quirk of someone in the scene' ? `${p.reason}: ${p.term}` : p.term ? `${p.reason}: ${p.term}` : p.reason;
            const detail = p.hits ? ` <span class="mha-router-dim">score ${p.score.toFixed(0)} · ${escapeHtml(p.hits.slice(0, 5).join(', '))}</span>` : '';
            const skipped = p.skipped ? ` <span class="mha-router-warn">(${escapeHtml(p.skipped)})</span>` : '';
            lines.push(`<div class="mha-router-pick"><span class="mha-router-tag">${escapeHtml(why)}</span> ${escapeHtml(p.title)}${detail}${skipped}</div>`);
        }
        if (!result.picks.length) lines.push('<div class="mha-router-dim">Nothing from the world book is in play right now.</div>');
    }
    if (d.later?.lines) lines.push(`<div class="mha-router-dim">Left out of ${d.later.entries} world ${d.later.entries === 1 ? 'entry' : 'entries'}: ${d.later.lines} ${d.later.lines === 1 ? 'line' : 'lines'} dated later than ${escapeHtml(d.state?.era ?? 'now')}.</div>`);
    if (d.later?.portraitLines) lines.push(`<div class="mha-router-dim">Left out of ${d.later.portraits} character ${d.later.portraits === 1 ? 'portrait' : 'portraits'}: ${d.later.portraitLines} ${d.later.portraitLines === 1 ? 'line' : 'lines'} dated later than ${escapeHtml(d.state?.era ?? 'now')}.</div>`);

    const left = d.removed === null ? 'Preview' : `Left out of the scan: ${d.removed.story} story, ${d.removed.characters} character and ${d.removed.world} world entries`;
    lines.push(`<div class="mha-router-dim">${left} · decided in ${d.ms.toFixed(0)} ms · version ${VERSION}</div>`);
    box.html(lines.join(''));
}

/** Refreshes the status panel. Only asks SillyTavern to reload its lorebooks when no MHA book has been seen yet. */
async function rescan() {
    if (preview()) return;
    try {
        const wi = await import(new URL('../../../world-info.js', import.meta.url).href);
        await wi.getSortedEntries();
    } catch (error) {
        console.error(LOG, 'could not rescan', error);
        globalThis.toastr?.warning('Could not rescan. The status updates on the next reply.', 'MHA - Helper Bot Extension');
    }
    renderChatControls();
}

/** The lines of the "Gender swap" field belong to this chat, or to every chat that has none of its own while the box is ticked. */
function setSwaps(lines, everywhere) {
    const cfg = settings(), next = chatPrefs();
    const mine = lines.map(l => l.trim()).filter(Boolean);
    if (everywhere) cfg.swapsEverywhere = mine;
    else if (next.swaps === null) cfg.swapsEverywhere = [];
    next.swaps = everywhere ? null : mine;
    // Somebody written into the field again is meant.
    const meant = new Set(mine.map(l => swapPerson(l)?.id));
    next.swapsOff = next.swapsOff.filter(id => !meant.has(id));
    saveChatPrefs(next);
    ctx().saveSettingsDebounced();
    renderChatControls();
    rescan();
}

// ---------------------------------------------------------------------------------------------------------------
// The Hero notebook (notebook.js): what it may see and do
// ---------------------------------------------------------------------------------------------------------------

/** Why there is nothing to show, or '' when there is. */
function nothingToShow() {
    const d = lastDecision;
    if (!supported) return 'This SillyTavern version is too old for the extension. Update SillyTavern to use it.';
    if (!d) return 'Open an MHA chat to see what the bot is given.';
    if (!(d.worlds.story.length + d.worlds.characters.length + d.worlds.world.length)) return 'None of the MHA lorebooks is switched on here.';
    if (d.stale) return NOT_YET;
    return d.otherWorld ? 'This chat does not look like an MHA story, so the MHA lorebooks stay out of it.' : '';
}

/** Whether the open chat is one for the notebook: as the last scan saw it, or by its card and messages before the first scan. */
function isMhaChat() {
    const d = lastDecision;
    if (d && !d.stale) return !d.otherWorld && !!(d.worlds.story.length + d.worlds.characters.length + d.worlds.world.length);
    if (!ctx().chat?.length) return false;
    const says = /My Hero Academia|\bMHA[-_](?:\d\d|FILM|VIG|CURRENT)/i;
    return says.test(cardText() ?? '') || (ctx().chat ?? []).slice(-10).some(m => says.test(String(m?.mes ?? '')));
}

const notebook = createNotebook({
    version: VERSION,
    looksMax: LOOKS_MAX,
    unsureText: UNSURE,
    decision: () => lastDecision,
    problem: nothingToShow,
    notice: () => (installedVersion ? staleText() : ''),
    prefs: chatPrefs,
    persona: () => persona().text,
    index: firstIndex,
    calendar: era => ERA_CALENDAR[era] ?? '',
    rescan: () => rescan(),
    /** Texts of the books as this story tells them: another name, "she" for "he". */
    sayer: () => whoIsRecast(peopleBook(), chatPrefs()).say,
    find: text => searchTitles(firstIndex(), text),
    pin: (uid, on) => changePrefs(next => { const rest = next.pins.map(Number).filter(x => x !== Number(uid)); next.pins = on ? [...rest, Number(uid)] : rest; }),
    setEra: era => changePrefs(next => { next.eraOverride = era; }),
    setFacts: text => changePrefs(next => { next.facts = cleanFacts(text); }),
    factsNote: () => $('#mha_router_facts_note').text(),
    strike: change => changePrefs(next => { next.struck = [...new Set([...next.struck, changeKey(change)])]; }),
    playedLine, whatIfLine, swapText, frontsHead,
    restoreChanges: () => changePrefs(next => { next.struck = []; }),
    askPlayerAgain: () => { const said = lastDecision?.player?.said; if (said) changePrefs(next => { next.struck = [...new Set([...next.struck, said])]; }); },
    dossierOf: name => { const people = peopleBook(); return settings().dossiers !== 'off' && people?.dossiers ? findDossier(people, name) : null; },
    dossiersAsked: () => dossierAsk,
    dossierNames: () => (settings().dossiers === 'off' ? [] : [...new Set([...(peopleBook()?.dossiers?.values() ?? [])].map(d => d.person))].sort((a, b) => a.localeCompare(b))),
    askDossier: (person, on) => { dossierAsk = on ? [...new Set([...dossierAsk, person])] : dossierAsk.filter(x => x !== person); rescan(); },
    names: portraitNames,
    swaps: () => swapLines(chatPrefs()).filter(l => l.trim()).map(raw => {
        const s = parseSwaps([raw])[0], who = swapPerson(raw);
        return { raw, name: s?.name ?? raw, label: who?.label ?? s?.name ?? raw, newName: s?.newName ?? '', looks: s?.looks ?? '', cut: !!s?.cut, known: !!who || !peopleBook()?.byName };
    }),
    swapsEverywhere: () => { const p = chatPrefs(); return p.swaps === null && swapLines(p).length > 0; },
    setSwapsEverywhere: on => setSwaps(swapLines(chatPrefs()), on),
    addSwap({ name, newName, looks }) {
        const clean = text => String(text ?? '').replace(/\s+/g, ' ').trim();
        const who = clean(name).replace(/[=:;,]+/g, ' ').trim(), called = clean(newName).replace(/[=:;,()]+/g, ' ').trim(), told = clean(looks);
        if (!who) return { ok: false, text: 'Say first who it is.' };
        const people = peopleBook(), person = people?.byName ? personOf(people, who) : null;
        if (people?.byName && !person) return { ok: false, text: `"${who}" is not in the books. Use the name canon has.` };
        const p = chatPrefs(), id = person?.id, line = `${person?.label ?? who}${called ? ` = ${called}` : ''}${told ? `; ${told}` : ''}`;
        const rest = swapLines(p).filter(l => l.trim() && !(id && swapPerson(l)?.id === id));
        setSwaps([...rest, line], p.swaps === null && swapLines(p).some(l => l.trim()));
        return { ok: true, text: `${person?.label ?? who} is ${called || 'of the other sex'} now, on every page.` };
    },
    removeSwap: raw => { const p = chatPrefs(); setSwaps(swapLines(p).filter(l => l !== raw), p.swaps === null); },
    stopSwap: (id, stop) => changePrefs(next => { next.swapsOff = stop ? [...new Set([...next.swapsOff, id])] : next.swapsOff.filter(x => x !== id); }),
    personLabel: id => { const people = peopleBook(); return (people?.byName && personOf(people, id)?.label) || id; },
    whatIfs() {
        const p = chatPrefs(), now = new Map((lastDecision?.stale ? [] : lastDecision?.whatIfs ?? []).filter(([id]) => !p.off.includes(id)));
        for (const id of p.branches) if (!now.has(id)) now.set(id, 'you');
        return [...whatIfsHere()].map(([id, w]) => ({ id, title: w.title, era: w.era, on: now.has(id), from: now.get(id) ?? null, off: p.off.includes(id) }));
    },
    setWhatIf: (id, on, from) => changePrefs(next => {
        next.branches = on ? [...new Set([...next.branches, id])] : next.branches.filter(x => x !== id);
        next.off = on ? next.off.filter(x => x !== id) : from && from !== 'you' ? [...new Set([...next.off, id])] : next.off;
    }),
    autoWhatIfs: () => settings().autoWhatIfs !== false,
    setAutoWhatIfs: on => { settings().autoWhatIfs = on; ctx().saveSettingsDebounced(); rescan().then(renderChatControls); },
    panel: () => document.getElementById('mha_router_plain'),
    /** The lines of "Last scan" as the plain panel shows them. */
    lastScan: () => [...(document.getElementById('mha_router_status')?.childNodes ?? [])].map(x => x.cloneNode(true)),
    otherWorld: () => !!lastDecision?.otherWorld && !lastDecision.stale,
    /** Sets a field of the settings panel as if by hand, so that its own rules (limits, saving) apply. */
    setInput: (input, value) => $(input).prop(input.type === 'checkbox' ? 'checked' : 'value', value).trigger('change'),
    look: () => settings().notebookLook,
    setLook: look => { settings().notebookLook = look; ctx().saveSettingsDebounced(); notebook.refresh(); },
    buttonOn: () => settings().notebookButton !== false,
    setButton: on => { settings().notebookButton = on; ctx().saveSettingsDebounced(); showNotebookButton(); notebook.refresh(); },
});

/** Everybody with a portrait, by the first of their names, for the name field of the gender swap. */
let portraitList = { people: null, names: [] };
function portraitNames() {
    const people = peopleBook();
    if (!people?.byUid) return [];
    if (portraitList.people !== people) portraitList = { people, names: [...new Set([...people.byUid.values()].filter(e => e.kind === 'p' && e.names?.length).map(e => e.names[0]))].sort((a, b) => a.localeCompare(b)) };
    return portraitList.names;
}

/** The two ways to the notebook from the chat: a button beside the message box (MHA chats only) and a line in the wand menu. */
function addNotebookButtons() {
    const openIt = () => notebook.open();
    $('#mha_router_notebook').on('click', openIt);
    if (!document.getElementById('mha_nb_button')) $('#leftSendForm').append($('<div id="mha_nb_button" class="fa-solid fa-book-open interactable" title="Hero notebook" role="button" tabindex="0" aria-label="Open the Hero notebook"></div>').on('click', openIt));
    if (!document.getElementById('mha_nb_menu')) $('#extensionsMenu').append($('<div id="mha_nb_menu" class="list-group-item flex-container flexGap5 interactable" role="button" tabindex="0"><div class="fa-solid fa-book-open extensionsMenuExtensionButton"></div><span>MHA Hero notebook</span></div>').on('click', openIt));
    showNotebookButton();
}
function showNotebookButton() {
    const button = document.getElementById('mha_nb_button');
    if (button) button.style.display = settings().notebookButton !== false && isMhaChat() ? '' : 'none';
}

function bindPanel() {
    const cfg = settings();
    const save = () => ctx().saveSettingsDebounced();
    const clamp = (value, min, max, fallback) => Number.isFinite(Number(value)) ? Math.min(max, Math.max(min, Math.round(Number(value)))) : fallback;

    $('#mha_router_enabled').prop('checked', cfg.enabled).on('change', function () { cfg.enabled = this.checked; save(); rescan(); });
    $('#mha_router_sensitivity').val(cfg.sensitivity).on('change', function () { cfg.sensitivity = String(this.value); save(); rescan(); });
    $('#mha_router_max').val(cfg.maxScenes).on('change', function () { cfg.maxScenes = clamp(this.value, 0, 12, DEFAULT_SETTINGS.maxScenes); this.value = cfg.maxScenes; save(); rescan(); });
    $('#mha_router_depth').val(cfg.readDepth).on('change', function () { cfg.readDepth = clamp(this.value, 1, 10, DEFAULT_SETTINGS.readDepth); this.value = cfg.readDepth; save(); rescan(); });
    $('#mha_router_lookahead').val(cfg.lookahead).on('change', function () { cfg.lookahead = clamp(this.value, 0, 3, DEFAULT_SETTINGS.lookahead); this.value = cfg.lookahead; save(); rescan(); });
    $('#mha_router_neighbours').prop('checked', cfg.neighbourEras).on('change', function () { cfg.neighbourEras = this.checked; save(); rescan(); });
    $('#mha_router_menu').prop('checked', cfg.sceneMenu).on('change', function () { cfg.sceneMenu = this.checked; save(); rescan(); });
    $('#mha_router_menu_next').val(cfg.menuNext).on('change', function () { cfg.menuNext = clamp(this.value, 0, 8, DEFAULT_SETTINGS.menuNext); this.value = cfg.menuNext; save(); rescan(); });
    $('#mha_router_menu_others').val(cfg.menuOthers).on('change', function () { cfg.menuOthers = clamp(this.value, 0, 12, DEFAULT_SETTINGS.menuOthers); this.value = cfg.menuOthers; save(); rescan(); });
    $('#mha_router_menu_load').val(cfg.chosenLookahead).on('change', function () { cfg.chosenLookahead = clamp(this.value, 0, 3, DEFAULT_SETTINGS.chosenLookahead); this.value = cfg.chosenLookahead; save(); rescan(); });
    $('#mha_router_menu_depth').val(cfg.menuDepth).on('change', function () { cfg.menuDepth = clamp(this.value, 0, 6, DEFAULT_SETTINGS.menuDepth); this.value = cfg.menuDepth; save(); rescan(); });
    $('#mha_router_hold_ahead').prop('checked', cfg.holdAhead).on('change', function () { cfg.holdAhead = this.checked; save(); rescan(); });
    $('#mha_router_played').prop('checked', cfg.playedScenes).on('change', function () { cfg.playedScenes = this.checked; save(); rescan(); });
    $('#mha_router_skip_hint').prop('checked', cfg.skipHint).on('change', function () { cfg.skipHint = this.checked; save(); rescan(); });
    $('#mha_router_lead_match').prop('checked', cfg.leadOnMatch).on('change', function () { cfg.leadOnMatch = this.checked; save(); rescan(); });
    $('#mha_router_guard_match').prop('checked', cfg.guardFromMatch).on('change', function () { cfg.guardFromMatch = this.checked; save(); rescan(); });
    $('#mha_router_move_stall').prop('checked', cfg.moveOnStall).on('change', function () { cfg.moveOnStall = this.checked; save(); rescan(); });
    $('#mha_router_elsewhere').prop('checked', cfg.markElsewhere).on('change', function () { cfg.markElsewhere = this.checked; save(); rescan(); });
    $('#mha_router_fronts').prop('checked', cfg.otherFronts).on('change', function () { cfg.otherFronts = this.checked; save(); rescan(); });
    $('#mha_router_fronts_every').val(cfg.frontsEvery).on('change', function () { cfg.frontsEvery = clamp(this.value, 0, 20, FRONTS_DEFAULTS.frontsEvery); this.value = cfg.frontsEvery; save(); rescan(); });
    $('#mha_router_fronts_ahead').val(cfg.frontsAhead).on('change', function () { cfg.frontsAhead = clamp(this.value, 0, 20, FRONTS_DEFAULTS.frontsAhead); this.value = cfg.frontsAhead; save(); rescan(); });
    $('#mha_router_disclosures').prop('checked', cfg.disclosures).on('change', function () { cfg.disclosures = this.checked; save(); rescan(); });
    $('#mha_router_tracker').prop('checked', cfg.trackerPresence).on('change', function () { cfg.trackerPresence = this.checked; save(); rescan(); });
    $('#mha_router_contacts').prop('checked', cfg.contactsPresent).on('change', function () { cfg.contactsPresent = this.checked; save(); rescan(); });
    $('#mha_router_creatures').prop('checked', cfg.creaturesPresent).on('change', function () { cfg.creaturesPresent = this.checked; save(); rescan(); });
    $('#mha_router_ahead_chapters').val(cfg.aheadChapters).on('change', function () { cfg.aheadChapters = clamp(this.value, 0, 20, DEFAULT_SETTINGS.aheadChapters); this.value = cfg.aheadChapters; save(); rescan(); });
    $('#mha_router_notify').prop('checked', cfg.notify).on('change', function () { cfg.notify = this.checked; save(); });
    $('#mha_router_chars').prop('checked', cfg.routeCharacters).on('change', function () { cfg.routeCharacters = this.checked; save(); rescan(); });
    $('#mha_router_people').val(cfg.maxPeople).on('change', function () { cfg.maxPeople = clamp(this.value, 0, 60, CHARACTER_DEFAULTS.maxPeople); this.value = cfg.maxPeople; save(); rescan(); });
    $('#mha_router_mention_max').val(cfg.maxMentions).on('change', function () { cfg.maxMentions = clamp(this.value, 0, 60, CHARACTER_DEFAULTS.maxMentions); this.value = cfg.maxMentions; save(); rescan(); });
    $('#mha_router_world_quirks').val(cfg.maxQuirks).on('change', function () { cfg.maxQuirks = clamp(this.value, 0, 60, WORLD_DEFAULTS.maxQuirks); this.value = cfg.maxQuirks; save(); rescan(); });
    $('#mha_router_mentions').prop('checked', cfg.mentionEntries).on('change', function () { cfg.mentionEntries = this.checked; save(); rescan(); });
    $('#mha_router_cards').prop('checked', cfg.mentionCards).on('change', function () { cfg.mentionCards = this.checked; save(); rescan(); });
    $('#mha_router_states').prop('checked', cfg.stateMenu).on('change', function () { cfg.stateMenu = this.checked; save(); rescan(); });
    $('#mha_router_need_first').prop('checked', cfg.menuNeedFirst).on('change', function () { cfg.menuNeedFirst = this.checked; save(); rescan(); });
    $('#mha_router_stand_in').prop('checked', cfg.standInStates).on('change', function () { cfg.standInStates = this.checked; save(); rescan(); });
    $('#mha_router_book_starts').prop('checked', cfg.bookStarts).on('change', function () { cfg.bookStarts = this.checked; save(); rescan(); });
    $('#mha_router_backstory').prop('checked', cfg.backstory).on('change', function () { cfg.backstory = this.checked; save(); rescan(); });
    $('#mha_router_changes').prop('checked', cfg.storyChanges).on('change', function () { cfg.storyChanges = this.checked; save(); rescan(); });
    $('#mha_router_player').prop('checked', cfg.playerCharacter).on('change', function () { cfg.playerCharacter = this.checked; save(); rescan(); });
    $('#mha_router_manner').prop('checked', cfg.mannerWhenThin).on('change', function () { cfg.mannerWhenThin = this.checked; save(); rescan(); });
    $('#mha_router_named').prop('checked', cfg.namedCountsAsPresent).on('change', function () { cfg.namedCountsAsPresent = this.checked; save(); rescan(); });
    $('#mha_router_dossiers').val(['off', 'request', 'always'].includes(cfg.dossiers) ? cfg.dossiers : CHARACTER_DEFAULTS.dossiers).on('change', function () { cfg.dossiers = this.value; save(); rescan(); });
    $('#mha_router_world').prop('checked', cfg.routeWorld).on('change', function () { cfg.routeWorld = this.checked; save(); rescan(); });
    $('#mha_router_world_max').val(cfg.maxWorld).on('change', function () { cfg.maxWorld = clamp(this.value, 0, 30, WORLD_DEFAULTS.maxWorld); this.value = cfg.maxWorld; save(); rescan(); });
    $('#mha_router_world_sit').val(cfg.maxSituations).on('change', function () { cfg.maxSituations = clamp(this.value, 0, 6, WORLD_DEFAULTS.maxSituations); this.value = cfg.maxSituations; save(); rescan(); });
    $('#mha_router_world_rules').val(cfg.maxRules).on('change', function () { cfg.maxRules = clamp(this.value, 0, 6, WORLD_DEFAULTS.maxRules); this.value = cfg.maxRules; save(); rescan(); });
    $('#mha_router_world_theory').val(cfg.maxTheory).on('change', function () { cfg.maxTheory = clamp(this.value, 0, 6, WORLD_DEFAULTS.maxTheory); this.value = cfg.maxTheory; save(); rescan(); });
    $('#mha_router_own_org').prop('checked', cfg.ownOrganisation).on('change', function () { cfg.ownOrganisation = this.checked; save(); rescan(); });
    $('#mha_router_hide_later').prop('checked', cfg.hideLater).on('change', function () { cfg.hideLater = this.checked; save(); rescan(); });
    $('#mha_router_past_budget').prop('checked', cfg.pastBudget).on('change', function () { cfg.pastBudget = this.checked; save(); rescan(); });

    $('#mha_router_facts').on('change', function () {
        const next = chatPrefs();
        next.facts = cleanFacts(this.value);
        saveChatPrefs(next);
        this.value = next.facts.join('\n');
        renderChatControls();
        rescan();
    });
    const swapField = () => String($('#mha_router_swaps').val() ?? '').split('\n');
    $('#mha_router_swaps').on('change', () => setSwaps(swapField(), $('#mha_router_swaps_all').prop('checked')));
    $('#mha_router_swaps_all').on('change', function () { setSwaps(swapField(), this.checked); });
    $('#mha_router_whatif_auto').on('change', function () { cfg.autoWhatIfs = this.checked; save(); rescan(); });
    $('#mha_router_whatif_add').on('change', function () {
        const id = String(this.value);
        if (id) changePrefs(next => { next.branches = [...new Set([...next.branches, id])]; next.off = next.off.filter(x => x !== id); });
    });
    $('#mha_router_era').on('change', function () {
        const raw = String(this.value).trim();
        const era = raw ? normalizeEra(raw) : '';
        if (raw && !era) {
            globalThis.toastr?.warning('Use an era code such as MHA-09, MHA-FILM-02 or MHA-VIG-03.', 'MHA - Helper Bot Extension');
            this.value = chatPrefs().eraOverride;
            return;
        }
        const next = chatPrefs();
        next.eraOverride = era;
        this.value = era;
        saveChatPrefs(next);
        rescan();
    });

    const find = () => {
        const index = firstIndex();
        const out = $('#mha_router_find_results').empty();
        if (!index) {
            out.append('<small>Open an MHA chat first so the story book is loaded.</small>');
            return;
        }
        const results = searchTitles(index, String($('#mha_router_find').val()));
        if (!results.length) out.append('<small>No scene title matches that.</small>');
        for (const r of results) {
            const row = $('<div class="mha-router-item"></div>');
            row.append($('<span></span>').text(`${r.era ?? 'What-if'} · ${r.title}`));
            row.append($('<div class="menu_button mha-router-small">Pin</div>').on('click', () => {
                const next = chatPrefs();
                next.pins = [...new Set([...next.pins.map(Number), r.uid])];
                saveChatPrefs(next);
                out.empty();
                rescan();
            }));
            out.append(row);
        }
    };
    $('#mha_router_find_button').on('click', find);
    $('#mha_router_find').on('keydown', event => { if (event.key === 'Enter') find(); });
    $('#mha_router_refresh').on('click', rescan);
}

// ---------------------------------------------------------------------------------------------------------------
// Slash commands
// ---------------------------------------------------------------------------------------------------------------

function statusText() {
    return [installedVersion ? staleText() : '', statusBody()].filter(Boolean).join('\n\n');
}

function statusBody() {
    const d = lastDecision;
    if (!supported) return 'MHA - Helper Bot Extension: this SillyTavern version is too old (no WORLDINFO_ENTRIES_LOADED event).';
    if (!d || !(d.worlds.story.length + d.worlds.characters.length + d.worlds.world.length)) return 'MHA - Helper Bot Extension: no MHA story, characters or world lorebook is active in this chat.';
    if (d.stale) return `MHA - Helper Bot Extension: ${NOT_YET}`;
    if (d.otherWorld) return `MHA - Helper Bot Extension: ${otherWorldLines(d).join('\n')}`;
    const parts = d.unsure ? [UNSURE] : [];
    if (d.worlds.story.length && !d.storyOn) parts.push('Story routing is switched off.');
    for (const book of d.books) {
        const r = book.result;
        const picks = r.picks.map(p => `- [${p.reason}] ${p.era ? `${p.era} · ` : ''}${p.title}${p.elsewhere ? ' (marked: elsewhere)' : ''}`).join('\n');
        const choice = r.eraKnown && r.choice && r.choice.status !== 'off' ? `\n${choiceText(r)}` : '';
        const ending = r.menu?.ending ? `\n${endingText(r)}` : '';
        const playedCount = (r.menu?.played?.length ?? 0) + (r.menu?.playedEarlier ?? 0);
        const playedLine = playedCount ? `\n${playedCount} ${playedCount === 1 ? 'scene' : 'scenes'} of ${r.era} already played in this chat: not offered again.` : '';
        parts.push(`${book.world}: era ${r.era ?? 'unknown'} (${r.eraSource})${choice}${ending}${playedLine}\n${picks}`);
    }
    if (d.worlds.characters.length && !d.charactersOn) parts.push('Character routing is switched off.');
    for (const { world, result } of d.characters) {
        if (!result.active) {
            parts.push(`${world}: no era yet, using its own keys.`);
            continue;
        }
        const picks = result.picks.map(p => `- [${p.reason}] ${p.title}${p.cut ? ` (${sectionsText(p)})` : ''}`).join('\n');
        parts.push(`${world}: ${result.people.filter(p => p.entries?.length).map(p => p.label).join(', ') || 'nobody from the book in the scene'}\n${picks}`);
        const held = heldText(result);
        if (held.length) parts.push(held.join('\n'));
        const tracked = result.people.filter(p => p.entries?.length && p.source === 'placed in the scene by the tracker').map(p => p.label);
        if (tracked.length) parts.push(`Not in the Cast line, placed in the scene by the tracker: ${tracked.join(', ')}.`);
        if (result.dossierMisses?.length) parts.push(`No dossier exists for: ${result.dossierMisses.join(', ')}.`);
    }
    if (dossierAsk.length) parts.push(`Dossier going out with the next reply (/mha-dossier): ${dossierAsk.join(', ')}.`);
    if (d.fronts) parts.push([frontsHead(d.fronts), d.fronts.here.length ? `Left out, the player is there: ${d.fronts.here.join('; ')}` : '', d.fronts.text].filter(Boolean).join('\n'));
    if (d.earlier) parts.push(`${earlierLine(d.earlier)}\n${d.earlier.text}`);
    if (d.player && d.storyOn) parts.push(playedLine(d.player));
    if (d.swaps?.length) parts.push(d.swaps.map(swapText).join('\n'));
    if (d.whatIfs?.length) parts.push(whatIfLine(d));
    if (d.changed?.list.length) parts.push(`Changed in this story, as the bot has noted it (/mha-changed strikes one out):\n${changesList(d.changed.list)}`);
    if (d.facts) parts.push(`Facts of this story: ${d.facts.lines} sent with every reply (about ${Math.round(d.facts.chars / 4)} tokens). /mha-fact lists them.`);
    if (d.worlds.world.length && !d.worldOn) parts.push('World routing is switched off.');
    for (const { world, result } of d.atlas) {
        if (!result.active) {
            parts.push(`${world}: no era yet, using its own keys.`);
            continue;
        }
        parts.push(`${world}:\n${result.picks.map(p => `- [${p.reason}${p.term ? `: ${p.term}` : ''}] ${p.title}`).join('\n') || '- nothing in play'}`);
    }
    if (d.later?.lines) parts.push(`Left out of ${d.later.entries} world ${d.later.entries === 1 ? 'entry' : 'entries'}: ${d.later.lines} ${d.later.lines === 1 ? 'line' : 'lines'} dated later than ${d.state?.era ?? 'now'}.`);
    if (d.later?.portraitLines) parts.push(`Left out of ${d.later.portraits} character ${d.later.portraits === 1 ? 'portrait' : 'portraits'}: ${d.later.portraitLines} ${d.later.portraitLines === 1 ? 'line' : 'lines'} dated later than ${d.state?.era ?? 'now'}.`);
    return parts.join('\n\n');
}

/**
 * SillyTavern passes a command's answer on to the next command in the line and shows nothing of it, so a command
 * typed by itself seemed to have done nothing. A short answer comes as a notice, a long one in a window.
 */
function showAnswer(answer) {
    const { callGenericPopup, POPUP_TYPE } = ctx();
    const title = 'MHA - Helper Bot Extension';
    if (answer.length > 600 && callGenericPopup && POPUP_TYPE) {
        // Not awaited: the command is done, whether the window is still open or not.
        callGenericPopup(`<h3>${title}</h3><div class="mha-router"><div class="mha-router-menu">${escapeHtml(answer)}</div></div>`, POPUP_TYPE.TEXT, '', { allowVerticalScrolling: true, leftAlign: true, wide: true });
    } else {
        globalThis.toastr?.info(escapeHtml(answer).replaceAll('\n', '<br>'), title, { escapeHtml: false, timeOut: 4000 + 30 * answer.length });
    }
    return answer;
}

function registerCommands() {
    const { SlashCommandParser, SlashCommand, SlashCommandArgument, ARGUMENT_TYPE } = ctx();
    if (!SlashCommandParser || !SlashCommand) return;
    const text = description => [SlashCommandArgument.fromProps({ description, typeList: [ARGUMENT_TYPE.STRING], isRequired: false })];
    const add = props => SlashCommandParser.addCommandObject(SlashCommand.fromProps({ ...props, callback: async (args, value) => showAnswer(await props.callback(args, value)) }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'mha-notebook',
        callback: () => { notebook.open(); return ''; },
        returns: 'nothing',
        helpString: 'Opens the Hero notebook: the scene, the story map, the characters and the settings of the MHA extension in one window.',
    }));

    add({
        name: 'mha-story',
        callback: async () => { await rescan(); return statusText(); },
        returns: 'the era and the story, character and world entries the router has active',
        helpString: 'Shows which MHA story, character and world entries the router has switched on for the current moment.',
    });
    add({
        name: 'mha-pin',
        callback: async (_args, value) => {
            const index = firstIndex();
            const query = String(value ?? '').trim();
            if (!index) return 'Open an MHA chat first so the story book is loaded.';
            if (!query) return 'Give part of a scene title, for example: /mha-pin Hawks offers Jin a way out';
            const best = searchTitles(index, query, 1)[0];
            if (!best) return `No scene title matches "${query}".`;
            const next = chatPrefs();
            next.pins = [...new Set([...next.pins.map(Number), best.uid])];
            saveChatPrefs(next);
            await rescan();
            return `Pinned: ${best.era ?? 'What-if'} · ${best.title}`;
        },
        unnamedArgumentList: text('part of a scene title'),
        returns: 'the scene that was pinned',
        helpString: 'Keeps one MHA story scene active in this chat until you unpin it.',
    });
    add({
        name: 'mha-unpin',
        callback: async () => {
            const next = chatPrefs();
            const count = next.pins.length;
            next.pins = [];
            saveChatPrefs(next);
            await rescan();
            return `Unpinned ${count} scene${count === 1 ? '' : 's'}.`;
        },
        returns: 'how many scenes were unpinned',
        helpString: 'Removes every pinned MHA story scene from this chat.',
    });
    add({
        name: 'mha-dossier',
        callback: async (_args, value) => {
            const raw = String(value ?? '').trim();
            if (!raw || /^(?:clear|none|cancel)$/i.test(raw)) {
                const had = dossierAsk.length;
                dossierAsk = [];
                await rescan();
                return had ? 'No dossier will be sent with the next reply.' : 'Give a name, for example: /mha-dossier Mirko';
            }
            if (settings().dossiers === 'off') return 'Dossiers are switched off in the extension panel (Characters lorebook → Dossiers).';
            const rules = bookInfo.get(lastDecision?.worlds?.characters?.[0])?.index ?? shipped.characters;
            if (!rules) return 'Open an MHA chat first so the characters book is loaded.';
            const dossier = findDossier(rules, raw);
            if (!dossier) return `There is no dossier for "${raw}". Dossiers exist for side characters; the main cast use portraits and states.`;
            if (!dossierAsk.includes(dossier.person)) dossierAsk = [...dossierAsk, dossier.person];
            await rescan();
            return `${dossier.person}: the dossier goes out with your next message (about ${Math.round(dossier.chars / 4).toLocaleString('en-US')} tokens). It tells this person's whole story, later events included.`;
        },
        unnamedArgumentList: text('a name, or "clear"'),
        returns: 'whose dossier will be sent',
        helpString: 'Sends one person\'s dossier (their page plus their whole history, later events included) with the next reply. "/mha-dossier clear" takes it back.',
    });
    add({
        name: 'mha-fact',
        callback: async (_args, value) => {
            const raw = String(value ?? '').trim();
            const next = chatPrefs();
            const listing = () => (next.facts.length ? next.facts.map((f, i) => `${i + 1}. ${f}`).join('\n') : 'This chat has no facts. Add one with /mha-fact followed by the fact.');
            if (!raw || /^list$/i.test(raw)) return listing();
            if (/^clear$/i.test(raw)) {
                next.facts = [];
            } else {
                const remove = /^(?:remove|delete|del)\s+(\d{1,2})$/i.exec(raw);
                if (remove) {
                    const at = Number(remove[1]) - 1;
                    if (at < 0 || at >= next.facts.length) return `There is no fact number ${remove[1]}.\n${listing()}`;
                    next.facts = next.facts.filter((_f, i) => i !== at);
                } else {
                    if (next.facts.length >= FACTS_LIMIT.lines) return `This chat already has ${FACTS_LIMIT.lines} facts, which is the limit. Remove one first with /mha-fact remove and its number.`;
                    next.facts = cleanFacts([...next.facts, raw]);
                }
            }
            saveChatPrefs(next);
            renderChatControls();
            await rescan();
            return listing();
        },
        unnamedArgumentList: text('a fact of this story, or "list", "remove 2", "clear"'),
        returns: 'the facts of this chat',
        helpString: 'Adds a fact of this story that differs from canon ("Twice is alive"). The facts of the chat are sent with every reply as the player\'s continuity decisions. "/mha-fact" alone lists them, "/mha-fact remove 2" takes one out, "/mha-fact clear" empties the list.',
    });
    add({
        name: 'mha-changed',
        callback: async (_args, value) => {
            const raw = String(value ?? '').trim();
            if (lastDecision?.stale) await rescan();
            const list = () => lastDecision?.changed?.list ?? [];
            const player = () => lastDecision?.player;
            const listing = () => [playedLine(player()), list().length ? changesList(list()) : 'The bot has noted no changes in this story so far.'].filter(Boolean).join('\n');
            if (!raw || /^list$/i.test(raw)) return listing();
            const next = chatPrefs();
            const remove = /^(?:remove|delete|del)\s+(\d{1,2})$/i.exec(raw);
            if (/^restore$/i.test(raw)) next.struck = [];
            else if (/^(?:remove|delete|del)\s+me$/i.test(raw) && player()?.said) next.struck = [...next.struck, player().said];
            else if (remove && list()[Number(remove[1]) - 1]) next.struck = [...next.struck, changeKey(list()[Number(remove[1]) - 1])];
            else return `Nothing to do for "${raw}".\n${listing()}`;
            saveChatPrefs(next);
            await rescan();
            return listing();
        },
        unnamedArgumentList: text('"list", "remove 2", "remove me" or "restore"'),
        returns: 'what this story has changed',
        helpString: 'Lists what this story has changed about people against canon, as the bot has noted it: a lasting injury, a power come early, a death that did not happen. The notes go back to the bot with every reply. "/mha-changed remove 2" strikes one out, "/mha-changed remove me" has the bot say again whom you play, "/mha-changed restore" brings back all that were struck out.',
    });
    add({
        name: 'mha-swap',
        callback: async (_args, value) => {
            const raw = String(value ?? '').trim();
            if (!lastDecision || lastDecision.stale) await rescan();
            const listing = () => (lastDecision?.swaps?.length ? lastDecision.swaps.map(swapText).join('\n') : 'Everybody is as in canon here. Try /mha-swap Shoto Todoroki = Shoko');
            if (!raw || /^list$/i.test(raw)) return listing();
            const next = chatPrefs();
            if (/^clear$/i.test(raw)) {
                next.swaps = [];
            } else {
                const off = /^(?:off|remove|delete|del)\s+(.+)$/i.exec(raw);
                const person = swapPerson(off ? off[1] : raw);
                if (!person) return `The characters book knows nobody by that name. Use the name canon has, for example: /mha-swap Shoto Todoroki = Shoko`;
                const others = swapLines(next).filter(line => swapPerson(line)?.id !== person.id);
                next.swaps = off ? others : [...others, raw];
                next.swapsOff = off ? [...new Set([...next.swapsOff, person.id])] : next.swapsOff.filter(id => id !== person.id);
            }
            saveChatPrefs(next);
            await rescan();
            renderChatControls();
            return listing();
        },
        unnamedArgumentList: text('a canon name, "name = new name", "name = new name; description", "off name", "list" or "clear"'),
        returns: 'who is of the other sex in this chat',
        helpString: 'Makes somebody from canon a girl or a boy in this chat, with another name if you like: "/mha-swap Shoto Todoroki = Shoko". A description can follow: "/mha-swap Shoto Todoroki = Shoko; short hair, quiet, blunt". The pages about them are read in the right words before they go to the bot. "/mha-swap off Shoto" takes it back, "/mha-swap" alone lists who is swapped.',
    });
    add({
        name: 'mha-whatif',
        callback: async (_args, value) => {
            const raw = String(value ?? '').trim();
            if (!lastDecision || lastDecision.stale) await rescan();
            const all = whatIfsHere();
            if (!all.size) return 'The MHA lorebooks in use have no what-if pages.';
            const listing = () => (lastDecision?.whatIfs?.length ? whatIfLine(lastDecision) : 'No what-if holds in this chat.');
            if (!raw) return `${listing()}\nThere are: ${[...all.values()].map(w => w.title).join('; ')}.`;
            const off = /^(?:off|remove|delete|del)\s+(.+)$/i.exec(raw);
            // The title with the most of the words that were typed.
            const wanted = normalizeName(off ? off[1] : raw).split(' ').filter(w => w.length > 2);
            const best = [...all].map(([id, w]) => { const words = normalizeName(`${w.title} ${BY_ID.get(id)?.name ?? ''} ${id.replace(/_/g, ' ')}`).split(' '); return [id, wanted.filter(x => words.some(y => y === x || (x.length > 3 && y.startsWith(x)))).length]; }).sort((a, b) => b[1] - a[1]);
            if (!best[0]?.[1]) return `No what-if matches "${raw}".\nThere are: ${[...all.values()].map(w => w.title).join('; ')}.`;
            const id = best[0][0], next = chatPrefs();
            next.branches = off ? next.branches.filter(x => x !== id) : [...new Set([...next.branches, id])];
            next.off = off ? [...new Set([...next.off, id])] : next.off.filter(x => x !== id);
            saveChatPrefs(next);
            await rescan();
            renderChatControls();
            return `${off ? 'As in canon again: not' : 'Switched on:'} ${whatIfTitle(id)}.\n${listing()}`;
        },
        unnamedArgumentList: text('a what-if ("Magne lives"), or "off" and its name'),
        returns: 'the what-ifs that hold in this chat',
        helpString: 'Tells the lorebooks where this story has left canon for good: "/mha-whatif Magne lives". The pages then tell it that way. "/mha-whatif off Magne" goes back to canon, "/mha-whatif" alone lists what holds and what there is.',
    });
    add({
        name: 'mha-era',
        callback: async (_args, value) => {
            const raw = String(value ?? '').trim();
            const next = chatPrefs();
            if (!raw || /^auto(matic)?$/i.test(raw)) {
                next.eraOverride = '';
                saveChatPrefs(next);
                await rescan();
                return 'Era is read from the HUD again.';
            }
            const era = normalizeEra(raw);
            if (!era) return 'Use an era code such as MHA-09, MHA-FILM-02 or MHA-VIG-03, or "auto".';
            next.eraOverride = era;
            saveChatPrefs(next);
            await rescan();
            return `Era fixed to ${era} for this chat.`;
        },
        unnamedArgumentList: text('an era code, or "auto"'),
        returns: 'the era now in use',
        helpString: 'Fixes the story era for this chat, or returns to reading it from the HUD with "auto".',
    });
}

// ---------------------------------------------------------------------------------------------------------------
// Start-up
// ---------------------------------------------------------------------------------------------------------------

/** Runs just before the World Info scan of a real generation, with the exact messages that will be sent. */
globalThis.mhaStoryRouterInterceptor = async function (chat, _contextSize, _abort, type) {
    try {
        generation ??= { type, dryRun: false, at: Date.now() };
        generation.at = Date.now();
        generation.core = chat.filter(m => m && !m.is_system).map(m => ({ mes: String(m.mes ?? ''), is_user: !!m.is_user }));
    } catch (error) {
        console.error(LOG, 'interceptor failed', error);
    }
};

jQuery(() => {
    try {
        const { eventSource, eventTypes } = ctx();
        settings();
        supported = !!eventTypes.WORLDINFO_ENTRIES_LOADED;

        eventSource.on(eventTypes.GENERATION_STARTED, (type, _options, dryRun) => { generation = { type, dryRun: !!dryRun, at: Date.now(), core: null }; checkVersion(); });
        // A dossier asked for with /mha-dossier goes out with one real reply. Dry runs (previews) do not use it up.
        eventSource.on(eventTypes.GENERATION_ENDED, () => { if (generation && !generation.dryRun && generation.type !== 'quiet') dossierAsk = []; generation = null; if (notebook.isOpen()) setTimeout(rescan, 300); });
        eventSource.on(eventTypes.GENERATION_STOPPED, () => { generation = null; });
        if (supported) eventSource.on(eventTypes.WORLDINFO_ENTRIES_LOADED, lists => {
            try {
                onEntriesLoaded(lists);
            } catch (error) {
                // Never block a reply: on any failure the story book simply falls back to its own keys.
                console.error(LOG, 'routing failed, leaving the lorebook untouched', error);
                applyMenu(null);
            }
        });
        eventSource.on(eventTypes.WORLDINFO_UPDATED, name => { indexCache.delete(name); situationCache.delete(name); placeCache.delete(name); bookInfo.delete(name); datedText.delete(name); });
        // A menu built for one chat must not reach another: it is rebuilt by the next scan of an MHA chat.
        eventSource.on(eventTypes.CHAT_CHANGED, () => {
            generation = null;
            dossierAsk = [];
            applyMenu(null);
            // What was picked belongs to the chat before; which books are on is still known, their link to that chat is not.
            if (lastDecision) lastDecision = { ...lastDecision, stale: true, worlds: { ...lastDecision.worlds, attached: false } };
            setTimeout(() => { renderChatControls(); renderStatus(); }, 0);
            checkVersion();
        });

        const host = document.getElementById('extensions_settings2') ?? document.getElementById('extensions_settings');
        if (host) {
            host.insertAdjacentHTML('beforeend', PANEL_HTML);
            bindPanel();
            renderChatControls();
            renderStatus();
        }
        addNotebookButtons();
        registerCommands();
        loadFacts();
        // Write upgraded settings back once SillyTavern has finished starting (it ignores saves before that).
        eventSource.on(eventTypes.APP_READY, () => {
            if (!settingsUpgraded) return;
            settingsUpgraded = false;
            ctx().saveSettingsDebounced();
        });
        console.log(LOG, `ready, version ${VERSION}`);
    } catch (error) {
        console.error(LOG, 'failed to start', error);
    }
});
