/**
 * MHA - Helper Bot Extension — a canon person as a girl or a boy, or under another name.
 *
 * The three books are written for canon: some seventy thousand times they say "he" of Shoto and the men around him.
 * For a story in which Shoto is a girl nobody has to edit them. This module finds the words that mean one person in a
 * page about to be sent and changes them in SillyTavern's copy of it; the lorebook stays as it is.
 *
 * Who a "he" means is worked out from the sentence: who was named last, who is doing something, whose page it is. The
 * weights below were fitted to 17,000 such words that were read one by one for Shoto. Where the books say better
 * (the rule's "her", see `fixes`), that wins.
 *
 * Pure logic, no SillyTavern or DOM dependencies.
 */

const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[.’'`]/g, '').replace(/\s+/g, ' ').trim();
// (A hyphen stays as it is: with the "u" flag an escaped one is an error.)
const escapeRegex = s => s.replace(/[/\\^$*+?.()|[\]{}]/g, '\\$&');

/** The words that change, by the sex the page is written in. "her" and "his" are decided where they stand (see `swapWord`). */
const TO_F = { he: 'she', him: 'her', his: 'her', himself: 'herself', boy: 'girl', man: 'woman', son: 'daughter', brother: 'sister', guy: 'girl', lad: 'lass', nephew: 'niece', grandson: 'granddaughter', sir: 'ma\'am', handsome: 'beautiful', male: 'female', gentleman: 'lady', 'mr.': 'Ms.' };
const TO_M = { she: 'he', her: 'his', hers: 'his', herself: 'himself', girl: 'boy', woman: 'man', daughter: 'son', sister: 'brother', lady: 'gentleman', lass: 'lad', niece: 'nephew', granddaughter: 'grandson', beautiful: 'handsome', pretty: 'good-looking', female: 'male', 'ms.': 'Mr.', 'mrs.': 'Mr.', 'miss': 'Mr.' };
const words = list => new RegExp(`(?<![\\p{L}\\p{N}])(?:${Object.keys(list).map(escapeRegex).join('|')})(?![\\p{L}\\p{N}])`, 'giu');
const RE_M = words(TO_F), RE_F = words(TO_M);
const PRONOUN = /^(?:he|him|his|himself|she|her|hers|herself)$/i;

/** After "her" these show that nothing belongs to her: "hit her and ran" as against "her hand". After "his", that it stands alone. */
const NOT_OWNED = /^(?:[\s]*(?:[.,;:!?)\]”"—–]|$)|\s+(?:a|an|the|this|that|these|those|and|but|or|nor|so|yet|as|if|when|while|who|whom|whose|which|what|where|why|how|because|since|until|before|after|than|though|although|to|too|from|in|into|on|onto|at|with|without|for|of|off|by|up|down|out|over|under|back|away|alone|again|about|against|around|across|along|through|between|behind|beside|near|toward|towards|once|here|there|now|then|instead|anyway|is|was|are|were|be|been|will|would|can|could|has|had|have|may|might|must|should|did|does|do|he|she|it|they|we|you|I|his|her|him|its|their|them|himself|herself|not|never|still|just|only|even|already|soon|either|personally|directly|first|last|enough|every|each|some|any|no|all|both|another|everything|nothing|something|anything|everyone|nobody|someone|somewhere|apart|aside|forward|home|inside|outside|upright|awake|alive|dead|safe|unconscious|free|\p{Lu}[\p{L}]*)\b)/u;

/** "Makes her ask", "saw her dancing": behind these a "her" may have a verb of its own, and then it is "him". */
const LETS = /(?<![\p{L}])(?:(ma(?:ke|kes|de|king)|lets?|letting|help(?:s|ed|ing)?)|se(?:e|es|eing|en)|saw|hear(?:s|d|ing)?|watch(?:es|ed|ing)?|ke(?:ep|eps|pt|eping)|lea(?:ve|ves|ving)|left)\s+$/iu;
/** Words that are only verbs, or adjectives that end the thought; and those that may be a noun as well ("her help"), which count by what follows. */
const VERB = /^\s+(?:feel|follow|practi[sc]e|take|go|see|find|get|move|stand|speak|think|win|write|learn|know|hold|give|eat|do|come|carry|breathe|ask|sit|listen|join|become|lose|forget|understand|remember|recover|decide|choose|say|stay|tell|want|reach|run|live|keep|realize|admit|appear|seem|believe|accept|leave|let|make|put|bring|catch|close|explain|calm\s+down|grow|continue|begin|finish|prepare|protect|survive|escape|arrive|return|notice|imagine|bleed|float|slip|pull|push|throw|choke|faint|suppress|respond|complete|participate|distinguish|receive|swim|blend|stiffen|recogni[sz]e|remain|assume|absorb|discover|enter|evade|calculate|manage|treat|teach|improvise|guide|enjoy|commit|engage|agree|reconsider|abandon|obtain|steer|withdraw|avoid|include|bypass|dismiss|settle|hesitate|hurry|shrink|raise|lower|reopen|transform|burst|incapable|responsible|unable|able|guilty|unsure|aware|independent|immune|dependent|shut|omniscient|absent|sorry|helpless|less|more|willing|easy\s+to|easier\s+to|face\s+(?:the|an?|it|that|this|them))(?![\p{L}'’-])/u;
const VERB_OR_NOUN = /^\s+(?:laugh|help|smile|walk|turn|try|look|use|wait|cry|sleep|fight|talk|act|stop|rest|step|hide|fall|work|train|play|dance|change|answer|hope|call|pass|start|show|scream|shout|jump|visit|study|drink|lead|relax|blush|attempt|risk|claim|trust|hurt|touch|shake|grin|glow|strike|dodge|slide|draw|clear|build|start|care|point|question|charge)(?=(\s*(?:[.,;:!?)]|$)|\s+(?:and|or|again|away)(?!\p{L}))|\s+(?:the|an?|it|this|that|these|those|him|them|out|off|away|up|down|back|into|onto|at|to|again|and|or|her|his|its|their|like|how|what|whether|another|others|someone|somebody|anyone|\p{Lu}\p{Ll}+|[\p{L}]+ly)(?![\p{L}]))/u;
const DOING = /^\s+(?!(?:training|teaching|clothing|hearing|feelings?|meaning|being|timing|understanding|upbringing|morning|evening|building|thing|king|ring|wedding|drawings?|paintings?|surroundings|warning|belongings|landing|reading|footing|bearing|breathing|everything|nothing|offspring|sibling|darling|wing|string|swing|sting|spring|cunning|willing|living|lightning|standing|beginning|ending|opening|remaining|missing|striking|growing|fighting|blinding|lasting|moving|calming|burning|glowing|running|aching|trembling|shaking|bleeding|dying|existing|surviving|following|waking|working|winning|finishing|teasing|singing|cooking|writing|sewing|dressing|coming|going|closing|leading|starting|passing|charming|caring|loving|amazing|exciting|interesting)(?![\p{L}]))\p{Ll}+ing(?![\p{L}'’-])/u;
const HOW = /^\s+(?:\p{Ll}+ly\s+)?(?:uneasy|useful|calm|busy|awake|angry|exposed|vulnerable|eager|mobile|reassuring|happy|sad|nervous|proud|strong|stronger|weak|weaker|sick|tired|dizzy|curious|careful|uncomfortable|furious|afraid|visible|invisible|weightless|innocent|anxious|drowsy|slow|sluggish|easy|easier|hurtful|blank|unseen|hopeful|hesitant|fearless|intangible|recogni[sz]able|gentle|fragile|solemn|impatient|trustworthy|valuable|approachable|present|comfortable|cynical|indifferent|doubtful|sore|quick|attentive|useless|shallow|remarkable|company|alive|quiet|warm|cold|blush|safe|ready|fast|faster|popular|dangerous|different|\p{Ll}+ed)(?=\s*(?:[.,;:!?)]|$)|\s+(?:and|or|but|to|about|when|if|as|because|with|for|in|around|enough|even|at|than|by|while|on|that|until|after|again|of|without|from|how|under)(?![\p{L}]))/u;
const isHim = (before, after) => { const lets = LETS.exec(before); const both = lets && VERB_OR_NOUN.exec(after); return !!lets && (VERB.test(after) || (!!both && (!!lets[1] || both[1] === undefined)) || DOING.test(after) || HOW.test(after)); };

/** One word in the other sex, written as it was: "He" → "She", "HIS" → "HER". `before` tells "makes her ask" from "her ask". */
export function swapWord(word, after, to, before = '') {
    const key = word.toLowerCase();
    let put;
    if (to === 'f') put = key === 'his' && /^\s*(?:[.,;:!?)\]”"—–]|$|(?:and|or|but|is|was|are|were|as|to|in|that|when|than|alone)\b)/.test(after) ? 'hers' : TO_F[key];
    else put = key === 'her' && (NOT_OWNED.test(after) || isHim(before.slice(-20), after)) ? 'him' : TO_M[key];
    if (!put) return word;
    if (word.length > 1 && word === word.toUpperCase() && /\p{L}{2}/u.test(word)) return put.toUpperCase();
    return /^\p{Lu}/u.test(word) ? put[0].toUpperCase() + put.slice(1) : put;
}

/** From this share of the pages that carry a name on, the name is taken for that one person. */
const MOSTLY = 0.75;

/**
 * Everyone the characters book knows by a name: who it is, and "m", "f" or "" for a name that says nothing. `many` marks
 * a name that several people go by.
 * @returns {Map<string, {id: string, sex: string, many: boolean, ids: Set<string>}>}
 */
export function peopleTable(index) {
    if (index.peopleTable) return index.peopleTable;
    const entries = [...index.byUid.values()].filter(e => e.kind !== 'r' && e.names?.length).map(e => ({ sex: e.sex ?? '', names: [...new Set(e.names.map(norm).filter(Boolean))] }));
    // Entries that share a long name are the same person.
    const lead = new Map();
    const root = n => { while (lead.get(n) !== n) n = lead.get(n); return n; };
    const join = (a, b) => { for (const n of [a, b]) if (!lead.has(n)) lead.set(n, n); if (root(a) !== root(b)) lead.set(root(b), root(a)); };
    const long = e => e.names.filter(n => n.includes(' '));
    for (const e of entries) for (const n of long(e)) join(long(e)[0], n);
    // One that has short names only is the person whose name they are, if there is just one.
    const short = new Map();
    for (const e of entries) if (long(e).length) for (const n of e.names) short.set(n, (short.get(n) ?? new Set()).add(root(long(e)[0])));
    const idOf = new Map();
    for (const e of entries) {
        if (long(e).length) { idOf.set(e, long(e)[0]); continue; }
        const theirs = new Set(e.names.flatMap(n => [...(short.get(n) ?? [])]).map(root));
        if (theirs.size === 1) idOf.set(e, [...theirs][0]);
        else { for (const n of e.names) join(e.names[0], n); idOf.set(e, e.names[0]); }
    }
    const count = new Map();
    for (const e of entries) for (const n of e.names) {
        const id = root(idOf.get(e));
        if (!count.has(n)) count.set(n, new Map());
        const c = count.get(n).get(id) ?? { n: 0, sex: '' };
        c.n++;
        c.sex ||= e.sex;
        count.get(n).set(id, c);
    }
    // How many entries somebody has: a main character has dozens, somebody's mother a handful.
    const pages = new Map();
    for (const e of entries) { const id = root(idOf.get(e)); pages.set(id, (pages.get(id) ?? 0) + 1); }
    const table = new Map();
    for (const [n, by] of count) {
        const list = [...by].sort((a, b) => b[1].n - a[1].n);
        const all = list.reduce((sum, [, c]) => sum + c.n, 0);
        const [id, first] = list[0];
        const many = first.n < all * MOSTLY;
        table.set(n, { id, sex: first.sex || (many ? '' : list.find(([, c]) => c.sex)?.[1].sex ?? ''), many, ids: new Set(many ? list.map(x => x[0]) : [id]), pages: many ? 0 : pages.get(id) ?? 0 });
    }
    index.peopleTable = table;
    return table;
}

/** Who goes by a name as it stands in a text. The same few hundred names come up all the time, so what was found is kept. */
const seenIn = new WeakMap();
function whoIs(table, raw) {
    if (!seenIn.has(table)) seenIn.set(table, new Map());
    const seen = seenIn.get(table);
    if (!seen.has(raw)) {
        if (seen.size > 20000) seen.clear();
        seen.set(raw, table.get(norm(raw.replace(/[’']s$/, ''))) ?? null);
    }
    return seen.get(raw);
}

/** Whoever a word like these means is a man (or a woman) without a name. */
const NOUNS_M = /(?<![\p{L}])(?:father|dad|brother|son|husband|uncle|grandfather|grandpa|nephew|grandson|man|boy|guy|gentleman|lad|king|prince)(?![\p{L}])/giu;
const NOUNS_F = /(?<![\p{L}])(?:mother|mom|mum|sister|daughter|wife|aunt|grandmother|grandma|niece|granddaughter|woman|girl|lady|lass|queen|princess)(?![\p{L}])/giu;
const NOUNS_ANY = /(?<![\p{L}])(?:teacher|principal|doctor|chief|officer|policeman|detective|driver|villain|hero|pro|mentor|boss|leader|student|pupil|classmate|friend|child|kid|patient|opponent|attacker|stranger|someone|somebody|anyone|person|reporter|guard|thug|thief|fighter|partner|roommate|listener|speaker|rescuer|victim|enemy|commander|sidekick|examiner|teammate|trainee|recruit|companion|colleague)(?![\p{L}])/giu;
const RE_CAPS = /(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}'’-]*(?:[ .-]+(?:(?:of|the|and|for)[ ]+)?\p{Lu}[\p{L}\p{N}'’-]*)*/gu;
const PREPOSITION = /(?:^|\s)(?:of|to|with|for|from|by|at|on|in|about|against|after|before|behind|between|beside|near|over|under|around|into|toward|towards|without|like|than|through|across|beyond|past|and|or)\s+(?:the\s+|his\s+|her\s+|a\s+|an\s+|their\s+|young\s+|old\s+)*$/i;

/** Reads one line: its sentences, who is named where, and which of them does something. */
function readLine(line, table, sex) {
    const stops = [0];
    for (const m of line.matchAll(/[.!?]+["”’)\]]*\s+|[;]\s+|:\s+/g)) stops.push(m.index + m[0].length);
    const sentenceAt = p => { let s = 0; while (s + 1 < stops.length && stops[s + 1] <= p) s++; return s; };
    const found = [];
    for (const m of line.matchAll(RE_CAPS)) {
        // The longest name of the book from each word on: "Katsuki Bakugo", then "Bakugo".
        const parts = [...m[0].matchAll(/[\p{L}\p{N}'’-]+/gu)];
        for (let i = 0; i < parts.length;) {
            let hit = 0;
            for (let j = Math.min(parts.length, i + 5); j > i && !hit; j--) {
                const from = m.index + parts[i].index, to = m.index + parts[j - 1].index + parts[j - 1][0].length;
                const raw = line.slice(from, to), who = whoIs(table, raw);
                if (!who) continue;
                found.push({ at: from, end: to, id: who.many ? null : who.id, ids: who.ids, sex: who.sex, name: true, owns: /[’']s$/.test(raw) || /^[’']s?\b/.test(line.slice(to)) });
                hit = j - i;
            }
            i += hit || 1;
        }
    }
    const inName = p => found.some(f => f.name && p >= f.at && p < f.end);
    for (const [re, s] of [[NOUNS_M, 'm'], [NOUNS_F, 'f'], [NOUNS_ANY, '']]) for (const m of line.matchAll(re)) {
        if (!inName(m.index)) found.push({ at: m.index, end: m.index + m[0].length, id: `noun ${m[0].toLowerCase()}`, sex: s, name: false, owns: /^[’']s\b/.test(line.slice(m.index + m[0].length)) });
    }
    found.sort((a, b) => a.at - b.at);
    const label = found.find(f => f.name && /^(?:[-•]\s*)?$/.test(line.slice(0, f.at)) && /^[^.!?]{0,60}?:\s/.test(line.slice(f.end)));
    for (const f of found) {
        f.s = sentenceAt(f.at);
        f.side = f.owns || PREPOSITION.test(line.slice(Math.max(0, stops[f.s]), f.at));
        f.rival = f.sex !== (sex === 'm' ? 'f' : 'm');
    }
    return { stops, sentenceAt, found, label };
}

const FEATURES = ['bias', 'own', 'ownAlone', 'label', 'labelOther', 'same', 'prevS', 'before', 'after', 'absent', 'lastIs', 'lastOther', 'lastNameIs', 'lastNameOther', 'subj', 'subjOther', 'subjPrev', 'subjPrevOther', 'tokIs', 'tokOther', 'tokSameIs', 'tokSameOther',
    'him', 'his', 'self', 'noun', 'himSubj', 'himSubjOther', 'hisSubj', 'hisSubjOther', 'selfSubj', 'selfSubjOther', 'heSubj', 'heSubjOther', 'startPrev', 'startPrevOther', 'one', 'two', 'more', 'nounNext', 'nounIs', 'nounOwn', 'story', 'world', 'quote', 'ownLastOther', 'ownSubjOther', 'ownTokOther', 'ownPrevOther', 'near', 'nearOther', 'relOther', 'relIs', 'ownerRival'];

/**
 * What speaks for a word meaning this person.
 * @param {object} L The line, as read by `readLine`
 * @param {{at: number, word: string}} t
 * @param {(m: object) => boolean} isMe
 * @param {{own: boolean, kind: string, ownerRival?: boolean}} page
 * @param {{at: number, s: number, me: boolean}[]} done The words before it in this line, and whether they meant this person
 */
function featuresOf(line, L, t, isMe, page, done) {
    const f = {};
    const s = L.sentenceAt(t.at);
    const w = t.word.toLowerCase();
    const pronoun = PRONOUN.test(w);
    const type = /^(?:he|she)$/.test(w) ? 'he' : /^(?:him)$/.test(w) || (w === 'her' && NOT_OWNED.test(line.slice(t.at + 3))) ? 'him' : /self$/.test(w) ? 'self' : pronoun ? 'his' : 'noun';
    const seen = L.found.filter(m => m.end <= t.at && (isMe(m) || m.rival));
    const here = seen.filter(m => m.s === s), prev = seen.filter(m => m.s === s - 1);
    const subjectOf = list => list.find(m => !m.side) ?? null;
    const subj = subjectOf(here), subjPrev = subjectOf(prev);
    const last = seen.at(-1), lastName = seen.filter(m => m.name).at(-1);
    const tok = done.at(-1), tokSame = tok && tok.s === s ? tok : null;
    // Someone named or meant after the last thing said of this person stands between the two.
    const others = new Set(seen.filter(m => !isMe(m) && (m.name || m.sex)).map(m => m.id ?? 'x')).size;
    f.bias = 1;
    f.own = page.own;
    f.ownerRival = !page.own && page.ownerRival;
    f.ownAlone = page.own && !others;
    f.label = !!L.label && isMe(L.label) && L.label.s < s;
    f.labelOther = !!L.label && !isMe(L.label) && L.label.rival && L.label.s < s;
    f.same = here.some(isMe);
    f.prevS = prev.some(isMe);
    f.before = seen.some(isMe);
    f.after = L.found.some(m => m.at > t.at && m.s === s && isMe(m));
    f.absent = !L.found.some(isMe);
    f.lastIs = !!last && isMe(last);
    f.lastOther = !!last && !isMe(last);
    f.lastNameIs = !!lastName && isMe(lastName);
    f.lastNameOther = !!lastName && !isMe(lastName);
    f.subj = !!subj && isMe(subj);
    f.subjOther = !!subj && !isMe(subj);
    f.subjPrev = !subj && !!subjPrev && isMe(subjPrev);
    f.subjPrevOther = !subj && !!subjPrev && !isMe(subjPrev);
    f.tokIs = !!tok && tok.me && !tokSame;
    f.tokOther = !!tok && !tok.me && !tokSame;
    f.tokSameIs = !!tokSame && tokSame.me;
    f.tokSameOther = !!tokSame && !tokSame.me;
    f.him = type === 'him';
    f.his = type === 'his';
    f.self = type === 'self';
    f.noun = type === 'noun';
    f.himSubj = f.him && f.subj;
    f.himSubjOther = f.him && f.subjOther;
    f.hisSubj = f.his && f.subj;
    f.hisSubjOther = f.his && f.subjOther;
    f.selfSubj = f.self && f.subj;
    f.selfSubjOther = f.self && f.subjOther;
    f.heSubj = type === 'he' && f.subj;
    f.heSubjOther = type === 'he' && f.subjOther;
    const opens = type === 'he' && !here.length && !tokSame;
    f.startPrev = opens && !!subjPrev && isMe(subjPrev);
    f.startPrevOther = opens && !!subjPrev && !isMe(subjPrev);
    f.one = others === 1;
    f.two = others === 2;
    f.more = others > 2;
    if (type === 'noun') {
        const next = L.found.find(m => m.at > t.at);
        f.nounNext = !!next && isMe(next) && /^,?\s*(?:the\s+)?$/.test(line.slice(t.at + t.word.length, next.at));
        const lead = here.filter(isMe).at(-1);
        f.nounIs = !!lead && /^(?:[’']s)?\s*(?:,|is|was|as|remains|seems|looks)\s*(?:like\s+)?(?:a|an|the|his|her|their|not)?\s*(?:[\w-]+,?\s+){0,4}$/i.test(line.slice(lead.end, t.at));
        f.nounOwn = page.own;
    }
    f.story = page.kind === 'story';
    f.world = page.kind === 'world';
    f.quote = /[“"][^”"]*$/.test(line.slice(0, t.at));
    f.ownLastOther = f.own && f.lastOther;
    f.ownSubjOther = f.own && f.subjOther;
    f.ownTokOther = f.own && (f.tokOther || f.tokSameOther);
    f.ownPrevOther = f.own && f.subjPrevOther;
    f.near = !!last && isMe(last) && t.at - last.end < 25;
    f.nearOther = !!last && !isMe(last) && t.at - last.end < 25;
    // "Hawks, who has his own reasons": a relative clause belongs to whoever stands in front of it.
    const rel = last && /^(?:\s*\([^)]*\))?,?\s+(?:who|whose|whom)\b[^,;.]*$/.test(line.slice(last.end, t.at));
    f.relIs = !!rel && isMe(last);
    f.relOther = !!rel && !isMe(last);
    return f;
}

/** Fitted weights, in the order of FEATURES (see the note at the top). */
const WEIGHTS = /* weights */ {"bias":-1.76,"own":-0.25,"ownAlone":4.5,"label":2.11,"labelOther":-0.77,"same":0.83,"prevS":0.07,"before":1.57,"after":-0.87,"absent":0.99,"lastIs":0.31,"lastOther":-0.06,"lastNameIs":0.18,"lastNameOther":-0.68,"subj":-1.77,"subjOther":0.92,"subjPrev":0.06,"subjPrevOther":-0.54,"tokIs":1.29,"tokOther":-0.89,"tokSameIs":1.32,"tokSameOther":-0.72,"him":-0.07,"his":0.42,"self":-0.49,"noun":0.21,"himSubj":1.23,"himSubjOther":-1.12,"hisSubj":2.9,"hisSubjOther":-1.71,"selfSubj":2.77,"selfSubjOther":-1.69,"heSubj":2.01,"heSubjOther":-1.76,"startPrev":0.73,"startPrevOther":-0.4,"one":-0.18,"two":-0.44,"more":-0.89,"nounNext":5.81,"nounIs":0.83,"nounOwn":-4.01,"story":0.01,"world":-0.4,"quote":-1,"ownLastOther":2.76,"ownSubjOther":0.23,"ownTokOther":0.75,"ownPrevOther":1.13,"near":-0.09,"nearOther":0.32,"relOther":0.07,"relIs":-0.05,"ownerRival":-1.6} /* end */;

export const internals = { FEATURES, featuresOf, readLine, WEIGHTS, RE_M, RE_F, norm };

const score = (f, weights) => { let z = 0; for (const k of FEATURES) if (f[k]) z += weights[k] ?? 0; return z; };

/** "Her brother", "Tenya's older brother": whose relative somebody is. The first group is a pronoun, if it is one. */
const OWNED = /(?<![\p{L}])(?:(his|her|my|your)|[\p{L}.]+[’']s?)\s+(?:(?!and\b|or\b)[\p{L}\p{N}-]+,?\s+){0,3}$/iu;
/** Whether a "brother" or a "son" is that of the person in question, and so somebody else. `last`: the last word read before it. */
function isTheirRelative(line, L, t, isMe, last) {
    if (!/^(?:son|daughter|brother|sister|nephew|niece|grandson|granddaughter)$/i.test(t.word)) return false;
    const owned = OWNED.exec(line.slice(0, t.at));
    if (!owned) return false;
    if (owned[1]) return /^(?:my|your)$/i.test(owned[1]) || (last?.at === owned.index && last.me);
    return L.found.some(m => isMe(m) && m.at <= owned.index && m.end >= owned.index + 2);
}

/** Grown people of the cast: on their own pages "a boy" is mostly a pupil, a victim or somebody's child. */
const GROWN = new Set(['all might', 'endeavor', 'shota aizawa', 'hawks', 'all for one', 'gran torino', 'best jeanist', 'sir nighteye', 'tomura shigaraki', 'dabi', 'twice', 'stain', 'mr compress', 'overhaul', 'kai chisaki', 'kurogiri', 'spinner', 'magne', 'giran', 're-destro', 'gentle criminal', 'present mic', 'vlad king', 'fat gum', 'edgeshot', 'kamui woods', 'mirko', 'midnight', 'mt lady', 'ryukyu', 'lady nagant', 'star and stripe', 'nana shimura', 'recovery girl', 'mandalay', 'pixie-bob', 'ragdoll', 'tiger', 'nezu', 'cementoss', 'ectoplasm', 'snipe', 'thirteen', 'naomasa tsukauchi', 'rei todoroki', 'inko midoriya', 'mitsuki bakugo', 'bubble girl', 'rock lock', 'wash', 'gang orca', 'tensei iida', 'la brava', 'burnin']);
/** "As a boy", "was a happy boy", "takes him for its most easy-going boy", and "the boy he had been". */
const IS_BOY = /(?<![\p{L}])(?:(?:as|is|was|be|been|being|becomes?|became|remains|so\s+[\p{L}-]+|(?:counts?|calls?|considers?)\s+(?:him|her))\s+(?:(?:just|only|still|not|once)\s+)?(?:an?|the|its|their|this|that)|(?:like|for)\s+(?:an?|its|their))\s+(?:(?!(?:of|for|with|to|and|or|who|that)\b)[\p{L}-]+,?\s+){0,4}$/iu, WAS_BOY = /^\s+s?he\s+(?:had been|has been|(?:once |still )?(?:was|is)(?=\s*(?:[.,;:!?]|$|in\b|at\b|then\b)))/i;
/** Whether "the boy" on somebody's own page is another one. */
function isOtherBoy(line, t, me) {
    if (!/^(?:boy|girl)$/i.test(t.word)) return false;
    const front = line.slice(0, t.at);
    if (IS_BOY.test(front) || WAS_BOY.test(line.slice(t.at + t.word.length))) return false;
    return me.grown || /(?<![\p{L}])(?:the|this|that|each|every|other|another|second)\s+(?:[\p{L}-]+\s+){0,2}$/iu.test(front);
}

/**
 * Which of a line's words mean one person.
 * @param {string} line
 * @param {{ids: Set<string>, sex: 'm'|'f', grown?: boolean}} me `sex` is what the books have
 * @param {Map} table See peopleTable
 * @param {{own: boolean, kind: string, ownerRival?: boolean}} page
 * @returns {{at: number, word: string, me: boolean, sure: number}[]}
 */
export function whoIsMeant(line, me, table, page, weights = WEIGHTS) {
    const re = me.sex === 'm' ? RE_M : RE_F;
    const tokens = [...line.matchAll(re)].map(m => ({ at: m.index, word: m[0] }));
    if (!tokens.length) return [];
    const L = readLine(line, table, me.sex);
    const isMe = m => m.name && (m.id ? me.ids.has(m.id) : [...(m.ids ?? [])].some(id => me.ids.has(id)));
    if (!page.own && !L.found.some(isMe) && !page.carried) return tokens.map(t => ({ ...t, me: false, sure: 9 }));
    const done = [];
    return tokens.map(t => {
        const z = isTheirRelative(line, L, t, isMe, done.at(-1)) || (page.own && isOtherBoy(line, t, me)) ? -9 : score(featuresOf(line, L, t, isMe, page, done), weights);
        done.push({ at: t.at, s: L.sentenceAt(t.at), me: z > 0 });
        return { ...t, me: z > 0, sure: Math.abs(z) };
    });
}

// ---- whose words change ---------------------------------------------------------------------------------------------

const OTHER = { m: 'f', f: 'm' };
const cap = s => s[0].toUpperCase() + s.slice(1);
const wordsOf = s => String(s ?? '').trim().split(/\s+/).filter(Boolean);
/** Spellings people use that the books do not: "Shouto", "Todoroki Shoto", "Bakugou". */
const spellings = name => {
    const n = norm(name), w = n.split(' ');
    const out = [n];
    if (w.length === 2) out.push(`${w[1]} ${w[0]}`);
    for (const x of [...out]) out.push(x.replace(/ou/g, 'o').replace(/uu/g, 'u'), x.replace(/oh(?= |$)/g, 'o'));
    return [...new Set(out)];
};

/** Only who a name stands for, without gathering their names: quick enough for hundreds of them at once. */
export function idOf(index, name) {
    if (!index?.byName) return null;
    const table = peopleTable(index);
    return spellings(name).map(n => table.get(n)).find(x => x && !x.many)?.id ?? null;
}

/** What the entries call everybody, gathered in one walk through the book: id -> {names, own}. */
function everybodysNames(index, table) {
    if (index.peopleCalled) return index.peopleCalled;
    const all = index.peopleCalled = new Map();
    for (const e of index.byUid.values()) {
        if (e.kind === 'r' || !e.names?.length) continue;
        const here = new Set();
        for (const n of e.names) {
            const plain = norm(n), t = table.get(plain);
            if (!t || t.many) continue;
            if (!all.has(t.id)) all.set(t.id, { names: new Map(), own: new Map() });
            const { names } = all.get(t.id);
            if (!names.has(plain)) names.set(plain, n);
            here.add(t.id);
        }
        if (e.kind !== 'p' || !here.size) continue;
        // The name in front of the title is what the book calls them: "Shoto Todoroki — internship field portrait".
        const lead = String(e.comment ?? '').split(/\s+[—–]\s+/)[0].split(/\s+\/\s+/)[0].trim(), plain = norm(lead);
        for (const id of here) { const { names, own } = all.get(id); if (names.has(plain)) own.set(lead, (own.get(lead) ?? 0) + 1); }
    }
    return all;
}

/**
 * The person of the characters book that a name stands for.
 * @returns {{id: string, label: string, names: string[], sex: string}|null}
 */
export function personOf(index, name) {
    if (!index?.byName) return null;
    const table = peopleTable(index);
    const hit = spellings(name).map(n => table.get(n)).find(x => x && !x.many);
    if (!hit) return null;
    index.peopleNames ??= new Map();
    if (!index.peopleNames.has(hit.id)) {
        const called = everybodysNames(index, table).get(hit.id), names = [...called?.names.values() ?? []], own = called?.own ?? new Map();
        const full = names.filter(n => /^[^\s]+ [^\s]+$/.test(n));
        const label = [...own].sort((a, b) => b[1] - a[1])[0]?.[0] ?? full[0] ?? names[0] ?? name;
        index.peopleNames.set(hit.id, { id: hit.id, label: full.find(n => norm(n).split(' ').includes(norm(label))) ?? label, names, sex: hit.sex });
    }
    return index.peopleNames.get(hit.id);
}

/** Words in front of a name that are no name themselves: "Mr. Compress", "Hero Crust". */
const TITLE = /^(?:Mr|Mrs|Ms|Miss|Mister|Sir|Lady|Dr|Doctor|Professor|Principal|Teacher|Captain|Master|Pro|Hero|Villain|Class|Big|Little|Young|Old)\b/i;
const fullOf = new WeakMap();
/**
 * The names somebody was born with or lives under, given name first: "Tomura Shigaraki" and "Tenko Shimura", "Toshinori
 * Yagi" for All Might. None when the books have only what a hero or a villain is called.
 */
function fullNames(person) {
    if (!fullOf.has(person.names)) {
        const goesBy = w => person.names.some(n => norm(n) === norm(w)), turned = n => wordsOf(n).reverse().join(' ');
        const twos = person.names.filter(n => /^\p{Lu}[\p{L}’'-]* \p{Lu}[\p{L}-]*$/u.test(n) && !TITLE.test(n)).sort((a, b) => /ou|uu/i.test(a) - /ou|uu/i.test(b));
        // Names of that kind are listed family name first as well, or one of the two words stands alone; "All Might" has neither.
        const born = twos.find(n => goesBy(turned(n))) ?? twos.find(n => wordsOf(n).some(goesBy));
        const out = [];
        for (const n of [born, ...twos.filter(x => goesBy(turned(x)) || wordsOf(x).every(goesBy))]) {
            if (n && !out.some(x => [norm(x), norm(turned(x))].includes(norm(n)))) out.push(norm(person.label) === norm(turned(n)) ? person.label : n);
        }
        fullOf.set(person.names, out);
    }
    return fullOf.get(person.names);
}
const bornName = person => fullNames(person)[0] ?? null;
/** Two ways of writing one name: "Bakugo", "Bakugou". */
const same = (a, b) => spellings(a).includes(norm(b)) || spellings(b).includes(norm(a));
const OF_A_FAMILY = ['family', 'house', 'household', 'home', 'estate', 'residence', 'siblings', 'children', 'brothers', 'sisters', 'kids', 'parents', 'clan', 'name', 'line', 'bloodline', 'blood'];
/** Words beside which a name of theirs is somebody else's: "Enji" and "Todoroki", "Ishiyama" and "Ken"; "Fa Jin" is a Quirk. */
function besides(table, id, word) {
    const out = new Set(norm(word) === 'jin' ? ['fa'] : []);
    for (const [name, x] of table) {
        const w = name.split(' ');
        if (w.length === 2 && !x.ids.has(id) && w.includes(norm(word)) && !w.some(y => NO_NAME.test(cap(y)))) out.add(w[0] === norm(word) ? w[1] : w[0]);
    }
    return [...out];
}
/** How many letters two names begin with alike, if that is enough to take one for a form of the other: "Toshinori", "Toshiko". */
const alike = (name, other) => { const a = norm(name), b = norm(other); let n = 0; while (n < a.length && a[n] === b[n]) n++; return n >= Math.min(3, a.length) ? n : 0; };

/**
 * Which words of a person's names a new name takes the place of: "Shoko" for "Shoto Todoroki" → [["Shoto", "Shoko"]].
 * A third element lists the words beside which it is not theirs (see besides).
 */
export function renames(index, person, left, newName) {
    const to = wordsOf(newName);
    if (!to.length) return [];
    const typed = spellings(left), asTyped = wordsOf(left);
    const goesBy = w => person.names.some(n => norm(n) === norm(w));
    const written = person.names.find(n => typed.includes(norm(n))) ?? person.label, hero = wordsOf(written);
    const fulls = fullNames(person).map(wordsOf), born = fulls[0];
    // The full name that was typed, or that the word typed is a part of. None: it is what a hero or a villain is called.
    const from = fulls.find(f => typed.includes(norm(f.join(' ')))) ?? (hero.length === 1 ? fulls.find(f => f.some(w => norm(w) === norm(written))) : undefined);
    const pairs = [];
    const put = (a, b, more = []) => {
        if (!a || !b || norm(a) === norm(b) || pairs.some(([x]) => norm(x) === norm(a))) return;
        const not = wordsOf(a).length === 1 ? [...besides(peopleTable(index), person.id, a), ...more] : [];
        pairs.push(not.length ? [a, b, not] : [a, b]);
    };
    if (to.length === 1) {
        // One new word is the given name. For somebody typed by a hero name it may be a form of that instead ("Magne = Magnus"),
        // or take its place ("Hawks = Falcon").
        const given = (from ?? born)?.[0];
        const best = from ? null : [given, ...hero.filter(goesBy)].filter(Boolean).map(w => [alike(w, to[0]), w]).sort((a, b) => b[0] - a[0])[0];
        if (best?.[0]) put(best[1], to[0]);
        // ("Star" alone is the beginning of "Star and Stripe" and an ordinary word.)
        else if (given && (from || hero.length > 1 || person.names.some(n => wordsOf(n).length > 2 && norm(wordsOf(n)[0]) === norm(written)))) put(given, to[0]);
        else put(written, to[0]);
        return pairs;
    }
    const shares = (a, b) => a.some(w => b.some(x => same(w, x)));
    const likeBorn = !!born && to.some(x => alike(born[0], x));
    // Several, for somebody typed by a hero name of several: another form of that, "Mr. Compress = Lady Compress".
    const form = !from && hero.length > 1 && shares(hero, to) && !likeBorn;
    // Else word for word with the full name that shares one with them ("Toya Todoroki" for "Toyoko Todoroki", not "Dabi").
    const full = form ? null : [from, ...fulls].find(f => f && shares(f, to)) ?? from ?? (likeBorn ? born : null);
    if (!full) {
        put(written, to.join(' '));
        return pairs;
    }
    // The family name may come first: "Todoroki Shoto = Todoroki Shoko".
    const [given, family] = full, first = to[0], last = to.at(-1);
    const asBook = same(first, given) || same(last, family), turned = same(first, family) || same(last, given);
    const [newGiven, newFamily] = !asBook && (turned || (asTyped.length === 2 && same(asTyped[0], family) && same(asTyped[1], given))) ? [last, first] : [first, last];
    put(given, newGiven);
    if (!same(family, newFamily)) put(family, newFamily, OF_A_FAMILY);
    return pairs;
}

const SAYS_F = String.raw`(?:female|girl|woman|lady|she\/her|fem)`;
const SAYS_M = String.raw`(?:male|boy|man|guy|he\/him|masc)`;
const readSex = s => (new RegExp(`^${SAYS_F}$|^f$`, 'i').test(s) ? 'f' : new RegExp(`^${SAYS_M}$|^m$`, 'i').test(s) ? 'm' : '');

/** The longest description of one person that is sent, in characters: some 700 words. */
export const LOOKS_MAX = 4000;
/** What a description starts with. After a new name a comma, a bracket or a dash will do as well: no name has one in it. */
const DESCRIBED = /[:;：；]/, AFTER_NAME = /[,，(（]|\s[-–—]\s/;

/**
 * Reads the lines of the "Gender swap" field: "Shoto Todoroki", "Shoto Todoroki = Shoko", "Shoto = Shoko; short hair".
 * @param {string[]} lines
 * @returns {{name: string, newName: string, looks: string, to: string, cut: boolean}[]} `cut`: the description was too long
 */
export function parseSwaps(lines) {
    const out = [];
    for (const raw of lines ?? []) {
        const line = String(raw ?? '').replace(/^\s*[-•*]\s*/, '').trim();
        if (!line) continue;
        const at = line.search(DESCRIBED);
        let looks = at < 0 ? '' : line.slice(at + 1).trim();
        let head = (at < 0 ? line : line.slice(0, at)).trim(), to = '';
        head = head.replace(/\(([^)]*)\)/g, (all, x) => { const s = readSex(x.trim()); if (s) { to = s; return ' '; } return all; });
        // (Not "Lady": that is Lady Nagant's name.)
        head = head.replace(new RegExp(`^(${SAYS_F.slice(3, -1).replace('|lady', '')}|${SAYS_M.slice(3, -1)})(?:\\s+|!)`, 'i'), (all, x) => { to = readSex(x); return ''; });
        let [left, right = ''] = head.split(/\s*(?:=>|->|→|=)\s*/);
        const more = AFTER_NAME.exec(right);
        if (more) {
            const rest = right.slice(more.index + more[0].length) + (at < 0 ? '' : `${line[at]} ${looks}`);
            looks = (/[(（]/.test(more[0]) ? rest.replace(/[)）]/, '') : rest).trim();
            right = right.slice(0, more.index);
        }
        // "= girl", "= a boy" say what they are and not what they are called; "= a girl named Shoko" and "= female Shoko" say both.
        const kind = new RegExp(String.raw`^(?:an?\s+|the\s+)?(${SAYS_F}|${SAYS_M}|[fm])(?:\s+version)?(?:\s+(?:named|called)\s+(.+))?$`, 'i').exec(right.trim());
        const front = /^(girl|female|fem|boy|male|masc)[ !]\s*(?=\p{Lu})/u.exec(right.trim());
        if (kind) { to = readSex(kind[1]); right = kind[2] ?? ''; }
        else if (front) { to = readSex(front[1]); right = right.trim().slice(front[0].length); }
        else if (/^(?:the\s+)?(?:gender[- ]?(?:swap(?:ped)?|bent|bend)|swap(?:ped)?|rule[- ]?63|opposite(?:\s+(?:sex|gender))?)$/i.test(right.trim())) right = '';
        const name = left.replace(/\s+/g, ' ').trim(), cut = looks.length > LOOKS_MAX;
        if (cut) looks = `${looks.slice(0, LOOKS_MAX).replace(/\s+\S*$/, '')} …`;
        let newName = right.replace(/\s+/g, ' ').trim().slice(0, 60);
        // "shoko": a name all the same, and it is going to stand on every page.
        if (newName === newName.toLowerCase()) newName = newName.replace(/(?<![\p{L}'’])\p{Ll}/gu, c => c.toUpperCase());
        if (name) out.push({ name, newName, looks, to, cut });
    }
    return out.slice(0, 20);
}

const NAME = String.raw`(\p{Lu}[\p{L}'’-]*(?:[ ]\p{Lu}[\p{L}'’-]*){0,2})`;
const F_WORD = '[Gg]irl|GIRL|[Ww]oman|WOMAN|[Ff]emale|FEMALE|[Ss]he/[Hh]er|daughter|sister|wife|girlfriend|fianc[ée]e|lady|heroine|princess', M_WORD = '[Bb]oy|BOY|[Mm]an|MAN|[Mm]ale|MALE|[Hh]e/[Hh]im|son|brother|husband|boyfriend|fianc[ée]|gentleman|prince';
const ENDS = String.raw`(?![’']s)(?=\s*(?:[.,;:!?)\]"”*]|$|\n|(?:and|who|in|with|of|from|at|here|version|instead|now|but|she|he|named|called|since|through|whose|like|just|rather|this|by|for|to|too|as well|again|after all)\b))`;
/** "A female All Might fan", "the female Hawks agency intern" are somebody else as well. */
const NOT_THEM = /^(?:['’]s)?[ -](?:(?:agency|office|family|hero|merch\w*)[ -])?(?:fan(?:girl|boy)?s?|intern|sidekick|agency|student|pupil|trainee|apprentice|stan|admirer|follower|worshipp?er|supporter|relative|cousin|descendant|heir|heiress|clone|copycat|cosplayer|impersonator|lookalike|wannabe|employee|assistant|member|child|kid|sibling|family)\b/i;
/** "The only woman Hawks trusts" is somebody else. */
const WHOM = '(?:[Oo]nly|[Ff]irst|[Ll]ast|[Oo]ther|[Aa]nother|[Ee]very|[Ee]ach|[Aa]ny|[Oo]ne|[Nn]o)';
/** "Shoto (16, a quiet girl)": what stands in brackets behind a name. Read part by part, see `saidInBrackets`. */
const BRACKET_MAX = 300, BRACKETS = new RegExp(String.raw`(?<![\p{L}])${NAME}\s*[([]([^()[\]\n]{1,${BRACKET_MAX}})`, 'gu');
const KIN = { f: 'daughter|sister|wife|girlfriend|fianc[ée]e', m: 'son|brother|husband|boyfriend|fianc[ée]' };
/**
 * A part of a bracket that says of whoever stands in front of it what they are, the surest first: "female", "now a boy"; "a quiet girl";
 * "a girl with red hair", "the daughter of Endeavor"; "my twin sister".
 */
const HEADS = Object.fromEntries(['f', 'm'].map(s => {
    const plain = s === 'f' ? 'girl|woman|female|lady|heroine' : 'boy|man|male|guy|gentleman', pair = s === 'f' ? 'she(?:/hers?){1,2}' : 'he(?:/hi[ms]){1,2}', alone = s === 'f' ? 'she' : 'he';
    const was = 'is|was|now|actually|always|here|still|also|born|really|secretly', is = String.raw`(?:(?:s?he(?:\s+(?:is|was)|['’]s)|${was})\s+){0,3}`, age = String.raw`(?:\d{1,3}(?:[- ]years?[- ]old)?[\s/]+)?`;
    const kind = '(?:(?:twin|older|elder|eldest|oldest|younger|youngest|little|big|baby|only|adopted|adoptive|foster|half|step|new|ex|secret|future|former|late|dear|beloved|childhood)[ -]){0,2}';
    const end = String.raw`(?=\s*(?:$|[/!?]|(?:here|now|instead|version|too|as well|from birth|by birth|since birth|(?:in|for) (?:this|my|our)\b)))`;
    const a = String.raw`^${is}${age}an?\s+(?:(?!(?:of|for|with|to|from|by|in|on|at|like|as|than|and|or|not)\b)[\p{L}-]+\s+){0,3}`;
    return [s, [
        new RegExp(String.raw`^${is}${age}(?:${plain}|${pair})${end}`, 'iu'),
        new RegExp(String.raw`(?:${a}(?:${plain})|^${alone})${end}`, 'iu'),
        // Something about her may stand behind "a girl", as long as it is not about him.
        new RegExp(String.raw`${a}(?:(?:${KIN[s]})${end}|(?:${plain}|${KIN[s]})(?=\s+(?:with|who|of|aged)\b(?!.*\b(?:${s === 'f' ? 'he|him|his' : 'she|her|hers'})\b)))`, 'iu'),
        new RegExp(String.raw`^(?:(?:${was})\s+){0,2}(?:(?:my|your|our|his|her|their|the|\p{L}[\p{L}-]*(?:\s\p{Lu}[\p{L}-]*)?['’]s)\s+)?${kind}(?:step|half-)?(?:${KIN[s]})${end}`, 'u'),
    ]];
}));
/** Initials: "A.F.O.", "P.L.F.", "M. Power". Their letters say nothing of anybody. */
const INITIALS = /(?<![\p{L}\p{N}])(?:(?:\p{Lu}\.[ ]?){2,}(?:\p{Lu}(?![\p{L}]))?|\p{Lu}\.(?=[ ]?\p{Lu}\p{Ll}))/gu;
/** Where a part of a bracket ends. Not at the dot of "1.56 m". */
const PART_ENDS = /\s*[,;]\s*|\s*[.!?]+(?:\s+|$)|\s+[–—-]\s+/;
const AGE = /^\d{1,2}(?:[- ]?(?:years?(?:[- ]old)?|yo|y\/o))?$/i;
/** What makes a part of a bracket tell of something, or of somebody else: "saved two hostages", "lives with his father". */
const TELLS = /(?<![\p{L}])(?:of|for|with|to|from|by|in|on|at|and|or|his|her|their|him|them|who|whom|that|not|has|had|have|is|was|are|were|been|met|lost|found|took|led|saw|knew|fought|left|hurt|won|beat|kept|held|told|gave|got|made|went|came|did|will|would|shot|hid|sent|taught|brought|[\p{L}-]+(?:ed|ing)|(?:grand|step|half-)?(?:mother|father|son|daughter|sister|brother)s?|parents?|siblings?|twins?|wi(?:fe|ves)|husbands?|(?:girl|boy)?friends?|fianc[ée]e?s?|famil(?:y|ies)|aunts?|uncles?|cousins?|child(?:ren)?|kids?|bab(?:y|ies)|girls?|boys?|wom[ae]n|m[ae]n|people|hostages?|civilians?)(?![\p{L}])|^\p{L}*[^s\P{L}]s\s/iu;
const A_TITLE = /^(?:Hero|Heroine|Student|Pro|Villain|Vigilante|Class|Course|Quirk|Quirkless|School|High|UA)$/;
const SHE = /\b(?:she|her|hers|herself)\b/i, HE = /\b(?:he|him|his|himself)\b/i;
/** Whether a text speaks of its people as "she" only ("f"), or as "he" only. */
const speaksAs = (text, sex) => (sex === 'f' ? SHE : HE).test(text) && !(sex === 'f' ? HE : SHE).test(text), speaksAgainst = (text, to) => speaksAs(text, OTHER[to]);
/** Whoever "disguised as Izuku, male" is said of is no man. */
const PRETENDS = /\b(?:disguis|pretend|transform|shape|impersonat|pos(?:e|es|ed|ing)\b|looks?\b|looking|dress|cosplay|copie[sd]|copying)/i;
/**
 * Whether what stands in brackets behind a name says that its owner is a girl ("f") or a boy ("m"). The word has to head a part of
 * its own: "father, trained his daughter from the age of five", "saved the girl Eri" and "killed by Toya, her son" tell of others, and
 * so do "saved two hostages, a girl, and a clerk" and "visits his mother, his sister, and Natsuo".
 * @param {boolean} noted A note of the bot's: there only what says so outright counts, no relative and no letter without an age
 * @param {(name: string) => boolean} someone Whether that is somebody's name
 */
function saidInBrackets(text, to, noted, someone) {
    const raw = text.replace(INITIALS, 'xx ').split(PART_ENDS).map(x => x.trim()).filter(Boolean), isAge = x => AGE.test(x ?? '');
    // (What is cut off in the middle of a word may look like "he" or "man".)
    if (text.length >= BRACKET_MAX) raw.pop();
    const parts = raw.map(x => x.replace(/^\p{Lu}(?=\p{Ll})/u, c => c.toLowerCase()));
    /** Whether all that stands in front of a part is an age, "quiet", "hero student" and the like. */
    const nothingElse = i => raw.slice(0, i).every(x => {
        const w = x.split(/\s+/);
        return isAge(x) || (w.length < 5 && !/^\p{Lu}$/u.test(x) && !TELLS.test(x) && !someone(x) && !w.some((y, k) => k && /^\p{Lu}\p{Ll}/u.test(y) && !A_TITLE.test(y)));
    });
    const letter = to.toUpperCase(), capital = new RegExp(String.raw`^(?:\d{1,2}\s*/?\s*)?${letter}(?=\s*(?:$|/))`, 'u'), small = new RegExp(String.raw`^(?:\d{1,2}\s*/\s*)?${to}(?:\s*/\s*\d{1,2})?$`, 'u');
    return parts.some((part, i) => {
        const hit = HEADS[to].findIndex(re => re.test(part)), first = !i || nothingElse(i);
        const beside = isAge(raw[i - 1]) || isAge(raw[i + 1]);
        if (noted) return hit === 0 ? first || speaksAs(text, to) : first && (!i || !speaksAgainst(text, to)) && (hit === 1 || (capital.test(part) && (beside || /\d/.test(part))));
        if (hit === 0) return first || (!speaksAgainst(text, to) && !PRETENDS.test(raw.slice(0, i).join(', ')));
        if (hit > 0) return first && (hit < 3 || !/^(?:his|her|their)\s/i.test(part) || raw.slice(0, i).every(isAge));
        // "(F, 16)", "(hero student, F)", "(16/f)", and not "A, F and C", "6 m".
        return first && (capital.test(part) || (small.test(part) && (part.includes('/') || beside)));
    });
}
/** Ways of saying in passing that somebody of canon is a girl or a boy in this story. The name is the first group. */
const SAID = ['f', 'm'].map(s => {
    const adjective = s === 'f' ? '[Ff]emale|FEMALE|[Ff]em|FEM' : '[Mm]ale|MALE|[Mm]asc', person = s === 'f' ? '[Gg]irl|woman|lady' : '[Bb]oy|man';
    const noun = s === 'f' ? F_WORD : M_WORD;
    return { to: s, list: [
        new RegExp(String.raw`(?<![\p{L}])(?<!${WHOM}[ ])(?:${adjective})(?:!|[ ]|-)(?:version of |!)?${NAME}`, 'gu'),
        // "A girl Izuku", and not "the girl Izuku likes" or "a girl Izuku met".
        new RegExp(String.raw`(?<![\p{L}])(?<!(?:${WHOM}|[Tt]he|[Tt]hat|[Tt]his)[ ])(?:${person})(?:!|[ ]|-)(?:version of |!)?${NAME}(?![\p{L}])${ENDS}`, 'gu'),
        BRACKETS,
        new RegExp(String.raw`(?<![\p{L}])${NAME}(?:,[^.,\n]{0,50},|\s*\([^)]{0,60}\))?\s+(?:is|was|being|are)\s+(?:(?:actually|now|always|born|also|really|secretly|here|instead|in this story|in this world|in this AU|\p{L}+ly|very much|still|once|cis|trans)\s+)*(?:(?:an?|the|my|his|her|their|our|your)\s+(?:(?!not\b|never\b|no\b|like\b|as\b|than\b|with\b|to\b|for\b|and\b|or\b|the\b|an?\b|my\b|his\b|her\b|their\b|our\b|your\b|dressed\b|disguised\b|afraid\b|about\b)[\p{L}-]+\s+){0,2})?(?:${noun})${ENDS}`, 'gu'),
    ] };
});
const SWAPPED = [
    new RegExp(String.raw`(?<![\p{L}])(?:[Gg]ender[- ]?(?:bent|bend|bended|swapped|swap|flipped)|[Rr]ule[- ]?63|[Ss]ex[- ]?swapped)(?:!|[ ]|-)(?:version of |!|of )?${NAME}`, 'gu'),
    new RegExp(String.raw`(?<![\p{L}])${NAME}\s*[([,:-]?\s*(?:(?:is|was|but|has been)\s+)?(?:gender[- ]?(?:bent|bend|bended|swapped|swap|flipped)|rule[- ]?63|sex[- ]?swapped)\b`, 'gu'),
];
/** Capitalised words beside a name that are not part of it. */
const NO_NAME = /^(?:Now|Here|So|And|But|Or|Also|Then|In|On|At|Of|Since|While|Because|When|If|Is|Our|My|His|Her|Their|Your|The|This|That|With|As|Yes|No|Well|Note|Setting|Story|Canon|Only|Even|Both|Where|Meet|Pro|Hero|Heroine|Villain|Student|Class|Mr|Mrs|Ms|Miss|Dr|Sir|Young|Little|Big|Old|Baby|Child|Adult|Teen|Teenage|Kid|Dear|Poor|Future|Version|Number|One|Dark|Evil|Quirkless|Alternate|Actually|Basically|Apparently|Technically|Obviously|Currently|Today|Plus|However|Anyway|Remember|Okay|Ok|Oh|Hey|Sensei|Senpai|San|Kun|Chan|Sama|(?!OC$)\p{Lu}{2,}|\p{Lu})$/u;
const NOT_MEANT = /\b(?:wish(?:es|ed)?|hop(?:e|es|ing)|dream\w*|pretend\w*|imagin\w*|dress\w*|disguis\w*|cosplay\w*|joke\w*|teas\w*|mistak\w*|if only|as if|as though|thinks?|thought|call(?:s|ed)?|acts?|looks?)\b[^.!?\n]*$/i;
/** What stands in front of "a female Shoto Todoroki" when that is who is described: nothing, "I am", "Shoko Todoroki (", "Playing as". */
const IS_ME = /^\W*(?:(?:i|she|he|they|you|user)\b\W*)?(?:(?:am|is|are|m|be|play|plays|playing|as)\b\W*)*(?:(?:just|basically|simply|essentially|actually|literally)\s+)?(?:(?:an?|the|my)\s+)?$/i;
/** And what does not stand behind it then: "Female Shoto Todoroki is my twin". */
const NOT_ME = /^\W*(?:s|is|was|has|had|will|lives|my|her|his|their|and\s+(?:i|me|her|his|my))\b/i;
const NAMED = /^[^.!?\n]{0,30}?\b(?:named|called)\s+(\p{Lu}[\p{L}'’-]*(?:\s\p{Lu}[\p{L}'’-]*)?)/u;

/**
 * Gender swaps a text of the player's states: "Shoto is a girl", "fem!Shoto", "genderbent Shoto Todoroki".
 * @param {ReturnType<import('./characters.js').buildCharacterIndex>} index
 * @param {string} text
 * @param {string} [called] Whom the text describes, when it is a persona's
 * @param {boolean} [noted] Whether it is a note of the bot's: those are long and tell of many others, so only what says so outright counts
 * @returns {{name: string, newName: string, looks: string, to: string, self: string}[]} `self`: whether they are that person themself, "yes" or "maybe"
 */
export function swapsSaid(index, text, called = '', noted = false) {
    const out = [];
    const source = String(text ?? '');
    if (!source || !index?.byName) return out;
    /**
     * Whether one word of several is this person. "Kiyomi Todoroki", "Kiyomi (Kiki) Todoroki", "Mrs. Bakugo" and "Shoto Yamada"
     * are somebody else, and nothing is said of Shoto; "Quirkless Izuku", "the Winged Hero Hawks" and "Aizawa Sensei" are them.
     */
    const isThem = (person, w, i, before) => {
        const word = norm(w[i]), fulls = fullNames(person).map(n => wordsOf(n).map(norm));
        // In a line of capitals a name looks like "AU".
        const plain = x => NO_NAME.test(/^\p{Lu}{2,}$/u.test(w[i]) ? cap(x.toLowerCase()) : x);
        if (/^(?:Jr|Junior|Sr|Senior|II|III)$/i.test(w[i + 1] ?? '')) return false;
        if (!fulls.some(f => f[1] === word)) return !fulls.some(f => f[0] === word) || !w[i + 1] || plain(w[i + 1]);
        if (w.some((x, k) => k !== i && !plain(x))) return false;
        const front = [before, ...w.slice(0, i)].join(i ? ' ' : '');
        const title = /\b(Mr|Mister|Mrs|Ms|Miss|Madame?)\.?\s*$/i.exec(front)?.[1];
        if (title && (besides(peopleTable(index), person.id, w[i]).length || /^(?:mr|mister)$/i.test(title) !== (person.sex === 'm'))) return false;
        const nicknamed = /(\p{Lu}[\p{L}'’-]*)\s+["“”'‘’([][^"“”()[\]\n]{1,30}["“”'’)\]]\s*$/u.exec(front)?.[1];
        return !nicknamed || personOf(index, `${nicknamed} ${w[i]}`)?.id === person.id;
    };
    const take = (m, to, self = false, whole = false) => {
        const front = source.slice(0, m.index), after = source.slice(m.index + m[0].length);
        const before = front.slice(-80).split(/[.!?\n]/).at(-1).replace(called || /^(?!)/, 'I');
        if (NOT_MEANT.test(before)) return;
        // The longest part of the capitalised words that is somebody: "Now Shoto Todoroki".
        const w = m[1].split(' ');
        for (let len = w.length; len > 0; len--) for (let i = 0; i + len <= w.length; i++) {
            const name = w.slice(i, i + len).join(' ');
            // A name of one word that is an ordinary word as well ("Star", "Twice") is not enough.
            if (len === 1 && (name.length < 3 || /^(?:Star|Twice|Stain|Mic|Spinner|Nomu|High-End|Destro|Class|Pro|Hero|Mount|Mt|The|She|Her|Quirk|Sensei|Eraser|Present|Lock|Rock|Crust|Edge|Ending|End|Slide|Slice|Mustard|Curious|Trumpet|Skeptic|Gentle)$/.test(name))) continue;
            const person = personOf(index, name);
            if (!person?.sex || (len === 1 && !isThem(person, w, i, source.slice(0, m.index + m[0].indexOf(m[1]))))) continue;
            // "She is a female Todoroki": one of the family. "Fem Bakugo" is him all the same, that is how fans write it.
            if (whole && len === 1 && fullNames(person).some(n => norm(wordsOf(n)[1]) === norm(name)) && !fullNames(person).some(n => norm(wordsOf(n)[0]) === norm(name))) continue;
            const way = to || OTHER[person.sex];
            if (way === person.sex || out.some(x => personOf(index, x.name)?.id === person.id)) return;
            // Theirs for sure with a subject ("She is a female …") or as the very first words; further down it may be one of a list.
            const mine = self && IS_ME.test(before) && !NOT_ME.test(after);
            const sure = /\b(?:i|she|he|they|you|user|am|is|are|m|be|plays?|playing|as)\b/i.test(before) || !/\p{L}/u.test(front.replace(/^\W*(?:an?|the|my)\s+$/i, ''));
            out.push({ name, newName: NAMED.exec(after)?.[1] ?? '', looks: '', to: way, self: !mine ? '' : sure ? 'yes' : 'maybe' });
            return;
        }
    };
    // "A female Shoto Todoroki" may be the one who is described; "Shoto Todoroki is a girl" is about somebody else.
    for (const { to, list } of SAID) list.forEach((re, i) => { for (const m of source.matchAll(re)) if ((re === BRACKETS ? saidInBrackets(m[2], to, noted, x => !!personOf(index, x)) : !noted || !speaksAgainst(source, to)) && (i || !NOT_THEM.test(source.slice(m.index + m[0].length)))) take(m, to, i < 2, !i && /male[ -]/i.test(m[0])); });
    SWAPPED.forEach((re, i) => { for (const m of source.matchAll(re)) take(m, '', i === 0); });
    return out;
}

/** What may stand between a field and what it says: "**Gender** | Female", `"gender": "female"`, "Gender("Female")", "<sex>F</sex>". */
const FIELD_GAP = String.raw`[\s*_|:=~→>–—\-"“”'’${'`'}([{<]{0,16}(?:(?:is|are)\s+)?[*_"“([]{0,3}`;
const GENDER_LINE = new RegExp(String.raw`(?<!\p{L})(?:gender(?:\s+identity)?|sex)(?!\p{L})${FIELD_GAP}(?:(?:an?|cis(?:gender)?|trans(?:gender)?|biological(?:ly)?|adult|young|now|born)[\s-]+){0,2}(female|woman|girl|f|male|man|boy|m)\b(?!['’])`, 'giu');
const PRONOUN_LINE = new RegExp(String.raw`(?<!\p{L})pronouns?(?!\p{L})${FIELD_GAP}(she|he)\b`, 'giu');
/** The number in "I. Basic Information", "Part I" and "Type I", which is no "I" of anybody. */
const NUMERAL_I = /^[\s#*_>|(-]*I(?=\s*[.):|–—-])|(?<=\b(?:part|volume|vol\.?|phase|stage|type|chapter|book|act|section|form|level|rank|class|mark|war)\s)I\b/gimu;

/** Words after which a girl or a boy is somebody else: "in love with a girl", "raised by a woman". */
const OF_OTHERS = 'with|to|for|by|of|from|about|after|than|like|not|never|no|and|or|but|dating|loves?|loving|likes?|liking|saw|sees?|met|meets?|saved?|saving|saves|raised|raises|raising|adopted|adopts|protects?|protecting|hates?|marr(?:y|ied)|dressed|disguised|my|your';
const SELF_IS = more => String.raw`\s+(?:(?!(?:${OF_OTHERS})\b)[\w'’-]+,?\s+){0,6}?(girl|woman|boy|man|female|male${more})\b(?!['’]s)`;
/** "You are Katsuki, a girl of sixteen", "I'm the only boy", and in other texts "is a woman", "as a girl", "A girl with a scar". */
const SELF_SAID = new RegExp(String.raw`(?<![\p{L}])(?:you\s+(?:are|were)|you['’]re|i\s+am|i['’]m|i\s+was)${SELF_IS('|daughter|sister|son|brother')}`, 'iu');
const THEY_SAID = new RegExp(String.raw`(?<![\p{L}])(?<!(?<![\p{L}])(?:${OF_OTHERS})\s)(?:is|was|as|an?)${SELF_IS('')}`, 'giu');
/** What stands in front of "daughter" when it is said of the one described: "is the youngest", "is Endeavor's", ". Second". */
const DESCRIBES = /(?:(?:^|[.,:;–—(])\s*(?:(?:the|an?)\s+)?|(?<![\p{L}])(?:is|was|as)\s+(?:(?:the|an?|his|her|their|\p{Lu}[\p{L}-]*(?:\s\p{Lu}[\p{L}-]*)?['’]s)\s+)?)(?:(?:only|first|second|third|fourth|youngest|younger|eldest|elder|oldest|older|last|twin|little|big|adopted|teenage|young|\d{1,2}(?:-year-old)?)\s+){0,3}$/u;
/** Somebody the books do not know: "in love with Mai Aoki", "her sister Hana". */
const NEW_PERSON = new RegExp(String.raw`(?<![\p{L}])(?:${'in love with|crush on|engaged to|married to|friends? with|dating|loves?|likes?|adores?|misses|raises|adopted|protects?|named|called|girlfriend|boyfriend|wife|husband|sister|brother|daughter|son|mother|father|friend|rival|partner'.replace(/(^|\|)(\w)/g, (all, x, c) => `${x}[${c}${c.toUpperCase()}]`)}):?\s+(\p{Lu}\p{Ll}[\p{L}'’-]*)`, 'gu');

/**
 * Which sex the player's own words give the canon person they play: "Gender: Female", "she/her", or how they write of them.
 * A "she" counts only where it can be that person: not in a text that speaks to "you" or as "I", and not after somebody else
 * who may be meant by it ("You are in love with Mai. She sits two rows behind you").
 * @param {string} text
 * @param {Map|null} [table] See peopleTable
 * @param {{id: string}|null} [me] The person played
 * @param {string} [called] The persona's name
 */
export function sexPlayed(text, table = null, me = null, called = '') {
    const s = String(text ?? '').replace(/\{\{user\}\}/gi, called || 'User');
    const mine = new Set(wordsOf(called).map(norm)), isMe = f => (f.id ? f.id === me?.id : !!me && !!f.ids?.has(me.id));
    // In brackets behind a name it is said of that one: "Mai Aoki (she/her)".
    const others = at => { const who = /(\p{Lu}[\p{L}'’-]*)\s*[([][^)\]\n]*$/u.exec(s.slice(0, at))?.[1]; return !!who && !mine.has(norm(who)) && !(table && isMe(whoIs(table, who) ?? {})) && !/^(?:User|Gender|Sex|Pronouns?)$/i.test(who); };
    const first = re => [...s.matchAll(re)].find(m => !others(m.index));
    const given = first(GENDER_LINE) ?? first(PRONOUN_LINE) ?? first(/\b(she|he)\s*\/\s*(?:her|him)\b/gi);
    const sexOf = word => (/^(?:female|woman|girl|f|she|her|hers|herself|daughter|sister)$/i.test(word) ? 'f' : 'm');
    if (given) return sexOf(given[1]);
    // What somebody says in it is in nobody's voice but theirs.
    const plain = s.replace(/["“][^"“”\n]*["”]/g, x => ' '.repeat(x.length)).replace(/\bMy Hero\b/g, 'The Hero');
    // A long description of somebody may have a stray "you" further down, and its chapters are numbered I, II, III.
    const voice = [...plain.replace(NUMERAL_I, x => ' '.repeat(x.length)).matchAll(/(?<![\p{L}])(?:you|your|yours|yourself|i|my|me|myself|mine)(?![\p{L}])/giu)];
    if (voice.length && (voice[0].index < 200 || voice.length * 6 > (plain.match(/\b(?:she|her|hers|herself|he|him|his|himself)\b/gi) ?? []).length)) { const m = SELF_SAID.exec(plain.slice(0, 600)); return m ? sexOf(m[1]) : ''; }
    const count = { f: 0, m: 0 };
    let noun = '';
    // A new paragraph, or a line with a heading of its own ("Looks: …"), is about the one the text describes again.
    for (const part of plain.split(/\n\s*\n|\n(?=\W*[\p{L} ]{2,24}:)/u)) {
        const seen = table ? readLine(part.replace(/\n/g, ' '), table, 'm').found.filter(f => f.name && !isMe(f) && !mine.has(norm(part.slice(f.at, f.end)))) : [];
        const theirs = [...seen, ...[...part.matchAll(NEW_PERSON)].filter(m => !mine.has(norm(m[1])) && !(table && whoIs(table, m[1]))).map(m => ({ at: m.index, sex: '' }))];
        // "Your mother", "a girl from 1-B": but not "is the youngest daughter of", "a girl with a scar".
        const says = [...part.matchAll(THEY_SAID)].map(m => ({ at: m.index + m[0].length - m[1].length, from: m.index, word: m[1] }));
        for (const [re, sex] of [[NOUNS_F, 'f'], [NOUNS_M, 'm']]) for (const m of part.matchAll(re)) if (!says.some(x => x.at === m.index) && !DESCRIBES.test(`${m.index > 80 ? 'x ' : ''}${part.slice(Math.max(0, m.index - 80), m.index)}`)) theirs.push({ at: m.index, sex });
        const names = [...(table ? readLine(part.replace(/\n/g, ' '), table, 'm').found.filter(f => f.name && isMe(f)).map(f => f.at) : []), ...[...part.matchAll(/\p{Lu}[\p{L}'’-]*/gu)].filter(m => mine.has(norm(m[0].replace(/['’]s$/, '')))).map(m => m.index)];
        const free = (at, sex) => { const from = Math.max(-1, ...names.filter(x => x <= at)); return !theirs.some(x => x.at < at && x.at > from && x.sex !== OTHER[sex]); };
        for (const m of part.matchAll(/\b(?:she|her|hers|herself|he|him|his|himself)\b/gi)) if (free(m.index, sexOf(m[0]))) count[sexOf(m[0])]++;
        for (const x of says) if (!noun && free(x.from, sexOf(x.word)) && !NOT_MEANT.test(part.slice(Math.max(0, x.from - 80), x.at))) noun = sexOf(x.word);
    }
    const { f, m } = count;
    if (noun && (noun === 'f' ? f >= m : m >= f)) return noun;
    if (f >= 2 && f >= 4 * m) return 'f';
    if (m >= 2 && m >= 4 * f) return 'm';
    return '';
}

/**
 * Everybody who is of the other sex, or goes by another name, in this chat.
 * @param {ReturnType<import('./characters.js').buildCharacterIndex>|null} index
 * @param {object} x
 * @param {{name: string, newName: string, looks: string, to: string}[]} [x.set] The player's lines (see parseSwaps)
 * @param {string[]} [x.off] Ids the player has switched off: nothing found in the chat switches them on again
 * @param {string[]} [x.facts]
 * @param {{name: string, text: string}|null} [x.persona]
 * @param {string} [x.setup] The player's first messages
 * @param {{name: string|null}|null} [x.played] Whom the player plays (see whoIsPlayed in characters.js)
 * @param {{name: string, text: string}[]} [x.notes] What the bot has noted on people, the player's own included
 * @returns {{id: string, label: string, names: string[], sex: string, to: string, rename: string[][], looks: string, from: string, player: boolean}[]}
 */
export function swapsNow(index, x) {
    const out = [];
    if (!index?.byName) return out;
    const off = new Set(x.off ?? []);
    const add = (s, from) => {
        const person = personOf(index, s.name);
        if (!person || out.some(o => o.id === person.id)) return;
        // (A line written for every chat can be taken back in one story; one written here is meant.)
        if ((from !== 'you' || x.shared) && off.has(person.id)) return;
        const to = s.to || OTHER[person.sex] || 'f';
        const rename = renames(index, person, s.name, s.newName);
        if (to === person.sex && !rename.length && !s.looks) return;
        // "Magne" is called that in the note as well, with the name of the book beside it.
        const typed = person.names.find(n => spellings(s.name).includes(norm(n)));
        const shown = !typed || wordsOf(typed).every(w => wordsOf(person.label).some(l => norm(l) === norm(w))) ? person.label : `${typed} (${person.label})`;
        out.push({ ...person, shown, to, rename, looks: s.looks ?? '', from, player: !!x.played?.name && personOf(index, x.played.name)?.id === person.id });
    };
    for (const s of x.set ?? []) add(s, 'you');
    for (const s of swapsSaid(index, (x.facts ?? []).join('\n'))) add(s, 'your facts');
    // The player's own version of somebody: their persona says it, in so many words or by the way it is written.
    const me = x.played?.name ? personOf(index, x.played.name) : null;
    let settled = false;
    if (me?.sex) {
        const own = String(x.persona?.text ?? ''), table = peopleTable(index), how = text => sexPlayed(text, table, me, String(x.persona?.name ?? ''));
        const said = swapsSaid(index, own).find(s => personOf(index, s.name)?.id === me.id)?.to || how(own.length >= 40 ? own : `${own}\n\n${x.setup ?? ''}`);
        settled = !!said;
        const sex = said || how((x.notes ?? []).filter(n => personOf(index, n.name)?.id === me.id).map(n => n.text).join('\n\n'));
        if (sex && sex !== me.sex) {
            // "Shoko Todoroki" played as Shoto Todoroki, or "born Toyoko instead of Toya".
            const called = String(x.persona?.name ?? '').trim();
            const instead = new RegExp(`(?<![\\p{L}])(\\p{Lu}[\\p{L}]+)\\s+(?:instead of|rather than|not|in place of)\\s+(${[...new Set(me.names.flatMap(wordsOf))].filter(w => /^\p{Lu}[\p{L}’']{2,}$/u.test(w)).map(escapeRegex).join('|') || '(?!)'})(?![\\p{L}])`, 'u').exec(own);
            if (instead) add({ name: me.names.find(n => wordsOf(n).length > 1 && wordsOf(n).some(w => norm(w) === norm(instead[2]))) ?? me.label, newName: instead[1], looks: '', to: sex }, 'your persona');
            const full = wordsOf(called).length === 2 && !personOf(index, called) && me.names.some(n => wordsOf(n).length === 2 && wordsOf(n).filter(w => wordsOf(called).some(c => norm(c) === norm(w))).length === 1);
            add({ name: me.label, newName: full ? called : '', looks: '', to: sex }, 'your persona');
        }
    }
    // "Shoko Todoroki is a female Shoto Todoroki": the persona is that person, and its own name is what they go by.
    const called = String(x.persona?.name ?? '').trim(), mine = wordsOf(called);
    for (const s of swapsSaid(index, x.persona?.text, called)) {
        const person = s.self && !s.newName && (mine.length === 1 || !personOf(index, called)) ? personOf(index, s.name) : null;
        const born = person ? wordsOf(bornName(person)) : [], likeIt = !!born.length && mine.some(w => alike(born[0], w));
        const theirs = mine.length === 2 ? born.some(w => mine.some(x => same(w, x))) && (s.self === 'yes' || likeIt) : mine.length === 1 && likeIt;
        add(theirs ? { ...s, newName: called } : s, 'your persona');
    }
    for (const s of swapsSaid(index, x.setup)) add(s, 'your first messages');
    for (const n of x.notes ?? []) {
        const id = personOf(index, n.name)?.id;
        // (What the persona says of the player's own character stands.)
        if (!id || (settled && id === me?.id)) continue;
        for (const s of swapsSaid(index, `${n.name} (${n.text})`, '', true)) if (personOf(index, s.name)?.id === id) add(s, 'the bot\'s note');
    }
    return out;
}

// ---- the pages ------------------------------------------------------------------------------------------------------

/** A short key for a line, to look up what was worked out for it word by word (see tools/girl-table.mjs). */
export function lineKey(line) {
    let a = 0xdeadbeef, b = 0x41c6ce57;
    const s = String(line).trimEnd();
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** How sure the rule has to be before a word is changed: on the person's own pages, and on everybody else's. */
const SURE_OWN = 1, SURE_OTHER = 2;

const finders = new WeakMap();
/** Finds the old name of a pair where it is theirs. */
function finder(pair) {
    if (!finders.has(pair)) {
        const [from, , not] = pair, x = not?.length ? `(?:${not.map(escapeRegex).join('|')})` : '';
        finders.set(pair, new RegExp(`(?<![\\p{L}\\p{N}])${x && `(?<!(?<!\\p{L})${x} )`}${escapeRegex(from)}(?![\\p{L}\\p{N}])${x && `(?! ${x}(?!\\p{L}))`}`, 'giu'));
    }
    return finders.get(pair);
}
/** The line with the new name in place of the old one, in the case it was written in. */
export function renameIn(text, pairs) {
    let out = text;
    for (const pair of pairs ?? []) {
        const [from, to] = pair;
        out = out.replace(finder(pair), m => (m === from ? to : m === from.toUpperCase() ? to.toUpperCase() : m[0] === m[0].toUpperCase() ? to : m));
    }
    return out;
}

/** Finds any name of theirs, whole or a single word of it. */
const patterns = new WeakMap();
function namesOf(s) {
    if (!patterns.has(s)) patterns.set(s, new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...new Set([...s.names, ...s.rename.map(([from]) => from)])].filter(Boolean).map(escapeRegex).join('|')})(?![\\p{L}\\p{N}])`, 'iu'));
    return patterns.get(s);
}

/**
 * Whether a title stays as it is. In front of a name it goes with that name: "Mr." turns in "Mr. Aoyama" when he is the one
 * who is meant, and never in "Mr. Compress" or "Sir Nighteye", where it belongs to a name they made for themselves.
 */
function keepsTitle(s, word, after) {
    if (!/^(?:sir|mr\.?|ms\.?|mrs\.?|miss)$/i.test(word)) return false;
    const next = /^ (\p{Lu}\p{L}*)/u.exec(after)?.[1];
    if (!next) return false;
    if (/^sir$/i.test(word) || !s.names.some(n => wordsOf(n).some(w => norm(w) === norm(next)))) return true;
    const born = s.names.some(n => norm(n) === norm(`${word} ${next}`)) ? bornName(s) : null;
    return !!born && !wordsOf(born).some(w => norm(w) === norm(next));
}

/**
 * Whether a word belongs to a name made of several: "Mt. Lady", "Recovery Girl", "Sad Man's Parade", "His Purple Highness".
 * That is what the story, the Cast line and the books know it by, so it stays, theirs as well.
 */
function inName(line, at, word) {
    if (!/^\p{Lu}\p{Ll}/u.test(word) || /^(?:sir|mr\.?|ms\.?|mrs\.?|miss)$/i.test(word)) return false;
    const front = line.slice(Math.max(0, at - 30), at), after = line.slice(at + word.length);
    if (/^his$/i.test(word)) return /^ Purple Highness/.test(after);
    if (PRONOUN.test(word)) return false;
    return /(?:Mt\.|Mount|\p{Lu}\p{Ll}[\p{L}'’-]*)[ -]$/u.test(front) || /^(?:['’]s)?[ -]\p{Lu}\p{Ll}/u.test(after);
}

/**
 * Whether a page of the story or the world has nobody else on it who could be meant by a "he" of theirs: then it is read like their
 * own. Somebody without a known sex counts, and so does a name the books do not know ("Teruo's slick skin").
 */
function aloneOn(text, s, table) {
    let named = false;
    for (const line of text.split('\n')) {
        const { found } = readLine(line, table, s.sex);
        for (const f of found) {
            if (f.name && f.id === s.id) named = true;
            else if (f.sex !== OTHER[s.sex]) return false;
        }
        for (const m of line.matchAll(/(?<![\p{L}])\p{Lu}\p{Ll}+(?=['’]s(?![\p{L}]))/gu)) if (!whoIs(table, m[0]) && !NO_NAME.test(m[0]) && !/^(?:It|He|She|There|What|Who|How|Let|Today|Tomorrow|School|Everyone|Somebody|Nobody|Someone|One)$/.test(m[0]) && !found.some(f => m.index >= f.at && m.index < f.end)) return false;
    }
    return named;
}

/** The notes to the bot whose lines are put together out of the book's (see formatMenu in core.js, formatFronts and formatHelp in fronts.js). */
const NOTE = /^\[(?:Canon scene menu|Elsewhere right now|Who else can come)/;
/** What stands in front of a line of the book there: "Next: 06.05 ", "In MHA-06: 01.01 ", "- Shoto Todoroki: ". */
const LEAD = /^(?:- [^:\n]{2,200}: |[A-Z][^:\n]{2,60}: \d\d\.\d\d |Seen or heard from a distance: )/;
/**
 * Where such a line holds a line of the book, so that each can be looked up by itself: behind the lead, the front's own name,
 * a title without the chapter's behind it, the chapter's title, and every title in a list of scenes or stages.
 * @returns {[number, number][]} From where to where, in order
 */
function bookParts(line) {
    const out = [], lead = LEAD.exec(line)?.[0], put = (from, to) => { if (to > from) out.push([from, to]); };
    if (line.includes(' · ')) {
        for (const m of line.matchAll(/(?<=(?:: |, then | · )(?:\d\d\.\d\d|\d{1,2}) )(?! )(?:(?! · ).)+?(?= · |\. They have happened|$)/g)) put(m.index, m.index + m[0].length);
        return out;
    }
    if (lead?.startsWith('- ')) put(2, lead.length - 2);
    const chapter = /(?: \((?:chapter \d+|side story): |\bchapter \d+ \()(.+?)\)(?=$|[ .])/.exec(line);
    if (lead) put(lead.length, chapter && chapter.index > lead.length ? chapter.index : line.length);
    if (chapter) { const at = chapter.index + chapter[0].indexOf(chapter[1]); put(at, at + chapter[1].length); }
    return out;
}
/** What a table has for the parts of a line of a note: the line with those that were written anew, and which words of the others mean them. */
function knownParts(line, lines) {
    const done = [];
    let out = '', from = 0;
    for (const [a, b] of bookParts(line)) {
        const known = lines[lineKey(line.slice(a, b))];
        if (known === undefined) continue;
        out += line.slice(from, a);
        const at = out.length;
        out += known[0] === '=' ? known.slice(1) : line.slice(a, b);
        done.push({ from: at, to: out.length, which: known[0] === '=' ? '' : known });
        from = b;
    }
    return { line: out + line.slice(from), done };
}

/** Whose page an entry is: the ids of the people its title or its rule names as its own. */
export function pageOwners(table, names) {
    return new Set((names ?? []).map(n => table.get(norm(n))).filter(x => x && !x.many).map(x => x.id));
}

/**
 * A page's text for a story in which these people are of the other sex or go by another name.
 * @param {string} text
 * @param {ReturnType<typeof swapsNow>} swaps
 * @param {Map} table See peopleTable
 * @param {{kind?: 'characters'|'story'|'world', owners?: Set<string>, ownerSex?: string}} [page]
 * @param {Record<string, Record<string, string>>} [stored] By "id|sex": what was worked out line by line for that person.
 *   For each line's key either "*" (all its words mean them), "" (none do), the numbers of those that do, or "=" and the
 *   line written anew
 */
export function recastText(text, swaps, table, page = {}, stored = {}) {
    if (!text || !swaps?.length) return text;
    // A page that is not theirs and does not name them has nothing to change: that is most of them.
    const here = String(text), note = NOTE.test(here);
    const about = swaps.map(s => ({ s, own: !!page.owners?.has(s.id), me: { sex: s.sex, ids: new Set([s.id]), grown: s.names.some(n => GROWN.has(norm(n))) } }))
        .filter(x => x.own || namesOf(x.s).test(here) || (note && stored[`${x.s.id}|${x.s.to}`]));
    if (!about.length) return text;
    // Where nobody else can be meant, a page that is not theirs is read like one that is.
    if (!note && page.kind && page.kind !== 'characters') for (const x of about) if (!x.own && x.s.sex && x.s.to !== x.s.sex && aloneOn(here, x.s, table)) x.own = true;
    const said = new Set();
    return here.split('\n').map(raw => {
        let line = raw.replace(/\r$/, '');
        const end = raw.slice(line.length);
        if (!line.trim()) return raw;
        const jobs = [];
        for (const x of about) {
            if (x.s.to === x.s.sex || !x.s.sex) continue;
            const lines = stored[`${x.s.id}|${x.s.to}`];
            const known = lines?.[lineKey(line)];
            if (known?.[0] === '=') { line = known.slice(1); continue; }
            const parts = note && lines && known === undefined ? knownParts(line, lines) : null;
            if (parts) line = parts.line;
            jobs.push([x, known, parts?.done ?? []]);
        }
        const changes = [];
        for (const [{ s, own, me }, known, done] of jobs) {
            const re = s.sex === 'm' ? RE_M : RE_F;
            if (known !== undefined) {
                const which = known === '*' ? null : new Set(known.split(',').filter(Boolean).map(Number));
                [...line.matchAll(re)].forEach((m, i) => { if (!which || which.has(i)) changes.push({ at: m.index, word: m[0], to: s.to, sure: 99 }); });
                continue;
            }
            for (const d of done) {
                const which = d.which === '*' ? null : new Set(d.which.split(',').filter(Boolean).map(Number));
                [...line.slice(d.from, d.to).matchAll(re)].forEach((m, i) => { if (!which || which.has(i)) changes.push({ at: d.from + m.index, word: m[0], to: s.to, sure: 99, end: d.to }); });
            }
            // In a list of scenes a "he" is not somebody named in another title.
            if (note && line.includes(' · ')) for (const [from, to] of bookParts(line)) if (!done.some(d => d.from === from) && !namesOf(s).test(line.slice(from, to))) done.push({ from, to, which: '' });
            // (The lines of a note have nothing to do with each other: a "he" is nobody who was named in the one above.)
            const at = { own, kind: page.kind ?? 'characters', ownerRival: !own && page.ownerSex === s.sex, carried: !note && page.kind !== 'characters' && said.has(s.id) };
            for (const t of whoIsMeant(line, me, table, at)) if (t.me && !done.some(d => t.at >= d.from && t.at < d.to) && t.sure >= (own ? SURE_OWN : SURE_OTHER) && !inName(line, t.at, t.word) && !keepsTitle(s, t.word, line.slice(t.at + t.word.length))) changes.push({ at: t.at, word: t.word, to: s.to, sure: t.sure });
            if (page.kind !== 'characters' && namesOf(s).test(line)) said.add(s.id);
        }
        changes.sort((a, b) => a.at - b.at || b.sure - a.sure);
        let out = '', from = 0;
        for (const c of changes) {
            if (c.at < from) continue;
            const after = line.slice(c.at + c.word.length, c.end);
            out += line.slice(from, c.at) + swapWord(c.word, after, c.to, line.slice(0, c.at));
            from = c.at + c.word.length;
        }
        out += line.slice(from);
        for (const { s } of about) if (s.rename.length) out = renameIn(out, s.rename);
        return out + end;
    }).join('\n');
}

/** Whoever has no more entries than this is hardly ever meant by a first name alone (Tomoko Shiretoko is Ragdoll). */
const FEW_PAGES = 22;

/**
 * What was said in the chat under a new name, with the name the books know: "Shoko" → "Shoto". Somebody else may go by
 * that name: next to a person with a few entries (Shoko Haimawari, a mother in Vigilantes) it is the one the player has
 * named so, and next to one of the cast (Mina Ashido) only together with the family name. A whole name of somebody else
 * stays ("Kota Izumi" with an Izuku called Izumi).
 * @returns {((text: string) => string)|null} null when nobody goes by another name
 */
export function canonNames(swaps, table) {
    const pairs = (swaps ?? []).flatMap(s => {
        const mine = Math.max(0, ...s.names.map(n => table.get(norm(n))).filter(t => t?.id === s.id).map(t => t.pages));
        const free = [];
        for (const [from, to] of s.rename) {
            const t = table.get(norm(to));
            const own = !t || (!t.many && t.id === s.id);
            if (own || (!t.many && t.pages <= FEW_PAGES && t.pages * 3 <= mine)) free.push([to, from, besides(table, s.id, to)]);
        }
        if (free.length === s.rename.length) return free;
        const full = s.names.find(n => wordsOf(n).length === 2 && s.rename.some(([from]) => wordsOf(n).includes(from)));
        return full ? [[renameIn(full, s.rename), full], ...free] : free;
    });
    return pairs.length ? text => renameIn(String(text ?? ''), pairs) : null;
}

// ---- the note to the bot --------------------------------------------------------------------------------------------

/**
 * What a period means for somebody of Class 1-A: a grown-up, a small child, a pupil at U.A. in uniform, one who lives in the dormitory.
 * The dormitories open in MHA-10; the first film lies before them. Without a period only what holds from the first school day on is said.
 */
function stageOf(era) {
    const n = Number(/^MHA-(\d+)$/.exec(era ?? '')?.[1] ?? NaN), film = /^MHA-FILM-0*(\d+)$/.exec(era ?? '')?.[1];
    return { grown: n === 24, child: /^MHA-VIG-FB-/.test(era ?? ''), school: !era || !!film || (n >= 2 && n < 24), dorm: film ? film !== '1' : n >= 10 && n < 24 };
}
const SHOTO_KIN = 'the youngest child of Enji and Rei Todoroki and the younger sister of Toya, Fuyumi and Natsuo';
/** People for whom the books' pages were gone through line by line, with what the note says of their looks at each time of their life. */
const SHEETS = {
    'shoto todoroki|f': {
        is: at => (at.grown ? 'a woman' : 'a girl'),
        text: at => {
            if (at.child) return `She is ${SHOTO_KIN}, in these years a small child or not born yet. Hair white on her right and crimson on her left; right eye dark grey, left eye turquoise. The large burn scar round the left eye is there only once this story has come to the day she gets it, at the age of five.`;
            const hair = at.grown ? 'Hair long and straight,' : 'Hair long and straight to the middle of her back, split down the middle,';
            const school = !at.school ? '' : ` At U.A. she wears the girls' uniform${at.dorm ? ' and lives on the girls\' side of Heights Alliance, on the fifth floor with Momo Yaoyorozu and Tsuyu Asui' : ''}${at.dorm ? ', so' : '.'} Class 1-A has thirteen boys and seven girls.`;
            return `She is ${SHOTO_KIN}. ${hair} white on her right and crimson on her left; right eye dark grey, left eye turquoise in a large burn scar${at.school ? '; tall for a girl' : ''}.${school}`;
        },
        short: at => `Youngest child of Enji and Rei Todoroki, younger sister of Toya, Fuyumi and Natsuo.${at.school ? ` At U.A. she wears the girls' uniform${at.dorm ? ' and lives on the girls\' side of Heights Alliance' : ''}.` : ''}`,
        // Feature by feature, with the words that show that the player's own description has it already.
        looks: at => [
            [/\b(?:hair\w*|haired|bald|braid\w*|ponytail|pigtails?|twintails?|bob|bun)\b/i, `hair ${at.child ? '' : 'long and straight, split down the middle, '}white on her right and crimson on her left`],
            [/\b(?:eye[sd]?|eyed|heterochrom\w*)\b/i, 'right eye dark grey, left eye turquoise'],
            [/\b(?:scar\w*|burn(?:s|t|ed)?)\b/i, `a large burn scar round her left eye${at.child ? ', only once this story has come to the day she gets it, at the age of five' : ''}`],
        ],
    },
};

/**
 * The note that tells the bot who is of the other sex or goes by another name here.
 * @param {ReturnType<typeof swapsNow>} swaps
 * @param {(swap: object) => boolean} [isHere] Whether they are in the scene or spoken of: only then the note goes into detail
 * @param {string|null} [era] The period the story stands in: what somebody wears and where they live goes by it
 */
export function formatSwaps(swaps, isHere = () => true, era = null) {
    if (!swaps?.length) return '';
    const at = stageOf(era);
    const lines = [];
    const ways = new Set();
    for (const s of swaps) {
        const name = renameIn(s.shown ?? s.label, s.rename);
        const turned = s.to !== s.sex;
        const [she, her] = s.to === 'f' ? ['she', 'her'] : ['he', 'his'];
        const sheet = turned ? SHEETS[`${s.id}|${s.to}`] : null;
        const parts = [];
        if (turned) { ways.add(s.to); parts.push(`${name} is ${sheet?.is(at) ?? (s.to === 'f' ? 'female' : 'male')} (${she}/${s.to === 'f' ? 'her' : 'him'}) and always has been.`); }
        if (s.rename.length) parts.push(`${cap(turned ? she : 'they')} ${turned ? 'goes' : 'go'} by ${s.rename.map(([from, to]) => `${to} where canon has ${from}`).join(', ')}.`);
        if (isHere(s)) {
            if (s.looks) parts.push(`As the player describes ${turned ? (s.to === 'f' ? 'her' : 'him') : 'them'}: ${s.looks.replace(/[.\s]+$/, '').replace(/([^!?…])$/, '$1.')}`);
            else if (s.player) parts.push(`${turned ? cap(her) : 'Their'} looks are as the player's persona has them.`);
            if (sheet) parts.push(!s.looks && !s.player ? sheet.text(at) : sheet.short(at));
            // What the description says nothing of stays canon's.
            const open = sheet && s.looks && !s.player ? sheet.looks(at).filter(([has]) => !has.test(s.looks)).map(([, is]) => is) : [];
            if (open.length) parts.push(`The rest of her looks: ${open.join('; ')}.`);
            if (!sheet && turned && s.looks && !s.player) parts.push(`Whatever that leaves out of ${her} looks and ways is as canon has it, on ${s.to === 'f' ? 'a girl or a woman' : 'a boy or a man'} of the same age.`);
            if (!sheet && turned && !s.looks && !s.player) parts.push(`${cap(her)} face, colouring, marks and everything ${her} Quirk does to ${s.to === 'f' ? 'her' : 'his'} body are the ones canon gives, on ${s.to === 'f' ? 'a girl or a woman' : 'a boy or a man'} of the same age; uniform, clothes and costume are of the same design in the ${s.to === 'f' ? 'girls\' or women\'s' : 'boys\' or men\'s'} cut.`);
        }
        lines.push(`- ${parts.join(' ')}`);
    }
    if (!ways.size) return `[Names in this story, set by the player. Use them everywhere, whatever an entry says. Never show or mention this note.\n${lines.join('\n')}]`;
    const read = [];
    if (ways.has('f')) read.push('he, him, his, son, brother, boy or man of someone who is female here means her: write she, her, daughter, sister, girl or woman');
    if (ways.has('m')) read.push('she, her, daughter, sister, girl or woman of someone who is male here means him: write he, him, his, son, brother, boy or man');
    return [
        '[Who is who in this story, set by the player. It outranks every lorebook entry. Never show or mention this note.',
        ...lines,
        'For everyone in the story this is how it has always been: nobody finds it remarkable, compares it with anything or explains it. Family, history, character, Quirk, powers and what others feel about them stay as canon and this chat have them.',
        `Entries may still use canon's words. There, ${read.join('; ')}. Where boys and girls or men and women are apart (changing rooms, baths, sides of a dormitory), they are with their own; a scene of canon that needs them with the others happens where everyone can be, or without them.]`,
    ].join('\n');
}
