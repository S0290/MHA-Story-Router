/**
 * MHA - Helper Bot Extension — rules stored on the entries themselves.
 *
 * A "slim" lorebook has no regex keys. Each entry the router manages carries its rule as plain data under
 * `extensions.mha_router`, for example:
 *
 *   characters:  { "book": "characters", "kind": "state", "names": ["Himiko Toga", "Toga"], "code": "TG07",
 *                  "eras": "MHA-18, MHA-FILM-02..MHA-FILM-03", "code_eras": "MHA-16..MHA-18", "group": "…" }
 *   world:       { "book": "world", "kind": "topic", "terms": ["Gunga Mountain Villa"], "eras": "MHA-16..MHA-18" }
 *
 * This module reads and writes that form and turns it into the same table shape the shipped rule tables use, so
 * characters.js and world.js work on either source.
 *
 * Pure logic, no SillyTavern or DOM dependencies.
 */

import { whatIfsOf } from './whatif.js';

/** Every era code, in story order. An era set is written against this list. */
export const ERAS = Object.freeze([
    ...Array.from({ length: 25 }, (_, i) => `MHA-${String(i).padStart(2, '0')}`),
    'MHA-FILM-01', 'MHA-FILM-02', 'MHA-FILM-03', 'MHA-FILM-04',
    ...Array.from({ length: 10 }, (_, i) => `MHA-VIG-${String(i).padStart(2, '0')}`),
    'MHA-VIG-FB-01', 'MHA-VIG-FB-02',
    // Years before all of that, a period each: the first brothers, the long reign, the Shimura house, the
    // Todoroki house, other early lives. See isPastPeriod in core.js.
    'MHA-VIG-FB-03', 'MHA-VIG-FB-04', 'MHA-VIG-FB-05', 'MHA-VIG-FB-06', 'MHA-VIG-FB-07',
]);
const ERA_INDEX = new Map(ERAS.map((era, i) => [era, i]));
const ALL = (1n << BigInt(ERAS.length)) - 1n;
const familyOf = era => era.replace(/\d+$/, '');

/**
 * Writes a set of eras as text: single codes and ranges, e.g. "MHA-01..MHA-11, MHA-16, MHA-FILM-01".
 * @param {bigint} mask Bit i set means ERAS[i] is in the set
 * @returns {string} "all" for every era, "" for none
 */
export function formatEras(mask) {
    if (mask === ALL) return 'all';
    const parts = [];
    let i = 0;
    while (i < ERAS.length) {
        if (((mask >> BigInt(i)) & 1n) === 0n) {
            i++;
            continue;
        }
        let j = i;
        while (j + 1 < ERAS.length && ((mask >> BigInt(j + 1)) & 1n) === 1n && familyOf(ERAS[j + 1]) === familyOf(ERAS[i])) j++;
        parts.push(j > i ? `${ERAS[i]}..${ERAS[j]}` : ERAS[i]);
        i = j + 1;
    }
    return parts.join(', ');
}

/**
 * Reads an era set written by {@link formatEras} or by hand.
 * @param {string|string[]|undefined} text
 * @returns {bigint}
 */
export function parseEras(text) {
    if (Array.isArray(text)) text = text.join(',');
    const clean = String(text ?? '').trim();
    if (!clean) return 0n;
    if (/^all$/i.test(clean)) return ALL;
    let mask = 0n;
    for (const part of clean.split(',')) {
        const [from, to] = part.split('..').map(x => x.trim().toUpperCase());
        const a = ERA_INDEX.get(from);
        const b = to === undefined ? a : ERA_INDEX.get(to);
        if (a === undefined || b === undefined) continue;
        for (let i = Math.min(a, b); i <= Math.max(a, b); i++) mask |= 1n << BigInt(i);
    }
    return mask;
}

const rule = entry => entry?.extensions?.mha_router;
/** Which book an entry belongs to. Pages for a what-if say `book: "whatif"`, which versions without what-ifs pass over. */
const bookOf = r => (r?.book === 'whatif' ? r.of : r?.book);

/** Every what-if a book's pages have something to say on (see whatif.js). */
function whatIfsIn(entries) {
    const ids = new Set();
    for (const e of entries) {
        const r = rule(e);
        if (!r) continue;
        const w = whatIfsOf(r);
        for (const id of [...(w?.when ?? []), ...(w?.unless ?? []), ...(w?.more ?? []).flatMap(x => x[0]), ...(Array.isArray(r.edits) ? r.edits.flatMap(x => [...Object.keys(x?.p ?? {}), ...Object.keys(x?.n ?? {})].flatMap(k => k.split('+'))) : [])]) ids.add(id.trim());
    }
    return [...ids].filter(Boolean);
}

/** True when a lorebook's entries carry router rules for the given book. */
export function hasEmbeddedRules(entries, book) {
    let found = 0;
    for (const e of entries) {
        if (rule(e)?.book === book && ++found >= 20) return true;
    }
    return false;
}

const CHARACTER_KINDS = { portrait: 'p', state: 's', mention: 'm', reference: 'r' };
const hex = text => parseEras(text).toString(16);
/** What a page's rule says about what-ifs, its periods as masks. */
const whatIfFact = r => {
    const w = whatIfsOf(r);
    return w?.more ? { ...w, more: w.more.map(([codes, eras]) => [codes, hex(eras)]) } : w;
};
const list = value => (Array.isArray(value) ? value.map(x => String(x).trim()).filter(Boolean) : []);

/**
 * Builds the characters rule table from a slim characters lorebook.
 * @param {object[]} entries Lorebook entries
 * @returns {object} Same shape as characters.facts.json
 */
export function charactersFactsFromEntries(entries) {
    const out = [];
    for (const e of entries) {
        const r = rule(e);
        if (bookOf(r) !== 'characters') continue;
        const fact = {
            u: e.uid,
            c: e.comment,
            k: CHARACTER_KINDS[r.kind] ?? 'p',
            n: list(r.names),
            o: Number(e.order ?? 0),
            s: String(e.content ?? '').length,
            e: hex(r.eras),
            p: hex(r.fallback_eras),
            x: hex(r.code_eras),
        };
        if (r.code) fact.d = String(r.code);
        if (r.group) fact.g = String(r.group);
        // How much of a portrait is facts added to it afterwards (see "Portraits written for several periods").
        if (Number(r.added) > 0) fact.a = Number(r.added);
        // Names of a kind ("High-End", "Nomu") that mean this one creature in the periods given (Hood in Fukuoka).
        const standsFor = (Array.isArray(r.stands_for) ? r.stands_for : []).map(x => ({ n: list(x?.names), e: hex(x?.eras) })).filter(x => x.n.length && x.e !== '0');
        if (standsFor.length) fact.f = standsFor;
        // The same where the place or the looks decide which one is meant ("the winged Nomu" in Hosu, "Nomu" in Garaki's laboratory).
        const whichOne = (Array.isArray(r.stands_for_if) ? r.stands_for_if : []).map(x => ({ n: list(x?.names), e: hex(x?.eras), p: list(x?.place), q: list(x?.not_place), l: list(x?.look), c: list(x?.called), w: list(x?.from), ...(x?.only === true ? { o: 1 } : {}), ...Object.fromEntries([['beside', 'b'], ['cast', 't'], ['spoken', 's'], ['kin', 'k']].filter(([key]) => x?.[key] === true).map(([, short]) => [short, 1])) })).filter(x => x.n.length && x.e !== '0');
        if (whichOne.length) fact.f2 = whichOne;
        // A short name that is this person only in the periods given ("Anna", "Slice" in one film).
        const knownAs = (Array.isArray(r.known_as) ? r.known_as : []).map(x => ({ n: list(x?.names), e: hex(x?.eras), ...(x?.instead === true ? { i: 1 } : {}) })).filter(x => x.n.length && x.e !== '0');
        if (knownAs.length) fact.k2 = knownAs;
        // Names that count in the periods given only: Kurogiri's portrait answers to "Oboro Shirakumo" once that is known.
        const nameEras = (Array.isArray(r.name_eras) ? r.name_eras : []).map(x => ({ n: list(x?.names), e: hex(x?.eras) })).filter(x => x.n.length && x.e !== '0');
        if (nameEras.length) fact.n2 = nameEras;
        // A state this story may bring about before its time in canon: from which periods on, by what, and after
        // which other state (Kirishima's Unbreakable, whenever he is driven past the limit of his Hardening).
        if (r.early && typeof r.early === 'object' && r.early.when) fact.y = { e: hex(r.early.eras), w: String(r.early.when), a: String(r.early.after ?? '') };
        // What canon does to this person for good, and in which period: everything written for them later takes it
        // for granted (see "turning points" in characters.js).
        const turns = (Array.isArray(r.turns) ? r.turns : []).map(x => ({ e: String(x?.era ?? ''), w: String(x?.what ?? '').trim(), c: list(x?.codes), ...(/^MHA-\d\d$/.test(String(x?.as ?? '')) ? { a: x.as } : {}), ...(x?.id ? { i: String(x.id) } : {}), ...(x?.dead === true ? { x: 1 } : {}) })).filter(x => /^MHA-\d\d$/.test(x.e) && x.w);
        if (turns.length) fact.t = turns;
        // What-ifs: a page that stays out or exists only while one is on, and its title and further periods then (see whatif.js).
        const wi = whatIfFact(r);
        if (wi) fact.wi = wi;
        // "m" or "f": which words mean this person, for a story in which they are a girl or a boy (see recast.js).
        if (r.sex === 'm' || r.sex === 'f') fact.q = r.sex;
        out.push(fact);
    }
    return { version: 1, source: 'rules stored on the entries', eras: [...ERAS], groups: {}, whatIfs: whatIfsIn(entries), entries: out };
}

/**
 * Builds the world rule table from a slim world lorebook.
 * @param {object[]} entries Lorebook entries
 * @returns {object} Same shape as world.facts.json
 */
export function worldFactsFromEntries(entries) {
    const out = [];
    for (const e of entries) {
        const r = rule(e);
        if (bookOf(r) !== 'world') continue;
        const fact = {
            u: e.uid,
            c: e.comment,
            s: String(r.section ?? e.extensions?.mha_atlas?.section ?? ''),
            o: Number(e.order ?? 0),
            z: String(e.content ?? '').length,
            k: r.kind === 'situation' ? 's' : r.kind === 'rule' ? 'r' : 't',
            e: hex(r.eras),
            p: '0',
        };
        if (fact.k === 't') {
            fact.n = list(r.terms);
            // Pages on everyday things (a flat, a shift, a clinic): nobody names their subject in a scene, so they
            // carry signs like the rule cards do, beside their terms. "calm" ones wait while there is a fight, "near" ones (one
            // particular situation) go before the broad ones.
            if (r.cues || r.strong || r.places) {
                fact.q = list(r.cues);
                fact.m = Number(r.min ?? 3);
                fact.qs = list(r.strong);
                // Signs looked for in the HUD's place line only ("supermarket", "clinic"); one is enough.
                if (r.places) fact.qp = list(r.places);
                if (r.calm) fact.cm = true;
                if (r.near) fact.nr = true;
                if (r.but) fact.qn = list(r.but);
                if (r.needs) fact.qe = list(r.needs);
                // Signs that only help along ("sleeves", "jacket"): one of the others has to be among them.
                if (r.side) fact.qw = list(r.side);
            }
        }
        // Moment notes: the story chapter the note belongs to, per era, so the chapter guard can hold it back.
        if (fact.k === 's' && r.chapters && typeof r.chapters === 'object') fact.ch = r.chapters;
        // Rule cards: the signs of the situation they are about, and how many of them have to be present.
        if (fact.k === 'r') {
            fact.q = list(r.cues);
            fact.m = Number(r.min ?? 3);
            // Signs that settle it alone, and the pool the card is counted in ("theory" for background cards).
            if (r.strong) fact.qs = list(r.strong);
            if (r.pool) fact.g = String(r.pool);
            // The card that says there is a fight.
            if (r.loud) fact.ld = true;
        }
        if (r.owner) fact.w = list(Array.isArray(r.owner) ? r.owner : [r.owner]);
        // Tiered places: zoom level, the place this one lies inside, and whether its name needs that parent.
        if (r.tier) fact.t = Number(r.tier);
        if (r.parent) fact.a = String(r.parent);
        if (r.scoped) fact.sc = true;
        if (r.scoped_terms) fact.st = list(r.scoped_terms);
        const wi = whatIfFact(r);
        if (wi) fact.wi = wi;
        out.push(fact);
    }
    return { version: 1, source: 'rules stored on the entries', eras: [...ERAS], entries: out };
}
