/**
 * MHA - Helper Bot Extension — the map of Japan in the notebook.
 *
 * Pure logic with no SillyTavern, DOM or network dependencies, so it can be unit-tested in Node. The bot never sees any of it.
 * The six maps in maps/ are north up in the projection web maps use (Mercator), so a place's longitude and latitude give its pin.
 */
import { PLACES, TIMES, ELSEWHERE, CITIES } from './map.data.js';
import { periodNumber } from './world.js';

/** What each map shows: west, east, south, north. */
export const FRAMES = Object.freeze({ japan: { w: 128, e: 146.5, s: 30, n: 46 }, tokyo: { w: 136.5, e: 140.9, s: 34.4, n: 36.2 } });
/** What a place can be like, in words. */
export const STATES = Object.freeze({ quiet: 'Quiet', uneasy: 'Uneasy', fight: 'Fighting', ruins: 'Damaged', hold: 'Stronghold', build: 'Rebuilding' });
export const MOODS = Object.freeze({ calm: 'At peace', lawless: 'Lawless', rebuilding: 'Rebuilding' });

const mercator = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
/** Where a spot lies on a map, in per cent from its left and top edge; null when it is not on it. */
export function spotOn(frame, lon, lat) {
    const f = FRAMES[frame], x = (lon - f.w) / (f.e - f.w) * 100, y = (mercator(f.n) - mercator(lat)) / (mercator(f.n) - mercator(f.s)) * 100;
    return x < 0 || x > 100 || y < 0 || y > 100 ? null : { x, y };
}
/** The close-up as a frame on the map of the country. */
export function closeUpFrame() {
    const f = FRAMES.tokyo, a = spotOn('japan', f.w, f.n), b = spotOn('japan', f.e, f.s);
    return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
}

const isFilm = era => /^MHA-FILM-/.test(era ?? '');
/** The periods the map can show, oldest first; a film stands behind the period it is set at. */
export function mapPeriods(eras) {
    return [...new Set(eras)].filter(e => periodNumber(e) !== null).sort((a, b) => periodNumber(a) - periodNumber(b) || isFilm(a) - isFilm(b) || a.localeCompare(b));
}
const last = (list, era) => list.filter(([from]) => periodNumber(from) <= periodNumber(era)).at(-1) ?? null;
/** What the country is like in a period. `own`: how the player has set it from some period on. */
export function countryIn(era, own = null) {
    if (periodNumber(era) === null) return { mood: 'calm', title: 'Japan', text: '', own: false };
    const [, mood, title, text] = last(TIMES, era) ?? TIMES[0];
    if (own && MOODS[own.state] && holds(own, era)) return { mood: own.state, title: `Japan in your story: ${MOODS[own.state].toLowerCase()}`, text: '', own: true };
    return { mood, title, text: ELSEWHERE[era] ?? text, own: false };
}
/** What the player has set counts from the period they set it in. */
const holds = (own, era) => periodNumber(own.from) === null || periodNumber(era) >= periodNumber(own.from);

/**
 * How far the events of one line of a place have got.
 * @param {Record<string, string[]>|undefined} fight Event → its fronts at this place
 * @param {{id: string, state: 'before'|'now'|'past', step?: number, lines?: Record<string, {label: string, now: string}>}[]|null} events
 *   The events of the current period (eventStates in fronts.js), in the book's order
 */
function progressOf(fight, events) {
    const here = events.filter(e => fight?.[e.id]);
    // Without the story book there is nothing to tell how far the event has got: the period is known for it.
    if (!here.length) return 'unknown';
    const now = here.find(e => e.state === 'now');
    if (now) return 'now';
    if (here.every(e => e.state === 'before')) return 'before';
    return here.at(-1).state === 'past' || events.some(e => e.state !== 'before' && events.indexOf(e) > events.indexOf(here.at(-1))) ? 'past' : 'between';
}

const worded = (part, active) => {
    const other = Object.entries(part?.if ?? {}).find(([id]) => active.has(id));
    return part ? { state: part.state, text: other ? other[1] : part.text } : null;
};

/**
 * One place in one period.
 * @param {{era: string, current: boolean, events?: any[]|null, active?: Set<string>, own?: Record<string, {state: string, from: string}>}} at
 *   `current`: the period the story is in, where the events decide; `active`: the what-ifs that hold; `own`: what the player has set by hand
 * @returns {{id: string, state: string, ruined: boolean, text: string, after: string, canon: string, own: boolean, live: {label: string, now: string}[]}|null} null: no pin
 */
export function placeIn(place, { era, current, events = null, active = new Set(), own = {} }) {
    const at = periodNumber(era);
    const rows = place.log.filter(r => periodNumber(r.from) <= at && !(isFilm(r.from) && isFilm(era) && r.from !== era) && !(r.only && r.from !== era) && !r.unless?.some(id => active.has(id)));
    // A film's own line does not reach into the main-story period of the same number, where nobody has seen the film's events yet.
    const reach = rows.filter(r => !(isFilm(r.from) && !isFilm(era) && at === periodNumber(r.from)));
    const row = reach.at(-1), earlier = reach.at(-2);
    if (!row || row.hidden === true) return null;
    let part = row, live = [], state = null;
    const same = row.from === era;
    if (row.fight) {
        const how = same && current ? progressOf(row.fight, events ?? []) : 'past';
        const before = row.before ?? (earlier && !earlier.hidden ? earlier.after ?? earlier : null);
        if (row.hidden && (how === 'before' || (how === 'now' && row.hidden === 'until over'))) return null;
        if (how === 'before') {
            part = before ?? { state: 'quiet', text: row.text };
        } else if (how === 'past') {
            // Looking back at a period, its event is what one wants to see.
            part = same && !current ? row : row.after ?? row;
        } else if (how === 'now') {
            for (const e of events) if (e.state === 'now') for (const id of row.fight[e.id] ?? []) if (e.lines?.[id]?.now) live.push(e.lines[id]);
        } else if (how === 'between') part = row.after ?? before ?? row;
    }
    const canon = worded(part, active);
    state = canon.state;
    const mine = own[place.id], set = mine && STATES[mine.state] && holds(mine, era) ? mine.state : null;
    const after = same && !current && row.after ? worded(row.after, active).text : '';
    // A battlefield that lay in ruins before does so while it is fought over again, and while it is rebuilt.
    const shown = set ?? state, lay = (earlier?.after ?? earlier)?.state === 'ruins';
    return { id: place.id, ruined: shown === 'ruins' || (lay && (shown === 'fight' || shown === 'build')), state: shown, text: canon.text, after, canon: state, own: !!set, live: set && set !== 'fight' ? [] : live };
}

/** What a place went through before a period: one line for each time it changed, the latest first. */
export function historyOf(id, era, at) {
    const place = PLACES.find(p => p.id === id), out = [];
    for (const row of place?.log ?? []) {
        if (row.from === era || row.hidden === true || row.unless?.some(x => at.active.has(x)) || periodNumber(row.from) >= periodNumber(era) || isFilm(row.from)) continue;
        const now = placeIn(place, { era: row.from, current: false, active: at.active });
        if (now) out.unshift({ era: row.from, text: [now.text, now.after].filter(Boolean).join(' ') });
    }
    return out;
}

/** Every place that has a pin in a period, with its spots on the maps. */
export function mapIn(at) {
    return PLACES.map(place => {
        const now = placeIn(place, at);
        return now && { ...now, name: place.name, sure: place.sure !== false, guess: !!place.guess, side: place.side ?? 'right', at: place.at, japan: spotOn('japan', place.lon, place.lat), tokyo: place.near ? spotOn('tokyo', place.lon, place.lat) : null };
    }).filter(Boolean);
}

const plain = text => ` ${String(text ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f.]/g, '').replace(/[’`]/g, "'").replace(/[^\p{L}\p{N}']+/gu, ' ').trim()} `;
/**
 * The place of the map a location line lies in.
 * @param {string} location The HUD's line
 * @param {string[]} [known] The names of the world book's places for that line and of those around them, nearest first
 */
export function placeOf(location, known = []) {
    const line = plain(location), steps = /→|->|>|»|›/.test(String(location ?? ''));
    let best = null;
    // With arrows the step that names a place last is the nearest one ("Yokohama → Kamino Ward → the bar"), without them the first.
    const nearer = i => (steps ? i > best.i : i < best.i);
    for (const place of PLACES) for (const name of place.names) {
        const n = plain(name), i = steps ? line.lastIndexOf(n) : line.indexOf(n);
        if (i >= 0 && (!best || nearer(i) || (i === best.i && n.length > best.length))) best = { id: place.id, i, length: n.length };
    }
    if (best) return best.id;
    for (const name of known) { const hit = PLACES.find(p => p.names.some(n => plain(n) === plain(name))); if (hit) return hit.id; }
    return null;
}

/** What the player has set on the map, read from a saved chat. */
export function mapPrefs(saved) {
    const clean = (x, allowed) => (x && Object.hasOwn(allowed, x.state) ? { state: x.state, from: typeof x.from === 'string' ? x.from : '' } : null);
    const places = {};
    for (const p of PLACES) { const x = clean(saved?.places?.[p.id], STATES); if (x) places[p.id] = x; }
    return { places, country: clean(saved?.country, MOODS) };
}
export { PLACES, CITIES };
