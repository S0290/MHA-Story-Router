/**
 * MHA - Helper Bot Extension — what-ifs.
 *
 * The three books tell canon. In many stories something canon does to somebody for good never happens: Magne comes
 * out of the meeting with Overhaul alive, Mr. Compress keeps his arm. Every page written for later takes canon's
 * outcome for granted, and a small model believes the page over the chat. So each of the usual divergences has a
 * switch, and the pages carry what they say while it is on:
 *
 *   "edits":  [{ "f": "a sentence of the page", "p": { "MAGNE_ALIVE": "the sentence with her alive", "A+B": "…" },
 *                "n": { "MAGNE_ALIVE": "a line of its own to follow the one that sentence stands in" } }]
 *   "titles": { "COMPRESS_ARM": "the state's title then" }
 *   "unless": "MAGNE_ALIVE"   canon's page, which stays out while the switch is on
 *   "if":     "MAGNE_ALIVE"   a page that exists only then (its rule says `book: "whatif", of: "characters"`, so that
 *                             versions before this one leave it alone)
 *
 * A switch goes on by itself when the chat says so: the bot's answer that a turning point did not happen, its
 * MHA_BRANCHES or Changed note, one of the player's facts, their persona or first messages, or a person whom canon has
 * dead by now standing in one scene after the other. The player can switch any of them on or off by hand.
 *
 * Pure logic, no SillyTavern or DOM dependencies.
 */

export const WHATIF_DEFAULTS = Object.freeze({
    // Switch a what-if on when the chat shows that it holds. Off: only what the player or the bot's comment switches on.
    autoWhatIfs: true,
});

// ---- the table ------------------------------------------------------------------------------------------------------

/** A list of names between the one that matters and what is said of them: "Magne, Twice and Midnight are alive". */
const LIST = String.raw`(?:(?:\s*,\s*(?:and\s+)?|\s+and\s+|\s*[&/]\s*)[A-Z][\w.'’-]*(?:\s+[A-Z][\w.'’-]*){0,2}){0,7}`;
const NOT = String.raw`(?:never|not|did ?n[o'’]?t|does ?n[o'’]?t|do ?n[o'’]?t|was ?n[o'’]?t|is ?n[o'’]?t|were ?n[o'’]?t|has ?n[o'’]?t)`;
const IS = String.raw`(?:(?:is|are|was|were|has|have|had|been|stays?|stayed|remains?|remained|kept|keeps?|still|all|both|actually|very much|['’]s)\s+)*`;
const ALIVE = String.raw`(?:${IS}(?:alive|living|spared|saved|rescued)\b(?!\s+(?:in|with|at|by herself|alone))|${IS}(?:lives|lived)\b(?=\s*(?:[.,;!)]|$|instead|on\b|through|and (?:is|stays|remains|continues)|because|thanks|after))|${IS}surviv(?:ed|es|e|ing)\b(?!\s+(?:on|by|alone))|${IS}${NOT}\s+(?:actually\s+|really\s+)?(?:die[ds]?|dead|killed|be killed|get killed|murdered)\b|makes? it out\b|made it (?:out|through)\b|pulled through\b)`;
const SAVED = String.raw`(?:sav(?:e|ed|es|ing)|rescu(?:e|ed|es|ing)|spar(?:e|ed|es|ing)|reviv(?:e|ed|es|ing)|resurrect\w*|brought back|kept alive|keeps? alive)\s+(?:(?:Big Sis|both|her|him)\s+)?(?:[A-Z][\w.'’-]*(?:\s*,\s*|\s+and\s+|\s*&\s*)){0,4}`;
const NO_DEATH = who => String.raw`(?:prevent|avert|avoid|stop|undo|undid|cheat)\w*\s+(?:the\s+)?(?:death|murder|killing)s?\s+of\s+(?:${who})|(?:prevent|avert|avoid|stop)\w*\s+(?:${who})(?:['’]s)?\s+(?:death|murder|from (?:dying|being killed))|(?:${who})(?:['’]s)?\s+(?:death|murder)\s+(?:never|did ?n[o'’]?t|was (?:prevented|averted|avoided|stopped))`;
const FREE = String.raw`(?:${IS}(?:${NOT}\s+(?:been\s+|get\s+|got\s+)?(?:captured|caught|arrested|imprisoned|jailed|taken(?=\s*(?:[.,;)]|$)))|(?:avoid|evad|escap|dodg)(?:e|ed|es|ing)\s+(?:capture|arrest|the (?:raids?|heroes|police))|got away\b|gets away\b|(?:still\s+)?(?:free|at large)\b(?!\s+(?:to|from|of|time|spirit|will))))`;
const WHOLE = part => String.raw`(?:(?:still\s+|now\s+)?(?:has|have|had|keeps?|kept|retains?|retained)\s+(?:still\s+)?(?:both\s+(?:of\s+)?|all\s+(?:of\s+)?)?(?:(?:his|her|their)\s+)?(?:(?:left|right|real|own|original|two)\s+)*(?:${part})\b(?!\s+(?:blown|cut|torn|replaced|amputated|destroyed|missing|gone))|${NOT}\s+(?:lose|lost|loses)\s+(?:(?:his|her|their|an?|the|any|either)\s+)?(?:(?:left|right|own|lower)\s+)*(?:${part})\b|(?:both\s+)?(?:(?:his|her|their|the)\s+)?(?:(?:left|right)\s+)?(?:${part})\s+(?:is|are|was|were|stays?|remains?|being)?\s*(?:still\s+)?(?:intact|whole|fine|unharmed|unhurt|spared|saved|restored|healed|regrown|regrew|back)\b)`;
const HEALED = (who, part) => String.raw`(?:heal|restor|sav|regr[eo]w|reattach|fix|kept)\w*\s+(?:${who})['’]s\s+(?:\w+\s+){0,2}(?:${part})\b`;

/**
 * Every what-if the books are written for.
 *   from   the last period in which canon has not done it yet, or does it: what the switch changes shows from there on
 *   who    the names it is about, as a pattern; `says` what is said behind the name (or in the bot's note on them);
 *          `also` whole phrases; `later` what counts only in a note made after the turning point
 *   tell   what is true then, for the note to the bot
 *   dead   canon has the person dead from the turning point on
 */
export const WHAT_IFS = Object.freeze([
    { id: 'TENSEI_WHOLE', from: 5, title: 'Tensei Iida is not crippled', name: 'Tensei Iida', tell: 'never crippled; still Ingenium, on duty as before', who: 'Tensei(?: Iida)?', says: `${WHOLE('legs?')}|(?:still\\s+)?(?:walks|can (?:still )?walk)|${IS}${NOT}\\s+(?:paraly[sz]ed|crippled|maimed)|(?:is\\s+)?still (?:Ingenium|a hero|an active hero)`, also: w => `(?:sav|rescu)\\w*\\s+(?:${w})\\s+from\\s+(?:Stain|the Hero Killer)` },
    { id: 'DABI_KNOWN', from: 5, title: 'The Todorokis know that Dabi is Toya', name: 'Dabi', tell: 'his family has known for a long time that he is Toya; the public has not', who: 'Dabi|Toya|Touya', says: `(?:['’]s\\s+)?(?:his\\s+)?(?:whole\\s+)?family (?:already\\s+)?(?:knows?|found out|has learn(?:ed|t))`, also: () => `(?:[Tt]he Todorokis?|(?:[Tt]he|whole|entire|Todoroki) family|Endeavor and (?:the|his) (?:family|kids|children))\\s+(?:already\\s+|all\\s+)?(?:knows?|knew|found out|has learn(?:ed|t)|learn(?:ed|t))\\s+(?:that\\s+)?(?:Dabi|Toya|Touya)\\b` },
    { id: 'STAIN_FREE', from: 6, title: 'Stain gets away in Hosu', name: 'Stain', tell: 'free; he was never arrested in Hosu', who: 'Stain|the Hero Killer|Chizome(?: Akaguro)?', says: FREE },
    { id: 'RAGDOLL_QUIRK', from: 8, title: 'Ragdoll keeps her Quirk', name: 'Ragdoll', tell: 'never carried off by the League; she still has Search', who: 'Ragdoll|Tomoko Shiretoko', says: `${WHOLE('Quirk|Search')}|${NOT}\\s+(?:been\\s+|get\\s+)?(?:kidnapped|abducted|captured|taken)` },
    { id: 'MAGNE_ALIVE', from: 11, title: 'Magne lives', name: 'Magne', tell: 'alive; she came away from the League\'s first meeting with Overhaul and is with the League', who: '(?:Big Sis )?Magne|Kenji Hikiishi|Hikiishi', says: ALIVE, dead: true, later: '(?:still |back )?(?:with|in) the League' },
    { id: 'COMPRESS_ARM', from: 11, title: 'Mr. Compress keeps his left arm', name: 'Mr. Compress', tell: 'still has both of his own arms; his Quirk works through either hand', who: '(?:Mr\\.? )?Compress|Atsuhiro(?: Sako)?|Sako', says: WHOLE('arms?|hands?'), also: w => HEALED(w, 'arms?'), later: '(?:both arms|(?:left )?arm (?:regrown|restored|healed|whole|intact)|unhurt|unharmed|unmaimed)' },
    { id: 'KUROGIRI_FREE', from: 11, title: 'Kurogiri is never caught', name: 'Kurogiri', tell: 'free and with the League; the heroes never caught him and do not know who he was', who: 'Kurogiri', says: FREE, later: '(?:still |back )?(?:free|with the League|at the League)' },
    { id: 'NIGHTEYE_ALIVE', from: 11, title: 'Sir Nighteye lives', name: 'Sir Nighteye', tell: 'alive; he came through the wounds from the raid on the Shie Hassaikai without his left arm, and heads his agency', who: '(?:Sir )?Nighteye|Mirai(?: Sasaki)?', says: ALIVE, dead: true },
    { id: 'MIRIO_QUIRK', from: 11, title: 'Mirio keeps his Quirk', name: 'Mirio Togata', tell: 'never lost Permeation', who: 'Mirio(?: Togata)?|Lemillion|Togata', says: WHOLE('Quirk|powers?|Permeation'), also: w => HEALED(w, 'Quirk|powers?'), later: '(?:Quirk|Permeation) (?:intact|never lost|not lost)' },
    { id: 'GENTLE_FREE', from: 13, title: 'Gentle and La Brava are let go', name: 'Gentle Criminal', tell: 'free, and La Brava with him; they were never arrested', who: 'Gentle(?: Criminal)?|Danjuro(?: Tobita)?|La Brava|Manami(?: Aiba)?', says: `${FREE}|(?:was|were|been)\\s+let go`, also: w => `let\\s+(?:${w})(?:\\s+and\\s+\\w+(?: \\w+)?)?\\s+(?:go|get away|escape)`, later: '(?:free|let go|at large)' },
    { id: 'CURIOUS_ALIVE', from: 16, title: 'Curious lives', name: 'Curious', tell: 'alive; Toga did not kill her at Deika', who: 'Curious|Chitose(?: Kizuki)?|Kizuki', says: ALIVE, dead: true },
    { id: 'REDESTRO_LEGS', from: 16, title: 'Re-Destro keeps his legs', name: 'Re-Destro', tell: 'still has both of his own legs', who: 'Re-?Destro|Rikiya(?: Yotsubashi)?', says: WHOLE('legs?'), also: w => HEALED(w, 'legs?'), later: '(?:both legs|legs (?:regrown|restored|healed|whole|intact)|unhurt|unmaimed)' },
    { id: 'TWICE_ALIVE', from: 18, title: 'Twice lives', name: 'Twice', tell: 'alive; Hawks tried to kill him at Gunga and did not succeed', who: 'Twice|Jin(?: Bubaigawara)?|Bubaigawara', says: ALIVE, dead: true },
    { id: 'HAWKS_WINGS', from: 18, title: 'Hawks\'s wings are not burned', name: 'Hawks', tell: 'his wings were not burned at Gunga; he has all his feathers', who: 'Hawks|Keigo(?: Takami)?', says: WHOLE('wings?|feathers'), also: w => HEALED(w, 'wings?'), later: '(?:both wings|wings (?:regrown|restored|healed|whole|intact|full))' },
    { id: 'COMPRESS_FREE', from: 18, title: 'Mr. Compress gets away from Jaku', name: 'Mr. Compress', tell: 'free; he got away from Jaku with the League', who: '(?:Mr\\.? )?Compress|Atsuhiro(?: Sako)?|Sako', says: FREE, later: '(?:free|escaped|with the League|at the hideout)' },
    { id: 'PLF_FREE', from: 18, title: 'Re-Destro, Geten and Trumpet escape', name: 'Re-Destro', tell: 'free, with Geten and Trumpet; they were not caught at Gunga and lead what is left of the Front from hiding', who: 'Re-?Destro|Rikiya(?: Yotsubashi)?', says: FREE, needs: 2, later: '(?:free|escaped|in hiding|at large)' },
    { id: 'MACHIA_FREE', from: 18, title: 'Gigantomachia is not captured', name: 'Gigantomachia', tell: 'free, hidden in the mountains; he was not captured', who: '(?:Giganto)?[Mm]achia', says: FREE, later: '(?:free|escaped|awake|at large)' },
    { id: 'MIDNIGHT_ALIVE', from: 18, title: 'Midnight lives', name: 'Midnight', tell: 'alive; she was found badly wounded near Gunga and has recovered', who: 'Midnight|Nemuri(?: Kayama)?|Kayama', says: ALIVE, dead: true },
    { id: 'AIZAWA_WHOLE', from: 18, title: 'Aizawa keeps his leg and his eye', name: 'Shota Aizawa', tell: 'still has both legs and both eyes', who: 'Aizawa|Shota Aizawa|Eraser ?[Hh]ead', says: WHOLE('legs?|eyes?'), also: w => HEALED(w, 'legs?|eyes?'), later: '(?:unhurt|unharmed|both (?:legs|eyes))' },
    { id: 'MIRKO_WHOLE', from: 18, title: 'Mirko keeps her arms and legs', name: 'Mirko', tell: 'still has both arms and both legs of her own', who: 'Mirko|Rumi(?: Usagiyama)?|Usagiyama', says: WHOLE('arms?|legs?|limbs?'), also: w => HEALED(w, 'arms?|legs?|limbs?'), later: '(?:unhurt|unharmed|both (?:arms|legs)|all (?:her )?limbs)' },
    { id: 'TORINO_WHOLE', from: 18, title: 'Gran Torino is not crippled', name: 'Gran Torino', tell: 'was not run through at Jaku; he is on his feet', who: '(?:Gran )?Torino|Sorahiko(?: Torino)?', says: `${IS}${NOT}\\s+(?:wounded|crippled|injured|hurt|run through|impaled|bedridden)|(?:is|was|came (?:away|out))\\s+(?:unhurt|unharmed|on his feet)`, later: '(?:unhurt|unharmed|on his feet|came away unhurt)' },
    { id: 'STAR_ALIVE', from: 20, title: 'Star and Stripe lives', name: 'Star and Stripe', tell: 'alive; she came out of the fight with Shigaraki over the sea and reached Japan, and still has New Order', who: 'Star(?: and Stripe)?|Cathleen(?: Bate)?', says: ALIVE, dead: true },
    { id: 'KUROGIRI_LIVES', from: 22, title: 'Kurogiri survives the final war', name: 'Kurogiri', tell: 'alive after the final war, in custody', who: 'Kurogiri', says: ALIVE, dead: true, war: true },
    { id: 'TOGA_ALIVE', from: 22, title: 'Toga survives the final war', name: 'Himiko Toga', tell: 'alive; she was brought to hospital in time', who: '(?:Himiko )?Toga|Himiko', says: ALIVE, dead: true, war: true },
    { id: 'TOMURA_ALIVE', from: 22, title: 'Shigaraki survives the final war', name: 'Tomura Shigaraki', tell: 'alive after the final war, without any Quirk, under guard', who: '(?:Tomura )?Shigaraki|Tomura|Tenko(?: Shimura)?', says: ALIVE, dead: true, war: true },
    { id: 'IZUKU_OFA', from: 22, title: 'Izuku keeps One For All', name: 'Izuku Midoriya', tell: 'still has One For All and all its Quirks', who: 'Izuku(?: Midoriya)?|Deku|Midoriya', says: `${WHOLE('One For All|OFA|Quirks?')}|${NOT}\\s+(?:gave|give|given)\\s+(?:up|away)\\s+(?:One For All|OFA|his Quirk)`, war: true },
    { id: 'BAKUGO_WHOLE', from: 22, title: 'Bakugo\'s heart never stops', name: 'Katsuki Bakugo', tell: 'his heart was never stopped and his right arm never crushed', who: '(?:Katsuki )?Bakugou?|Katsuki|Kacchan', says: `${NOT}\\s+(?:die[ds]?|killed)\\b|heart never stopped|${WHOLE('arms?')}`, war: true },
    { id: 'HAWKS_QUIRK', from: 22, title: 'Hawks keeps his Quirk', name: 'Hawks', tell: 'still has Fierce Wings after the final war', who: 'Hawks|Keigo(?: Takami)?', says: WHOLE('Quirk|Fierce Wings'), war: true },
    { id: 'ENDEAVOR_ARM', from: 22, title: 'Endeavor keeps his right arm', name: 'Endeavor', tell: 'still has both arms after the final war', who: 'Endeavor|Enji(?: Todoroki)?', says: WHOLE('arms?'), also: w => HEALED(w, 'arms?'), war: true },
    { id: 'JIRO_EAR', from: 22, title: 'Jiro keeps her ear', name: 'Kyoka Jiro', tell: 'still has both ears and both Earphone Jacks', who: '(?:Kyoka )?Jiro|Kyoka', says: WHOLE('ears?|(?:Earphone )?Jacks?'), war: true },
].map(Object.freeze));

export const BY_ID = new Map(WHAT_IFS.map(w => [w.id, w]));

/** The story book's other branches: scenes of their own, but no changes on anybody's page. Only what the panel calls them, and from which period on. */
export const BRANCHES = {
    IZUKU_NO_OFA: ['Izuku never gets One For All', 1],
    MIRIO_OFA: ['Mirio is given One For All', 3],
    USJ_CUSTODY: ['Shigaraki is arrested at the U.S.J.', 4],
    KAMINO_AFO: ['All For One kills All Might at Kamino', 9],
    KAMINO_TOMURA: ['Shigaraki kills All Might at Kamino', 9],
    ERI_MISSING: ['Eri is not found at the Shie Hassaikai', 11],
    HOOD_END: ['Hood kills Endeavor at Hakata', 14],
    STAR_EARLY: ['Star and Stripe reaches Japan early', 20],
};

const compiled = new Map();
/** The patterns of one what-if, made once. */
function patterns(w) {
    if (compiled.has(w.id)) return compiled.get(w.id);
    const who = `(?<![\\p{L}])(?:${w.who})(?![\\p{L}])`;
    const p = {
        // "Magne (Kenji Hikiishi), Twice and Midnight are alive"
        said: new RegExp(`${who}(?:\\s*\\([^)]{0,60}\\))?${LIST}(?:\\s*,)?\\s+(?:(?:who|and (?:she|he|they))\\s+)?(?:${w.says})`, 'u'),
        done: w.dead ? new RegExp(`(?:${SAVED}${who}(?!['’]s\\s+(?!life))|${NO_DEATH(w.who)})`, 'u') : null,
        also: w.also ? new RegExp(w.also(who), 'u') : null,
        // In a note on the person themself the name is not said again.
        note: new RegExp(`(?:^|[\\s,;(])(?:${w.says}${w.later ? `|${w.later}` : ''})`, 'iu'),
    };
    compiled.set(w.id, p);
    return p;
}

/** Not a statement of what is so: a wish, a rumour, a condition. */
const UNREAL = /\b(?:if|unless|wish(?:es|ed)?|hop(?:es|ed|ing)|wants?|wanted|would|could|might|maybe|perhaps|dream\w*|pretend\w*|imagin\w*|believ\w*|thinks?|thought|rumou?r\w*|as though|until|try(?:ing)?|tries|tried|goal|plans? to|swore|vow\w*|before)\b/i;
/** "survived the raid at Kamino" says nothing about the final war. */
const OTHER_EVENT = /\bsurviv\w*\s+(?:the|an?|his|her|their)\s+(?!final\b|last\b|war\b|end\b)/i;
const sentences = text => String(text ?? '').split(/(?<=[.!?])\s+|[\n;]+/).map(s => s.trim()).filter(Boolean);

/** Whether a text of the player's says that a what-if holds. `plain` for their list of facts, where every line is one. */
export function saysSo(w, text, plain = false) {
    const p = patterns(w);
    return sentences(text).some(s => {
        const m = p.said.exec(s) ?? p.done?.exec(s) ?? p.also?.exec(s);
        if (!m) return false;
        if (w.war && OTHER_EVENT.test(m[0] + s.slice(m.index + m[0].length))) return false;
        return plain ? !/\b(?:if|unless|wish\w*|hop(?:es|ed|ing)|thinks?|believes?)\b/i.test(s.slice(0, m.index)) : !UNREAL.test(s.slice(0, m.index + m[0].length));
    });
}

/** Words that take somebody further off canon's course than their what-if does. */
const MORE = /\b(?:wound\w*|injur\w*|hurt|crippled|paraly[sz]ed|bedridden|coma|blind|lost|loses|lacks|missing|gone|without|captur\w*|arrested|jailed|prison\w*|custody|cells?|left|leaves|quit|joined|betray\w*|defected|switched|quirkless|dead|died|dies|killed|expelled|retired|corrupted|possessed|brainwashed|pregnant)\b/i;

/**
 * What a note says of a person beyond the what-if that already holds for them: "alive, leads a regiment with Twice"
 * adds nothing that takes them off the course of the what-if's own pages, "alive, lost both legs at Deika" does.
 * @param {Iterable<string>} ids The what-ifs that hold for this person
 * @param {string} text
 * @param {boolean} [answer] The text is the bot's answer to whether the turning point happened: "no, she got away"
 * @returns {boolean} True when the what-if's pages can stand beside the note
 */
export function coveredBy(ids, text, answer = false) {
    const own = [...ids].map(id => BY_ID.get(id)).filter(Boolean);
    if (!own.length) return false;
    const clauses = String(text ?? '').split(/[,;.]|\bbut\b|\band\b/).map(s => s.trim()).filter(Boolean);
    let hit = answer;
    const rest = clauses.filter(c => {
        const said = own.some(w => patterns(w).note.test(c) || patterns(w).said.test(c));
        hit ||= said;
        return !said;
    });
    return hit && !rest.some(c => MORE.test(c) && !new RegExp(`${NOT}\\s+(?:\\w+\\s+){0,3}(?:${MORE.source})`, 'i').test(c));
}

/** Whether a note the bot made on this person says that a what-if holds. */
export const noteSays = (w, text) => patterns(w).note.test(` ${String(text ?? '')}`) && !UNREAL.test(String(text ?? '').slice(0, 40));

// ---- pages ----------------------------------------------------------------------------------------------------------

const asList = v => (Array.isArray(v) ? v : String(v ?? '').split(/[\s,+]+/)).map(x => String(x).trim()).filter(Boolean);

/** Reads what a page's rule says about what-ifs; null for a page that has nothing to say. */
export function whatIfsOf(meta) {
    const when = asList(meta?.if), unless = asList(meta?.unless);
    const by = x => (x && typeof x === 'object' ? Object.entries(x).map(([k, v]) => [asList(k), String(v)]) : []);
    const titles = by(meta?.titles), more = by(meta?.with);
    return when.length || unless.length || titles.length || more.length ? { when, unless, titles, ...(more.length ? { more } : {}) } : null;
}

/** The variant for the switches that are on: the one with the most of them wins. */
function variant(list, active) {
    let best = null;
    for (const [codes, text] of list) if (codes.length && codes.every(c => active.has(c)) && (!best || codes.length > best[0].length)) best = [codes, text];
    return best?.[1];
}

const WORDS = /\s+|[\p{L}\p{N}]+(?:['’.-][\p{L}\p{N}]+)*|[^\s]/gu;

/** Where `to` differs from `from`, as [start, end, words instead] in the words of `from`. */
function hunks(from, to) {
    const n = from.length, m = to.length;
    const len = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) len[i][j] = from[i] === to[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
    const out = [];
    let i = 0, j = 0, open = null;
    while (i < n || j < m) {
        if (i < n && j < m && from[i] === to[j]) { open = null; i++; j++; continue; }
        if (!open) out.push(open = [i, i, []]);
        if (j < m && (i >= n || len[i][j + 1] >= len[i + 1][j])) open[2].push(to[j++]);
        else open[1] = ++i;
    }
    // Changes with less than three words between them are one change: what lines up there does so by chance.
    const joined = [];
    for (const h of out) {
        const last = joined.at(-1), between = last ? from.slice(last[1], h[0]) : [];
        if (last && between.filter(w => /[\p{L}\p{N}]/u.test(w)).length < 3) { last[2].push(...between, ...h[2]); last[1] = h[1]; } else joined.push([h[0], h[1], [...h[2]]]);
    }
    for (const h of joined) {
        while (h[1] > h[0] && h[2].length && from[h[1] - 1] === h[2].at(-1)) { h[1]--; h[2].pop(); }
        while (h[1] > h[0] && h[2].length && from[h[0]] === h[2][0]) { h[0]++; h[2].shift(); }
    }
    return joined;
}

/**
 * One sentence changed in two ways, put together: both changes, when they are in different places of it.
 * @param {string} base The sentence as it stands
 * @param {string} a One changed version
 * @param {string} b The other
 * @returns {string|null} null when both change the same words
 */
export function mergeWords(base, a, b) {
    if (a === b) return a;
    const words = base.match(WORDS) ?? [];
    const one = hunks(words, a.match(WORDS) ?? []), two = hunks(words, b.match(WORDS) ?? []);
    const same = (x, y) => x[0] === y[0] && x[1] === y[1] && x[2].join('') === y[2].join('');
    // Two names put into one list at the same place: "Dabi, Toga, Twice, Spinner" and "Dabi, Toga, Magne, Spinner".
    const names = (x, y) => x[0] === x[1] && y[0] === y[1] && x[0] === y[0] && x[2].includes(',') && y[2].includes(',') && !!x[2][0].trim() === !!y[2][0].trim();
    for (const x of one) for (const y of two) {
        if (same(x, y) || names(x, y)) continue;
        // They need a word between them that stays.
        const gap = x[1] <= y[0] ? words.slice(x[1], y[0]) : y[1] <= x[0] ? words.slice(y[1], x[0]) : [];
        if (!gap.some(w => /[\p{L}\p{N}]/u.test(w))) return null;
    }
    const all = [...one, ...two.filter(y => !one.some(x => same(x, y)))].sort((x, y) => x[0] - y[0]);
    let out = '', from = 0;
    for (const [start, end, put] of all) { out += words.slice(from, start).join('') + put.join(''); from = end; }
    return out + words.slice(from).join('');
}

/**
 * What stands for a sentence with these switches on: the text for the most of them at once, and the changes of the
 * others with it. `missed`, when given, collects the switches whose change could not be put in.
 */
export function together(f, list, active, missed = null) {
    const fits = list.filter(([codes]) => codes.length && codes.every(c => active.has(c))).sort((a, b) => b[0].length - a[0].length);
    if (!fits.length) return undefined;
    let [codes, text] = fits[0];
    codes = new Set(codes);
    for (const [more, other] of fits.slice(1)) {
        if (more.every(c => codes.has(c))) continue;
        for (const c of more) codes.add(c);
        // What did not happen for one of them did not happen at all.
        if (!text || !other) text = '';
        else {
            const both = mergeWords(f, text, other);
            if (both === null) missed?.push(more.join('+'));
            else text = both;
        }
    }
    return text;
}

/** Whether a page may go out with these switches on. */
export const allowed = (w, active) => !w || (w.when.every(c => active.has(c)) && !w.unless.some(c => active.has(c)));
/** The periods (as a mask) in which the page also counts with these switches on. */
export const alsoIn = (w, active) => (w?.more ?? []).reduce((mask, [codes, eras]) => (codes.every(c => active.has(c)) ? mask | BigInt('0x' + eras) : mask), 0n);
/** The page's title then, or null for its own. */
export const titleThen = (w, active) => (w?.titles.length && active.size ? variant(w.titles, active) ?? null : null);

/** A line that is only its label by now, or only its dash: "- Capture (MHA-19):". */
const BARE = /^\s*[-•*]\s*$|^\s*(?:[-•*]\s+)?(?:\*\*[^*]{1,90}\*\*:?|[^.!?:]{1,90}(?:\([^)]*\)\s*)*:)\s*$/;

/**
 * A page's text with the switches that are on.
 * @param {string} text
 * @param {{f: string, p?: Record<string, string>, n?: Record<string, string>}[]|undefined} edits The page's rule's "edits"
 * @param {Set<string>} active
 * @returns {string}
 */
export function applyEdits(text, edits, active) {
    if (!Array.isArray(edits) || !active?.size) return text;
    const jobs = [], more = [];
    for (const e of edits) {
        if (!e?.f) continue;
        const put = together(String(e.f), Object.entries(e.p ?? {}).map(([k, v]) => [asList(k), String(v)]), active);
        if (put !== undefined) jobs.push([String(e.f), put]);
        // A line made for two at once stands in for the ones made for either.
        const next = Object.entries(e.n ?? {}).map(([k, v]) => [asList(k), String(v)]).filter(([codes]) => codes.every(c => active.has(c)));
        for (const [codes, line] of next) if (!next.some(([other]) => other.length > codes.length && codes.every(c => other.includes(c)))) more.push([String(e.f), line]);
    }
    if (!jobs.length && !more.length) return text;
    const nl = text.includes('\r\n') ? '\r\n' : '\n';
    // The longest first, so that a sentence inside a longer one that is replaced whole is left alone.
    jobs.sort((a, b) => b[0].length - a[0].length);
    const out = [];
    for (const line of text.split(/\r?\n/)) {
        let now = line;
        const hits = [];
        for (const [f, put] of jobs) {
            for (let at = line.indexOf(f); at >= 0; at = line.indexOf(f, at + f.length)) {
                const end = at + f.length;
                if (!hits.some(h => at < h.end && end > h.at)) hits.push({ at, end, put });
            }
        }
        if (hits.length) {
            hits.sort((a, b) => a.at - b.at);
            let from = 0;
            now = '';
            for (const h of hits) {
                now += line.slice(from, h.at);
                from = h.end;
                if (h.put) now += h.put;
                // A sentence taken out takes the space behind it along.
                else while (line[from] === ' ') from++;
            }
            now = (now + line.slice(from)).replace(/[ \t]+$/, '');
        }
        if (!hits.length || (now.trim() && !(BARE.test(now) && !BARE.test(line)))) out.push(now);
        for (const [f, next] of more) if (line.includes(f)) out.push(next);
    }
    // Text put in for a line may bring lines of its own.
    return out.join(nl).replace(/\r?\n/g, nl).replace(nl === '\n' ? /\n{3,}/g : /(?:\r\n){3,}/g, nl + nl);
}

// ---- which are on ---------------------------------------------------------------------------------------------------

/** So many replies in which somebody canon has dead stands in the scene say that they live in this story. */
const STANDS_THERE = 8;

/**
 * Works out which what-ifs hold in this chat.
 * @param {object} x
 * @param {string[]} [x.on] Switched on by the player
 * @param {string[]} [x.off] Switched off by the player: nothing in the chat switches them on again
 * @param {string[]} [x.declared] What the bot's MHA_BRANCHES comments say
 * @param {string[]} [x.facts] The player's facts of this story
 * @param {string} [x.persona] The persona's text
 * @param {string} [x.setup] The player's first messages
 * @param {{name: string, text: string, place: number|null, at: number}[]} [x.notes] The bot's Changed notes, oldest first
 * @param {{id: string, yes: boolean, at: number, name: string}[]} [x.answers] Its answers to whether a turning point happened, oldest first
 * @param {(name: string, w: object) => boolean} [x.isAbout] Whether a name in a note is this what-if's person
 * @param {(w: object) => number} [x.stood] In how many replies after the turning point the person was in the scene
 * @returns {Map<string, string>} The ids that are on, each with where that comes from
 */
export function activeWhatIfs(x) {
    const out = new Map();
    const off = new Set(x.off ?? []);
    const put = (id, from) => { if (!off.has(id) && !out.has(id)) out.set(id, from); };
    for (const id of x.on ?? []) put(id, 'you');
    for (const w of WHAT_IFS) {
        if (off.has(w.id) || out.has(w.id)) continue;
        if ((x.facts ?? []).some(line => saysSo(w, line, true))) { put(w.id, 'your facts'); continue; }
        if (saysSo(w, x.persona)) { put(w.id, 'your persona'); continue; }
        if (saysSo(w, x.setup)) { put(w.id, 'your first messages'); continue; }
        // The bot's word: its answer when it was asked, or what it noted by itself, whichever is later.
        const answers = (x.answers ?? []).filter(a => a.id === w.id);
        const last = answers.at(-1);
        const noted = (x.notes ?? []).filter(n => x.isAbout?.(n.name, w) && noteSays(w, n.text) && (n.place === null || n.place >= w.from)).at(-1);
        if (last && !last.yes && (!w.needs || new Set(answers.filter(a => !a.yes).map(a => a.name)).size >= w.needs || new RegExp(`^(?:${w.who})$`, 'u').test(last.name))) { put(w.id, 'the bot\'s answer'); continue; }
        if (noted && !(last?.yes && last.at > noted.at)) { put(w.id, 'the bot\'s note'); continue; }
        if (last?.yes) continue;
        if (w.dead && (x.stood?.(w) ?? 0) >= STANDS_THERE) put(w.id, 'the scenes so far');
    }
    for (const id of x.declared ?? []) put(id, 'the bot');
    return out;
}
