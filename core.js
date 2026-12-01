/**
 * MHA - Helper Bot Extension — selection core.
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
    // Scene menu: the bot is shown a short list of canon scenes and names the one in play in its routing comment.
    sceneMenu: true,
    menuNext: 3,
    menuOthers: 4,
    menuDepth: 1,
    chosenLookahead: 1,
    // Chapter guard: a scene found by wording stays out while it lies more than this many chapters past the
    // furthest chapter the bot has named in the current era. It needs the scene menu, which is how the bot names.
    holdAhead: true,
    aheadChapters: 1,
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

/** A scene the bot chose stays loaded for this many of its replies when a later reply has no routing comment. */
const CHOICE_MAX_AGE = 2;

/**
 * Once the bot has said which scene is in play, later beats of that chapter stay out until the story reaches
 * them, unless the conversation matches one of them this much better than it matches the chosen scene.
 */
const AHEAD_MARGIN = 1.25;

/**
 * The beat that follows the bot's scene in the book is loaded with it, so the story can move on. In a chapter
 * that cuts between several places the next beat can be somewhere else entirely ("Giran discovers he survived
 * the fall" after a street scene with Spinner). It is left out when the conversation shares this little of its
 * wording and names none of its people.
 */
const NEXT_MIN_COVERAGE = 0.10;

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

const pad2 = n => String(Number(n)).padStart(2, '0');
const RE_SCENE_FIELD = /(?:^|[|;,])\s*Scene\s*[=:]\s*([^;|>]*)/i;

/**
 * Reads the scene the bot named in its routing comment: `Scene=05.02` (chapter.position) or `Scene=none`.
 * @param {string} rest The routing comment after the era
 * @returns {{raw: string, code: string|null, none: boolean}|null} null when the comment has no Scene field
 */
export function parseSceneChoice(rest) {
    const m = RE_SCENE_FIELD.exec(String(rest ?? ''));
    if (!m) return null;
    // The value ends at a comma or at "Cast:" when the bot left the semicolon out.
    const raw = m[1].split(/\bCast\s*:/i)[0].split(',')[0].trim();
    const code = /(\d{1,2})\s*[.:·]\s*(\d{1,2})(?!\d)/.exec(raw);
    if (code) return { raw, code: `${pad2(code[1])}.${pad2(code[2])}`, none: false };
    return { raw, code: null, none: /^(?:none|no|null|n\/?a|original|free\s*play|off[- ]?canon|[-—]*)$/i.test(raw) };
}

/**
 * How far the bot has taken the story inside an era, read from every routing comment in the chat: the highest
 * chapter it has named with a Scene code. Scenes it named in other eras do not count.
 * @param {{mes: string, is_user?: boolean}[]} messages The whole chat, hidden messages included, oldest first
 * @param {string|null} era The current era
 * @returns {{chapter: number, code: string|null, named: number, furthest: string|null}|null} `furthest` is the
 *   code named in this era that lies furthest on in the book. null when no routing comment in the chat has a Scene
 *   field, which means the bot is not using the scene menu and nothing can be said about progress
 */
export function readProgress(messages, era) {
    let chapter = 0, code = null, named = 0, usesMenu = false, furthest = null, furthestAt = -1;
    for (const m of messages ?? []) {
        if (!m || m.is_user) continue;
        const mes = String(m.mes ?? '');
        if (!mes.includes('MHA_CURRENT')) continue;
        const current = lastMatch(RE_CURRENT, mes);
        const choice = current ? parseSceneChoice(current[2]) : null;
        if (!choice) continue;
        usesMenu = true;
        if (!choice.code || normalizeEra(current[1]) !== era) continue;
        named++;
        const [ch, pos] = choice.code.split('.').map(Number);
        if (ch * 100 + pos > furthestAt) {
            furthestAt = ch * 100 + pos;
            furthest = choice.code;
        }
        if (ch > chapter) {
            chapter = ch;
            code = choice.code;
        }
    }
    return usesMenu ? { chapter, code, named, furthest } : null;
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
        /** The HUD's Affiliation line: the player's own organisation and rank. */
        affiliation: '',
        cast: [], branches: [],
        assignments: [],
        castCarried: false,
        /** @type {{raw: string, code: string|null, none: boolean, era: string|null, age: number}|null} The bot's scene choice */
        scene: null,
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
        let currentAt = messages.indexOf(lastBot);
        // A reply that was cut short has no routing comment. The cast and state codes then carry over from the
        // last reply that had one, as long as it is recent.
        if (!current) {
            for (let i = messages.length - 1; i >= 0 && i >= messages.length - 8; i--) {
                if (messages[i].is_user) continue;
                const earlier = lastMatch(RE_CURRENT, String(messages[i].mes ?? ''));
                if (earlier) {
                    current = earlier;
                    currentAt = i;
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
            const assigned = String(current[2] ?? '').split(/Cast:/i)[0];
            for (const part of assigned.split(/[;,|]/)) {
                if (/^\s*Scene\s*[=:]/i.test(part)) continue;
                const m = /^\s*([^=]{2,80}?)\s*=\s*([A-Z]{1,4}\d{2}[A-Z]{0,5})\b/.exec(part);
                if (m) state.assignments.push({ names: m[1].split('/').map(x => x.trim()).filter(Boolean), code: m[2] });
            }
            // The scene the bot picked from the menu, and how many of its replies ago that was.
            const choice = parseSceneChoice(current[2]);
            if (choice) {
                const age = messages.slice(currentAt + 1).filter(m => !m.is_user).length;
                state.scene = { ...choice, era: normalizeEra(current[1]), age };
            }
        }
        if (sceneLine) {
            state.sceneTitle = sceneLine.title;
            state.beat = sceneLine.beat;
        }
        if (hud?.fields.location) state.location = hud.fields.location.replace(/\*+/g, '').trim();
        if (hud?.fields.affiliation) state.affiliation = hud.fields.affiliation.replace(/\*+/g, '').trim();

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
 * A recap tells an arc as finished: "Looking back on the completed spring raids" gives the whole war, who died and
 * who escaped. The book files some of them in an early chapter of their era, so they are treated as belonging to
 * the era's end wherever they are filed. A short entry whose title merely mentions something completed ("The class
 * puts away its completed hero-name boards") is an ordinary scene.
 */
const RECAP_MIN_CHARS = 2400;
const isRecap = (title, chars) => /^looking back on\b/i.test(title)
    || (/\b(?:completed|concluded)\b/i.test(title) && chars >= RECAP_MIN_CHARS);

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
            /** Chapter and position as the titles show them, e.g. "05.02": how the bot names a scene. */
            code: `${pad2(dossier.chapter ?? 0)}.${pad2(dossier.position ?? 0)}`,
            opens: dossier.opens ?? null,
            title,
            chapterTitle: dossier.title ?? '',
            chars: String(e.content ?? '').length,
            recap: isRecap(title, String(e.content ?? '').length),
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
        // The era's beats in book order, and by the code the bot uses for them. Recaps are not beats to play: they
        // stay out of the order, and count as the last chapter when it comes to how far the story has got.
        const inOrder = [...eraIndex.docs].sort((a, b) => a.chapter - b.chapter || a.position - b.position);
        eraIndex.ordered = inOrder.filter(doc => !doc.recap);
        eraIndex.lastChapter = eraIndex.ordered.length ? eraIndex.ordered[eraIndex.ordered.length - 1].chapter : 0;
        eraIndex.byCode = new Map();
        for (const doc of inOrder) if (!eraIndex.byCode.has(doc.code)) eraIndex.byCode.set(doc.code, doc);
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
 * Looks up the scene the bot named in its routing comment.
 * @returns {{status: 'chosen'|'none'|'unknown'|'absent', doc?: object, raw?: string, age?: number}}
 *   chosen: a scene of this era · none: the bot called the scene original · unknown: a code this era does not have
 *   · absent: no Scene field, or one written for another era
 */
function resolveChoice(eraIndex, scene, era) {
    if (!scene || !eraIndex || (scene.era && scene.era !== era)) return { status: 'absent' };
    if (scene.none) return { status: 'none', raw: scene.raw, age: scene.age };
    const doc = scene.code ? eraIndex.byCode.get(scene.code) : null;
    return doc ? { status: 'chosen', doc, raw: scene.raw, age: scene.age } : { status: 'unknown', raw: scene.raw, age: scene.age };
}

/** Fewer scenes than this left in the era after the furthest one the bot has named: the era is ending. */
const ERA_END_ZONE = 3;
/** How many scenes of the following era the menu lists while an era is ending. */
const NEXT_ERA_SCENES = 4;

/**
 * The era the story moves on to. The main story and Vigilantes each run in order; a film or a flashback returns
 * to wherever it was entered from, so nothing follows it.
 * @param {ReturnType<typeof buildIndex>} index
 * @param {string|null} era
 * @returns {string|null}
 */
export function followingEra(index, era) {
    const family = eraSortKey(era)[0];
    if (family !== 0 && family !== 2) return null;
    const i = index.eraOrder.indexOf(era);
    const next = i >= 0 ? index.eraOrder[i + 1] : null;
    return next && eraSortKey(next)[0] === family ? next : null;
}

/**
 * Works out whether the era is ending, and if so where the story goes next. The bot is shown a menu of the
 * current era only, so without this nothing tells it that the next scene belongs to another era: it stays on the
 * old code, and none of the new era's entries can load.
 * @returns {{era: string, title: string, last: object, atLast: boolean, scenes: {doc: object, opening: boolean}[]}|null}
 */
function eraEnding(index, era, eraIndex, choice, progress, state, cfg) {
    const nextEra = followingEra(index, era);
    const nextIndex = nextEra ? index.eras.get(nextEra) : null;
    if (!nextIndex?.ordered.length || !eraIndex.ordered.length) return null;
    // Where the story has got to: the scene the bot names now, or the furthest one it has named in this era.
    const named = [choice.status === 'chosen' ? choice.doc : null, progress?.furthest ? eraIndex.byCode.get(progress.furthest) : null];
    const at = Math.max(-1, ...named.filter(Boolean).map(doc => eraIndex.ordered.indexOf(doc)));
    const left = eraIndex.ordered.length - 1 - at;
    if (at < 0 || left >= ERA_END_ZONE) return null;
    // The next era's scenes that fit what is going on now, then the scene it opens with.
    const scenes = [];
    for (const s of rankScenes(index, nextEra, state, { ...cfg, neighbourEras: false })) {
        if (scenes.length >= NEXT_ERA_SCENES - 1) break;
        if (s.doc.recap || (s.names < 1 && s.line < 0.5)) continue;
        scenes.push({ doc: s.doc, opening: false });
    }
    for (const doc of nextIndex.ordered) {
        if (scenes.length >= Math.max(scenes.filter(x => !x.opening).length + 1, 3)) break;
        if (!scenes.some(x => x.doc === doc)) scenes.push({ doc, opening: true });
    }
    return { era: nextEra, title: nextIndex.overview?.title ?? '', last: eraIndex.ordered[eraIndex.ordered.length - 1], atLast: left === 0, scenes };
}

/**
 * Writes the scene menu the bot is shown.
 * @param {{era: string, current: object|null, next: object[], opening: object[], others: object[], ending?: object|null}} menu
 *   Entries with `code`, `title`, `chapterTitle`; `ending` as eraEnding returns it, with brief entries
 * @returns {string} Empty when there is nothing to offer
 */
export function formatMenu(menu) {
    const first = menu.current ?? menu.next[0] ?? menu.opening[0] ?? menu.others[0];
    if (!first) return '';
    // A chapter's title is given once, on the first of its scenes.
    let named = new Set();
    const menuLine = doc => {
        const chapter = doc.code.split('.')[0];
        const withChapter = doc.chapterTitle && doc.chapterTitle !== doc.title && !named.has(chapter);
        named.add(chapter);
        return `${doc.code} ${doc.title}${withChapter ? ` (chapter ${chapter}: ${doc.chapterTitle})` : ''}`;
    };
    const lines = [
        `[Canon scene menu for ${menu.era}. This is routing data for you, not story text: never show or mention it.`,
        `In the MHA_CURRENT comment that ends your reply, write Scene={code} as the first item after the bar, for example: <!-- MHA_CURRENT ${menu.era} | Scene=${first.code}; {assignments}; Cast: {names} -->`,
        'The code belongs in that comment only: keep it out of the HUD\'s Scene line and out of the story.',
        'Use the code of the scene below that your reply plays out. When the reply moves on to another listed scene, use that one. When it is an original scene that none of them describes, write Scene=none.',
    ];
    if (menu.current) lines.push(`Current: ${menuLine(menu.current)}`);
    for (const doc of menu.next) lines.push(`Next: ${menuLine(doc)}`);
    for (const doc of menu.opening) lines.push(`The era opens with: ${menuLine(doc)}`);
    for (const doc of menu.others) lines.push(`${menu.current ? 'Also possible' : 'Possible'}: ${menuLine(doc)}`);
    const ending = menu.ending;
    if (ending?.scenes.length) {
        // The next era numbers its chapters from 01 again, so its chapter titles are given afresh.
        named = new Set();
        const where = ending.atLast ? `${ending.last.code} is the last scene of ${menu.era}` : `${menu.era} is almost over: its last scene is ${ending.last.code}`;
        lines.push(
            `${where}. After it the story continues in ${ending.era}${ending.title ? ` (${ending.title})` : ''}, whose scenes have their own codes.`,
            `When your reply plays one of the ${ending.era} scenes below, or the story has otherwise left ${menu.era} behind, change the period in that same reply: write ${ending.era} in place of ${menu.era} in the HUD's Scene line and in the comment, with the new scene's code, for example: <!-- MHA_CURRENT ${ending.era} | Scene=${ending.scenes[0].doc.code}; {assignments}; Cast: {names} -->`,
            `Until then keep ${menu.era}.`,
        );
        for (const { doc, opening } of ending.scenes) lines.push(`${opening ? `${ending.era} opens with` : `In ${ending.era}`}: ${menuLine(doc)}`);
    }
    return `${lines.join('\n')}]`;
}

/**
 * Chooses what the menu offers: the scene the bot last named, the beats that follow it in the book, and the
 * scenes of the era that best match the conversation.
 */
function buildMenu(eraIndex, era, choice, scored, cfg, ending = null) {
    const brief = doc => ({ uid: doc.uid, code: doc.code, title: doc.title, chapterTitle: doc.chapterTitle });
    const current = choice.status === 'chosen' ? choice.doc : null;
    const listed = new Set();
    const next = [];
    if (current) {
        listed.add(current.uid);
        // A recap the bot named has no place in the order, so nothing follows it.
        const at = eraIndex.ordered.indexOf(current);
        for (const doc of at < 0 ? [] : eraIndex.ordered.slice(at + 1, at + 1 + Math.max(0, cfg.menuNext))) {
            next.push(doc);
            listed.add(doc.uid);
        }
    }
    // Without a current scene there is room for more candidates.
    const room = Math.max(0, cfg.menuOthers) + (current ? 0 : Math.max(0, cfg.menuNext));
    const others = [];
    for (const s of scored) {
        if (others.length >= room) break;
        // A recap is reference for after the event, not a scene to play.
        if (s.isNeighbour || s.doc.recap || listed.has(s.doc.uid)) continue;
        // A candidate has to share at least a name with the conversation, or most of the HUD's own line.
        if (s.names < 1 && s.line < 0.5) continue;
        others.push(s.doc);
        listed.add(s.doc.uid);
    }
    // A fresh era with nothing to go on: offer where it begins.
    const opening = !current && !others.length ? eraIndex.ordered.slice(0, 3) : [];
    const menu = {
        era, current: current && brief(current), next: next.map(brief), opening: opening.map(brief), others: others.map(brief),
        ending: ending && { era: ending.era, title: ending.title, atLast: ending.atLast, last: brief(ending.last), scenes: ending.scenes.map(x => ({ doc: brief(x.doc), opening: x.opening })) },
    };
    return { ...menu, text: formatMenu(menu) };
}

/**
 * Chooses which story entries should be active for this turn.
 * @param {ReturnType<typeof buildIndex>} index
 * @param {ReturnType<typeof readState>} state
 * @param {Partial<typeof DEFAULT_SETTINGS>} [settings]
 * @param {{eraOverride?: string|null, pins?: number[], branches?: string[], progress?: ReturnType<typeof readProgress>}} [prefs]
 *   Per-chat choices, and how far the bot has taken the story in this era (see readProgress)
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
    // The scene the bot named in its routing comment. It is loaded as it stands; wording decides the rest.
    const choice = cfg.sceneMenu ? resolveChoice(eraIndex, state.scene, era) : { status: 'off' };
    // When the bot has just called the scene original, only a very clear wording match still gets in.
    const calledOriginal = choice.status === 'none' && choice.age === 0;
    const matchCfg = calledOriginal ? { ...cfg, sensitivity: 'strict' } : cfg;
    const matchLimits = calledOriginal ? SENSITIVITY.strict : limits;
    const scored = rankScenes(index, era, state, matchCfg);
    result.considered = scored.considered;

    const anchor = choice.status === 'chosen' && choice.age <= CHOICE_MAX_AGE && cfg.maxScenes > 0 ? choice.doc : null;
    const anchorScore = anchor ? (scored.find(x => x.doc === anchor)?.combined ?? 0) : 0;
    result.choice = { status: choice.status, raw: choice.raw ?? '', age: choice.age ?? 0, code: choice.doc?.code ?? null, title: choice.doc?.title ?? '', loaded: !!anchor, heldBack: 0 };

    // The bot's era label can lag or run ahead by one, so a neighbouring era's scene is allowed in,
    // but only when it clearly beats everything the labelled era has to offer.
    const bestInEra = scored.find(x => x.passes && !x.isNeighbour)?.combined ?? 0;
    // A recap of the era that follows tells what has not happened yet, however well its wording matches.
    const recapAhead = x => x.isNeighbour && x.doc.recap && compareEras(x.doc.era, era) > 0;
    let passing = scored.filter(x => x.passes && !recapAhead(x) && (!x.isNeighbour || x.combined > bestInEra * NEIGHBOUR_MARGIN));
    if (anchor) {
        const ahead = x => x.doc.era === anchor.era && x.doc.chapter === anchor.chapter && x.doc.position > anchor.position + 1
            && x.combined <= anchorScore * AHEAD_MARGIN;
        result.choice.heldBack = passing.filter(ahead).length;
        passing = passing.filter(x => x.doc !== anchor && !ahead(x));
    }

    // Chapter guard. Wording cannot tell how far the story has got inside an era: a scene from the end of an arc
    // names the same people and places as one from its start. Once the bot uses the scene menu, the furthest
    // chapter it has named is where the story is, and scenes found by wording from well past that stay out.
    // A scene the HUD's own scene line describes is let through, and the bot can always name a later scene
    // from the menu, which moves the story on.
    const progress = cfg.sceneMenu && cfg.holdAhead && eraIndex ? (prefs.progress ?? null) : null;
    if (progress) {
        const chapters = [...new Set(eraIndex.ordered.map(d => d.chapter))].sort((a, b) => a - b);
        const named = Math.max(Number(progress.chapter) || 0, anchor ? anchor.chapter : 0);
        // A chapter number the era does not have counts as the nearest one below it. Nothing named yet in this
        // era means the era has only just begun.
        const reached = chapters.filter(c => c <= named).pop() ?? chapters[0] ?? 0;
        const limit = reached + Math.max(0, Math.round(Number(cfg.aheadChapters)) || 0);
        // A recap counts as the era's last chapter wherever the book files it, and the HUD line does not let it
        // through early.
        const chapterOf = doc => (doc.recap ? Math.max(doc.chapter, eraIndex.lastChapter) : doc.chapter);
        const tooFar = x => !x.isNeighbour && (x.doc.recap || !x.viaLine) && x.doc.era === era && chapterOf(x.doc) > limit;
        result.progress = { chapter: reached, limit, named: named > 0, heldBack: passing.filter(tooFar).length };
        passing = passing.filter(x => !tooFar(x));
    }
    const top = passing[0];
    const best = top?.combined ?? 0;
    if (top) {
        const rank = x => x.combined * (x.doc.era === top.doc.era && x.doc.chapter === top.doc.chapter ? SAME_CHAPTER_BONUS : 1);
        passing.sort((a, b) => rank(b) - rank(a));
    }
    let usedChars = 0;
    let sceneCount = 0;
    if (anchor) {
        pick(anchor, choice.age === 0 ? 'chosen by the bot' : 'chosen by the bot earlier');
        usedChars += anchor.chars;
        sceneCount++;
        // The beat that follows it in the chapter, so the story can move on without waiting a turn for its entry.
        const following = eraIndex.ordered.filter(d => d.chapter === anchor.chapter && d.position > anchor.position).slice(0, Math.max(0, cfg.chosenLookahead));
        for (const doc of following) {
            if (sceneCount >= cfg.maxScenes) break;
            // Only when the conversation has something to do with it (see NEXT_MIN_COVERAGE).
            const support = scored.find(x => x.doc === doc);
            if (!support || (support.coverage < NEXT_MIN_COVERAGE && !support.names)) {
                result.choice.nextHeld = (result.choice.nextHeld ?? 0) + 1;
                continue;
            }
            pick(doc, 'next beat');
            usedChars += doc.chars;
            sceneCount++;
        }
    }
    for (const s of passing) {
        if (sceneCount >= cfg.maxScenes) break;
        if (chosen.has(s.doc.uid)) continue;
        if (s.combined < best * matchLimits.relative) continue;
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
            .filter(d => d.chapter === top.chapter && d.position > top.position && !d.recap)
            .sort((a, b) => a.position - b.position)
            .slice(0, cfg.lookahead);
        for (const doc of following) pick(doc, 'next beat');
    }

    // While the era is ending, the menu also shows where the following one begins.
    const ending = cfg.sceneMenu && eraIndex ? eraEnding(index, era, eraIndex, choice, prefs.progress ?? null, state, cfg) : null;
    result.menu = cfg.sceneMenu && eraIndex ? buildMenu(eraIndex, era, choice, scored, cfg, ending) : null;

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
