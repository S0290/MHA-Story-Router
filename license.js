/**
 * The hero license: a card for the player's own character. What it says is guessed from the story (the period, the HUD's
 * Affiliation and Quirk lines, the persona, the notes) and can be changed by hand. It is drawn on a canvas, so what is
 * seen is what is saved as a picture. The bot is not told of it unless the player puts it into a message.
 */
import { sideOf } from './looks.js';
import { KIN, anyCase, examIn, guessYou, near, ownWords, spelledOut } from './news.js';

/** [id, what the list says, what a message says] */
export const LICENSES = Object.freeze([
    ['none', 'No license', 'no hero license'], ['student', 'Student, no license yet', 'student ID'], ['provisional', 'Provisional license', 'provisional hero license'], ['full', 'Hero license', 'hero license'],
    ['suspended', 'License suspended', 'hero license, which is suspended'], ['revoked', 'License revoked', 'hero license, which was revoked'], ['wanted', 'Wanted', 'wanted poster'],
]);
const IDS = new Set(LICENSES.map(x => x[0]));
export const LICENSE_FIELDS = Object.freeze(['name', 'alias', 'quirk', 'group', 'since']);

/** What is saved with the chat, cleaned. */
export function licensePrefs(saved) {
    const s = saved && typeof saved === 'object' ? saved : {}, line = x => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    return { state: IDS.has(s.state) ? s.state : '', ...Object.fromEntries(LICENSE_FIELDS.map(f => [f, line(s[f])])) };
}

/** "U.A. student (secretly: ...)", "..., undercover in the PLF": what is secret stands on no card. */
const RE_SECRET = /\s*[([][^()[\]]*\b(?:secret(?:ly)?|hidden|unknown to|under ?cover|double agent)\b[^()[\]]*[)\]]|\s*(?:[;,·|/—–]|\s-)\s*(?:but |and )?(?:secret(?:ly)?|under ?cover|double agent|unknown to|infiltrat\w+)\b.*$|^\s*(?:secret(?:ly)?\b|hidden\s*:).*$/gi;
/** "League of Villains (true allegiance)", "One For All (secret)": here the words in front of the bracket are the secret. */
const RE_SECRET_PART = /(?:^|[;,·|/—–])[^;,·|/—–()[\]]*[([]\s*(?:(?:kept |a |his |her |their )?secret|(?:true|real|actual) (?:allegiance|loyalty|side))\s*[)\]]/gi;
const RE_LEFT = /\s*\((?:[^()]*?\b)?(?:former(?:ly)?|ex-|officially|expelled|dropped out)[^()]*\)|(?:^|(?<=[·|;,]))\s*(?:former(?:ly)?|ex-|expelled)\s*[^·|;]*/gi;
/** "One For All (hidden)", "One For All (secret from the public)", "(known only to All Might)": nothing but that it is one. */
const RE_SECRET_HERE = /(?:^|[;,·|/—–])[^;,·|/—–()[\]]*[([]\s*(?:(?:still |kept |being kept |a |his |her |their |well |strictly )*(?:secret|hidden|confidential|classified|undisclosed|concealed|not public|unknown (?=to))(?:\s+(?:from|to|for|even|outside|in)\b[^:;,()[\]]*)?|(?:known|told) only (?:to|by)\b[^:;,()[\]]*|only [^:;,()[\]]{2,40} knows?)\s*[)\]]/gi;
/** What says of a power that it is a secret: "hidden", "unknown to classmates", "only All Might knows". */
const IS_SECRET = /^(?:(?:still|kept|being kept|a|his|her|their|well|strictly)\s+)*(?:(?:secret|hidden|confidential|classified|undisclosed|concealed|not public)(?:\s+(?:from|to|for|even|outside|until|till|except|since)\b.*)?|(?:unknown|not known|undisclosed|untold) to\b.*)$|^kept from\b.*$|^(?:only (?:(?:known|told) )?|(?:known|told) only )(?:to|by) .{2,40}$|^only .{2,40}? knows?$|^(?:nobody|no ?one)(?: else)? knows?\b.*$/i;
/** "only when it is cold" is a limit of the power. In "secret: One For All" the secret is what follows, not what stands in front. */
const secretly = said => said.split(/\s*[;,/·|]\s*/).some(x => { const t = x.replace(/^[^:]*:\s*/, '').trim(); return IS_SECRET.test(t) && !/^only\s+(?:when|if|at|in|by|with|on|while|works?|for)\b/i.test(t); });
const qualifiers = piece => [...piece.matchAll(/[([]([^()[\]]*)[)\]]/g)].map(m => m[1]);
/** The signs between the parts of a line, not those inside a bracket; behind a bracket "and" begins a new part as well. */
const RE_SIGN = /([;,·|/—–]|\s-(?=\s)|(?<=[)\]])\s*(?:\band\b|&|\+))(?![^()[\]]*[)\]])/i;
/**
 * Leaves out every part of a line of which any bracket says that it is a secret: "Snow (Emitter) (hidden)". With
 * `power` the line is a Quirk line, and there "Snow (Emitter), hidden" is one power up to the next ";", "|" or "/".
 */
function dropSecrets(text, power) {
    const bits = text.split(RE_SIGN), kept = [], ends = x => /[;|/]/.test(x);
    let gone = false;
    for (let i = 0; i < bits.length; i += 2) {
        const sign = i ? bits[i - 1] : '', piece = bits[i];
        if (ends(sign)) gone = false;
        if (gone || qualifiers(piece).some(secretly)) continue;
        if (power && i && secretly(piece.replace(/[)\]]\s*$/, ''))) {
            for (let last = kept.pop(); last && !ends(last.sign) && kept.length;) last = kept.pop();
            gone = true;
        } else kept.push({ sign, piece });
    }
    return kept.map(x => x.sign + x.piece).join('');
}
const openly = (text, power = false) => dropSecrets(String(text ?? '').replace(/\*+/g, ''), power).replace(RE_SECRET_PART, '').replace(RE_SECRET_HERE, '').replace(RE_SECRET, '').replace(/^[\s;,·|/—–+&-]+/, '').trim();

const RE_PRO = /\bpro[- ]?hero(?:es)?\b|\blicen[cs]ed hero\b|\bside-?kick(?:er)?s?\b|\b(?:no\.? ?|number |#)\d+ hero\b|\bhero agency\b|\bagency (?:head|owner|founder)\b/i;
/** Further ways the HUD calls somebody a hero: "Hero · Miruko Agency", "Endeavor Agency (hero)", "Hero at Endeavor Agency", "Endeavor Agency · owner". */
const RE_HERO_LINE = /(?:^|[·|—–/,(])\s*(?!(?:[\w-]+\s+)*(?:student|trainee|aspiring|future|training|to|for|of|by|against|with|and|the|a|no|not)\s)(?:[\w-]+\s+){0,2}hero(?:es)?\s*(?=$|[·|,;()—–/]|(?:at|with|of|for|in(?! training))\s)|\bprofessional hero\b|\bagency\b[^\n]*\b(?:owner|founder|head)\b/i;
const RE_TEACHES = /\b(?:teacher|instructor|professor|homeroom|principal|faculty)\b/i, RE_NO_HERO = /\b(?:civilian|reporter|journalist|clerk|receptionist)\b/i;
const RE_STUDENT = /\bstudent\b|\bclass [1-3]-?[a-k]\b|\b(?:first|second|third|1st|2nd|3rd)[- ]year\b|\bhero course\b|\bintern\b/i;
const RE_IN_CLASS = /\bclass [1-3]-?[ab]\b/i;
const RE_OTHER_COURSE = /\b(?:general (?:studies|education|department)|gen[- ]ed|(?:support|management|business) course|(?:department|dept\.?) of (?:support|management|business|general studies))\b|\bclass [1-3]-?[c-k]\b/i;
const RE_APPLIES = /\bapplicant\b|\bentrance exam\b|\b(?:middle|junior high|elementary|primary)[- ]school\b/i;
const RE_OLDER = /\bclass [23]-?[ab]\b|\b(?:second|third|2nd|3rd)[- ]year\b|\bbig (?:three|3)\b/i;
const RE_WANTS = /\b(?:want(?:s|ed)?|hope[sd]?|dream(?:s|ed|t)?|dreaming|aspir\w+|trying|tries|studies|studying|training|trains) (?:to|of|for)\b[^.;\n]{0,60}/gi;
/** A persona talks about other people as well: "Her older brother is a Pro Hero", "saved by a pro hero", "the Pro Hero's son". */
const RE_OTHERS = new RegExp(`\\b(?:aspiring|future|would-be|goal|become|becoming|${KIN}|saved by|rescued by|raised by|hates?|distrusts?|despises?|admires?|works? with)\\b[^.,;\\n]{0,60}|\\bpro[- ]?hero(?:es)?\\b[^.,;\\n]{0,30}['’]s? ${KIN}\\b`, 'gi');
/** What a grown hero has behind them: "graduated from the hero course", "was in Class 3-A when she was a student". */
const RE_ONCE = /\b(?:graduat\w+|alumn\w+|used to be|was (?:once )?in|when (?:he|she|they|i) (?:was|were))\b[^.;\n]{0,80}/gi;
const RE_HERO_SELF = /\b(?:is|am|as|being) an? (?!(?:[\w-]+\s+)*(?:former|retired|failed|fallen|aspiring|future|wannabe|student|trainee)\b)(?:[\w-]+\s+){0,3}hero\b(?!\s+(?:course|student|trainee|in training|fan|otaku|name|academy|school|support))/i;

const GONE = '(?:revoked|withdrawn|stripped|taken away|cancel+ed|lost (?:my|his|her|their|the))', PAUSED = '(?:suspended|suspension|on hold)', LICENSE = '(?:hero |provisional )*licen[cs]e';
const RE_REVOKED = near(LICENSE, GONE), RE_SUSPENDED = near(LICENSE, PAUSED), IS_GONE = new RegExp(`\\b${GONE}\\b`, 'gi'), IS_PAUSED = new RegExp(`\\b${PAUSED}\\b`, 'gi');
/** "was not revoked", "almost suspended", "would be suspended": it did not happen, or has not yet. */
const RE_NOT_SO = /\b(?:not(?!\s+(?:only|just)\b)|never|neither|nor|almost|nearly|if|whether|unless|would|could|might|may|will|shall|afraid|fear\w*|threat\w*|worr\w*|risk\w*|pretend\w*|instead of|without|no longer|un-?)\b|['’]ll\b/i;
/** "I will tell her", "I did not know", "I can not believe": what follows is so all the same. */
const RE_A_FACT = /(?:\b(?:not|never|will|would|could|might|may|shall)|['’]ll)\s+(?:(?!if\b|whether\b)\w+\s+){0,2}?(?:tell|told|mention(?:ed)?|admit(?:ted)?|know|knew|notice[d]?|hide|forget|forgot|remember|explain|accept|understand)\b|\b(?:can|could)\s+(?:not|never)\s+believe\b/gi;
/** Where a new clause begins: in "I will appeal because my license was revoked" only the appeal is still to come. */
const RE_CLAUSE = /[,;:.!?]|\b(?:but|and|because|since|so|although|though|while|whereas|who|which|(?<!soon )as(?! soon)|now(?: that)?)\b/i, RE_WHEN = /\b(?:when|once|after)\b/i;
/** The words that go with what stands behind them: the last clause, or the one before when a word is only added to it ("not suspended, revoked or ..."). */
function clauseBefore(text) {
    // "the Commission that revoked my license": who did it, did it.
    const parts = text.replace(/\b(?:that|who|which)(?=(?:\s+ha[sd])?\s*$)/i, '; they').split(RE_CLAUSE).flatMap((x, i, all) => (i === all.length - 1 && !/\b(?:is|are|gets?|be|being)\s+(?:\w+\s+)?$/i.test(x) ? x.split(RE_WHEN) : [x]));
    while (parts.length > 1 && /^\s*(?:(?:or|nor|even|then)\s*)?$/i.test(parts.at(-1))) parts.pop();
    return parts.at(-1).replace(RE_A_FACT, ' ');
}
/** "If they find out, my license gets revoked." */
const RE_IF_THEN = /(?:^|[.;!?]\s)\s*(?:if|when|once)\b[^.;!?]*,[^.;!?,]*\b(?:is|are|gets?)\s+$/i;
const happened = (re, word, line) => { const m = re.exec(line); return !!m && [...m[0].matchAll(word)].some(w => { const at = m.index + w.index, before = line.slice(0, at); return !RE_NOT_SO.test(clauseBefore(before)) && !RE_IF_THEN.test(before) && !/^[^.;,\n]{0,20}(?<!\bas )\b(?:if|unless)\b/i.test(line.slice(at + w[0].length)); }); };
/** Somebody else's license is not the player's: "My sister's license was revoked", "My brother lost his license". */
const RE_THEIRS = new RegExp(`\\b${anyCase('(?:my|his|her|their|our|the|a|an)')}\\s+(?:\\w+\\s+){0,2}${anyCase(`(?:${KIN}|side-?kicks?|partner|boss|chief|mentor|teacher|classmates?|colleagues?|rivals?|boyfriend|girlfriend|hero(?!\\s+(?:licen|agency|name|course|costume|work|commission|public|association|society|network|bureau|department|school|exam|billboard)))`)}\\b(?:\\s+\\p{Lu}[\\p{L}'’-]+)?(?:(?!\\b(?:[Mm]y|[Mm]ine|[Ii])\\b)[^.,;:\\n]){0,80}`, 'gu');
/** "My teacher revoked my license" is about the player's all the same. */
const mineOnly = line => line.replace(RE_THEIRS, (m, ...rest) => (/^\s*my\s+(?:\w+\s+){0,2}licen[cs]e/i.test(line.slice(rest.find(x => typeof x === 'number') + m.length)) ? m : ' '));
/** "his was revoked", "they suspended mine too": the word is left out where another license was named. */
const allNamed = line => (/licen[cs]e/i.test(line) ? line.replace(/\s+of\s+(?:mine|his|hers|theirs|ours|yours)\b/gi, '').replace(/\bmine\b/gi, 'my license').replace(/\b(his|hers|theirs|\p{Lu}[\p{L}-]+['’]s?)\s+(?=(?:was|were|is|got|has\s+been)\b)/gu, '$1 license ') : line);
const OF_LICENSE = '(?:(?:hero|provisional|own|first|new|old|precious|beloved)\\s+)*licen[cs]es?\\b';
/** The word in front of the license, "Hawks's" or "his"; and who lost or got one. */
const RE_WHOSE = new RegExp(`(\\p{L}+['’]s?|\\p{L}+)\\s+${OF_LICENSE}`, 'iu'), RE_WHO_LOST = new RegExp(`(\\p{L}[\\p{L}-]*)\\s+(?:(?:has|had|have|just|already|once|also|really|been|recently)\\s+)*(?:lost|gets?|got|had|has|have|holds?|held|received|earned|gave\\s+up|(?:was|is|were|been)\\s+(?:issued|granted|given|awarded|refused|denied))\\s+(?:(?:his|her|their|the|an?)\\s+)?${OF_LICENSE}`, 'iu');
const RE_NO_NAME = /^(?:i|me|he|she|they|it|we|you|who|that|then|now|just|and|but|when|also|since|after|before|once|still|yet|so|\w+ly)$/i, RE_SOMEBODY = new RegExp(`^(?:${KIN}|hero|villain|vigilante|man|woman|guy|girl|boy|classmate|teacher|boss|rival|partner|sidekick|student)s?$`, 'i');
const RE_BACK = /\b(?:gets?|got|given?|gives?|gave|earned|won)\b[^.;\n]{0,40}\bback\b|\b(?:restored|reinstated|regained|lifted|given back|was returned)\b/i;
/** "I will get it back in spring", "until it is restored": it is not back yet. */
const isBack = line => { const m = RE_BACK.exec(line); return !!m && !/(?:\b(?:not|never|will|would|could|might|may|shall|wants?|hopes?|try|tries|trying|to|until|till|if|unless|before|waiting)\b|['’]ll\b)/i.test(line.slice(0, m.index).split(/[,;:.!?]|\b(?:but|and|because|since|so)\b/i).at(-1).replace(/\b(?:managed|able)\s+to\b/gi, ' ')); };
/** The lines about the player's own license, the latest last. A line "Name: ..." is about that person. */
function aboutMine(said, own) {
    const names = own ? own.split(/\s+/).filter(w => w.length > 2).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) : [];
    const word = flags => (names.length ? new RegExp(`(?<!\\p{L})(?:${names.join('|')})(?!\\p{L})`, flags) : /(?!)/), any = word('iu'), exact = word('u');
    const mio = x => any.test(x.replace(/['’]s?$/, ''));
    // One clause at a time: "I heard that Hawks lost his license", "I still have mine, but his was revoked".
    const theirs = (part, before, line) => {
        const whose = RE_WHOSE.exec(part)?.[1] ?? '', who = RE_WHO_LOST.exec(part)?.[1] ?? '', of = /licen[cs]e\s+of\s+(\p{Lu}[\p{L}-]+)/u.exec(part)?.[1];
        if (/^(?:my|our)$/i.test(whose)) return false;
        if (/['’]/.test(whose)) return !mio(whose);
        if (of) return !mio(of);
        if (who && !mio(who) && (RE_SOMEBODY.test(who) || (/^\p{Lu}/u.test(who) && !RE_NO_NAME.test(who)))) return true;
        if (!/^(?:his|hers?|theirs?)$/i.test(whose)) return false;
        // Where the player says "I", "his" is somebody else; "I play Mio. Her license ..." is about Mio.
        const named = exact.test(`${before} ${part}`) || any.test(/^([^:]{2,40}): /.exec(line)?.[1] ?? '');
        return !named || (/(?:^|[^\p{L}])(?:I|[Mm]y)(?![\p{L}])/u.test(line) && !/\bI(?:\s+am|['’]m)?\s+(?:play|playing|control|write|writing)\b/i.test(line));
    };
    const ours = line => { let before = ''; return line.split(/(?<=[,;:.!?])\s+|\s+(?=(?:but|and|while|whereas|though|although|because|since|so|that|or)\b)/i).filter(part => { const out = /licen[cs]e/i.test(part) && theirs(part, before, line); before += ` ${part}`; return !out; }).join(' '); };
    return said.map(x => (/licen[cs]e/i.test(x) ? ours(mineOnly(allNamed(spelledOut(String(x))))) : '')).filter(x => {
        if (!/licen[cs]e/i.test(x) && !/\bmine\b/i.test(x)) return false;
        if (/(?:^|[^\p{L}])(?:I|[Mm]e|[Mm]y|[Mm]ine)(?![\p{L}])/u.test(x)) return true;
        const who = /^([^:]{2,40}): /.exec(x)?.[1];
        return who ? any.test(who) : exact.test(x);
    });
}
/** The part of the Affiliation that names a group: not "Pro Hero", not "member". */
const RE_ROLE = /^(?:(?:independent|freelance|retired|underground|undercover|licen[cs]ed|registered|no\.? ?\d+|pro(?:fessional)?|rescue|top|hero|former)[\s-]*)*(?:hero|villain|vigilante|side-?kick|civilian|member|leader|lieutenant|owner|founder|none|n\/a|unknown|undetermined|student|teacher|staff|-*)$/i;
const RE_COVER = /\bunder ?cover\b|\bdouble agent\b|\binfiltrat/i;
const groupIn = line => line.split(/\s*[·|;]\s*|\s+[—–]\s+/).map(x => x.trim()).find(x => x && !RE_ROLE.test(x) && !RE_COVER.test(x)) ?? '';

/** Those who fail the exam in canon and get the license in the remedial course, in the first days of MHA-16. */
const LATE = /^(?:(?:Katsuki )?Bakugou?|Bakugou? Katsuki|Katsuki|Kacchan|(?:Shou?to )?Todoroki|Todoroki Shou?to|Shou?to|(?:Inasa )?Yoarashi|Inasa|Camie(?: Utsushimi)?)$/i;
/** Came to the hero course in his second year. When he gets a license of his own is not shown. */
const LATER = /^(?:(?:Hitoshi )?Shins[ou]u?|Shins[ou]u? Hitoshi|Hitoshi)$/i;
/** What the newspaper was told stands for the license as well. */
const FROM_NEWS = { enrolled: 'student', festival: 'student', internship: 'student', workstudy: 'provisional', licence_passed: 'provisional', licence_later: 'provisional', licence_failed: 'student', suspended: 'suspended', revoked: 'revoked', debut: 'full', own_agency: 'full', in_the_chart: 'full', retired: 'full', named_villain: 'wanted', wanted: 'wanted', with_the_league: 'wanted', was_a_hero_once: 'wanted', escaped: 'wanted' };
/** And the other way round: only what everybody would have read. */
export const TO_NEWS = Object.freeze({ suspended: 'suspended', revoked: 'revoked', wanted: 'wanted' });

/** When in the story the licenses of the first-years are given out: after the exam of MHA-10. The films from the second on play later. */
const examOver = (era, late) => { const n = Number(/^MHA-(\d\d)$/.exec(era ?? '')?.[1] ?? -1); return n >= 0 ? n >= (late ? 16 : 11) : /^MHA-FILM-0[234]$/.test(era ?? ''); };

/** A school in the HUD's line and a word on what somebody is there. "U.A. High School" alone says nothing of it. */
const RE_SAID_THERE = /\b(?:students?|class|year|course|teach\w*|instructor|professor|homeroom|principal|faculty|staff|nurse|doctor|janitor|guard|security|clerk|receptionist|librarian|cook|chef|secretary|graduat\w+|alumn\w+|expelled|suspended|drop-?out|transfer\w*|visitor|guest|applicant|intern|hero(?:es)?|villains?|vigilante|civilian|police|general|support|management|business|studies|department|parents?|mother|father|brother|sister|ward|enrol+\w*|unaffiliated|undercover)\b|\b[1-3]-?[a-k]\b/i;
/** "Unlicensed hero", "Hero, no license": whatever else the line calls them, this is no license. */
const RE_UNLICENSED = /\b(?:no|without an?|not yet|lacks an?)\s+(?:(?:hero|provisional|valid)\s+)*licen[cs]ed?\b|\bunlicen[cs]ed\b/i;
const RE_FULL_LICENSE = /\bfull(?:y)?\s+(?:pro\s+)?(?:hero\s+)?licen[cs]ed?\b|\blicen[cs]e\s*[:=–—-]\s*(?:full|pro)\b/i;
/** What the HUD's line says of the license itself: "provisional license holder", "failed the license exam", "no provisional license". */
const examOn = line => (/\bfail(?:ed|s)\b[^.;|·]{0,30}\b(?:exam|licen[cs]e)\b/i.test(line) ? 'failed' : /\b(?:no|without an?|not yet|lacks an?)\s+(?:(?:hero|provisional|valid)\s+)*licen[cs]ed?\b|\bunlicen[cs]ed\b|\blicen[cs]e\s+(?:pending|applicant|candidate)\b/i.test(line) ? 'open'
    : /\bprovisional(?:ly)?\s+(?:hero\s+)?licen[cs]ed?\b|\bprovisional hero\b|\blicen[cs]e\s*[:=–—-]\s*provisional\b/i.test(line) ? 'passed' : '');
/** Whether a line speaks of a license that is lost, on hold, or there all the same: "I still have my license". */
const onLoss = x => isBack(x) || RE_REVOKED.test(x) || RE_SUSPENDED.test(x) || /\bstill\s+(?:has|have|holds?)\b/i.test(x);

/**
 * What the story says about the player's license.
 * @param {{era?: string|null, affiliation?: string, quirk?: string, persona?: string, name?: string, player?: {name?: string|null, text?: string}|null, news?: object, said?: string[], location?: string}} from
 *   `player`: the person of canon who is played; `said`: what the bot has noted, line by line; `facts`: the player's own, which count most
 */
export function guessLicense({ era = null, affiliation = '', quirk = '', persona = '', name = '', player = null, news = {}, said = [], facts = [], location = '' } = {}) {
    const hud = !!String(affiliation ?? '').trim(), line = openly(affiliation), now = line.replace(RE_LEFT, ' ').trim(), story = String(persona ?? '').slice(0, 6000), you = guessYou({ affiliation: now, persona: hud ? '' : story, name, location });
    const own = player?.name || news.name || you.name, noted = aboutMine(said, own), told = aboutMine(facts, own);
    // The HUD's own word, "Pro Hero · Ryukyu Agency (license suspended)", or before there is one the persona's.
    const card = (hud ? [line.replace(/\bhero(?:es)?\s*\(([^()]*\bsuspen[^()]*)\)/i, 'hero (license $1)')] : story.split(/(?<=[.!?])\s+|\n+/)).filter(x => /licen[cs]e/i.test(x)).map(x => `${own || 'My license'}: ${x}`), stands = aboutMine(card, own).filter(onLoss);
    const latest = [...noted.filter(x => !/\bback\b/i.test(x) || onLoss(x)), ...stands, ...told.filter(onLoss)].at(-1) ?? '', onCard = hud ? examOn(line) : '', exam = told.map(examIn).filter(Boolean).at(-1) || onCard || noted.map(examIn).filter(Boolean).at(-1) || '';
    // "U.A. High School" and no more: the persona says whether that is a student of the hero course, of another one, or a teacher.
    const inLine = hud && !(you.school && !you.agency && !RE_SAID_THERE.test(now));
    const text = inLine ? now : story.replace(RE_WANTS, ' ').replace(RE_ONCE, ' '), mineText = inLine ? text : ownWords(text), { side } = sideOf({ affiliation: line, player, persona });
    const self = text.replace(RE_OTHERS, ' '), teaches = !!you.school && (inLine ? RE_TEACHES.test(text) && !/\bstudent\b/i.test(text) : /\bteach(?:er|es) (?:at|in) U\.? ?A\b/i.test(self) && RE_PRO.test(self));
    // An agency in the HUD and no word on what somebody is there: the persona says whether they are a hero.
    const there = hud && you.agency ? story.replace(RE_WANTS, ' ').replace(RE_ONCE, ' ').replace(RE_OTHERS, ' ') : '';
    const pro = teaches || ((inLine ? (RE_PRO.test(text) || RE_HERO_LINE.test(text) || RE_FULL_LICENSE.test(text) || RE_PRO.test(there) || RE_HERO_SELF.test(there)) && !RE_NO_HERO.test(text) && !RE_UNLICENSED.test(text) : RE_PRO.test(self) || RE_HERO_SELF.test(self)) && !RE_STUDENT.test(mineText));
    // "She came third in the entrance exam and is in Class 1-A": the class says more than how somebody got there.
    const inClass = RE_IN_CLASS.test(mineText) || (!!you.school && /(?:^|[\s(])[1-3]-?[AB]\b/.test(mineText));
    const student = !pro && (inClass || (!RE_APPLIES.test(mineText) && !RE_OTHER_COURSE.test(mineText) && (you.course || RE_STUDENT.test(mineText)))) && (!!you.school || /hero/i.test(mineText));
    const grown = era === 'MHA-24' && !student && side === 'hero' && !!player?.name;
    const late = LATE.test(player?.name ?? ''), older = RE_OLDER.test(mineText) || (inClass && /(?:^|[\s(])[23]-?[AB]\b/.test(mineText));
    let base = pro || grown ? 'full' : student ? ((older || examOver(era, late)) && exam !== 'failed' && exam !== 'open' && !(LATER.test(player?.name ?? '') && exam !== 'passed') || (era === 'MHA-10' && exam === 'passed') || (onCard === 'passed' && exam === 'passed') ? 'provisional' : 'student') : onCard === 'passed' && side === 'hero' ? 'provisional' : 'none';
    let state = side === 'villain' ? 'wanted' : side === 'vigilante' ? 'none' : base;
    if (!isBack(latest)) {
        if (happened(RE_REVOKED, IS_GONE, latest)) state = side === 'villain' ? 'wanted' : 'revoked';
        else if (happened(RE_SUSPENDED, IS_PAUSED, latest)) state = side === 'villain' ? 'wanted' : 'suspended';
    }
    // What the paper was told raises the card. An internship chosen long ago does not take a license away again.
    const paper = FROM_NEWS[news.about];
    if (paper && !(paper === 'student' && state !== 'none' && news.about !== 'licence_failed') && !(paper === 'provisional' && state === 'full')) state = paper;
    if (base === 'none' || base === 'student') base = student ? 'provisional' : 'full';
    const alias = /\b(?:hero|villain|vigilante|code)[- ]?(?:name|alias)\b\s*(?:is|[:=–—-])\s*["“'*]*([^\n."”'*,;()]{2,40})/i.exec(story)?.[1]?.trim() ?? '';
    const known = !!String(quirk ?? '').trim(), stated = known ? openly(quirk, true) : openly(/\bquirk(?: name)?\b\s*[:=–—-]\s*["“*]*([^\n]{2,80})/i.exec(story)?.[1] ?? '', true);
    const power = /\bquirkless\b/i.test(known ? stated : stated || story.replace(RE_OTHERS, ' ')) ? 'Quirkless' : stated.replace(/\s*(?:[·•|(;]|\s[–—-]\s|(?<=[a-z]{3})\.\s|:\s).*$/, '').replace(/["”*]+/g, '').replace(/(?<=\p{L}{3})\.\s*$/u, '').trim().slice(0, 44);
    const company = groupIn(now);
    return {
        state, base, name: own ?? '', alias, quirk: /^(?:none|n\/a|unknown|undetermined|unidentified|undisclosed|-*)$/i.test(power) ? '' : power.replace(/^(?:publicly|officially|registered as)\s+/i, ''),
        // Before the first reply with a HUD there is little to go by.
        early: !hud, exam,
        group: state === 'student' || (state === 'provisional' && you.school) || teaches ? news.school || you.school : news.agency || you.agency || (state === 'wanted' || state === 'full' ? company : '') || you.school || '',
        since: state === 'provisional' && student && !older ? (late ? 'December' : 'September') : state === 'student' ? 'April' : '', place: news.place || you.place,
    };
}

/** The card as it is shown: what was written by hand, else what the story says. */
export function licenseNow(own, guess) {
    const state = own.state || guess.state, base = guess.base === 'provisional' || guess.base === 'full' ? guess.base : 'full';
    const card = { state, early: !!guess.early, face: state === 'suspended' || state === 'revoked' ? base : state, ...Object.fromEntries(LICENSE_FIELDS.map(f => [f, own[f] || guess[f] || ''])), place: guess.place ?? '' };
    let x = 7;
    for (const c of card.name) x = (x * 31 + c.codePointAt(0)) >>> 0;
    card.number = `${String(x % 1000).padStart(3, '0')}-${String(Math.floor(x / 1000) % 10000).padStart(4, '0')}-${String(Math.floor(x / 7) % 1000).padStart(3, '0')}`;
    return card;
}

/** Everything the card shows, in words: for the message box and for those who do not see the picture. */
export function licenseText(card) {
    const what = LICENSES.find(x => x[0] === card.state)?.[2] ?? '', parts = [card.alias && `${card.state === 'wanted' ? 'known as' : 'hero name'} ${card.alias}`, card.name, card.quirk && (card.quirk === 'Quirkless' ? 'Quirkless' : `Quirk: ${card.quirk}`), card.group].filter(Boolean);
    return { what, parts };
}
export const licenseMessage = card => { const { what, parts } = licenseText(card), of = parts.length ? `: ${parts.join(', ')}` : ''; return card.state === 'none' ? `(I have no hero license${of}.)` : card.state === 'wanted' ? `(There is a wanted poster of me${of}.)` : `(My ${what}${of}.)`; };

// ---------------------------------------------------------------------------------------------------------------
// The picture of it
// ---------------------------------------------------------------------------------------------------------------

export const CARD_SIZE = Object.freeze([1000, 630]);
const LOUD = '\'MHA Bangers\', Impact, \'Arial Narrow\', sans-serif', PLAIN = '\'Noto Sans\', \'Segoe UI\', Arial, sans-serif';
const FACES = {
    none: { title: 'QUIRK REGISTRATION', by: 'MUNICIPAL QUIRK REGISTRY', band: '#4b5a52', page: '#eef2ea', dots: '#d5dfd0', note: 'This card is no license. Using a Quirk in public is not permitted.' },
    student: { title: 'STUDENT ID', by: 'HERO COURSE', band: '#1f3f7a', page: '#eef1f8', dots: '#ccd6ec', note: 'Quirk use only on school grounds and under supervision.' },
    provisional: { title: 'PROVISIONAL HERO LICENSE', by: 'HERO PUBLIC SAFETY COMMISSION', band: '#0f5c73', page: '#edf6f7', dots: '#c4e0e4', note: 'The holder may act as a hero in an emergency.' },
    full: { title: 'HERO LICENSE', by: 'HERO PUBLIC SAFETY COMMISSION', band: '#1b1b1f', page: '#f8f1dd', dots: '#ead9a8', note: 'The holder is a licensed Pro Hero.' },
};

/** Letters that fit: smaller until they do, then cut off. */
function fit(c, text, width, size, font, least = 20) {
    let px = size, t = String(text);
    do c.font = font(px); while (c.measureText(t).width > width && (px -= 2) >= least);
    while (t.length > 1 && c.measureText(t).width > width) t = `${t.replace(/…$/, '').slice(0, -1).trimEnd()}…`;
    return t;
}
const loud = px => `${px}px ${LOUD}`, plain = weight => px => `${weight} ${px}px ${PLAIN}`;

function photo(c, image, name, [x, y, w, h], ink) {
    c.save();
    c.beginPath();
    c.rect(x, y, w, h);
    c.clip();
    c.fillStyle = '#c9ccd2';
    c.fillRect(x, y, w, h);
    const iw = image?.naturalWidth || image?.width, ih = image?.naturalHeight || image?.height;
    if (iw && ih) {
        const s = Math.max(w / iw, h / ih);
        c.drawImage(image, x + (w - iw * s) / 2, y + (h - ih * s) * 0.15, iw * s, ih * s);
    } else {
        c.fillStyle = '#8b909a';
        c.beginPath();
        c.arc(x + w / 2, y + h * 0.4, w * 0.2, 0, Math.PI * 2);
        c.fill();
        c.beginPath();
        c.ellipse(x + w / 2, y + h * 1.02, w * 0.4, h * 0.36, 0, 0, Math.PI * 2);
        c.fill();
    }
    c.restore();
    c.strokeStyle = ink;
    c.lineWidth = 6;
    c.strokeRect(x, y, w, h);
}

function dots(c, w, h, color) {
    c.fillStyle = color;
    for (let y = 10, n = 0; y < h; y += 16, n++) for (let x = n % 2 ? 18 : 10; x < w; x += 16) { const r = 4.6 * (x + y) / (w + h); if (r > 0.8) { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); } }
}

function rows(c, list, x, y, width, ink, soft) {
    for (const [label, value] of list) {
        c.fillStyle = soft;
        c.font = plain(600)(19);
        c.fillText(label, x, y);
        c.fillStyle = ink;
        c.fillText(fit(c, value, width, 32, plain(700)), x, y + 35);
        y += 72;
    }
}

/** Draws the card. `image` may be missing. */
export function drawLicense(canvas, card, image = null) {
    const [w, h] = CARD_SIZE, c = canvas.getContext('2d');
    canvas.width = w;
    canvas.height = h;
    c.textBaseline = 'alphabetic';
    if (card.state === 'wanted') return drawPoster(c, w, h, card, image);
    const f = FACES[card.face] ?? FACES.none, ink = '#17181c';
    c.fillStyle = f.page;
    c.fillRect(0, 0, w, h);
    dots(c, w, h, f.dots);
    c.fillStyle = f.band;
    c.fillRect(0, 0, w, 112);
    c.fillStyle = '#ffffff';
    c.fillText(fit(c, f.title, 620, 60, loud), 40, 78);
    c.textAlign = 'right';
    c.fillText(fit(c, card.face === 'student' && card.group ? card.group.toUpperCase() : f.by, 280, 20, plain(600), 13), w - 40, 66);
    c.textAlign = 'left';
    photo(c, image, card.name, [40, 142, 270, 350], ink);
    c.fillStyle = ink;
    const x = 344, width = w - x - 40, big = (card.face === 'none' ? card.name || card.alias : card.alias || card.name) || 'Name not given';
    c.fillText(fit(c, big, width, 74, loud, 34), x, 204);
    rows(c, [card.alias && card.name && card.face !== 'none' && ['NAME', card.name], card.quirk && ['QUIRK', card.quirk], card.group && card.face !== 'student' && [/school|academy/i.test(card.group) ? 'SCHOOL' : 'AGENCY', card.group], card.since && [card.face === 'student' ? 'ENROLLED' : 'ISSUED', card.since]].filter(Boolean).slice(0, 4), x, 248, width, ink, '#565b66');
    c.strokeStyle = f.band;
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(40, 522);
    c.lineTo(w - 40, 522);
    c.stroke();
    c.fillStyle = ink;
    c.font = plain(700)(26);
    c.fillText(`No. ${card.number}`, 40, 562);
    c.fillStyle = '#3f444e';
    c.fillText(fit(c, f.note, 560, 20, plain(500), 14), 40, 594);
    // Bars from the number, as on a real card.
    c.fillStyle = ink;
    for (let i = 0, at = w - 330; at < w - 44; i++) { const n = card.number.charCodeAt(i % card.number.length) + i * 7, bar = 2 + n % 4; c.fillRect(at, 544, bar, 52); at += bar + 2 + n % 3; }
    if (card.state === 'suspended' || card.state === 'revoked') stamp(c, card.state.toUpperCase(), w * 0.67, h * 0.6);
}

function stamp(c, text, x, y) {
    c.save();
    c.translate(x, y);
    c.rotate(-0.2);
    c.globalAlpha = 0.9;
    c.font = loud(120);
    const wide = c.measureText(text).width + 60;
    c.fillStyle = 'rgba(255, 255, 255, 0.72)';
    c.fillRect(-wide / 2, -84, wide, 150);
    c.strokeStyle = c.fillStyle = '#b3141c';
    c.lineWidth = 10;
    c.strokeRect(-wide / 2, -84, wide, 150);
    c.textAlign = 'center';
    c.fillText(text, 0, 34);
    c.restore();
}

function drawPoster(c, w, h, card, image) {
    const ink = '#1a1512';
    c.fillStyle = '#efe3c8';
    c.fillRect(0, 0, w, h);
    dots(c, w, h, '#dccca4');
    c.fillStyle = '#a3161d';
    c.fillRect(0, 0, w, 128);
    c.fillStyle = '#fff6e2';
    c.font = loud(112);
    c.fillText('WANTED', 40, 106);
    c.textAlign = 'right';
    c.font = plain(700)(24);
    c.fillText('BY THE POLICE', w - 40, 60);
    c.font = plain(500)(20);
    c.fillText(`File ${card.number}`, w - 40, 92);
    c.textAlign = 'left';
    photo(c, image, card.name, [40, 156, 290, 366], ink);
    c.fillStyle = ink;
    const x = 366, width = w - x - 40;
    c.fillText(fit(c, card.alias || card.name || 'Name unknown', width, 84, loud, 34), x, 226);
    rows(c, [card.alias && card.name && ['REAL NAME', card.name], card.quirk && ['QUIRK', card.quirk], card.group && ['BELONGS TO', card.group], card.place && ['LAST SEEN', card.place]].filter(Boolean).slice(0, 4), x, 270, width, ink, '#6b5a45');
    c.fillStyle = ink;
    c.fillRect(0, h - 78, w, 78);
    c.fillStyle = '#fff6e2';
    c.textAlign = 'center';
    c.fillText(fit(c, 'Do not approach. Call the police or the nearest hero.', w - 80, 32, plain(700)), w / 2, h - 28);
    c.textAlign = 'left';
}
