/**
 * MHA Story Router — selection core.
 *
 * Pure logic with no SillyTavern, DOM or network dependencies, so it can be unit-tested in Node.
 *
 * The story lorebook marks every entry with `extensions.mha_story` ({ id, era, kind, dossier: { chapter, title,
 * position, opens } }). This module reads the current era and scene from the bot's World State HUD and routing
 * comment, then ranks that era's entries against the recent conversation and picks the few that describe what is
 * happening now.
 */

export const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    maxScenes: 5,
    sensitivity: 'high',
    readDepth: 4,
    neighbourEras: true,
    lookahead: 0,
    maxSceneChars: 9000,
    notify: false,
});

/** Thresholds a scene has to clear before it is injected. */
export const SENSITIVITY = Object.freeze({
    strict: { minScore: 35, minCoverage: 0.42, minNames: 3, minAnchors: 0.75, relative: 0.60, lineCoverage: 0.85, lineNames: 2 },
    balanced: { minScore: 20, minCoverage: 0.30, minNames: 2, minAnchors: 0.55, relative: 0.45, lineCoverage: 0.70, lineNames: 2 },
    // The default. The loosest thresholds that still injected nothing on the off-canon turns of the test chats.
    high: { minScore: 12, minCoverage: 0.22, minNames: 2, minAnchors: 0.55, relative: 0.40, lineCoverage: 0.60, lineNames: 1 },
    loose: { minScore: 10, minCoverage: 0.20, minNames: 1, minAnchors: 0.40, relative: 0.35, lineCoverage: 0.55, lineNames: 1 },
});

/** Scenes from the same chapter as the best match are preferred, so the picks describe one coherent situation. */
const SAME_CHAPTER_BONUS = 1.2;

/** How far a neighbouring era's scene must outscore the labelled era's best before it is used. */
const NEIGHBOUR_MARGIN = 1.15;

/** How much a scene's score rises when it contains the HUD's own description of the moment. */
const LINE_BOOST = 1.0;

// ---------------------------------------------------------------------------------------------------------------
// Text handling
// ---------------------------------------------------------------------------------------------------------------

/** Multi-word names collapsed into one token so that "All Might" does not vanish as two stop words. */
const PHRASES = [
    [/\ball[\s-]+for[\s-]+one\b/g, ' allforone '],
    [/\bone[\s-]+for[\s-]+all\b/g, ' oneforall '],
    [/\ball[\s-]+might\b/g, ' allmight '],
    [/\beraser[\s-]*head\b/g, ' aizawa '],
    [/\bpresent[\s-]+mic\b/g, ' presentmic '],
    [/\bbest[\s-]+jeanist\b/g, ' jeanist '],
    [/\bgang[\s-]+orca\b/g, ' gangorca '],
    [/\brecovery[\s-]+girl\b/g, ' recoverygirl '],
    [/\b(?:mt\.?|mount)[\s-]+lady\b/g, ' mtlady '],
    [/\bsir[\s-]+nighteye\b/g, ' nighteye '],
    [/\bfat[\s-]*gum\b/g, ' fatgum '],
    [/\bgran[\s-]+torino\b/g, ' torino '],
    [/\bstar[\s-]+(?:and|&)[\s-]+stripe\b/g, ' starstripe '],
    [/\bdark[\s-]+shadow\b/g, ' darkshadow '],
    [/\bhigh[\s-]+end\b/g, ' highend '],
    [/\blady[\s-]+nagant\b/g, ' nagant '],
    [/\bre[\s-]?destro\b/g, ' redestro '],
    [/\bmr\.?[\s-]+compress\b/g, ' compress '],
    [/\bgentle[\s-]+criminal\b/g, ' gentle '],
    [/\bla[\s-]+brava\b/g, ' labrava '],
    [/\bedge[\s-]?shot\b/g, ' edgeshot '],
    [/\bkamui[\s-]+woods\b/g, ' kamui '],
    [/\bheights[\s-]+alliance\b/g, ' heightsalliance '],
    [/\bground[\s-]+(alpha|beta|gamma|omega)\b/g, ' ground$1 '],
    [/\bsports[\s-]+festival\b/g, ' sportsfestival '],
    [/\bu\.?s\.?j\b\.?/g, ' usj '],
    [/\b(?:class[\s-]+)?1[\s-]?a\b/g, ' class1a '],
    [/\b(?:class[\s-]+)?1[\s-]?b\b/g, ' class1b '],
];

/** Alternate names for the same person, mapped onto one token on both sides of the comparison. */
const ALIASES = {
    deku: 'izuku', midoriya: 'izuku',
    kacchan: 'bakugo', katsuki: 'bakugo', bakugou: 'bakugo', dynamight: 'bakugo',
    uraraka: 'ochaco', ochako: 'ochaco', uravity: 'ochaco',
    tenya: 'iida',
    tsuyu: 'asui', froppy: 'asui',
    shota: 'aizawa', shouta: 'aizawa',
    toshinori: 'allmight', yagi: 'allmight',
    tomura: 'shigaraki', tenko: 'shigaraki',
    jin: 'twice', bubaigawara: 'twice',
    himiko: 'toga',
    enji: 'endeavor', endeavour: 'endeavor',
    keigo: 'hawks',
    atsuhiro: 'compress', sako: 'compress',
    iguchi: 'spinner', shuichi: 'spinner',
    chisaki: 'overhaul',
    togata: 'mirio', lemillion: 'mirio',
    amajiki: 'tamaki', suneater: 'tamaki',
    hado: 'nejire',
    eijiro: 'kirishima', denki: 'kaminari', kyoka: 'jiro', momo: 'yaoyorozu',
    fumikage: 'tokoyami', mezo: 'shoji', hanta: 'sero', mina: 'ashido', yuga: 'aoyama',
    toru: 'hagakure', minoru: 'mineta', mashirao: 'ojiro',
    hitoshi: 'shinso', shinsou: 'shinso',
    neito: 'monoma', itsuka: 'kendo', yoarashi: 'inasa', utsushimi: 'camie',
    naomasa: 'tsukauchi', usagiyama: 'mirko', rumi: 'mirko',
    todoroki: 'shoto', shouto: 'shoto',
    toya: 'dabi', touya: 'dabi',
    nighteye: 'nighteye', sasaki: 'nighteye',
    taishiro: 'fatgum', toyomitsu: 'fatgum',
    yokumiru: 'mera',
    cathleen: 'starstripe', bate: 'starstripe',
};

const STOP = new Set(`a about above after again against all also although always am among an and another any anyone
anything are aren around as at away back be became because become been before behind being below beside between
both but by came can cannot come comes could couldn did didn do does doesn doing don done down during each either
else even ever every everyone everything few for from further get gets getting go goes going gone got had hadn has
hasn have haven having he her here hers herself him himself his how however i if in into is isn it its itself just
keep keeps kept know knows let like made make makes many may maybe me might more most much must my myself near need
never no nor not nothing now of off often on once one only onto or other others our ours ourselves out over own
rather really same say says said see seen seem seems she should shouldn since so some someone something still such
take takes taken than that the their theirs them themselves then there these they thing things this those though
through thus to too took toward towards under until up upon us very want wants was wasn way we well went were weren
what when where whether which while who whom whose why will with within without won would wouldn yet you your yours
yourself already able across actually almost along anyway around became being cant couldnt didnt doesnt dont hadnt
hasnt havent isnt shouldnt thats theres theyre wasnt werent wont wouldnt youre ive youve weve theyve hes shes its
mha scene state world time season location affiliation quirk condition cast`.split(/\s+/));

function stem(w) {
    if (w.length > 4 && w.endsWith('ies')) w = w.slice(0, -3) + 'y';
    else if (w.length > 4 && w.endsWith('sses')) w = w.slice(0, -2);
    else if (w.length > 3 && w.endsWith('s') && !/(?:ss|us|is)$/.test(w)) w = w.slice(0, -1);
    if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
    else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
    if (w.length > 4 && /([b-df-hj-np-tv-z])\1$/.test(w) && !/(?:ll|ss|ff|zz)$/.test(w)) w = w.slice(0, -1);
    if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
    return w;
}

/**
 * Splits text into comparable terms: lower-cased, names unified, stop words dropped, lightly stemmed.
 * @param {string} text
 * @returns {string[]}
 */
export function tokenize(text) {
    return analyse(text).map(x => x.t);
}

const PHRASES_ANY_CASE = PHRASES.map(([re, rep]) => [new RegExp(re.source, 'gi'), rep]);
/** How the tokenizer's own compound tokens are shown to the player. */
const TOKEN_LABELS = {
    allforone: 'All For One', oneforall: 'One For All', allmight: 'All Might', presentmic: 'Present Mic', jeanist: 'Best Jeanist',
    gangorca: 'Gang Orca', recoverygirl: 'Recovery Girl', mtlady: 'Mt. Lady', torino: 'Gran Torino', starstripe: 'Star and Stripe',
    darkshadow: 'Dark Shadow', highend: 'High-End', nagant: 'Lady Nagant', redestro: 'Re-Destro', labrava: 'La Brava',
    heightsalliance: 'Heights Alliance', sportsfestival: 'Sports Festival', usj: 'U.S.J.', class1a: 'Class 1-A', class1b: 'Class 1-B',
    groundalpha: 'Ground Alpha', groundbeta: 'Ground Beta', groundgamma: 'Ground Gamma', groundomega: 'Ground Omega',
};
const TOKEN_LABEL_VALUES = new Set([
    ...Object.values(TOKEN_LABELS),
    ...Object.values(ALIASES).map(name => TOKEN_LABELS[name] ?? name[0].toUpperCase() + name.slice(1)),
]);
const WORD = /[A-Za-z0-9]+/g;
const SENTENCE_BREAK = /[.!?:;\n[\]()|—]|--/;

/** Names the tokenizer produces itself; these always count as proper nouns. */
const ALWAYS_PROPER = new Set([
    ...Object.values(ALIASES),
    'allforone', 'oneforall', 'allmight', 'presentmic', 'jeanist', 'gangorca', 'recoverygirl', 'mtlady', 'torino',
    'darkshadow', 'highend', 'nagant', 'redestro', 'labrava', 'edgeshot', 'kamui', 'heightsalliance', 'sportsfestival',
    'usj', 'class1a', 'class1b', 'groundalpha', 'groundbeta', 'groundgamma', 'groundomega',
].map(stem));

/**
 * Tokenizes while remembering how each word was written, so the index can tell names from ordinary vocabulary.
 * @param {string} text
 * @returns {{t: string, cap: boolean, low: boolean, word: string}[]} `cap`: capitalised in mid-sentence; `low`: written in
 * lower case; `word`: a readable form for the status panel
 */
export function analyse(text) {
    let s = String(text ?? '').replace(/[‘’`]/g, '\'');
    for (const [re, rep] of PHRASES_ANY_CASE) s = s.replace(re, rep);
    s = s.replace(/'s\b/gi, ' ').replace(/(\w)'(\w)/g, '$1$2');
    const out = [];
    let prevEnd = 0;
    let first = true;
    let m;
    WORD.lastIndex = 0;
    while ((m = WORD.exec(s)) !== null) {
        const raw = m[0];
        const initial = first || SENTENCE_BREAK.test(s.slice(prevEnd, m.index));
        prevEnd = m.index + raw.length;
        first = false;
        const lower = raw.toLowerCase();
        if (lower.length < 3 || STOP.has(lower) || /^\d+$/.test(lower)) continue;
        const t = stem(ALIASES[lower] ?? lower);
        if (t.length < 3 || STOP.has(t)) continue;
        const capitalised = raw[0] !== lower[0] && raw !== raw.toUpperCase();
        const canonical = ALIASES[lower] ?? lower;
        const word = TOKEN_LABELS[canonical] ?? (ALIASES[lower] ? canonical[0].toUpperCase() + canonical.slice(1) : raw);
        out.push({ t, cap: capitalised && !initial, low: raw === lower, word });
    }
    return out;
}

/** Removes trackers, comments, tags and code so only narration and dialogue are compared. */
export function stripMarkup(text) {
    return String(text ?? '')
        .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
        .replace(/<(Blocks|World_State|World_Update|Notebook|Notebook_Update|turn_notes|think|thinking|details)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
        .replace(/```[\s\S]*?(?:```|$)/g, ' ')
        .replace(/<[^>\n]{1,200}>/g, ' ')
        .replace(/https?:\/\/\S+/g, ' ');
}

// ---------------------------------------------------------------------------------------------------------------
// Reading the current state out of the chat
// ---------------------------------------------------------------------------------------------------------------

const ERA_TOKEN = String.raw`MHA[- ]?(?:(?:FILM|VIG[- ]?FB|VIG)[- ]?)?\d{1,3}(?![\w])`;
const RE_ERA_PARTS = /MHA[- ]?(?:(FILM|VIG[- ]?FB|VIG)[- ]?)?(\d{1,3})(?![\w])/i;
const RE_CURRENT = new RegExp(String.raw`<!--\s*MHA_CURRENT\s+(${ERA_TOKEN})([^>]*?)-->`, 'gi');
const RE_BRANCHES = /<!--\s*MHA_BRANCHES:\s*([A-Z_ \t]+?)\s*-->/gi;
const RE_FILM_RETURN = new RegExp(String.raw`FILM_RETURN:\s*(${ERA_TOKEN})`, 'i');
const RE_RETURN_CMD = /\b(?:return\s+from\s+(?:the\s+|this\s+)?(?:film|movie|flashback)|cut\s+to\s+the\s+saved\s+main\s+scene)\b/i;
const RE_USER_STAGE = new RegExp(
    String.raw`(?:\bset\s+(?:the\s+)?stage(?:\s+to)?|\bstart\s+(?:at|in|from)|\bcurrent\s+era\s*:|\bMHA_Start_Handler\b[^\n]{0,200}?)[\s:]*(${ERA_TOKEN})`
    + String.raw`|^[ \t]*(?:#{1,3}[ \t]*)?(${ERA_TOKEN})[ \t]*$`, 'im');
const RE_HUD_HEAD = /#{2,4}[ \t]*WORLD[ \t]+STATE[ \t]*#{0,4}/i;
const RE_HUD_FIELD = /^\s*\*{0,2}(Time|Season|Location|Affiliation|Quirk|Scene|Stage|Condition)\*{0,2}\s*:\s*\*{0,2}\s*(.*?)\s*$/i;

/**
 * Normalises any spelling of an era code ("mha 5", "MHA-FILM-1", "MHA VIG FB 02") to the lorebook's form.
 * @param {string} raw
 * @returns {string|null}
 */
export function normalizeEra(raw) {
    const m = RE_ERA_PARTS.exec(String(raw ?? ''));
    if (!m) return null;
    const family = (m[1] ?? '').toUpperCase().replace(/[- ]/g, '');
    const n = String(Number(m[2])).padStart(2, '0');
    if (family === 'FILM') return `MHA-FILM-${n}`;
    if (family === 'VIGFB') return `MHA-VIG-FB-${n}`;
    if (family === 'VIG') return `MHA-VIG-${n}`;
    return `MHA-${n}`;
}

/**
 * Parses the World State HUD block at the top of a bot reply.
 * @param {string} mes
 * @returns {{ fields: Record<string,string>, end: number }|null} The fields and the offset where the prose starts
 */
export function parseHud(mes) {
    const head = RE_HUD_HEAD.exec(mes);
    if (!head) return null;
    const afterHead = head.index + head[0].length;
    const rest = mes.slice(afterHead, afterHead + 3000);
    const divider = /^[ \t]*\*{3,}[ \t]*$/m.exec(rest);
    const block = divider ? rest.slice(0, divider.index) : rest.split(/\r?\n\s*\r?\n/)[0];
    const fields = {};
    for (const line of block.split(/\r?\n/)) {
        const m = RE_HUD_FIELD.exec(line);
        if (m) fields[m[1].toLowerCase()] = m[2];
    }
    if (!Object.keys(fields).length) return null;
    return { fields, end: afterHead + (divider ? divider.index + divider[0].length : block.length) };
}

function lastMatch(re, text) {
    re.lastIndex = 0;
    let m, last = null;
    while ((m = re.exec(text)) !== null) {
        last = m;
        if (m[0] === '') re.lastIndex++;
    }
    return last;
}

function splitSceneLine(value) {
    let v = String(value ?? '').replace(/\*+/g, '').trim();
    const eraMatch = new RegExp(`^(${ERA_TOKEN})`, 'i').exec(v);
    const era = eraMatch ? normalizeEra(eraMatch[1]) : null;
    if (eraMatch) v = v.slice(eraMatch[0].length).replace(/^[\s—–:-]+/, '');
    const bar = v.indexOf('|');
    const title = (bar >= 0 ? v.slice(0, bar) : v).trim();
    const beat = bar >= 0 ? v.slice(bar + 1).trim() : '';
    return { era, title, beat };
}

const RECENCY = [1.0, 0.9, 0.5, 0.4, 0.3, 0.25, 0.2, 0.2, 0.15, 0.15];

/**
 * Works out where the story currently is from the visible chat.
 * @param {{mes: string, is_user?: boolean}[]} messages Visible messages, oldest first
 * @param {{readDepth?: number}} [options]
 */
export function readState(messages, { readDepth = DEFAULT_SETTINGS.readDepth } = {}) {
    const state = {
        era: null, eraSource: 'none',
        sceneTitle: '', beat: '', location: '',
        cast: [], branches: [],
        assignments: [],
        castCarried: false,
        userText: '', botText: '', recentText: '',
        segments: [],
    };
    if (!Array.isArray(messages) || !messages.length) return state;

    const newest = messages[messages.length - 1];
    let lastBot = null;
    for (let i = messages.length - 1; i >= 0 && i >= messages.length - 40; i--) {
        if (!messages[i].is_user && (RE_HUD_HEAD.test(messages[i].mes ?? '') || /MHA_CURRENT/.test(messages[i].mes ?? ''))) {
            lastBot = messages[i];
            break;
        }
    }

    // Era: an explicit command in the message being answered wins, then the last HUD the bot wrote.
    if (newest?.is_user) {
        const text = String(newest.mes ?? '');
        const cmd = RE_USER_STAGE.exec(text);
        if (cmd) {
            state.era = normalizeEra(cmd[1] ?? cmd[2]);
            state.eraSource = 'your stage command';
        } else if (RE_RETURN_CMD.test(text) && lastBot) {
            const ret = RE_FILM_RETURN.exec(lastBot.mes ?? '');
            if (ret) {
                state.era = normalizeEra(ret[1]);
                state.eraSource = 'return from film';
            }
        }
    }

    if (lastBot) {
        const mes = String(lastBot.mes ?? '');
        let current = lastMatch(RE_CURRENT, mes);
        // A reply that was cut short has no routing comment. The cast and state codes then carry over from the
        // last reply that had one, as long as it is recent.
        if (!current) {
            for (let i = messages.length - 1; i >= 0 && i >= messages.length - 8; i--) {
                if (messages[i].is_user) continue;
                const earlier = lastMatch(RE_CURRENT, String(messages[i].mes ?? ''));
                if (earlier) {
                    current = earlier;
                    state.castCarried = true;
                    break;
                }
            }
        }
        const hud = parseHud(mes);
        const sceneLine = hud ? splitSceneLine(hud.fields.scene ?? hud.fields.stage) : null;

        if (!state.era) {
            // The newest HUD outranks a routing comment carried over from an earlier reply.
            if (current && !state.castCarried) {
                state.era = normalizeEra(current[1]);
                state.eraSource = 'routing comment';
            } else if (sceneLine?.era) {
                state.era = sceneLine.era;
                state.eraSource = 'HUD scene line';
            } else if (current) {
                state.era = normalizeEra(current[1]);
                state.eraSource = 'earlier routing comment';
            }
        }
        if (current) {
            const cast = /Cast:\s*([^;>]*)/i.exec(current[2] ?? '');
            if (cast) state.cast = cast[1].split(',').map(x => x.trim()).filter(Boolean);
            // Progression states the bot has assigned, e.g. "Izuku Midoriya=S03" or "Chizome Akaguro / Stain=SN07".
            // The card asks for semicolons between them; in practice the bot also uses commas.
            const assigned = String(current[2] ?? '').split(/Cast:/i)[0].replace(/^\s*\|/, '');
            for (const part of assigned.split(/[;,]/)) {
                const m = /^\s*([^=]{2,80}?)\s*=\s*([A-Z]{1,4}\d{2}[A-Z]{0,5})\b/.exec(part);
                if (m) state.assignments.push({ names: m[1].split('/').map(x => x.trim()).filter(Boolean), code: m[2] });
            }
        }
        if (sceneLine) {
            state.sceneTitle = sceneLine.title;
            state.beat = sceneLine.beat;
        }
        if (hud?.fields.location) state.location = hud.fields.location.replace(/\*+/g, '').trim();

        const branches = lastMatch(RE_BRANCHES, mes);
        if (branches) state.branches = branches[1].split(/\s+/).filter(Boolean);
    }

    if (state.beat) state.segments.push({ label: 'HUD beat', weight: 3.0, text: state.beat });
    if (state.sceneTitle && !/^free play$/i.test(state.sceneTitle)) state.segments.push({ label: 'HUD scene', weight: 2.0, text: state.sceneTitle });
    if (state.location) state.segments.push({ label: 'HUD location', weight: 2.5, text: state.location });
    if (state.cast.length) state.segments.push({ label: 'cast', weight: 1.5, text: state.cast.join(', ') });

    const recent = messages.slice(-Math.max(1, readDepth)).reverse();
    const texts = [];
    recent.forEach((m, i) => {
        let mes = String(m.mes ?? '');
        if (!m.is_user) {
            const hud = parseHud(mes);
            if (hud) mes = mes.slice(hud.end);
        }
        const text = stripMarkup(mes).slice(0, 8000);
        if (text.trim()) state.segments.push({ label: m.is_user ? 'your message' : 'bot message', weight: RECENCY[i] ?? 0.15, text });
        texts.push(text);
        if (i === 0 && m.is_user) state.userText = text;
        if (!m.is_user && !state.botText) state.botText = text;
    });

    state.recentText = texts.join('\n');

    return state;
}

/**
 * Turns the weighted text segments into one weighted bag of terms.
 * @param {{weight: number, text: string}[]} segments
 * @returns {Map<string, number>}
 */
export function buildQuery(segments) {
    const query = new Map();
    for (const seg of segments) {
        const counts = new Map();
        for (const t of tokenize(seg.text)) counts.set(t, (counts.get(t) ?? 0) + 1);
        for (const [t, c] of counts) query.set(t, (query.get(t) ?? 0) + seg.weight * (1 + Math.log(c)));
    }
    for (const [t, w] of query) query.set(t, Math.min(4, w));
    return query;
}

// ---------------------------------------------------------------------------------------------------------------
// Index
// ---------------------------------------------------------------------------------------------------------------

const TITLE_BOOST = 3;
const SIGNATURE_SIZE = 12;
const BM25_K1 = 1.2;
const BM25_B = 0.6;
const COMMON_WORD_FACTOR = 0.3;

function eraSortKey(era) {
    const m = /^MHA-(?:(FILM|VIG-FB|VIG)-)?(\d+)$/.exec(era ?? '');
    if (!m) return [9, 0];
    const family = { undefined: 0, FILM: 1, VIG: 2, 'VIG-FB': 3 }[m[1]];
    return [family, Number(m[2])];
}

export function compareEras(a, b) {
    const [fa, na] = eraSortKey(a);
    const [fb, nb] = eraSortKey(b);
    return fa - fb || na - nb;
}

function titleOf(comment) {
    const parts = String(comment ?? '').split(/\s+[·—]\s+/);
    return parts[parts.length - 1].trim();
}

/**
 * Builds the search index for one story lorebook.
 * @param {{uid: number, comment: string, content: string, meta: object}[]} entries Entries carrying `mha_story` metadata
 */
export function buildIndex(entries) {
    const docs = new Map();
    const eras = new Map();
    const special = { continuity: [], routing: [], reference: [] };
    const branches = new Map();
    const globalDf = new Map();
    /** @type {Map<string, {cap: number, low: number}>} How often each term was written as a name vs. an ordinary word */
    const written = new Map();
    /** @type {Map<string, string>} A readable spelling for each term, preferring the capitalised form of a name */
    const labels = new Map();
    const nameSpellings = new Map();
    const plainSpellings = new Map();

    for (const e of entries) {
        const meta = e.meta ?? {};
        const dossier = meta.dossier ?? {};
        const title = titleOf(e.comment);
        const doc = {
            uid: e.uid,
            id: meta.id ?? String(e.uid),
            era: meta.era ?? null,
            kind: meta.kind ?? 'scene',
            branch: meta.branch ?? null,
            applicableEras: Array.isArray(dossier.applicable_eras) ? dossier.applicable_eras : null,
            chapter: Number(dossier.chapter ?? 0),
            position: Number(dossier.position ?? 0),
            opens: dossier.opens ?? null,
            title,
            chapterTitle: dossier.title ?? '',
            chars: String(e.content ?? '').length,
            tf: new Map(),
            len: 0,
            titleTerms: new Set(),
            sig: [],
            sigSum: 0,
            anchors: [],
            anchorSum: 0,
        };
        const add = (text, weight, intoTitle = false) => {
            for (const { t, cap, low, word } of analyse(text)) {
                // Remember the shortest spelling of each term, separately for name-style and ordinary use.
                const spellings = cap || TOKEN_LABEL_VALUES.has(word) ? nameSpellings : plainSpellings;
                const shown = spellings === plainSpellings ? word.toLowerCase() : word;
                if (!spellings.has(t) || shown.length < spellings.get(t).length) spellings.set(t, shown);
                doc.tf.set(t, (doc.tf.get(t) ?? 0) + weight);
                doc.len += weight;
                if (intoTitle) doc.titleTerms.add(t);
                if (cap || low) {
                    const seen = written.get(t) ?? { cap: 0, low: 0 };
                    if (cap) seen.cap++; else seen.low++;
                    written.set(t, seen);
                }
            }
        };
        add(title, TITLE_BOOST, true);
        add(doc.chapterTitle, 1);
        add(e.content, 1);
        docs.set(doc.uid, doc);
        for (const t of doc.tf.keys()) globalDf.set(t, (globalDf.get(t) ?? 0) + 1);

        if (doc.branch) {
            if (!branches.has(doc.branch)) branches.set(doc.branch, []);
            branches.get(doc.branch).push(doc);
        } else if (!doc.era) {
            (special[doc.kind] ?? special.reference).push(doc);
        } else {
            if (!eras.has(doc.era)) eras.set(doc.era, { era: doc.era, overview: null, docs: [], df: new Map(), avgLen: 1 });
            const eraIndex = eras.get(doc.era);
            if (doc.kind === 'overview' && !eraIndex.overview) eraIndex.overview = doc;
            else eraIndex.docs.push(doc);
        }
    }

    // Names of people, places, Quirks and organisations: written with a capital in mid-sentence nearly every time.
    const proper = new Set(ALWAYS_PROPER);
    for (const [t, seen] of written) {
        if (seen.cap >= 2 && seen.cap / (seen.cap + seen.low) >= 0.7) proper.add(t);
    }

    for (const t of new Set([...nameSpellings.keys(), ...plainSpellings.keys()])) {
        const asName = nameSpellings.get(t);
        const asWord = plainSpellings.get(t);
        labels.set(t, proper.has(t) ? (asName ?? asWord) : (asWord ?? asName.toLowerCase()));
    }

    const globalN = docs.size;
    const idf = (n, df) => Math.log(1 + (n - df + 0.5) / (df + 0.5));
    for (const eraIndex of eras.values()) {
        let total = 0;
        for (const doc of eraIndex.docs) {
            total += doc.len;
            for (const t of doc.tf.keys()) eraIndex.df.set(t, (eraIndex.df.get(t) ?? 0) + 1);
        }
        const n = eraIndex.docs.length;
        eraIndex.avgLen = n ? total / n : 1;
        // A term has to be rare both inside the era and across the whole book to count as distinctive,
        // and ordinary vocabulary counts for much less than a name does.
        eraIndex.idf = t => Math.min(idf(n, eraIndex.df.get(t) ?? 0), idf(globalN, globalDf.get(t) ?? 0));
        eraIndex.weight = t => eraIndex.idf(t) * (proper.has(t) ? 1 : COMMON_WORD_FACTOR);
        for (const doc of eraIndex.docs) {
            const ranked = [...doc.tf].map(([t, tf]) => [t, tf * eraIndex.weight(t)]).sort((a, b) => b[1] - a[1]);
            doc.sig = ranked.slice(0, SIGNATURE_SIZE).map(x => x[0]);
            doc.sigSum = doc.sig.reduce((sum, t) => sum + eraIndex.weight(t), 0) || 1;
            doc.sigNames = doc.sig.filter(t => proper.has(t)).length;
            // Anchors: who or what the scene is about. Named in the title when possible, otherwise its top names.
            const titleNames = [...doc.titleTerms].filter(t => proper.has(t));
            doc.anchors = titleNames.length ? titleNames : ranked.filter(x => proper.has(x[0])).slice(0, 3).map(x => x[0]);
            doc.anchorSum = doc.anchors.reduce((sum, t) => sum + eraIndex.idf(t), 0);
        }
    }

    const eraOrder = [...eras.keys()].sort(compareEras);
    return { docs, eras, eraOrder, special, branches, proper, labels, size: docs.size };
}

/** How much of the HUD's scene line an entry contains, weighted by how distinctive each word is. */
function lineMatch(doc, eraIndex, lineTerms, proper) {
    let found = 0;
    let total = 0;
    let names = 0;
    for (const t of lineTerms) {
        const w = eraIndex.weight(t);
        total += w;
        if (!doc.tf.has(t)) continue;
        found += w;
        if (proper.has(t)) names++;
    }
    return { coverage: total ? found / total : 0, names };
}

function neighbours(index, era) {
    const i = index.eraOrder.indexOf(era);
    if (i < 0) return [];
    const family = eraSortKey(era)[0];
    return [index.eraOrder[i - 1], index.eraOrder[i + 1]].filter(x => x && eraSortKey(x)[0] === family);
}

function scoreDoc(doc, eraIndex, query, proper) {
    let score = 0;
    const norm = BM25_K1 * (1 - BM25_B + BM25_B * doc.len / eraIndex.avgLen);
    for (const [t, tf] of doc.tf) {
        const qw = query.get(t);
        if (!qw) continue;
        score += qw * eraIndex.weight(t) * (tf * (BM25_K1 + 1)) / (tf + norm);
    }
    // Coverage: how much of what makes this scene distinctive is present in the conversation.
    let covered = 0;
    let names = 0;
    const hits = [];
    for (const t of doc.sig) {
        const qw = query.get(t);
        if (!qw) continue;
        covered += eraIndex.weight(t) * Math.min(1, qw);
        if (proper.has(t)) names++;
        hits.push(t);
    }
    const coverage = covered / doc.sigSum;
    // Anchors: are the people or places the scene is about actually in play?
    let anchored = 0;
    for (const t of doc.anchors) if (query.has(t)) anchored += eraIndex.idf(t);
    const anchors = doc.anchorSum ? anchored / doc.anchorSum : null;
    return { score, coverage, names, anchors, hits, combined: score * (0.25 + coverage) };
}

// ---------------------------------------------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------------------------------------------

/**
 * Scores every scene of the era (and optionally its neighbours) against the current state, best first.
 * @param {ReturnType<typeof buildIndex>} index
 * @param {string|null} era
 * @param {ReturnType<typeof readState>} state
 * @param {typeof DEFAULT_SETTINGS} cfg
 */
export function rankScenes(index, era, state, cfg = DEFAULT_SETTINGS) {
    const limits = SENSITIVITY[cfg.sensitivity] ?? SENSITIVITY[DEFAULT_SETTINGS.sensitivity];
    const query = buildQuery(state.segments);
    // The HUD's "what is happening now" is the bot's own one-line description of the scene.
    const lineTerms = [...new Set(tokenize(state.beat || state.sceneTitle || ''))];
    const scored = [];
    scored.considered = 0;
    const rate = (targetIndex, isNeighbour) => {
        for (const doc of targetIndex.docs) {
            const s = scoreDoc(doc, targetIndex, query, index.proper);
            if (s.score <= 0) continue;
            // A scene from a neighbouring era, or one with no named subject, has to match more convincingly.
            const needCoverage = limits.minCoverage + (isNeighbour ? 0.15 : 0) + (s.anchors === null ? 0.12 : 0);
            const needNames = Math.min(doc.sigNames, limits.minNames + (isNeighbour ? 1 : 0));
            const line = lineMatch(doc, targetIndex, lineTerms, index.proper);
            const combined = s.combined * (isNeighbour ? 0.8 : 1) * (1 + LINE_BOOST * line.coverage);
            const anchored = s.anchors === null || s.anchors >= limits.minAnchors;
            const passes = combined >= limits.minScore && s.coverage >= needCoverage && s.names >= needNames && anchored;
            // Second way in: the scene contains most of the HUD's own description, including the people it names.
            const lineOk = !isNeighbour && lineTerms.length >= 3 && line.coverage >= limits.lineCoverage
                && line.names >= limits.lineNames && anchored;
            scored.push({ doc, ...s, combined, passes, lineOk, line: line.coverage, isNeighbour });
        }
        scored.considered += targetIndex.docs.length;
    };
    const eraIndex = era ? index.eras.get(era) : null;
    if (eraIndex) {
        rate(eraIndex, false);
        if (cfg.neighbourEras) for (const n of neighbours(index, era)) rate(index.eras.get(n), true);
    }
    scored.sort((a, b) => b.combined - a.combined);
    // Only the single best candidate may enter on the strength of the HUD line alone.
    const lead = scored.find(x => !x.isNeighbour);
    if (lead && lead.lineOk && !lead.passes) {
        lead.passes = true;
        lead.viaLine = true;
    }
    return scored;
}

/**
 * Chooses which story entries should be active for this turn.
 * @param {ReturnType<typeof buildIndex>} index
 * @param {ReturnType<typeof readState>} state
 * @param {Partial<typeof DEFAULT_SETTINGS>} [settings]
 * @param {{eraOverride?: string|null, pins?: number[], branches?: string[]}} [prefs] Per-chat choices
 */
export function select(index, state, settings = {}, prefs = {}) {
    const cfg = { ...DEFAULT_SETTINGS, ...settings };
    const limits = SENSITIVITY[cfg.sensitivity] ?? SENSITIVITY[DEFAULT_SETTINGS.sensitivity];
    const era = normalizeEra(prefs.eraOverride) ?? state.era;
    const result = {
        era,
        eraSource: prefs.eraOverride && normalizeEra(prefs.eraOverride) ? 'your override' : state.eraSource,
        eraKnown: !!(era && index.eras.has(era)),
        picks: [],
        nearMisses: [],
        considered: 0,
    };
    const chosen = new Map();
    const label = t => index.labels?.get(t) ?? t;
    const pick = (doc, reason, extra = {}) => {
        if (!doc || chosen.has(doc.uid)) return;
        chosen.set(doc.uid, { uid: doc.uid, id: doc.id, era: doc.era, kind: doc.kind, title: doc.title, chapterTitle: doc.chapterTitle, chapter: doc.chapter, position: doc.position, chars: doc.chars, reason, ...extra });
    };

    for (const doc of index.special.continuity) pick(doc, 'always on');
    const eraIndex = era ? index.eras.get(era) : null;
    if (eraIndex?.overview) pick(eraIndex.overview, 'era overview');
    if (era?.startsWith('MHA-VIG')) for (const doc of index.special.routing) pick(doc, 'Vigilantes continuity');

    // Scenes
    const scored = rankScenes(index, era, state, cfg);
    result.considered = scored.considered;
    // The bot's era label can lag or run ahead by one, so a neighbouring era's scene is allowed in,
    // but only when it clearly beats everything the labelled era has to offer.
    const bestInEra = scored.find(x => x.passes && !x.isNeighbour)?.combined ?? 0;
    const passing = scored.filter(x => x.passes && (!x.isNeighbour || x.combined > bestInEra * NEIGHBOUR_MARGIN));
    const top = passing[0];
    const best = top?.combined ?? 0;
    if (top) {
        const rank = x => x.combined * (x.doc.era === top.doc.era && x.doc.chapter === top.doc.chapter ? SAME_CHAPTER_BONUS : 1);
        passing.sort((a, b) => rank(b) - rank(a));
    }
    let usedChars = 0;
    let sceneCount = 0;
    for (const s of passing) {
        if (sceneCount >= cfg.maxScenes) break;
        if (s.combined < best * limits.relative) continue;
        if (sceneCount > 0 && usedChars + s.doc.chars > cfg.maxSceneChars) continue;
        usedChars += s.doc.chars;
        sceneCount++;
        const reason = s.isNeighbour ? 'matches the scene (neighbouring era)' : s.viaLine ? 'matches the HUD line' : 'matches the scene';
        pick(s.doc, reason, { score: s.combined, coverage: s.coverage, hits: s.hits.map(label) });
    }

    // Optional: the beat that follows the best match in the same chapter.
    if (cfg.lookahead > 0 && passing[0] && !passing[0].isNeighbour) {
        const top = passing[0].doc;
        const following = eraIndex.docs
            .filter(d => d.chapter === top.chapter && d.position > top.position)
            .sort((a, b) => a.position - b.position)
            .slice(0, cfg.lookahead);
        for (const doc of following) pick(doc, 'next beat');
    }

    result.nearMisses = scored.filter(x => !chosen.has(x.doc.uid)).slice(0, 4)
        .map(x => ({ uid: x.doc.uid, title: x.doc.title, era: x.doc.era, score: x.combined, coverage: x.coverage, hits: x.hits.map(label) }));

    // Divergence branches the player has switched on (or the bot has declared).
    const activeBranches = new Set([...(prefs.branches ?? []), ...(state.branches ?? [])]);
    for (const code of activeBranches) {
        for (const doc of index.branches.get(code) ?? []) {
            if (doc.kind === 'outcome' || !doc.applicableEras || (era && doc.applicableEras.includes(era))) pick(doc, `branch ${code}`);
        }
    }

    for (const uid of prefs.pins ?? []) pick(index.docs.get(Number(uid)), 'pinned');

    result.picks = [...chosen.values()].sort((a, b) =>
        (a.era ? 1 : 0) - (b.era ? 1 : 0)
        || compareEras(a.era, b.era)
        || (a.kind === 'overview' ? -1 : 0) - (b.kind === 'overview' ? -1 : 0)
        || a.chapter - b.chapter
        || a.position - b.position);
    return result;
}

/**
 * Finds entries by title for the pin command.
 * @param {ReturnType<typeof buildIndex>} index
 * @param {string} text
 * @param {number} [limit]
 */
export function searchTitles(index, text, limit = 8) {
    const wanted = new Set(tokenize(text));
    const era = normalizeEra(text);
    if (!wanted.size && !era) return [];
    const out = [];
    for (const doc of index.docs.values()) {
        if (!doc.era && !doc.branch) continue;
        const titleTerms = new Set(tokenize(`${doc.title} ${doc.chapterTitle}`));
        let overlap = 0;
        for (const t of wanted) if (titleTerms.has(t)) overlap++;
        if (!overlap) continue;
        out.push({ uid: doc.uid, era: doc.era, title: doc.title, chapterTitle: doc.chapterTitle, rank: overlap / Math.max(1, wanted.size) + (era && doc.era === era ? 0.5 : 0) });
    }
    return out.sort((a, b) => b.rank - a.rank).slice(0, limit);
}
