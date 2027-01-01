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
import { CHARS_PER_TOKEN, roomWarning, DEFAULT_SETTINGS, SENSITIVITY, ERA_CALENDAR, MAIN_EVENT, mainEventOver, followingEra, restage, runThrough, indexing, showsThisWorld, isNotEnglish, isFewWords, isTooLittle, NOT_SURE_NOTE, readState, earlierCodes, readChanges, parseHud, readProgress, sceneTrail, isManual, startScene, readTracker, select, rankScenes, searchTitles, storyView, normalizeEra, scenesElsewhere, earlierYears, memoryScene, afterFlashback, ELSEWHERE_NOTE, MEMORY_NOTE, cleanFacts, factsLeftOut, formatFacts, FACTS_LIMIT, quirkRulesText, quirkRulesAbout, withoutTheirs } from './core.js';
import { CHARACTER_DEFAULTS, buildCharacterIndex, playerIn, withoutNames, withoutSharedNames, selectCharacters, isCharactersBook, findDossier, dossierPagesToKeep, pageExtrasOf, findMentions, namesSomeone, normalizeName, readingRecords, addStartingStates, cutRecord, whatIfsNow, whoIsPlayed, isEverydayName } from './characters.js';
import { WORLD_DEFAULTS, buildWorldIndex, buildPlaceIndex, selectWorld, worldView, isWorldBook, matchTextOf, hideLaterLines, periodNumber, undatedQuirkPage, placesOfLocation } from './world.js';
import { FRONTS_DEFAULTS, readTimetables, frontsNow, leftBehind, battleNow, eventStates, deadNames, spanOf } from './fronts.js';
import { mapPrefs, placeOf } from './map.js';
import { hasEmbeddedRules, charactersFactsFromEntries, worldFactsFromEntries } from './embedded.js';
import { WHATIF_DEFAULTS, WHAT_IFS, BY_ID, BRANCHES, allowed, applyEdits, withoutGone } from './whatif.js';
import { NOTEBOOK_DEFAULTS, sideOf } from './looks.js';
import { createNotebook } from './notebook.js';
import { FOLDER, LOOK_TITLES, choosePicture, createPictureFolder, fileNameFor, lookNow, lookOfPlace, plainName, readFileName, sortPictures, stateCode, wornIn } from './pictures.js';
import { EPISODE_FOLDER, chooseEpisode, sortEpisodes } from './episodes.js';
import { PACK_FAULTS, addPack } from './pack.js';
import { OPENING, RECAP_MAX, RECAP_SIZES, endMark, ownEnd, ownRecap, readDiary, recapNote, recapPart, recapText, slimChat, tokensOf } from './diary.js';
import { bookHtml, cleanStars, findMoments, glanceOf, numbersOf, peopleMet, starOf, starred, toggleStar, turnsOf } from './chronicle.js';
import { LICENSES, drawLicense, guessLicense, licenseMessage, licenseNow, licensePrefs, licenseText } from './license.js';
import { createSceneBar, shortPlace } from './scenebar.js';
import { FREEDOMS, RE_NO_NAME, blankGreeting, changesOf, commandOf, rolesIn, startMessage } from './quickstart.js';
import { asMessage, guessYou, newsPrefs } from './news.js';
import { PLACE_FOLDER, choosePlace, sortPlaces } from './places.js';
import { LOOKS_MAX, canonNames, formatSwaps, idOf, pageOwners, parseSwaps, peopleTable, personOf, recastText, renameIn, swapsNow } from './recast.js';

const MODULE = 'mha_story_router';
const LOG = '[MHA - Helper Bot Extension]';
const SCENE_BASE_ORDER = 210;
/**
 * The version of the code in this file, the same as in manifest.json (tests/version_try.mjs checks that they
 * agree). A browser tab keeps running the code it loaded: after an update the files on disk are newer than the
 * tab until the page is refreshed, and a tab left open runs the old code for as long as it stays open.
 */
const VERSION = '1.49.3';
/** How often, at most, the files on disk are looked at. */
const VERSION_CHECK_MS = 60000;
/** Bumped when a default changes, so settings saved by an older version are brought up to date once. */
const SETTINGS_VERSION = 3;
const FRESH_MS = 120000;

/** @type {Map<string, {index: object, count: number}>} */
const indexCache = new Map();
/** Rule tables shipped with the extension, for the original regex-keyed characters and world books. */
const shipped = { characters: null, world: null };
/** What was worked out line by line for people whose pages are often read in the other sex (see recastText in recast.js). */
let wordTables = {};
/** Pages already read for the people who are of the other sex in this chat. */
let turned = { who: '', table: null, pages: new Map() };
/** @type {Map<string, {index: object, count: number}>} Wording index of each world book's situation entries */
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
/** Per characters book, the text of its pages by uid with their what-if changes: what a state says of somebody's clothes is read from it (see dress). */
const pageText = new Map();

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
/** Those that went out last, and the number of the reply they went out for: they belong to every version of it. */
let dossierSent = { names: [], at: -1 };
/** What the reply being written was given of them. One asked for since then is still to go out. */
let dossierGoing = null;
/** The number of the message being written. Another version of a reply, or its second half, has the number of that reply. */
const replyNumber = () => (ctx().chat?.length ?? 0) - (/^(?:swipe|continue|append)/.test(generation?.type ?? '') ? 1 : 0);
const dossiersNow = () => (generation && /^(?:swipe|regenerate|continue|append)/.test(generation.type ?? '') && dossierSent.at === replyNumber() ? [...new Set([...dossierSent.names, ...dossierAsk])] : dossierAsk);
/** How many tokens the prompt may have, as SillyTavern says before each reply; 0 until then. And what was set in its settings then. */
let contextSize = 0, contextSet = 0;
/** The context size in SillyTavern's settings, for a chat completion less the response length. */
const sizeSet = () => { const c = ctx(), o = c.chatCompletionSettings; return c.mainApi === 'openai' ? (Number(o?.openai_max_context) || 0) - (Number(o?.openai_max_tokens) || 0) : Number(c.maxContext) || 0; };
/** How many tokens the next prompt may have: what the last one was given, and what the player has changed in the settings since. */
const roomNow = () => (contextSize ? Math.max(1, contextSize + sizeSet() - contextSet) : 0);
/** How much text the pages hold that a decision has chosen, before anything of them is held back. */
const textChosen = d => [d.books, d.characters, d.atlas].flatMap(x => x ?? []).reduce((n, b) => n + (b.result?.picks ?? []).reduce((m, p) => m + (p.chars ?? 0), 0), 0);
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
        // Which of them came with the first message of the quick start.
        opener: Array.isArray(saved.opener) ? saved.opener.map(String) : [],
        // Changes the bot has noted (see readChanges in core.js) that the player has struck out.
        struck: Array.isArray(saved.struck) ? saved.struck.map(String) : [],
        // What-ifs the player has switched off: nothing in the chat switches them on again (see whatif.js).
        off: Array.isArray(saved.off) ? saved.off.map(String) : [],
        // Who is of the other sex or goes by another name here, line by line (see recast.js); null: whoever is in every chat.
        swaps: Array.isArray(saved.swaps) ? saved.swaps.map(String) : null,
        swapsOff: Array.isArray(saved.swapsOff) ? saved.swapsOff.map(String) : [],
        // How often the bot was asked about a turning point that this chat had behind it before it could be asked.
        asked: saved.asked && typeof saved.asked === 'object' && !Array.isArray(saved.asked) ? { ...saved.asked } : {},
        // "The story so far" for the bot (diary.js): how long, the player's own wording of it, and which part of the story this chat is.
        diary: {
            recap: Object.hasOwn(RECAP_SIZES, saved.diary?.recap) ? saved.diary.recap : '',
            text: typeof saved.diary?.text === 'string' ? saved.diary.text.slice(0, RECAP_MAX) : '',
            upTo: Math.max(0, Math.round(Number(saved.diary?.upTo)) || 0),
            // The moment that wording ends at.
            end: typeof saved.diary?.end === 'string' ? saved.diary.end.slice(0, 400) : '',
            part: Math.max(1, Math.round(Number(saved.diary?.part)) || 1),
            // The moments the player has marked (chronicle.js).
            stars: cleanStars(saved.diary?.stars),
        },
        // What the player has written on their hero license by hand (license.js).
        license: licensePrefs(saved.license),
        // What the player has set on the map of Japan by hand (map.js).
        map: mapPrefs(saved.map),
        // What the newspaper knows about the player, and the articles they have struck out (news.js).
        news: newsPrefs(saved.news),
    };
}

/** What a struck-out change is remembered by: the same note under the same name, wherever it stands in the chat. */
const changeKey = c => `${c.name}|${c.text}`;

/** The lines of the "Gender swap" field that count in this chat. */
const swapLines = prefs => prefs.swaps ?? (Array.isArray(settings().swapsEverywhere) ? settings().swapsEverywhere.map(String) : []);

function saveChatPrefs(prefs) {
    const c = ctx();
    if (!c.chatMetadata) return;
    // A fact the player has taken out of the list is not the first message's any more: written again by hand, it is theirs.
    if (prefs.opener?.length) prefs.opener = prefs.opener.filter(f => prefs.facts.includes(f));
    c.chatMetadata[MODULE] = prefs;
    c.saveMetadataDebounced();
}

// ---------------------------------------------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------------------------------------------

const isStoryEntry = e => !!(e && typeof e === 'object' && e.extensions && typeof e.extensions.mha_story === 'object' && e.extensions.mha_story);

/**
 * A book is read once, before its first use. That takes some seconds, so it is done in small steps while nobody is
 * waiting (see readAhead); a message sent before that is over does the steps that are left.
 * What is being read of a book → its steps, and the mark of the edition.
 * @type {Map<string, {mark: number, run: Generator}>}
 */
const reading = new Map();

/**
 * What tells one edition of a book from another: how long every entry is, and what its rules hold. SillyTavern says nothing
 * when a new edition is imported over the old one, and both usually have the same number of entries.
 */
const marks = new WeakMap();
function markOf(entries) {
    let mark = marks.get(entries);
    if (mark !== undefined) return mark;
    mark = entries.length;
    for (const e of entries) {
        const meta = e?.extensions?.mha_story ?? e?.extensions?.mha_router;
        let size = (e?.content?.length ?? 0) * 31 + (e?.comment?.length ?? 0);
        if (meta?.kind === 'timetable') size += JSON.stringify(meta).length;
        else for (const key in meta) { const v = meta[key]; size += typeof v === 'string' ? v.length : Array.isArray(v) ? 7 * v.length + (typeof v[0] === 'string' ? v[0].length : 0) : typeof v === 'number' ? v : 1; }
        mark = (mark + Math.imul((Number(e?.uid) || 0) + 1, 2 * size + 1)) | 0;
    }
    marks.set(entries, mark);
    return mark;
}
/** Books whose text something else changes for every scan are not read again and again: after three times in a row their number of entries has to do. */
const rereads = new Map();
/** What is known of a book already, as long as it is still the same one. */
function known(what, cache, world, entries) {
    const cached = cache.get(world);
    if (!cached || cached.count !== entries.length) return null;
    const key = `${what} ${world}`, times = rereads.get(key) ?? 0;
    if (cached.mark === markOf(entries)) { rereads.delete(key); return cached; }
    if (times >= 3) return cached;
    rereads.set(key, times + 1);
    return null;
}

/** The steps of one piece of that reading: those already begun, if the book is still the same. */
function stepsOf(what, world, mark, begin) {
    const key = `${what} ${world}`;
    let steps = reading.get(key);
    if (!steps || steps.mark !== mark) reading.set(key, steps = { mark, run: begin() });
    return steps;
}

function finish(what, world, mark, begin) {
    const steps = stepsOf(what, world, mark, begin);
    try {
        return runThrough(steps.run);
    } finally {
        if (reading.get(`${what} ${world}`) === steps) reading.delete(`${what} ${world}`);
    }
}

/** How long after a chat was opened the books are read, so that the chat itself comes up first; in milliseconds. */
const AHEAD_AFTER = 1200;

/** How long the page may be kept busy at one go while a book is read ahead, in milliseconds. */
const READ_SLICE = 20;

/** The same while a message waits for the book: longer slices, for the page has nothing better to do, but it still answers. */
const HURRY_SLICE = 120;
let hurry = false;

/** Lets the page do what it has to. A timer is held back to once a second in a tab nobody looks at, so a waiting message does without. */
const breathe = () => new Promise(resolve => {
    if (!hurry || typeof MessageChannel !== 'function') return void setTimeout(resolve, 0);
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { port1.close(); resolve(); };
    port2.postMessage(0);
});

/** The same with a pause after every slice. Whoever needs the result before that finishes it (see finish). */
async function finishSlowly(what, world, mark, begin) {
    const steps = stepsOf(what, world, mark, begin), key = `${what} ${world}`;
    while (reading.get(key) === steps) {
        const until = performance.now() + (hurry ? HURRY_SLICE : READ_SLICE);
        try {
            while (performance.now() < until) if (steps.run.next().done) { reading.delete(key); return; }
        } catch (error) {
            reading.delete(key);
            throw error;
        }
        await breathe();
    }
}

/** Whether one of the MHA books in a scan has not been read yet. */
const isUnread = lists => [lists?.globalLore, lists?.characterLore, lists?.chatLore, lists?.personaLore].some(list => Array.isArray(list) && list.some(e => (e?.extensions?.mha_story || e?.extensions?.mha_router) && !bookInfo.has(e.world)));

/** The lorebooks that are on: the general ones, and those of the characters, the chat and the persona. */
function booksInUse() {
    const general = Array.isArray(worldInfo?.selected_world_info) ? worldInfo.selected_world_info : [];
    return [...new Set([...general, ...linkedBooks()])];
}

/** Whether the books are being read ahead right now, and whether another chat was opened meanwhile. */
let readingAhead = null, readOn = false;

/** Reads the MHA books before the first message needs them, so that the page does not stand still then. */
function readAhead() {
    if (readingAhead) { readOn = true; return readingAhead; }
    return readingAhead = readBooks().finally(() => { readingAhead = null; if (readOn) { readOn = false; setTimeout(readAhead, 0); } });
}

/** How long a message waits for the books at most; what is not read by then is read at one go, as it always was. In milliseconds. */
const WAIT_FOR_BOOKS = 60000;

/** A message is on its way before the books have been read: the rest is read now, with the page alive. Everybody who waits, waits for the same reading. */
let waiting = null;
const booksReady = () => (waiting ??= hurryUp().finally(() => { waiting = null; }));
async function hurryUp() {
    let timer;
    hurry = true;
    try {
        const late = new Promise(resolve => { timer = setTimeout(resolve, WAIT_FOR_BOOKS, true); });
        // One reading may be of the books of the chat before: then once more.
        for (let i = 0; i < 2; i++) if (await Promise.race([readAhead().then(() => false), late])) return;
    } finally {
        clearTimeout(timer);
        hurry = false;
    }
}

async function readBooks() {
    const c = ctx(), cfg = settings();
    if (typeof c.loadWorldInfo !== 'function' || !(cfg.enabled || cfg.routeWorld || cfg.routeCharacters)) return;
    try {
        for (const world of booksInUse()) {
            // One that was looked at already is ready, or is none of ours.
            if (bookInfo.has(world)) continue;
            const book = await c.loadWorldInfo(world);
            const entries = Object.values(book?.entries ?? {}).map(e => ({ ...e, world }));
            if (!entries.some(e => e.extensions?.mha_story || e.extensions?.mha_router)) continue;
            await finishSlowly('kind', world, markOf(entries), () => classifying(world, entries));
            const kind = bookInfo.get(world)?.kind;
            if (kind === 'story' && cfg.enabled) {
                const story = entries.filter(isStoryEntry);
                if (!indexCache.has(world)) await finishSlowly('story', world, markOf(story), () => indexingStory(world, story));
            }
            if (kind === 'world' && cfg.routeWorld && !situationCache.has(world)) await finishSlowly('notes', world, markOf(entries), () => indexingNotes(world, entries));
            if (kind === 'world' && cfg.routeWorld) {
                await breathe();
                getPlaceIndex(world, entries);
            }
        }
    } catch (error) {
        // Nothing is lost: the first message reads what is missing.
        console.warn(LOG, 'could not read the lorebooks ahead', error);
    }
}

function getIndex(world, entries) {
    return known('story', indexCache, world, entries)?.index ?? finish('story', world, markOf(entries), () => indexingStory(world, entries));
}

function* indexingStory(world, entries) {
    const started = performance.now();
    // The timetables of the events fought on several fronts are not scenes: they are read apart (see fronts.js).
    const isTimetable = e => e.extensions.mha_story.kind === 'timetable';
    const index = yield* indexing(entries.filter(e => !isTimetable(e)).map(e => ({ uid: e.uid, comment: e.comment, content: e.content, meta: e.extensions.mha_story })));
    index.timetables = readTimetables(entries.filter(isTimetable).map(e => ({ uid: e.uid, meta: e.extensions.mha_story })));
    indexCache.set(world, { index, count: entries.length, mark: markOf(entries) });
    console.log(LOG, `indexed "${world}": ${index.size} entries, ${index.eras.size} eras in ${Math.round(performance.now() - started)} ms`);
    return index;
}

/**
 * The world book's situation entries have keys that never fire, so they are matched by wording like story scenes.
 * They all go into one index under a single pseudo-era.
 */
function getSituationIndex(world, entries) {
    return known('notes', situationCache, world, entries)?.index ?? finish('notes', world, markOf(entries), () => indexingNotes(world, entries));
}

function* indexingNotes(world, entries) {
    const rules = bookInfo.get(world).index;
    const started = performance.now();
    const notes = entries.filter(e => { const fact = rules.byUid.get(e.uid); return fact && fact.kind === 's' && fact.comment === e.comment; });
    // A note is found by its "match" wording when it has one (see matchTextOf); its size is that of the text sent.
    const docs = notes.map(e => ({ uid: e.uid, comment: e.comment, content: matchTextOf(e), meta: { id: `world-${e.uid}`, era: SITUATION_ERA, kind: 'scene', dossier: { chapter: 0, title: '', position: 0 } } }));
    const index = yield* indexing(docs);
    for (const e of notes) { const doc = index.docs.get(e.uid); if (doc) doc.chars = String(e.content ?? '').length; }
    situationCache.set(world, { index, count: entries.length, mark: markOf(entries) });
    console.log(LOG, `indexed "${world}": ${docs.length} situation entries in ${Math.round(performance.now() - started)} ms`);
    return index;
}

/** The wording of the world book's place entries, so the HUD location can find a place it does not name. */
function getPlaceIndex(world, entries) {
    const cached = known('places', placeCache, world, entries);
    if (cached) return cached.index;
    const index = buildPlaceIndex(bookInfo.get(world).index, entries);
    placeCache.set(world, { index, count: entries.length, mark: markOf(entries) });
    return index;
}

/**
 * Works out what a lorebook is and where its rules come from: stored on the entries (a slim book) or the rule
 * table shipped with the extension (an original, regex-keyed book). Anything else is left alone.
 */
function classify(world, entries) {
    const loaded = `${!!shipped.characters}${!!shipped.world}`;
    const cached = known('kind', bookInfo, world, entries);
    if (cached && (cached.kind !== 'other' || cached.loaded === loaded)) return cached;
    return finish('kind', world, markOf(entries), () => classifying(world, entries));
}

function* classifying(world, entries) {
    const loaded = `${!!shipped.characters}${!!shipped.world}`;
    const info = { count: entries.length, mark: markOf(entries), kind: 'other', index: null, source: '', loaded };
    if (entries.some(isStoryEntry)) {
        info.kind = 'story';
    } else if (hasEmbeddedRules(entries, 'characters')) {
        // The entries are at hand here, so which dossiers repeat their person's page is read from the text itself.
        const facts = charactersFactsFromEntries(entries);
        yield;
        facts.dossierKeepsPage = dossierPagesToKeep(entries);
        yield;
        // And what each standalone page tells besides, sent beside the dossier that takes its place.
        facts.dossierPageExtras = yield* pageExtrasOf(entries);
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
            const records = yield* readingRecords(info.index, entries);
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
    return linkedBooks().some(name => [...worlds.story, ...worlds.characters, ...worlds.world].includes(name));
}
/** The lorebooks linked to the open characters (their main one and the additional ones), the chat and the persona. */
function linkedBooks() {
    const c = ctx();
    const cards = (openCards() ?? []).filter(Boolean);
    const more = (worldInfo?.world_info?.charLore ?? []).filter(x => cards.some(card => fileOf(card) === x?.name)).flatMap(x => x.extraBooks ?? []);
    return [...cards.map(card => card.data?.extensions?.world), ...more, c.chatMetadata?.world_info, c.powerUserSettings?.persona_description_lorebook].filter(x => typeof x === 'string' && x);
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
    return [...findMentions(people, asked, null, '', true).map(n => withNames(n, 2)), ...(played?.name ? [withNames(played.name, 1)] : [])];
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
    let people = bookInfo.get(worlds.characters[0])?.index ?? shipped.characters;
    const recast = whoIsRecast(people, prefs);
    const asCanon = recast.names ? m => (m ? { ...m, mes: recast.names(m.mes), ...(m.name ? { name: recast.names(m.name) } : {}) } : m) : null;
    let heard = null;
    const chat = () => (asCanon ? heard ??= wholeChat().map(asCanon) : wholeChat());
    const me = asCanon ? { name: recast.names(persona().name), text: recast.names(persona().text) } : persona();
    // The reply that ends a flashback is written in the present again: read the chat as it stood before it.
    // A greeting that is a page of the bot's manual names half the world and says nothing of the scene.
    const read = currentMessages().map(m => (isManual(m) ? { ...m, mes: '' } : asCanon ? asCanon(m) : m));
    const backNow = cfg.enabled && cfg.sceneMenu && !normalizeEra(prefs.eraOverride) ? afterFlashback(read) : null;
    const messages = backNow ?? read;
    const state = readState(messages, { readDepth: cfg.readDepth });
    state.quirkRules = withoutTheirs(state.quirkRules, chat(), () => [me.text, ...(prefs.facts ?? []), cardText()], (prefs.diary?.part ?? 1) > 1);
    state.earlierCodes = earlierCodes(backNow ?? chat(), normalizeEra(prefs.eraOverride) ?? state.era);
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
    const seen = isThisWorld(worlds, settled, prefs, dossierAsk);
    // When in doubt the books stay in. With none of them switched on there is nothing to keep in, and nothing to ask.
    const here = seen === 'unsure' && !(worlds.story.length + worlds.characters.length + worlds.world.length) ? false : seen;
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
    };
    // A scene tracker in the bot's replies, when the chat has one, says who else is physically there.
    // Whether they also get entries is a setting; who is physically there is read either way.
    // A story about to begin with an episode the player has named: it is loaded for the first reply already.
    if (cfg.enabled && cfg.sceneMenu && !state.scene) state.scene = startScene(indexCache.get(worlds.story[0])?.index, era, chat());
    const tracker = readTracker(backNow ?? chat());
    // What has come up in this story so far, for releasing a backstory that would otherwise give a secret away:
    // the messages of the whole chat, read only when a backstory is about to be held, and the player's facts.
    const chatTexts = () => chat().filter(m => !isManual(m)).map(m => String(m.mes ?? ''));
    const changes = cfg.storyChanges || cfg.playerCharacter || cfg.autoWhatIfs ? readChanges(chat()) : null;
    if (changes) changes.struck = prefs.struck;
    // The second half of a reply that was cut off: whoever the player has just named or gone to see belongs to it as well. (A jump in
    // time or a "Set stage" has been carried out by the first half.)
    const half = generation?.type === 'continue' && !state.userText && messages.at(-2)?.is_user ? messages.at(-2).mes : '';
    const routed = { ...state, ...(half ? { userText: half } : {}), era, changes, persona: me, setup: firstWords(chat()), askedBefore: prefs.asked, dossierRequests: dossiersNow(), trackerPresent: cfg.trackerPresence ? tracker.present : [], trackerSeen: tracker.present, chatTexts, facts: prefs.facts ?? [] };
    // "Kai" is the player's own character here and not Kai Chisaki.
    if (people?.byName) people = withoutNames(people, playerIn(people, routed, cfg).shared);
    const matched = withoutSharedNames(people, state);
    const rulesOf = world => bookInfo.get(world)?.index ?? null;
    // What-ifs: where this story has left canon for good, from the player's choices and from what the chat shows.
    const whatIfs = cfg.autoWhatIfs ? whatIfsNow(people, routed, prefs)
        : new Map([...prefs.branches.map(id => [id, 'you']), ...(state.branches ?? []).filter(id => !prefs.off.includes(id) && !prefs.branches.includes(id)).map(id => [id, 'the bot'])]);
    routed.whatIfs = whatIfs;
    const on = new Set(whatIfs.keys());

    const books = [];
    // Where the events fought on several fronts stand, by the scenes the bot has named and the story's own clock.
    const timetables = cfg.enabled ? indexCache.get(worlds.story[0])?.index?.timetables : null;
    const trail = timetables?.has(era) ? sceneTrail(chat()) : null;
    // What this story has changed for good, for what a battle takes for granted.
    const story = trail ? { notes: cfg.storyChanges ? (changes?.notes ?? []).filter(n => !(prefs.struck ?? []).includes(`${n.name}|${n.text}`)) : [], facts: prefs.facts ?? [], quirks: state.quirks } : null;
    const behind = trail && cfg.sceneMenu ? leftBehind(timetables, trail, era, cfg, on, story) : null;
    // For the map in the notebook as well: which events of the period are still to come, under way or past.
    const events = trail ? eventStates(timetables, trail, era, cfg, on, story) : null;
    // Those that have not begun: nobody is led into the middle of one.
    const [waiting, begun] = [true, false].map(before => (timetables?.get(era) ?? []).filter(arc => events?.some(x => x.id === arc.id && (x.state === 'before') === before)));
    // How far the bot has taken the story in this era, so that scenes from well past it stay out (when
    // that setting is on) and the menu can tell when the era is ending.
    const progress = cfg.enabled && cfg.sceneMenu ? readProgress(chat(), era) : null;
    routed.eventOver = mainEventOver(era, progress, timetables?.get(era), events ?? []);
    // Scenes that need somebody who is dead here are the last to be offered.
    const dead = cfg.enabled && cfg.sceneMenu ? deadNames({ notes: cfg.storyChanges ? (changes?.notes ?? []).filter(n => !(prefs.struck ?? []).includes(`${n.name}|${n.text}`)) : [], facts: prefs.facts ?? [] }, people, name => personOf(people, name)) : [];
    // Who is in the scene is worked out even when character routing is off: the world book needs it for Quirks, and an event
    // on several fronts for telling which of them the player is on.
    const castRules = rulesOf(worlds.characters[0]) ?? shipped.characters;
    const cast = castRules ? selectCharacters(castRules, routed, cfg) : null;
    // Also with the other fronts switched off: nobody is sent on to the next arc in the middle of a battle, and none of its fronts
    // lies behind the story.
    const fight = trail && cfg.sceneMenu ? battleNow(timetables, trail, era, new Set(cast?.physical ?? []), cfg, on) : null, battle = cfg.otherFronts ? fight : null;
    if (cfg.enabled) {
        const seenIds = new Set();
        for (const world of worlds.story) {
            const cached = indexCache.get(world);
            if (!cached) continue;
            const whom = () => whoIsPlayed(people, changes?.players, me, routed.setup), companyFor = kin => sideCompany(people, state.userText, kin, cfg.playerCharacter ? whom() : null);
            const sideFor = () => sideOf({ affiliation: state.affiliation, player: whom(), persona: me.text }).side;
            const result = select(storyView(cached.index, on), matched, cfg, { ...prefs, active: [...on], progress, companyFor, sideFor, dead, behind, battle, fight, waiting, begun, before: { messages: messages, clean: s => withoutSharedNames(people, s) } });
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
                const matching = rankScenes(situations, SITUATION_ERA, matched, { ...cfg, neighbourEras: false })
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
    const fronts = trail && cfg.otherFronts ? frontsNow(timetables, trail, era, new Set(cast?.physical ?? []), cfg, on, { played: cast?.player?.name, alias: n => (people?.byName?.get(normalizeName(n)) ?? []).flatMap(e => e.names ?? []) }, story) : null;
    if (fronts?.text) fronts.text = recast.say(fronts.text);
    // The note on who is of the other sex goes into detail for people who are in the scene or spoken of.
    const about = new Set(cast?.around ?? []), lately = `${state.userText ?? ''}\n${state.botText ?? ''}`;
    const isHere = s => s.names.some(n => about.has(normalizeName(n)) || lately.includes(n));

    return {
        unsure: here === 'unsure',
        at: Date.now(),
        events,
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
        // (The period in use: one fixed by hand counts, and not what the bot's HUD goes on saying.)
        state: { era, eraSource: state.eraSource, sceneTitle: state.sceneTitle, beat: state.beat, location: state.location, cast: state.cast, time: state.time, affiliation: state.affiliation, quirkRules: state.quirkRules },
    };
}

/** What the player opened the chat with. */
const firstWords = messages => messages.filter(m => m?.is_user).slice(0, OPENING.messages).map(m => String(m.mes ?? '').slice(0, OPENING.chars)).join('\n');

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
        const swaps = swapsNow(people, { set: parseSwaps(swapLines(prefs)), shared: prefs.swaps === null, off: prefs.swapsOff, facts: prefs.facts, persona: p, setup, played, notes: [...raw.players, ...raw.notes] });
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

/** Notes with every chosen state what it says of the clothes, for the pictures on the cards. */
function dress(decision) {
    for (const { world, result } of decision.characters ?? []) {
        for (const pick of result.picks ?? []) {
            const page = /^state /.test(pick.reason ?? '') ? pageText.get(world)?.get(pick.uid) : null;
            if (page) pick.wears = wornIn(applyEdits(page.text, page.edits, decision.on));
        }
    }
    return decision;
}

/** Whether lorebooks were switched on or off since the last scan. */
let booksSwitched = false;

/** Recomputes the status panel from what is already loaded, without touching SillyTavern's lorebook loading. */
function preview() {
    // Another chat has been opened since, or books were switched on or off: a real rescan is needed too.
    if (lastDecision?.stale || booksSwitched) return false;
    const worlds = lastDecision?.worlds;
    if (!worlds || !(worlds.story.length + worlds.characters.length + worlds.world.length)) return false;
    // A book that was just switched on but has not been indexed yet needs a real rescan.
    const cfg = settings();
    if ([...worlds.story, ...worlds.characters, ...worlds.world].some(w => !bookInfo.has(w))) return false;
    if (cfg.enabled && worlds.story.some(w => !indexCache.has(w))) return false;
    if (cfg.routeWorld && worlds.world.some(w => !situationCache.has(w))) return false;
    const before = lastDecision;
    lastDecision = dress(decide(worlds));
    // What the pages came to in the last scan, and what has been added or taken out since.
    lastDecision.text = textChosen(lastDecision);
    if (before.tokens) lastDecision.tokens = Math.max(0, before.tokens + Math.round((lastDecision.text - (before.text ?? lastDecision.text)) / CHARS_PER_TOKEN));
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

/** Name of the diary's recap among SillyTavern's extension prompts. */
const RECAP_KEY = 'mha_story_router_diary';

/** The diary of this chat, read anew once a message has come, gone or changed. */
let diaryRead = { mark: '', diary: null };
function diaryNow() {
    // The texts themselves are compared: an edit may leave a message just as long as it was.
    const chat = ctx().chat ?? [], id = ctx().chatId, had = diaryRead.of ?? [], same = !!diaryRead.diary && diaryRead.id === id && had.length === chat.length && chat.every((m, i) => had[i].mes === m?.mes && had[i].hidden === !!m?.is_system);
    if (!same) diaryRead = { id, of: chat.map(m => ({ mes: m?.mes, hidden: !!m?.is_system })), diary: readDiary(chat) };
    return diaryRead.diary;
}

/** The moments with a star. */
let starsRead = { diary: null, mark: '', stars: new Set() };
function starsNow() {
    const diary = diaryNow(), own = chatPrefs().diary.stars, mark = own.join();
    if (starsRead.diary !== diary || starsRead.mark !== mark) starsRead = { diary, mark, stars: starred(diary.moments, own) };
    return starsRead.stars;
}

/** The recap the bot gets: the player's own wording, or one made from the diary in the length they chose. */
function recapNow(own = chatPrefs().diary) {
    if (!own.recap) return '';
    const { moments } = diaryNow(), part = recapPart(moments), upTo = ownEnd(moments, own), how = { size: own.recap, upTo: Math.max(0, upTo), name: notebook.periodName, stars: starsNow() };
    // The wording ends at a moment that is no longer in the chat: it would tell of things that have not happened.
    return own.text.trim() && upTo >= 0 ? ownRecap(own.text, part, how) : recapText(part, how);
}

/** Hands the recap to SillyTavern, right after the main prompt: it is old news and should not weigh like the last message. */
function applyRecap(on) {
    try {
        const c = ctx(), text = on ? recapNote(recapNow()) : '';
        if (text && typeof c.setExtensionPrompt === 'function') c.setExtensionPrompt(RECAP_KEY, text, 0, 0, false, 0);
        else if (c.extensionPrompts && RECAP_KEY in c.extensionPrompts) delete c.extensionPrompts[RECAP_KEY];
    } catch (error) {
        console.error(LOG, 'could not hand over the story so far', error);
    }
}

/** Hands the scene menu to SillyTavern as a note inside the chat history, or removes it when there is none. */
function applyMenu(decision) {
    const cfg = settings();
    // The recap, what the story has changed and whom the player plays have switches of their own: a player who wants no canon scenes keeps them.
    const on = cfg.enabled || cfg.routeCharacters || cfg.routeWorld;
    applyRecap(on && !!decision && !decision.otherWorld);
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
    const changed = on && cfg.storyChanges ? decision?.changed?.text : '';
    // Whom the player plays: the question, or their own version of a canon person.
    // (Without the books of scenes and of people there is nothing the answer would be for.)
    const played = on && cfg.playerCharacter && decision?.worlds && decision.worlds.story.length + decision.worlds.characters.length ? decision.player?.note : '';
    // Who is of the other sex here goes with every reply, right after the player's facts. The other notes call them by their
    // new name; the facts are the player's own words and stay as they are.
    const pairs = (decision?.swaps ?? []).flatMap(s => s.rename);
    const named = [played, changed, fronts, earlier, back, menu?.text, states].map(x => (x && pairs.length ? renameIn(x, pairs) : x));
    const parts = [facts, decision?.swapNote, ...named, cfg.routeWorld ? quirkRulesText(decision?.state) : ''].filter(Boolean);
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
    booksSwitched = false;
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
    // Of several copies of a book the newest is used: it has the most pages with rules of their own, the first ones had fewer or none.
    const withRules = world => byWorld.get(world).filter(e => e.extensions?.mha_router || e.extensions?.mha_story).length;
    worlds.doubles = [];
    for (const [kind, [, name]] of Object.entries(BOOK_GIVES)) if (worlds[kind].length > 1) {
        worlds[kind].sort((a, b) => withRules(b) - withRules(a));
        worlds.doubles.push({ name, used: worlds[kind][0], off: worlds[kind].slice(1) });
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
    for (const world of worlds.characters) pageText.set(world, new Map(byWorld.get(world).map(e => [e.uid, { text: String(e.content ?? ''), edits: e.extensions?.mha_router?.edits }])));
    const decision = dress(decide(worlds));
    decision.text = textChosen(decision);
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
        if (result.active) tableKeep.set(world, { picks, rules, covers: e => { const rule = rules.byUid.get(e.uid); return !!rule && rule.comment === e.comment && (rules.routable.has(e.uid) || picks.has(e.uid) || !!rule.whatIf?.when.length); }, whatIfOf: e => rules.byUid.get(e.uid)?.whatIf, counter: 'characters' });
    }
    for (const { world, result } of decision.atlas) {
        const rules = bookInfo.get(world).index;
        if (result.active) tableKeep.set(world, { picks: new Map(result.picks.map(p => [p.uid, p])), covers: e => { const rule = rules.byUid.get(e.uid); return !!rule && rule.comment === e.comment; }, whatIfOf: () => null, counter: 'world' });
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
        const meta = e.extensions?.mha_router;
        let out = edited ? text : applyEdits(text, (e.extensions?.mha_story || meta)?.edits, decision.on);
        // In a story where somebody is dead or missing, the pages about everybody else do not have them at work any more. A page
        // written for that story, or made ready for it by hand, already says it right.
        if (!edited && meta && ![].concat(meta.if ?? []).some(id => BRANCHES[id]) && !(meta.edits ?? []).some(d => Object.keys(d.p ?? {}).some(k => BRANCHES[k] && decision.on.has(k)))) out = withoutGone(out, { label: String(e.comment ?? ''), eras: meta.code_eras ?? meta.eras, state: meta.kind === 'state' }, decision.on);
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

    lastDecision = { ...decision, removed, later, tokens: Math.round(allLists.flat().reduce((n, e) => n + (e?.ignoreBudget && e.constant && mhaBooks.has(e.world) ? String(e.content ?? '').length : 0), 0) / CHARS_PER_TOKEN) };
    // A turning point this chat had long behind it is asked about a few times and no more, so that is counted: once for a reply,
    // however many versions of it there are.
    const late = decision.asked.filter(x => x.late), reply = `${ctx().chatId}|${replyNumber()}`, answers = !checking && generation && !generation.dryRun && !/^(?:quiet|impersonate)$/.test(generation.type ?? '');
    if (answers) dossierGoing = dossiersNow();
    if (late.length && answers && countedFor !== reply) {
        countedFor = reply;
        const next = chatPrefs();
        for (const x of late) next.asked[x.key] = (next.asked[x.key] ?? 0) + 1;
        saveChatPrefs(next);
    }
    applyMenu(lastDecision);
    renderStatus();
    renderChatControls();

    if (answers) for (const [id, text] of advice()) if (!told.has(id) && /^(?:trim|room)$/.test(id)) {
        told.add(id);
        globalThis.toastr?.warning(text, 'MHA - Helper Bot Extension', { timeOut: 20000, extendedTimeOut: 10000 });
    }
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

/** The reply whose question about a turning point has been counted, and what has been said once in this session. */
let countedFor = '';
const told = new Set();

/**
 * What was chosen here goes past SillyTavern's lorebook budget, but SillyTavern counts it all the same, so that nothing is left for a
 * lorebook of the player's own. Once in a scan, after its first round, the entries that were left out get the budget to themselves.
 */
function ownBooksToo(scan) {
    const d = lastDecision;
    if (settings().pastBudget === false || !d || d.stale || d.otherWorld || scan?.state?.loopCount !== 1 || !scan.budget?.overflowed || scan.state.next) return;
    const ours = new Set([...d.worlds.story, ...d.worlds.characters, ...d.worlds.world]);
    if (![...scan.activated.entries.values()].some(e => e?.ignoreBudget && ours.has(e.world))) return;
    scan.budget.overflowed = false;
    // One more round of the same kind: what is in already does not come again.
    scan.state.next = 1;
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
      <b>MHA - Helper Bot Extension <small class="mha-router-dim">(MHA Story Router)</small> <small class="mha-router-dim" title="The version this tab is running. After an update, refresh the page to load the new one.">${VERSION}</small></b>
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
        <label for="mha_router_sensitivity" title="How clear the match between a scene and the moment has to be before the scene is loaded. High success finds the scene most often and now and then brings one that does not belong; Strict only takes what is beyond doubt.">Matching</label>
        <select id="mha_router_sensitivity" class="text_pole">
          <option value="strict">Strict — only very clear matches</option>
          <option value="balanced">Balanced — fewer scenes, fewer misses</option>
          <option value="high">High success — recommended</option>
          <option value="loose">Loose — most scenes, some off-topic</option>
        </select>
        <label for="mha_router_max" title="Upper limit on scenes of the story book per reply. With the scene menu on, most of them come from the bot's own choice.">Scenes per turn</label>
        <input id="mha_router_max" class="text_pole" type="number" min="0" max="12" step="1">
        <label for="mha_router_depth" title="How many of the latest messages are compared with the scenes. Fewer: only what is going on right now counts. More: a scene can still be found after a talk about something else.">Messages to read</label>
        <input id="mha_router_depth" class="text_pole" type="number" min="1" max="10" step="1">
        <label for="mha_router_lookahead" title="Also adds this many scenes that follow the best match in its chapter, so the bot knows what comes next. The scene menu has a number of its own for this, further down.">Next beats to add</label>
        <input id="mha_router_lookahead" class="text_pole" type="number" min="0" max="3" step="1">
      </div>
      <label class="checkbox_label" for="mha_router_neighbours" title="Covers a HUD whose period lags behind the story or runs ahead of it by one. It is also needed for the lead into the next period.">
        <input id="mha_router_neighbours" type="checkbox">
        <span>Allow a scene from the era just before or after</span>
      </label>
      <label class="checkbox_label" for="mha_router_menu">
        <input id="mha_router_menu" type="checkbox">
        <span>Scene menu: let the bot name the canon scene</span>
      </label>
      <small class="mha-router-hint">Adds a short list of this era's scenes to the prompt. The bot answers with Scene=05.02 in its routing comment, and that scene is loaded on the next turn.</small>
      <div class="mha-router-grid">
        <label for="mha_router_menu_next" title="How many scenes after the present one the menu offers as next.">Upcoming beats listed</label>
        <input id="mha_router_menu_next" class="text_pole" type="number" min="0" max="8" step="1">
        <label for="mha_router_menu_others" title="How many further scenes the menu offers because their wording fits the moment.">Other candidates listed</label>
        <input id="mha_router_menu_others" class="text_pole" type="number" min="0" max="12" step="1">
        <label for="mha_router_menu_load" title="How many scenes after the one the bot has named are loaded with it, so it knows where the scene is heading.">Beats loaded after the bot's scene</label>
        <input id="mha_router_menu_load" class="text_pole" type="number" min="0" max="3" step="1">
        <label for="mha_router_menu_depth" title="How many messages from the end of the chat the note with the menu stands. 1 puts it just before your newest message. 0 puts it after that, where the bot heeds it most, but it then stands between your message and the reply.">Menu position (messages from the end)</label>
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
      <label class="checkbox_label" for="mha_router_lead_over" title="A story of its own seldom plays an arc's last scenes, so the bot used to stay in a finished arc until you wrote &quot;Set stage&quot;. With this on, once the arc's main event is over in your story, the bot is told so, and that the next arc begins with the next new day or time jump, also in a scene that is not from canon. Between arcs that lie weeks apart it goes by the story's date. When a new day begins and no scene of the arc has come up for a while, the bot is asked where the story stands. About 250 to 400 tokens on those turns only.">
        <input id="mha_router_lead_over" type="checkbox">
        <span>When an arc's main event is over, tell the bot to go on to the next arc</span>
      </label>
      <label class="checkbox_label" for="mha_router_elsewhere" title="Some canon scenes that load are about other people somewhere else. With this on, such a scene is sent with one line saying that nobody in the current scene sees it or knows of it. It is added to the copy that is sent; the lorebook is not changed.">
        <input id="mha_router_elsewhere" type="checkbox">
        <span>Mark scenes that take place elsewhere</span>
      </label>
      <label class="checkbox_label" for="mha_router_fronts" title="When an event is fought on several fronts at once (U.S.J., Kamino, Deika, the war at Gunga and Jaku, the final war, the films' climaxes), the story book has a timetable that lines the fronts up. With this on, every reply the bot is sent what is happening at this moment on the fronts the player is not on, so the rest of the battle goes on: one line per front, about 150 to 400 tokens. A front whose people are in the scene is left out, because the role-play decides what happens there.">
        <input id="mha_router_fronts" type="checkbox">
        <span>Move the other fronts of a battle on and tell the bot where they stand</span>
      </label>
      <div class="mha-router-grid">
        <label for="mha_router_fronts_every" title="The event moves to its next step when the bot names a scene of that step. In a battle it also moves one step on by itself after this many replies in a row in which it did not, so the other fronts go on while the player stays in one place or leaves the book's scenes. When time passes in the story (its clock jumps, or you write &quot;3 hours later&quot;), the battle goes on by that much, whatever is set here. 0: no steps by itself.">Battle moves on by itself every (replies)</label>
        <input id="mha_router_fronts_every" class="text_pole" type="number" min="0" max="20" step="1">
        <label for="mha_router_fronts_ahead" title="A battle that moves on by itself goes at most this many steps past the furthest step whose scenes the bot has named, then waits for the story, so a long talk in the middle of a battle cannot run it to its end. Naming a later scene still brings every front up to it. 0: it never moves by itself.">Goes on by itself at most (steps past the last scene named)</label>
        <input id="mha_router_fronts_ahead" class="text_pole" type="number" min="0" max="20" step="1">
      </div>
      <label class="checkbox_label" for="mha_router_disclosures" title="The story book has a page on who knows which secret. It covers the whole story, so it is sent only when a secret is being talked about, only the sections that matter, and only what has been revealed by the current period (300 to 600 tokens when it loads).">
        <input id="mha_router_disclosures" type="checkbox">
        <span>Send the page on who knows what when a secret is in play</span>
      </label>
      <label class="checkbox_label" for="mha_router_played" title="A scene the bot has named earlier in this chat has been played. With this on, the menu does not offer it again, the upcoming beats skip it, the menu carries on from the last scene named when the latest reply named none, and one line tells the bot what has been played. Nor is it loaded again because its wording fits, and the same goes for scenes the story has skipped, but for one or two right behind it.">
        <input id="mha_router_played" type="checkbox">
        <span>Remember scenes already played</span>
      </label>
      <label class="checkbox_label" for="mha_router_hold_ahead" title="The furthest chapter the bot has named in this period counts as where the story is. Scenes found by wording from further on than the leeway below stay out, so the bot is not shown how an arc ends while it is beginning. Needs the scene menu.">
        <input id="mha_router_hold_ahead" type="checkbox">
        <span>Hold back scenes from chapters the story has not reached</span>
      </label>
      <label class="checkbox_label" for="mha_router_guard_match" title="When the bot answers the menu with Scene=none reply after reply, the story has no place in the book's order, and it used to count as standing at the period's first chapter for good. With this on, after two such replies its place is taken from the scene of the period that matches the moment best.">
        <input id="mha_router_guard_match" type="checkbox">
        <span>In a story of its own, take its place in the period from the best match</span>
      </label>
      <label class="checkbox_label" for="mha_router_move_stall" title="A story can leave the chapter it was following: the bot names a scene, then answers Scene=none. The menu kept offering that chapter's next beats, which no longer fit, and the chapter the story had walked into was held back. With this on, from the first such reply, when three of the five best matches lie in the same later chapter, the story counts as being in that chapter until the bot names a scene: its scenes can load, and the menu offers where that chapter begins. In a quiet stretch, what comes next in the old chapter and the chapter in between stay on offer in front of it. And when a night has passed in the story, or six replies in a row have named no scene, what was left of an event you walked away from is no longer offered as what comes next: the menu goes on with the chapters after it.">
        <input id="mha_router_move_stall" type="checkbox">
        <span>Move a story on when it has left the chapter it was following</span>
      </label>
      <div class="mha-router-grid">
        <label for="mha_router_ahead_chapters" title="How many chapters past the furthest one the bot has named may still load because their wording fits.">Chapters of leeway</label>
        <input id="mha_router_ahead_chapters" class="text_pole" type="number" min="0" max="20" step="1">
      </div>

      <hr>
      <label class="checkbox_label" for="mha_router_chars">
        <input id="mha_router_chars" type="checkbox">
        <span>Route the characters lorebook</span>
      </label>
      <small class="mha-router-hint">People in the scene get the portrait for the current era and the state the bot assigned. People only talked about get their short entry. A limit of 0 means everyone.</small>
      <div class="mha-router-grid">
        <label for="mha_router_people" title="Upper limit on people who get full pages. 0 means everyone in the scene. With a limit, the order of the Cast line decides who comes first.">People per turn (0 = everyone)</label>
        <input id="mha_router_people" class="text_pole" type="number" min="0" max="60" step="1">
        <label for="mha_router_mention_max" title="Upper limit on short entries for people who are only talked about. 0 means everyone mentioned.">Short entries per turn (0 = everyone)</label>
        <input id="mha_router_mention_max" class="text_pole" type="number" min="0" max="60" step="1">
      </div>
      <label class="checkbox_label" for="mha_router_named" title="Whoever you name gets their full pages at once, also when the bot has not put them into the Cast line yet. Off: they get the short entry until it does.">
        <input id="mha_router_named" type="checkbox">
        <span>People you name in your message count as present</span>
      </label>
      <label class="checkbox_label" for="mha_router_mentions" title="Somebody who is talked about but not there gets a few lines instead of the full pages. Off: nothing is loaded for them.">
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
        <label for="mha_router_dossiers" title="A dossier is a side character's page plus their whole history, later events included (about 5,000 tokens more than the page, for some heroes over 10,000). On request: sent for one reply when your message opens with a request such as &quot;Show me the full dossier on Mirko&quot;, or after /mha-dossier Mirko, and for people in the scene once the story is over (MHA-23 and MHA-24). Always: sent for everyone in the scene who has one.">Dossiers (whole history)</label>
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
        <label for="mha_router_world_max" title="Upper limit on places, organisations, Quirks and the like that load because somebody has named them.">Named entries per turn</label>
        <input id="mha_router_world_max" class="text_pole" type="number" min="0" max="30" step="1">
        <label for="mha_router_world_quirks" title="Upper limit on the Quirk pages the people in the scene bring with them. 0 means one for everyone. They do not count towards the limit above.">Quirks of people in the scene (0 = everyone)</label>
        <input id="mha_router_world_quirks" class="text_pole" type="number" min="0" max="60" step="1">
        <label for="mha_router_world_sit" title="Upper limit on pages that describe one particular moment and are found by wording. 0 switches them off.">Situation entries per turn</label>
        <input id="mha_router_world_sit" class="text_pole" type="number" min="0" max="6" step="1">
        <label for="mha_router_world_rules" title="Upper limit on cards that say how fights, injuries, arrests and the like work. One loads when the scene shows several signs of it.">Rule cards per turn (0 = off)</label>
        <input id="mha_router_world_rules" class="text_pole" type="number" min="0" max="6" step="1">
        <label for="mha_router_world_theory" title="Upper limit on cards about Quirks in general: types, limits, awakening and so on. They are counted apart from the rule cards.">Quirk theory cards per turn (0 = off)</label>
        <input id="mha_router_world_theory" class="text_pole" type="number" min="0" max="6" step="1">
        <label for="mha_router_world_everyday" title="Upper limit on pages about homes, work, shops, clinics and the like that load by signs in the scene, and on the page for what you ask about the world of the heroes (getting into U.A., a licence, the ranking). 0 switches them off; what is named still loads.">Everyday life pages per turn: homes, work, shops, clinics (0 = off)</label>
        <input id="mha_router_world_everyday" class="text_pole" type="number" min="0" max="6" step="1">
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
      <label class="checkbox_label" for="mha_router_notify" title="A small notice with the scenes, people and pages chosen for the reply. For the curious: it changes nothing.">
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

/** What of the facts typed last there was no room for (see factsLeftOut in core.js). */
let factsOver = { chat: null, text: '' };
const keepFacts = typed => { factsOver = { chat: ctx().chatId, text: factsLeftOut(typed) }; return cleanFacts(typed); };

function renderChatControls() {
    const prefs = chatPrefs();
    const index = firstIndex();
    const eraInput = document.getElementById('mha_router_era');
    if (!eraInput) return;
    if (document.activeElement !== eraInput) eraInput.value = prefs.eraOverride;
    const factsBox = document.getElementById('mha_router_facts');
    if (factsBox && document.activeElement !== factsBox) factsBox.value = prefs.facts.join('\n');
    const note = formatFacts(prefs.facts);
    $('#mha_router_facts_note').text(prefs.facts.length ? `${prefs.facts.length} ${prefs.facts.length === 1 ? 'fact' : 'facts'}, about ${Math.round(note.length / 4)} tokens with every reply.${factsOver.text && factsOver.chat === ctx().chatId ? ` ${factsOver.text}` : ''}` : 'Nothing is sent while this is empty.');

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
    showBar();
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
    $('#mha_router_swaps_all').prop('checked', prefs.swaps === null && (lines.length > 0 || swapsForAll));
    const list = $('#mha_router_swaps_list').empty();
    for (const s of (lastDecision?.stale ? [] : lastDecision?.swaps) ?? []) {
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
/**
 * The what-ifs somebody may mean who types "Toga lives": whom it is about counts most, then the words few of the titles have.
 * @returns {string[]} The best, or several that fit equally well; none when it is about somebody no what-if is about
 */
function whatIfsLike(text, all) {
    const plain = s => normalizeName(s).split(' ').map(w => (/^(?:lives?|alive|living|lived|survives?|survived)$/.test(w) ? 'lives' : w)).filter(w => w.length > 2 && !/^(?:the|and|his|her|their|not|that|final|war)$/.test(w));
    const typed = plain(text), people = peopleBook();
    const list = [...all].map(([id, w]) => { const name = BY_ID.get(id)?.name ?? ''; return { id, name, who: plain(name), words: new Set(plain(`${w.title} ${id.replace(/_/g, ' ')}`)) }; });
    const about = people?.byName ? findMentions(people, text).map(normalizeName) : [];
    const seen = word => list.filter(x => x.words.has(word)).length;
    const rated = list.map(x => ({ id: x.id, name: x.name, rank: typed.reduce((n, word) => n + (x.who.includes(word) ? 3 : [...x.words].some(y => y === word || (word.length > 3 && y.startsWith(word))) ? 1 / Math.max(1, seen(word)) : 0), 0) }))
        .filter(x => x.rank >= 0.5 && (!about.length || !x.name || !people?.byName || about.some(n => n === normalizeName(x.name) || (people.byName.get(n) ?? []).some(e => e.names.some(y => normalizeName(y) === normalizeName(x.name))))));
    const top = Math.max(0, ...rated.map(x => x.rank));
    return rated.filter(x => top - x.rank < 0.01).map(x => x.id);
}
const whatIfTitle = id => BY_ID.get(id)?.title ?? whatIfsHere().get(id)?.title ?? id;

/** The what-ifs that hold, what switched each on, and the ones that can be added. */
function renderWhatIfs(prefs) {
    const box = $('#mha_router_branches').empty();
    const all = whatIfsHere();
    const now = new Map((lastDecision?.stale ? [] : lastDecision?.whatIfs ?? []).filter(([id]) => !prefs.off.includes(id)));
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
    const where = p.moved ? `the bot named no scene in its last reply, and the best matches agree that the story has moved on to chapter ${p.chapter}`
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
    const over = result.menu.ending.over, how = `To go there at once, press "Next arc" in the Hero notebook or write "Set stage ${next}." in your message.`;
    if (over?.kind === 'missed') return `A new day begins, and no scene of ${result.era} has come up for a while: the bot is asked whether the story has moved on to ${next}. ${how}`;
    if (over) return `${result.era} is over in this story: the bot is asked to go on to ${next} ${over.gap && over.reached !== true ? 'when the story gets to that time' : over.morning || over.reached ? 'now' : 'with the next new day'}, also in a scene of your own. ${how}`;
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
    if (f.over) return `Other fronts: ${f.title}: over ${f.said ? 'in this story' : "by the story's clock"}. Nothing is sent.`;
    const clock = f.passed ? `, moved on by the story's clock (${spanOf(f.passed)})` : '';
    const by = f.moved ? `, ${f.moved} ${f.moved === 1 ? 'step' : 'steps'} on by itself${f.held ? ', now it waits for the story' : ''}` : f.told ? ', as the bot says' : '';
    return `Other fronts: ${f.title}, step ${f.step + 1} of ${f.steps}${clock}${by}: ${f.label}`;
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
    showBar();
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
    for (const line of [...missingBooks(), ...advice().map(x => x[1])]) lines.push(`<div class="mha-router-warn">${escapeHtml(line)}</div>`);
    if (d.player) lines.push(`<div class="mha-router-menu">${escapeHtml(playedLine(d.player))}</div>${['custom', 'canon', 'own'].includes(d.player.kind) && d.player.said ? '<div class="mha-router-dim">Said by the bot once. Not right? /mha-changed remove me has it say it again.</div>' : ''}`);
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
        if (f.near?.length) lines.push(`<div class="mha-router-dim">${escapeHtml(`Near enough to come to the player: ${f.near.join(', ')}`)}</div>`);
        if (f.text && d.menuShown) lines.push(`<details><summary>Sent to the bot (${f.shown.length} ${f.shown.length === 1 ? 'front' : 'fronts'})</summary><div class="mha-router-menu">${escapeHtml(f.text)}</div></details>`);
        else if (!f.text && !f.over) lines.push('<div class="mha-router-dim">Every front with a line at this step is one the player is on: nothing to send.</div>');
    }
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

/** Looks under way that the player has asked for: these wait until the books have been read. */
let checking = 0;

/** Refreshes the status panel. Only asks SillyTavern to reload its lorebooks when no MHA book has been seen yet, or when the player wants to know for certain (`anew`). */
async function rescan(anew = false) {
    if (anew !== true && preview()) return;
    try {
        // A typed command leaves the start of a reply behind that never comes: this look is not that reply.
        if (generation && !generation.core) generation = null;
        const wi = await import(new URL('../../../world-info.js', import.meta.url).href);
        checking++;
        try { await wi.getSortedEntries(); } finally { checking--; }
    } catch (error) {
        console.error(LOG, 'could not rescan', error);
        globalThis.toastr?.warning('Could not rescan. The status updates on the next reply.', 'MHA - Helper Bot Extension');
    }
    renderChatControls();
}

/** "In every chat" was ticked before there was a line to count anywhere. */
let swapsForAll = false;

/** The lines of the "Gender swap" field belong to this chat, or to every chat that has none of its own while the box is ticked. */
function setSwaps(lines, everywhere) {
    swapsForAll = !!everywhere;
    const cfg = settings(), next = chatPrefs();
    const mine = lines.map(l => l.trim()).filter(Boolean);
    if (everywhere) cfg.swapsEverywhere = mine;
    next.swaps = everywhere ? null : mine;
    // Somebody written into the field again is meant.
    const meant = new Set(mine.map(l => swapPerson(l)?.id));
    next.swapsOff = next.swapsOff.filter(id => !meant.has(id));
    saveChatPrefs(next);
    ctx().saveSettingsDebounced();
    renderChatControls();
    rescan();
}

/** The switch "in every chat": the lines of this chat join the shared ones, or the shared ones are copied into this chat. Other stories keep theirs either way. */
function shareSwaps(on) {
    const cfg = settings(), next = chatPrefs(), mine = swapLines(next).map(l => l.trim()).filter(Boolean), idOfLine = l => swapPerson(l)?.id;
    if (on) {
        // Somebody in both lists goes by the line of this chat.
        const ids = new Set(mine.map(idOfLine).filter(Boolean));
        cfg.swapsEverywhere = [...(next.swaps === null ? [] : (cfg.swapsEverywhere ?? []).filter(l => !mine.includes(l) && !ids.has(idOfLine(l)))), ...mine];
        next.swaps = null;
    } else next.swaps = mine.filter(l => !next.swapsOff.includes(idOfLine(l)));
    swapsForAll = !!on;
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
    if (!(d.worlds.story.length + d.worlds.characters.length + d.worlds.world.length)) return 'None of the MHA lorebooks is switched on for this chat. Open World Info (the book icon at the top) and choose the story, the characters and the world book under "Active World(s) for all chats". If they are not in the list, import the three files there first.';
    if (d.stale) return NOT_YET;
    return d.otherWorld ? 'This chat does not look like an MHA story, so the MHA lorebooks stay out of it.' : '';
}

/** What this chat goes without when only one or two of the three books are switched on. A book whose routing is switched off is not missed. */
const BOOK_GIVES = { story: ['enabled', 'story', 'the bot gets no scenes and no scene menu, and the story map stays empty'], characters: ['routeCharacters', 'characters', 'people get no portraits, no states and no pages of their own'], world: ['routeWorld', 'world', 'places, groups, Quirks and everyday life get no pages'] };
function missingBooks() {
    const d = lastDecision;
    if (!d || d.stale || d.otherWorld || !(d.worlds.story.length + d.worlds.characters.length + d.worlds.world.length)) return [];
    return Object.entries(BOOK_GIVES).filter(([kind, [setting]]) => !d.worlds[kind].length && settings()[setting] !== false).map(([, [, name, without]]) => `The ${name} lorebook is not switched on here, so ${without}. Choose it in World Info under "Active World(s) for all chats".`);
}
/** A story book from before the timetables said who can come has none of it, and nothing else tells. */
const isOldStory = () => { const arcs = [...(firstIndex()?.timetables?.values() ?? [])].flat(); return arcs.length > 0 && !arcs.some(arc => arc.help?.length); };
const OLD_STORY = 'This story lorebook is from before version 1.48.0, so in a battle the bot is not told who is near enough to come. Import the newest MHA lorebooks in place of the old ones.';

/** The bot's card with the persona, in tokens; undefined where SillyTavern does not tell. */
function cardTokens() {
    try {
        const f = ctx().getCharacterCardFields?.();
        return f && ['system', 'description', 'personality', 'persona', 'scenario', 'mesExamples', 'jailbreak', 'charDepthPrompt'].reduce((n, k) => n + String(f[k] ?? '').length, 0) / CHARS_PER_TOKEN;
    } catch { return undefined; }
}

/** What else keeps the bot from getting what it should: [a word for it, what the player can do]. */
function advice() {
    const d = lastDecision, out = [];
    if (ctx().powerUserSettings?.trim_sentences && isMhaChat()) out.push(['trim', 'SillyTavern\'s option "Trim Incomplete Sentences" is on. It cuts off the hidden note at the end of every reply, so the extension does not learn who is in the scene, which scene is played and what has changed. Switch it off under "AI Response Formatting" (the A at the top).']);
    if (!d || d.stale || d.otherWorld) return out;
    const full = roomWarning({ pages: d.tokens, room: roomNow(), card: cardTokens, chat: (ctx().chat ?? []).reduce((n, m) => n + (m && !m.is_system ? String(m.mes ?? '').length : 0), 0) / CHARS_PER_TOKEN, limit: settings().maxPeople, characters: d.characters });
    if (full) out.push(['room', full]);
    for (const { name, used, off } of d.worlds.doubles ?? []) out.push([`twice ${name}`, `The ${name} lorebook is switched on more than once. Used: ${used}. Switch off: ${off.join(', ')}.`]);
    if (d.worlds.story.length && isOldStory()) out.push(['old', OLD_STORY]);
    return out;
}

/** Whether the open chat is one for the notebook: as the last scan saw it, or by its card and messages before the first scan and while none of the books is on. */
function isMhaChat() {
    const d = lastDecision;
    if (d && !d.stale && d.worlds.story.length + d.worlds.characters.length + d.worlds.world.length) return !d.otherWorld;
    return !!ctx().chat?.length && saysMha();
}
/** Whether the card or the latest messages speak of this world by name. */
function saysMha() {
    const says = /My Hero Academia|\bMHA[-_](?:\d\d|FILM|VIG|CURRENT)/i;
    return says.test(cardText() ?? '') || (ctx().chat ?? []).slice(-10).some(m => says.test(String(m?.mes ?? '')));
}

/** The pictures on the cards (pictures.js), sorted anew when the folder or the book has changed. */
const folder = createPictureFolder({ headers: () => ctx().getRequestHeaders() });
let sorted = { files: null, book: null };
function picturesNow() {
    const files = folder.files(), people = peopleBook();
    // ("book", because sortPictures gives its own "people": under that name the list was made anew for every single face.)
    if (sorted.files !== files || sorted.book !== people) sorted = { files, book: people, ...sortPictures(files ?? [], name => ({ id: idOf(people, name) })) };
    return sorted;
}
/** Who is of the other sex in the open chat. In a chat just opened it is worked out from the chat itself, once, until the books are looked at. */
let swapsFound = { mark: '', people: null, swaps: [], at: -1000 };
function swapsHere() {
    if (lastDecision && !lastDecision.stale) return lastDecision.swaps ?? [];
    // One drawing asks for every name on the page.
    if (performance.now() - swapsFound.at < 100) return swapsFound.swaps;
    const people = peopleBook(), prefs = chatPrefs(), mark = JSON.stringify([ctx().chatId, ctx().chat?.length, swapLines(prefs), prefs.swapsOff, prefs.facts, ctx().name1]);
    if (swapsFound.mark !== mark || swapsFound.people !== people) swapsFound = { mark, people, swaps: isMhaChat() ? whoIsRecast(people, prefs).swaps : [] };
    swapsFound.at = performance.now();
    return swapsFound.swaps;
}
/** The what-ifs of the open chat, as far as they are known. */
const switchedOn = () => (lastDecision && !lastDecision.stale ? lastDecision.on : undefined);
const swapOf = label => { const id = idOf(peopleBook(), label); return id ? swapsHere().find(s => s.id === id) : undefined; };
const isSwapped = label => !!swapOf(label);
/** The name a picture of somebody goes by: told as the other sex, they need pictures of their own. */
const pictureName = (label, shownName) => (!isSwapped(label) ? label : plainName(shownName) === plainName(label) ? `${label} (swapped)` : shownName);
/** The pictures of somebody told as the other sex: under the name written, under the whole name this story gives them, or as "Shoto Todoroki (swapped)". */
const swappedPictures = (swap, shownName) => [shownName, renameIn(swap.label, swap.rename ?? []), `${swap.label} (swapped)`].map(name => (name && plainName(name) !== plainName(swap.label) ? picturesNow().others.get(plainName(name)) : undefined)).find(Boolean);
/** The bot's last reply without its notes, and the names to look for in it: theirs, and those of the others on the page. */
function lastReply(label, shownName) {
    const said = String((ctx().chat ?? []).findLast(m => m && !m.is_user && !m.is_system)?.mes ?? '').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ').slice(-6000);
    const calls = name => [name, ...String(name).split(' ').filter(w => w.length > 3)], names = [...new Set([label, shownName].flatMap(calls))];
    const others = (lastDecision?.characters ?? []).flatMap(c => c.result?.people ?? []).map(p => p.label).filter(l => l !== label).flatMap(calls).filter(n => !names.includes(n));
    return { said, names, others };
}
/** The scene of the story the bot says it is playing, as its pictures name it ("MHA-18.04.31"), or null in a scene of the player's own. */
function sceneNow() {
    const d = lastDecision, r = d?.books?.[0]?.result;
    return r && !d.stale && r.choice?.status === 'chosen' && r.choice.code ? { era: r.era, code: r.choice.code } : null;
}
/** The picture for a card. */
function pictureOf(label, shownName, title, wears) {
    const all = picturesNow(), id = idOf(peopleBook(), label), d = lastDecision, swap = swapOf(label);
    const era = d?.books?.[0]?.result?.era ?? d?.state?.era ?? null;
    const pics = swap ? swappedPictures(swap, shownName) : all.people.get(id) ?? all.others.get(plainName(label)) ?? (/\bNomu\b/.test(label) ? all.people.get(idOf(peopleBook(), 'Nomu')) : undefined);
    const look = pics?.some(p => p.look) ? lookNow({ wears, has: pics.map(p => p.look).filter(Boolean), location: era === 'MHA-22' ? '' : d?.state?.location, ...lastReply(label, shownName) }) : null;
    const pic = choosePicture(pics, { era, code: stateCode(title), scene: sceneNow()?.code, look });
    return pic ? { ...pic, url: folder.urlOf(pic.file), again: () => folder.again(pic.file) } : null;
}
/** The picture of the place the scene is in (places.js), sorted anew when the folder or the book has changed. */
const placeFolder = createPictureFolder({ headers: () => ctx().getRequestHeaders(), folder: PLACE_FOLDER, most: 1280 });
let placed = { files: null, index: null };
const worldNow = () => { const world = lastDecision?.worlds?.world?.[0]; return { index: bookInfo.get(world)?.index, wording: placeCache.get(world)?.index }; };
function placesNow() {
    const files = placeFolder.files(), { index } = worldNow();
    if (placed.files !== files || placed.index !== index) placed = { files, index, ...sortPlaces(files ?? [], index) };
    return placed;
}
let spotted = { key: '', pic: null };
function placeNow() {
    const d = lastDecision, location = d?.state?.location;
    if (!location || d.stale || settings().placePictures === false || !placeFolder.files()?.length) return null;
    const now = placesNow(), { index, wording } = worldNow(), era = d.books?.[0]?.result?.era ?? d.state.era ?? null, key = [era, location, ...(d.on ?? [])].join('|');
    if (spotted.key !== key || spotted.now !== now || spotted.wording !== wording) spotted = { key, now, wording, pic: choosePlace(now.places, { location, era, index: index && worldView(index, d.on), wording }) };
    return spotted.pic ? { label: spotted.pic.label, url: placeFolder.urlOf(spotted.pic.file), again: () => placeFolder.again(spotted.pic.file) } : null;
}
/** The picture of a place of the map in a period, whether or not the first page shows pictures of places. */
function placePicture(name, era, ruined = false) {
    if (!placeFolder.files()?.length) return null;
    const { index, wording } = worldNow(), view = index && worldView(index, switchedOn()), find = location => choosePlace(placesNow().places, { location, era, index: view, wording });
    // A picture of its own ruins when it lies in ruins, not one of ruins anywhere.
    const plain = find(name), ruins = ruined ? find(`${name} → Ruins`) : null, pic = ruins && (!plain || ruins.place === plain.place) && plainName(name).includes(plainName(ruins.place)) ? ruins : plain;
    return pic ? { label: pic.label, url: placeFolder.urlOf(pic.file), again: () => placeFolder.again(pic.file) } : null;
}
/** The place of the map the story is at (map.js), by the HUD's line; what the line does not name itself the world book may know. */
function mapPlaceNow() {
    const d = lastDecision, location = d?.state?.location;
    if (!location || d.stale) return null;
    const { index, wording } = worldNow(), era = d.books?.[0]?.result?.era ?? d.state.era ?? null;
    const known = index ? placesOfLocation(index, location, era, wording).sort((a, b) => b.tier - a.tier).flatMap(p => [...p.names, ...p.around]) : [];
    return { location, id: placeOf(location, known) };
}
/** The picture of the episode the story is in (episodes.js), while the bot names the scene it plays. */
const episodeFolder = createPictureFolder({ headers: () => ctx().getRequestHeaders(), folder: EPISODE_FOLDER, most: 1280 });
let aired = { files: null, episodes: null, strangers: [] };
function episodesNow() {
    const files = episodeFolder.files();
    if (aired.files !== files) aired = { files, ...sortEpisodes(files ?? []) };
    return aired;
}
/** Whether somebody who is told as the other sex here is in this episode: its picture would have them as canon does. Before the story book has been read nobody can say. */
function showsSwapped(era, chapter) {
    const swaps = swapsHere().filter(s => s.to !== s.sex);
    if (!swaps.length) return false;
    const index = firstIndex(), about = index?.eras.get(era)?.chapterNames?.get(chapter);
    return !index || (!!about && swaps.some(s => plainName(s.label).split(' ').some(word => word.length > 2 && about.has(word))));
}
function episodeNow() {
    const d = lastDecision, book = d?.books?.[0], r = book?.result;
    if (!r || d.stale || r.choice?.status !== 'chosen' || settings().episodePictures === false || !episodeFolder.files()?.length) return null;
    const pic = chooseEpisode(episodesNow().episodes, r.era, r.choice.code);
    if (!pic || showsSwapped(r.era, pic.chapter)) return null;
    const period = indexCache.get(book.world)?.index?.eras.get(r.era);
    return { label: period?.byCode.get(r.choice.code)?.chapterTitle || r.choice.title, url: episodeFolder.urlOf(pic.file), again: () => episodeFolder.again(pic.file) };
}
const PICTURE_FAULT = 'SillyTavern did not take the picture.';
const unreadable = file => `Your browser cannot read ${file.name}. Save it as JPG or PNG and choose it again.`;
/** The file the last picture of a person was saved as. */
let savedPicture = '';
/** The file name for a new picture of somebody in a look: that of the one it replaces now, or with a period where an undated one would not be shown. */
function lookName(name, look) {
    const all = picturesNow(), pics = all.people.get(idOf(peopleBook(), name)) ?? all.others.get(plainName(name)) ?? [], d = lastDecision, title = `${name} - ${LOOK_TITLES[look]}`;
    const era = d?.books?.[0]?.result?.era ?? d?.state?.era ?? null, now = choosePicture(pics, { era, look });
    if (now?.look === look) return fileNameFor(title, now.mark);
    const fresh = { file: 'new', name, look, era: null, until: null, code: null, mark: null };
    return fileNameFor(title, choosePicture([...pics, fresh], { era, look })?.file === 'new' ? null : era);
}
/** Several files at once: the file names say what they show. */
async function addPictures(into, files) {
    let done = 0;
    const wrong = [], unread = [];
    for (const file of files) {
        const read = readFileName(file.name);
        try {
            if (!read) throw new Error('no picture');
            await into.save(fileNameFor(read.name, read.mark), file);
            done++;
        } catch (error) { console.warn('[MHA - Helper Bot Extension]', file.name, error); (error?.unread ? unread : wrong).push(file.name); }
    }
    await readFolder(into);
    return { done, wrong, unread };
}
const readFolder = which => which.read().catch(error => { console.warn('[MHA - Helper Bot Extension]', 'the picture folder could not be read', error); });
const pictures = {
    folder: FOLDER,
    of: pictureOf,
    count: () => (folder.files() ? folder.files().filter(readFileName).length : null),
    strangers: () => (peopleBook()?.byName ? picturesNow().strangers.filter(f => !/\(swapped\)|^License - /.test(f)) : []),
    nameFor: pictureName,
    stateCode,
    sceneMark: () => { const s = sceneNow(); return s ? `${s.era}.${s.code}` : null; },
    looks: LOOK_TITLES,
    load: () => readFolder(folder),
    add: files => addPictures(folder, files),
    /** One picture for one person: `mark` is a period, a state or nothing (always). */
    async set(name, mark, file) {
        try { savedPicture = await folder.save(LOOK_TITLES[mark] ? lookName(name, mark) : fileNameFor(name, mark), file); } catch (error) { console.warn('[MHA - Helper Bot Extension]', error); return error?.unread ? unreadable(file) : PICTURE_FAULT; }
        await pictures.load();
        return '';
    },
    saved: () => savedPicture,
    async remove(file) {
        try { await folder.remove(file); } catch (error) { console.warn('[MHA - Helper Bot Extension]', error); return 'SillyTavern did not remove the picture.'; }
        await pictures.load();
        return '';
    },
};

const places = {
    folder: PLACE_FOLDER,
    now: placeNow,
    count: () => (placeFolder.files() ? placeFolder.files().filter(readFileName).length : null),
    strangers: () => (worldNow().index ? placesNow().own : []),
    load: () => readFolder(placeFolder),
    add: files => addPictures(placeFolder, files),
    on: () => settings().placePictures !== false,
    setOn: on => { settings().placePictures = on; ctx().saveSettingsDebounced(); notebook.refresh(); },
};

const episodes = {
    folder: EPISODE_FOLDER,
    now: episodeNow,
    count: () => (episodeFolder.files() ? episodeFolder.files().length - episodesNow().strangers.length : null),
    strangers: () => (episodeFolder.files() ? episodesNow().strangers : []),
    load: () => readFolder(episodeFolder),
    add: files => addPictures(episodeFolder, files),
    on: () => settings().episodePictures !== false,
    setOn: on => { settings().episodePictures = on; ctx().saveSettingsDebounced(); notebook.refresh(); },
};

/** The picture pack (pack.js): one ZIP with the pictures of people, places and episodes. */
const pack = {
    async add(file, step) {
        let result = null, fault = '';
        try { result = await addPack(file, { [FOLDER]: folder, [PLACE_FOLDER]: placeFolder, [EPISODE_FOLDER]: episodeFolder }, step); } catch (error) {
            console.warn('[MHA - Helper Bot Extension]', error);
            fault = Object.values(PACK_FAULTS).includes(error?.message) ? error.message : 'The pack could not be read. Try it again, or unpack it by hand as the README says.';
        }
        await Promise.all([folder, placeFolder, episodeFolder].map(readFolder));
        return { ...result, fault };
    },
};

/** What the diary shows of a chapter: the episode it played, or else the place it was in. */
const chapterPictures = new WeakMap();
function chapterPicture(chapter) {
    const cfg = settings(), files = [episodeFolder.files()?.length, placeFolder.files()?.length, cfg.episodePictures, cfg.placePictures, swapsHere().map(s => s.id + s.to).join(), [...(switchedOn() ?? [])].join(), !!worldNow().index, !!firstIndex()].join('|'), known = chapterPictures.get(chapter);
    if (known?.files === files) return known.pic;
    let pic = null;
    if (settings().episodePictures !== false && episodeFolder.files()?.length) {
        const hit = chapter.moments.map(m => m.code && chooseEpisode(episodesNow().episodes, chapter.era, m.code)).find(x => x && !showsSwapped(chapter.era, x.chapter));
        if (hit) pic = { url: episodeFolder.urlOf(hit.file), again: () => episodeFolder.again(hit.file) };
    }
    if (!pic && settings().placePictures !== false && placeFolder.files()?.length) {
        const { index, wording } = worldNow(), hit = choosePlace(placesNow().places, { location: chapter.moments.at(-1).location || chapter.place, era: chapter.era, index: index && worldView(index, switchedOn()), wording });
        if (hit) pic = { url: placeFolder.urlOf(hit.file), again: () => placeFolder.again(hit.file) };
    }
    chapterPictures.set(chapter, { files, pic });
    return pic;
}

/** Whether something else keeps a summary of this chat that comes along by itself: Summaryception, or SillyTavern's own Summarize. */
const summarized = () => !!ctx().chatMetadata?.summaryception?.layers?.some(l => (Array.isArray(l) ? l.length : l)) || !!ctx().extensionPrompts?.['1_memory']?.value;

const isBusy = () => !!document.body.dataset.generating || document.getElementById('mes_stop')?.checkVisibility?.() === true;

/** Starts a chat that goes on where this one stands (slimChat in diary.js). The old one is left as it is. */
async function continueStory({ keep, recap }) {
    const c = ctx(), no = text => ({ ok: false, text });
    if (c.groupId) return no('A group chat cannot be continued this way.');
    if (c.characterId === undefined || !(c.chat ?? []).length) return no('No chat is open.');
    if (isBusy()) return no('The bot is still writing. Try again when it has finished.');
    if (c.chat.length <= keep) return no('This chat is shorter than what you want to keep whole.');
    const old = c.getCurrentChatId?.() ?? c.chatId, long = c.chat.length;
    // The player may have gone elsewhere in the meantime, and SillyTavern would open the new chat under whoever is selected then.
    // An edit leaves the number of messages as it is, and a fact or another choice for this chat all of the messages.
    const words = () => ctx().chat.map(m => m?.mes ?? '').join('\u0001') + JSON.stringify(ctx().chatMetadata?.[MODULE] ?? null);
    let copied = null;
    const moved = () => { const n = ctx(); return (copied !== null && words() !== copied) || n.characterId !== c.characterId || n.groupId || (n.getCurrentChatId?.() ?? n.chatId) !== old || n.chat.length !== long || isBusy(); };
    try {
        await c.saveChat();
        if (moved()) return no('Stopped, because the chat has changed in the meantime. Nothing was saved.');
        const card = c.characters[c.characterId], prefs = chatPrefs(), part = prefs.diary.part + 1;
        copied = words();
        const messages = slimChat(c.chat, keep), metadata = structuredClone(c.chatMetadata ?? {});
        // Its own mark, or SillyTavern would take the two chats for one; and the way back that a branch has.
        metadata.integrity = c.uuidv4?.() ?? globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
        metadata.main_chat = old;
        delete metadata.lastInContextMessageId;
        metadata[MODULE] = { ...prefs, opener: [], diary: { ...prefs.diary, recap, part } };
        const stamp = c.humanizedDateTime?.() ?? new Date().toISOString().replace(/[:.]/g, '-');
        const file = `${String(c.name2 ?? card.name).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()} - Part ${part} - ${stamp}`;
        const response = await fetch('/api/chats/save', {
            method: 'POST', cache: 'no-cache', headers: c.getRequestHeaders(),
            body: JSON.stringify({ ch_name: card.name, file_name: file, avatar_url: card.avatar, force: false, new_chat: true, chat: [{ user_name: c.name1, character_name: c.name2, create_date: stamp, chat_metadata: metadata }, ...messages] }),
        });
        if (!response.ok) throw new Error(`the server answered ${response.status}`);
        if (moved()) return no(`The new chat is saved as "${file}". It was not opened, because you went on in the meantime. You find it under "Manage chat files".`);
        await c.openCharacterChat(file);
        if ((ctx().getCurrentChatId?.() ?? ctx().chatId) !== file || ctx().chat.length !== messages.length) return no(`The new chat was saved as "${file}", but it did not open. You find it under "Manage chat files".`);
        return { ok: true, text: `This is part ${part}. The old chat is untouched, under "Manage chat files" as "${old}".` };
    } catch (error) {
        console.error(LOG, 'the story could not be continued in a new chat', error);
        return no('That did not work, and the old chat is as it was. The browser console (F12) says why.');
    }
}

/** The person of the books behind a name in the diary, a name given by the gender swap included. */
let metKnown = { people: null, swaps: '', names: new Map() };
function metAs(name) {
    const people = peopleBook();
    if (!people?.byName) return null;
    const swaps = swapsHere(), mark = JSON.stringify(swaps.map(s => [s.id, s.rename]));
    if (metKnown.people !== people || metKnown.swaps !== mark) metKnown = { people, swaps: mark, names: new Map() };
    if (!metKnown.names.has(name)) {
        // "Shoko" and "Shoko Todoroki" are both Shoto Todoroki under his new name.
        const plain = plainName(name), swap = swaps.find(s => s.rename?.length && (s.rename.some(([, to]) => plainName(to) === plain) || [s.label, ...s.names].some(n => { const now = plainName(renameIn(n, s.rename)); return now === plain && now !== plainName(n); })));
        const person = swap ?? personOf(people, name);
        metKnown.names.set(name, person ? { id: person.id, label: person.label, names: [person.label, ...(person.names ?? [])] } : null);
    }
    return metKnown.names.get(name);
}
/** The person of the books the player's persona goes by with a part of the name ("Toga", "Deku"). An everyday name says nothing, and what the bot has noted counts. */
let personaKnown = { mark: '', people: null, id: null };
function personaId() {
    const people = peopleBook(), name = persona().name, kind = lastDecision?.stale ? '' : lastDecision?.player?.kind ?? '', mark = `${name}|${kind}`;
    if (personaKnown.mark !== mark || personaKnown.people !== people) personaKnown = { mark, people, id: !people?.byName || !name || kind === 'own' || isEverydayName(name) ? null : personOf(people, name)?.id ?? null };
    return personaKnown.id;
}
/** Whether a name in the diary is the player's own. */
function isMe(name) {
    const words = plainName(name).split(' ').filter(Boolean), mine = [persona().name, lastDecision?.stale ? '' : lastDecision?.player?.name, chatPrefs().license.name].map(x => plainName(x).split(' ').filter(Boolean)).filter(x => x.length);
    if (!words.length || /^(?:you|user|me|player)$/.test(words.join(' '))) return true;
    const own = personaId();
    if (own && idOf(peopleBook(), name) === own) return true;
    // "Kai" is the player's Kai; "Kai Chisaki" is not.
    return mine.some(m => words.every(w => m.includes(w)) || (m.every(w => words.includes(w)) && !personOf(peopleBook(), name)));
}

/** Hands the browser a file to save. */
function saveFile(blob, name) {
    const url = URL.createObjectURL(blob), a = Object.assign(document.createElement('a'), { href: url, download: name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
}
/** Loads a picture of ours, with a second try when the first request is lost; null when there is none to be had. */
async function loadImage(pic) {
    for (let url = pic?.url; url; url = pic.again?.()) {
        const image = new Image();
        image.src = url;
        try { await image.decode(); return image; } catch { /* the second try, or none */ }
    }
    return null;
}

/** The colour the pictures of the saved story stand on (BOOK_STYLE in chronicle.js). */
const PAPER = '#f8f3e7';
/** The whole diary as one HTML file with its pictures inside. `step` is told how far it is. */
async function storyFile({ whole = true, pictures: withPictures = true, step = () => {} } = {}) {
    const { moments, chapters } = diaryNow(), stars = starsNow(), struck = new Set(chatPrefs().struck), shown = new Set();
    if (!moments.length) return 'There is nothing in the diary yet.';
    const wanted = new Map(), note = (pic, most) => { if (!withPictures || !pic) return null; if (!wanted.has(pic.url)) wanted.set(pic.url, { pic, most }); return pic.url; };
    const periods = [];
    for (const c of chapters) {
        const at = c.moments.at(-1), all = [];
        shown.clear();
        for (const name of c.people) {
            const p = metAs(name), id = p?.id ?? name;
            if (isMe(name) || (p && isMe(p.label)) || shown.has(id)) continue;
            shown.add(id);
            all.push({ label: name, pic: note(diary.face(name, at), 160) });
        }
        const chapter = { place: c.place, region: c.region, times: c.times, pic: note(chapterPicture(c), 900), people: all, moments: c.moments, turns: turnsOf(c.moments, struck) };
        if (periods.at(-1)?.era === c.era) periods.at(-1).chapters.push(chapter); else periods.push({ era: c.era, name: notebook.periodName(c.era), chapters: [chapter] });
    }
    for (const p of periods) p.glance = glanceOf(p.chapters.flatMap(c => c.moments), { who: metAs, me: isMe, struck, stars });
    const data = new Map(), list = [...wanted.values()], id = ctx().chatId;
    let done = 0;
    const work = async () => {
        for (let x = list.shift(); x; x = list.shift()) {
            const image = await loadImage(x.pic);
            if (image) {
                const s = Math.min(1, x.most / Math.max(image.naturalWidth, image.naturalHeight)), canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(image.naturalWidth * s)), height: Math.max(1, Math.round(image.naturalHeight * s)) });
                const paper = canvas.getContext('2d');
                // A cut-out portrait stands on the page's own colour: a JPEG would make it black.
                paper.fillStyle = PAPER;
                paper.fillRect(0, 0, canvas.width, canvas.height);
                paper.drawImage(image, 0, 0, canvas.width, canvas.height);
                data.set(x.pic.url, canvas.toDataURL('image/jpeg', 0.82));
            }
            step(++done, wanted.size);
        }
    };
    await Promise.all([1, 2, 3, 4].map(work));
    const font = await fetch(new URL('./Bangers-Regular.ttf', import.meta.url)).then(r => (r.ok ? r.blob() : null)).then(b => b && new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ok(''); r.readAsDataURL(b); })).catch(() => '');
    if (ctx().chatId !== id) return 'Another chat was opened meanwhile. Nothing was saved.';
    const name = chatPrefs().license.name || start.playerName(), title = name ? `The story of ${name}` : 'My story';
    const text = bookHtml({ title, about: `${periods.length === 1 ? periods[0].name : `${periods[0].name} to ${periods.at(-1).name}`} · ${moments.length.toLocaleString('en-US')} moments`, periods, stars, whole, pictures: data, font: font || '' });
    saveFile(new Blob([text], { type: 'text/html' }), `${title}.html`);
    const lost = wanted.size - data.size;
    return `Saved as "${title}.html", ${(text.length / 1e6).toFixed(1)} MB. Your browser has put it into its folder for downloads.${lost ? ` ${lost} ${lost === 1 ? 'picture' : 'pictures'} could not be loaded.` : ''}`;
}

const diary = {
    read: diaryNow,
    chat: () => ctx().chatId,
    sizes: Object.keys(RECAP_SIZES),
    most: RECAP_MAX,
    prefs: () => chatPrefs().diary,
    /** The recap as it would go out in this length, or as it does. */
    recap: size => recapNow(size === undefined ? undefined : { recap: size, text: '' }),
    tokens: tokensOf,
    /** Who somebody in the diary is, also under the name they have in this story; null for somebody the books do not know. */
    who: metAs,
    isMe,
    struck: () => new Set(chatPrefs().struck),
    stars: starsNow,
    star(moment) {
        // The page may be older than the diary: while a reply comes in, the chat is read anew.
        const next = chatPrefs(), { moments } = diaryNow(), now = moments.find(m => m === moment) ?? moments.find(m => m.at === moment.at && starOf(m) === starOf(moment));
        if (!now) return notebook.refresh();
        next.diary.stars = toggleStar(moments, next.diary.stars, now);
        saveChatPrefs(next);
        notebook.refresh();
    },
    people: () => peopleMet(diaryNow().moments, metAs, isMe, new Set(chatPrefs().struck)),
    turns: moments => turnsOf(moments, new Set(chatPrefs().struck)),
    glance: moments => glanceOf(moments, { who: metAs, me: isMe, struck: new Set(chatPrefs().struck), stars: starsNow() }),
    numbers: () => numbersOf(diaryNow().moments, { who: metAs, me: isMe, struck: new Set(chatPrefs().struck), stars: starsNow() }),
    find: query => findMoments(diaryNow().moments, query, m => [notebook.periodName(m.era), ...m.cast.flatMap(name => metAs(name)?.names ?? [])].filter(Boolean).join(' / ')),
    book: storyFile,
    set(change) { return changePrefs(next => {
        const { at, ...what } = change, { moments } = diaryNow(), here = at && ownEnd(moments, at) >= 0 ? at : this.mark();
        Object.assign(next.diary, what, 'text' in what ? (what.text ? here : { upTo: 0, end: '' }) : {});
    }); },
    /** Where a recap of the story as it stands now ends. */
    mark() { const { moments } = diaryNow(), upTo = recapPart(moments).length; return { upTo, end: endMark(moments[upTo - 1]) }; },
    /** The player's own wording is set aside, as the moment it ends at is gone. */
    aside: () => { const own = chatPrefs().diary; return !!own.text.trim() && ownEnd(diaryNow().moments, own) < 0; },
    picture: chapter => chapterPicture(chapter),
    /** The picture of somebody as they were then. */
    face(name, moment) {
        // "Shoko" is whoever has that name in this story, and goes by the picture made for them.
        const all = picturesNow(), who = metAs(name), swap = who && swapsHere().find(s => s.id === who.id);
        const pics = swap ? swappedPictures(swap, name) : all.people.get(who?.id ?? idOf(peopleBook(), name)) ?? all.others.get(plainName(name)), pic = choosePicture(pics, { era: moment.era, scene: moment.code, look: lookOfPlace(moment.location) });
        return pic ? { url: folder.urlOf(pic.file), again: () => folder.again(pic.file) } : null;
    },
    async goTo(at) {
        notebook.close();
        const find = () => document.querySelector(`#chat .mes[mesid="${at}"]`);
        // An old message may not be drawn yet; SillyTavern's own command draws what is missing.
        if (!find()) {
            const wait = globalThis.toastr?.info?.('SillyTavern is drawing the older messages. That takes a few seconds in a long chat.', 'Diary', { timeOut: 0, extendedTimeOut: 0 });
            await Promise.resolve(ctx().executeSlashCommandsWithOptions?.(`/chat-jump ${at}`)).catch(error => console.warn(LOG, 'could not go to the message', error));
            if (wait) globalThis.toastr.clear(wait);
        }
        find()?.scrollIntoView({ block: 'start', behavior: 'instant' });
    },
    /** What the form starts with: whoever hides old messages has them summed up up to there, so nothing after that is hidden. */
    offer() {
        const chat = ctx().chat ?? [], hidden = chat.findLastIndex(m => m?.is_system), own = summarized();
        return { messages: chat.length, keep: own && hidden >= 0 ? Math.min(200, Math.max(10, chat.length - 1 - hidden)) : 20, summarized: own, group: !!ctx().groupId };
    },
    start: continueStory,
};

/** The newspaper (news.js). undefined: not loaded yet; null: the file is missing. */
let newsFile, newsLoading = null;
/** What the bot has noted about people, a line each, without what the player has struck out. */
const notesNow = () => { const struck = new Set(chatPrefs().struck); return diaryNow().moments.flatMap(m => m.changed.filter(x => !struck.has(changeKey(x))).map(x => `${x.name}: ${x.text}`)); };
const news = {
    load: () => newsLoading ??= fetch(new URL('./news.json', import.meta.url)).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
        .then(x => { newsFile = x; }, error => { newsFile = null; newsLoading = null; console.error(LOG, 'could not load the newspaper', error); }),
    data: () => newsFile,
    prefs: () => chatPrefs().news,
    set: change => changePrefs(next => { next.news = newsPrefs({ ...next.news, ...change }); }),
    guess: state => guessYou({ affiliation: state?.affiliation, location: state?.location, persona: persona().text, name: start.playerName() }),
    /** The periods this chat has been through. */
    played: () => new Set((ctx().chat ?? []).filter(m => m && !m.is_user).map(m => /MHA_CURRENT\s+(MHA-\d\d)\b/.exec(String(m.mes ?? ''))?.[1]).filter(Boolean)),
    /** The player's facts and what the bot has noted about people, a line each. */
    said: () => [...chatPrefs().facts, ...notesNow()].join('\n'),
    quote: article => intoMessage(asMessage(article)),
};

/** Puts a line into the message box, after what stands there. */
function intoMessage(text) {
    const box = document.getElementById('send_textarea');
    if (!box) return;
    box.value = [box.value.trim(), text].filter(Boolean).join('\n\n');
    box.dispatchEvent(new Event('input', { bubbles: true }));
    notebook.close();
    box.focus();
}

/** Going on to another arc by hand: a line in the player's message, which is what they would have to type otherwise. */
const arcs = {
    /** The arcs after this one, the next one first. Nothing follows a film or a flashback. */
    after(era) {
        const index = firstIndex(), list = [];
        for (let next = index && era ? followingEra(index, era) : null; next && list.length < 40; next = followingEra(index, next)) list.push(next);
        return list;
    },
    /** Whether the bot is told to go on by itself when this arc is over. */
    alone: era => !!settings().sceneMenu && !!settings().leadWhenOver && MAIN_EVENT[followingEra(firstIndex(), era)]?.from !== 'never',
    go(era) {
        const box = document.getElementById('send_textarea'), changed = box && restage(box.value, era);
        if (!changed) return intoMessage(`[Set stage: ${era}]`);
        // The message sets a stage already, typed or from this button: only the arc in it changes.
        box.value = changed;
        intoMessage('');
    },
};

/** SillyTavern's own module for personas, for the picture of the one in use. */
let personas = null;
import(new URL('../../../personas.js', import.meta.url).href).then(m => { personas = m; }, () => {});

/** The hero license (license.js). */
const license = {
    states: LICENSES,
    prefs: () => chatPrefs().license,
    set(change) {
        const next = chatPrefs();
        next.license = licensePrefs({ ...next.license, ...change });
        saveChatPrefs(next);
        notebook.refresh();
    },
    guess() {
        const d = lastDecision, here = d && !d.stale && !d.otherWorld ? d : null, chat = ctx().chat ?? [], hud = parseHud(String(chat.findLast(m => m && !m.is_user && parseHud(String(m.mes ?? '')))?.mes ?? ''))?.fields ?? {};
        return guessLicense({
            era: here?.books?.[0]?.result?.era ?? here?.state?.era ?? diaryNow().moments.at(-1)?.era ?? null, affiliation: hud.affiliation ?? here?.state?.affiliation ?? '', quirk: hud.quirk ?? '',
            persona: persona().text, name: chatPrefs().license.name || start.playerName(), player: here?.player ?? null, news: chatPrefs().news, said: notesNow(), facts: chatPrefs().facts, location: hud.location ?? here?.state?.location ?? '',
        });
    },
    now: () => licenseNow(license.prefs(), license.guess()),
    text: licenseText,
    draw: drawLicense,
    /** The photo: the one chosen for it, that of the person of canon who is played, or the persona's. */
    photo(name) {
        const own = name && picturesNow().others.get(plainName(photoName(name)))?.[0], played = lastDecision?.stale ? null : lastDecision?.player?.name;
        if (own) return { url: folder.urlOf(own.file), again: () => folder.again(own.file), file: own.file };
        const pic = played && pictureOf(played, played), avatar = personas?.user_avatar;
        return pic || (avatar && !/^user-default\.png$/i.test(avatar) ? { url: `User Avatars/${encodeURIComponent(avatar)}` } : null);
    },
    load: loadImage,
    async setPhoto(name, file) {
        try { await folder.save(fileNameFor(photoName(name), null), file); } catch (error) { console.warn(LOG, error); return PICTURE_FAULT; }
        await pictures.load();
        return '';
    },
    removePhoto: file => pictures.remove(file),
    save: (canvas, card) => new Promise(ok => canvas.toBlob(blob => { if (blob) saveFile(blob, `${LICENSES.find(x => x[0] === card.state)?.[1] ?? 'License'} - ${card.name || 'my character'}.png`); ok(!!blob); }, 'image/png')),
    quote: card => intoMessage(licenseMessage(card)),
};
const photoName = name => `License - ${name}`;

/** The picture behind the bar: the place of the last reply, or else its episode. */
let barPlace = { key: '', pic: null };
function barPicture(last, era) {
    const cfg = settings(), { index, wording } = worldNow(), key = [era, last.location, last.code, placeFolder.files()?.length, episodeFolder.files()?.length, cfg.placePictures, cfg.episodePictures, !!index, !!firstIndex(), swapsHere().map(s => s.id + s.to).join(), [...(switchedOn() ?? [])].join()].join('|');
    if (barPlace.key === key) return barPlace.pic;
    const hit = cfg.placePictures !== false && placeFolder.files()?.length && last.location ? choosePlace(placesNow().places, { location: last.location, era, index: index && worldView(index, switchedOn()), wording }) : null;
    const played = !hit && cfg.episodePictures !== false && last.code && episodeFolder.files()?.length ? chooseEpisode(episodesNow().episodes, era, last.code) : null, scene = played && !showsSwapped(era, played.chapter) ? played : null;
    barPlace = { key, pic: hit ? { url: placeFolder.urlOf(hit.file), again: () => placeFolder.again(hit.file) } : scene ? { url: episodeFolder.urlOf(scene.file), again: () => episodeFolder.again(scene.file) } : null };
    return barPlace.pic;
}
/**
 * What the bar above the chat shows: the last reply's HUD and those its note names as present. It is read from the chat
 * alone. A look at the books after every reply would hold up a slow device for seconds.
 */
function barNow() {
    if (settings().sceneBar === false || !(ctx().chat ?? []).some(m => m?.is_user) || !isMhaChat()) return null;
    const last = diaryNow().moments.at(-1), d = lastDecision && !lastDecision.stale && !lastDecision.otherWorld ? lastDecision : null;
    if (!last) return null;
    const era = chatPrefs().eraOverride || last.era, met = new Set(), people = [], states = new Map();
    // The state somebody is in is known from the reply before, and picks the better picture.
    if (d && (d.books?.[0]?.result?.era ?? d.state?.era) === era) for (const { result } of d.characters ?? []) {
        const by = new Map((result.picks ?? []).map(p => [p.uid, p]));
        for (const p of result.people ?? []) { const state = (p.entries ?? []).map(uid => by.get(uid)).find(x => /^state /.test(x?.reason ?? '')); if (state) states.set(idOf(peopleBook(), p.label), { label: p.label, state }); }
    }
    for (const name of last.cast) {
        const who = metAs(name);
        // "two police officers" are nobody one could show.
        if (isMe(name) || (who && isMe(who.label)) || (!who && !/^\p{Lu}/u.test(name)) || met.has(who?.id ?? name)) continue;
        met.add(who?.id ?? name);
        const now = who && states.get(who.id);
        people.push({ name, pic: now ? pictureOf(now.label, name, now.state.title, now.state.wears) : diary.face(name, last) });
    }
    return { title: `${era} · ${notebook.periodName(era)}`, place: shortPlace(last.location), time: last.time, pic: barPicture(last, era), people };
}
const sceneBar = createSceneBar({
    now: barNow,
    open: () => notebook.open('now'),
    off: () => { bar.setOn(false); globalThis.toastr?.info('The bar can be switched on again in the notebook, under Settings.', 'MHA - Helper Bot Extension'); },
});
const bar = {
    on: () => settings().sceneBar !== false,
    setOn(on) { settings().sceneBar = on; ctx().saveSettingsDebounced(); showBar(); notebook.refresh(); if (on) lookForBar(); },
};
function showBar() {
    try { sceneBar.refresh(); } catch (error) { console.error(LOG, 'the scene bar could not be drawn', error); }
}
/** Draws the bar anew once a message has come, gone or changed, and has the lists of the pictures read first. */
let looking = null;
function lookForBar() {
    clearTimeout(looking);
    if (!bar.on()) return;
    looking = setTimeout(async () => {
        if (!isMhaChat()) return showBar();
        showBar();
        const missing = [folder, placeFolder, episodeFolder].filter(which => !which.files());
        if (missing.length) { await Promise.all(missing.map(readFolder)); showBar(); }
    }, 150);
}

/** What may stand in front of a fact in the first message, with a colon: the form's own word for it, and what players make of that. "Rumor:" is none. */
const SAYS_SO = /(?:^|[\n.!?;])[\s"“”*_•(\[-]*(?:lore[\s-]?choices?|(?:what (?:is|was) |what['’]s )?(?:different|changed)(?: here| in this story)?|changes?|differences?|divergences?|facts?|what[\s-]?ifs?|au|setting)\s*\d{0,2}\s*:$/;

/** The quick start: a form that writes the first message of a new story (quickstart.js). */
const start = {
    freedoms: FREEDOMS,
    roles: rolesIn,
    /** Whether the open chat is an MHA chat in which the player has not said anything yet. */
    fresh() { const c = ctx(); return !c.groupId && !!c.chat?.length && !c.chat.some(m => m?.is_user) && isMhaChat(); },
    playerName: () => { const name = String(ctx().name1 ?? '').trim(); return RE_NO_NAME.test(name) ? '' : name; },
    message: choice => startMessage(choice, commandOf([cardText(), ...(ctx().chat?.[0]?.swipes ?? []), ctx().chat?.[0]?.mes])),
    episode(era, code) {
        const all = code && settings().episodePictures !== false && episodeFolder.files()?.length ? episodesNow().episodes : null;
        // While choosing, the picture stands for the whole episode: one of a later scene will do.
        const pic = all && (chooseEpisode(all, era, code) ?? all.get(`${era}.${Number(code.split('.')[0])}`)?.[0]);
        return pic ? { label: pic.label, url: episodeFolder.urlOf(pic.file), again: () => episodeFolder.again(pic.file) } : null;
    },
    /** The person of canon the persona stands for, '' for somebody else: a player's own Kai is not Kai Chisaki. */
    personaIs() {
        const people = peopleBook(), who = people?.byName ? whoIsPlayed(people, [], persona(), '') : null;
        return who?.name ? personOf(people, who.name)?.label ?? '' : '';
    },
    /** The person of canon who goes by this name. null: nobody; undefined: there is no book to look in. */
    known(name) { const people = peopleBook(); return people?.byName ? personOf(people, name)?.label ?? null : undefined; },
    face: (name, era) => diary.face(name, { era, code: null, location: '' }),
    /** Puts the message into the message box and sends it, if asked to. */
    async begin(what) {
        if (start.busy) return '';
        start.busy = true;
        try { return await start.write(what); } finally { start.busy = false; }
    },
    async write({ message, changes, send }) {
        if (!document.getElementById('send_textarea')) return 'The message box of SillyTavern was not found.';
        if (!start.fresh()) return 'This chat has already begun. Open a new one first.';
        const id = ctx().getCurrentChatId?.(), first = ctx().chat[0];
        // A card whose greetings are the pages of a manual: with the empty one, the manual does not go out with every reply.
        const page = blankGreeting(first);
        if (page >= 0) await turnTo(first, page);
        if (ctx().getCurrentChatId?.() !== id || ctx().chat[0] !== first || !start.fresh()) return 'Another chat was opened meanwhile. Nothing was sent.';
        // The player has taken the first message back and begins again: what it had noted goes with it.
        start.recheck();
        if (ctx().getCurrentChatId?.() !== id) return 'Another chat was opened meanwhile. Nothing was sent.';
        // What the form wrote itself is replaced as long as nobody has touched it. Everything else in the box is the player's, and stays.
        const box = document.getElementById('send_textarea'), own = start.put?.id === id && box.value === start.put.box, theirs = own ? start.put.theirs : box.value.trim();
        box.value = [theirs, message].filter(Boolean).join('\n\n');
        start.put = { id, theirs, box: box.value, facts: changesOf(changes) };
        start.writing = true;
        try { box.dispatchEvent(new Event('input', { bubbles: true })); } finally { start.writing = false; }
        notebook.close();
        if (theirs) globalThis.toastr?.info(`There was something in the message box already. It stands above the new start now: look it over${send ? ', then send it yourself' : ''}.`, 'MHA - Helper Bot Extension');
        if (send && !theirs) document.getElementById('send_but')?.click();
        else box.focus();
        return '';
    },
    /** Sent, or typed into: what stands in the message box from now on is the player's, even if it reads the same. */
    letGo() { if (start.put && !start.writing) start.put.box = null; },
    /** The first message is out: what it says is different here becomes a fact of the chat. Only what still stands in it, and nothing before. */
    sent() {
        const put = start.put, c = ctx();
        if (!put || put.noted || c.getCurrentChatId?.() !== put.id) return;
        const mine = (c.chat ?? []).filter(m => m?.is_user);
        if (mine.length !== 1) return;
        const next = chatPrefs();
        put.noted = put.facts.filter(f => start.stands(f, mine[0].mes)).flatMap(f => cleanFacts(f)).filter(f => !next.facts.includes(f));
        if (!put.noted.length) return;
        next.facts = cleanFacts([...next.facts, ...put.noted].join('\n'));
        // Kept with the chat: whatever the first message has brought along goes when the message goes.
        next.opener = put.noted;
        saveChatPrefs(next);
        renderChatControls();
    },
    /**
     * Whether a message still says this, as a sentence of its own: "I doubt Twice is alive" does not say "Twice is alive",
     * and neither do "Rumor: Twice is alive" and '"Twice is alive," they say'. Quotation marks, brackets and list marks around it do not matter.
     */
    stands(fact, message) {
        const text = String(message ?? '').toLowerCase();
        // SillyTavern has filled in {{user}} and the like on sending.
        return [fact, ctx().substituteParams?.(fact) ?? fact].map(x => String(x).toLowerCase().trim().replace(/[.!]+$/, '')).filter(Boolean).some(x => {
            for (let at = text.indexOf(x); at >= 0; at = text.indexOf(x, at + 1)) {
                const before = text.slice(0, at), head = before.replace(/["“”„«»*_•()[\]\s–—-]+$/, ''), after = text.slice(at + x.length);
                const opens = !head || /[.!?;]$/.test(head) || (!head.endsWith(':') && before.slice(head.length).includes('\n')) || SAYS_SO.test(head);
                if (opens && /^\s*(?:[.!;\n"“”»*_)\]]|$)/.test(after) && !/^[.!,]?["”»]\s*[a-z]/.test(after)) return true;
            }
            return false;
        });
    },
    /** The first message was taken back or written anew: what it no longer says is no fact of this chat any more. */
    recheck() {
        const c = ctx(), next = chatPrefs(), first = (c.chat ?? []).find(m => m?.is_user);
        // Sent again, it brings them along again, also when a rewording had taken them out before.
        if (!first && start.put?.id === c.getCurrentChatId?.()) start.put.noted = null;
        if (!next.opener.length || c.groupId) return;
        const gone = next.opener.filter(f => !first || !start.stands(f, first.mes));
        if (!gone.length) return;
        next.opener = next.opener.filter(f => !gone.includes(f));
        next.facts = next.facts.filter(f => !gone.includes(f));
        saveChatPrefs(next);
        renderChatControls();
    },
};

/** Shows another of the greeting's pages. SillyTavern does nothing, and says nothing, when its arrows are switched off: then by hand. */
async function turnTo(message, page) {
    const c = ctx();
    try { await c.swipe?.to?.(null, 'right', { message, forceSwipeId: page }); } catch (error) { console.warn(LOG, 'the first page could not be changed by a swipe', error); }
    if (c.chat[0] !== message || message.mes === message.swipes[page]) return;
    Object.assign(message, { swipe_id: page, mes: message.swipes[page], extra: structuredClone(message.swipe_info?.[page]?.extra ?? {}) });
    c.updateMessageBlock?.(0, message);
    await c.saveChat?.();
}

/** In a chat that has not begun, a line above the message box that leads to the quick start. */
function showStartHint() {
    // The books are often switched on for every chat: a bot that says nothing of this world and has no book of it gets no such line.
    const old = document.getElementById('mha_start_hint'), sure = () => saysMha() || showsThisWorld(cardText() ?? '') || (!!lastDecision && isLinked(lastDecision.worlds));
    const wanted = settings().startHint !== false && start.fresh() && sure();
    if (!wanted) return old?.remove();
    // Without the lorebooks there is nothing the form could begin with: then the line says what is missing.
    const d = lastDecision, read = d && !d.stale, off = read && !(d.worlds.story.length + d.worlds.characters.length + d.worlds.world.length) ? 'The MHA lorebooks are not switched on' : read && !d.worlds.story.length ? 'The MHA story lorebook is not switched on' : '';
    if (old?.dataset.off === off) return;
    old?.remove();
    const hint = $(`<div id="mha_start_hint" class="mha-start-hint" data-off="${off}"><button type="button" class="mha-start-go">${off ? `<i class="fa-solid fa-book-atlas" aria-hidden="true"></i> ${off}<span>: see how</span>` : '<i class="fa-solid fa-bolt" aria-hidden="true"></i> Quick start<span>: who are you, and when does it begin?</span>'}</button><button type="button" class="mha-start-off" title="Do not show this again" aria-label="Do not show this again"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>`);
    hint.find('.mha-start-go').on('click', () => notebook.open('now'));
    hint.find('.mha-start-off').on('click', () => { settings().startHint = false; ctx().saveSettingsDebounced(); hint.remove(); globalThis.toastr?.info('The quick start stays in the notebook: open it in a new chat.', 'MHA - Helper Bot Extension'); });
    $('#form_sheld').prepend(hint);
}

const notebook = createNotebook({
    diary,
    news,
    license,
    bar,
    start,
    pictures,
    pack,
    places,
    episodes,
    version: VERSION,
    looksMax: LOOKS_MAX,
    unsureText: UNSURE,
    decision: () => lastDecision,
    problem: nothingToShow,
    missing: missingBooks,
    advice: () => advice().map(x => x[1]),
    notice: () => (installedVersion ? staleText() : ''),
    prefs: chatPrefs,
    persona: () => persona().text,
    index: firstIndex,
    calendar: era => ERA_CALENDAR[era] ?? '',
    rescan: anew => rescan(anew === true),
    /** Texts of the books as this story tells them: another name, "she" for "he". */
    sayer: () => whoIsRecast(peopleBook(), chatPrefs()).say,
    map: {
        folder: new URL('./maps/', import.meta.url).href,
        here: mapPlaceNow,
        picture: placePicture,
        /** `what`: a place or 'country'; `state`: '' for what canon says. It counts from the period the story is in. */
        set: (what, state, era) => {
            const next = chatPrefs(), own = state ? { state, from: era } : null;
            if (what === 'country') next.map.country = own;
            else if (own) next.map.places[what] = own;
            else delete next.map.places[what];
            saveChatPrefs(next);
            notebook.refresh();
        },
    },
    find: text => searchTitles(firstIndex(), text),
    pin: (uid, on) => changePrefs(next => { const rest = next.pins.map(Number).filter(x => x !== Number(uid)); next.pins = on ? [...rest, Number(uid)] : rest; }),
    arcs,
    setEra: era => changePrefs(next => { next.eraOverride = era; }),
    setFacts: text => changePrefs(next => { next.facts = keepFacts(text); }),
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
    swaps: () => swapLines(chatPrefs()).filter(l => l.trim() && !(chatPrefs().swaps === null && chatPrefs().swapsOff.includes(swapPerson(l)?.id))).map(raw => {
        const s = parseSwaps([raw])[0], who = swapPerson(raw);
        return { raw, name: s?.name ?? raw, label: who?.label ?? s?.name ?? raw, newName: s?.newName ?? '', looks: s?.looks ?? '', cut: !!s?.cut, known: !!who || !peopleBook()?.byName };
    }),
    swapsEverywhere: () => { const p = chatPrefs(); return p.swaps === null && (swapLines(p).length > 0 || swapsForAll); },
    setSwapsEverywhere: shareSwaps,
    /** Whether a line for somebody stands in the list all chats share, and the way to take it out for good. */
    sharesSwap: id => (settings().swapsEverywhere ?? []).some(l => swapPerson(l)?.id === id),
    dropSwap: id => { const cfg = settings(); cfg.swapsEverywhere = (cfg.swapsEverywhere ?? []).filter(l => swapPerson(l)?.id !== id); ctx().saveSettingsDebounced(); changePrefs(next => { next.swapsOff = next.swapsOff.filter(x => x !== id); }); },
    addSwap({ name, newName, looks }) {
        const clean = text => String(text ?? '').replace(/\s+/g, ' ').trim();
        const who = clean(name).replace(/[=:;,]+/g, ' ').trim(), called = clean(newName).replace(/[=:;,()]+/g, ' ').trim(), told = clean(looks);
        if (!who) return { ok: false, text: 'Say first who it is.' };
        const people = peopleBook(), person = people?.byName ? personOf(people, who) : null;
        if (people?.byName && !person) return { ok: false, text: `"${who}" is not in the books. Use the name canon has.` };
        const p = chatPrefs(), id = person?.id, line = `${person?.label ?? who}${called ? ` = ${called}` : ''}${told ? `; ${told}` : ''}`;
        const rest = swapLines(p).filter(l => l.trim() && !(id && swapPerson(l)?.id === id));
        setSwaps([...rest, line], p.swaps === null && (swapsForAll || swapLines(p).some(l => l.trim())));
        return { ok: true, text: `${person?.label ?? who} is ${called || 'of the other sex'} now, on every page.` };
    },
    /** Takes a swap back in this story. In a list that all chats share the line stays for the others. */
    removeSwap: raw => {
        const p = chatPrefs(), id = p.swaps === null ? swapPerson(raw)?.id : null;
        if (id) changePrefs(next => { next.swapsOff = [...new Set([...next.swapsOff, id])]; }); else setSwaps(swapLines(p).filter(l => l !== raw), p.swaps === null);
    },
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
    showStartHint();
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
    $('#mha_router_lead_over').prop('checked', cfg.leadWhenOver).on('change', function () { cfg.leadWhenOver = this.checked; save(); rescan(); });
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
    $('#mha_router_world_everyday').val(cfg.maxEveryday).on('change', function () { cfg.maxEveryday = clamp(this.value, 0, 6, WORLD_DEFAULTS.maxEveryday); this.value = cfg.maxEveryday; save(); rescan(); });
    $('#mha_router_own_org').prop('checked', cfg.ownOrganisation).on('change', function () { cfg.ownOrganisation = this.checked; save(); rescan(); });
    $('#mha_router_hide_later').prop('checked', cfg.hideLater).on('change', function () { cfg.hideLater = this.checked; save(); rescan(); });
    $('#mha_router_past_budget').prop('checked', cfg.pastBudget).on('change', function () { cfg.pastBudget = this.checked; save(); rescan(); });

    $('#mha_router_facts').on('change', function () {
        const next = chatPrefs();
        next.facts = keepFacts(this.value);
        saveChatPrefs(next);
        this.value = next.facts.join('\n');
        renderChatControls();
        rescan();
    });
    const swapField = () => String($('#mha_router_swaps').val() ?? '').split('\n');
    $('#mha_router_swaps').on('change', () => setSwaps(swapField(), $('#mha_router_swaps_all').prop('checked')));
    $('#mha_router_swaps_all').on('change', function () { shareSwaps(this.checked); });
    $('#mha_router_whatif_auto').on('change', function () { cfg.autoWhatIfs = this.checked; save(); rescan(); });
    $('#mha_router_whatif_add').on('change', function () {
        const id = String(this.value);
        if (id) changePrefs(next => { next.branches = [...new Set([...next.branches, id])]; next.off = next.off.filter(x => x !== id); });
    });
    $('#mha_router_era').on('change', function () {
        const raw = String(this.value).trim();
        const era = raw ? eraAsked(raw) : '';
        if (raw && !era) {
            globalThis.toastr?.warning('The books have no such period. Use a code such as MHA-09, MHA-FILM-02 or MHA-VIG-03.', 'MHA - Helper Bot Extension');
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
    $('#mha_router_refresh').on('click', () => rescan(true));
}

/** A period as somebody types it: "MHA-09", "mha 9" or just "9". Null for one the story book does not have. */
function eraAsked(raw) {
    const text = String(raw ?? '').trim(), index = firstIndex();
    const era = normalizeEra(/^\d{1,2}$/.test(text) ? `MHA-${text.padStart(2, '0')}` : text);
    return era && (!index || index.eras.has(era)) ? era : null;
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
    const parts = [d.unsure ? UNSURE : '', ...missingBooks(), ...advice().map(x => x[1])].filter(Boolean);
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
    if (d.fronts) parts.push([frontsHead(d.fronts), d.fronts.here.length ? `Left out, the player is there: ${d.fronts.here.join('; ')}` : '', d.fronts.near?.length ? `Near enough to come to the player: ${d.fronts.near.join(', ')}` : '', d.fronts.text].filter(Boolean).join('\n'));
    if (d.earlier) parts.push(`${earlierLine(d.earlier)}\n${d.earlier.text}`);
    if (d.player && d.storyOn) parts.push(playedLine(d.player));
    if (d.swaps?.length) parts.push(d.swaps.map(swapText).join('\n'));
    if (d.whatIfs?.length) parts.push(whatIfLine(d));
    if (d.changed?.list.length) parts.push(`Changed in this story, as the bot has noted it (/mha-changed strikes one out):\n${changesList(d.changed.list)}`);
    if (settings().routeWorld && d.state?.quirkRules?.length) parts.push(`Sent beside the scene menu: ${quirkRulesAbout(d.state)}.`);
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

/**
 * Which lines of a list "remove 2", "remove #1, 3", "remove all" or "remove Twice is alive" mean.
 * @returns {number[]|null} null when the text asks for nothing of the kind
 */
function toRemove(raw, lines) {
    const what = (/^(?:remove|delete|del)\b\s*(.*)$/i.exec(raw) ?? /^off\s+(#?\d.*)$/i.exec(raw))?.[1]?.trim();
    if (what === undefined) return null;
    if (/^all$/i.test(what)) return lines.map((_l, i) => i);
    if (/^#?\d{1,2}(?:\s*(?:,|&|\band\b|\s)\s*#?\d{1,2})*$/i.test(what)) return [...what.matchAll(/\d+/g)].map(m => Number(m[0]) - 1).filter(i => i >= 0 && i < lines.length);
    const words = plainName(what), hits = words ? lines.map((l, i) => (plainName(l).includes(words) ? i : -1)).filter(i => i >= 0) : [];
    return hits.length === 1 ? hits : [];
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
        callback: async () => { await rescan(true); return statusText(); },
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
            // A title typed in full is meant. Several that fit equally well are named, and none is pinned.
            const same = text => normalizeName(text) === normalizeName(query), full = [...index.docs.values()].find(doc => (doc.era || doc.branch) && same(doc.title));
            const found = full ? [full] : searchTitles(index, query, 6), best = found[0];
            if (!best) return `No scene title matches "${query}".`;
            const listed = list => list.slice(0, 5).map(x => `${x.era ?? 'What-if'} · ${x.title}`).join('\n');
            // (Some of the words are in many titles. "Hawks kills Twice" means none of them.)
            if (!full && best.rank < 1) return `No scene title has all of "${query}". The nearest are these; type the title you want:\n${listed(found)}`;
            const even = full ? [] : found.filter(x => x.rank === best.rank);
            if (even.length > 1) return `Several scenes fit "${query}" equally well. Type more of the title:\n${listed(even)}`;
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
            if (!lastDecision || lastDecision.stale) await rescan();
            if (!lastDecision?.worlds?.characters?.length) return missingBooks().find(x => /characters/.test(x)) ?? nothingToShow();
            if (settings().dossiers === 'off') return 'Dossiers are switched off in the extension panel (Characters lorebook → Dossiers).';
            const rules = bookInfo.get(lastDecision?.worlds?.characters?.[0])?.index ?? shipped.characters;
            if (!rules) return 'Open an MHA chat first so the characters book is loaded.';
            const dossier = findDossier(rules, raw);
            if (!dossier) return `There is no dossier for "${raw}". Dossiers exist for side characters; the main cast use portraits and states.`;
            if (!dossierAsk.includes(dossier.person)) dossierAsk = [...dossierAsk, dossier.person];
            await rescan();
            const shown = normalizeName(dossier.person).includes(normalizeName(raw)) ? dossier.person : `${raw} (${dossier.person})`;
            return `${shown}: the dossier goes out with your next message (about ${Math.round(dossier.chars / 4).toLocaleString('en-US')} tokens). It tells this person's whole story, later events included.`;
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
            const out = toRemove(raw, next.facts);
            if (/^clear$/i.test(raw)) {
                next.facts = [];
            } else {
                if (out) {
                    if (!out.length) return `${/\d/.test(raw) ? 'There is no fact with that number' : 'No fact, or more than one, has these words'}. Take one out by its number, for example: /mha-fact remove 2\n${listing()}`;
                    next.facts = next.facts.filter((_f, i) => !out.includes(i));
                } else {
                    if (next.facts.length >= FACTS_LIMIT.lines) return `This chat already has ${FACTS_LIMIT.lines} facts, which is the limit. Remove one first with /mha-fact remove and its number.`;
                    next.facts = keepFacts([...next.facts, raw]);
                    const mine = cleanFacts(raw);
                    next.opener = next.opener.filter(f => !mine.includes(f));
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
            // The player types this because of the reply they have just read: as the chat stands now.
            await rescan();
            const list = () => lastDecision?.changed?.list ?? [];
            const player = () => lastDecision?.player;
            const listing = () => [playedLine(player()), list().length ? changesList(list()) : 'The bot has noted no changes in this story so far.'].filter(Boolean).join('\n');
            if (!raw || /^list$/i.test(raw)) return listing();
            const next = chatPrefs();
            const remove = toRemove(raw, list().map(c => `${c.name}: ${c.text}`));
            if (/^restore$/i.test(raw)) next.struck = [];
            else if (/^(?:remove|delete|del)\s+me$/i.test(raw) && player()?.said) next.struck = [...next.struck, player().said];
            else if (remove?.length) next.struck = [...next.struck, ...remove.map(i => changeKey(list()[i]))];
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
        callback: async (args, value) => {
            // SillyTavern takes "Shoto=Shoko" without spaces for a setting of the command.
            const raw = [...Object.entries(args ?? {}).filter(([k, v]) => !k.startsWith('_') && typeof v === 'string').map(([k, v]) => `${k} = ${v}`), String(value ?? '')].join(' ').trim();
            // The player types this because of the reply they have just read: as the chat stands now.
            await rescan();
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
            // The player types this because of the reply they have just read: as the chat stands now.
            await rescan();
            const all = whatIfsHere();
            if (!all.size) return 'The MHA lorebooks in use have no what-if pages.';
            const listing = () => (lastDecision?.whatIfs?.length ? whatIfLine(lastDecision) : 'No what-if holds in this chat.');
            if (/^(?:clear|(?:off|remove|delete|del)\s+all)$/i.test(raw)) {
                const next = chatPrefs(), held = (lastDecision?.whatIfs ?? []).map(([id]) => id);
                next.branches = [];
                next.off = [...new Set([...next.off, ...held])];
                saveChatPrefs(next);
                await rescan();
                renderChatControls();
                return held.length ? `As in canon again: not ${held.map(whatIfTitle).join('; ')}.` : listing();
            }
            if (!raw || /^list$/i.test(raw)) return `${listing()}\nThere are: ${[...all.values()].map(w => w.title).join('; ')}.`;
            const off = /^(?:off|remove|delete|del)\s+(.+)$/i.exec(raw);
            const fits = whatIfsLike(off ? off[1] : raw, all), holds = new Set((lastDecision?.whatIfs ?? []).map(([id]) => id)), held = off ? fits.filter(id => holds.has(id)) : [];
            if (!fits.length) return `No what-if matches "${raw}".\nThere are: ${[...all.values()].map(w => w.title).join('; ')}.`;
            if (fits.length > 1 && held.length !== 1) return `Which one do you mean: ${fits.map(whatIfTitle).join('; ')}?`;
            const id = held.length === 1 ? held[0] : fits[0], next = chatPrefs();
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
            const era = eraAsked(raw);
            if (!era) return `The books have no period "${raw}". Use a code such as MHA-09, MHA-FILM-02 or MHA-VIG-03, or "auto".`;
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
globalThis.mhaStoryRouterInterceptor = async function (chat, size, _abort, type) {
    try {
        contextSize = Math.max(0, Number(size) || 0);
        contextSet = sizeSet();
        generation ??= { type, dryRun: false, at: Date.now() };
        generation.at = Date.now();
        // The chat as it stands: a script that takes comments out of the prompt would take out what the bot has noted, too.
        generation.core = chat.filter(m => m && !m.is_system).map(m => ({ mes: String(m.original_mes ?? m.mes ?? ''), is_user: !!m.is_user }));
        await booksReady();
        if (generation) generation.at = Date.now();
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
        // A dossier asked for goes out until a reply has come: one that failed, was stopped or was a dry run does not use it up.
        if (eventTypes.MESSAGE_RECEIVED) eventSource.on(eventTypes.MESSAGE_RECEIVED, (id, type) => {
            // A picture or a line that another extension or a command puts into the chat is no reply.
            if (/^(?:first_message|extension|command)$/.test(type ?? '')) return;
            const sent = dossierGoing ?? dossierAsk;
            if (sent.length) dossierSent = { names: sent, at: Number(id) };
            dossierAsk = dossierAsk.filter(name => !sent.includes(name));
            dossierGoing = null;
        });
        eventSource.on(eventTypes.GENERATION_ENDED, () => { generation = null; if (notebook.isOpen()) setTimeout(rescan, 300); lookForBar(); });
        eventSource.on(eventTypes.GENERATION_STOPPED, () => { generation = null; });
        if (eventTypes.MESSAGE_SENT) eventSource.on(eventTypes.MESSAGE_SENT, () => { start.letGo(); if (ctx().chat?.filter(m => m?.is_user).length === 1) start.recheck(); start.sent(); showStartHint(); });
        // Only while the first message is the only one, or when it is the one that was edited: an old chat that is cut short at the top keeps its facts.
        if (eventTypes.MESSAGE_DELETED) eventSource.on(eventTypes.MESSAGE_DELETED, () => { if (!ctx().chat?.some(m => m?.is_user)) start.recheck(); });
        if (eventTypes.MESSAGE_EDITED) eventSource.on(eventTypes.MESSAGE_EDITED, id => { if (Number(id) === ctx().chat?.findIndex(m => m?.is_user)) start.recheck(); });
        document.addEventListener('input', event => { if (event.target?.id === 'send_textarea') start.letGo(); }, true);
        for (const type of ['MESSAGE_RECEIVED', 'MESSAGE_SWIPED', 'MESSAGE_DELETED', 'MESSAGE_EDITED', 'MESSAGE_UPDATED']) if (eventTypes[type]) eventSource.on(eventTypes[type], lookForBar);
        if (eventTypes.WORLDINFO_SCAN_DONE) eventSource.on(eventTypes.WORLDINFO_SCAN_DONE, scan => { try { ownBooksToo(scan); } catch (error) { console.error(LOG, 'the lorebook budget stays as it is', error); } });
        if (supported) eventSource.on(eventTypes.WORLDINFO_ENTRIES_LOADED, async lists => {
            try {
                // SillyTavern looks through the books itself when a chat is opened, and does nothing with what it finds. The chat need not wait for that.
                if (!generation && !checking && !readingAhead && !waiting && isUnread(lists)) return void readAhead();
                // The trial run for the token counter comes while the books are still being read: it waits, instead of having the rest read at one go.
                if (readingAhead || waiting || isUnread(lists)) await booksReady();
                onEntriesLoaded(lists);
            } catch (error) {
                // Never block a reply: on any failure the story book simply falls back to its own keys.
                console.error(LOG, 'routing failed, leaving the lorebook untouched', error);
                applyMenu(null);
            }
        });
        eventSource.on(eventTypes.WORLDINFO_UPDATED, name => { indexCache.delete(name); situationCache.delete(name); placeCache.delete(name); bookInfo.delete(name); for (const what of ['kind', 'story', 'notes']) reading.delete(`${what} ${name}`); datedText.delete(name); pageText.delete(name); });
        if (eventTypes.WORLDINFO_SETTINGS_UPDATED) eventSource.on(eventTypes.WORLDINFO_SETTINGS_UPDATED, () => { booksSwitched = true; });
        // A menu built for one chat must not reach another: it is rebuilt by the next scan of an MHA chat.
        eventSource.on(eventTypes.CHAT_CHANGED, () => {
            generation = null;
            dossierAsk = [];
            dossierSent = { names: [], at: -1 };
            dossierGoing = null;
            applyMenu(null);
            // What was picked belongs to the chat before; which books are on is still known, their link to that chat is not.
            swapsFound.at = -1000;
            if (lastDecision) lastDecision = { ...lastDecision, stale: true, worlds: { ...lastDecision.worlds, attached: false } };
            setTimeout(() => { renderChatControls(); renderStatus(); lookForBar(); }, 0);
            setTimeout(readAhead, AHEAD_AFTER);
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
            setTimeout(readAhead, AHEAD_AFTER);
            if (!settingsUpgraded) return;
            settingsUpgraded = false;
            ctx().saveSettingsDebounced();
        });
        console.log(LOG, `ready, version ${VERSION}`);
    } catch (error) {
        console.error(LOG, 'failed to start', error);
    }
});
