/**
 * The diary: what has happened in this chat, read from the HUD and the routing comment that stand in every reply. Nobody
 * is asked for it and it costs no tokens. Three things come of it:
 *   - the page "Diary" of the notebook (notebook.js): periods, the places in them, and each moment there;
 *   - "The story so far", a recap for the bot, when the player wants one (recapText);
 *   - a new chat that takes the story along (slimChat): every old message keeps its place, hidden and cut down to what the
 *     extension reads, so the diary, the changes the bot has noted and the scenes already played go on as they were.
 */
import { castIn, hudText, isThere, parseChanged, parseCurrent, parseHappened, parseHud, parseSceneChoice, plainLetters, splitSceneLine, stageIn } from './core.js';

const clean = text => String(text ?? '').replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
/** A text as it is compared: small letters, no accents, no punctuation. */
export const plainKey = text => plainLetters(clean(text)).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const key = plainKey;
/** Scripts that write without spaces: there a word is about a character and a half. */
const RE_UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/gu;
const words = text => { const t = clean(text), solid = t.match(RE_UNSPACED)?.length ?? 0; return Math.round(solid / 1.5) + (solid ? t.replace(RE_UNSPACED, ' ') : t).split(' ').filter(Boolean).length; };
/** About how many tokens a text costs. */
export const tokensOf = text => { const solid = text.match(RE_UNSPACED)?.length ?? 0; return Math.round(solid + (text.length - solid) / 4); };
/** "Musutafu → U.A. High School → Classroom 1-A": from the town down to the spot. */
const RE_INSIDE = /\s*(?:→|->|>|»)\s*/;
const steps = location => location.split(RE_INSIDE).map(clean).filter(Boolean);
/** "Deika City (Main Avenue)": the place is Deika City. */
const RE_ASIDE = /\s*\(([^()]*)\)$/;
const bare = step => step.replace(RE_ASIDE, '') || step;
const spotAfter = (line, at) => [bare(line[at] ?? '') === line[at] ? '' : RE_ASIDE.exec(line[at] ?? '')?.[1], ...line.slice(at + 1)].filter(Boolean).join(' → ');

/** Too wide to be a place of its own, also in a chat that has only just begun. */
const RE_WIDE = /(?:\b(?:prefecture|province|region|japan)|^musutafu)$/i;

/** The place of a location line, what it lies in, and the spot inside it. `towns` are what this chat puts before a place. */
function placeOf(line, towns) {
    const at = line.length > 2 ? line.length - 2 : line.length === 2 && (towns.has(key(bare(line[0]))) || RE_WIDE.test(bare(line[0]))) ? 1 : 0;
    return { place: bare(line[at] ?? ''), region: line.slice(0, at).map(bare).join(' → '), spot: spotAfter(line, at) };
}
/** Places every town has. "Hosu → Station" is not the station of Musutafu; "U.A. High School" is itself wherever it is said to be. */
const RE_EVERYWHERE = /^(?:the |an? |main |central |city |local |nearby |old |small |abandoned )*(?:(?:train|railway|subway|metro|bus|police|fire|gas|convenience|corner|shopping|public|general) )*(?:station|platform|stop|street|road|alley(?:way)?|avenue|bridge|park|square|plaza|hospital|clinic|school|apartment|home|house|flat|rooftop|warehouse|bar|caf[eé]|restaurant|diner|shop|store|supermarket|mall|cent(?:er|re)|market|office|hotel|harbou?r|port|beach|river(?:side|bank)?|library|gym|arcade|precinct|outskirts|suburbs?|downtown|district|streets)s?$/i;
/** "Hosu City" is Hosu. Tokyo and the prefectures hold many towns and tell none apart. */
const RE_HOLDS_TOWNS = /^(?:tokyo|japan|kanto|kansai)$|\b(?:prefecture|province|region|metropolis)\b/i;
const townKey = x => (RE_HOLDS_TOWNS.test(clean(x)) ? '' : key(clean(x).replace(/\s+(?:city|ward|town|village|district)$|[-\s](?:shi|ku|cho)$/i, '')));
/** What else stands in every town, whatever goes with it: "Ramen shop", "Karaoke box", "City hall", "Second-hand bookshop". */
const RE_ANY_TOWN = /(?:^|[\s-])(?:shops?|stores?|stalls?|stand|market|supermarket|restaurant|diner|caf[eé]|bar|clinic|hotel|terminal|stop|parlou?r|bakery|pharmacy|drugstore|dentist|salon|barber|box|booth|hall|bath(?:house)?|onsen|sento|bookshop|bookstore|florist|laundr\w+|launderette|lane|alley|playground|garden|temple|shrine|church|cemetery|graveyard|bank|post office|garage|workshop|factory|pub|izakaya|club|lounge|kitchen|canteen|cafeteria|cinema|theat(?:er|re)|museum|stadium|pool|kindergarten|nursery|shelter|ward|room|basement|lobby|stairwell|courtyard|crossing|intersection|underpass|tunnel|canal|pier|docks?|field|lot|site|entrance|exit|gates?)$/i;
/** A name of its own is a word with a capital that is neither the first one nor says what kind of place it is: "Heights Alliance", "Endeavor Hero Agency". */
const RE_KIND = /^(?:the|a|an|of|at|and|in|on|main|old|new|north|south|east|west|central|city|local|public|general|small|coffee|ramen|noodle|flower|book|clothing|toy|record|repair|karaoke|police|fire|train|railway|subway|bus|gas|convenience|corner|shopping|post|hot|spring|second-hand|night|back|side|upper|lower|ground|first|second|third|rental|share[ds]?|abandoned|empty|closed|ferry|taxi|cargo|passenger|airport|coach|truck|tram|parking|love|business|capsule|internet|manga|snack|sushi|cocktail|wine|dental|vet|veterinary|animal|medical|walk-in|elementary|primary|middle|junior|high)$/i;
/** What is sold somewhere is no name: every town has its grocery store, tea shop and butcher's shop. "Mina's shop" is one place. */
const RE_SHOP = /^(?!.*(?<!\b(?:barber|butcher|baker|florist|grocer|tailor|chemist|jeweller|farmer|men|women|children|kid))['’]s\b)[\p{L}\d'’ &-]+\s(?:shop|store|stall|stand|market|restaurant)s?$/iu;
const isAnyTowns = place => RE_EVERYWHERE.test(place) || RE_SHOP.test(place) || (RE_ANY_TOWN.test(place) && place.split(/\s+/).slice(0, -1).every((x, i) => RE_KIND.test(x) || (i > 0 && !/^\p{Lu}/u.test(x))));
/** Kamino is a ward of Yokohama. The dormitories stand on the grounds of U.A., and U.A. in Musutafu. */
const SAME_TOWN = new Map([['kamino', ['yokohama']], ['ua', ['ua', 'musutafu']]]), RE_UA = /^u ?a\b|^heights alliance\b/;
/** The towns a line names. "Downtown" and "Shopping district" are in every one of them. */
const townsIn = steps => steps.map(bare).filter(x => !isAnyTowns(x)).map(townKey).filter(Boolean).flatMap(x => SAME_TOWN.get(RE_UA.test(x) ? 'ua' : x) ?? [x]);
/** Whether the towns in front of a place say that it is another one of the same kind. */
const elsewhere = (chapter, towns) => {
    const old = townsIn(chapter.region.split(' → ')), now = townsIn(towns);
    return isAnyTowns(chapter.place) && !!old.length && !!now.length && !old.some(x => now.includes(x));
};
/** What a HUD writes when nothing is the matter. */
/** "Cast: none" is nobody. */
const RE_NOBODY = /^(?:none|no ?one|nobody|n\/?a|alone|empty)$/i;
const RE_FINE = /^(?:none|normal|healthy|fine|ok(?:ay)?|good|stable|unhurt|uninjured|n\/?a|[-–—]*)\W*$/i;

/**
 * @typedef {{at: number, era: string, title: string, beat: string, time: string, location: string, place: string, region: string, spot: string,
 *   condition: string, code: string|null, cast: string[], hidden: boolean, changed: {name: string, text: string}[], happened: {name: string, yes: boolean, text: string}[]}} Moment
 *   `at` is the place of the reply in the chat, `code` the scene of the book it plays, `hidden` whether the bot no longer gets the reply
 * @typedef {{era: string, title: string, place: string, region: string, from: number, to: number, times: string[], people: string[], moments: Moment[]}} Chapter
 */

/**
 * Reads the whole chat, hidden messages included, oldest first.
 * @param {{mes: string, is_user?: boolean}[]} messages
 * @returns {{moments: Moment[], chapters: Chapter[]}} A chapter is a stay in one place in one period
 */
/** What one reply says for itself, kept as long as its text stays the same: a long chat is read again after every message. */
const replies = new WeakMap();
function readReply(m) {
    const mes = String(m.mes ?? ''), known = replies.get(m);
    if (known?.mes === mes) return known.said;
    const said = parseReply(mes);
    replies.set(m, { mes, said });
    return said;
}
function parseReply(mes) {
    const fields = parseHud(mes)?.fields, told = fields?.scene ?? fields?.stage;
    if (!told) return null;
    const now = parseCurrent(mes), scene = splitSceneLine(told), era = now?.era ?? scene.era;
    const beat = clean(scene.beat) || (words(scene.title) > 4 ? clean(scene.title) : '');
    if (!era || (!beat && !scene.title)) return null;
    const body = now?.body ?? '';
    const cast = castIn(body).map(clean).filter(x => x && !/^[-–—\s]+$/.test(x) && isThere(x)).map(x => x.replace(/\s*\([^)]*\)/g, '').replace(/[\s–—-]+$/, '')).filter(x => x && !RE_NOBODY.test(x));
    return {
        era, title: clean(scene.title), beat, time: clean(fields.time), location: clean(fields.location), condition: clean(fields.condition), line: steps(clean(fields.location)),
        code: parseSceneChoice(body)?.code ?? null, cast: [...new Set(cast)], changed: parseChanged(body), happened: parseHappened(body),
    };
}

export function readDiary(messages) {
    const moments = [], chapters = [];
    let last = { place: '', region: '', spot: '' }, lastCondition = '';
    const read = [];
    (messages ?? []).forEach((m, at) => {
        if (!m || m.is_user) return;
        const said = readReply(m);
        if (said) read.push({ at, m, said, era: said.era, line: said.line });
    });
    const long = read.filter(x => x.line.length > 2), inner = new Set(long.flatMap(x => x.line.slice(1).map(s => key(bare(s))))), towns = new Set(long.map(x => key(bare(x.line[0]))).filter(x => !inner.has(x)));
    for (const { at, m, said, era, line } of read) {
        const where = line.length ? placeOf(line, towns) : { ...last, spot: '' };
        const condition = RE_FINE.test(said.condition) ? '' : said.condition;
        const moment = {
            at, era, title: said.title, beat: said.beat, time: said.time, location: said.location, ...where,
            condition: condition !== lastCondition ? condition : '', code: said.code, cast: said.cast, hidden: !!m.is_system, changed: said.changed, happened: said.happened,
        };
        lastCondition = condition;
        moments.push(moment);
        let chapter = chapters.at(-1);
        // The story is still there while the line names the place, however much it says around it.
        const there = chapter?.era === era ? line.findIndex((x, i) => key(bare(x)) === key(chapter.place) && (i > 0 || key(moment.place) === key(chapter.place)) && !elsewhere(chapter, line.slice(0, i))) : -1;
        if (there >= 0) Object.assign(moment, { place: chapter.place, region: chapter.region, spot: spotAfter(line, there) });
        else if (chapter?.era === era && key(chapter.place) === key(moment.place) && !elsewhere(chapter, moment.region.split(' → '))) moment.region = chapter.region;
        else chapters.push(chapter = { era, title: moment.title, place: moment.place, region: moment.region, from: at, to: at, times: [], people: [], moments: [] });
        last = { place: moment.place, region: moment.region };
        chapter.to = at;
        chapter.moments.push(moment);
    }
    for (const c of chapters) {
        const times = c.moments.map(m => m.time).filter(Boolean), often = new Map();
        c.times = [...new Set([times[0], times.at(-1)].filter(Boolean))];
        for (const m of c.moments) for (const name of m.cast) often.set(name, (often.get(name) ?? 0) + 1);
        c.people = [...often].sort((a, b) => b[1] - a[1]).map(([name]) => name);
    }
    return { moments, chapters };
}

/** How long a recap may get, in words. It goes out with every reply. */
export const RECAP_SIZES = Object.freeze({ short: 250, normal: 700, long: 1800 });
/** The longest recap in the player's own words, in characters. */
export const RECAP_MAX = 24000;
/** The newest replies are in front of the bot anyway; the recap grows only every so many replies, which keeps the prompt the same in between. */
const NEWEST = 10, STEP = 10;

/** The moments a recap covers: all that are hidden from the bot, and the older ones of the rest. */
export const recapPart = moments => moments.slice(0, Math.max(moments.findLastIndex(m => m.hidden) + 1, Math.floor((moments.length - NEWEST) / STEP) * STEP, 0));

const sentence = text => { const t = clean(text); return !t || /[.!?…]["”']?$/.test(t) ? t : `${t}.`; };

/**
 * The recap: at least the last moment of every stay, the newest first in line, then the moments that weigh most, as far as
 * the size allows. Stays there is no room for are named at the top, so that nothing is missing without a word.
 * @param {Moment[]} moments
 * @param {{size?: string, most?: number, name?: (era: string) => string, stars?: Set<Moment>}} [options] `most` words instead of a size, `name` is what a period is called, `stars` the moments the player has marked
 */
export function recapText(moments, { size = 'normal', most = RECAP_SIZES[size], name = era => era, stars = new Set() } = {}) {
    if (!most || !moments?.length) return '';
    const stays = [];
    for (const m of moments) {
        const last = stays.at(-1);
        if (last && last.era === m.era && key(last.place) === key(m.place) && !elsewhere(last, m.region.split(' → '))) last.moments.push(m);
        else stays.push({ era: m.era, place: m.place, region: m.region, moments: [m] });
    }
    // The station of Hosu and the station of Deika: where one name stands for two places, the town goes with it.
    const twins = new Map();
    for (const s of stays) { const place = key(s.place); if (twins.has(place)) twins.get(place).push(s); else twins.set(place, [s]); }
    for (const list of twins.values()) for (const s of list) if (list.some(o => o.region !== s.region && elsewhere(o, s.region.split(' → ')))) s.town = s.region.split(' → ').filter(x => townKey(x)).at(-1);
    for (const s of stays) if (s.town) s.place = `${s.place} (${s.town})`;
    let left = most;
    const taken = new Set(), told = new Map();
    const take = m => {
        const text = key(m.beat);
        if (taken.has(m) || !text || told.has(text)) return false;
        const cost = words(m.beat);
        if (cost > left) return false;
        left -= cost;
        taken.add(m);
        told.set(text, m);
        return true;
    };
    // What the player has marked comes first, as long as half of the room is left for the rest.
    for (const m of moments.filter(x => stars.has(x)).reverse()) if (left - words(m.beat) >= most / 2) take(m);
    for (const s of [...stays].reverse()) {
        if (s.moments.some(m => taken.has(m))) { left -= words(s.place) + 4; continue; }
        left -= words(s.place) + 4;
        if (left <= 0 || !s.moments.slice().reverse().some(take)) { if (left <= 0) break; }
    }
    const weight = (m, i) => (stars.has(m) ? 9 : 0) + (m.changed.length || m.happened.length ? 3 : 0) + (m.condition ? 1 : 0) + (m.code ? 0.5 : 0) + 2 * (i / moments.length);
    // Spread over each stay: a moment right beside one that is taken says little that is new.
    const at = new Map(moments.map((m, i) => [m, i])), near = m => { const i = at.get(m); return [moments[i - 1], moments[i + 1]].filter(x => x && taken.has(x)).length; };
    const rest = moments.filter(m => m.beat && !taken.has(m)).map(m => [weight(m, at.get(m)), m]).sort((a, b) => b[0] - a[0]);
    for (const pass of [0, 1, 2]) for (const [, m] of rest) if (left > 0 && near(m) <= pass) take(m);
    const missing = stays.filter(s => !s.moments.some(m => taken.has(m))), lines = [];
    if (missing.length) {
        const by = new Map();
        for (const s of missing) by.set(s.era, [...new Set([...(by.get(s.era) ?? []), s.place].filter(Boolean))]);
        lines.push(`Also played, without details here: ${[...by].map(([era, places]) => `${name(era)}${places.length ? ` (${places.slice(0, 4).join(', ')}${places.length > 4 ? ' and more' : ''})` : ''}`).join('; ')}.`);
    }
    let era = null;
    for (const s of stays) {
        const own = s.moments.filter(m => taken.has(m));
        if (!own.length) continue;
        if (s.era !== era) lines.push(`${name(s.era)} (${s.era}):`);
        era = s.era;
        const when = clean(own[0].time).split('·')[0].trim();
        lines.push(`- ${[s.place, /\d{1,2}:\d{2}/.test(when) ? '' : when].filter(Boolean).join(', ') || 'Somewhere'}: ${own.map(m => sentence(m.beat)).join(' ')}`);
    }
    return lines.join('\n');
}

/** What the last moment of the player's own wording is known by: messages before it may be deleted, and a branch may leave it out. */
export const endMark = moment => (moment ? `${key(moment.time)}|${key(moment.beat).slice(0, 200)}` : '');
/**
 * How many moments the player's own wording covers in the chat as it is now, or -1 once the moment it ends at is gone:
 * then it tells of things that have not happened here.
 */
export function ownEnd(moments, { upTo = 0, end = '' } = {}) {
    if (!upTo) return 0;
    if (!end) return upTo <= moments.length ? upTo : -1;
    const [time, beat] = end.split('|'), there = endMark(moments[upTo - 1]).split('|');
    // One of the two is enough where it stood: the player may have put a word right.
    if ((time && time === there[0]) || (beat && beat === there[1])) return upTo;
    return moments.findLastIndex(m => endMark(m) === end) + 1 || -1;
}

/** The player's own wording of the first `upTo` moments, and what has happened since. */
export function ownRecap(text, moments, { size, upTo = 0, name, stars }) {
    const since = recapText(moments.slice(upTo), { most: Math.max(150, (RECAP_SIZES[size] ?? 0) - words(text)), name, stars });
    return since ? `${text.trim()}\n\nSince then:\n${since}` : text.trim();
}

/** The recap as the bot gets it. */
export function recapNote(text) {
    const t = String(text ?? '').trim();
    return t ? `[The story so far, from this chat's own diary. All of it has happened in this story, in this order and before the current scene, and it outranks canon where canon went another way. It is for continuity: do not retell it or mention it, and people know only what they were there for or have been told.\n${t}\n]` : '';
}

/** Parts of a message's `extra` that a cut-down message has no use for: thoughts of the model, pictures, files. */
const RE_HEAVY = /^(?:reasoning|image|media|file|video|audio|display_text|title|inline_image|append_title|token|tool_invocations|time_to_first)/i;
const SHORT = 160;
const short = text => { const t = clean(String(text ?? '').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ')); return t.length > SHORT ? `${t.slice(0, SHORT).replace(/\s+\S*$/, '')} …` : t || '…'; };

/** What the player opens a chat with says who they are and what is different here: that much of it is read again before every reply. */
export const OPENING = Object.freeze({ messages: 2, chars: 6000 });

/** What is left of an old message: its HUD and its notes for the extension, or its first words when it has neither. */
export function slimText(message) {
    const mes = String(message?.mes ?? '');
    if (message?.is_user) {
        // A "Set stage" says that an arc was begun anew, however long the message it stands in.
        const cut = short(mes), stage = stageIn(mes);
        return stage && stageIn(cut) !== stage ? `${cut}\n\nSet stage: ${stage}` : cut;
    }
    const notes = mes.match(/<!--\s*MHA_[\s\S]*?-->/g) ?? [], film = /FILM_RETURN:\s*[A-Z0-9-]+/i.exec(notes.join(' ') ? '' : mes)?.[0], hud = hudText(mes);
    return [hud || short(mes), ...notes, film].filter(Boolean).join('\n\n');
}

const light = extra => Object.fromEntries(Object.entries(extra ?? {}).filter(([k]) => !RE_HEAVY.test(k)));

/**
 * The chat with everything but its last `keep` messages hidden and cut down, but for the words the player began with. No message is left out, and of the replies
 * a player did not choose the number stays: other extensions keep their notes by message and by reply, and find them where they were.
 * @param {object[]} chat SillyTavern's messages
 * @param {number} keep How many of the last messages stay whole
 */
export function slimChat(chat, keep) {
    const from = Math.max(0, chat.length - Math.max(1, Math.round(Number(keep)) || 1)), opening = new Set(chat.filter(m => m?.is_user).slice(0, OPENING.messages));
    return chat.map((m, i) => {
        if (i >= from) return structuredClone(m);
        const mes = opening.has(m) ? String(m.mes ?? '').slice(0, OPENING.chars) : slimText(m), out = structuredClone({ ...m, mes, is_system: true, extra: light(m.extra), swipes: undefined, swipe_info: undefined });
        delete out.swipes;
        delete out.swipe_info;
        if (Array.isArray(m.swipes)) out.swipes = m.swipes.map((_, n) => (n === (m.swipe_id ?? 0) ? mes : '…'));
        if (Array.isArray(m.swipe_info)) out.swipe_info = m.swipe_info.map(info => ({ ...(info?.send_date ? { send_date: info.send_date } : {}), extra: structuredClone(light(info?.extra)) }));
        return out;
    });
}
