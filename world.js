/**
 * MHA - Helper Bot Extension — world lorebook.
 *
 * The world book has two kinds of entries, and `world.facts.json` (probed from the entries' own keys) says which
 * is which:
 *
 *   - topic entries: a place, Quirk, organisation, item or institution. Their keys boil down to "this term was
 *     mentioned, and the era is one of these". Those rules are in the table and are applied here.
 *   - situation entries: what someone knows or how something works at one particular moment. Their keys wait for
 *     a canned sentence and never fire in play. They are matched to the conversation by wording instead, with the
 *     same scorer the story book uses (see index.js).
 *
 * Pure logic, no SillyTavern or DOM dependencies.
 */

import { isPastPeriod, plainLetters, tokenize } from './core.js';
import { allowed, alsoIn } from './whatif.js';
import { settledBy, subjectsOf, topicsOf } from './everyday.js';

export const WORLD_DEFAULTS = Object.freeze({
    routeWorld: true,
    // Upper limit on entries that are loaded because something was named.
    maxWorld: 10,
    // Upper limit on Quirk entries brought by the people in the scene. 0 means no limit: one for each of them.
    maxQuirks: 0,
    // Upper limit on rule cards (how fights, injuries, arrests and the like work), loaded by what is happening.
    maxRules: 2,
    // Upper limit on background cards (how Quirks work in general), which are rule cards filed in the "theory"
    // pool. They are counted apart so that a fight never pushes them out, nor they a fight.
    maxTheory: 2,
    // Upper limit on pages about everyday things (homes, work, shops, clinics, damage), loaded by signs in the
    // scene. Counted apart as well.
    maxEveryday: 2,
    /** How sure the words of a message have to be of an everyday subject: in a scene of its own, and among the known people. */
    everydayBar: 0.7,
    everydayBarElse: 0.9,
    maxSituations: 2,
    // A place the scene is in brings the places it lies inside with it: this many levels up.
    maxAncestors: 3,
    // The organisation named in the HUD's Affiliation line brings its page for the current period, every turn.
    ownOrganisation: true,
    // An entry written for several periods marks later developments with a period code. With this on, what is
    // dated later than the current period is left out of the text that is sent (see hideLaterLines).
    hideLater: true,
});

/** Sections of the world book whose entries describe somewhere a scene can be. */
const PLACE_SECTIONS = /^(?:Places?|Facility|Agency|Hero agencies|U\.A\.|Custody|School|Attraction)$/i;
/** How much of the HUD's location line an entry has to account for before it is taken as that place. */
const LOCATION_MIN_COVERAGE = 0.5;
/**
 * Words that places of every town have in their names. "My parents' home" is not Ochaco's and "a high school" is not
 * Aldera: what is left of a page's name without these has to be in the line, or the place it lies in.
 */
const ORDINARY_WORDS = new Set(tokenize(`home house apartment flat residence household estate family parents parent mother father dad mom brother sister friend grandparents
    school high middle junior primary elementary academy university campus class classroom student students teacher staff faculty course department department's education support general studies
    hospital clinic infirmary ward room rooms bedroom kitchen living bathroom hall corridor stairs stairwell floor floors ground first second third fourth fifth upper lower top common private shared
    agency office offices hero heroes company factory plant workshop studio warehouse storage storehouse garage headquarters base facility laboratory lab site
    shop shops shopping store stores mall market supermarket cafe cafeteria restaurant bar club hotel lounge lobby kitchen snack laundry arcade cinema theatre museum library
    street streets road alley alleys avenue lane square plaza corner block district districts residential commercial business town city village port harbour harbor beach coast coastal riverside river bridge
    park garden forest wood woods mountain mountains hill valley island camp field grounds court pool swimming gym stadium athletic sports sport training playground
    station stop train bus railway subway platform airport terminal line transit
    main central old new small big great public local regional national east west north south northern southern eastern western rear front back side inside outside outskirts edge
    gate entrance exit approach way path passage tunnel tunnels underground subterranean basement roof rooftop balcony shed yard lawn wall fence building buildings tower annex wing complex
    shelter evacuation refuge police box prison cell custody detention visiting interview security service shrine temple cemetery grave memorial
    abandoned empty ruined ruin ruins rebuilt quiet hideout hidden secret temporary night day morning evening winter summer festival event stage venue operation life daily work job visit visits
    japan prefecture region world area place`));
/** U.A. written short, and the names of its two best-known classes. */
const RE_UA = /(?<![\p{L}\p{N}])(?:u\.a\.?|ua|yuuei|yuei)(?![\p{L}\p{N}])/u;
const RE_CLASS_1 = /(?<![\p{L}\p{N}])class 1-?[ab](?![\p{L}\p{N}])/u;
/** Whether an entry is only a town, a region or wider: "Musutafu" alone says nothing of what lies in it. */
const isWide = e => e.tier <= 2 || /^(?:japan|quirk-era world)$/i.test(e.parent ?? '') || /^japan$/i.test(e.terms[0] ?? '');
/** Main story, films and the two Vigilantes strands each run on their own clock. */
const eraFamily = era => /^MHA-(FILM|VIG-FB|VIG)?/.exec(era ?? '')?.[1] ?? 'MAIN';

const norm = term => plainLetters(term).toLowerCase().replace(/[’`]/g, '\'').replace(/\s+/g, ' ').trim();
const escapeRegex = s => s.replace(/[/\-\\^$*+?.()|[\]{}]/g, '\\$&');
const has = (mask, i) => ((mask >> BigInt(i)) & 1n) === 1n;

/** Where a term turned up, strongest first. */
const SOURCES = [
    { key: 'location', weight: 4, label: 'in the HUD location' },
    { key: 'user', weight: 3, label: 'named in your message' },
    { key: 'reply', weight: 2, label: 'named in the bot\'s latest reply' },
    { key: 'recent', weight: 1, label: 'named in recent messages' },
];

/**
 * The text a moment note is found by. A note whose text was rewritten can keep its earlier wording in
 * `extensions.mha_router.match`, so that changing what the model reads does not change when the note loads.
 * @param {{content?: string, extensions?: object}} entry A lorebook entry
 * @returns {string}
 */
export function matchTextOf(entry) {
    const match = entry?.extensions?.mha_router?.match;
    return typeof match === 'string' && match.trim() ? match : String(entry?.content ?? '');
}

/** Where a period of the years before the main story sits in time, below its first number: the years long before,
 *  the two older flashbacks of Vigilantes, then Vigilantes itself. */
const beforeStory = (flashback, n) => (flashback ? (n > 2 ? -4 + n / 100 : -3 + n / 10) : -1 + n / 10);
/** Period codes in a piece of text ("MHA-22", "MHA-VIG-06"), as places in time. Film codes do not count. The books
 *  write "MHA-00" for anything before U.A., a parent's youth included, so that one hides nothing in any period. */
const PERIOD_CODE = /MHA-(VIG-FB-|VIG-)?(\d\d)(?!\d)/g;
const HAS_PERIOD = /MHA-(?:VIG-(?:FB-)?)?\d\d/;
const periodsIn = text => [...String(text).matchAll(PERIOD_CODE)].map(m => (m[1] ? beforeStory(m[1] === 'VIG-FB-', Number(m[2])) : Number(m[2]) || -9));
/** Whether a text dates anything with a period code. */
export const hasPeriod = text => HAS_PERIOD.test(String(text ?? ''));
/** Where a film sits in the main story: before the forest camp, in the December after Deika, in the winter work
 *  studies, before the final war. */
const FILM_AT = Object.freeze({ 'MHA-FILM-01': 7, 'MHA-FILM-02': 16, 'MHA-FILM-03': 17, 'MHA-FILM-04': 21 });

/**
 * The main-story period an era stands at, as a number ("MHA-16" → 16), for comparing with the period codes written
 * in an entry. A film counts as the point of the main story it is set at; the years before the story lie below zero.
 * @param {string|null} era
 * @returns {number|null} null when the era is unknown
 */
export function periodNumber(era) {
    const m = /^MHA-(\d\d)$/.exec(era ?? '');
    if (m) return Number(m[1]);
    if (FILM_AT[era] !== undefined) return FILM_AT[era];
    const before = /^MHA-VIG-(FB-)?(\d\d)$/.exec(era ?? '');
    return before ? beforeStory(!!before[1], Number(before[2])) : null;
}

/** Splits a line into sentences without breaking after an initial or a title ("Mt. Lady", "U.A.", "No. 2"). */
function sentencesOf(line) {
    const out = [];
    let start = 0;
    const re = /[.!?]["”')\]]*\s+(?=["“(\[*]*[A-Z0-9])/g;
    let m;
    while ((m = re.exec(line)) !== null) {
        if (/(?:\b(?:Mt|Mr|Mrs|Ms|Dr|No|St|vs|Jr|Sr|Prof)|\b[A-Z])\.$/.test(line.slice(start, m.index + 1))) continue;
        out.push(line.slice(start, m.index + m[0].length));
        start = m.index + m[0].length;
    }
    out.push(line.slice(start));
    return out.filter(s => s.length);
}

/** A heading that dates its whole section: "**Armored All Might** (MHA-22)", "**After the war (MHA-19 to MHA-22)**". */
const ONE_PERIOD = 'MHA-(?:VIG-(?:FB-)?)?\\d\\d';
const SECTION_DATE = `\\((?:from |since |developed |baseline, )?${ONE_PERIOD}(?:(?: to |\\.\\.)${ONE_PERIOD}| onward)?\\)`;
const DATED_SECTION = new RegExp(`^\\*\\*[^*]+\\*\\*\\s*${SECTION_DATE}\\s*$|^\\*\\*[^*(]+${SECTION_DATE}\\*\\*\\s*$`);
const HEADING = /^\*\*[^*]+\*\*(?:\s*\([^)]*\))?\s*$/;
const TITLE = /^#{1,6}\s/;

/**
 * Leaves out of an entry's text what is dated later than the period the story is in.
 *
 * An entry that is valid across several periods marks later developments with a period code: "(MHA-22)". Such a
 * line is true from that period on, and before it the line only tells the model what has not happened yet. So:
 *   - a bullet whose codes are all later than the current period is left out whole, with any lines indented
 *     under it. To keep a general statement and hide only its later example, the example goes on an indented
 *     line under the bullet;
 *   - in any other line (a paragraph, an opening line, a bullet that also cites the present or the past) the
 *     text is cut at the first sentence dated later; what stands before it stays;
 *   - a heading that dates its section ("**Armored All Might** (MHA-22)") takes the whole section with it; any
 *     other later-dated remark on a heading is removed and the section stays;
 *   - a heading left with nothing under it is removed.
 * Text without period codes is never touched, and the lorebook itself is not changed: this works on the copy of
 * the entry that SillyTavern scans.
 * @param {string} text The entry's text
 * @param {number|null} now The current period, from {@link periodNumber}
 * @returns {{text: string, hidden: number}} `hidden`: how many lines and sentences were left out
 */
export function hideLaterLines(text, now) {
    const source = String(text ?? '');
    if (now === null || now === undefined || !hasPeriod(source)) return { text: source, hidden: 0 };
    const later = (s, at = now) => { const p = periodsIn(s); return p.length > 0 && Math.min(...p) > at; };
    const out = [];
    let hidden = 0;
    let skipSection = false; // inside a section whose heading is dated later
    let skipIndent = -1;     // inside the lines indented under a bullet that was left out
    for (const raw of source.split('\n')) {
        const line = raw.replace(/\s+$/, '');
        const indent = line.length - line.trimStart().length;
        if (TITLE.test(line) || HEADING.test(line)) {
            skipIndent = -1;
            skipSection = false;
            if (HEADING.test(line) && later(line)) {
                hidden++;
                if (DATED_SECTION.test(line)) { skipSection = true; continue; }
                out.push(line.replace(/\s*\([^)]*\)\s*$/, ''));
                continue;
            }
            out.push(line);
            continue;
        }
        if (skipSection) { if (line.trim()) hidden++; continue; }
        if (!line.trim()) { skipIndent = -1; out.push(''); continue; }
        if (skipIndent >= 0 && indent > skipIndent) { hidden++; continue; }
        skipIndent = -1;
        const codes = periodsIn(line);
        // The line at the top of an entry that says which of the years before the story it is for is no event.
        const at = now < 0 && /^\s*◇ WHEN:/.test(line) ? 0 : now;
        if (!codes.length || Math.max(...codes) <= at) { out.push(line); continue; }
        const lead = /^(\s*-\s+)/.exec(line)?.[1] ?? '';
        // A bullet dated wholly later goes whole, with what is indented under it.
        if (lead && Math.min(...codes) > at) { hidden++; skipIndent = indent; continue; }
        // Anything else is cut at its first sentence dated later. A sentence that cites an earlier and a later
        // period together stays.
        const parts = sentencesOf(line.slice(lead.length));
        const cutAt = parts.findIndex(s => later(s, at));
        if (cutAt < 0) { out.push(line); continue; }
        hidden += parts.length - cutAt;
        const rest = parts.slice(0, cutAt).join('').trim();
        if (rest) out.push(lead + rest); else if (lead) skipIndent = indent;
    }
    // A heading with nothing left under it goes too.
    const cleaned = [];
    for (let i = 0; i < out.length; i++) {
        if (HEADING.test(out[i])) {
            let j = i + 1;
            while (j < out.length && !out[j].trim()) j++;
            if (j >= out.length || HEADING.test(out[j]) || TITLE.test(out[j])) continue;
        }
        cleaned.push(out[i]);
    }
    if (!hidden) return { text: source, hidden: 0 };
    return { text: cleaned.join('\n').replace(/\n{3,}/g, '\n\n').trim(), hidden };
}

/** The Quirk a page of the Quirk section is about: "Quirk — Erasure — after Jaku" is about Erasure. */
const quirkOf = e => (e.kind === 't' && /^Quirk$/i.test(e.comment.split(' — ')[0]) ? norm(e.comment.split(' — ')[1] ?? '') : '');

/**
 * @param {object} facts Parsed world.facts.json
 * @param {Set<string>} [on] The what-ifs that hold (see worldView)
 */
export function buildWorldIndex(facts, on = new Set()) {
    const eraIndex = new Map(facts.eras.map((era, i) => [era, i]));
    const all = facts.entries.map(f => ({
        uid: f.u,
        comment: f.c,
        section: f.s,
        order: f.o,
        chars: f.z,
        kind: f.k,
        def: BigInt('0x' + f.e),
        prim: BigInt('0x' + f.p),
        terms: f.n ?? [],
        owners: f.w ?? [],
        // Tiered places: how zoomed in the place is, the place it lies inside, and whether its name is too
        // general to count unless that parent is in play ("Shopping District", "Central Tower").
        tier: Number(f.t ?? 0),
        parent: f.a ?? '',
        scoped: !!f.sc,
        // Single names of the place that are general, where its other names are not ("capsule room" beside
        // "Garaki's laboratory").
        scopedTerms: new Set((f.st ?? []).map(norm)),
        // Rule cards: signs of the situation, and how many separate ones have to show before the card loads.
        cues: compileCues(f.q),
        minCues: Number(f.m ?? 3),
        // Signs that settle it alone ("Quirk factor" for the page about the Quirk factor), and the pool the card
        // is counted in: none for a situation card, "theory" for background on how Quirks work.
        strong: compileCues(f.qs),
        pool: String(f.g ?? ''),
        places: compileCues(f.qp),
        calm: !!f.cm,
        near: !!f.nr,
        // Places it is not about: the page on ordinary schools stays out of U.A.
        nowhere: compileCues(f.qn),
        // Its signs count only beside one of these: "I want to file a complaint" is about a hero only where one is spoken of.
        needs: compileCues(f.qe),
        side: new Set(compileCues(f.qw).map(c => c.cue)),
        loud: !!f.ld,
        // Moment notes: the story chapter the note belongs to, by era ({ "MHA-16": 8 }), where one was found.
        chapters: f.ch ?? null,
        // What-ifs that keep this page out, or that it is for (see whatif.js).
        whatIf: f.wi ?? null,
    }));
    const byUid = new Map(all.map(e => [e.uid, e]));
    for (const e of all) e.def |= alsoIn(e.whatIf, on);
    const entries = all.filter(e => allowed(e.whatIf, on));
    const byTerm = new Map();
    for (const e of entries) {
        if (e.kind !== 't') continue;
        for (const t of e.terms) {
            const key = norm(t);
            if (!byTerm.has(key)) byTerm.set(key, []);
            byTerm.get(key).push(e);
        }
    }
    // A single capitalised word ("Double", "Rifle") has to be written that way to count; phrases and lower-case
    // terms match in any case.
    const strict = [];
    const loose = [];
    for (const [key, list] of byTerm) {
        let sample = plainLetters(list[0].terms.find(t => norm(t) === key) ?? key);
        if (!/^[\x20-\x7e]+$/.test(sample)) continue;
        // A Quirk of one word is one too, however its page has it: a leaf that floats on the water is not Nana Shimura's.
        if (/^[a-z]+$/.test(sample) && list.every(e => /^Quirk\b/.test(e.comment))) sample = sample[0].toUpperCase() + sample.slice(1);
        if (!/[ '-]/.test(sample) && /^[A-Z]/.test(sample)) strict.push(sample.replace(/’/g, '\''));
        else loose.push(key);
    }
    const byLength = (a, b) => b.length - a.length;
    const wrap = (list, flags) => (list.length ? new RegExp(`(?<![A-Za-z0-9])(?:${list.sort(byLength).map(escapeRegex).join('|')})(?![A-Za-z0-9])`, flags) : null);
    const byOwner = new Map();
    for (const e of entries) {
        for (const owner of e.owners) {
            if (!byOwner.has(owner)) byOwner.set(owner, []);
            byOwner.get(owner).push(e);
        }
    }
    // A period note about someone's Quirk is often filed without an owner ("Explosion — extended reference",
    // "Hero System — Fierce Wings during a public patrol"), which would leave that person without a Quirk entry
    // in that period. Such a note carries the Quirk's names, so it can stand in for that person when none of
    // their own entries covers the period. It has to sit in the Quirk section or have the Quirk's name in its
    // title: sharing a name alone is not enough ("Search Quirk" also finds a page about the Pussycats).
    const byAdoption = new Map();
    const quirkName = e => norm(e.comment.split(' — ')[1] ?? '').split(' / ')[0];
    const ownersOfTerm = new Map();
    for (const e of entries) {
        if (!e.owners.length) continue;
        const name = quirkName(e);
        for (const t of e.terms) {
            const key = norm(t);
            if (!ownersOfTerm.has(key)) ownersOfTerm.set(key, new Map());
            for (const owner of e.owners) ownersOfTerm.get(key).set(owner, name);
        }
    }
    for (const e of entries) {
        if (e.owners.length || e.kind !== 't' || e.tier > 0) continue;
        const title = norm(e.comment);
        const inQuirkSection = /^Quirk$/i.test(e.comment.split(' — ')[0]);
        const adopted = new Set();
        for (const t of e.terms) {
            for (const [owner, name] of ownersOfTerm.get(norm(t)) ?? []) {
                if (inQuirkSection || (name.length > 2 && title.includes(name))) adopted.add(owner);
            }
        }
        for (const owner of adopted) {
            if (!byAdoption.has(owner)) byAdoption.set(owner, []);
            byAdoption.get(owner).push(e);
        }
    }
    // The pages of the Quirk section by the name of the Quirk, for reading the HUD's Quirk line.
    const byQuirk = new Map();
    for (const e of entries) if (quirkOf(e)) byQuirk.set(quirkOf(e), [...(byQuirk.get(quirkOf(e)) ?? []), e]);
    // Names that belong to at least one tiered place.
    const tieredTerms = new Set([...byTerm].filter(([, list]) => list.some(e => e.tier > 0)).map(([key]) => key));
    // Ordinary words a page also answers to ("stadium", "hospital"). They count when they stand alone.
    const plainWords = new Set(entries.flatMap(e => e.terms).filter(t => /^[a-z]+$/.test(t)));
    return { eras: facts.eras, eraIndex, entries, byUid, byTerm, byQuirk, byOwner, byAdoption, tieredTerms, plainWords, rules: entries.filter(e => e.kind === 'r'), everyday: entries.filter(e => e.kind === 't' && (e.cues.length || e.strong.length || e.places.length)), strictTerms: wrap(strict, 'g'), looseTerms: wrap(loose, 'gi'), size: all.length, facts, whatIfs: new Set(all.flatMap(e => (e.whatIf ? [...e.whatIf.when, ...e.whatIf.unless, ...(e.whatIf.more ?? []).flatMap(x => x[0])] : []))) };
}

/** How many combinations of what-ifs are kept ready. */
const VIEWS_KEPT = 4;

/**
 * The index with these what-ifs on: the pages of canon they rule out are not found any more, their own are.
 * @param {ReturnType<typeof buildWorldIndex>} index
 * @param {Set<string>} on
 */
export function worldView(index, on) {
    const active = [...(on ?? [])].filter(id => index?.whatIfs?.has(id)).sort();
    if (!active.length) return index;
    const key = active.join('+');
    index.views ??= new Map();
    if (!index.views.has(key)) {
        if (index.views.size >= VIEWS_KEPT) index.views.clear();
        index.views.set(key, buildWorldIndex(index.facts, new Set(active)));
    }
    return index.views.get(key);
}

/**
 * A cue is a word or phrase. A trailing * also accepts longer forms: "punch*" finds punched and punches.
 * @param {string[]} [list]
 */
function compileCues(list) {
    return (list ?? []).map(raw => {
        const cue = norm(raw);
        const open = cue.endsWith('*');
        const word = open ? cue.slice(0, -1) : cue;
        const body = escapeRegex(word).replace(/ /g, '\\s+');
        return { cue: word, re: new RegExp(`(?<![a-z0-9])${body}${open ? '[a-z]*' : ''}(?![a-z0-9])`, 'i') };
    });
}

/** Words people put into any phrase: "her Quirk just came in" is "her Quirk came in". */
const RE_FILLER = /\b(?:just|finally|really|already|actually|even|also|suddenly|still|always|only|probably|somehow|kind of|sort of)\s+/gi;
function countTerms(index, text, into, source) {
    if (!text) return;
    // A bowling alley is no alley.
    const clean = String(text).replace(/[’`]/g, '\'').replace(/\b(bowling)[ -]alley/gi, '$1 lane');
    for (const re of [index.strictTerms, index.looseTerms]) {
        if (!re) continue;
        re.lastIndex = 0;
        let m;
        const add = key => {
            if (!index.byTerm.has(key)) return;
            if (!into.has(key)) into.set(key, {});
            const seen = into.get(key);
            seen[source] = (seen[source] ?? 0) + 1;
        };
        while ((m = re.exec(clean)) !== null) {
            add(norm(m[0]));
            // The longest name wins the match, and it can contain the name of a tiered place: "the Shimura
            // family home" holds "Shimura family home". Those inner names are counted as well. An ordinary
            // word is not a name in there: "Takoba National Stadium" does not mean the stadium at U.A.
            const words = m[0].split(/\s+/);
            if (words.length < 2 || !index.tieredTerms?.size) continue;
            for (let a = 0; a < words.length; a++) {
                for (let b = words.length; b > a; b--) {
                    if (a === 0 && b === words.length) continue;
                    const inner = norm(words.slice(a, b).join(' '));
                    if (index.tieredTerms.has(inner) && !index.plainWords.has(inner)) add(inner);
                }
            }
        }
    }
}

/** Does this text name this power? In a long text a single capitalised word ("Float", "Frog") has to be written that way. */
function namesTerm(text, term) {
    const plain = String(term).replace(/’/g, '\'');
    if (plain.length < 3) return false;
    return new RegExp(`(?<![A-Za-z0-9])${escapeRegex(plain)}(?![A-Za-z0-9])`, text.length > 1500 && !/[ '-]/.test(plain) && /^[A-Z]/.test(plain) ? '' : 'i').test(text);
}

/** The first period of the main story an entry is written for, or null. */
function firstMain(index, mask) {
    for (let i = 0; i < index.eras.length; i++) if (has(mask, i) && /^MHA-\d\d$/.test(index.eras[i])) return Number(index.eras[i].slice(4));
    return null;
}

/**
 * The page on a person's Quirk where the story has left canon with their powers.
 *   - What the story says names a power, or a stage of it, that a page of a later period explains and this period's does
 *     not: that page, whichever is nearest. How Blackwhip works is the same in October as in spring.
 *   - The player's own version has another Quirk altogether: none.
 * Pages from after the war tell of what is left, and never come early.
 */
function pageForPowers(index, owned, best, person, eraIdx) {
    const text = String(person.powers).replace(/[’`]/g, '\'');
    const now = /^MHA-\d\d$/.test(index.eras[eraIdx]) ? Number(index.eras[eraIdx].slice(4)) : null;
    if (now !== null) {
        const has1 = new Set((best?.terms ?? []).map(norm));
        const later = owned.map(e => ({ e, from: firstMain(index, e.def) })).filter(x => x.from !== null && x.from > now && x.from <= 22 && !has(x.e.def, eraIdx)).map(x => {
            const title = x.e.comment.split(' — ').slice(2).join(' ');
            const stage = (/\bawaken/i.test(title) && !/\bawaken/i.test(best?.comment ?? '') && /\b(?:prematurely|early|fully|already|half-)?\s*awaken(?:ed|ing)\b/i.test(text))
                || (/\bQuirks\b/.test(title) && /\b(?:all|every|six|seven|eight|both)\b[^.;\n]{0,40}\bquirks\b/i.test(text));
            return { ...x, gain: x.e.terms.filter(t => !has1.has(norm(t)) && namesTerm(text, t)).length + (stage ? 1 : 0) };
        }).filter(x => x.gain).sort((a, b) => b.gain - a.gain || a.from - b.from)[0];
        if (later) return { page: later.e, ahead: true };
    }
    if (person.own && best && /\bquirk/i.test(person.own) && !owned.concat(best).some(e => [e.comment.split(' — ')[1] ?? '', ...e.terms].some(t => namesTerm(person.own.replace(/[’`]/g, '\''), t)))) return { page: null, ahead: false };
    return { page: best, ahead: false };
}

const RE_PERIOD_CODE = /\bMHA-(?:\d\d|FILM|VIG)/;
const RE_LATER_EVENT = /\b(?:war|Jaku|Deika|Gunga|Tartarus|Kamino)\b/;
/**
 * A Quirk page sent ahead of its period: how the powers work, without the dates, the events they came in and who knew.
 * @param {string} text
 * @returns {string}
 */
export function undatedQuirkPage(text) {
    const out = [];
    let skip = false;
    for (const line of String(text ?? '').split('\n')) {
        const head = /^\*\*([^*]+)\*\*\s*$/.exec(line.trim());
        if (head || /^#/.test(line)) skip = /^who knows/i.test(head?.[1] ?? '');
        if (skip || /^◇\s*WHEN\b/.test(line)) continue;
        // A line that names a power or a move keeps what it says of it and loses the date. Elsewhere a dated sentence is
        // about what happened then, and a percentage about how far canon's person had come.
        const named = /^\s*-\s+\*\*[^*]+\*\*/.test(line);
        const bare = !named ? line : line.replace(/\s*\([^()]*MHA-[^()]*\)/g, m => { const rest = m.replace(/^\s*\(|\)$/g, '').split(';').filter(x => !RE_PERIOD_CODE.test(x)).join(';').trim(); return rest ? ` (${rest})` : ''; });
        const lead = /^\s*(?:-\s+)?/.exec(bare)[0];
        const said = bare.slice(lead.length).split(/(?<=[.!?])\s+(?=[A-Z*"“])/).filter((s, i) => !RE_PERIOD_CODE.test(s) && !RE_LATER_EVENT.test(s) && !(/\d ?%/.test(s) && !(named && i === 0))).join(' ');
        if (said.trim() || !line.trim()) out.push(lead + said);
    }
    return `[How these powers work. How far this person has them, and at what cost, is what this story says.]\n${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}`;
}

/** The homes of canon by the name the book has for them, however the bot puts it: "Midoriya Residence", "Bakugo Household". */
const HOMES = [['Todoroki estate', 'todoroki|shoto|fuyumi|natsuo|endeavor|enji'], ['Yaoyorozu estate', 'yaoyorozu|momo'], ['Bakugo house', 'bakugou?|katsuki|mitsuki'], ['Jiro family home', 'jirou?|kyoka'], ['Shimura family home', 'shimura|tenko'], ['Iida family home', 'iida|tenya'], ['Asui family home', 'asui|tsuyu'],
    ['Midoriya apartment', 'midoriya|izuku|inko', true], ['Uraraka apartment', 'uraraka|ochaco', true],
].map(([place, who, flat]) => [place, new RegExp(`\\b(?:${who})(?:['’]s?)?\\s+(?:family\\s+)?(?:house(?:hold)?|home|residence|mansion|estate|place${flat ? '|flat|apartment' : ''})\\b(?!\\s+agency)`, 'gi')]);
const LINE_STEP = String.raw`(^|[→>»›|,(]|\s-\s)\s*`, STEP_ENDS = String.raw`(?=\s*(?:$|[→>»›|,)]|\s-\s))`;
const RE_SCHOOL_STEP = new RegExp(`${LINE_STEP}(?:U\\.?\\s?A\\.?|Yuuei)(?:\\s+(?:Academy|High ?school))?(?=\\s*(?:$|[→>»›|,)]|grounds\\b|main building\\b|\\s-\\s))`, 'gi');
const RE_CLASS_STEP = new RegExp(`${LINE_STEP}((?:hallway|corridor)?\\s*(?:just |right )?(?:outside|in front of|near|by)\\s+)?(?:Class\\s*)?1-?A(?:['’]s)?(?:\\s+(?:room|hallway|corridor))?${STEP_ENDS}`, 'gi');
/** Where "Class 1-A" is not the classroom. */
const RE_CLASS_AWAY = /\b(?:dorm\w*|heights|alliance|camp|bus|u\.?s\.?j|gym|ground|stadium|hospital|arena|mall|shelter)\b/i;
/** Whether the book has a page for the agency of this name, also as "Genius Office", "Might Tower", or without "Sir", "The" and "Team". */
const hasAgency = (index, name) => [name, name.replace(/^(?:Sir|The|Team)\s+/, ''), `Best ${name}`].some(n => [`${n}'s agency`, `${n}' agency`, `${n} agency`, `${n} office`].some(x => index?.byTerm?.has(norm(x)))) || (index?.byTerm?.get(norm(name)) ?? []).some(e => /^Place\b/.test(e.comment));
/**
 * The location line with the names the book goes by. An agency is written its way only when the book has it ("Endeavor Hero
 * Agency"); "Local Hero Agency" and "Ren's Hero Agency" stay as they are, for the page on hero agencies.
 */
export function knownPlaces(location, index = null) {
    const line = HOMES.reduce((l, [place, home]) => l.replace(home, place), String(location ?? '')).replace(RE_SCHOOL_STEP, '$1 U.A. High School')
        .replace(/(\p{Lu}[\p{L}.]+(?:\s\p{Lu}[\p{L}.]+)?)(?:['’]s)?\s+Hero\s+(?:Agency|Office)\b/gu, (m, name) => (hasAgency(index, name) ? `${name}'s agency` : m)).replace(/\bsummer\s+(?:training\s+)?camp\b/gi, 'forest training camp');
    return RE_CLASS_AWAY.test(line) ? line : line.replace(RE_CLASS_STEP, (m, before, outside) => `${before} ${outside ?? ''}Class 1-A classroom`);
}

/** Words beside a Quirk in the HUD that say it was somebody else's: "Erasure · Stolen". */
const RE_NOT_THEIRS = /\b(?:stolen|stole|taken|took|copied|copy|borrowed|acquired|received|given|granted|transferred|inherited)\b/i;
/** The word with a colon behind it stands for the whole list: "Stolen Quirks: Erasure, Overhaul, Warp Gate". */
const RE_NOT_THEIRS_LIST = new RegExp(`${RE_NOT_THEIRS.source}[^:()]*:[^)]*$`, 'i');
/** What the Quirk line of the HUD names as somebody else's, piece by piece. */
function othersQuirks(text) {
    const out = [];
    for (const line of String(text ?? '').split(/[;|\n]/)) {
        let holds = false;
        for (const piece of line.split(/[,/&]|\s+and\s+/)) {
            if (RE_NOT_THEIRS.test(piece)) {
                out.push(...piece.split(/[·•:()[\]–—]| - /));
                holds = RE_NOT_THEIRS_LIST.test(piece);
            } else if (holds) {
                // Up to the end of the bracket, or to a piece with a name of its own: "own Quirk: Explosion".
                const end = piece.search(/[)·•]/);
                holds = !piece.includes(':') && end < 0;
                if (!piece.includes(':')) out.push(end < 0 ? piece : piece.slice(0, end));
            }
        }
    }
    return out;
}
/** How many pages the status panel brings at most: one who takes Quirks can have a long list. */
const PANEL_PAGES = 6;

/**
 * Chooses the topic entries for this turn.
 * @param {ReturnType<typeof buildWorldIndex>} index
 * @param {{era: string|null, location: string, affiliation?: string, quirks?: string, condition?: string, userText: string, botText: string, recentText: string}} state
 * @param {Partial<typeof WORLD_DEFAULTS>} [settings]
 * @param {{presentPeople?: {label: string, aliases: string[]}[], places?: ReturnType<typeof buildPlaceIndex>}} [extra]
 *   The people in the scene with every normalised spelling of their names, so their Quirks come along, and the
 *   wording index of the place entries, so the HUD location can find a place it does not name
 */
export function selectWorld(index, state, settings = {}, extra = {}) {
    const cfg = { ...WORLD_DEFAULTS, ...settings };
    const eraIdx = state.era ? index.eraIndex.get(state.era) : undefined;
    const result = { active: eraIdx !== undefined, era: state.era, picks: [] };
    if (eraIdx === undefined) return result;
    state = { ...state, location: knownPlaces(state.location, index) };
    // The years long before the story come last in the list of periods and first in time: what stands before them in
    // the list is written for later, so nothing stands in there.
    const longAgo = isPastPeriod(state.era);

    const seen = new Map();
    countTerms(index, state.location, seen, 'location');
    countTerms(index, state.userText, seen, 'user');
    countTerms(index, state.botText, seen, 'reply');
    countTerms(index, state.recentText, seen, 'recent');

    const scored = new Map();
    // Someone in the scene brings their Quirk with them: one entry per person, the one written most narrowly
    // for this era.
    // These come on top of the limit on named entries, so a full room never pushes out the place or loses
    // anyone's Quirk. A limit above zero keeps the first people of the Cast line, which lists the most relevant
    // first.
    const brought = new Map();
    /** The period's own page of someone whose powers are further along in this story: not sent, even when it is named. */
    const replaced = new Set();
    for (const person of extra.presentPeople ?? []) {
        if (cfg.maxQuirks > 0 && brought.size >= cfg.maxQuirks) break;
        const gather = map => [...new Set(person.aliases.flatMap(alias => map?.get(alias) ?? []))].filter(e => !brought.has(e.uid));
        const narrowest = list => {
            let found = null;
            for (const e of list) {
                if (!has(e.def, eraIdx)) continue;
                if (!found || width(e.def) < width(found.def) || (width(e.def) === width(found.def) && e.order > found.order)) found = e;
            }
            return found;
        };
        const owned = gather(index.byOwner);
        // Period notes filed without an owner fill in where the person's own entries have a gap. Among those,
        // one from the Quirk section describes the Quirk itself and is preferred to a side note.
        const adopted = gather(index.byAdoption);
        let best = narrowest(owned)
            ?? narrowest(adopted.filter(e => /^Quirk$/i.test(e.comment.split(' — ')[0])))
            ?? narrowest(adopted);
        let note = '';
        // Nothing written for this era: the last earlier period stands in, as it does for places. A later one
        // never does.
        if (!best && !longAgo) {
            best = owned.map(e => ({ e, gap: gapBefore(e.def, eraIdx, index.eras) }))
                .filter(x => x.gap !== null)
                .sort((a, b) => a.gap - b.gap || b.e.order - a.e.order)[0]?.e ?? null;
            note = ' (last earlier period)';
        }
        let ahead = false;
        const usual = best;
        if (person.powers) ({ page: best, ahead } = pageForPowers(index, owned, best, person, eraIdx));
        if (ahead && usual) replaced.add(usual.uid);
        if (!best) continue;
        if (ahead) note = ', of a later period: this story has it already';
        brought.set(best.uid, { ahead, entry: best, score: 2.2, term: person.label, reason: 'Quirk of someone in the scene' + note });
    }
    // The player's own organisation. The HUD's Affiliation line names it in full on every reply, while the prose
    // mostly says "the Front" or "the League", so a member could play for hours without their own side's page.
    // Its page for this period comes on top of the limit on named entries. Only organisation pages count: a
    // student's school or an intern's agency is a place, and loads when the scene is there.
    const own = new Map();
    if (cfg.ownOrganisation && state.affiliation) {
        const named = new Map();
        countTerms(index, state.affiliation, named, 'affiliation');
        for (const term of named.keys()) {
            if (own.size >= 2) break;
            const page = index.byTerm.get(term)
                .filter(e => /^Organi[sz]ation$/i.test(e.comment.split(' — ')[0]) && has(e.def, eraIdx) && !own.has(e.uid))
                .sort((a, b) => b.order - a.order || a.uid - b.uid)[0];
            if (page) own.set(page.uid, { entry: page, score: 3.6, term, reason: 'your organisation in the HUD' });
        }
    }
    // Quirks that stand in the HUD without their owner being there and mostly without anybody naming them: one the player has
    // taken or copied, and one the Condition line names ("Erasure active"). (A player who had stolen Erasure held it for ten
    // replies, five of them without its page, and in one of those it ended because they turned their head.)
    // A Quirk of the player's own that only has the same name as one of canon's brings nothing: it is another one.
    const panel = new Map();
    const intoPanel = (pages, term) => {
        const page = (pages.some(e => e.owners.length) ? pages.filter(e => e.owners.length) : pages).map(e => ({ e, gap: has(e.def, eraIdx) ? -1 : longAgo ? null : gapBefore(e.def, eraIdx, index.eras) }))
            .filter(x => x.gap !== null).sort((a, b) => a.gap - b.gap || width(a.e.def) - width(b.e.def) || b.e.order - a.e.order || a.e.uid - b.e.uid)[0]?.e;
        if (page && panel.size < PANEL_PAGES && !panel.has(page.uid)) panel.set(page.uid, { entry: page, score: 2.1, term, reason: 'Quirk in the HUD' });
    };
    for (const part of othersQuirks(state.quirks)) if (index.byQuirk.has(norm(part))) intoPanel(index.byQuirk.get(norm(part)), norm(part));
    const suffers = new Map();
    countTerms(index, state.condition, suffers, 'panel');
    for (const term of suffers.keys()) intoPanel(index.byTerm.get(term).filter(e => quirkOf(e) === term), term);
    // A place with a general name ("Shopping District") only counts while one of the places it lies inside
    // is named somewhere this turn.
    // The whole text is searched for the ancestor's names, because a longer name can swallow a shorter one
    // ("Gunga Mountain Foothills" contains "Gunga Mountain").
    const everything = norm([state.location, state.userText, state.botText, state.recentText].join(' \n '));
    // The place right around it counts, and what lies around that one short of the town: many a workshop is in Musutafu.
    // A line that begins with a town and names the spot says itself where the scene is; then only the line counts.
    const line = norm(state.location ?? ''), steps = String(state.location ?? '').split(/\s*(?:→|->|>|»)\s*/).filter(Boolean);
    // "Musutafu City" and "Musutafu, Japan" are Musutafu, and a town the book has no page for is a town as well.
    const start = [steps[0] ?? '', String(steps[0] ?? '').replace(/,.*$/, ''), String(steps[0] ?? '').replace(/,.*$/, '').replace(/\s+(?:city|ward|town|prefecture)$/i, '')].map(norm);
    const towns = new Set(start.flatMap(t => (index.byTerm.get(t) ?? []).filter(e => e.tier > 0 && !e.scopedTerms.has(t))).map(e => e.uid));
    const elsewhere = steps.length > 2 && !start.some(t => index.byTerm.has(t)) && /^\p{Lu}[\p{L}'-]+(?:\s+(?:City|Ward|Town|Prefecture))?(?:,.*)?$/u.test(steps[0]) && !tokenize(steps[0]).some(t => ORDINARY_WORDS.has(t));
    const inTown = steps.length > 1 && (towns.size > 0 || elsewhere);
    // The school is often written short in the line, or is there with the name of a class and no school's name.
    const isUa = RE_UA.test(line) || (RE_CLASS_1.test(line) && !/school|academy|junior|college/.test(line));
    const spots = new Set(tokenize(steps.slice(1).join(' ')));
    const spotOf = a => a.terms.some(t => tokenize(t).some(w => spots.has(w) && !/^(?:school|high|city|town|ward)$/.test(w)));
    const around = (e, text, near = false) => {
        const chain = ancestorsOf(index, e, eraIdx, 8);
        return chain.some((a, i) => (i || near ? !isWide(a) : a.tier > 2 && !/^japan$/i.test(a.terms[0] ?? '')) && (a.terms.some(t => text.includes(norm(t)))
            || (text === line && isUa && a.terms.some(t => norm(t) === 'u.a. high school'))
            // "Jaku City → Hospital → Morgue", and the reply says which hospital of Jaku it is.
            || (text === line && !near && towns.size > 0 && spotOf(a) && chain.slice(i + 1).some(x => towns.has(x.uid)) && a.terms.some(t => everything.includes(norm(t))))));
    };
    const inPlay = (e, term, where) => !(e.scoped || (term ? e.scopedTerms.has(term) : e.scopedTerms.size > 0)) || around(e, where?.location && inTown ? line : everything);
    for (const [term, where] of seen) {
        const source = SOURCES.find(s => where[s.key]);
        const total = Object.values(where).reduce((a, b) => a + b, 0);
        const score = source.weight + Math.min(1, (total - 1) * 0.25);
        const candidates = index.byTerm.get(term).filter(e => inPlay(e, term, where));
        let valid = candidates.filter(e => has(e.def, eraIdx));
        let note = '';
        // A place the HUD says the scene is in gets an entry even when none is written for this era: the last
        // earlier period stands in. A later period never does, because it describes what has not happened yet.
        if (!valid.length && where.location && !longAgo) {
            const earlier = candidates.map(e => ({ e, gap: gapBefore(e.def, eraIdx, index.eras) }))
                .filter(x => x.gap !== null)
                .sort((a, b) => a.gap - b.gap || b.e.order - a.e.order)[0];
            if (earlier) {
                valid = [earlier.e];
                note = ' (last earlier period)';
            }
        }
        // Several entries can share a term; two are enough, in the book's own order. Where a tiered place
        // answers to the name, older entries with the same name step aside: the tiered one replaces them.
        const tiered = valid.filter(e => e.tier > 0);
        for (const e of (tiered.length ? tiered : valid).sort((a, b) => b.order - a.order || a.uid - b.uid).slice(0, 2)) {
            const previous = scored.get(e.uid);
            if (!previous || previous.score < score) scored.set(e.uid, { entry: e, score, term, reason: source.label + note });
        }
    }

    // The HUD's location line can describe a place without using any of its listed names.
    if (extra.places && state.location) {
        const covered = new Set();
        for (const [term, where] of seen) if (where.location) for (const t of tokenize(term)) covered.add(t);
        const found = matchLocation(extra.places, state.location, eraIdx, new Set(scored.keys()), covered, doc => (around(doc.fact, line, true) ? 2 : around(doc.fact, line) ? 1 : 0)).find(x => allowed(index.byUid.get(x.uid).whatIf, state.whatIfs ?? new Map()) && inPlay(index.byUid.get(x.uid), null, { location: 1 }));
        if (found) scored.set(found.uid, { entry: index.byUid.get(found.uid), score: 3.5, term: found.words.join(' '), reason: 'described by the HUD location' });
    }

    // Inheritance: a place the scene is in obeys the places it lies inside, so those are loaded with it. They
    // come on top of the per-turn limit, so that they never push out what the scene itself called for.
    const chain = new Map();
    if (cfg.maxAncestors > 0) {
        for (const found of [...scored.values()].filter(x => /HUD location/.test(x.reason))) {
            ancestorsOf(index, found.entry, eraIdx, cfg.maxAncestors).forEach((ancestor, k) => {
                if (scored.has(ancestor.uid) || chain.has(ancestor.uid)) return;
                chain.set(ancestor.uid, { entry: ancestor, score: found.score - 0.05 * (k + 1), term: found.entry.comment.split(' — ').slice(1).join(' — '), reason: 'contains the place in the HUD location' });
            });
        }
    }

    // Rule cards say how something works in this world: a fight, an injury, an arrest, a rescue. Nobody names
    // such things in a scene, so a card is loaded by what is happening, read from your newest message and the
    // bot's latest reply. It needs several separate signs, and only the best-matched few are taken.
    //
    // Background cards (the "theory" pool: how Quirks work in general) are found the same way and counted apart.
    // A card may also name signs that settle it alone, where one phrase says it all ("Quirk factor").
    let called = [];
    if ((cfg.maxRules > 0 || cfg.maxTheory > 0) && index.rules?.length) {
        const now = [state.userText, state.botText].join(' \n ').replace(/[’`]/g, '\'');
        const situation = [];
        const theory = [];
        for (const e of index.rules) {
            const background = e.pool === 'theory';
            if (!((background ? cfg.maxTheory : cfg.maxRules) > 0) || !has(e.def, eraIdx)) continue;
            const strong = e.strong.filter(c => c.re.test(now)).map(c => c.cue);
            const hits = e.cues.filter(c => c.re.test(now)).map(c => c.cue);
            if (!strong.length && hits.length < e.minCues) continue;
            const signs = [...new Set([...strong, ...hits])];
            (background ? theory : situation).push({
                entry: e,
                score: background ? 1.4 : 1.5,
                term: signs.slice(0, 5).join(', '),
                reason: background ? 'background the scene touches on' : 'the scene calls for it',
                hits: hits.length,
                // How far past its own bar the card is: a sign that settles it alone counts as the whole bar.
                margin: (hits.length + strong.length * Math.max(1, e.minCues)) / Math.max(1, e.minCues),
            });
        }
        const tail = (a, b) => b.entry.order - a.entry.order || a.entry.uid - b.entry.uid;
        called = [
            ...situation.sort((a, b) => b.hits - a.hits || tail(a, b)).slice(0, Math.max(0, cfg.maxRules)),
            // Background cards have bars of different heights, so they are ranked by how far past the bar they are.
            ...theory.sort((a, b) => b.margin - a.margin || b.hits - a.hits || tail(a, b)).slice(0, Math.max(0, cfg.maxTheory)),
        ];
    }

    // Pages about everyday things, by signs in the scene: "my shift", "the landlord", or by the place the HUD
    // gives ("Supermarket"). One that was named anyway is there already. While there is a fight most of them wait,
    // and the place alone calls none.
    if (cfg.maxEveryday > 0 && index.everyday?.length) {
        const plain = t => t.replace(/[’`]/g, '\'');
        const said = plain(state.userText ?? ''), short = said.replace(RE_FILLER, '');
        const now = [plain([state.location, state.userText, state.botText].join(' \n ')), short === said ? '' : short].join(' \n '), here = plain(state.location ?? '');
        const signsOf = e => [e.strong.filter(c => c.re.test(now)).map(c => c.cue), e.cues.filter(c => c.re.test(now)).map(c => c.cue)];
        // What the player says weighs more than what only stands in the reply before it or in the location line.
        const before = plain(state.botText ?? '');
        const weightOf = (list, signs) => list.reduce((n, c) => n + (signs.includes(c.cue) ? (c.re.test(said) || (short !== said && c.re.test(short)) ? 1 : c.re.test(before) ? 0.6 : 0.3) : 0), 0);
        const fight = (index.rules ?? []).some(e => e.loud && has(e.def, eraIdx) && signsOf(e)[1].length >= e.minCues);
        // What the message is about, by its words as a whole. Where the known people are on stage, or a scene of the canon
        // story is being played, ordinary words mean less, and the bar is higher.
        const quiet = !state.scene?.code && (extra.presentPeople?.length ?? 0) <= 1;
        const about = fight ? [] : subjectsOf(said, String(state.botText ?? '').trim().slice(-200), quiet ? cfg.everydayBar : cfg.everydayBarElse);
        // Who did it and whether it is wanted decides over single words: a thief broke the wrist, the course is turned down.
        const settled = settledBy(said, here, before);
        const found = [];
        for (const e of index.everyday) {
            if (!has(e.def, eraIdx) || scored.has(e.uid) || (fight && e.calm)) continue;
            if (e.nowhere.some(c => c.re.test(here))) continue;
            const [strong, hits] = signsOf(e);
            if (!fight) for (const c of e.places) if (c.re.test(here) && !strong.includes(c.cue)) strong.push(c.cue);
            const subject = norm(e.terms[0] ?? ''), outright = settled.yes.get(subject);
            // The place, or the reply where it says so clearly, still calls a page the message itself is not about.
            if (settled.no.has(subject) && !e.places.some(c => c.re.test(here)) && !e.strong.some(c => c.re.test(before))) continue;
            const topic = about.findIndex(x => norm(x.subject) === subject), sure = topic < 0 ? 0 : about[topic].sure;
            if (!sure && !outright && !strong.length && (hits.length < e.minCues || hits.every(c => e.side.has(c)))) continue;
            if (e.needs.length && !outright && !e.needs.some(c => c.re.test(now))) continue;
            found.push({ certain: strong.length > 0 || !!outright, only: !strong.length && !hits.length && !outright ? sure : 1, entry: e, score: 1.3, term: [...new Set([...(outright ? [outright] : []), ...strong, ...hits])].slice(0, 5).join(', ') || 'the words of your message', reason: 'everyday life in the scene', margin: Math.min(3, 1.5 * weightOf([...e.strong, ...e.places], strong)) + weightOf(e.cues, hits) / e.minCues + (e.near ? 1 : 0) + (outright ? 1.5 : 0) + (sure ? 1.5 - topic + 2 * sure : 0) });
        }
        found.sort((a, b) => b.margin - a.margin || b.entry.order - a.entry.order || a.entry.uid - b.entry.uid);
        // Where a page is called by a clear sign, one that rests on the general sound of the message alone has to be surer.
        const clear = found.some(x => x.certain);
        const pages = found.filter(x => !clear || x.only >= 0.27);
        // What people ask about the world of the heroes ("how do I get into that school?") seldom names its page either. One
        // such page at most, and it takes one of the same places: after what a clear sign calls, before what only sounds like it.
        const asked = fight ? null : askedFor(index, said, eraIdx);
        if (asked && !scored.has(asked.uid) && !pages.some(x => x.entry === asked)) {
            const at = pages.findIndex(x => !x.certain);
            pages.splice(at < 0 ? pages.length : at, 0, { entry: asked, score: 1.3, term: 'the words of your message', reason: 'what your message is about' });
        }
        called.push(...pages.slice(0, cfg.maxEveryday));
    }

    // An entry that is someone's Quirk and was also named is listed once, as the Quirk.
    // What a page sent ahead explains is not told a second time by the page that says nobody has it yet.
    const told = new Set([...brought.values()].filter(x => x.ahead).flatMap(x => x.entry.terms.map(norm)));
    if (told.size) for (const [uid, x] of scored) if (/^Quirk$/i.test(x.entry.comment.split(' — ')[0]) && !x.entry.owners.length && told.has(norm(x.term))) scored.delete(uid);
    for (const uid of replaced) if (!brought.has(uid)) scored.delete(uid);
    for (const uid of brought.keys()) { scored.delete(uid); chain.delete(uid); own.delete(uid); panel.delete(uid); }
    for (const uid of panel.keys()) { if (replaced.has(uid)) panel.delete(uid); else scored.delete(uid); }
    // The player's organisation is listed once, as theirs, and does not use up a place among the named entries.
    for (const uid of own.keys()) { scored.delete(uid); chain.delete(uid); }
    result.picks = [...[...scored.values()]
        .sort((a, b) => b.score - a.score || b.entry.order - a.entry.order || a.entry.uid - b.entry.uid)
        .slice(0, Math.max(0, cfg.maxWorld)), ...own.values(), ...brought.values(), ...panel.values(), ...chain.values(), ...called]
        .sort((a, b) => b.score - a.score || b.entry.order - a.entry.order || a.entry.uid - b.entry.uid)
        .map(x => ({ uid: x.entry.uid, title: x.entry.comment, chars: x.entry.chars, section: x.entry.section, term: x.term, reason: x.reason, score: x.score, ...(x.ahead ? { ahead: true } : {}) }));
    return result;
}

/** The page for what a message asks about the world of the heroes, in the version for this period; null when it asks nothing. */
function askedFor(index, said, eraIdx) {
    for (const { subject } of topicsOf(said)) {
        const page = (index.byTerm.get(norm(subject)) ?? []).filter(e => e.kind === 't' && !(e.tier > 0) && has(e.def, eraIdx)).sort((a, b) => b.order - a.order || a.uid - b.uid)[0];
        if (page) return page;
    }
    return null;
}

function width(mask) {
    let n = 0;
    for (let m = mask; m > 0n; m >>= 1n) if (m & 1n) n++;
    return n;
}

/**
 * The places an entry lies inside, nearest first: its parent, the parent's parent, and so on. Each is the
 * version written for the current era, or failing that the last earlier one.
 * @param {ReturnType<typeof buildWorldIndex>} index
 * @param {object} entry
 * @param {number} eraIdx
 * @param {number} limit How many levels to climb
 */
function ancestorsOf(index, entry, eraIdx, limit) {
    const out = [];
    const visited = new Set([entry.uid]);
    let current = entry;
    while (current.parent && out.length < limit) {
        const candidates = (index.byTerm.get(norm(current.parent)) ?? []).filter(e => !visited.has(e.uid));
        const live = candidates.filter(e => has(e.def, eraIdx)).sort((a, b) => b.order - a.order || a.uid - b.uid)[0];
        const parent = live ?? candidates.map(e => ({ e, gap: gapBefore(e.def, eraIdx, index.eras) })).filter(x => x.gap !== null).sort((a, b) => a.gap - b.gap)[0]?.e;
        if (!parent) break;
        out.push(parent);
        visited.add(parent.uid);
        current = parent;
    }
    return out;
}

/** The place of the book that goes by this name, by the first name of its page; null when there is none. */
export function placeNamed(index, name) {
    const page = (index?.byTerm.get(norm(name)) ?? []).filter(e => e.tier > 0).sort((a, b) => b.tier - a.tier)[0];
    return page?.terms[0] ?? null;
}

/**
 * The places of the book a location line is in, each with its names and the places around it (not the world).
 * @returns {{name: string, names: string[], tier: number, around: string[]}[]}
 */
export function placesOfLocation(index, location, era, places) {
    const eraIdx = index.eraIndex.get(era);
    if (eraIdx === undefined) return [];
    const { picks } = selectWorld(index, { era, location, userText: '', botText: '', recentText: '' }, { maxAncestors: 0 }, { places });
    return picks.filter(p => /HUD location/.test(p.reason)).map(p => index.byUid.get(p.uid)).filter(e => e.tier > 1)
        .map(e => ({ name: e.terms[0], names: e.terms, tier: e.tier, around: ancestorsOf(index, e, eraIdx, 8).filter(a => a.tier > 1).map(a => a.terms[0]) }));
}

/**
 * How many eras back the entry's latest period before the current era lies, within the same strand of the story.
 * @returns {number|null} null when the entry has no earlier period
 */
function gapBefore(mask, eraIdx, eras) {
    const family = eraFamily(eras[eraIdx]);
    for (let i = eraIdx - 1; i >= 0; i--) {
        if (eraFamily(eras[i]) !== family) break;
        if (has(mask, i)) return eraIdx - i;
    }
    return null;
}

/**
 * Indexes the wording of the entries that describe a location, so the HUD's location line can find a place
 * whose listed names it does not contain ("underground capsule room" for the concealed laboratory).
 * @param {ReturnType<typeof buildWorldIndex>} index
 * @param {{uid: number, comment: string, content: string}[]} entries The world book's entries
 */
export function buildPlaceIndex(index, entries) {
    const docs = [];
    const df = new Map();
    for (const e of entries) {
        const fact = index.byUid.get(e.uid);
        if (!fact || fact.kind !== 't' || fact.comment !== e.comment) continue;
        const [section, ...title] = String(e.comment).split(' — ');
        if (!PLACE_SECTIONS.test(section.trim())) continue;
        const name = new Set(tokenize(`${title.join(' ')} ${fact.terms.join(' ')}`));
        const body = new Set(tokenize(e.content));
        for (const t of new Set([...name, ...body])) df.set(t, (df.get(t) ?? 0) + 1);
        docs.push({ uid: e.uid, fact, name, body });
    }
    const n = docs.length || 1;
    const idf = t => Math.log(1 + (n - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5));
    return { docs, idf, size: docs.length };
}

/**
 * Finds the place entries of the current era that the HUD's location line describes.
 * @param {ReturnType<typeof buildPlaceIndex>} places
 * @param {string} location The HUD's location line
 * @param {number} eraIdx
 * @param {Set<number>} [exclude] Entries already chosen
 * @param {Set<string>} [covered] Words of the line that a place found by name already accounts for
 * @param {(doc: object) => number} [around] Whether the line names what this place lies in: 2, or 1 when that is only a town
 * @returns {{uid: number, title: string, chars: number, coverage: number, words: string[]}[]} Best first
 */
export function matchLocation(places, location, eraIdx, exclude = new Set(), covered = new Set(), around = () => 0) {
    const words = [...new Set(tokenize(String(location).replace(/\b(bowling)[ -]alley/gi, '$1')))];
    if (words.length < 2 || eraIdx === undefined) return [];
    const total = words.reduce((sum, t) => sum + places.idf(t), 0) || 1;
    const out = [];
    for (const doc of places.docs) {
        if (exclude.has(doc.uid) || !has(doc.fact.def, eraIdx)) continue;
        let score = 0;
        const hits = [];
        let inName = 0;
        let fresh = 0;
        for (const t of words) {
            if (doc.name.has(t)) {
                score += places.idf(t);
                inName++;
                if (!covered.has(t)) fresh++;
                hits.push(t);
            } else if (doc.body.has(t)) {
                // A word only in the description counts for less than one in the entry's own names.
                score += places.idf(t) * 0.6;
                hits.push(t);
            }
        }
        // The line has to share two words with the entry's own names, and one of them has to be a word that no
        // place found by name already explains. Otherwise a neighbour of the right place would get in.
        if (inName < 2 || !fresh) continue;
        // And it has to be this place, not one like it: something of its own name, or the place it lies in.
        // A town around it is enough only for a page without a name of its own: "Musutafu, family apartment" is not the Midoriyas'.
        if (!hits.some(t => doc.name.has(t) && !ORDINARY_WORDS.has(t))) {
            const near = around(doc), named = [...doc.name].some(t => !ORDINARY_WORDS.has(t));
            // "Private homes and family visits" is no particular place and fits any of them.
            if (named ? near === 0 || (near === 1 && !hits.includes('hideout')) : near === 0 && !!doc.fact.parent) continue;
        }
        const coverage = score / total;
        if (coverage >= LOCATION_MIN_COVERAGE) out.push({ uid: doc.uid, title: doc.fact.comment, chars: doc.fact.chars, coverage, words: hits });
    }
    return out.sort((a, b) => b.coverage - a.coverage);
}

/**
 * Tells whether a lorebook is the world book this rule table was built from.
 * @param {ReturnType<typeof buildWorldIndex>} index
 * @param {{uid: number, comment: string}[]} entries
 */
export function isWorldBook(index, entries) {
    if (entries.length < 200) return false;
    let same = 0;
    for (const e of entries) if (index.byUid.get(e.uid)?.comment === e.comment) same++;
    return same >= entries.length * 0.6;
}
