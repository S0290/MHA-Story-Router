/**
 * MHA Story Router — world lorebook.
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

export const WORLD_DEFAULTS = Object.freeze({
    routeWorld: true,
    maxWorld: 10,
    maxQuirks: 4,
    maxSituations: 2,
});

const norm = term => String(term ?? '').toLowerCase().replace(/[’`]/g, '\'').replace(/\s+/g, ' ').trim();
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
 * @param {object} facts Parsed world.facts.json
 */
export function buildWorldIndex(facts) {
    const eraIndex = new Map(facts.eras.map((era, i) => [era, i]));
    const entries = facts.entries.map(f => ({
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
    }));
    const byUid = new Map(entries.map(e => [e.uid, e]));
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
        const sample = list[0].terms.find(t => norm(t) === key) ?? key;
        if (!/^[\x20-\x7e]+$/.test(sample)) continue;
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
    return { eras: facts.eras, eraIndex, entries, byUid, byTerm, byOwner, strictTerms: wrap(strict, 'g'), looseTerms: wrap(loose, 'gi'), size: entries.length };
}

function countTerms(index, text, into, source) {
    if (!text) return;
    const clean = String(text).replace(/[’`]/g, '\'');
    for (const re of [index.strictTerms, index.looseTerms]) {
        if (!re) continue;
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(clean)) !== null) {
            const key = norm(m[0]);
            if (!index.byTerm.has(key)) continue;
            if (!into.has(key)) into.set(key, {});
            const seen = into.get(key);
            seen[source] = (seen[source] ?? 0) + 1;
        }
    }
}

/**
 * Chooses the topic entries for this turn.
 * @param {ReturnType<typeof buildWorldIndex>} index
 * @param {{era: string|null, location: string, userText: string, botText: string, recentText: string}} state
 * @param {Partial<typeof WORLD_DEFAULTS>} [settings]
 * @param {{presentPeople?: {label: string, aliases: string[]}[]}} [extra] The people in the scene with every
 *   normalised spelling of their names, so their Quirks come along
 */
export function selectWorld(index, state, settings = {}, extra = {}) {
    const cfg = { ...WORLD_DEFAULTS, ...settings };
    const eraIdx = state.era ? index.eraIndex.get(state.era) : undefined;
    const result = { active: eraIdx !== undefined, era: state.era, picks: [] };
    if (eraIdx === undefined) return result;

    const seen = new Map();
    countTerms(index, state.location, seen, 'location');
    countTerms(index, state.userText, seen, 'user');
    countTerms(index, state.botText, seen, 'reply');
    countTerms(index, state.recentText, seen, 'recent');

    const scored = new Map();
    // Someone in the scene brings their Quirk with them: one entry per person, the one written most narrowly
    // for this era.
    // The Cast line lists the most relevant people first, so the limit keeps theirs.
    let quirks = 0;
    for (const person of extra.presentPeople ?? []) {
        if (quirks >= cfg.maxQuirks) break;
        let best = null;
        for (const alias of person.aliases) {
            for (const e of index.byOwner.get(alias) ?? []) {
                if (!has(e.def, eraIdx) || scored.has(e.uid)) continue;
                if (!best || width(e.def) < width(best.def) || (width(e.def) === width(best.def) && e.order > best.order)) best = e;
            }
        }
        if (!best) continue;
        quirks++;
        scored.set(best.uid, { entry: best, score: 2.2, term: person.label, reason: 'Quirk of someone in the scene' });
    }
    for (const [term, where] of seen) {
        const source = SOURCES.find(s => where[s.key]);
        const total = Object.values(where).reduce((a, b) => a + b, 0);
        const score = source.weight + Math.min(1, (total - 1) * 0.25);
        const candidates = index.byTerm.get(term);
        let valid = candidates.filter(e => has(e.def, eraIdx));
        let note = '';
        // A place the HUD says the scene is in always gets an entry: the nearest period if none fits this era.
        if (!valid.length && where.location) {
            const nearest = [...candidates].sort((a, b) => distance(a.def, eraIdx, index.eras.length) - distance(b.def, eraIdx, index.eras.length) || b.order - a.order)[0];
            if (nearest) {
                valid = [nearest];
                note = ' (nearest period)';
            }
        }
        // Several period variants can share a term; the two highest in the book's own order are enough.
        for (const e of valid.sort((a, b) => b.order - a.order || a.uid - b.uid).slice(0, 2)) {
            const previous = scored.get(e.uid);
            if (!previous || previous.score < score) scored.set(e.uid, { entry: e, score, term, reason: source.label + note });
        }
    }

    result.picks = [...scored.values()]
        .sort((a, b) => b.score - a.score || b.entry.order - a.entry.order || a.entry.uid - b.entry.uid)
        .slice(0, Math.max(0, cfg.maxWorld))
        .map(x => ({ uid: x.entry.uid, title: x.entry.comment, chars: x.entry.chars, section: x.entry.section, term: x.term, reason: x.reason, score: x.score }));
    return result;
}

function width(mask) {
    let n = 0;
    for (let m = mask; m > 0n; m >>= 1n) if (m & 1n) n++;
    return n;
}

function distance(mask, eraIdx, total) {
    let best = Infinity;
    for (let i = 0; i < total; i++) if (has(mask, i)) best = Math.min(best, Math.abs(i - eraIdx));
    return best;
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
