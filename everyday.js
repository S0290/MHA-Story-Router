/**
 * What an ordinary message is about. Nobody names the subject of an everyday page ("Renting a flat"), and no list of
 * signs foresees how people put things, so the words of the message are weighed: each points to some subjects and away
 * from others (everyday.data.js, learned from some thousand written example messages; nothing of any real chat is in it).
 * Pure functions, no page and no SillyTavern.
 */
import { EXAMPLES, SUBJECTS, TOPICS, TOPIC_EXAMPLES, TOPIC_WORDS, WORDS } from './everyday.data.js';

const STOP = new Set(('a an and are as at be been but by did do does for from had has have he her hers him his i if in into is it its just me my of on or our she so some that the their them '
    + 'then there they this to was we were what when which who will with would you your am im ive id ill its thats not no yes can could should about up down out over than too very how why where one really like get got go going '
    + 'said say says ask asks asked tell tells told look looks looked know think want wants right now still again here all any because before after while back').split(' '));

/** The words that count, cut to their stem in a rough way: "rents", "renting" and "rented" are one word. */
export function wordsOf(text) {
    const out = [];
    let last = '';
    for (const raw of String(text ?? '').toLowerCase().replace(/[’`]/g, '\'').match(/[a-zé]+(?:'[a-z]+)?/g) ?? []) {
        const bare = raw.replace(/'(?:s|re|ve|d|ll|m)$/, '').replace(/'/g, '');
        if (bare.length < 2 || STOP.has(bare)) { last = ''; continue; }
        const word = stem(bare);
        out.push(word);
        if (last) out.push(`${last} ${word}`);
        last = word;
    }
    return out;
}

function stem(word) {
    let w = word;
    if (w.length > 4 && /[^aeious]s$/.test(w)) w = w.slice(0, -1);
    else if (w.length > 4 && /[^s]es$/.test(w)) w = w.slice(0, -1);
    if (w.length > 5 && /ing$/.test(w) && /[aeiouy].*ing$/.test(w)) w = w.slice(0, -3);
    else if (w.length > 4 && /ed$/.test(w) && /[aeiouy].*ed$/.test(w)) w = w.slice(0, -2);
    if (w.length > 3 && /([^aeiouls])\1$/.test(w)) w = w.slice(0, -1);
    if (w.length > 3 && /e$/.test(w)) w = w.slice(0, -1);
    return w.length > 3 ? w.replace(/ie?$|y$/, 'i') : w;
}

/** The message in pieces of about two sentences, since a long one is seldom about one thing all the way. */
export function piecesOf(text) {
    const list = String(text ?? '').split(/(?<=[.!?…]["”'*]*)\s+|\n+/).filter(s => s.trim());
    const out = [];
    for (let i = 0; i < list.length; i++) {
        let piece = list[i];
        for (let k = i + 1; k < list.length && piece.length < 90; k++) piece += ` ${list[k]}`;
        out.push(piece);
        if (list[i + 1]) out.push(`${list[i]} ${list[i + 1]}`);
    }
    // A very long message: its end counts most, since that is where players put what they want.
    const all = [...new Set(out)];
    return all.length > 40 ? [...all.slice(0, 8), ...all.slice(-32)] : all;
}

// How often each word stood in the examples of each subject, weighed the way a spam filter does it (naive Bayes).
const FLOOR = 0.1;
// Two tables, apart from each other so that neither takes the other's place: everyday life, and what people ask about the
// world of the heroes (getting into U.A., a licence, the ranking, what happens after an arrest).
const LIFE = { subjects: SUBJECTS, examples: EXAMPLES, lines: WORDS }, HEROES = { subjects: TOPICS, examples: TOPIC_EXAMPLES, lines: TOPIC_WORDS };
function counts(of) {
    if (of.table) return of.table;
    const n = of.subjects.length + 1, words = new Map(), total = new Float64Array(n);
    let all = 0;
    for (const line of of.lines.split('\n')) {
        const [word, inHow, list] = line.split('\t');
        if (!list) continue;
        const per = list.split(' ').map(x => x.split(':')).map(([i, c]) => [Number(i), Number(c) / 100]);
        let sum = 0;
        for (const [i, c] of per) { total[i] += c; sum += c; }
        all += sum;
        words.set(word, { rare: Math.log(of.examples / Number(inHow)) / 5, per, sum });
    }
    const spread = FLOOR * words.size;
    return of.table = { n, words, inside: total.map(t => t + spread), outside: total.map(t => all - t + spread) };
}

/** How likely each subject is for one piece of text; the last place stands for none of them. */
export function weigh(text, aside = '', of = LIFE) {
    const { n, words, inside, outside } = counts(of), score = new Float64Array(n);
    const add = (list, share) => {
        const known = [...new Set(list)].map(w => words.get(w)).filter(Boolean);
        const size = Math.sqrt(known.reduce((q, w) => q + w.rare ** 2, 0)) || 1;
        for (const w of known) {
            const f = share * w.rare / size, seen = new Map(w.per);
            for (let i = 0; i < n; i++) {
                const c = seen.get(i) ?? 0;
                score[i] += f * (Math.log((c + FLOOR) / inside[i]) - Math.log((w.sum - c + FLOOR) / outside[i]));
            }
        }
        return known.length;
    };
    const known = add(wordsOf(text), 1);
    if (aside) add(wordsOf(aside), 0.5);
    const top = Math.max(...score);
    let sum = 0;
    for (let i = 0; i < n; i++) sum += score[i] = Math.exp(score[i] - top);
    for (let i = 0; i < n; i++) score[i] /= sum;
    return { score, known };
}

/** "None of them" counts this much more than in the examples: most messages of a story are about something else. */
const NONE = Math.exp(2);

/**
 * The subjects of a message, the likeliest first and two at most.
 * @param {string} text The player's message
 * @param {string} [aside] The end of the reply before it, which helps a little
 * @param {number} [bar] How sure it has to be (0 to 1) that the message is about an everyday matter at all
 * @returns {{subject: string, sure: number}[]}
 */
export function subjectsOf(text, aside = '', bar = 0.7) {
    const best = new Map(), none = SUBJECTS.length;
    for (const piece of piecesOf(text)) {
        const { score, known } = weigh(piece, aside);
        if (known < 3) continue;
        const all = 1 - score[none] + score[none] * NONE;
        if ((1 - score[none]) / all < bar) continue;
        const [first, second] = [...score.slice(0, none)].map((s, i) => [s / all, i]).sort((a, b) => b[0] - a[0]);
        // Spread thinly over many subjects, it is about none of them.
        if (first[0] < 0.15) continue;
        for (const [sure, i] of [first, second]) if (sure >= Math.max(0.12, first[0] * 0.4)) best.set(i, Math.max(best.get(i) ?? 0, sure));
    }
    return [...best].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([i, sure]) => ({ subject: SUBJECTS[i], sure }));
}

/**
 * What a piece has to show before it is taken for one of the subjects of the second table: how sure it is that it is about
 * any of them, how much of that falls to this one, and how many of its words point there. Such a page is wanted when
 * somebody asks, so what is only told has to show more. Tried out on messages nobody had looked at before.
 */
const ASKS = { any: 0.3, one: 0.2, words: 1 }, TELLS = { any: 0.8, one: 0.3, words: 2 };

/**
 * What a message asks about the world of the heroes, the likeliest first and two at most.
 * @param {string} text The player's message
 * @returns {{subject: string, sure: number}[]} Each subject is a term its pages go by
 */
export function topicsOf(text) {
    const best = new Map(), none = TOPICS.length, { words } = counts(HEROES);
    for (const piece of piecesOf(text)) {
        const { score, known } = weigh(piece, '', HEROES);
        if (known < 3) continue;
        const need = piece.includes('?') ? ASKS : TELLS, all = 1 - score[none] + score[none] * NONE;
        if ((1 - score[none]) / all < need.any) continue;
        const pointing = i => [...new Set(wordsOf(piece))].filter(w => (words.get(w)?.per.find(([k]) => k === i)?.[1] ?? 0) >= 0.12 * (words.get(w)?.sum ?? 1)).length;
        const [first, second] = [...score.slice(0, none)].map((s, i) => [s / all, i]).sort((a, b) => b[0] - a[0]);
        if (first[0] < need.one || pointing(first[1]) < need.words) continue;
        best.set(first[1], Math.max(best.get(first[1]) ?? 0, first[0]));
        if (second[0] >= Math.max(need.one, first[0] * 0.4) && pointing(second[1]) >= need.words) best.set(second[1], Math.max(best.get(second[1]) ?? 0, second[0]));
    }
    return [...best].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([i, sure]) => ({ subject: TOPICS[i], sure }));
}

// ---------------------------------------------------------------------------------------------------------------------
// What a message says outright. Single words mislead where it matters who did it or whether it is wanted at all: a wrist
// broken by a thief is no complaint about the hero who came to help, and a course somebody turns down is not his subject.
// So a few sentences are read for who does what. Where that stays open nothing is said, and the words decide as before.

const any = (...lists) => `(?:${lists.join('|')})`;
const BODY = 'wrists?|arms?|hands?|fingers?|thumbs?|elbows?|shoulders?|collarbones?|ribs?|chest|nose|jaw|tooth|teeth|legs?|knees?|ankles?|foot|feet|toes?|hips?|back|spine|neck|skull|head|face|eyes?|ears?|skin|cheeks?|lips?';
const KIN = 'sons?|daughters?|kids?|child(?:ren)?|baby|mother|father|mum|mom|dad|brothers?|sisters?|wife|husband|friends?|boyfriend|girlfriend|grand(?:ma|pa|mother|father)|uncle|aunt|cousins?|partner';
const WORN = 'aprons?|sleeves?|jackets?|shirts?|gloves?|coats?|uniforms?|trousers|pants|jeans|skirt|dress|overalls|cap|hat|shoes?|boots?|collar|scarf|clothes|clothing|hair(?:net)?|beard|eyebrows?';
const CREW = 'co-?workers?|colleagues?|customers?|guests?|wait(?:er|ress)|cook|chef|foreman|manager|boss|guy|girl|boy|kid|trainee|driver|man|woman|cashier';

// Who is spoken of: a hero, somebody known to be none, or just a person, who may turn out to be a hero ("He's a pro").
const HERO = '(?:hero(?:e?s|ine)?|sidekicks?|pros?|rescuers?)\\b(?![\\s-]+(?:courses?|agenc|schools?|students?|fans?|office|shop|merch|posters?|costumes?|licen|work|system|society|department|killer|names?|figures?|wrestl|gam|player))';
const CROOK = 'villains?|thie(?:f|ves)|robbers?|muggers?|burglars?|crooks?|criminals?|gangsters?|thugs?|attackers?|kidnappers?|pickpockets?|shoplifters?|vandals?|bull(?:y|ies)|stalkers?|(?:robbery|mugging|theft|burglary)';
const PERSON = `m[ae]n|guys?|wom[ae]n|boys?|girls?|lady|dude|person|people|someone|somebody|strangers?|neighbou?rs?|bouncers?|cyclists?|passenger|teachers?|landlord|roommate|flatmate|cops?|officers?|police(?:m[ae]n)?|ex|${CREW}|${KIN}`;
const ACTOR = new RegExp(`\\b(?:(?<hero>${HERO})|(?<crook>${any(CROOK)}\\b)|(?<person>${any(PERSON)}\\b)|(?<they>(?:he|she|they)(?='?(?:s|d|ll|ve|re)?\\b))|(?<self>i|we)\\b)`, 'g');
const IS_HERO = new RegExp(`\\b(?:he|she|they|m[ae]n|guy|wom[ae]n|person)(?:'?s|'?re| is| are| was)? (?:supposed to be |meant to be |also |even |actually )*(?:a|an|the|some|one of the)(?: \\w+){0,2} ${HERO}|\\bin (?:a|the|his|her)(?: \\w+)? (?:cape|costume)\\b`);

const HURT = 'br(?:oke|oken|eaks)|fractur(?:ed|es)|crack(?:ed|s)|crush(?:ed|es)|twist(?:ed|s)|sprain(?:ed|s)|dislocat(?:ed|es)|bruis(?:ed|es)|hurts?|injur(?:ed|es)|tore|torn|tears|ripped|smash(?:ed|es)|bust(?:ed|s)|wrench(?:ed|es)|squash(?:ed|es)|shov(?:ed|es)|push(?:ed|es)|slap(?:ped|s)|punch(?:ed|es)|kick(?:ed|s)|hits?|beats?|beaten|knock(?:ed|s)|threw|thrown|throws|slam(?:med|s)|chok(?:ed|es)|burn(?:ed|t|s)|scratch(?:ed|es)|cuts?|grab(?:bed|s)|manhandled|roughed|swore at|yelled at|insult(?:ed|s)';
const HURT_ME = new RegExp(`\\b(?:${HURT}) (?:up )?(?:(?:two|three|both|one|some|half)(?: of)? )?(me|us|(?:my|our) \\w+(?: \\w+)?)\\b`, 'g');
const HURT_BY = new RegExp(`\\b(i|we|(?:my|our) \\w+(?: \\w+)?) (?:was|were|got|is|am|has been|have been|had been|been) (?:\\w+ly )?(?:${HURT})(?: \\w+){0,4}? by `, 'g');
const SOMEONE = new RegExp(`^(?:me|us|i|we|(?:my|our) (?:\\w+ )?(?:${BODY}|${KIN}))\\b`);
const COMPLAINS = /\breport(?:ed|ing)?\b|\bcomplain|\bconduct\b|\bbehaviou?r\b|\bon record\b|\banswer for\b|\baccountable\b|\bpress charges\b|\bapolog|\bwho (?:do|can|should) (?:i|we) (?:tell|talk to|speak to|go to|see)\b|\bwho handles\b/;
const BLAMES_HERO = new RegExp(`\\b${HERO}(?: \\w+){0,3}? (?:laugh|let\\b|lets\\b|did ?n.?t|did nothing|refused|ignored|stood|watched|swore|insult|yelled|rude|rough|reckless|useless|drunk|wreck|destroy|smash|damag|left)`);

const sentences = text => text.split(/[.!?…]+["”'*)]*(?:\s+|$)|\n+/).map(s => s.replace(/["“”*]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
const actorsIn = text => [...text.matchAll(ACTOR)].map(m => ({ kind: Object.keys(m.groups).find(k => m.groups[k]), at: m.index }));
/** The one kind of people a "he" can stand for in a text, null where there are two. */
const onlyKind = text => { const kinds = new Set(actorsIn(text).map(a => a.kind).filter(k => k !== 'they' && k !== 'self')); return kinds.size === 1 ? [...kinds][0] : null; };

/** Who does what the verb at this place of a sentence says: hero, crook, person, self, or null where it is not clear. */
function doerOf(before, sentence, at, after) {
    const whole = sentence.slice(0, at);
    // The clause the verb stands in, or the whole sentence where the clause names nobody ("That pro, laughing, broke ...").
    const parts = whole.split(/[,;:–—]|\b(?:but|because|when|while|then|before|after|until|so)\b|\band (?=(?:he|she|they|i|we|the|a|that|this|some|my|one)\b)/);
    let clause = parts.at(-1);
    if (!actorsIn(clause).length) clause = whole;
    // "the thief who broke", "the guy that just broke": the one right before it.
    const link = /\b(?:who|that)(?: \w+){0,2} ?$/.exec(clause), named = link ? actorsIn(clause.slice(0, link.index)).slice(-1) : [];
    let list = named.length ? named : actorsIn(clause);
    if (list.length > 1) {
        // "saved me from the thief", "in front of the hero": not the one who acts.
        const acts = list.filter(a => !/\b(?:from|with|by|behind|near|against|at|for|of|to|about)(?: (?:the|a|an|that|this|some|my))?(?: \w+)? $/.test(clause.slice(0, a.at)));
        if (acts.length) list = acts;
    }
    // Something else did it ("the falling beam broke my arm"), or nobody is named in the whole sentence.
    if (!list.length) return /\b(?:the|an?|my|his|her|this|that|some)\b/.test(clause) ? null : onlyKind(before) ?? onlyKind(after);
    const last = list.at(-1);
    if (last.kind === 'they') return onlyKind(`${before} ${whole.slice(0, whole.length - clause.length + last.at)}`) ?? (actorsIn(before).some(a => a.kind !== 'they' && a.kind !== 'self') ? null : onlyKind(after));
    // "That pro grabbed the thief and broke my wrist": the first of them did both.
    if (new Set(list.map(a => a.kind)).size > 1) return /\band(?: \w+)? ?$/.test(clause) ? list[0].kind : list.every(a => a.kind === 'self' || a.kind === last.kind) ? last.kind : null;
    return last.kind;
}

/** A complaint about a hero: 1 where a hero hurt the speaker, who wants it heard; -1 where somebody else did it. */
function complaintIn(text) {
    const list = sentences(text), all = list.join(' . '), isHero = IS_HERO.test(all);
    const sort = kind => (kind === 'person' && isHero ? 'hero' : kind);
    const done = [];
    list.forEach((s, i) => {
        const before = list.slice(0, i).join(' . '), after = list.slice(i + 1).join(' . ');
        for (const m of s.matchAll(HURT_ME)) done.push({ by: sort(doerOf(before, s, m.index, `${s.slice(m.index + m[0].length)} . ${after}`)), body: SOMEONE.test(m[1]), words: m[0] });
        for (const m of s.matchAll(HURT_BY)) done.push({ by: sort(actorsIn(s.slice(m.index + m[0].length)).find(a => a.kind !== 'self')?.kind ?? null), body: SOMEONE.test(m[1]), words: m[0].trim() });
    });
    const hero = done.find(d => d.by === 'hero' && d.body);
    if (hero && COMPLAINS.test(all)) return { is: 1, words: hero.words };
    if (done.some(d => d.by === 'hero') || BLAMES_HERO.test(all)) return null;
    // Whom the report is about, where it is said: "report the thief", "a complaint against that sidekick".
    const about = [...all.matchAll(/\b(?:report(?:ing)?|complain(?:ing)? about|complaint (?:about|against)) (?=((?:\w+ ){0,3}))/g)].map(m => sort(actorsIn(all.slice(m.index + m[0].length, m.index + m[0].length + 40).split(/ [.] | to /)[0]).find(a => a.kind !== 'self')?.kind)).filter(k => k && k !== 'they');
    if (about.includes('hero')) return null;
    // Just a man, with no hero spoken of, may well be one ("the flashy guy with the wings").
    const others = [...about, ...done.map(d => d.by)];
    return others.includes('crook') || (others.includes('person') && actorsIn(all).some(a => a.kind === 'hero')) ? { is: -1 } : null;
}

const POWER = '(?:quirk|sparks?|flames?|fire(?:balls?)?|lightning|electricity|static|shocks?|ice|frost|acid|venom|poison|slime|glue|steam|heat|lasers?|beams?|explosions?|blasts?|spikes|spines|thorns|claws|horns|tentacles?|tail|wings?|shockwaves?)';
const OWN_POWER = new RegExp(`\\b(?:my|his|her|their|your|our|\\w+'?s) (?:\\w+ )?${POWER}\\b`);
const HARMS = '(?:sets?|setting|caught|catch(?:es)?|burn(?:ed|t|s)?|burning|scorch(?:ed|es)|sing(?:ed|es)|sear(?:ed|s)|scald(?:ed|s)|melt(?:ed|s)|froze|freezes|zap(?:ped|s)|shock(?:ed|s)|electrocuted|sting|stung|stings|cuts?|sliced|slices|stab(?:bed|s)|soak(?:ed|s)|crack(?:ed|s)|crush(?:ed|es)|knock(?:ed|s)|hits?|hurts?|injur(?:ed|es)|broke|breaks|ate|eats)';
const HARMED = new RegExp(`\\b${HARMS} (?:\\w+ )?(?:(?:me|us|him|them|someone|somebody)(?!')|(?:(?:\\w+'?s|my|his|her|the|a|an|our|your|one of the) )(?:[\\w'-]+ ){0,2}?(?:${WORN}|${BODY}|${CREW}))\\b|\\b(?:${WORN}|${BODY}) (?:\\w+ )?(?:(?:caught|catch(?:es)?|on) fire|alight|in flames|up in flames|burning|smoking|(?:got|was|is|get|gets) (?:burn(?:ed|t)|scorched|singed|melted|frozen|soaked))\\b`);
const AT_WORK = /\b(?:shift|boss|manager|foreman|supervisor|co-?workers?|colleagues?|at work|on the job|customers?|crates?|pallets?|forklift|stockroom|loading|break room|safety officer|(?:off|on) the line)\b/;
const WORKPLACE = /warehouse|factory|workshop|depot|loading|restaurant kitchen|kitchen|garage|shipyard|steelworks|construction|building site|foundry|laundry|sawmill|store ?room|stock ?room/i;
const NO_WORKPLACE = /\b(?:home|house|flat|apartment|dorms?|school|academy|u\.a|ua|heights alliance|class)\b/i;
const NOT_DONE = /^(?:and |but |so )?(?:can|may|could|would|what if|if|am i allowed|is it)\b|\b(?:allowed|lets me|permission)\b/;
const COMBAT = new RegExp(`\\b(?:${CROOK}|attack\\w*|fights?|fighting|enemy|enemies|battle|punch\\w*)\\b`);
const USES_POWER = new RegExp(`\\b(?:${POWER}\\b|float|levitat|lift|hover|teleport)`);
const ASKS_LEAVE = /\b(?:(?:can|may|could) (?:i|we) (?:use|light|heat|lift|float|carry|weld)|allowed|permission|permitted|lets? me|say-?so|said (?:i|we) (?:could|can|may))\b/;
const WENT_WRONG = /\b(?:burn|hurt|injur|accident|slip|lost control|on fire|alight|broke|cut\b|melt|froze|shock|explo|went off|did ?n.?t mean|sorry|blood|bleed|ambulance|first aid|smash|fell|crack|damag|scorch|singe)/;

/** An accident with a Quirk at work: 1 where one hits a person or what somebody wears; -1 where only leave to use it is asked. */
function accidentIn(text, here) {
    const at = AT_WORK.test(text) || (WORKPLACE.test(here) && !NO_WORKPLACE.test(here));
    if (at && !COMBAT.test(text)) for (const s of sentences(text)) {
        const m = HARMED.exec(s);
        if (m && OWN_POWER.test(s) && !NOT_DONE.test(s)) return { is: 1, words: m[0] };
    }
    return ASKS_LEAVE.test(text) && USES_POWER.test(text) && !WENT_WRONG.test(text) ? { is: -1 } : null;
}

const COURSE = '(?:the |a |any |your |that |some )?(?:hero(?:ics)?[ -](?:course|department|school|track|program(?:me)?|studies|exam|entrance exam|work|job|career|stuff|thing)|u\\.?a\\.?(?![a-z]))';
const TO_BE = '(?:a |an |any |some |the )?(?:pro[ -])?(?:hero(?:es)?|sidekick|pro)\\b(?! \\w*(?:agenc|office))';
const PLAN = '(?:appl(?:y|ying|ied|ies)|going|go|join(?:ing)?|enter(?:ing)?|tak(?:e|ing)|try(?:ing)?|want(?:s|ed)?|wanna|gonna|interested|sign(?:ing)?|enroll?(?:ing)?|be|becom(?:e|ing)|dream(?:ing|t|ed)?|plan(?:ning)?)';
const REFUSED = [
    `\\b(?:not|never|no longer|do ?n'?t|does ?n'?t|did ?n'?t|is ?n'?t|are ?n'?t|ai ?n'?t|wo ?n'?t|would ?n'?t|refuse[sd]? to) (?:[\\w']+ ){0,3}?${PLAN}(?: [\\w']+){0,5}? ${any(COURSE, TO_BE)}`,
    `\\b(?:no|not|forget|skip(?:ping|ped)?|quit(?:ting)?|gave up(?: on)?|giving up(?: on)?|turn(?:ed|ing)? down|dropp?(?:ed|ing) out of|sa(?:id|y) no to|instead of|rather than) ${COURSE}`,
    `\\b${COURSE} (?:is ?n'?t|is not|was never|was ?n'?t|ai ?n'?t) (?:\\w+ )?(?:for|my)\\b`,
].map(x => new RegExp(`${x}(?! (?:yet|until|till|before|unless|without|this year|today|now)\\b)`, 'g'));
const OTHER_PLAN = new RegExp(`\\b(?:be|become) an? (?!${any(COURSE, TO_BE)})\\w+`);

/** A hero's career turned down, with nothing else of a hero's work in the message. */
function refusesHeroes(text) {
    let rest = text.replace(/["“”*]/g, ' ').replace(/\s+/g, ' ');
    const all = rest;
    for (const re of REFUSED) rest = rest.replace(re, ' ');
    if (rest === all || /\b(?:agenc|sidekick|licen[sc]e|patrol)/.test(rest)) return false;
    return !/\b(?:hero|pros?\b|u\.?a\.?(?![a-z]))/.test(rest) || OTHER_PLAN.test(rest);
}

const PICTURE = '(?:billboards?|posters?|adverts?|hoardings?)';
const OF_PICTURE = new RegExp(`\\b(?:photos?|pics?|pictures?|selfies?|snaps?|shots?) (?:of|with) (?:(?:the|that|this|a|his|her|my) (?:\\w+ )?(?:${PICTURE}|signs?|banners?|ads?|screens?)|it)\\b|\\bask(?:ing)? (?:[\\w']+ ){0,3}?(?:for|about) (?:the|that|this) (?:\\w+ )?${PICTURE}\\b`);
// "The guy from the billboard" is met, "the guy on the billboard" is looked at.
const NEARBY = new RegExp(`\\b(?:he|she|him|her|hes|shes|from (?:the|that|those|all the) (?:\\w+ )?${PICTURE}|that (?:man|woman|guy|girl|lady|boy)(?! (?:on|in) )|table|over there|in line|queue|behind (?:me|us)|in front of|right here|walk(?:s|ed|ing) (?:in|past|by|up)|sit(?:s|ting)|eating|say (?:hi|hello)|talk to|approach|excuse me|autograph|off[ -]duty|day off|incognito|sunglasses|recogni[sz]\\w*|with (?:his|her|their))\\b`);
const CLOSE = /\b(?:next table|sits? (?:down|at)|in line|walks? in|in a cap|baseball cap|sunglasses|hood up|off[ -]duty|day off|plain clothes|recogni[sz]\w*)\b/;

/** A face on a poster, and nobody there who goes with it. */
const onlyPicture = (text, reply) => new RegExp(`\\b${PICTURE}\\b`).test(text) && (OF_PICTURE.test(text) || !(NEARBY.test(text) || CLOSE.test(reply)));

/**
 * The subjects a message settles by what it says, whatever its single words point to.
 * @param {string} text The player's message
 * @param {string} [here] The location line
 * @param {string} [reply] The reply before it
 * @returns {{yes: Map<string, string>, no: Set<string>}} Subjects it is about, each with the words that say so, and subjects it is not about
 */
export function settledBy(text, here = '', reply = '') {
    const clean = t => String(t ?? '').toLowerCase().replace(/[’`]/g, '\'');
    const said = clean(text), yes = new Map(), no = new Set();
    for (const [subject, found] of [['a complaint about a hero', complaintIn(said)], ['a quirk accident on shift', accidentIn(said, String(here ?? ''))]]) {
        if (found?.is > 0) yes.set(subject, found.words); else if (found) no.add(subject);
    }
    if (refusesHeroes(said)) for (const subject of ['hero agency', 'payday at a small hero agency']) no.add(subject);
    if (onlyPicture(said, clean(reply))) no.add('a familiar face on a day off');
    return { yes, no };
}
