/**
 * MHA - Helper Bot Extension — characters lorebook.
 *
 * The characters book decides everything with regex keys: which era a portrait belongs to, which progression
 * state applies, whether the person is named. `characters.facts.json` holds those same rules as plain data,
 * extracted once by running each entry's own keys against synthetic scenes. This module applies them:
 *
 *   - someone in the scene (in the bot's Cast line, named in the player's newest message, or tracked with a
 *     state code and named in the bot's latest reply) gets the portraits meant for the current era and exactly
 *     one progression state;
 *   - someone only talked about gets their short "when mentioned" entry, if they have one;
 *   - everyone else gets nothing.
 *
 * Pure logic, no SillyTavern or DOM dependencies.
 */

export const CHARACTER_DEFAULTS = Object.freeze({
    routeCharacters: true,
    // Upper limits on people per turn. 0 means no limit: everyone in the scene gets their entries, and everyone
    // only talked about gets their short one. A class of twenty in one room is twenty people.
    maxPeople: 0,
    namedCountsAsPresent: true,
    mentionEntries: true,
    // A scene tracker in the bot's replies (see readTracker in core.js) places people the Cast line leaves out.
    // With this on they count as present and get their entries.
    trackerPresence: true,
    maxMentions: 0,
    // State menu: the bot is shown the states each person in the scene can move to, so it can advance them.
    stateMenu: true,
    stateMenuPeople: 4,
    stateMenuOptions: 5,
    // Dossiers: a person's page plus their whole history, later events included. 'request' sends one when the
    // player asks for it (or with /mha-dossier) and for people in the scene once the story is over (MHA-23 and
    // MHA-24); 'always' sends it for everyone in the scene who has one; 'off' never sends any.
    dossiers: 'request',
});

const norm = name => String(name ?? '').toLowerCase().replace(/[.’'`]/g, '').replace(/\s+/g, ' ').trim();
const escapeRegex = s => s.replace(/[/\-\\^$*+?.()|[\]{}]/g, '\\$&');
/** Lower-cased, punctuation-free form of a name, used wherever two spellings have to be compared. */
export const normalizeName = norm;

/** Ordinary words that also appear as a name or alias; never treated as a mention on their own. */
const NOT_A_MENTION = new Set(['all', 'one', 'the', 'man', 'kid', 'boy', 'girl', 'big', 'sis', 'second', 'third', 'first',
    'doctor', 'native', 'manual', 'gentle', 'father', 'mother', 'chief', 'principal', 'leader', 'boss', 'master', 'king', 'child']);

/**
 * @param {object} facts Parsed characters.facts.json
 */
export function buildCharacterIndex(facts) {
    const eraIndex = new Map(facts.eras.map((era, i) => [era, i]));
    const entries = facts.entries.map(f => ({
        uid: f.u,
        comment: f.c,
        kind: f.k,
        code: f.d ?? null,
        group: f.g ?? '',
        order: f.o,
        chars: f.s,
        def: BigInt('0x' + f.e),
        prim: BigInt('0x' + f.p),
        expl: BigInt('0x' + f.x),
        names: [...f.n],
    }));

    // Everyone in a progression group is the same person: share the names, and borrow the aliases of any
    // portrait that carries the same full name ("Izuku Midoriya" → also "Deku").
    const fullNameOwners = new Map();
    for (const e of entries) {
        for (const n of e.names) {
            if (!n.includes(' ')) continue;
            const key = norm(n);
            if (!fullNameOwners.has(key)) fullNameOwners.set(key, new Set());
            fullNameOwners.get(key).add(e);
        }
    }
    for (const [group, names] of Object.entries(facts.groups ?? {})) {
        const all = new Map(names.map(n => [norm(n), n]));
        for (const n of names) {
            if (!n.includes(' ')) continue;
            for (const other of fullNameOwners.get(norm(n)) ?? []) {
                if (other.kind === 'r') continue;
                for (const alias of other.names) if (!all.has(norm(alias))) all.set(norm(alias), alias);
            }
        }
        const merged = [...all.values()];
        for (const e of entries) if (e.group === group && e.kind !== 'r') e.names = merged;
    }

    const byName = new Map();
    const byUid = new Map();
    const routable = new Set();
    for (const e of entries) {
        byUid.set(e.uid, e);
        if (e.kind === 'r') continue;
        // Entries with no usable rule at all stay on their own keys.
        if (e.kind !== 's' && e.def === 0n && e.prim === 0n) continue;
        routable.add(e.uid);
        for (const n of e.names) {
            const key = norm(n);
            if (!key) continue;
            if (!byName.has(key)) byName.set(key, []);
            byName.get(key).push(e);
        }
    }

    // One regex that finds any known name in running text. Single words must be capitalised as written, so that
    // "twice" the adverb is not Twice the villain.
    const single = [];
    const multi = [];
    for (const key of byName.keys()) {
        const sample = byName.get(key)[0].names.find(n => norm(n) === key) ?? key;
        if (!/^[\x20-\x7e]+$/.test(sample)) continue;
        if (sample.includes(' ') || sample.includes('-')) multi.push(sample);
        else if (sample.length >= 3 && !NOT_A_MENTION.has(key) && /^[A-Z]/.test(sample)) single.push(sample);
    }
    const byLength = (a, b) => b.length - a.length;
    const mentionMulti = multi.length ? new RegExp(`(?<![A-Za-z])(?:${multi.sort(byLength).map(escapeRegex).join('|')})(?![A-Za-z])`, 'gi') : null;
    const mentionSingle = single.length ? new RegExp(`(?<![A-Za-z])(?:${single.sort(byLength).map(escapeRegex).join('|')})(?![A-Za-z])`, 'g') : null;

    // Dossiers ("… — complete historical dossier" and the like) are never chosen by era: they tell a person's whole
    // story. Each answers to every name its person goes by, and knows the page it repeats word for word.
    const dossiers = new Map();
    const byComment = new Map(entries.map(e => [e.comment, e]));
    // For a few people the standalone page is a different, shorter text: it stays beside the dossier
    // (listed by tools/dossier-pages.mjs).
    const keepsPage = new Set(facts.dossierKeepsPage ?? []);
    for (const e of entries) {
        if (e.kind !== 'r' || !/\bdossier$/i.test(e.comment)) continue;
        const person = e.comment.split(' — ')[0].trim();
        e.person = person;
        e.replaces = keepsPage.has(e.uid) ? null : byComment.get(`${person} — standalone character`)?.uid ?? null;
        const names = new Set([person, ...e.names]);
        for (const n of [...names]) for (const other of byName.get(norm(n)) ?? []) for (const alias of other.names) names.add(alias);
        for (const n of names) {
            const key = norm(n);
            if (key && !dossiers.has(key)) dossiers.set(key, e);
        }
    }

    return { eras: facts.eras, eraIndex, entries, byName, byUid, routable, dossiers, mentionMulti, mentionSingle, size: entries.length };
}

/**
 * A dossier takes the place of its person's standalone page because it repeats that page word for word. For a few
 * people the page is a different, shorter text; those dossiers are listed here so that the page stays beside them.
 * @param {{uid: number, comment: string, content: string}[]} entries The characters lorebook's entries
 * @returns {number[]} uids of the dossiers that do not repeat their page (fewer than four fifths of its sentences)
 */
export function dossierPagesToKeep(entries) {
    const byTitle = new Map(entries.map(e => [e.comment, e]));
    const sentences = text => String(text ?? '').split(/\n+/).flatMap(l => l.split(/(?<=[.!?])\s+/)).map(s => s.trim()).filter(s => s.length > 30);
    const keep = [];
    for (const dossier of entries) {
        const m = /^(.*?) — .*\bdossier$/i.exec(String(dossier.comment ?? ''));
        const page = m ? byTitle.get(`${m[1].trim()} — standalone character`) : null;
        if (!page) continue;
        const inDossier = new Set(sentences(dossier.content));
        const own = sentences(page.content);
        if (!own.length || own.filter(s => inDossier.has(s)).length / own.length < 0.8) keep.push(dossier.uid);
    }
    return keep.sort((a, b) => a - b);
}

/** The dossier of the person one of these names belongs to, or null. */
export function findDossier(index, names) {
    for (const n of [names].flat()) {
        const d = index.dossiers?.get(norm(n));
        if (d) return d;
    }
    return null;
}

// How a player asks for a dossier. As in the original book, the request has to open the message, so that a line of
// story which happens to say "her full history" does not pull one in:
//   "Show me the full dossier on Backdraft."      "(OOC: Mirko's complete history, please)"
const ASK_LEAD = String.raw`^[\s*"“(]*(?:OOC[:\s-]*)?(?:(?:please|can you|could you|i(?:'|’| woul)?d like(?: to)?)[\s,]+)*(?:(?:open|show|give|read|display|consult|request|pull up|look up|tell me|get)\s+)?(?:me\s+)?(?:(?:the|a)\s+)?`;
const ASK_ADJ = String.raw`(?:full|complete|unabridged|retrospective|spoiler[- ]inclusive)`;
const ASK_NOUN = String.raw`(?:character\s+)?(?:biograph(?:y|ies)|dossier|career record|profile|history)`;
const ASK_AFTER = new RegExp(`${ASK_LEAD}${ASK_ADJ}\\s+${ASK_NOUN}\\s+(?:on|for|of|about)\\s+([^\\n.!?;]{2,80})`, 'i');
const ASK_BEFORE = new RegExp(`${ASK_LEAD}([^\\n.!?;]{2,60}?)(?:['’]s|s['’])\\s+${ASK_ADJ}\\s+${ASK_NOUN}`, 'i');

/**
 * Names of the people whose dossier a message asks for. A name is returned even when that person has no dossier,
 * so that the caller can say so.
 */
export function findDossierRequests(index, text) {
    const t = String(text ?? '');
    const known = s => index.dossiers?.has(norm(s)) || index.byName.has(norm(s));
    const tidy = s => String(s).replace(/^(?:the\s+)?(?:(?:pro\s+)?hero\s+)?/i, '').replace(/[\s)"”*,]+$/, '').replace(/['’]s$/i, '').trim();
    // The name has to stand right where the request names its subject, as the original keys required:
    // "… dossier on Mirko …" and "Mirko's full dossier", not "I read Mirko's full profile in a magazine".
    const after = ASK_AFTER.exec(t)?.[1];
    if (after) {
        const words = after.trim().split(/\s+/);
        for (let n = Math.min(6, words.length); n >= 1; n--) {
            const candidate = tidy(words.slice(0, n).join(' '));
            if (candidate && known(candidate)) return [candidate];
        }
        // Nobody the book knows: say so, unless the rest of the sentence was clearly not a name.
        const whole = tidy(after.replace(/[\s,]+please\b.*$/i, ''));
        return whole && whole.split(/\s+/).length <= 4 ? [whole] : [];
    }
    const before = ASK_BEFORE.exec(t)?.[1];
    if (before) {
        const candidate = tidy(before);
        if (candidate && known(candidate)) return [candidate];
    }
    return [];
}

/** Names of known characters that appear in a piece of text, in order of first appearance. */
export function findMentions(index, text) {
    const found = [];
    const seen = new Set();
    const collect = re => {
        if (!re || !text) return;
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(text)) !== null) {
            const key = norm(m[0]);
            if (!seen.has(key) && index.byName.has(key)) {
                seen.add(key);
                found.push({ name: m[0], at: m.index });
            }
        }
    };
    collect(index.mentionMulti);
    collect(index.mentionSingle);
    return found.sort((a, b) => a.at - b.at).map(x => x.name);
}

const has = (mask, i) => ((mask >> BigInt(i)) & 1n) === 1n;
const byPriority = (a, b) => b.order - a.order || a.uid - b.uid;

/** The number in a state code ("ER04" → 4), which is the order the states come in. */
const codeNumber = code => Number(/\d+/.exec(String(code))?.[0] ?? 0);

/** A state entry's title without the person and the code: "Eri — ER04 — Learning that…" → "Learning that…". */
function stateTitle(entry) {
    const m = /[—-]\s*[A-Z]{1,4}\d{2}[A-Z]{0,5}\s*[—-]\s*(.+)$/.exec(entry.comment);
    return (m ? m[1] : String(entry.comment).split(/\s+[—-]\s+/).pop()).trim();
}

/**
 * Writes the state menu the bot is shown.
 * @param {{label: string, options: {code: string, title: string, current: boolean}[]}[]} menu
 * @param {string|null} era
 * @returns {string} Empty when nobody in the scene has a state to move to
 */
export function formatStateMenu(menu, era) {
    if (!menu?.length) return '';
    const lines = [
        `[Character states for ${era}. This is routing data for you, not story text: never show or mention it.`,
        'In the MHA_CURRENT comment, write Name=CODE for each person below. Keep the code marked (now) until what happens in the story moves that person on, then use the later code that fits. Where none is marked, choose the one that fits the story so far. The codes are in order: never skip ahead of the story.',
    ];
    for (const person of menu) lines.push(`${person.label}: ${person.options.map(o => `${o.code} ${o.title}${o.current ? ' (now)' : ''}`).join(' · ')}`);
    return `${lines.join('\n')}]`;
}

function nearestEra(mask, eraIdx, total) {
    let best = Infinity;
    for (let i = 0; i < total; i++) if (has(mask, i)) best = Math.min(best, Math.abs(i - eraIdx));
    return best;
}

/**
 * Chooses the character entries for this turn.
 * @param {ReturnType<typeof buildCharacterIndex>} index
 * @param {{era: string|null, cast: string[], assignments: {names: string[], code: string}[], userText: string, botText: string, recentText: string}} state
 * @param {Partial<typeof CHARACTER_DEFAULTS>} [settings]
 */
export function selectCharacters(index, state, settings = {}) {
    const cfg = { ...CHARACTER_DEFAULTS, ...settings };
    const eraIdx = state.era ? index.eraIndex.get(state.era) : undefined;
    const result = { active: eraIdx !== undefined, era: state.era, people: [], picks: [], unknown: [], stateMenu: [], stateMenuText: '' };
    // Without a known era the book keeps its own keys, so setup pages and start commands behave as before.
    if (eraIdx === undefined) return result;

    const picked = new Map();
    const pick = (entry, person, reason) => {
        if (!picked.has(entry.uid)) picked.set(entry.uid, { uid: entry.uid, title: entry.comment, chars: entry.chars, person, reason, kind: entry.kind });
    };
    const entriesFor = names => {
        const set = new Set();
        for (const n of names) for (const e of index.byName.get(norm(n)) ?? []) set.add(e);
        return [...set];
    };

    // ---- who is in the scene -----------------------------------------------------------------------------------
    /** @type {{label: string, names: string[], source: string, code: string|null}[]} */
    const present = [];
    const claimed = new Set();
    const addPerson = (label, source) => {
        const names = String(label).replace(/\([^)]*\)/g, ' ').split(/\s*\/\s*/).map(x => x.trim()).filter(Boolean);
        if (!names.length || names.some(n => claimed.has(norm(n)))) return;
        // Claim every spelling this person goes by, so "Tomura" later is not taken for someone new.
        const aliases = new Set(names.map(norm));
        for (const e of entriesFor(names)) for (const n of e.names) aliases.add(norm(n));
        for (const a of aliases) claimed.add(a);
        const code = (state.assignments ?? []).find(a => a.names.some(x => aliases.has(norm(x))))?.code ?? null;
        present.push({ label: names.join(' / '), names, source, code });
    };
    // ---- dossiers asked for ---------------------------------------------------------------------------------------
    // A dossier is a person's page plus their whole history. It is sent when the player asks for it, and for
    // people in the scene once the story is over (or always, if set so). Whoever is asked about comes first, so
    // that a limit on people per turn does not drop them.
    const dossierMode = ['off', 'request', 'always'].includes(cfg.dossiers) ? cfg.dossiers : CHARACTER_DEFAULTS.dossiers;
    const storyOver = /^MHA-2[34]$/.test(String(state.era));
    const askedUids = new Set();
    result.dossiers = [];
    result.dossierMisses = [];
    if (dossierMode !== 'off') {
        const asked = [...(state.dossierRequests ?? []), ...findDossierRequests(index, state.userText ?? '')];
        for (const name of asked) {
            const dossier = findDossier(index, name);
            if (!dossier) {
                if (!result.dossierMisses.includes(name)) result.dossierMisses.push(name);
                continue;
            }
            askedUids.add(dossier.uid);
            addPerson([dossier.person, ...dossier.names].find(n => index.byName.has(norm(n))) ?? dossier.person, 'dossier asked for');
        }
    }

    for (const name of state.cast ?? []) addPerson(name, 'in the Cast line');
    if (cfg.namedCountsAsPresent) for (const name of findMentions(index, state.userText ?? '')) addPerson(name, 'named in your message');
    // The bot keeps state codes for people it is tracking. A tracked person who also appears in its latest
    // reply is in the scene even when the Cast line (kept short by the card) leaves them out.
    const inLatestReply = new Set(findMentions(index, state.botText ?? '').map(norm));
    for (const a of state.assignments ?? []) {
        const aliases = new Set(a.names.map(norm));
        for (const e of entriesFor(a.names)) for (const n of e.names) aliases.add(norm(n));
        if ([...aliases].some(n => inLatestReply.has(n))) addPerson(a.names.join(' / '), 'tracked by the bot and in its latest reply');
    }
    // A scene tracker lists everyone physically there, where the Cast line stops at about six. They come after the
    // people above, so a limit on people per turn keeps the Cast first.
    if (cfg.trackerPresence) for (const name of state.trackerPresent ?? []) addPerson(name, 'placed in the scene by the tracker');

    let counted = 0;
    const presentUids = new Set();
    for (const person of present) {
        const all = entriesFor(person.names);
        if (!all.length) {
            result.unknown.push(person.label);
            continue;
        }
        if (cfg.maxPeople > 0 && counted >= cfg.maxPeople) {
            result.people.push({ label: person.label, source: person.source, skipped: 'over the people-per-turn limit', entries: [] });
            continue;
        }
        counted++;
        const before = picked.size;

        // Portraits: the ones written for this era. If the keys never fire for this era, fall back to the
        // portrait whose own era list includes it, then to the nearest period.
        const portraits = all.filter(e => e.kind === 'p');
        const live = portraits.filter(e => has(e.def, eraIdx));
        if (live.length) {
            for (const e of live.sort(byPriority)) pick(e, person.label, 'portrait for this era');
        } else {
            const byOwnEra = portraits.filter(e => has(e.prim, eraIdx)).sort((a, b) => byPriority(a, b) || b.chars - a.chars);
            if (byOwnEra.length) {
                pick(byOwnEra[0], person.label, 'portrait for this era (its own keys never fire)');
            } else if (portraits.length) {
                // An earlier period is preferred: a later one describes the person as they have not become yet.
                const earlier = e => { for (let i = eraIdx - 1; i >= 0; i--) if (has(e.def | e.prim, i)) return eraIdx - i; return null; };
                const past = portraits.filter(e => earlier(e) !== null).sort((a, b) => earlier(a) - earlier(b) || byPriority(a, b))[0];
                if (past) {
                    pick(past, person.label, 'last earlier period (no portrait for this era)');
                } else {
                    const nearest = [...portraits].sort((a, b) =>
                        nearestEra(a.def | a.prim, eraIdx, index.eras.length) - nearestEra(b.def | b.prim, eraIdx, index.eras.length) || byPriority(a, b))[0];
                    pick(nearest, person.label, 'nearest later period (nothing earlier exists)');
                }
            }
        }

        // Progression state: the code the bot assigned wins; otherwise the default for this era. One per person.
        const states = all.filter(e => e.kind === 's');
        let chosen = null;
        let why = '';
        if (person.code) {
            const coded = states.filter(e => e.code === person.code);
            chosen = coded.filter(e => has(e.expl, eraIdx)).sort(byPriority)[0]
                ?? coded.filter(e => has(e.prim | e.def, eraIdx)).sort(byPriority)[0]
                ?? coded.sort(byPriority)[0] ?? null;
            if (chosen) why = `state ${person.code} (assigned by the bot)`;
        }
        if (!chosen) {
            const defaults = states.filter(e => has(e.def, eraIdx)).sort(byPriority);
            if (defaults.length) {
                chosen = defaults[0];
                why = `state ${chosen.code} (default for this era)`;
            }
        }
        if (chosen) {
            // A progression group yields one entry: the state replaces that group's short period notes.
            if (chosen.group) {
                for (const [uid, p] of picked) {
                    if (p.person === person.label && p.kind === 'p' && index.byUid.get(uid).group === chosen.group) picked.delete(uid);
                }
            }
            pick(chosen, person.label, why);
        }

        // What the bot could move this person on to: the states usable in this era, in the book's order, from
        // the current one. Shown to the bot so that it can advance people other than the one it is watching.
        if (cfg.stateMenu && result.stateMenu.length < cfg.stateMenuPeople) {
            const byCode = new Map();
            const usable = states.filter(e => e.code && has(e.expl | e.def | e.prim, eraIdx))
                .sort((a, b) => Number(has(b.expl, eraIdx)) - Number(has(a.expl, eraIdx)) || byPriority(a, b));
            for (const e of usable) if (!byCode.has(e.code)) byCode.set(e.code, e);
            if (chosen?.code && !byCode.has(chosen.code)) byCode.set(chosen.code, chosen);
            const ordered = [...byCode.values()].sort((a, b) => codeNumber(a.code) - codeNumber(b.code) || a.code.localeCompare(b.code));
            const from = chosen ? Math.max(0, ordered.findIndex(e => e.code === chosen.code)) : 0;
            const options = ordered.slice(from, from + Math.max(2, cfg.stateMenuOptions));
            if (options.length > 1) {
                result.stateMenu.push({
                    label: person.label,
                    current: chosen?.code ?? null,
                    options: options.map(e => ({ code: e.code, title: stateTitle(e), current: e.code === chosen?.code })),
                });
            }
        }

        // Someone present with nothing else still gets their short entry rather than nothing.
        if (picked.size === before) {
            const brief = all.filter(e => e.kind === 'm').sort(byPriority)[0];
            if (brief) pick(brief, person.label, 'short entry (no full portrait exists)');
        }
        // The dossier, where one is due. It repeats the standalone page word for word, so it takes that page's place.
        if (dossierMode !== 'off') {
            const dossier = findDossier(index, [...person.names, ...all.flatMap(e => e.names)]);
            const why = !dossier ? '' : askedUids.has(dossier.uid) ? 'dossier (asked for)'
                : dossierMode === 'always' ? 'dossier (always on)'
                : storyOver ? 'dossier (the story is over)' : '';
            if (why && !picked.has(dossier.uid)) {
                if (dossier.replaces !== null) picked.delete(dossier.replaces);
                pick(dossier, person.label, why);
                result.dossiers.push({ uid: dossier.uid, label: person.label, chars: dossier.chars, asked: askedUids.has(dossier.uid) });
            }
        }
        for (const e of all) presentUids.add(e.uid);
        result.people.push({ label: person.label, source: person.source, code: person.code, entries: [...picked.values()].slice(before).map(p => p.uid) });
    }

    // ---- who is only talked about ---------------------------------------------------------------------------------
    if (cfg.mentionEntries) {
        let mentions = 0;
        for (const name of findMentions(index, state.recentText ?? '')) {
            if (cfg.maxMentions > 0 && mentions >= cfg.maxMentions) break;
            if (claimed.has(norm(name))) continue;
            claimed.add(norm(name));
            const brief = entriesFor([name]).filter(e => e.kind === 'm' && !presentUids.has(e.uid) && has(e.def | e.prim, eraIdx)).sort(byPriority)[0];
            if (!brief || picked.has(brief.uid)) continue;
            mentions++;
            pick(brief, name, 'only mentioned');
        }
    }

    result.picks = [...picked.values()];
    result.stateMenuText = formatStateMenu(result.stateMenu, state.era);
    // Everyone who got a full entry, with every spelling of their name, so the world book can bring their
    // Quirks along. Cast order is kept.
    // Two answers to "who is here", for telling whether a loaded story scene takes place elsewhere. Physically
    // there: the Cast line and whoever a scene tracker places, under every name they go by. Around: those plus
    // everyone counted as present above and everyone the bot's latest reply names, for a chat with no tracker,
    // where the Cast line alone (about six names) cannot rule anyone out.
    const everyName = label => {
        const names = String(label).replace(/\([^)]*\)/g, ' ').split(/\s*\/\s*/).map(x => x.trim()).filter(Boolean);
        const all = new Set(names.map(norm));
        for (const e of entriesFor(names)) for (const n of e.names) all.add(norm(n));
        return all;
    };
    const physical = new Set();
    for (const name of [...(state.cast ?? []), ...(state.trackerSeen ?? state.trackerPresent ?? [])]) for (const a of everyName(name)) physical.add(a);
    const around = new Set([...claimed, ...physical]);
    for (const name of inLatestReply) for (const a of everyName(name)) around.add(a);
    result.physical = [...physical];
    result.around = [...around];
    result.presentPeople = result.people.filter(p => p.entries?.length).map(p => ({
        label: p.label,
        aliases: [...new Set(p.entries.flatMap(uid => index.byUid.get(uid).names.map(norm)))],
    }));
    return result;
}

/**
 * Tells whether a lorebook is the characters book this rule table was built from.
 * @param {ReturnType<typeof buildCharacterIndex>} index
 * @param {{uid: number, comment: string}[]} entries
 * @returns {boolean}
 */
export function isCharactersBook(index, entries) {
    if (entries.length < 200) return false;
    let same = 0;
    for (const e of entries) if (index.byUid.get(e.uid)?.comment === e.comment) same++;
    return same >= entries.length * 0.6;
}
