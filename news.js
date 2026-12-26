/**
 * The newspaper: articles written beforehand (news.json), picked by the period, by how far the story has got in it, by
 * the what-ifs that are on, and by what the player lets the paper know about their character. Nothing here asks the AI
 * for anything, and the bot is not told what the paper says unless the player puts an article into a message.
 */

/** The number of a period of the main story, or null: the films, the Vigilantes years and what lies before have no paper. */
export const paperOf = era => { const n = Number(/^MHA-(\d\d)$/.exec(String(era ?? ''))?.[1] ?? 0); return n >= 1 && n <= 24 ? n : null; };
const codeOf = n => `MHA-${String(n).padStart(2, '0')}`;

/** What the paper can be told about the player: [group, id, what the list says]. The ids are the cases in news.json. */
export const STANDINGS = Object.freeze([
    ['School', 'enrolled', 'New in the hero course'], ['School', 'festival', 'In the Sports Festival'], ['School', 'internship', 'On an internship'], ['School', 'workstudy', 'On a work study'],
    ['License', 'licence_passed', 'Provisional license earned'], ['License', 'licence_later', 'Provisional license earned in the remedial course'], ['License', 'licence_failed', 'Failed the license exam'], ['License', 'suspended', 'License suspended'], ['License', 'revoked', 'License revoked'],
    ['Pro Hero', 'debut', 'First day as a Pro Hero'], ['Pro Hero', 'own_agency', 'Opened an agency'], ['Pro Hero', 'in_the_chart', 'On the hero chart'], ['Pro Hero', 'retired', 'Retired'],
    ['Villain', 'unknown_villain', 'Seen, but nobody has a name for you'], ['Villain', 'named_villain', 'Known by name'], ['Villain', 'wanted', 'Wanted'], ['Villain', 'with_the_league', 'With the League of Villains'], ['Villain', 'was_a_hero_once', 'Was a hero once'], ['Villain', 'caught', 'Caught'], ['Villain', 'escaped', 'Escaped'],
    ['Vigilante', 'rumour', 'Only a rumor so far'], ['Vigilante', 'seen_again', 'Seen again'], ['Vigilante', 'police_warning', 'The police warn about you'], ['Vigilante', 'unmasked', 'Unmasked'],
    ['Everybody else', 'bystander_helped', 'Helped in an attack'], ['Everybody else', 'quirkless_and_brave', 'Quirkless and brave'], ['Everybody else', 'shop_reopens', 'Your shop opens again'], ['Everybody else', 'witness', 'Saw something happen'],
    ['Hard days', 'missing', 'Missing'], ['Hard days', 'injured', 'Injured'], ['Hard days', 'funeral', 'Dead'],
]);
const IDS = new Set(STANDINGS.map(s => s[1]));
const FIELDS = ['name', 'agency', 'school', 'place'];

/** What is saved with the chat, cleaned. `hidden`: articles the player has struck out because their story went another way. */
export function newsPrefs(saved) {
    const s = saved && typeof saved === 'object' ? saved : {}, line = x => String(x ?? '').replace(/[{}<>\s]+/g, ' ').trim().slice(0, 60);
    return {
        about: s.about === 'none' || IDS.has(s.about) ? s.about : '',
        turn: Math.max(0, Math.round(Number(s.turn)) || 0),
        ...Object.fromEntries(FIELDS.map(f => [f, line(s[f])])),
        hidden: Array.isArray(s.hidden) ? s.hidden.map(String).slice(0, 400) : [],
    };
}

/** An article as it reads with these what-ifs on; null when the thing it tells of never happened. */
function asItWent(a, on) {
    if (!(a.not ?? []).some(id => on.has(id))) return a;
    const other = (a.instead ?? []).filter(v => v.if.split('+').every(id => on.has(id))).sort((x, y) => y.if.length - x.if.length)[0];
    return other ? { ...a, head: other.head, text: other.text, kind: a.kind } : null;
}

/**
 * The articles of one edition, the latest news first.
 * @param {{world: object[]}} news
 * @param {{era: string, chapter?: number, on?: Set<string>, hidden?: string[]}} at `chapter`: the one the story is in; Infinity for a period that is over
 */
export function edition(news, { era, chapter = 1, on = new Set(), hidden = [] }) {
    const gone = new Set(hidden);
    return (news?.world ?? []).filter(a => a.era === era && a.after < chapter && !gone.has(a.id)).map(a => asItWent(a, on)).filter(Boolean)
        .sort((a, b) => (b.kind === 'lead') - (a.kind === 'lead') || b.after - a.after);
}

const RE_SCHOOL = /\bU\.? ?A\.?(?: High(?: School)?)?(?![\w.])|\b(Shiketsu|Ketsubutsu|Seiai|Isamu|Seijin)\b(?:[\w ]*?(?:Academy|High(?: School)?))?/i;
const SCHOOLS = { shiketsu: 'Shiketsu High School', ketsubutsu: 'Ketsubutsu Academy', seiai: 'Seiai Academy', isamu: 'Isamu Academy', seijin: 'Seijin High School' };
const RE_AGENCY = /((?:[A-Z][\w'’.&-]*\s+){1,4}(?:Agency|Office|Hero Office))\b/;
const RE_NO_TOWN = /school|academy|agency|office|building|villa|hideout|hide-out|bar\b|warehouse|base|dorm|alliance|house|apartment|home|hospital|prison|tartarus|unknown|undisclosed|secret|forest|mountain|island|facility|laborator|ground|\d/i;
/** People around the player: "My sister is in Class 1-A", "best friends with a hero student". What is said of them is not said of the player. */
export const KIN = '(?:father|mother|dad|mom|mum|parents?|brother|sister|sibling|twin|son|daughter|child|uncle|aunt|cousin|niece|nephew|husband|wife|girlfriend|boyfriend|roommate|neighbou?r|friends?|fan|assistant|secretary)';
/** Letters in either case, for a pattern in which a name has to keep its capital. */
export const anyCase = s => s.replace(/\\.|[a-z]/g, c => (c.length > 1 ? c : `[${c.toUpperCase()}${c}]`));
/** "don't", "dont" and "do not" are one and the same, so that what is denied has to be looked for only once. */
export const spelledOut = line => line.replace(/\b(do|does|did|has|have|had|is|are|was|were|would|could|should|must)n['’]?t\b/gi, '$1 not').replace(/\b(?:can['’]?t|cannot)\b/gi, 'can not').replace(/\bwon['’]?t\b/gi, 'will not').replace(/\bain['’]?t\b/gi, 'is not');
const RE_KIN = new RegExp(`\\b${anyCase(KIN)}s?\\b(?:\\s+\\p{Lu}[\\p{L}'’-]+){0,2}(?:,\\s+(?=(?:who|an?|the|now)\\b))?(?:(?!\\bboth\\b|\\b(?:and|but|while|so|that)\\s+[Ii]\\b|\\band\\s+(?:is|am|was|stud(?:y|ies)|attends?|go(?:es)?|(?:an?\\s+)?(?:[Ff]irst|[Ss]econd|[Tt]hird|1st|2nd|3rd|[Ss]tudent|[Cc]lass))\\b)(?:[^.,;\\n]|(?<=\\b[Uu])\\.(?=\\s?[Aa]))){0,80}`, 'gu');
/** What is told of one relative of the player's goes on after a comma: "my sister, first year at U.A." */
const RE_MY_KIN = new RegExp(`\\b(?:[Mm]y|[Hh]is|[Hh]er|[Tt]heir)\\s+(?:\\w+\\s+){0,2}(?!\\w*(?:parents|friends|sisters|brothers|cousins)\\b)${anyCase(KIN)}\\b(?:\\s+\\p{Lu}[\\p{L}'’-]+){0,2}(?:,\\s+(?=(?:who|an?|the|now)\\b))?(?:(?!\\bboth\\b|\\b(?:and|but|while|so|that)\\s+[Ii]\\b|\\band\\s+(?:is|am|was|stud(?:y|ies)|attends?|go(?:es)?|(?:an?\\s+)?(?:[Ff]irst|[Ss]econd|[Tt]hird|1st|2nd|3rd|[Ss]tudent|[Cc]lass))\\b)(?:[^.,;\\n]|,(?=\\s*(?:in\\s+)?(?:[Cc]lass\\b|[1-3]-?[A-K]\\b|[Hh]ero\\s+[Cc]ourse|[Ff]irst|[Ss]econd|[Tt]hird)))){0,80}`, 'gu');
/** Where a sentence about somebody goes on after a comma: "attends UA, in Class 1-A", "my sister, who is in Class 1-A". */
const GOES_ON = '(?=\\s*(?:(?:and|now|where)\\s+)?(?:(?:in|at|of)\\s+)?(?:[Cc]lass|[1-3]-?[A-Ka-k]|[Hh]ero\\s+[Cc]ourse|[Ff]irst|[Ss]econd|[Tt]hird|UA|who|is|attends?|studies|goes|WHO)\\b)';
/** A sentence that begins with a relative is about them, also behind "and is". What the player says of "my sister" goes on with "She is ...". */
const RE_MY_FIRST = new RegExp(`(^|[.!?,;\\n]\\s*|\\b(?:and|but|while|because|though)\\s+)(?:[Mm]y|[Oo]ur)\\s+(?:\\w+\\s+){0,2}${anyCase(KIN)}s?\\b(?:(?!\\b(?:and|but|while|so|that)\\s+(?:[Ii]|am|we)\\b)(?:[^.,;!?\\n]|[,;]${GOES_ON.replace('WHO', 'she|he|they')}|[.!?](?=\\s+(?:[Ss]he|[Hh]e|[Tt]hey)\\b))){1,240}`, 'gu');
const RE_THEIR_FIRST = new RegExp(`(^|[.!?\\n]\\s*)(?:[Hh]is|[Hh]er|[Tt]heir)\\s+(?:\\w+\\s+){0,2}${anyCase(KIN)}s?\\b(?:(?!\\b(?:and|but|while|so|that)\\s+(?:she|he|they)\\b)(?:[^.,;!?\\n]|[,;]${GOES_ON.replace('|WHO', '')})){1,160}`, 'gu');
/** "My sister and I are in Class 1-A", "Me and my brother attend ...", "Mio and her brother are ...": the player is one of them. */
const RE_AND_I = new RegExp(`\\b(?:[Mm]y|[Hh]is|[Hh]er|[Tt]heir|[Oo]ur)\\s+(?:\\w+\\s+){0,2}${anyCase(KIN)}s?\\b(?:\\s+\\p{Lu}[\\p{L}'’-]+){0,2}\\s+and\\s+(?=(?:[Ii]|[Mm]e|[Mm]yself)\\b)`, 'gu');
const RE_I_AND = new RegExp(`((?<!\\p{L})(?:(?:[Ii]|[Mm]e)\\s+and\\s+[Mm]y|(?:[Ss]he|[Hh]e|[Tt]hey|\\p{Lu}[\\p{L}'’-]+)\\s+and\\s+(?:his|her|their)))\\s+(?:\\w+\\s+){0,2}${anyCase(KIN)}s?\\b(?:\\s+\\p{Lu}[\\p{L}'’-]+){0,2}(?=\\s+(?:(?:now|also|currently)\\s+)?(?:are|were|both|attend|go|study|share|have)\\b)`, 'gu');
/** "U.A. Class 1-A" goes on; "at U.A. I am a clerk" ends there. */
const plainUa = text => text.replace(/\b[Uu]\. ?[Aa]\.(?=\s+(?:[Cc]lass|[Hh]igh|[Hh]ero|[Ss]tudent|[Ss]upport|[Gg]eneral|[Mm]anagement|[1-3]-?[A-K]\b|[a-z(–—-])|\s*[,;:)]|['’]s)/g, 'UA').replace(/\b[Uu]\. ?[Aa]\./g, 'UA.').replace(/\b[Uu]\. ?[Aa]\b/g, 'UA');
/** What is said of a class is not said of the player: "Class 1-A is loud". */
const OF_A_CLASS = /(^|[.!?]\s+)Class [1-3]-?[A-K]\s+(?:is|was|has|had|are|were)\b[^.!?\n]*/g;
export const ownWords = text => plainUa(text).replace(RE_AND_I, ' ').replace(RE_I_AND, '$1').replace(RE_MY_FIRST, '$1 ').replace(RE_THEIR_FIRST, '$1 ').replace(RE_MY_KIN, ' ').replace(RE_KIN, ' ').replace(OF_A_CLASS, '$1');
const RE_COURSE = /hero course|class 1-?[ab]\b|class 2-?[ab]\b|class 3-?[ab]\b|hero (?:student|trainee)|student hero|hero[- ]in[- ]training/i;

/** What the story itself says about the player: the HUD's Affiliation and Location, the persona. */
export function guessYou({ affiliation = '', location = '', persona = '', name = '' } = {}) {
    const line = String(affiliation ?? ''), text = `${line}\n${ownWords(String(persona ?? '').slice(0, 6000))}`, school = RE_SCHOOL.exec(line) ?? RE_SCHOOL.exec(text);
    const town = String(location ?? '').split(/\s*(?:→|->|>|,|·|\||—|–)\s*/)[0].trim();
    return {
        name: String(name ?? '').trim(),
        school: school ? SCHOOLS[school[1]?.toLowerCase()] ?? 'U.A. High School' : '',
        agency: (RE_AGENCY.exec(line)?.[1] ?? '').replace(/^(?:The|At|Intern|Sidekick)\s+(?:at\s+)?/i, ''),
        place: town && town.length <= 30 && /^\p{Lu}/u.test(town) && !RE_NO_TOWN.test(town) ? town : '',
        course: RE_COURSE.test(text) || (!!school && /\bhero\b/i.test(line)),
    };
}

/** What happens to a student of the hero course anyway, by period: shown without being asked, and only for a period that was played. */
const SCHOOL_YEAR = { 2: ['enrolled', 0], 5: ['festival', 1], 6: ['internship', 0], 11: ['licence_passed', 0], 17: ['workstudy', 0] };
const LICENSE = '(?:hero |provisional )*licen[cs]e';
/** Two words near each other in one sentence, in either order. */
export const near = (a, b) => new RegExp(`\\b${a}\\b[^.;\\n]{0,40}\\b${b}\\b|\\b${b}\\b[^.;\\n]{0,40}\\b${a}\\b`, 'i');
const RE_FAILED = near(LICENSE, '(?:fail|fails|failed)'), RE_PASSED = near(LICENSE, '(?:pass|passes|passed)');
/** A license somebody has or was given: "I got my license", "I was issued a provisional license", "my license was granted". */
const RE_HAS = /\b(?:got|gets?|gotten|earn(?:s|ed)?|receive[sd]?|obtained|holds?|has|have|(?:issued|granted|awarded|given)(?:\s+(?:me|him|her|them|us)(?=\s+(?:my|his|her|their|the|an?)\b))?|gave\s+(?:me|him|her|them|us)(?=\s+(?:my|his|her|their|the|an?)\b))\s+(?:(?:my|his|her|their|our|the|an?)\s+)?(?:(?:own|first|new|official|provisional|hero)\s+)*licen[cs]es?\b(?!\s+(?:exam|test|plate))|\blicen[cs]e\s+(?:was|is|has\s+been|got)\s+(?:(?:just|finally|officially|already)\s+)?(?:issued|granted|approved)\b/gi;
/** "get my license out of the bag", "have my license with me": it is about the card, and the card is there. */
const RE_THE_CARD = /^\s+(?:out|from|back|with|on|ready|here|and\s+(?:show|hand|hold))\b/i;
/**
 * Whether somebody has the license in a line that speaks of having or getting one. "I was not issued one", "I hope to get
 * it", "when I am issued one": it is still to come. "I do not have it" by itself may be about the bag it is in: ''.
 */
function hasIt(line) {
    let open = false;
    for (const m of line.matchAll(RE_HAS)) {
        const before = line.slice(0, m.index).split(/[,;:.!?]|\b(?:but|because|since)\b/).at(-1), after = line.slice(m.index + m[0].length), card = RE_THE_CARD.test(after), holds = /^(?:ha[sv]e?|holds?|got)\b/i.test(m[0]);
        if (/\b(?:not|never|almost|nearly)\s+(?:(?!and\b)\w+\s+){0,3}$/i.test(before)) {
            if (!card && (!holds || /\b(?:never|almost|nearly)\b/i.test(before) || /\b(?:yet|still)\b/i.test(before) || /^[^.!?;]*\b(?:yet|so far)\b/i.test(after))) open = true;
            continue;
        }
        const plain = /^(?:get|have|hold|earn|receive)\b/i.test(m[0]) || /\bbe\s+(?:\w+\s+)?$/i.test(before), present = plain || /^(?:gets|has|holds)\b/i.test(m[0]) || /\b(?:am|is|are)\s+$/i.test(before);
        if (!card && plain && /(?:\b(?:will|would|could|might|may|shall|to)|['’]ll)\s+(?:\w+\s+){0,2}$/i.test(before) && !/\b(?:managed|able|glad|happy|proud|allowed|lucky|got)\s+to\s+(?:\w+\s+)?$/i.test(before)) open = true;
        else if (!card && present && /\b(?:when|once|until|till|unless|before|as\s+soon\s+as|if)\b/i.test(before)) open ||= !/\bif\b/i.test(before) || !holds;
        else return 'passed';
    }
    return open ? 'open' : '';
}
/** Asked for and not there: "I applied for a license", "I was refused a license", "my license has not been issued". */
const RE_NOT_GIVEN = /\b(?:appl(?:y|ied|ies|ying|ications?)|waiting)\s+for\b[^.;\n]{0,30}\blicen[cs]e\b(?![^.;\n]*\b(?:got|received|passed|granted|issued|earned|came|arrived)\b)|\b(?:refused|denied)\s+(?:(?:me|him|her|them|us)\s+)?(?:(?:my|his|her|their|the|an?)\s+)(?:hero\s+|provisional\s+)*licen[cs]e\b|\blicen[cs]e\s+(?:(?:was|is|has|got)\s+(?:(?:not|never|almost|nearly|yet)\s+(?:\w+\s+){0,2}(?:issued|granted|approved)|(?:been\s+)?(?:refused|denied|pending))|(?:will|would|should|might|may)\s+(?:\w+\s+){0,2}(?:issued|granted|approved))\b/i;
/** "I have not taken the license exam yet": neither passed nor failed. */
const RE_NOT_YET = /(?:\b(?:ha(?:s|ve|d)n['’]?t|not|never|yet to|(?:has|have|needs?|wants?) to(?= (?:\w+ly )?(?:take|retake|sit|do|try|attempt|attend)\b)|will|going to|about to)|n['’]t)\b[^.;\n]{0,30}\b(?:(?:re-?)?tak(?:e|en|ing)|took|sat|sit|done|do|tried|try|attempt(?:ed)?|been to|attend(?:ed)?)\b[^.;\n]{0,30}\blicen[cs]e|\b(?:has|have|ha(?:s|ve)n['’]?t)\s*(?:not\s+)?(?:\w+\s+)?pass(?:ed)?\b[^.;\n]{0,40}\byet\b|\byet to pass\b/i;
/** "I have no license", "I don't have a provisional license", "still without a license". */
const RE_NONE_YET = /(?:\b(?:ha(?:s|ve|d)|got|holds?)\s+no|\b(?:do|does|did)(?:\s+not|n[’']?t)\s+(?:\w+\s+)?(?:have|hold|own)\s+(?:an?|any)|\b(?:has|have)(?:\s+not|n[’']?t)\s+(?:got\s+)?(?:an?|any)|\bwithout\s+(?:an?|any))\s*(?:hero\s+|provisional\s+|valid\s+)*licen[cs]e|(?:^|[,;(]\s*|\b(?:am|is|are|still|currently|an?)\s+|['’][ms]\s+)(?:\w+ly\s+)?(?:unlicen[cs]ed|not\s+(?:yet\s+)?licen[cs]ed)\b(?!\s+(?:for|to|heroes)\b)/i;
const RE_NOT_PASSED = /(?:\b(?:not|never)|n['’]t)\s+(?:\w+\s+)?pass(?:ed)?\b/i, RE_NOT_FAILED = /(?:\b(?:not|never)|n['’]t)\s+(?:\w+\s+)?fail(?:ed)?\b/i;
/** How the license exam went in a line about the player, 'open' when it is still to come: whoever is named first in "I passed, but Bakugo failed" is the player. */
export function examIn(told) {
    const line = spelledOut(told);
    if (RE_NONE_YET.test(line)) return 'open';
    const has = hasIt(line);
    if (has === 'passed') return has;
    if (RE_NOT_YET.test(line)) return 'open';
    const at = (re, word, not) => (re.test(line) ? { at: line.search(word), not: not.test(line) } : null);
    const failed = at(RE_FAILED, /\bfail(?:s|ed)?\b/i, RE_NOT_FAILED), passed = at(RE_PASSED, /\bpass(?:es|ed)?\b/i, RE_NOT_PASSED);
    const first = failed && (!passed || failed.at < passed.at) ? failed : passed;
    return !first ? has || (RE_NOT_GIVEN.test(line) ? 'open' : '') : (first === failed) !== first.not ? 'failed' : 'passed';
}

/**
 * The case the paper has about the player in this edition, '' for none.
 * @param {{era: string, now: string, chapter?: number, side?: string, about?: string, played?: Set<string>, course?: boolean, exam?: string}} x
 *   `now`: the period the story is in; `about`: what the player chose; `exam`: how the license exam went for them (see examIn)
 */
export function caseNow({ era, now, chapter = 1, side = 'hero', about = '', played = new Set(), course = false, exam = '' }) {
    if (about === 'none') return '';
    if (about && era === now) return about;
    const [id, after] = SCHOOL_YEAR[paperOf(era)] ?? [];
    if (!id || side !== 'hero' || !course || !(played.has(era) || era === now) || (era === now && chapter <= after)) return '';
    return id !== 'licence_passed' || exam === 'passed' ? id : exam === 'failed' ? 'licence_failed' : exam === 'open' ? '' : id;
}

const hash = text => { let x = 7; for (const c of String(text)) x = (x * 31 + c.codePointAt(0)) >>> 0; return x; };

/** The article about the player. Always the same one for the same chat and case, until the player turns to another. */
export function articleOn(news, id, who, { chat = '', turn = 0 } = {}) {
    const all = news?.you?.[id] ?? [];
    if (!all.length) return null;
    const a = all[(hash(`${chat}|${id}`) + turn) % all.length], known = f => !!who[f];
    const needs = [...`${a.head} ${a.text}`.matchAll(/\{(AGENCY|PLACE|SCHOOL)\}/g)].map(m => m[1].toLowerCase());
    if (/\{NAME\}/.test(`${a.head} ${a.text}`) && !known('name')) return null;
    // The words of the player's are put in last and once: a name is never read as a blank.
    const fill = text => text.replace(/\{(NAME|AGENCY|PLACE|SCHOOL)\}/g, (_, f) => who[f.toLowerCase()] || '').replace(/\s+/g, ' ').trim();
    const full = needs.every(known);
    if (!full && /\{(?:AGENCY|PLACE|SCHOOL)\}/.test(a.head)) return null;
    return { id: `you-${id}`, kind: 'you', head: fill(a.head), text: fill(full ? a.text : a.short), more: all.length };
}

/** The editions one can leaf through: from the first paper to the period the story is in. */
export const editions = now => { const n = paperOf(now); return n ? Array.from({ length: n }, (_, i) => codeOf(i + 1)) : []; };

/** An article as a line for the message box. */
export const asMessage = a => `(In the newspaper: "${a.head}. ${a.text}")`;
