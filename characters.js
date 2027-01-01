/**
 * MHA - Helper Bot Extension — characters lorebook.
 *
 * The characters book decides everything with regex keys: which era a portrait belongs to, which progression
 * state applies, whether the person is named. `characters.facts.json` holds those same rules as plain data,
 * extracted once by running each entry's own keys against synthetic scenes. This module applies them:
 *
 *   - someone in the scene (in the bot's Cast line, named in the player's newest message, or tracked with a
 *     state code and named in the bot's latest reply; a creature named in that reply) gets the portraits meant for
 *     the current era and exactly one progression state;
 *   - someone only talked about gets their short "when mentioned" entry, if they have one;
 *   - everyone else gets nothing.
 *
 * Pure logic, no SillyTavern or DOM dependencies.
 */

import { isPastPeriod, isThere, plainLetters, runThrough } from './core.js';
import { hasPeriod, hideLaterLines, periodNumber } from './world.js';
import { BY_ID, HANGS_ON, ROUTE_NOTES, activeWhatIfs, allowed, alsoIn, askedAs, coveredBy, deathNoted, noteDenies, noteSays, saysDead, titleThen } from './whatif.js';

export const CHARACTER_DEFAULTS = Object.freeze({
    routeCharacters: true,
    // Upper limits on people per turn. 0 means no limit: everyone in the scene gets their entries, and everyone
    // only talked about gets their short one. A class of twenty in one room is twenty people.
    maxPeople: 0,
    namedCountsAsPresent: true,
    mentionEntries: true,
    // Someone talked about who has no short entry for the period gets a card instead: the "basic info" lines of
    // their portrait for the period, about 50 tokens.
    mentionCards: true,
    // A scene tracker in the bot's replies (see readTracker in core.js) places people the Cast line leaves out.
    // With this on they count as present and get their entries.
    trackerPresence: true,
    // Creatures (Nomu, High-Ends, the Monster Cat) never go in the Cast line, which the bot keeps for people. With
    // this on, one named in the bot's latest reply or in the HUD's Scene line is in the scene and gets its page.
    creaturesPresent: true,
    // Someone on the other end of a call, a text thread or a group chat speaks in the scene without being there, and
    // the bot lists them in Cast only some of the time. With this on they count as present (see findContacts).
    contactsPresent: true,
    maxMentions: 0,
    // State menu: the bot is shown the states each person in the scene can move to, so it can advance them.
    stateMenu: true,
    stateMenuPeople: 4,
    stateMenuOptions: 5,
    // People who have no code from the bot yet come first in the state menu, ahead of those who have one.
    menuNeedFirst: true,
    // The book's own table of the state each person starts a period in ("ERA STARTING DEFAULTS" on a person's
    // progression page) decides the state of someone the bot has given no code, ahead of the entries' own periods.
    bookStarts: true,
    // Someone in the scene for whom the bot assigned no code and the book has no default for the era gets a
    // stand-in: the state they were in when the period opened (see standInFor in selectCharacters).
    standInStates: true,
    // What the story has changed. Canon is only the default: the bot notes a lasting injury, a power come early, a
    // death or a rescue canon does not have, once, in its routing comment (see readChanges in core.js). The note goes
    // back to it with every reply, no state of canon's course loads by itself for that person any more, and a state
    // the book marks "early" is on offer before its time.
    storyChanges: true,
    // Whom the player plays. The player's version of a canon person outranks canon's: the bot says once who it is and
    // what is different (see whoIsPlayed), and no canon state is laid over them.
    playerCharacter: true,
    // Dossiers: a person's page plus their whole history, later events included. 'request' sends one when the
    // player asks for it (or with /mha-dossier) and for people in the scene once the story is over (MHA-23 and
    // MHA-24), unless the person has a full portrait written for that very period; 'always' sends it for everyone in the
    // scene who has one; 'off' never sends any.
    dossiers: 'request',
    // Where a dossier goes out in place of its person's standalone page, the lines of the page that the dossier
    // does not repeat go out beside it (see dossierPageExtras).
    pageBesideDossier: true,
    // Sections of a person's long record (see "Sections of the long records" below). The backstory, up to the
    // current period, when the scene turns to that person's past; and how the person speaks and carries
    // themself when little else is loaded for them.
    backstory: true,
    mannerWhenThin: true,
});

const norm = name => plainLetters(name).toLowerCase().replace(/[.’'`]/g, '').replace(/\s+/g, ' ').trim();
const escapeRegex = s => s.replace(/[/\\^$*+?.()|[\]{}]/g, '\\$&');
/** Any of these words at the beginning of a word; null for an empty list. */
const anyOf = L => (L?.length ? new RegExp(`(?<![A-Za-z])(?:${L.map(x => escapeRegex(plainLetters(x))).join('|')})`, 'i') : null);
/** Lower-cased, punctuation-free form of a name, used wherever two spellings have to be compared. */
export const normalizeName = norm;

/**
 * The first main-story period of the 87 states (81 codes) that carry no period and have no dated state with the
 * same code number to go by. Read from each entry's own text. Where a state could begin in more than one period
 * the earlier one is given, because a state offered a little early can be passed over while one held back cannot
 * be reached from the menu. Many codes carry their period in the number (DB23AP, GM16A); the others are numbered
 * in sequence and were placed by what they describe.
 */
const STATE_FROM = Object.freeze({
    // Before the licence exam and around Kamino
    IM02: 9, BJ02R: 10, KR01: 10,
    // The meeting with the Hassaikai and the raid
    MG01: 10, CP01: 10, OH04: 10, ER03: 11, MR04: 11, NG01: 11, NG02: 11, NG03: 11, NG04: 11, SN01: 11, TS04L: 11,
    // Remedial course, school festival, Joint Training
    RT02W: 12, CP02: 13, GN06: 13, GN07: 13, GN08: 13, LB01: 13, LB02I: 13,
    FT02: 15, HS01: 15, HS02: 15, HS02C: 15, HS03: 15, HS04: 15, IK02: 15, MY02: 15, NM02: 15, NM03: 15, SK01: 15,
    TI02: 15, TT01: 15,
    // Deika
    CK16F: 16, DU16C: 16, GI16B: 16, GM16A: 16, GM16R: 16, GT16H: 16, RD16L: 16, RD16S: 16, TG06: 16, TG06B: 16,
    TG06I: 16, TG06Z: 16, TW16F: 16,
    // The winter: Ending, the prison interview
    AZ07: 17, AZ07H: 17, ED01: 17, FY02H: 17, FY02S: 17, NT02: 17, PM17H: 17, PM17M: 17,
    // The raids
    HK07: 18,
    // The final war
    BR22FA: 22, GN12: 22, GN13: 22, HS22CH: 22, KD22HD: 22, KD22YW: 22, NA22KO: 22, NA22RE: 22, NG11: 22, SP07: 22,
    SP08: 22, YO22CM: 22, YO22FR: 22, YO22GV: 22,
    // Afterwards
    AM23EB: 23, DB23AP: 23, DB23MD: 23, EN23RT: 23, HB23VI: 23, NG23ST: 23, OC23GR: 23, OH23AP: 23, SP10: 23,
    ST23KN: 23, S23: 24,
});

/** Names no story uses as a word: found shouted ("BAKUGO!") and in small letters ("hey deku") as well. */
const NEVER_A_WORD = /(?<![A-Za-z@#_-])(?:deku|kacchan|izuku|midoriya|bakugou?|katsuki|todoroki|shou?to|ocha[ck]o|uraraka|iida|tenya|aizawa|eraserhead|toshinori|kirishima|eijirou?|kaminari|denki|jirou?|kyou?ka|yaoyorozu|tsuyu|asui|tokoyami|fumikage|mineta|ashido|hagakure|ojiro|aoyama|shinsou?|monoma|tetsutetsu|mirio|togata|amajiki|nejire|himiko|shigaraki|tomura|dabi|kurogiri|gigantomachia|chisaki|nighteye|hatsume|mirko|natsuo|fuyumi)(?![A-Za-z_])/gi;

/**
 * Names a player types small as well: "i call hawks", "I ask mina about it". Each is a word besides, in English or in another language. So
 * they count only in an English message of the player's that has no other name with a capital, and not where they stand as the word:
 * "a toga", "the shoji door", "kendo practice", "I endeavor to be polite".
 */
const TYPED_SMALL = new RegExp(`(?<![A-Za-z@#_'’-])(?:${('hawks toga momo mina sero hanta shoji mezo koji koda rikido sato toru yuga mashirao minoru hitoshi neito itsuka kendo ibara shiozaki setsuna tokage '
    + 'tamaki hado shota yagi enji endeavor keigo takami rumi usagiyama tsunagu hakamada jeanist toya jin bubaigawara atsuhiro sako shuichi iguchi spinner magne overhaul kai eri kota inko mitsuki rei mei '
    + 'melissa camie utsushimi inasa yoarashi nemuri kayama hizashi sekijiro nezu edgeshot kamui ryukyu centipeder uwabami gunhead selkie burnin mandalay ragdoll cementoss ingenium tensei geten machia '
    + 'moonfish nagant stendhal uravity froppy creati chargebolt tsukuyomi lemillion suneater yaomomo tsu nomu giran torino destro garaki ujiko wolfram flect rody afo vlad nana yoichi kudo banjo tenko kotaro '
    + 'honenuki kuroiro komori kinoko awase kamakiri shishida kaibara tsunotori yanagi kodai tsuburaba shoda fukidashi habuko naomasa tsukauchi koichi kazuho knuckleduster').split(' ').join('|')})(?![A-Za-z_]|-(?!(?:san|chan|kun|sama|senpai|sensei)(?![A-Za-z])))`, 'g');
const SMALL_WORD_BEFORE = /(?<![A-Za-z])(?:an?|the|my|his|her|our|your|their|these|those|some|two|three|plays?|playing|practi[cs](?:e|es|ing)|do|does|doing|learn(?:s|ing)?|complete|total|full|needs?|white|paper|sliding)\s+$/i;
const SMALL_WORD_AFTER = /^(?:shoji\s+(?:doors?|screens?|panels?|walls?|paper|frames?|windows?)|kendo\s+(?:club|practi[cs]e|match(?:es)?|sticks?|swords?|class(?:es)?|lessons?|training|team|gear|armou?r|room|dojo|style|stance|tournament)|(?:overhaul|endeavor)\s+(?:to|the|this|these|his|her|my|our|your|their|its|of|an?)|banjo\s+(?:music|strings?|player|solo))(?![A-Za-z])|^hawks\s+(?:circl|fly|nest|soar)/;
/** The ones above that are a word in the first place. */
const RATHER_A_WORD = /^(?:hawks|toga|shoji|kendo|endeavor|overhaul|spinner|ragdoll|momo|nana|banjo)$/;
/** Words of English that no other common language has: "eri" is Italian as well, "rei" Portuguese, "kota" Indonesian. */
const RE_ENGLISH = new RegExp(`(?<![\\p{L}])(?:i['’](?:m|ll|ve|d)|i am|come (?:here|on|with|over|back)|${('the and my you your with him his she this that these those what where when why who how have were hey hello here there go goes going went get got lets please it '
    + 'its from about our they them their ask asks asked tell tells told call calls called look looks looked walk walks walked run runs ran say says said saw think know need would could '
    + 'should cannot not just then up out into through wait back away after before while because if but now very too hug hugs kiss hit attack fight take takes give gives smile smiles nod '
    + 'nods wave waves talk talks sit sits try next good morning night thanks thank sorry yes yeah okay jump follow push pull hold throw punch kick turn visit text phone ring meet join find '
    + 'leave bring show watch hear listen open knock greet pat touch catch save heal shoot stab dodge block charge dash fly whisper shout yell scream laugh cry glare stare point reach lean step start '
    + 'keep stay wants speak train spar invite order are waiting coming looking standing sitting talking walking running smiling laughing crying sleeping training fighting trying doing '
    + 'love hate miss trust warn beg carry drag offer promise remind challenge defeat forgive rescue protect comfort tease admire thought wonder explain agree decide hide sneak approach continue check activate '
    + 'again around behind toward towards until everyone something anything nothing today tomorrow tonight yesterday').split(' ').join('|')})(?![\\p{L}])`, 'iu');
const RE_NAME_INSIDE = /(?<=[\p{L}\p{N},;)'’]\s+)(?!I(?![\p{L}])|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|(?:Janu|Febru)ary|March|April|May|June|July|August|(?:Septem|Octo|Novem|Decem)ber|English|Japan)\p{Lu}\p{Ll}/u;
const typedSmall = text => !RE_NAME_INSIDE.test(text) && (RE_ENGLISH.test(text) || /^\P{L}*(?:i(?:\s+[\p{L}'’-]+){2,3}|[\p{L}'’-]+(?:\s+[\p{L}'’-]+)?)\P{L}*$/u.test(text));

/**
 * The words with a long vowel in the names of this world, as the wiki romanises them. People write each as "Jiro", "Jirou" or
 * "Jirō", and mix them within one name: "Kyoka Jirou", "Hitoshi Shinsou". The book has only some of these.
 */
const LONG_WORDS = new Map(('Bakugō Banjō Chōjūrō Chūma Daigorō Danjūrō Eijirō Eizō Fūtō Gōto Hadō Harusaburō Hiryū Hōjō Hōyō Ichirō Ikajirō Itejirō Iwakō '
    + 'Iyarō Jirō Jōi Jūrōta Jūzō Kagerō Kendō Kojirō Kotarō Kudō Kyōka Kyōtoku Kyūdai Kōda Kōga Kōichi Kōji Kōki Kōkū Kōsei Kōta Kūgo Mezō Mōra Nakaōji '
    + 'Rikidō Ryō Ryū Ryūichi Ryūko Ryūkyū Satō Sekijirō Shindō Shinjirō Shinsō Shōda Shōji Shōko Shōta Shōto Shūichi Shūzenji Sōga Sōsaki Taishirō Tenkō '
    + 'Tōchi Tōgata Tōru Tōteki Tōya Yō Yōsetsu Yū Yūga Yūyu Ōji Ōkameda').normalize('NFC').split(' ').map(w => [plainLetters(w), w]));
const LONG_LETTERS = { ō: ['o', 'ou'], ū: ['u', 'uu'], Ō: ['O', 'Ou'], Ū: ['U', 'Uu'] };
/** First names many other people have too: alone they count only as the book writes them, never in a spelling of ours. */
const COMMON_ALONE = new Set(['Yo', 'Yu', 'Ryu', 'Ryo', 'Oji', 'Joi', 'Shoko', 'Ryuko', 'Ryuichi', 'Koki', 'Kosei', 'Ichiro', 'Kotaro', 'Tenko', 'Goto', 'Mora', 'Futo', 'Yuyu']);
/** Family name first is not in the book for these. */
const TURNED = new Set(['Shoto Todoroki', 'Ochako Uraraka', 'Toshinori Yagi', 'Keigo Takami', 'Futo Nagashira', 'Shinjiro Hohoemi', 'Ginji Kurau', 'Daikaku Miyagi', 'Hokuto Hario', 'Sansan Haruaki', 'Aorio Kuraishisu']);
const waysToWrite = w => [...[...(LONG_WORDS.get(w) ?? w)].reduce((all, c) => all.flatMap(x => (LONG_LETTERS[c] ?? [c]).map(y => x + y)), ['']), ...(w === 'Toru' ? ['Tooru'] : [])];
/** Every other way to write a name of the book: both orders where one of its two words has a long vowel. */
function otherSpellings(name) {
    const words = plainLetters(name).split(' ');
    // "Shoto's sister", "Kota Izumi's mother": all of it written out.
    if (words.length > 2 || /[’']s /.test(name)) return [plainLetters(name).replace(/[A-Za-z]+/g, w => (LONG_WORDS.has(w) ? waysToWrite(w).at(-1) : w))];
    if (!(words.some(w => LONG_WORDS.has(w)) || TURNED.has(words.join(' ')))) return [];
    if (words.length === 1) return COMMON_ALONE.has(words[0]) ? [] : waysToWrite(words[0]);
    return waysToWrite(words[0]).flatMap(a => waysToWrite(words[1]).flatMap(b => [`${a} ${b}`, `${b} ${a}`]));
}

/** What people call somebody besides, by a name the book has for them. Never where the book has it for somebody else. */
const ALSO_CALLED = Object.entries({
    'All Might': ['Allmight', 'AllMight', 'All-Might'], 'All For One': ['AllForOne', 'All-For-One'], 'Endeavor': ['Endeavour'], 'Best Jeanist': ['Jeanist'],
    'Star and Stripe': ['Stars and Stripes', 'Star and Stripes', 'Stars and Stripe'], 'Toshinori Yagi': ['Yagi'], 'Naomasa Tsukauchi': ['Tsukauchi', 'Detective Tsukauchi'],
    'Itsuka Kendo': ['Kendo'], 'Momo Yaoyorozu': ['Yaomomo'], 'Eraserhead': ['Eraser'], 'Present Mic': ['Mic'], 'Pony Tsunotori': ['Pony'],
});
/** A hero name that passes from one person to another: whose it is in which periods, unless the book says it itself ("name_eras"). */
const NAME_PASSED_ON = [
    { name: 'ingenium', label: 'tensei iida', holds: era => /^MHA-(?:0[0-6]|VIG-.+)$/.test(era) },
    { name: 'ingenium', label: 'tenya iida', holds: era => /^MHA-(?:0[7-9]|[12]\d|FILM-.+)$/.test(era) },
];

/** Ordinary words that also appear as a name or alias; never treated as a mention on their own. */
const NOT_A_MENTION = new Set(['all', 'one', 'the', 'man', 'kid', 'boy', 'girl', 'big', 'sis', 'second', 'third', 'first',
    'doctor', 'native', 'manual', 'gentle', 'father', 'mother', 'chief', 'principal', 'leader', 'boss', 'master', 'king', 'child',
    // Yo Shindo's hero name; in the chats nearly always "the Grand Commander" or "the Subterranean Grand Assembly".
    'grand']);
/**
 * Names that are also an ordinary word at the start of a sentence: Chitose Kizuki's codename Curious against
 * "Curious, she leans in" or "Mood: Curious and casual". Such a name is not a mention where it opens a sentence and
 * is followed by a punctuation mark, a hyphen or "and" ("Curious-curious~"); "Curious requests an interview",
 * "Curious’s voice" and "with Curious in the alley" still are.
 */
const ALSO_A_WORD = new Set(['curious']);
/**
 * Names that are also ordinary words, and so count only when written with a capital: the High-Ends against "high-end
 * prosthetic legs", the villain The Gifted against "the gifted students", the hero Blackbelt against "a blackbelt in
 * judo". A longer name holding one is read as usual ("high-end Nomu" is High-End Nomu). Every word of it has its capital:
 * "Dark shadows creep" and "Black mist curls" at the start of a sentence are not Tokoyami and Kurogiri.
 */
const CAPITALS_ONLY = new Set(['high-end', 'high-ends', 'high end', 'high ends', 'the gifted', 'the realist', 'blackbelt', 'omochi', 'robbery gang', 'looter villain', 'trash villain', 'lunch rush', 'water hose', 'the fly', 'earphone jack', 'loud cloud',
    'dark shadow', 'black mist', 'grape juice', 'gale force', 'turtle neck', 'the sixth', 'class a', 'thousand eyes', 'giant villain', 'elderly passerby', 'monster cat', 'stars and stripes', 'star and stripes', 'stars and stripe']);
const inCapitals = name => name.replace(/^the\s+/i, '').split(/\s+/).every(w => /^[A-Z]/.test(w) || /^(?:and|of|the|for)$/.test(w));
/**
 * "We all might die" and "all might be lost" against a player who writes "i ask all might" in small letters. A plain verb
 * follows the word; what follows a man is anything else: "is that all might?", "i heard that all might teaches here".
 */
const NOT_ALL_MIGHT = (text, at, end) => /^[Aa]ll might$/.test(text.slice(at, end)) && !AFTER_A_MAN.test(text.slice(end, end + 32))
    && (/\b(?:we|you|they|it|us|them|that|this|these|those)\s+$/i.test(text.slice(Math.max(0, at - 8), at)) || /^\s+(?:be|have|not|never|still|just|yet|seem|as well|come|go|end|die)\b/.test(text.slice(end, end + 12)));
const AFTER_A_MAN = /^(?!\s+[a-z])|^\s+(?:(?:not|never|still|just|yet|also|only|really|already)\s+)?(?:as(?!\s+well\b)|is|isnt|was|wasnt|has|had|does|did|can|cant|will|would|could|should|must|and|or|but|when|while|who|here|there|in|on|at|to|with|for|from|by|about|said|told|came|went|sent|took|gave|made|got|left|saw|knew|taught|chose|(?!(?:need|feed|bleed|speed|succeed|proceed|exceed|breed|heed|shed|shred|embed|bring|sing|cling|swing|sting|fling|ring|spring|sling|wring|focus|perhaps|sometimes|always)\b)[a-z]+(?:[^\Ws]s|ed|ing))\b/;
/** "We do it all for one reason" and "one for all and all for one", in small letters, are not the villain. */
const NOT_ALL_FOR_ONE = (text, at, end) => /^[Aa]ll[ -]for[ -]one$/.test(text.slice(at, end)) && (!AFTER_A_MAN.test(text.slice(end, end + 32)) || /\bone for all,?(?:\s+(?:and|,))?\s+$/i.test(text.slice(Math.max(0, at - 24), at)));
/** The flag, not the hero. */
const NOT_STARS = (text, at) => /\bthe\s+$/i.test(text.slice(Math.max(0, at - 6), at));
const opensSentence = (text, at) => /(?:^|[.!?:;"“”`*(\n—–]|\.\.\.)\s*$/.test(text.slice(Math.max(0, at - 6), at));
const goesOnAsAWord = (text, end) => /^(?:[,.!?;:~-]|\s+and\b)/.test(text.slice(end, end + 5));
/** What makes a verb of a name at the start of a sentence: "Snatch it", "Compress those files". */
const AS_A_VERB = /^\s+(?:the|an?|your|my|our|his|her|their|its|those|these|that|this|it|them)\b/;
/**
 * What makes a number of "Nine lieutenants" and "Thirteen years". Nothing that is also something a person does: Thirteen
 * "paces", "calls", "steps", "points" and "guards", and in a story told in the past "hurried students to the exit".
 */
const COUNTED = /^\s+(?:of(?!\s+(?:all\s+people|course)\b)|dead(?!\?)|missing|(?:wounded|injured)(?!\s+(?:(?:his|her|the|my|your|our|me|him|them|himself|herself)\b|[A-Z]))|more|times|percent|hundred|thousand|million|o['’]clock|(?:(?:[a-z]+(?:y|ive)|armed|masked|hooded|injured|wounded|exhausted|frightened|terrified|uniformed|missing|more|other)\s+)?(?:seconds|minutes|hours|days|nights|weeks|months|years|decades|floors|stories|feet|meters|metres|miles|yards|kilometers|kilometres|people|men|women|students|children|kids|heroes|villains|lieutenants|robberies|bodies|chairs(?!\s+(?:the|a|an|this)\b)|teams(?!\s+up\b)|others))\b/;
/** What stands before a number: "Number Nine", "Room Thirteen". In small letters it is a place: "in that room Thirteen waits". */
const A_LABEL = /\b(?:[Nn]umber|Room|Floor|Level|Chapter|Episode|Grade|Gate|Table|Unit|Page|Case|Ward|Sector|Act|Part)\s+$/;
/** What a clock, a list or a sum makes of "Nine" even where he may well be in the scene: "Nine on the dot", "Nine, ten". */
const A_NUMBER = /^(?:-(?:thirty|fifteen|forty|fifty|ten|to|out)\b|[,.]*\s*(?:ten|eleven|eight|seven)\b|\s+(?:on the dot|out of|to (?:one|ten|five)|or (?:ten|so)|and a half|in the (?:morning|evening)|at night|[ap]\.?m\b|thirty|fifteen|forty|fifty|twenty|far|empty|full|long|whole|straight|separate|different)\b)/i;
/**
 * What goes on as only a person does: "Nine's voice", "Nine raises his hand", "**Nine** (Nabu Island)", "Nine: ", "Nine,
 * stop!", "Nine orders Slice to follow". A number is followed by things, so a verb counts when it has an object that no
 * counted thing would have ("Nine steps to the door" does not), or when it is one that is not also a thing.
 */
const NOT_A_VERB = String.raw`(?:steps|blocks|rows|rings|rounds|shots|hits|paces|places|points|turns|floors|stories|miles|metres|meters|feet|yards|inches|hours|minutes|seconds|days|weeks|months|years|times|others|men|kids|students|heroes|villains|people|frames|seats|stitches)\b`;
const NEXT_NUMBER = '(?:One|Two|Three|Four|Five|Six|Seven|Eight|Ten|Eleven|Twelve)';
const AS_A_PERSON = new RegExp(String.raw`^(?:['’](?:s|ll|d)\b|\*\*|!|:|\.[A-Z][a-z]+:|-(?:san|sama|sensei|kun|chan|dono)\b|,\s+(?:(?:stop|wait|no|don['’]?t|please|you|let|his|the|are|what|why|where|how|who|we|can|do|did|is|have|come|run|look|listen|thank|behind|get|give|put|leave|help|hold|wake|it['’]s\s+(?:over|me|you|us|him|time))\b|I(?:['’]m|['’]ll|['’]ve)?\s+(?!(?:think|guess|believe|count|counted|suppose|said|say|reckon|mean|bet|make|see|saw|had|have)\b)[a-z]|(?!${NEXT_NUMBER}\b)[A-Z][a-z])|\s+(?:and\s+(?:his\b|(?!${NEXT_NUMBER}\b)[A-Z][a-z])|(?:is|was|has|had|will|would|can|could|does|did|must|should|may|might|never|himself|says|said|asks|asked|took|told|killed|went|came|stood|spoke|saw|knew|made|gave|held|threw|caught|struck)\b|(?:do(?:es)?|did|is|was|has|had|wo|ca|could|would|must)n['’]t\b|(?:still|already|also|then|just|only|slowly|finally|simply)\s+(?:is|was|has|had|(?!${NOT_A_VERB})[a-z]+s)\b|turns\s+(?:to\s+(?:me|you|us|him|her|them|face)|towards?|around|away)\b|(?:steps|points)\s+(?:towards?|forward|aside|at)\b|(?:grins|smirks|smiles|laughs|nods|stares|glares|looks|walks|wants|knows|sees|hears|feels|takes|tilts|raises|lowers|lifts|holds|grabs|speaks|answers|replies|whispers|growls|snarls|frowns|sighs|pauses|appears|vanishes|disappears|throws|hovers|coughs|staggers|stumbles|kneels|watches|ignores|refuses|remembers|notices|reaches|crushes|summons|catches|opens|closes|clenches|narrows|studies|considers|continues|begins|tries|keeps|lets|gets|goes|comes|brings|gives|tells|makes|approaches|advances|retreats|lunges|roars|exhales|inhales|blinks|shrugs|chuckles|scoffs|leans|sneers|rises|bleeds|collapses|dies|sleeps|breathes|smiled|smirked|grinned|laughed|nodded|stared|glared|looked|turned|walked|stepped|leaned|sighed|coughed|screamed|shouted|roared|whispered|replied|answered|paused|frowned|growled|snarled|staggered|stumbled|knelt|appeared|vanished|disappeared|collapsed|waited|sat|rose|ran|flew|froze|began|wanted|thought|felt|heard|grabbed|kept|got|sent|brought|led|attacked)\b|(?:stands|sits|waits|lies|lands|moves|falls|flies)\s+(?:in\s+(?:the|his|a|my|front)|at|on|by|to|from|silent|before|behind|beside|between|above|over|under|near|there|here|still|alone|motionless|unconscious|dead|for|toward|towards)\b|(?:screams|shouts|yells)\s+(?:at\s+(?:me|you|us|him|her|them|the|[A-Z][a-z])|for|his|her|my|in\s+(?:pain|rage|agony|fury))\b|steps\s+(?:closer|out|in(?!\s+(?:all|total)\b)|inside|onto|off|over|up|through|between)\b(?!,)|(?:left|found|read|hit|cut|put|let|lost|met|fought|beat|broke|tore|drew|shook|set)\s+(?:the|his|her|him|himself|me|you|us|them|it|its|my|your|our|their|[A-Z][a-z])\b|(?!${NOT_A_VERB})[a-z]+(?:s|ed)\s+(?:(?:the|his|her|him|himself|me|you|us|them|it|its|my|your|our|their|forward|towards?|down|up|back|away|into)\b|an?\s+(?!(?:day|week|month|year|night|piece|side|head|time|minute|second|hour|person|row)\b)|to\s+(?:me|you|us|him|her|them|face)\b|(?!${NEXT_NUMBER}\b)[A-Z][a-z])))`);
/**
 * More names that are ordinary words, each with what gives the word away: "start" where the name opens a sentence and
 * so would have its capital anyway, "any" everywhere, "before" what stands in front of it (unless "name" stands behind), "around" both. For "Nine" the word is the
 * usual reading there, and a person has to show; "here" is the rule while he is in the story, where it is the other way
 * round. What the scene has in its Cast line is not read this way: there a name is a name.
 */
const WORD_CLUES = new Map([
    // "Curious about the noise, I …", "Curious students stare", "Curious looks follow me".
    ['curious', { start: text => (!AS_A_PERSON.test(text) && !/^\s+(?:(?:glances|gazes|peers|stares|glares)\s+(?:at|up at|over at|down at)\s|(?:winks|attacks|requests|dodges|explodes|scribbles|sits|types|calls)\b)/.test(text)) || /^\s+(?:looks|stares|glances|gazes|glares|smiles|whispers|murmurs|eyes|faces)\s+(?:follow|greet|fill|meet|met|from|of|and|come|came|turn|turned|are|were|all|around|everywhere|track|pass|spread|ripple|sweep|land|linger|drift|dart|find|trail)\w*\b/.test(text) }],
    ['nine', { start: text => !AS_A_PERSON.test(text), here: text => COUNTED.test(text) || A_NUMBER.test(text), counted: true, before: A_LABEL }],
    ['thirteen', { start: COUNTED, before: A_LABEL }],
    ['twice', { answer: /\bhow\s+(?:often|many|frequently)\b/i, start: /^\s+(?:the|an?|as|this|that|more|before|daily|per|each|every|in a row|my|your|his|her|its|our|their|I|he|she|we|they|you)\b/ }],
    ['wash', { start: /^\s+(?:the|an?|your|my|our|his|her|their|its|those|these|that|this|it|them|up|down|off|out|away)\b/ }],
    ['snatch', { start: AS_A_VERB }],
    ['compress', { start: AS_A_VERB }],
    ['overhaul', { start: AS_A_VERB }],
    // Raised, lowered and pulled are what is done to a hood, and in the past tense what the Nomu does: "Hood raised one arm".
    ['hood', { start: /^\s+(?:(?:up|down|off)(?!\s+(?:ahead|there|here|above|on)\b)|over(?=\s+(?:his|her|my|your|their|its)\b)|low(?!\s+(?:over|above)\s+the)|shadowing|hiding|(?:drawn|pulled|raised|lowered)(?=\s*(?:[^\w\s]|$)|\s+(?:up|low|tight|over|close|forward|against|around|and|so|as)\b|\s+(?:down|back)(?=\s*(?:[^\w\s]|$)|\s+(?:over|to|from|and|so|low)\b)|\s+half(?:way)?\b|\s+to\s+(?:hide|cover|shield|show|reveal)\b|\s+from\s+(?:his|her|my|their|the)\s+(?:head|face|eyes|hair)\b))\b/ }],
    ['ending', { start: /^(?:\s*\/|\s+(?:(?:with|in|on)(?!\s+(?:the|his|front|top)\b|\s+[A-Z])|of|the|an?|my|your|his|her|our|their|its|it|this|that|these|those)\b)/ }],
    ['crust', { start: /^\s+of\b/ }],
    ['slice', { any: /^\s+of\b/, start: AS_A_VERB }],
    ['creature', { any: /^\s+Rejection\b/i }],
    // One of a kind only: Midnight "trains the class" and "snacks", Pinky "swears" and "promises".
    ['pinky', { any: /^\s+fingers?\b/i, thing: /^\s+(?:swear|promise|toe)\b/i }],
    // As the hour it is a sentence of its own ("Midnight. I cannot sleep.") or something that strikes and passes.
    ['midnight', { any: /^\s+(?:blue|oil|sun)\b/, thing: /^\s+(?:black|snack|train)\b/, start: /^(?:[.…]+(?=\s*(?:\n|$|[A-Z*]))|\s+(?:strikes|struck|nears|neared|came and went|comes and goes|(?:passe[sd]|approache[sd]|comes|came)(?=\s*(?:[.,;!…\n]|$|and\b))))/ }],
    ['muscular', { any: /^\s+(?:build|body|frame|physique|figure|arms?|forearms?|hands?|legs?|thighs?|calves|chest|back|torso|shoulders|neck|guy|man|woman|boy|girl|teen(?:ager)?|student|type|(?:and|but|yet|with an?)\s+(?:tall|lean|broad|short|slim|athletic|stocky|toned|compact|heavy|lithe|wiry))\b/i, before: /(?:Build|Body|Physique|Frame|Figure|Type|Shape)\W{1,4}$/i }],
    ['woman', { start: text => !AS_A_PERSON.test(text) || /^[,!]/.test(text) }],
    ['robot', { any: /^\s+(?:parts?|arms?|legs?|limbs?|wreck\w*|pieces?|debris|scraps?|dogs?|army|armies|villains?|pilots?|fights?)\b/i, start: text => !AS_A_PERSON.test(text) || /^[,!]/.test(text) }],
    ['tiger', { any: /^\s+(?:stripes?|striped|claws?|eyes?|skin|lil(?:y|ies)|print|balm|sharks?|cubs?|tails?|moth(?:er|s)?|mom)\b/i }],
    ['kendo', { any: /^\s+(?:Rappa|practi[cs]e|training|club|class(?:es)?|lessons?|match(?:es)?|tournaments?|gear|bags?|hall|helmet|coach|captain|armou?r|swords?|sticks?|stances?|dojo|team|is\s+my\s+(?:sport|life|passion|hobby|favou?rite\s+(?:sport|hobby|thing))\b|instructor|champion|uniform|moves?|and\s+(?:judo|karate|aikido|kyudo|iaido|archery|boxing))\b/i, before: /\b(?:do|does|did|doing|done|my|like|learn|teach|study|practi[cs]e|in|of|judo,|karate,)\s+$|(?:\b(?:am|is|are|was|were|be|been)|['’](?:m|s|re))\s+at\s+$/i, name: /^['’]s\b/,
        // "After Kendo, I shower", at the start of a sentence; but "I step in after Kendo, then bow" and "After Kendo, Monoma steps up".
        around: (before, after) => /(?:^|[.!?…:"“”*\n]\s*)After\s+$/.test(before) && /^,(?!\s+(?!I\b)[A-Z])/.test(after) }],
    ['eraser', { any: /^\s+(?:marks?|dust|shavings|crumbs|bits|rubber|and\s+(?:pencils?|pens?|rulers?))\b/i, before: /\b(?:an?|my|your|his|her|pencil,?|pink|white)\s+$/i }],
    ['mic', { any: /^\s+(?:drops?|check|test|stands?|feedback|in\s+(?:hand|my|his|her|your|the)|on|off|up|cable|cord)\b/i, before: /\b(?:an?|the|my|your|his|her|hot|open)\s+$/i }],
    ['pony', { any: /^[\s-]?(?:tails?|rides?|express|cars?)\b/i, before: /\b(?:an?|the|my|your|his|her|little)\s+$/i }],
    ['mustard', { any: /^\s+(?:yellow|seeds?|sauce)\b/ }],
    ['star', { any: /^\s+(?:Wars|Trek|light|shine|fruits?|charts?|maps?|signs?|athletes?|students?|pupils?|players?|quality|systems?|shaped|formations?|dust)\b/i }],
    ['bomber', { any: /^\s+jackets?\b/i }],
]);
/**
 * "Bomber-Jacket", "Thirteen-year-old" and "Midnight-blue" are words. Everything else behind a hyphen leaves the name a
 * name: "Midnight-sensei", "Overhaul-dono", "the Twice-Compress team", "Twice-look out!".
 */
const IN_A_COMPOUND = /^-(?:year|month|week|day|hour|minute|second|foot|inch|meter|metre|mile|story|storey|floor|page|man|person|point|time|tailed|sided|fold|hundred|thirty|fifteen|to|old|jacket|blue|black|dark|yellow|colou?red|shaped|sized|made|like|less|level|form|style|weekly|daily|told|baked|over|up|down|out|swear|promise|spangled|crossed|lit|studded|struck)s?\b/i;
/**
 * The last question of a text, for an answer that stands alone behind it. Of "How many were there? Who led them?" only the
 * second is still open; a mere "Hm?" or "Once? More?" goes with the question in front of it.
 */
const lastAsked = text => {
    const t = String(text ?? ''), at = t.lastIndexOf('?');
    if (at < 0 || t.length - at > 200) return '';
    const parts = t.slice(Math.max(0, at - 160), at + 1).split(/(?<=(?<!\.)[.!?])(?<!\b(?:Mr|Mrs|Ms|Dr|St|Prof)\.)["“”*]*\s+(?!\.)|\n+/).filter(x => /\p{L}/u.test(x));
    let last = parts.length - 1;
    while (last > 0 && /\?\W*$/.test(parts[last - 1]) && (parts[last].match(/[\p{L}'’]+/gu) ?? []).length <= 3 && !/\b(?:who\w*|which|what|where|when|why|how|name|him|he|them)\b/i.test(parts[last])) last--;
    return parts[last] ?? '';
};
/** What may stand around a bare count: a shrug before it, "I think" behind it. Seeing or calling somebody makes a name of it. */
const RE_GESTURE = /^[^"“”]{0,120}$/, RE_SEES_SOMEBODY = /\b(?:see|sees|saw|spot(?:s|ted)?|notic\w+|recogni[sz]\w+|wav(?:e|es|ed|ing)|call(?:s|ed|ing)?|shout\w*|yell\w*|point(?:s|ed|ing)?|nam(?:e|es|ed)|turn(?:s|ed)?\s+to\s+(?:him|the\s+man)|mask\w*|villains?|League|Jin|Bubaigawara|clones?|walks?\s+in|comes?\s+in|enters?)\b/i;
const RE_HEDGE = /^[.,…]*\s*(?:I\s+(?:think|guess|believe|suppose|say|said|mutter|mumble|answer|reply|whisper|admit)|maybe|perhaps|at\s+(?:most|least)|so\s+far|actually|or\s+(?:so|three\s+times)|sir|ma['’]?am|doctor|doc|sensei)\s*[.,!?…]*\s*(?:["“”*]|$)/i;
const RE_CALLS_OUT = /^[.,!?…]*["“”*]+\s*(?:\p{L}+\s+)?(?:(?:call|wave|beckon|greet)(?:s|ed)?\b(?!\s+(?:back|it\s+back))|(?:shout|yell|scream|cry|cri|hiss|whisper)(?:e?s|e?d)?\s+(?:(?:out|over|across)\s+)?(?:to|at|for|after)\s+(?:him|Twice|Jin|the\s+(?:man|villain)))/iu;
/** "Twice," as the answer to "How often?", whoever asked and whatever the hands do meanwhile. "Twice, wait!" is a call. */
function isTheCount(clue, text, at, end, asked) {
    const front = text.slice(Math.max(0, at - 400), at), after = text.slice(end, end + 80), alone = /^[.,!?…]*(?:["“”]|[ \t*]*(?:\n|$))/.test(after) || RE_HEDGE.test(after);
    if (!alone || RE_CALLS_OUT.test(after)) return false;
    const lead = front.replace(/["“”*\s]*(?:\b(?:um+|uh+|er+|hm+|well|ah|oh)\b[\s,.…-]*)*$/i, '');
    if (asked && clue.answer.test(asked)) {
        if (!/\p{L}/u.test(lead)) return true;
        // With quotes about, the count is what is said; "I shrug. Twice." does without them.
        const said = /["“”*]\s*(?:\b(?:um+|uh+|er+|hm+|well|ah|oh)\b[\s,.…-]*)*$/i.test(front) || /[.!?…]\s*$/.test(front);
        if (said && RE_GESTURE.test(lead) && !RE_SEES_SOMEBODY.test(lead) && !/^!/.test(after)) return true;
    }
    // Question and answer in one text: "How often?" she asks. "Twice," he says.
    const quoted = /["“”]$/.test(front) && /^[.,!?…]*["“”]/.test(after), bare = /[.!?…*"“”]\s*$/.test(front) && /^[.,…]*[ \t*]*(?:\n|$)/.test(after);
    return (quoted || bare) && /\?["“”*]*[^"“”]{0,120}["“”]?$/.test(front) && clue.answer.test(lastAsked(front)) && !RE_SEES_SOMEBODY.test(front.slice(front.lastIndexOf('?')));
}
function isOnlyAWord(key, text, at, end, here, asked = '') {
    const clue = WORD_CLUES.get(key);
    if (!clue) return false;
    const after = text.slice(end, end + 48);
    const before = text.slice(Math.max(0, at - 12), at);
    const says = test => (typeof test === 'function' ? test(after) : !!test?.test(after));
    if (clue.answer && isTheCount(clue, text, at, end, asked)) return true;
    if (IN_A_COMPOUND.test(after) || says(clue.any) || (clue.before?.test(before) && !clue.name?.test(after)) || clue.around?.(before, after)) return true;
    // "The Midnight train" and "Pinky promise?", but "I watch Midnight train the girls" and "I made Pinky promise".
    if (says(clue.thing) && (!/[a-z]\s+$/.test(before) || /(?:^|\s)(?:an?|the|my|your|our|his|her|this|that|we|to)\s+$/i.test(before))) return true;
    // Behind a word in small letters the capital already says that it is the name: "I hate Nine more than anyone".
    if (clue.counted && COUNTED.test(after) && !/[a-z,]\s+$/.test(before)) return true;
    // Set off in the middle of a sentence it is a name: 'the man they call "Nine"', "the villain (Nine)".
    const setOff = /[a-z]\s+(?:["“”*(]|[—–]\s*)$/.test(before) && /^(?:["“”*)]|\s*[—–])/.test(after);
    return opensSentence(text, at) && says((here || setOff) && clue.here ? clue.here : clue.start);
}
/**
 * A name someone stumbles over: "Sho... to..." is Shoto, not Sho. "Sho—to the left!" and "Dai... go!" are not, so "to"
 * counts only where the voice breaks off again or the line ends, and "go" never.
 */
const STUMBLE = /^(?:\.{2,4}|…|—|-)\s*(?!(?:go|servant|i|u)\b)([a-z]{1,8})(?=\s*(?:\.{2,}|…|-(?![a-z])|—|["”*!?]|$))/;

/** The film Nine is the villain of, and those who are only ever in a story together with him. */
const NINES_FILM = 'MHA-FILM-02';
const NINES_PEOPLE = /\b(?:Nabu Island|Chimera|Mahoro|Katsuma)\b/;

/** Where a film sits in the main story, as in the world book. */
const FILM_PERIOD = Object.freeze({ 'MHA-FILM-01': 7, 'MHA-FILM-02': 16, 'MHA-FILM-03': 17, 'MHA-FILM-04': 21 });
/** The letters and number of a state code: "EN06" for EN06, EN06A and EN06H. */
const codeFamily = code => /^([A-Z]{1,4}\d{2})/.exec(String(code ?? ''))?.[1] ?? null;

/**
 * @param {object} facts Parsed characters.facts.json
 * @param {{joinNames?: boolean, placeStates?: boolean, namesInsideNames?: boolean}} [options] The first two
 *   default to on; switched off they give the index as it was built before 1.18.0, for comparing versions. With
 *   `namesInsideNames` a name is also found inside another person's longer name, as it was before 1.20.0.
 */
export function buildCharacterIndex(facts, options = {}) {
    const eraIndex = new Map(facts.eras.map((era, i) => [era, i]));
    const entries = facts.entries.map(f => ({
        uid: f.u,
        comment: f.c,
        kind: f.k,
        code: f.d ?? null,
        group: f.g ?? '',
        order: f.o,
        chars: f.s,
        // Of those characters, how many are facts added to the portrait afterwards (the rule's "added").
        added: f.a ?? 0,
        // The rule's "stands_for": names of a kind that mean this one creature in the periods given.
        standsFor: (f.f ?? []).map(x => ({ names: (x.n ?? []).map(norm), mask: BigInt('0x' + (x.e || '0')) })),
        // The same, by the scene's place and by how the creature is described ("stands_for_if").
        standsForIf: (f.f2 ?? []).map(x => ({ names: (x.n ?? []).map(norm), mask: BigInt('0x' + (x.e || '0')), only: !!(x.o || x.w?.length), beside: !!x.b, cast: !!x.t, spoken: !!x.s, kin: !!x.k, place: placeLike(x.p), notPlace: placeLike(x.q), look: anyOf(x.l), called: calledLike(x.c), from: anyOf(x.w) })),
        // The rule's "known_as": short names that are this person in the periods given and nobody, or an ordinary word, in the others.
        knownAs: (f.k2 ?? []).map(x => ({ names: x.n ?? [], mask: BigInt('0x' + (x.e || '0')), instead: !!x.i })),
        // The rule's "name_eras": names of this portrait that count in the periods given only (see `namesNow`).
        nameEras: (f.n2 ?? []).map(x => ({ names: (x.n ?? []).map(norm), mask: BigInt('0x' + (x.e || '0')) })),
        // The rule's "early": this story may bring the state about before canon does.
        early: f.y ? { mask: BigInt('0x' + (f.y.e || '0')), when: f.y.w, after: f.y.a || null } : null,
        // The rule's "turns": what canon does to the person for good, by period.
        turns: (f.t ?? []).map(x => ({ era: x.e, period: Number(x.e.slice(4)), what: String(x.w ?? '').replace(' after he had killed Twice', ''), codes: x.c ?? [], as: Number((x.a ?? x.e).slice(4)), id: x.i ?? null, dead: !!x.x })),
        // What-ifs that keep this page out, or that it is for (see whatif.js).
        whatIf: f.wi ?? null,
        sex: f.q ?? '',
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

    // One person, two names. A state, or a member of a progression group, is often filed under one name only
    // ("Endeavor": all 44 of his states), while the bot writes the other in the Cast line ("Enji Todoroki") and
    // the person's portraits answer to both. Such an entry answers to every name used by the entries that share
    // its title label, the part of the title in front of the dash. Only states and group members are widened:
    // joining whole people through any shared name pulls in portraits meant for other moments of a life.
    if (options.joinNames !== false) {
        const SLASH = /\s*\/\s*/;
        const labelParts = comment => String(comment).split(/\s+[—–]\s+/)[0].split(SLASH).map(norm).filter(Boolean);
        const namesOfLabel = new Map();
        for (const e of entries) {
            if (e.kind === 'r') continue;
            for (const part of labelParts(e.comment)) {
                if (!namesOfLabel.has(part)) namesOfLabel.set(part, new Map());
                for (const n of e.names) for (const piece of String(n).split(SLASH)) if (piece.trim()) namesOfLabel.get(part).set(norm(piece), piece.trim());
            }
        }
        for (const e of entries) {
            if (e.kind !== 's' && !e.group) continue;
            const have = new Set(e.names.map(norm));
            const extra = [];
            for (const part of labelParts(e.comment)) {
                for (const [key, name] of namesOfLabel.get(part) ?? []) {
                    if (have.has(key)) continue;
                    have.add(key);
                    extra.push(name);
                }
            }
            if (extra.length) e.names = [...e.names, ...extra];
        }
    }

    // States without a period. About a fifth of the book's states say nothing about when they apply; a third of
    // those are marked usable in every era, so the state menu offered "Adjusting to the loss of his left arm"
    // before the arm was lost. Such a state is placed by the dated states of the same person that share its code
    // number (EN06A beside EN06), and failing that by the table of first periods below. `placed` is null for a
    // state with a period of its own, and an era mask (possibly empty) for one that had to be placed.
    const everyEra = (1n << BigInt(facts.eras.length)) - 1n;
    const undated = e => e.kind === 's' && e.def === 0n && e.expl === 0n && (e.prim === 0n || e.prim === everyEra);
    const fromPeriod = period => {
        let mask = 0n;
        facts.eras.forEach((era, i) => {
            const main = /^MHA-(\d\d)$/.exec(era);
            const at = main ? Number(main[1]) : FILM_PERIOD[era];
            if (at !== undefined && at >= period) mask |= 1n << BigInt(i);
        });
        return mask;
    };
    // Such a state is a moment. Once a later period has a state of that person's own, the moment is over: at MHA-20 the
    // dead Twice was still offered "Finding Himiko breathing in the shed" from Deika, whose code has the higher number.
    // (That someone is dead stays so: "Remembered after his death" has no end.)
    const dated = new Map();
    for (const e of entries) {
        if (e.kind !== 's' || undated(e)) continue;
        for (const n of e.names) dated.set(norm(n), (dated.get(norm(n)) ?? 0n) | e.def | (e.expl === everyEra ? 0n : e.expl));
    }
    const laterThan = (names, period) => {
        let own = 0n;
        for (const n of names) own |= dated.get(n) ?? 0n;
        const at = era => (/^MHA-(\d\d)$/.test(era) ? Number(era.slice(4)) : FILM_PERIOD[era]);
        const first = Math.min(...facts.eras.map((era, i) => (at(era) > period && (own >> BigInt(i)) & 1n ? at(era) : Infinity)));
        return first === Infinity ? 0n : fromPeriod(first);
    };
    const datedFamilies = new Map();
    for (const e of entries) {
        e.placed = null;
        const family = codeFamily(e.code);
        if (e.kind !== 's' || !family || undated(e)) continue;
        if (!datedFamilies.has(family)) datedFamilies.set(family, []);
        datedFamilies.get(family).push(e);
    }
    if (options.placeStates !== false) {
        // A state of the Vigilantes years or a film that happens to share the number says nothing about when a state of the
        // main story applies: HK07, the raid, is not HK07V.
        let main = 0n;
        facts.eras.forEach((era, i) => { if (/^MHA-\d\d$/.test(era)) main |= 1n << BigInt(i); });
        for (const e of entries) {
            if (!e.code || !undated(e)) continue;
            const names = new Set(e.names.map(norm));
            let mask = 0n;
            for (const other of datedFamilies.get(codeFamily(e.code)) ?? []) {
                const own = other.def | other.expl | (other.prim === everyEra ? 0n : other.prim);
                if ((own & main) !== 0n && other.names.some(n => names.has(norm(n)))) mask |= own;
            }
            if (mask === 0n && STATE_FROM[e.code] !== undefined) mask = fromPeriod(STATE_FROM[e.code]) & (GONE_STATE.test(stateTitle(e)) ? -1n : ~laterThan(names, STATE_FROM[e.code] + 1));
            e.placed = mask;
        }
    }
    // Where a state can be offered to the bot. One with a period of its own: there, and in its fallback range
    // unless that range is "every era", which is the book saying nothing rather than saying everywhere. One that
    // had to be placed: where it was placed.
    for (const e of entries) {
        if (e.kind !== 's') continue;
        if (options.placeStates === false) e.usable = e.def | e.expl | e.prim;
        else if (e.placed !== null) e.usable = e.placed;
        else e.usable = e.def | e.expl | (e.prim === everyEra && (e.def | e.expl) !== 0n ? 0n : e.prim);
    }

    // The book has "Kyouka Jirou" and "Bakugou", but not "Kyoka Jirou" or "Shouto". Never where it is somebody else's name.
    const spelledFrom = new Map(), worked = new Map(), straight = new Set(), turned = new Set();
    const bearers = new Map();
    for (const e of entries) for (const n of new Set(e.names.map(norm))) bearers.set(n, [...(bearers.get(n) ?? []), e]);
    for (const e of entries) {
        // Most of a person's pages list the same names.
        const same = e.names.join('|');
        if (!worked.has(same)) {
            const more = new Map(), own = new Set(e.names.map(norm));
            for (const n of e.names) {
                const first = norm(n).split(' ')[0].replace(/ou/g, 'o').replace(/uu|oo/g, x => x[0]);
                const others = otherSpellings(n).filter(s => !own.has(norm(s)) && (bearers.get(norm(s)) ?? []).every(x => x.names.some(m => own.has(norm(m)))));
                if (others.length) spelledFrom.set(norm(n), others.map(norm));
                for (const s of others) {
                    more.set(norm(s), s);
                    if (norm(s).replace(/ou/g, 'o').replace(/uu|oo/g, x => x[0]).startsWith(`${first} `)) straight.add(norm(s));
                    else turned.add(norm(s));
                }
            }
            worked.set(same, [...more.values()]);
        }
    }
    for (const e of entries) e.names = [...e.names, ...worked.get(e.names.join('|'))];
    const calledBesides = ALSO_CALLED.map(([name, more]) => [norm(name), more.filter(x => !bearers.has(norm(x)))]);
    for (const e of entries) {
        const own = new Set(e.names.map(norm));
        for (const [name, more] of calledBesides) if (own.has(name)) e.names.push(...more.filter(x => !own.has(norm(x))));
    }
    // Ours alone, with the family name first: "Todoroki" does not become a first name by it (see sharedNames).
    for (const n of straight) turned.delete(n);

    const byName = new Map();
    const byUid = new Map();
    const routable = new Set();
    for (const e of entries) {
        byUid.set(e.uid, e);
        if (e.kind === 'r') continue;
        // A page for a what-if is found only while that what-if is on (see characterView).
        if (e.whatIf?.when.length) continue;
        // Entries with no usable rule at all stay on their own keys.
        if (e.kind !== 's' && e.def === 0n && e.prim === 0n) continue;
        routable.add(e.uid);
        for (const n of e.names) {
            const key = norm(n);
            if (!key) continue;
            if (!byName.has(key)) byName.set(key, []);
            // Two spellings of one name ("Kotaro", "Kōtarō") are one name.
            if (byName.get(key).at(-1) !== e) byName.get(key).push(e);
        }
    }

    // One regex that finds any known name in running text. Single words must be capitalised as written, so that
    // "twice" the adverb is not Twice the villain.
    const single = [];
    const multi = [];
    for (const key of byName.keys()) {
        // "O'Clock II" may stand in the book with either apostrophe; the text is read with the plain one. Not where it
        // makes a possessive: "Rock Lock’s son" in the text goes on finding Rock Lock.
        const written = byName.get(key)[0].names.find(n => norm(n) === key) ?? key;
        // One word is searched for as it is written, so in every way the book writes it: "Afo" and "AFO".
        const ways = /[\s-]/.test(written) ? [written] : [written, ...new Set(byName.get(key).flatMap(e => e.names.filter(n => n !== written && norm(n) === key)))];
        const samples = ways.map(w => plainLetters(/[’‘]s /.test(w) ? w : w.replace(/[’‘]/g, "'"))).filter(s => /^[\x20-\x7e]+$/.test(s));
        // "Mt Lady", "Burnin" and "Ms Joke" too: norm drops the dot and the apostrophe. As spellings of their own, since an
        // optional sign in the pattern makes the search ten times slower.
        for (const s of new Set(samples.flatMap(sample => [sample, sample.replace(/[.'](?!s )/g, '')]))) {
            if (s.includes(' ') || s.includes('-')) multi.push(s);
            else if (s.length >= 3 && !NOT_A_MENTION.has(key) && /^[A-Z]/.test(s)) single.push(s);
        }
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

    // Where each main-story period sits among the eras, for following a person's states through the periods.
    const periodEra = new Map();
    facts.eras.forEach((era, i) => { const main = /^MHA-(\d\d)$/.exec(era); if (main) periodEra.set(Number(main[1]), i); });

    // Creatures: the names of the book's "Creature — …" pages (Nomu, High-End Nomu, the Monster Cat), and of the
    // other pages that answer to one of those names ("High-End Nomu — recognition before the laboratory
    // outcomes"). The word "Creature" itself, which those pages also answer to, is not one.
    const creatureNames = new Set();
    for (const e of entries) {
        if (!routable.has(e.uid) || !/^Creature\s+[—–]/.test(e.comment)) continue;
        for (const n of e.names) if (norm(n) !== 'creature') creatureNames.add(norm(n));
    }
    for (const key of [...creatureNames]) for (const e of byName.get(key) ?? []) for (const n of e.names) if (norm(n) !== 'creature') creatureNames.add(norm(n));

    // Each entry's title label, the part of the title in front of the dash ("Spinner" in "Spinner — spring field
    // portrait"): the book files one person's entries under it. A few labels cover several beings ("Creature",
    // "Water Hose"): there two portraits for the same periods share no name besides the label itself.
    for (const e of entries) e.titleLabel = norm(String(e.comment ?? '').split(/\s+[—–]\s+/)[0]);
    // Who somebody is can be a secret for years. Kurogiri's later portrait answers to "Oboro Shirakumo" as well, and
    // so would every state filed under the title "Kurogiri": a friend's memory of Oboro would bring Kurogiri's state
    // along. A name with periods of its own ("name_eras") counts in those only, for everything under the same title.
    const limits = new Map();
    for (const e of entries) {
        if (!e.nameEras?.length || !e.titleLabel) continue;
        if (!limits.has(e.titleLabel)) limits.set(e.titleLabel, new Map());
        const of = limits.get(e.titleLabel);
        for (const x of e.nameEras) for (const n of x.names) {
            for (const s of spelledFrom.get(n) ?? []) if (!of.has(s)) of.set(s, x.mask);
            of.set(n, x.mask);
        }
    }
    for (const { name, label, holds } of NAME_PASSED_ON) {
        if (limits.get(label)?.has(name)) continue;
        if (!limits.has(label)) limits.set(label, new Map());
        limits.get(label).set(name, facts.eras.reduce((mask, era, i) => (holds(era) ? mask | (1n << BigInt(i)) : mask), 0n));
    }
    if (limits.size) for (const e of entries) if (limits.has(e.titleLabel)) e.limits = limits.get(e.titleLabel);

    const sharedLabels = new Set();
    const ownPortraits = new Map();
    for (const e of entries) {
        if (e.kind !== 'p' || e.group || e.def === 0n || !routable.has(e.uid) || !e.titleLabel) continue;
        if (!ownPortraits.has(e.titleLabel)) ownPortraits.set(e.titleLabel, []);
        ownPortraits.get(e.titleLabel).push(e);
    }
    for (const [label, list] of ownPortraits) {
        const others = e => new Set(e.names.map(norm).filter(n => n !== label));
        for (let i = 0; i < list.length && !sharedLabels.has(label); i++) {
            for (let j = i + 1; j < list.length; j++) {
                if ((list[i].def & list[j].def) === 0n) continue;
                const a = others(list[i]);
                if (![...others(list[j])].some(n => a.has(n))) { sharedLabels.add(label); break; }
            }
        }
    }

    // Portraits that one name of a kind stands for in some periods ("the High-End" in Fukuoka is Hood).
    const standing = entries.filter(e => e.kind === 'p' && routable.has(e.uid) && (e.standsFor?.length || e.standsForIf?.length));
    // A book that can tell them apart: "the Nomu" at the U.S.J. is the one built to fight All Might, in Hosu one of three. See
    // withKinds. A book without such rules is read as before.
    const kinds = standing.some(e => e.standsForIf?.length) ? standing.flatMap(e => {
        const shown = e.names.find(n => /[ -]/.test(n) && !/[()]/.test(n)) ?? e.names[0];
        return (e.standsForIf.length ? e.standsForIf : e.standsFor).map(r => ({ ...r, uid: e.uid, shown }));
    }) : [];
    const standsFor = kinds.length ? [] : standing;
    const kindNames = new Set(kinds.flatMap(k => k.names));
    // Every name of the book with such a word in it, the longest first: "Winged Hosu Nomu" is no "Nomu" that needs telling apart.
    const kindWords = kinds.length ? new RegExp(`(?<![A-Za-z])(?:${[...new Set([...kindNames, ...entries.flatMap(e => e.names).map(n => plainLetters(n).toLowerCase()), ...byName.keys()])].filter(n => [...kindNames].some(k => n.includes(k))).sort((a, b) => b.length - a.length).map(n => escapeRegex(n).replace(/[ -]/g, '[ -]')).join('|')})s?(?![A-Za-z])`, 'gi') : null;

    // Short names that count in some periods only, each with the full name it stands for there. A name that somebody
    // else answers to in the rest of the book is taken over only where the entry says so: "Jiro" is Kyoka Jiro, and
    // in Vigilantes, where she is a small child nobody meets, Jiro Hotta.
    const local = entries.filter(e => e.knownAs?.length && routable.has(e.uid));
    const plain = n => plainLetters(n).replace(/[’‘]/g, "'");
    const everyName = local.length ? [...new Set([...entries.flatMap(e => e.names), ...local.flatMap(e => e.knownAs.flatMap(k => k.names))].map(plain))] : [];
    const localNames = local.flatMap(e => e.knownAs.flatMap(k => [...new Set(k.names.map(plain))].filter(n => k.instead || !byName.has(norm(n))).map(n => {
        // "Anna Scervino" is not "Anna Scervino Scervino", and "Haimawari" in "Mrs. Haimawari" is not Koichi: where a
        // longer name of the book stands already, whoever it belongs to, it is left alone.
        const rest = everyName.filter(x => x.length > n.length && x.startsWith(n) && !/^[A-Za-z]/.test(x.slice(n.length))).map(x => escapeRegex(x.slice(n.length)));
        const front = everyName.filter(x => x.length > n.length && x.endsWith(n) && !/[A-Za-z]$/.test(x.slice(0, -n.length))).map(x => escapeRegex(x.slice(0, -n.length)));
        return { mask: k.mask, key: norm(n), to: e.names[0], re: new RegExp(`(?<![A-Za-z]${front.map(x => '|' + x).join('')})${escapeRegex(n).replace(/'/g, "['’‘]")}(?![A-Za-z]${rest.map(x => '|' + x).join('')})`, 'g') };
    })));

    // What each standalone page tells that its dossier does not (read from the text by dossierPageExtras).
    const pageExtras = facts.dossierPageExtras instanceof Map ? facts.dossierPageExtras : new Map();

    return { eras: facts.eras, eraIndex, entries, byName, turned, byUid, routable, dossiers, pageExtras, mentionMulti, mentionSingle, kinds, kindNames, kindWords, size: entries.length, placing: options.placeStates !== false, insideToo: !!options.namesInsideNames, periodEra, creatureNames, localNames, sharedLabels, standsFor, whatIfs: new Set(facts.whatIfs ?? []) };
}

/** How many combinations of what-ifs are kept ready. */
const VIEWS_KEPT = 8;

/**
 * The index with these what-ifs on: the pages of canon they rule out are not found any more, their own are.
 * @param {ReturnType<typeof buildCharacterIndex>} index
 * @param {Set<string>} on
 */
export function characterView(index, on) {
    const active = new Set([...(on ?? [])].filter(id => index.whatIfs?.has(id)));
    if (!active.size) return index;
    const key = [...active].sort().join('+');
    index.views ??= new Map();
    if (index.views.has(key)) return index.views.get(key);
    const byName = new Map(index.byName);
    const titles = new Map();
    const out = new Set();
    // Pages that go on counting: Kurogiri's own portrait in the periods in which canon has him in a cell.
    const longer = new Map();
    for (const e of index.entries) {
        if (!e.whatIf) continue;
        const own = e.whatIf.when.length > 0;
        if (!allowed(e.whatIf, active)) {
            if (!own) out.add(e);
            continue;
        }
        const title = titleThen(e.whatIf, active);
        if (title) titles.set(e.uid, title);
        const more = alsoIn(e.whatIf, active);
        if (more) longer.set(e, { ...e, def: e.def | more });
        if (own) for (const n of new Set(e.names.map(norm))) if (n && !index.hidden?.has(n)) byName.set(n, [...(byName.get(n) ?? []), e]);
    }
    for (const e of out) for (const n of new Set(e.names.map(norm))) if (byName.has(n)) byName.set(n, byName.get(n).filter(x => x !== e));
    if (longer.size) for (const [n, list] of byName) if (list.some(e => longer.has(e))) byName.set(n, list.map(e => longer.get(e) ?? e));
    const view = Object.assign(Object.create(index), { byName, titles, standsFor: (index.standsFor ?? []).filter(e => !out.has(e)), kinds: (index.kinds ?? []).filter(k => !out.has(index.byUid.get(k.uid))) });
    if (longer.size) view.byUid = new Map([...index.byUid].map(([uid, e]) => [uid, longer.get(e) ?? e]));
    if (index.views.size >= VIEWS_KEPT) index.views.clear();
    index.views.set(key, view);
    return view;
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

/** How the lines of a page that its dossier lacks are headed when they go out beside it. */
const PAGE_EXTRA_NOTE = 'further detail, not told in the dossier';
/** Fewer characters than this (spaces aside) of a page missing from its dossier are not worth sending. */
const PAGE_EXTRA_MIN = 40;

/**
 * What a standalone page tells that its person's dossier does not. A dossier was written as the page plus the whole
 * history, so it took the page's place; since then lines have been added to many pages (looks, spoken lines, later
 * facts) that no dossier repeats. Where a dossier goes out in place of its page, these lines go out beside it, under
 * the page's own headings.
 * @param {{uid: number, comment: string, content: string}[]} entries The characters lorebook's entries
 * @returns {Map<number, string>} uid of a page → the text to send: its lines that the dossier lacks. Pages that the
 *   dossier repeats in full are not in it.
 */
export const dossierPageExtras = entries => runThrough(pageExtrasOf(entries));

/** The same, a small step at a time (see indexing in core.js). */
export function* pageExtrasOf(entries) {
    const byTitle = new Map(entries.map(e => [e.comment, e]));
    const clean = line => String(line).replace(/\s+/g, ' ').trim();
    const extras = new Map();
    for (const dossier of entries) {
        const m = /^(.*?) — .*\bdossier$/i.exec(String(dossier.comment ?? ''));
        const page = m ? byTitle.get(`${m[1].trim()} — standalone character`) : null;
        if (!page) continue;
        yield;
        const told = String(dossier.content ?? '').replace(/\r\n/g, '\n');
        const toldLines = new Set(told.split('\n').map(clean));
        const toldText = clean(told);
        const isNew = line => {
            const c = clean(line);
            return c.length > 0 && !/^-{3,}$/.test(c) && !toldLines.has(c) && !toldText.includes(c);
        };
        // A section's new lines, with a blank line kept where the page has one in front of a line.
        const newLines = text => {
            const lines = String(text).split('\n');
            const out = [];
            lines.forEach((line, i) => {
                if (!isNew(line)) return;
                if (out.length && i > 0 && !lines[i - 1].trim()) out.push('');
                out.push(line.replace(/\s+$/, ''));
            });
            return out.join('\n');
        };
        const { head, sections } = splitRecord(String(page.content ?? '').replace(/\r\n/g, '\n'));
        const headLines = head.split('\n');
        const parts = [];
        const headNew = newLines(headLines.slice(1).join('\n'));
        if (headNew) parts.push(headNew);
        for (const s of sections) {
            const body = newLines(s.body);
            if (body) parts.push(`---\n[${s.heading}]\n---\n${body}`);
        }
        if (parts.join('').replace(/\s+/g, '').length < PAGE_EXTRA_MIN) continue;
        const title = headLines[0].trim() || page.comment;
        extras.set(page.uid, `${title} (${PAGE_EXTRA_NOTE})\n\n${parts.join('\n\n')}`);
    }
    return extras;
}

/** From this length on (in characters) a portrait written for one period stands without the person's dossier. */
const WHOLE_PORTRAIT = 6400;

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

/**
 * Names of known characters that appear in a piece of text, in order of first appearance.
 *
 * A short name that stands inside another person's longer name is not that short name's owner: "Re-Destro" is
 * not also Destro, "Enji Todoroki" is not also Shoto ("Todoroki"), "Tensei Iida" is not also Tenya. Inside a
 * longer name of the same person it still counts ("Toya" in "Toya Todoroki", "Eri" in "Eri-chan").
 * @param {object} index
 * @param {string} text
 * @param {Set<string>|true} [here] Who is known to be about, as normalised names; `true` for a text of the books. Only
 *   for names that are otherwise read as a word at the start of a sentence (see WORD_CLUES).
 */
export function findMentions(index, text, here = null, asked = '', typed = false) {
    text = plainLetters(text);
    const found = [];
    const seen = new Set();
    const spans = [];
    // The same person: the two names share an entry, or the entries under the short name also answer to
    // another word of the long one. The book files one person's entries under different names ("Shigaraki" for
    // the portraits, which also answer to "Tomura"; "Tomura Shigaraki" for the states), so sharing an entry is
    // too strict by itself. Sharing any name at all is too loose: both Iida brothers answer to "Ingenium".
    const samePerson = (short, long) => {
        const under = index.byName.get(short);
        const theirs = new Set(index.byName.get(long));
        if (under.some(e => theirs.has(e))) return true;
        const others = long.split(/[\s-]+/).filter(w => w && w !== short);
        return under.some(e => e.names.some(n => others.includes(norm(n))));
    };
    const collect = (re, long) => {
        if (!re || !text) return;
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(text)) !== null) {
            let key = norm(m[0]);
            if (!index.byName.has(key)) continue;
            if (CAPITALS_ONLY.has(key) && !inCapitals(m[0])) continue; // "The gifted students"
            if (key === 'all might' && NOT_ALL_MIGHT(text, m.index, m.index + m[0].length)) continue;
            if (/^all[ -]for[ -]one$/.test(key) && NOT_ALL_FOR_ONE(text, m.index, m.index + m[0].length)) continue;
            if (/^stars?/.test(key) && /stripe/.test(key) && key !== 'star and stripe' && NOT_STARS(text, m.index)) continue;
            const end = m.index + m[0].length;
            if (re === TYPED_SMALL && RATHER_A_WORD.test(key) && (SMALL_WORD_BEFORE.test(text.slice(Math.max(0, m.index - 16), m.index)) || SMALL_WORD_AFTER.test(text.slice(m.index, end + 14)))) continue;
            if (long) spans.push({ from: m.index, to: end, key });
            else if (!index.insideToo && spans.some(s => m.index >= s.from && end <= s.to && !samePerson(key, s.key))) continue;
            if (!long && ALSO_A_WORD.has(key) && opensSentence(text, m.index) && goesOnAsAWord(text, end)) continue;
            if (!long && isOnlyAWord(key, text, m.index, end, here === true || !!here?.has(key), asked)) continue;
            let name = m[0];
            const rest = long ? null : STUMBLE.exec(text.slice(end, end + 16));
            if (rest && index.byName.has(norm(name + rest[1]))) key = norm(name += rest[1]);
            if (!seen.has(key)) {
                seen.add(key);
                found.push({ name, at: m.index });
            }
        }
    };
    collect(index.mentionMulti, true);
    collect(index.mentionSingle, false);
    if (here !== true) collect(NEVER_A_WORD, false);
    if (typed && text && typedSmall(text)) collect(TYPED_SMALL, false);
    return found.sort((a, b) => a.at - b.at).map(x => x.name);
}

/**
 * The names in the few messages being read. They stand there the newest first, so a count from an earlier turn has its
 * question behind it: such a word is looked at once more in its own message, with the reply that came before.
 */
function recentMentions(index, state, about) {
    const names = findMentions(index, state.recentText ?? '', about, lastAsked(state.botText)), counts = name => !!WORD_CLUES.get(norm(name))?.answer;
    const told = names.some(counts) ? (state.segments ?? []).filter(s => /^(?:your|bot) message$/.test(s.label)) : [];
    if (!told.length) return names;
    const meant = name => told.some((s, i) => findMentions(index, s.text, about, s.label === 'your message' && told[i + 1]?.label === 'bot message' ? lastAsked(told[i + 1].text) : '', s.label === 'your message').some(x => norm(x) === norm(name)));
    return names.filter(name => !counts(name) || meant(name));
}

/** Full names and codenames no other story is likely to have, which the book knows in one order only. "Hero Killer", "Mr. Smith" and "The Fly" stay out on purpose. */
const ONE_ORDER = ['Rody Soul', 'Roro Soul', 'Lala Soul', 'Eddie Soul', 'Flect Turn', 'Captain Celebrity', 'Christopher Skyline', 'Pamela Skyline', 'Samuel Abraham', 'Anna Scervino', 'Giulio Gandini', 'Valdo Gollini', 'Deborah Gollini', 'Bruno Gollini', 'Ugo Gollini', 'Hugo Gollini', 'Gil Gollini', 'Simon Gollini', 'Paulo Gollini', 'Kamile Gollini', 'Kamil Gollini', 'Camille Gollini', 'Dark Might', 'Ginji Kurau', 'Shinjiro Hohoemi', 'Rokuro Nomura', 'Willy Wanda', 'Hokuto Hario', 'Fukakai Hatena', 'Aorio Kuraishisu', 'Daikaku Miyagi', 'Meryl Hope', 'Futo Nagashira', 'Timothy Agpar', 'Emperor Yotsuura', 'Soga Kugizaki', 'Kotaba Honyakuji', 'Ichi Anrakuki', 'Takeshi Kuroiwa', 'Kamui Woods', 'Shinrin Kamui', 'Death Arms', 'Crimson Riot', 'Red Riot', 'Gentle Criminal', 'La Brava', 'Mr. Compress', 'Mister Compress', 'Miss Joke', 'Ms. Joke', 'Earphone Jack', 'Pop Step', 'Kesagiri Man'].map(norm);
/**
 * Whether a text has the full name of someone in the book, as a sign that a story is set in this world. The book knows
 * people's names in both orders ("Itsuka Kendo", "Kendo Itsuka"); that leaves out what other stories have too, such as
 * "Hero Killer", "Mr. Smith" and "The Fly".
 */
export function namesSomeone(index, text) {
    if (!index?.byName) return false;
    index.fullNames ??= new Set([...index.byName.keys()].filter(name => {
        const words = name.split(' ');
        return ONE_ORDER.includes(name) || (words.length === 2 && index.byName.has(`${words[1]} ${words[0]}`));
    }));
    return findMentions(index, text, true).some(name => index.fullNames.has(norm(name)) && (!ONE_ORDER.includes(norm(name)) || /^[A-Z]\S* [A-Z]/.test(name)));
}

/**
 * Names of known characters in the HUD's Scene line (the part after the period and the chapter), in order.
 *
 * The bot often names someone there and nowhere else: "Chargebolt absorbs the Amplivolt discharge" while the
 * prose only says "the electric commander". Each part between bars is read on its own. A part written in title
 * case ("Midnight Spoils and Cold Scavengers", "Blueflame Wash in the East Wing") capitalises ordinary words, so
 * there only names of more than one word count.
 */
export function findSceneLineMentions(index, line, here = null) {
    const found = [];
    for (const part of String(line ?? '').split('|')) {
        const words = part.match(/[A-Za-z][A-Za-z'’-]{3,}/g) ?? [];
        const titleCase = words.length >= 3 && words.every(w => /^[A-Z]/.test(w));
        for (const name of findMentions(index, part, here)) if (!titleCase || /[\s-]/.test(name)) found.push(name);
    }
    return found;
}

// ---------------------------------------------------------------------------------------------------------------
// People who take part without being in the Cast line
// ---------------------------------------------------------------------------------------------------------------

/** At most this many from one reply. */
const HIDDEN_PEOPLE = 3;
const RE_SECOND_PERSON = /\b(?:you|your|yours|yourself|you(?:'|’)(?:re|ve|ll|d)|ya|y(?:'|’)all)\b/i;
/** "… bait Mimic inside the shifting concrete walls". */
const RE_INSIDE = /^\s*(?:in\s+(?:the\s+)?(?:[\w-]+\s+){0,2}?(?:walls|ceiling|masonry|vents|ducts)\b|(?:from\s+)?(?:inside|within|hidden (?:in|inside|behind)|merged (?:in|into|with))\s+(?:the\s+|a\s+)?(?:[\w-]+\s+){0,4}?(?:walls?|ceiling|floor|masonry|concrete|stone(?:work)?|rock|building|corridor|passages?|labyrinth|shadows?|dark(?:ness)?|smoke|fog|mist|rubble|vents?|ducts?)\b)/i;
/** Whoever is on television or called over a loudspeaker is somewhere else. */
const RE_ON_AIR = /\b(?:broadcasts?|television|TV|news|footage|livestream)\b/i;

/**
 * People the Scene line names and somebody in the reply speaks to by name.
 *
 * The bot keeps Cast for those who can be seen: Mimic, roaring out of the walls of the Hassaikai's basement at the two who
 * taunt him, was left out of it. The Scene line alone does not say that somebody is there ("reports that the League is
 * after Bakugo"), and neither does a name in what people say. Both together nearly always do, and so does a Scene line that
 * has the person inside the walls.
 * @param {ReturnType<typeof buildCharacterIndex>} index
 * @param {string} text The reply, without its HUD
 * @param {string} line The HUD's Scene line
 * @returns {string[]}
 */
export function findHidden(index, text, line) {
    const named = findSceneLineMentions(index, line);
    if (!named.length || RE_ON_AIR.test(line)) return [];
    const quotes = String(text ?? '').replace(/<\/?font[^>]*>/gi, '').match(/["“][^"”\n]+["”]/g) ?? [];
    const spokenTo = new Set();
    // "Who's calling?! Maybe it's Giran! Hey, Giran!": a guess at who it is.
    const guessed = name => quotes.some(q => new RegExp(`\\b(?:maybe|probably)\\s+(?:it(?:'|’)s\\s+)?${escapeRegex(name)}\\b|\\bit(?:'|’)s\\s+${escapeRegex(name)}\\b`, 'i').test(q));
    for (const quote of quotes) {
        const you = RE_SECOND_PERSON.test(quote);
        for (const name of findMentions(index, quote, true)) {
            const n = escapeRegex(name) + '(?:-?(?:kun|chan|san|sama|sensei|senpai))?';
            // "Hey, Irinaka! Are you …", "Stop right there, Dabi." Not "Kurogiri?! In jail?!" or "the woman, Nana Shimura."
            const called = new RegExp(`(?:^["“]\\W*|[.!?…]["*\\s]+|\\b(?:hey|oi|yo|come on|listen|sorry|thanks|right)\\W{1,3})${n}\\s*(?:!(?!\\?)|,|\\.{3}|…|—)`, 'i').test(quote);
            const atEnd = new RegExp(`,\\s+${n}\\s*(?:[!.…]|\\?|["”]|—)`, 'i').test(quote);
            if ((called || atEnd) && you && !guessed(name)) spokenTo.add(name);
        }
    }
    const found = [];
    for (const name of named) {
        const inside = RE_INSIDE.test(String(line).slice(String(line).indexOf(name) + name.length));
        if (!inside && ![...spokenTo].some(other => samePeople(index, other, name))) continue;
        if (!found.some(other => samePeople(index, other, name))) found.push(name);
    }
    return found.slice(0, HIDDEN_PEOPLE);
}

// ---------------------------------------------------------------------------------------------------------------
// People on the phone and in messages
// ---------------------------------------------------------------------------------------------------------------

/** At most this many people from one reply: a class chat has twenty members, and the last to write matter most. */
const CONTACT_PEOPLE = 4;
/** People known only from "a message from …" fill up to this many: an inbox lists a week of them. */
const CONTACT_SENDERS = 2;
const DEVICE = String.raw`(?:(?:smart|cell|flip|pay|burner |mobile )?phone|telephone|handset|speaker(?:phone)?|receiver|ear-?piece|ear-?bud|headset|walkie-talkie|transceiver|radio|comms?|communicator|line|call|connection)`;
/** The reply is about a phone, a chat or a radio at all. Without this, "Name:" at the start of a line is a list. */
const RE_CONTACT_CUE = /\b(?:phones?|telephone|texts?|texted|texting|messag\w+|chats?|DMs?|inbox|notifications?|unread|voicemail|calls?|caller|dial\w*|receiver|ear-?piece|comms?|radio|video ?call|typing|screen)\b/i;
const RE_VOICE = /\b(?:voice|laugh\w*|chuckl\w*|breath\w*|sigh\w*|tone|words|cackle|says|asks|replies|answers|murmurs|rasps|mutters|snaps|shouts|barks|drawls|adds|whispers|continues|calls)\b/i;
/** The loudspeakers of a stadium or a television carry to everyone; that is a broadcast, not a conversation. */
const RE_BROADCAST = /\b(?:television|TV|broadcast|announcer|commentary|commentator|stadium|arena|PA|overhead|news|loudspeaker)\b/i;
/** Sound that comes out of the device. "Says into the phone" is the other way round: that person is here. */
const RE_OUT_OF_DEVICE = new RegExp(String.raw`\b(?:through|over|from|across|out of|down|on|via)\s+(?:(?:the|his|her|their|its|a|an|[A-Z][\w-]+(?:'|’)s)\s+)?(?:[\w-]+\s+){0,3}?${DEVICE}\b`, 'i');
const RE_INTO_DEVICE = new RegExp(String.raw`\binto\s+(?:(?:the|his|her|their|its|a|an)\s+)?(?:[\w-]+\s+){0,3}?${DEVICE}\b`, 'i');
const RE_OTHER_END = /\b(?:on|at|from) the other end\b(?! of the (?:table|room|hall|corridor|bar|street|couch|sofa|field|line of))/i;
/** "A message from Midoriya", "Uraraka's reply comes in", "Kendo texts back". */
const RE_FROM = /\b(?:messages?|texts?|repl(?:y|ies)|DMs?|voicemails?|voice notes?|(?:incoming |video |phone )calls?)\b[^.!?\n]{0,30}?\bfrom\s+$/i;
const RE_THEIRS = /^(?:'|’)s?\s+(?:[\w-]+\s+){0,2}?(?:repl(?:y|ies)|texts?|messages?|voicemail)\s+(?:arrives?|comes?|appears?|pops?|lands?|lights?|reads?|follows?|drops?|slides?|blinks?)\b/i;
const RE_TEXTS = /^\s+(?:texts|is typing|begins typing|types back|messages back|writes back|starts typing|picks up the (?:call|phone)|answers the (?:call|phone))\b/i;
/** The open conversation: "slides up Izuku Midoriya's thread", "at the bottom of Aizawa's window". */
const RE_THREAD = /^(?:'|’)s?\s+(?:[\w-]+\s+){0,2}?(?:thread|chat|window|conversation|contact|bubble)\b/i;
const RE_THREAD_WITH = /\b(?:thread|chat|conversation)\s+(?:with|from)\s+$/i;
/** "Ochaco's voice comes through slightly tinny". */
const RE_COMES_THROUGH = /^(?:'|’)s?\s+(?:[\w-]+,?\s+){0,4}?voice\s+(?:comes|crackles|cuts|rings|filters|bursts|pours|spills)\s+(?:back\s+)?through\b(?!\s+the\s+(?:[\w-]+\s+){0,2}(?:door|wall|trees|air|crowd|smoke|dust|mask|window|glass|hall|room|fog|rain)\b)/i;
/** The player writes or speaks into a phone: a line of theirs set as a message, or "I type", "I reply", "Send." */
const RE_PLAYER_WRITES = /(?:^|\n)\W*>\W*["“]|\bI\W+(?:\w+\W+){0,2}?(?:type|text|message|reply|respond|dial)\b|\band\W+send\b|(?:^|[.*\n])\s*Send\b/i;
/** What may stand beside the name in a message label: a time, a date, a counter, brackets and marks. */
const LABEL_EXTRA = /\b(?:\d{1,2}:\d{2}(?::\d{2})?|[AP]M|\d{1,4}|(?:first|second|third|fourth|fifth|sixth|last|then|today|yesterday|just now|unread|new|read|sent|voice|text|dm|you|to|from)|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*)\b|[^\p{L}\p{N}]+/giu;

/** Two names of one person: they share an entry in the book. */
const samePeople = (index, a, b) => {
    if (norm(a) === norm(b) || norm(b).split(' ').includes(norm(a))) return true;
    const theirs = new Set(index.byName.get(norm(b)));
    return (index.byName.get(norm(a)) ?? []).some(e => theirs.has(e));
};

/** Narration only: what people say aloud is about others as often as not. */
const withoutQuotes = text => text.replace(/["“][^"”\n]*["”]?/g, quote => ' '.repeat(quote.length));

/**
 * People the bot's latest reply has on the other end of a call, a text thread or a chat, the surest first.
 *
 * Read are: message labels ("**Uraraka — 07:41:** …", "[03:04] Tenya Iida: …"), a voice coming out of a device,
 * "on the other end of the line", and a message, reply or call from someone. A name inside a message ("Bakugo is
 * safe") is only talked about, and so is the sender of a missed call.
 * @param {ReturnType<typeof buildCharacterIndex>} index
 * @param {string} text The reply, without its HUD
 * @returns {string[]}
 */
export function findContacts(index, text) {
    if (!text || !RE_CONTACT_CUE.test(text)) return [];
    const voices = [];
    const writers = [];
    const senders = [];
    const add = (list, name) => { if (name) list.push(name); };
    for (const line of String(text).split(/\n+/)) {
        // ---- a message with its writer in front
        const label = /^([^:\n]{2,70}?(?:\d{1,2}:\d{2}[^:\n]{0,14})?):(?!\d)/.exec(line.replace(/^([^\p{L}\p{N}]*)\d{1,2}:\d{2}(?::\d{2})?/u, '$1'));
        if (label) {
            const head = label[1].replace(/^\W*(?:first|second|third|fourth|fifth|sixth|then|last)\s*$/i, '');
            // "Third: **Shota Aizawa:** Keep that phone charged."
            const inner = head ? head : (/^[^:\n]{2,20}:\s*([^:\n]{2,50}):/.exec(line)?.[1] ?? '');
            // "Ochaco Uraraka" is found as the whole name and as each half of it: one person, not three.
            const names = findMentions(index, inner).sort((a, b) => b.length - a.length);
            if (names.length && names.every(n => samePeople(index, n, names[0]))) {
                const rest = names.reduce((left, n) => left.replace(n, ' '), inner).replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(LABEL_EXTRA, ' ').trim();
                // One more word may stand there: the other half of a name the book files under one half only.
                if (!/\s/.test(rest) && (!rest || /^\p{Lu}/u.test(rest))) add(writers, names[0]);
            }
        }
        // ---- narration, one sentence at a time
        for (const sentence of withoutQuotes(line).split(/(?<=[.!?…])["”*\s]+(?=[\p{Lu}*])/u)) {
            const otherEnd = RE_OTHER_END.exec(sentence);
            const out = RE_VOICE.test(sentence) ? RE_OUT_OF_DEVICE.exec(sentence) : null;
            if (!otherEnd && !out && !/\b(?:messag|text|repl|DM|voice|call|typ|writes|picks|thread|chat|window|conversation|contact|bubble)/i.test(sentence)) continue;
            const names = findMentions(index, sentence);
            if (!names.length) continue;
            if (otherEnd) {
                // "…, with Giran on the other end": the name before it. "On the other end, Uraraka …": the one after.
                const after = findMentions(index, sentence.slice(otherEnd.index));
                const before = findMentions(index, sentence.slice(Math.max(0, otherEnd.index - 40), otherEnd.index));
                add(voices, /\b(?:with|to|and)\b[^.]{0,40}$/i.test(sentence.slice(0, otherEnd.index)) && before.length ? before[before.length - 1] : after[0]);
            } else if (out && !RE_INTO_DEVICE.test(sentence) && !RE_BROADCAST.test(sentence)) {
                // "Garaki's voice crackles through the earpiece": a name, then the voice, then the device. Or the
                // device first: "Through the speakerphone, the voice of the broker, Giran, …".
                const lead = sentence.slice(0, out.index);
                const before = findMentions(index, lead);
                const speaks = before.find(name => RE_VOICE.test(lead.slice(lead.indexOf(name) + name.length)));
                add(voices, speaks ?? (before.length ? null : findMentions(index, sentence.slice(out.index))[0]));
            }
            for (const name of names) {
                for (let at = sentence.indexOf(name); at >= 0; at = sentence.indexOf(name, at + name.length)) {
                    const lead = sentence.slice(0, at).replace(/\*+/g, '');
                    const tail = sentence.slice(at + name.length).replace(/\*+/g, '');
                    if (RE_COMES_THROUGH.test(tail)) { add(voices, name); break; }
                    if (RE_THREAD.test(tail) || RE_THREAD_WITH.test(lead) || RE_TEXTS.test(tail)) { add(writers, name); break; }
                    if ((RE_FROM.test(lead) && !/\bmissed\b/i.test(lead)) || RE_THEIRS.test(tail)) { add(senders, name); break; }
                }
            }
        }
    }
    // The last to write first: in a long thread the older messages are being scrolled past.
    const found = [];
    const seen = new Set();
    const order = [...voices, ...writers.reverse()].map(name => ({ name })).concat(senders.reverse().map(name => ({ name, sender: true })));
    for (const { name, sender } of order) {
        if (sender && found.length >= CONTACT_SENDERS) break;
        const names = [norm(name)];
        for (const e of index.byName.get(names[0]) ?? []) for (const n of e.names) names.push(norm(n));
        if (names.some(n => seen.has(n))) continue;
        for (const n of names) seen.add(n);
        found.push(name);
    }
    return found.slice(0, CONTACT_PEOPLE);
}

// ---------------------------------------------------------------------------------------------------------------
// Sections of the long records
// ---------------------------------------------------------------------------------------------------------------
//
// Most people have a long record in the book ("… — persistent core — subsequent periods", "… — extended record",
// "… — complete historical dossier"): 5,000 to 15,000 tokens telling the whole life, laid out in the same labelled
// sections as the era portraits. Whole, they are too large and too full of later events to send. Two parts are
// sent on their own:
//
//   - the BACKSTORY section, up to the current period, when the scene turns to that person's past;
//   - SPEECH STYLE, MANNERISMS and PERSONALITY when little else is loaded for the person.
//
// A section is cut by paragraph. A paragraph is left out when it names an event later than the current period
// (LATER_MARKS), or when it would give away who the person really is or a tie to All For One (IDENTITY_SECRETS,
// HIDDEN_HANDS) before the story has. A backstory is told in order, so it stops at the first such paragraph; the
// other sections only lose the paragraph.

const BACKSTORY = 'BACKSTORY';
const MANNER_SECTIONS = Object.freeze(['SPEECH STYLE', 'MANNERISMS', 'PERSONALITY']);
/** How a record separates its sections: a rule, the heading in square brackets, a rule. */
const SECTION_BREAK = /\n*^---[ \t]*\r?\n\[([^\]\n]{2,70})\][ \t]*\r?\n---[ \t]*$\n?/m;

/** A backstory is added when it holds at least this much, and clearly more than the person's entries already do. */
const BACKSTORY_MIN = 300;
const BACKSTORY_GAIN = 400;
const BACKSTORY_PEOPLE = 3;
/** Under this many characters loaded, a person counts as having little; about 600 tokens. */
const THIN_CHARS = 2400;
const MANNER_MIN = 500;
/** A person with little loaded is topped up to about this much, 1,500 tokens, one section at a time. */
const MANNER_TARGET = 6000;
const MANNER_PEOPLE = 4;

/**
 * Who someone really is: the other name of a person whose two names the story keeps apart, and the period from
 * which it is out. Counted only in that person's own record: "Toya" in Endeavor's backstory is his lost son,
 * in Dabi's it is the secret. Before that period the name goes out when the person's entries chosen for the turn
 * use it, when the player's facts do, or when a message of the chat has named it together with the person.
 */
const IDENTITY_SECRETS = Object.freeze([
    [['toya', 'touya', 'toya todoroki', 'touya todoroki', 'todoroki toya'], 18],
    [['keigo', 'keigo takami', 'takami'], 18],
    [['tenko', 'tenko shimura', 'shimura tenko'], 18],
    [['oboro', 'oboro shirakumo', 'shirakumo'], 17],
]);
/**
 * People whose part in someone's past is a secret in itself (who gave Aoyama his Quirk, who kept Toya alive), and
 * the period from which it no longer is. Counted in anyone's record, under every name the book gives them. Before
 * that period a paragraph naming them goes out only when the person's entries chosen for the turn name them too,
 * or the player's facts do; the chat is not enough, because after Kamino everybody talks about All For One.
 */
const HIDDEN_HANDS = Object.freeze([['All For One', 22], ['Kyudai Garaki', 18]]);
/** From this period on the story is over and nothing in a record is ahead of it. */
const STORY_OVER = 23;
/** The section a card for someone only talked about is made of, how much of it, and how many cards a turn. */
const CARD_SECTION = 'BASIC INFO';
const CARD_CHARS = 800;
const CARD_PEOPLE = 10;
const CARD_NOTE = 'talked about, not in the scene';

/**
 * Words that show a scene has turned to someone's past: remembering, growing up, a time long ago, someone who
 * was gone and is back.
 */
const PAST_CUES = new RegExp(String.raw`\b(?:` + [
    'remember(?:s|ed|ing)?', 'recall(?:s|ed|ing)?', 'recogni[sz](?:e[sd]?|ing)', 'reminisc\\w+', 'memor(?:y|ies)', 'flashbacks?',
    'childhood', 'grew up', 'growing up', 'raised (?:by|you|him|her|me|us)', 'as a (?:child|kid|boy|girl|teen(?:ager)?|student)',
    'when (?:you|he|she|i|we|they) (?:was|were) (?:a |an |young|little|small|still|five|six|seven|eight|nine|ten|thirteen|\\d)',
    'years ago', 'long ago', 'back then', 'back when', 'in those days', 'all th(?:is|ese|ose) (?:time|years)', 'after all these',
    'since that day', 'the day (?:you|he|she|i|we|they) (?:died|left|disappeared|vanished|burned|ran)', 'used to (?:be|call|say|train|live|play|look|do)',
    '(?:your|his|her|my|their|our) past', 'the past', 'disappearance', 'presumed dead', 'supposed to be dead',
    'thought (?:you|he|she|they) (?:was|were|had) (?:dead|died|gone)', 'c(?:a|o)me (?:back|home) (?:from|after|to)', 'back from the dead',
    'what happened to (?:you|him|her|them)', 'where (?:have|had) you been', 'how (?:did|have) (?:you|he|she) surviv\\w+',
    'backstory', 'our history', 'history (?:with|between)',
].join('|') + String.raw`)\b`, 'i');

/**
 * Events of the main story and the period each first happens in, for telling where a life story passes the
 * current moment. Written for the wording of this book's records. A word that is one of the person's own names
 * is not counted (Stain in Stain's record, Overhaul in Overhaul's).
 */
const LATER_MARKS = Object.freeze([
    [1, /\b(?:[Ee]ntrance [Ee]xam\w*|enrol\w* (?:at|in) U\.A\.|admi(?:ssion|tted) to U\.A\.)/g],
    [2, /\b(?:Quirk Apprehension|[Aa]pprehension [Tt]est)\b/g],
    [3, /\bBattle Trial\b/g],
    [4, /\b(?:U\.?S\.?J\b\.?|Unforeseen Simulation|League of Villains|the League\b)/g],
    [5, /\bSports Festival\b/g],
    [6, /\b(?:Hosu|Stain|Hero Killer|[Ii]nternships?|(?:Tensei(?: Iida)?|Ingenium)'s (?:injur(?:y|ies)|defeat|fall))\b/g],
    [7, /\b(?:[Ff]inal [Ee]xams?|[Ff]irst-[Tt]erm [Ff]inals?|I-Expo|Wolfram)\b/g],
    [8, /\b(?:[Tt]raining [Cc]amp|[Ff]orest [Cc]amp|[Ss]ummer [Cc]amp|[Tt]he camp|camp (?:attack|fight|raid|assault|incident)|Vanguard Action Squad|abduct\w+|kidnap\w+|Quirk loss|loss of (?:his|her|their) Quirk|stolen (?:Quirk|ability))\b/g],
    [9, /\b(?:Kamino|[Hh]ideout [Rr]aid|All Might'?s (?:retirement|fall|final (?:battle|fight)|last (?:battle|fight))|retirement of All Might|All Might retires?|after All Might|Symbol of Peace(?:'s)? (?:retire\w*|falls?|is gone)|loss of the Symbol|(?:AFO|All For One)'?s (?:capture|imprisonment|arrest|defeat)|[Tt]he raids?)\b/g],
    [10, /\b(?:[Pp]rovisional[- ](?:[Hh]ero )?[Ll]icen[sc]e\w*|[Ll]icen[sc]e [Ee]xam\w*|Heights Alliance|[Dd]ormitor(?:y|ies)|dorms?)\b/g],
    [11, /\b(?:[Ww]ork[- ][Ss]tud(?:y|ies)|Hassaikai|Overhaul|Chisaki|Eri|Nighteye'?s death|death of (?:Sir )?Nighteye|Rewind)\b/g],
    [12, /\b[Rr]emedial (?:[Cc]ourse|[Cc]lass(?:es)?|[Ll]essons?|[Tt]raining|[Ee]xercises?)\b/g],
    [13, /\b(?:School Festival|[Cc]ultur(?:e|al) [Ff]estival|[Ff]estival preparations|(?:[Bb]eauty )?[Pp]ageant|Gentle Criminal|La Brava)\b/g],
    [14, /\b(?:Billboard|High-End|Hood|Kyushu|Fukuoka|(?:becomes?|became|as|new|now|the role of|position of|title of|inherits?) (?:the )?No\. ?1|No\. ?1 (?:[Hh]ero )?(?:position|rank(?:ing)?|title|role|seat))\b/g],
    [15, /\b(?:Joint Training|Blackwhip)\b/g],
    [16, /\b(?:Deika|Meta Liberation|MLA|Re-Destro|Gigantomachia|Machia|Paranormal Liberation|PLF|Liberation Front|Nabu Island)\b/g],
    [17, /\b(?:Ending incident|Ending's|family dinner|[Tt]he dinner|[Ww]inter (?:break|work stud\w+)|Humarise|Flect Turn|Rody)\b/g],
    [18, /\b(?:Jaku|Gunga|[Hh]ospital raid|[Vv]illa raid|kills the familiar leader|attack on her own organization|(?:[Pp]re|[Pp]ost)?-?[Ww]ar(?:time|s)?|broadcast\w*|Dabi'?s (?:revelation|confession|dance|video)|[Dd]ecay wave|(?:Tartarus|prison) (?:break\w*|escape\w*|assault|attack|breach)|(?:assault|attack) on Tartarus|jailbreak|escap\w+ (?:from )?Tartarus|(?:death|loss) of (?:Twice|Midnight|Crust)|(?:Twice|Midnight|Crust)'?s death)\b/g],
    // Heroes step down after the war. All Might's own retirement is the phrase at MHA-09 above.
    [19, /\b(?:Lady Nagant|Nagant|Dark Deku|leaves? U\.A\.|(?<!All Might['’]s )retirement|(?<!All Might )retires)/g],
    [20, /\b(?:Star and Stripe|Cathleen|New Order)\b/g],
    [21, /\b(?:traitor|U\.A\. traitor|Aoyama'?s (?:betrayal|confession|secret))\b/g],
    [22, /\b(?:[Ff]inal [Ww]ar|[Ff]inal [Bb]attle|[Dd]ecisive [Bb]attle|[Ff]inal crisis|Troy|Okuto|Takoba|[Ff]loating U\.A\.)\b/g],
    [23, /\b(?:[Tt]erminal (?:medical )?care|after the (?:final )?(?:war|battle))\b/g],
    [24, /\b(?:[Ee]pilogue|[Ee]ight years|adult (?:years|epilogue|period))\b/g],
]);

/** The main-story period a moment belongs to: its own number, a film's place in the story, 0 for anything else. */
const periodOf = era => {
    const main = /^MHA-(\d\d)$/.exec(String(era ?? ''));
    return main ? Number(main[1]) : FILM_PERIOD[era] ?? 0;
};

/**
 * Splits a record into its title line and its labelled sections.
 * @param {string} text
 * @returns {{head: string, sections: {heading: string, body: string}[]}}
 */
export function splitRecord(text) {
    const parts = String(text ?? '').split(SECTION_BREAK);
    const sections = [];
    for (let i = 1; i + 1 < parts.length; i += 2) sections.push({ heading: parts[i].trim(), body: parts[i + 1].trim() });
    return { head: parts[0].trim(), sections };
}

const paragraphsOf = body => String(body ?? '').split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);

/** What a paragraph tells about: the latest dated event it names, and every known person it names. */
function paragraphInfo(index, own, paragraph) {
    let period = 0;
    for (const [at, re] of LATER_MARKS) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(paragraph)) !== null) {
            const word = norm(m[0]);
            // "Stain" in Stain's record, "Hero Killer" where he goes by "Hero Killer: Stain".
            if (own.has(word) || [...own].some(n => ` ${n} `.includes(` ${word} `))) continue;
            period = at;
            break;
        }
    }
    return { len: paragraph.length, period, names: [...new Set(findMentions(index, paragraph, true).map(norm))] };
}

/**
 * A sentence that looks ahead ("her later marriage", "eventually passing it on") says what has not happened yet
 * without naming an event the table knows. In a backstory such sentences are left out one by one.
 */
const LOOKS_AHEAD = /\b(?:later|eventual(?:ly)?|afterwards?|subsequent(?:ly)?|(?:his|her|their) (?:own )?death|final chapter)\b/i;
const withoutLooksAhead = paragraph => String(paragraph).split(/(?<=[.!?]["”’)]?)\s+(?=["“(]?[A-Z0-9])/).filter(s => !LOOKS_AHEAD.test(s)).join(' ');

/** Every name a record's own person goes by: the entry's names and the label in front of the dash in its title. */
const ownNames = rule => new Set([...rule.names, rule.person ?? '', ...String(rule.comment).split(/\s+[—–]\s+/)[0].split(/\s*\/\s*/)].map(norm).filter(Boolean));

/**
 * Which paragraphs of a section go out. A backstory stops at the first one held back; other sections skip it.
 * A backstory also stops short of the current period: a paragraph on the arc being played tells how it ends.
 * Once the story is over (MHA-23 and MHA-24, as for dossiers) nothing is later than now.
 * @param {string} heading
 * @param {{period: number, names: string[]}[]} paragraphs As read by paragraphInfo
 * @param {number} period The current period
 * @param {Set<string>} sealed Names that may not come up yet
 * @returns {number[]} Positions of the paragraphs that go out
 */
function keptParagraphs(heading, paragraphs, period, sealed) {
    const kept = [];
    const over = period >= STORY_OVER;
    const isSealed = p => p.names.some(n => sealed.has(n));
    if (heading !== BACKSTORY) {
        paragraphs.forEach((p, i) => { if (!(!over && p.period > period) && !isSealed(p)) kept.push(i); });
        return kept;
    }
    // Told in order: the opening, which names no dated event, then one event after another. Text with no dated
    // event in it that follows one could belong to any later time, so it goes out only when a dated event that
    // is also behind the story follows it.
    let last = -1;
    let dated = false;
    for (let i = 0; i < paragraphs.length; i++) {
        const p = paragraphs[i];
        if (isSealed(p)) break;
        if (over) { last = i; continue; }
        if (p.period > 0) {
            if (p.period >= period) break;
            dated = true;
            last = i;
        } else if (!dated) {
            last = i;
        }
    }
    for (let i = 0; i <= last; i++) kept.push(i);
    return kept;
}

/**
 * Reads the text of the characters book once, for the sections above: the long records paragraph by paragraph,
 * the names each portrait and state uses, and how much backstory each entry already carries. Stored on the index
 * as `records`; without it no sections are sent.
 * @param {ReturnType<typeof buildCharacterIndex>} index
 * @param {{uid: number, comment: string, content: string}[]} entries The characters lorebook's entries
 */
export const addRecordInfo = (index, entries) => runThrough(readingRecords(index, entries));

const RE_ITS_QUIRK = /\bQuirk: ((?:\p{Lu}[\p{L}]+[ -]?)+)(?=[.,;:]|\s*$)/mu;
/** The same, a small step at a time (see indexing in core.js). */
export function* readingRecords(index, entries) {
    const long = new Map();
    const named = new Map();
    const backstory = new Map();
    // The backstory text of portraits written for several periods ("dated"), to be measured as it is sent.
    const datedBack = new Map();
    // Their whole text too: the names such a portrait uses are read from what is sent of it in the current period.
    const datedText = new Map();
    const basic = new Map();
    // The name of the Quirk, where a portrait gives it: "Quirk: Half-Cold Half-Hot."
    const quirks = new Map();
    const identities = new Set(IDENTITY_SECRETS.flatMap(([names]) => names));
    // Nearly no line names one of them: a quick look first, and the full reading of names only where it does.
    const maybeIdentity = new RegExp([...identities].map(escapeRegex).join('|'), 'i');
    const wanted = new Set([BACKSTORY, ...MANNER_SECTIONS]);
    for (const e of entries) {
        const rule = index.byUid.get(e.uid);
        if (!rule || rule.comment !== e.comment) continue;
        yield;
        const text = String(e.content ?? '');
        if (rule.kind === 'p') { const quirk = RE_ITS_QUIRK.exec(text)?.[1]; if (quirk) quirks.set(e.uid, quirk); }
        if (rule.kind !== 'r') named.set(e.uid, new Set(findMentions(index, text, true).map(norm)));
        const dated = e.extensions?.mha_router?.dated === true && hasPeriod(text);
        if (dated && rule.kind !== 'r') datedText.set(e.uid, text);
        // Portraits that open with the person's basic lines: what a card for someone only talked about is made of.
        // Line by line, with the second names each line uses, so that a card can be measured before it is cut.
        if (rule.kind === 'p' && text.includes(`[${CARD_SECTION}]`)) {
            const { head, sections } = splitRecord(text);
            const info = sections.find(s => s.heading === CARD_SECTION);
            if (info?.body) {
                basic.set(e.uid, {
                    head: head.split('\n')[0].length,
                    lines: info.body.split('\n').map(line => ({ len: line.trim().length, names: maybeIdentity.test(line) ? findMentions(index, line, true).map(norm).filter(n => identities.has(n)) : [] })),
                });
            }
        }
        if (!text.includes(`[${BACKSTORY}]`) && !text.includes(`[${MANNER_SECTIONS[0]}]`)) continue;
        const { head, sections } = splitRecord(text);
        const back = sections.find(s => s.heading === BACKSTORY);
        if (back) backstory.set(e.uid, back.body.length);
        if (back && dated && hasPeriod(back.body)) datedBack.set(e.uid, back.body);
        // A long record: a dossier, or a portrait that belongs to no era of its own.
        const isLong = rule.kind === 'r' ? !!rule.person : rule.kind === 'p' && rule.def === 0n;
        if (!isLong) continue;
        const own = ownNames(rule);
        const info = { head: head.length, sections: new Map() };
        for (const s of sections) {
            if (!wanted.has(s.heading) || info.sections.has(s.heading)) continue;
            // A backstory is judged, and measured, by what would be sent: without its looks ahead.
            const parts = [];
            for (const p of paragraphsOf(s.body)) {
                yield;
                parts.push(paragraphInfo(index, own, s.heading === BACKSTORY ? withoutLooksAhead(p) : p));
            }
            info.sections.set(s.heading, parts);
        }
        if (info.sections.size) long.set(e.uid, info);
    }
    const secrets = new Map();
    for (const [name, from] of HIDDEN_HANDS) {
        for (const e of index.byName.get(norm(name)) ?? []) for (const n of e.names) secrets.set(norm(n), { from, own: false });
    }
    for (const [names, from] of IDENTITY_SECRETS) for (const n of names) secrets.set(n, { from, own: true });
    index.records = { long, named, backstory, datedBack, datedText, namedAt: new Map(), secrets, basic, quirks };
    return index.records;
}

/** The heading, on a person's progression page, of the table of the state they start each period in. */
const STARTS_HEADING = 'ERA STARTING DEFAULTS';

/**
 * Reads the book's own tables of starting states. A person's "progression reference" page lists, period by
 * period, the state code they begin it in:
 *
 *     ERA STARTING DEFAULTS
 *     MHA-07, MHA-08, MHA-09, MHA-10, MHA-FILM-01 -> OC02
 *     MHA-11 -> OC03
 *
 * The periods on the entries themselves say when an entry's keys fire, which is not the same thing: a note
 * written for the licence exam fires through MHA-11 and made a licensed Ochaco start that period unlicensed.
 * The result is kept on the index as `starts` (a name → period → code); without it nothing changes.
 * @param {ReturnType<typeof buildCharacterIndex>} index
 * @param {{uid: number, comment: string, content: string}[]} entries The characters lorebook's entries
 */
export function addStartingStates(index, entries) {
    const starts = new Map();
    let people = 0;
    for (const e of entries) {
        const text = String(e.content ?? '');
        const at = text.indexOf(STARTS_HEADING);
        if (at < 0) continue;
        const rule = index.byUid.get(e.uid);
        if (!rule || rule.comment !== e.comment) continue;
        const table = new Map();
        let started = false;
        for (const line of text.slice(at + STARTS_HEADING.length).split(/\r?\n/)) {
            if (!line.includes('->')) {
                // Blank lines may precede the table; anything else, or a blank line after its first row, ends it.
                if (started || line.trim()) break;
                continue;
            }
            started = true;
            // A row can say in words that its periods have no automatic state; those are left to the other rules.
            const row = /^\s*([A-Z0-9,\s-]+?)\s*->\s*([A-Z]+\d+[A-Z]*)\s*$/.exec(line);
            if (!row) continue;
            for (const era of row[1].split(',')) {
                const i = index.eraIndex.get(era.trim());
                if (i !== undefined) table.set(i, row[2]);
            }
        }
        if (!table.size) continue;
        people++;
        const label = /Continuity-comment label:\s*([^\r\n]+)/.exec(text)?.[1] ?? '';
        for (const name of [...label.split(/\s*\/\s*/), ...rule.names]) {
            const key = norm(name);
            if (key && !starts.has(key)) starts.set(key, table);
        }
    }
    index.starts = starts;
    return { people, names: starts.size };
}

/** OC03G is a moment of OC03: the same stretch of a person's life. */
const sameState = (a, b) => (/^[A-Z]+\d+/.exec(String(a))?.[0] ?? a) === (/^[A-Z]+\d+/.exec(String(b))?.[0] ?? b);

/**
 * Cuts a long record down to the sections chosen for this turn.
 * @param {ReturnType<typeof buildCharacterIndex>} index
 * @param {string} text The record's full text
 * @param {{uid: number, sections: string[], period: number, sealed: string[], whole?: boolean, limit?: number, note?: string}} cut
 *   As chosen by selectCharacters. `whole` sends the sections as written (a portrait's own text for its own
 *   period needs no cut), `limit` ends each at that many characters, `note` goes behind the title.
 * @returns {string} Empty when nothing of those sections may go out
 */
export function cutRecord(index, text, cut) {
    // A standalone page beside its dossier: only the lines the dossier does not tell (see dossierPageExtras).
    if (cut.besideDossier) return index.pageExtras?.get(cut.uid) ?? '';
    const { head, sections } = splitRecord(text);
    const rule = index.byUid.get(cut.uid);
    const own = rule ? ownNames(rule) : new Set();
    const sealed = new Set(cut.sealed ?? []);
    const out = [];
    const done = new Set();
    for (const s of sections) {
        if (!cut.sections.includes(s.heading) || done.has(s.heading)) continue;
        done.add(s.heading);
        if (cut.whole) {
            // As written, line by line: without the lines that name something still secret, and whole lines up
            // to the limit (at least the first).
            const lines = s.body.split('\n').filter(line => !sealed.size || !findMentions(index, line, true).some(n => sealed.has(norm(n))));
            let body = '';
            for (const line of lines) {
                if (cut.limit && body.trim() && body.length + line.length + 1 > cut.limit) break;
                body += (body ? '\n' : '') + line;
            }
            body = body.replace(/\n{3,}/g, '\n\n').trim();
            if (cut.limit) body = body.slice(0, cut.limit * 2);
            if (body) out.push(`---\n[${s.heading}]\n---\n${body}`);
            continue;
        }
        const paragraphs = paragraphsOf(s.body);
        const read = s.heading === BACKSTORY ? paragraphs.map(withoutLooksAhead) : paragraphs;
        const kept = keptParagraphs(s.heading, read.map(p => paragraphInfo(index, own, p)), cut.period, sealed);
        // Once the story is over nothing looks ahead any more, and the paragraphs go out as written.
        const body = kept.map(i => (cut.period < STORY_OVER ? read[i] : paragraphs[i])).filter(Boolean);
        if (body.length) out.push(`---\n[${s.heading}]\n---\n${body.join('\n\n')}`);
    }
    if (!out.length) return '';
    const title = head.split('\n')[0].trim();
    return `${title ? `${title} (${cut.note ?? 'further detail'})\n\n` : ''}${out.join('\n\n')}`;
}

const has = (mask, i) => ((mask >> BigInt(i)) & 1n) === 1n;
const byPriority = (a, b) => b.order - a.order || a.uid - b.uid;

/** A stand-in state is not taken from further back than this many periods; one that is a moment, than two. */
const STAND_IN_AGE = 7;
const STAND_IN_AGE_MOMENT = 2;
/**
 * Titles of the states that say their person is gone: "Death, memory and legacy", "Dead, with Bloodcurdle stolen…",
 * "Death confirmed by the search", "confirmed loss", "The League remembers Big Sis", "Remembered after his death",
 * "The person who can now only be remembered", "Remembering Cathleen after her loss", "His death reported by his
 * brother", "Death of the serving chairwoman". Written for this book's titles: 17 states.
 */
const GONE_STATE = /^(?:Death\b|Dead\b)|\bDeath confirmed\b|\bconfirmed loss\b|\bRemembered after (?:his|her|their) death\b|\bcan now only be remembered\b|\bRemembering \w+ after (?:his|her|their) loss\b|\b(?:His|Her|Their) death reported\b|\bThe League remembers\b/;

/** The number in a state code ("ER04" → 4), which is the order the states come in. */
const codeNumber = code => Number(/\d+/.exec(String(code))?.[0] ?? 0);

/** A state entry's title without the person and the code: "Eri — ER04 — Learning that…" → "Learning that…". */
function stateTitle(entry, index) {
    const other = index?.titles?.get(entry.uid);
    if (other) return other;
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
    if (menu.some(person => person.behind)) lines.push('A code marked as from an earlier period is behind the story: move that person on to the first later code that fits what has happened.');
    if (menu.some(person => person.standIn)) lines.push('A code marked (now, by default) was taken from the period because none was assigned: keep it if it fits this story, otherwise write the code that does.');
    if (menu.some(person => person.offCourse)) lines.push('For someone changed by this story no state loads by itself. Write one of their codes only if everything canon has them do and be there can still be true of them; otherwise leave their code out.');
    for (const person of menu) lines.push(`${person.label}${person.offCourse ? ' (changed by this story)' : ''}: ${person.options.map(o => `${o.code} ${o.title}${o.current ? (person.behind ? ' (now, from an earlier period)' : person.standIn ? ' (now, by default)' : ' (now)') : ''}`).join(' · ')}`);
    return `${lines.join('\n')}]`;
}

/** A fact as names are looked for in it: "Gran Torino's chest" names Gran Torino. */
const factText = text => norm(String(text ?? '').replace(/[’']s\b/g, ''));

/** What of somebody's own can be lost or kept for good, where they can belong, and what they can be. */
const BODY = '(?:legs?|arms?|forearms?|hands?|fingers?|eyes?|ears?|wings?|feathers?|limbs?|foot|feet|eyesight|sight(?!\\s+of)|vision|hearing|memory|memories|jacks?)';
const POWER = '(?:quirks?|powers?|abilit(?:y|ies)|one for all|ofa|embers|strength|muscles?|muscle form|permeation|erasure|fierce wings|new order|blackwhip|danger sense|smokescreen|fa jin|gearshift)';
const SIDE = '(?:league|front|commission|hpsc|hero course|hero work|hero society|heroics|heroes|villains|vigilantes|yakuza|hassaikai|army|gang|pussycats|big three|class 1-?[ab]|shiketsu|ketsubutsu|u\\.?a(?![a-z])\\.?)';
const PLACE_OF_WORK = '(?:school|academy|agency|police|teaching|country|japan)', POST = '(?:licen[cs]e|career|job|position|post|rank|title)';
const ROLE = '(?:pro|hero|villain|vigilante|teacher|student|spy|traitor|evil|human|ingenium|nomu)';
const ITS = '(?:(?:his|her|their|its|the|an?|any|both|either|all|one|two|of|use|own|real|old|full|left|right|lower|upper|whole|other)\\s+){0,5}';
/** "keeps his eyes on me", "has his hands full": a way of speaking. */
const NO_IDIOM = '(?!\\s+(?:on|off|to (?:him|her|them)sel\\w+|full|open|closed|shut|peeled|up|down|clean|busy)\\b)';
/** "left the agency early", "not at U.A. today": for the day. */
const NOT_TODAY = '(?!\\s+(?:early|late|today|tonight|tomorrow|right now|at|on|this (?:week|morning|afternoon|evening)|for the)\\b)';
const DONE_TO = '(?:kidnapped|abducted|taken(?!\\s+(?:seriously|aback|in)\\b)|caught|attacked|beaten|defeated|possessed|brainwashed|corrupted|revived|resurrected|recovered|healed|burn(?:ed|t)|scarred|maimed|impaled|stabbed|shot|crushed|exposed|found out|freed|released|born|erased|stolen|saved|rescued|turned\\s+(?:villain|evil|traitor|into|against))(?!\\s+(?:me|us|my|our|you|your|it|that|up|off|an?|the|any|from me)\\b)';
const EVENT_NAME = '(?:jaku|gunga|kamino|hosu|hassaikai|deika|tartarus|u\\.?s\\.?j|raid|war|training camp|prison|jail|ambush)(?![a-z])';
/** Where it happened, without a name: only with "was not at" or "never went to" in front of it, and not for the day or together with the player. */
const THE_SPOT = '(?:hospital|lab|laboratory|villa|compound|battle|battlefield|fight|mission)\\b';
const NOT_THEN = '(?!\\s*~)(?!\\s+(?:with|for|when|while|to|today|tonight|yesterday|now|any ?more|any longer|at|on|this|last|yet|until|long|much|often)\\b)';
const LITTLE_BEFORE = '(?:(?:even|really|actually|ever|yet|been|be|get|got|gets|[a-z]+ly)\\s+){0,3}';
/**
 * The senses in which a small word says what has become of somebody: "was rescued", "kept his leg", "never captured", "left the
 * League". In any other it is everyday life: "saved my life", "kept my secret", "never smiles at me", "free on Sundays",
 * "not my teacher". The first word of each is the small word, "between" is what stands between the name and it.
 */
const FATE = [
    { word: /^(?:sav(?:ed|es)|rescued)/i, between: /\b(?:is|was|were|been|being|be|gets?|got)\s+(?:[a-z]+ly\s+)?$/i },
    { rest: new RegExp('^(?:(?:sav(?:ed|es)|kept|keeps|still has)\\s+' + ITS + '(?:' + BODY + '|' + POWER + ')\\b' + NO_IDIOM + '|(?:kept|keeps|still has|lost|loses|lacks)\\s+(?:his|her|their|the)\\s+(?:old\\s+|hero\\s+|teaching\\s+|own\\s+)?(?:' + POST + '|agency)\\b)', 'i') },
    { rest: new RegExp('^(?:lost|loses|lacks|without)\\s+(?:' + ITS + '(?:' + BODY + '|' + POWER + '|life)\\b|everything\\b)', 'i') },
    { rest: new RegExp('^(?:never|not|no longer|already)\\s+' + LITTLE_BEFORE + '(?:' + DONE_TO
        + '|(?:have|has|had|lose|loses|lost|regain\\w*|gives?|gave|given|got|gain\\w*|inherit\\w*|receiv\\w*)\\s+(?:up\\s+)?' + ITS + '(?:' + BODY + '|' + POWER + ')\\b' + NO_IDIOM
        + '|(?:(?:in|with|at|part of|member of|join\\w*|left|leaves?|became|becomes?|went to|goes? to|attend\\w*|works? (?:for|at|with))\\s+)?(?:(?:an?|the|number|member|of)\\s+){0,3}(?:' + SIDE + '|' + ROLE + ')\\b' + NOT_TODAY + '(?!\\s+(?:to|for) me\\b)'
        + '|(?:join\\w*|left|leaves?|went to|attend\\w*)\\s+(?:(?:the|an?|his|her)\\s+)?' + PLACE_OF_WORK + '\\b' + NOT_TODAY
        + '|(?:fought|faced|confronted)\\b(?!\\s+(?:me|us|my|with|for|about|over|back|fair)\\b)'
        + '|(?:(?!(?:about|of|over|since|mention\\w*|forg\\w*|likes?|think\\w*|thought)\\b)[a-z]+\\s+){0,5}?' + EVENT_NAME + ')', 'i') },
    { rest: /^no longer\s+(?:teach\w*|fights?|works?|patrols?)\b(?!\s+(?:with|for|on|at)?\s*(?:me|us|my|our)\b)/i },
    { rest: new RegExp('^(?:left|joined|joins)\\s+(?:(?:the|an?|his|her|their|old|pro|hero|public|safety|liberation|paranormal|shie|meta|[a-z.]+(?=\\s+agency\\b))\\s+){0,4}(?:' + SIDE + '|' + PLACE_OF_WORK + ')\\b' + NOT_TODAY + '|^join(?:ed|s)\\s+(?:my|our)\\s+side\\b', 'i') },
    { rest: /^free(?=\s*(?:$|[,:)—-]|(?:again|now|and|but|at last|instead|because|thanks|in (?:this|my|our)|from (?:prison|jail|Tartarus|custody|the (?:League|Commission)))\b))/i, between: /\b(?:is|are|was|were|still|now|stays?|stayed|remains?|remained|walks?|went|got|gets|set|runs?)\s+(?:[a-z]+ly\s+)?$/i },
    { rest: /^quirkless\b(?!\s+(?:kids?|people|children|students?|girls?|boys?|friends?|folk|ones)\b)/i },
    { rest: /^percent\b(?!\s+(?:sure|certain|right|serious|correct|positive|honest|on)\b)/i },
    // "was never hit by the bullet", "never got hit", "was not at the hospital", "never went to the lab", "was never there".
    { rest: /^(?:never|not)\s+(?:(?:been|even|really|actually|ever)\s+)*(?:hit|touched|struck)\b(?!\s+(?:on|up|with|me|us|(?:by\s+)?(?:my|our))\b)/i, between: /\b(?:was|were|been|got)\s+(?:[a-z]+ly\s+)?$/i },
    { rest: /^(?:never|not)\s+(?:(?:even|really|actually|ever)\s+)*(?:been|got|get|gets)\s+(?:hit|touched|struck)\b(?!\s+(?:on|up|with|(?:by\s+)?(?:my|our))\b)/i },
    { rest: new RegExp('^(?:never|not)\\s+(?:(?:even|really|actually|ever)\\s+)*(?:at|in|inside|near)\\s+the\\s+' + THE_SPOT + NOT_THEN, 'i'), between: /\b(?:was|were|been)\s+$/i },
    { rest: new RegExp('^(?:never|not)\\s+(?:(?:even|really|actually|ever)\\s+)*(?:went|gone|go|been|got|came|set foot)\\s+(?:to|in|into|inside|near)\\s+the\\s+' + THE_SPOT + NOT_THEN, 'i') },
    { rest: /^(?:never|not)\s+(?:even\s+|really\s+|actually\s+)?there\b(?=\s*(?:$|[,:)—-]|(?:that (?:day|night)|at all|when it happened|during|because|and|but)\b))/i, between: /\b(?:was|were)\s+$/i },
    // "Hawks's wings were never burned", "Izuku got his Quirk early".
    { rest: /^(?:early|sav(?:ed|es)|rescued|lost|(?:never|not|no longer|already)\s+(?:been\s+|get\s+|got\s+)?(?:lost|burn\w*|crush\w*|amputat\w*|cut|torn|harm\w*|damag\w*|hit|stop\w*|heal\w*|destroy\w*|ruin\w*|gone|stolen|erased|taken|broken|replaced|missing|came|come|grew|grown?|regr\w+|return\w*|works?))\b/i, between: new RegExp('\\b(?:' + BODY + '|' + POWER + ')\\s+(?:[a-z]+\\s+){0,2}$', 'i') },
];
const isFate = (between, rest) => FATE.some(x => (x.word ?? x.rest).test(rest) && (!x.between || x.between.test(between)));
/** What happened to the player, or was done to them, is not what became of the other: "carried me when I was hurt", "killed my brother", "is my master". */
const RE_TO_THE_PLAYER = /\b(?:killed|hurt|wounded|injured|captured|arrested|jailed|expelled|betray(?:ed|s)|crippled|blinded)\s+(?=(?:me|my|us|our)\b)|\bmy\s+(?:[a-z]+\s+)?master\b/gi;
const RE_OF_THE_PLAYER = /\b(?:when|after|before|because|while|since|as)\s+(?:I|my|we|our)\b.*$/, RE_OF_THE_PLAYER_FIRST = /^\s*(?:When|After|Before|Because|While|Since|As)\s+(?:I|my|we|our)\b[^,]*,/;
/** What no everyday fact has in it. */
const RE_OFF_COURSE = new RegExp('\\b(?:' + [SIDE, ROLE.replace('|teacher|student', ''), POST, PLACE_OF_WORK, EVENT_NAME, 'moved', 'lives?', 'living', 'girl', 'boy', 'woman', 'quirkless'].join('|') + ')\\b', 'i');
/** What a person of the book is to the player. It leaves canon's course as it is; a love that canon does not have may not. */
const RE_KIN_OR_FRIEND = /^\s*,?\s+(?:is|was|are|became|has been|have been)\s+(?:(?:also|still|now|like|an?)\s+){0,2}(?:my|our)\s+(?:[a-z-]+\s+){0,2}(?:father|mother|dad|mom|mum|parents?|brother|sister|siblings?|uncle|aunt|cousin|nephew|niece|son|daughter|grandfather|grandmother|guardian|godfather|godmother|mentor|teacher|neighbou?r|friend|room-?mate|classmate|idol|rival)\b/i;
/** Words with which a player's fact takes someone off canon's course, as against "Toga is my girlfriend". */
const RE_LOOSE = /\b(?:still has|sav(?:ed|es)|rescued|lost|loses|lacks|without|kept|keeps|never|no longer|not|already|early|free|left|joined|joins|quirkless|percent)\b/gi;
/** Who knows, trusts or has met whom is no change of canon's course. */
const RE_JUST_KNOWS = /\b(?:(?:do(?:es)?|did|has|have|had|is|are|was|were|will)\s*(?:not|n['’]t|never)|never|not|already|still)\s+(?:yet\s+|really\s+|quite\s+)?(?:know|knows|knew|known|told|tell|tells|met|meet|meets|seen|see|saw|like|likes|trust|trusts|believe|believes|suspect|suspects|reali[sz]e|notice|noticed|aware|agree|speak|speaks|spoke|talk|talks|care|mind|remember|dating|friends|in love|a morning)\b/i;
/** Words with a capital in front of a name at the start of a fact. */
const OPENS_A_FACT = new Set(['after', 'before', 'because', 'since', 'when', 'while', 'but', 'and', 'then', 'now', 'here', 'also', 'only', 'if', 'in', 'at', 'for', 'to', 'with', 'my', 'our', 'his', 'her', 'their', 'your', 'both', 'even', 'maybe', 'later', 'today', 'poor', 'young', 'little', 'old', 'hero', 'villain', 'pro', 'mr', 'mrs', 'ms', 'dr', 'detective', 'principal', 'professor', 'uncle', 'aunt', 'captain', 'i']);
/**
 * A note is small when nothing stands in it but words of everyday life and names: "engaged to Ren", "new haircut, wears glasses",
 * "tired", "promoted". One word more ("moved to America with his husband", "stays home with his wife") and it may be more than that.
 */
const SMALL_WORDS = new Set(('engaged married dating relationship boyfriend girlfriend fiance fiancee fiancé fiancée husband wife spouse partner roommate roommates room-mate flatmate flatmates flat-mate housemate house-mate crush '
    + 'hair haircut hairstyle beard glasses tattoo tattoos piercing piercings earring earrings scarf hat coat jacket outfit clothes ring necklace recovered recovering adopted adoptive foster guardian godfather godmother '
    + 'father mother dad mom brother sister uncle aunt mentor mentors mentoring student students pupil apprentice friend friends friendship tired exhausted sleepy cold flu promoted proud happy sad angry jealous '
    + 'worried nervous shy embarrassed grateful likes loves adores trusts respects misses').split(' '));
const SMALL_FILLERS = new Set('to with and as a an the his her him their now new is was are of by has have got wears wearing took takes best close good short long longer cut dyed very bit little secretly openly officially recently happily newly black white red blue green blond blonde brown silver pink purple grey gray dark'.split(' '));
const RE_SMALL_PHRASE = /\b(?:(?:deeply |madly )?in love|in a relationship|crush on|moods? swings?)\b/gi;
const RE_NO_NAME = new RegExp('\\b(?:' + [SIDE, EVENT_NAME, POWER, PLACE_OF_WORK].join('|') + ')', 'i');
/** A wound or an illness of the day, and that it is over: what "recovered" and "healed" behind it are about. */
const RE_FRESH_WOUND = /\b(?:wound\w*|injur\w*|hurt|broke|broken|sick|ill|coma|poison\w*|stabbed|shot|burn(?:ed|t|s)|fever\w*|cold|flu|exhausted|unconscious|concuss\w*|hospital\w*|knocked out|sprain\w*|bruis\w*)\b/i;
const RE_WELL_AGAIN = /\b(?:recovered|cured|as new|(?:fully |completely )?healed(?! (?:[A-Z]|me\b|him\b|them\b|a\b|an\b|the\b)))/;
/** The same without an earlier wound in the notes: then it may well be the loss itself ("healed by Eri"). */
const RE_HEALED = /\b(?:cured|(?:fully |completely )?healed(?! (?:[A-Z]|me\b|him\b|them\b|a\b|an\b|the\b))|good as new|(?:back to|in) full health|no longer (?:injured|hurt|wounded|bedridden|paraly[sz]ed|crippled|disabled))/;
/** What a turning point took, and the words for it in a note. */
const LOST_PARTS = [[/\blegs?\b|waist down/, 'legs?|feet|foot|limbs?'], [/\beyes?\b/, 'eyes?|eyesight|sight|vision'], [/\b(?:fore)?arms?\b/, '(?:fore)?arms?|hands?|limbs?'], [/\bwings?\b/i, 'wings?|feathers?|fierce wings|quirk'],
    [/\bear\b/, 'ears?|hearing|(?:earphone )?jacks?'], [/\bheart\b/, 'heart'], [/\bchest\b/, 'chest'], [/\bfigure\b/, 'body|size|form|figure'], [/One For All|\bQuirk\b/, POWER]];
/** Somebody in custody, and somebody dead: the notes of a story in which they live on and are about have no end. Only these agree with canon. */
const RE_CUSTODY = /\b(?:arrested|captured|locked up|in custody|by the police|to the police)\b/, RE_FOUND_OUT = /\bfound out\b/;
const RE_IN_CUSTODY = /\b(?:arrest\w*|captur\w*|caught|imprison\w*|jail\w*|prison\w*|tartarus|cells?|custody|behind bars|locked up|sentenc\w*|on trial|awaiting trial|interrogat\w*|inmate)\b/i;
const RE_OUT_OF_IT = /\b(?:escap\w*|broke (?:him|her|them )?\s*out|broken out|fre(?:e|ed)|released|pardon\w*|parole\w*|never|not|avoid\w*|evad\w*|on the run|at large|out of)\b|n['’]t\b/i;
const RE_LAID_TO_REST = /(?<!\b(?:attend\w*|at|to|after|from|plan\w*|spoke at|own|faked?|fake) (?:(?:the|a|an|his|her|their|\p{Lu}[\p{L}'’]*)\s+)?)\b(?:funeral|memorial|wake)\b|\b(?:buried|burial|cremat\w*|ashes|corpse|posthum\w*|mourned|remembered|avenged|passed away|laid to rest|(?:his|her|their) grave)\b|\b(?:the|his|her|their)?\s*body\s+(?:(?:was|is|has been|never|not|still|finally)\s+){0,3}(?:recovered|found|returned|identified|buried|laid|brought|sent|missing|taken|released|lies)\b|\b(?:\p{Lu}[\p{L}'’]*|everyone|everybody|class|friends|family|students|they|still)\s+(?:is |are |still )?(?:mourns?|mourning|grieves?|grieving)\b|\bdeath\b(?! threats?)/u;
const OWN_WORDS = '(?:(?:of|his|her|their|own|real|original|good|healthy|working|natural|left|right|lower|upper|old|full|the)\\s+){0,4}';
const AND_GONE = '(?!\\s+(?:(?:was|were|is|are|been|now|all|still|badly)\\s+){0,3}(?:lost|gone|missing|burn\\w*|crushed|bandaged|hurt|hurts?|injured|broken|shot|tired|sore|bad|stolen|damaged|ruined|useless|blind\\w*|destroyed|amputated|trembling|shaking)\\b)';
/** The day of it, in a note: with the name of the place, or without one. */
const THE_DAY = '(?:(?:the|whole|entire|all|of|that|final|first|hospital|villa|shie|jaku|gunga|kamino|hosu|deika|hassaikai|raid|battle|fight|attack|war|at|in|on)\\s+){0,5}?(jaku|gunga|kamino|hosu|hassaikai|deika|training camp|raid|war|battle|attack|mission|operation)\\b';
const PLACES_OF_IT = /\b(?:jaku|gunga|kamino|hosu|hassaikai|deika|training camp)\b/i;
const takes = new Map();
/** The words with which a note takes back this turning point. `whole` holds whatever else it says, `unharmed` not beside the loss itself. */
function takenBack(what) {
    if (takes.has(what)) return takes.get(what);
    const body = LOST_PARTS.filter(([re]) => re.test(what) && !(re.source === LOST_PARTS.at(-1)[0].source)).map(x => x[1]), power = LOST_PARTS.at(-1)[0].test(what);
    const P = `(?:${[...body, ...(power ? [POWER] : [])].join('|') || `${BODY}|${POWER}`})`, B = `(?:${body.join('|') || (power ? '(?!)' : BODY)})`;
    const NEVER = '(?:\\b(?:never|not|no|without)|n[’\']t)\\s+';
    const whole = [
        // "two healthy legs", "full set of wings", "both eyes", "back to full strength"
        `(?<!\\b(?:lost|loses|losing|without|lacks|missing|broke|broken|burned|crushed|hurt|injured|new)\\s)\\b(?:two|both|all|four|whole|healthy|intact|complete)\\s+${OWN_WORDS}${B}\\b${NO_IDIOM}${AND_GONE}`,
        `\\b(?:full(?:\\s+set\\s+of)?|regrown|regenerated|restored|undamaged)\\s+${OWN_WORDS}${P}\\b${NO_IDIOM}${AND_GONE}`,
        // "his leg grew back", "wings are fully healed", but not "wings slowly growing back"
        `\\b${P}\\s+(?:(?:has|have|had|is|are|was|were|been|fully|completely|finally|all|both|now|came|come|grew|grown|feels?)\\s+){0,4}(?:back\\b(?!\\s+(?:on|to|at|then|hurts?|in pain))|regrew|regrown|regenerated|restored|reattached|healed|healthy|fine|whole|intact|undamaged|unharmed|saved|spared|returned|works? again)`,
        `\\b(?:regrew|regained|regenerated|restored|reattached|rewound|saved|kept|keeps|still (?:has|have)|recovered|healed)\\s+${ITS}${P}\\b${NO_IDIOM}${AND_GONE}`,
        `\\b(?:got|gets|has|have|given|gave|was given)\\s+(?:(?:him|her|them)\\s+)?${ITS}${P}\\s+(?:back|again)\\b(?!\\s+on\\b)`,
        `\\bback\\s+(?:in|at|to|with)\\s+${ITS}${P}\\b`,
        ...(/paraly|bedridden/.test(what) ? ['\\bwalk(?:s|ing|ed)?\\b(?!\\s+out)|\\bon (?:his|her|their) (?:own )?(?:two )?feet\\b|\\bup and about\\b'] : []),
        ...(/retired|career|hero work|time as a hero/.test(what) ? ['\\b(?:still|again|back(?:\\s+(?:as|to|in|on|at))?)\\s+(?:(?:the|a|an|an active|active|pro|working)\\s+){0,3}(?:symbol of peace|number one|no\\.? ?1|hero|ingenium|duty|hero work)\\b(?!\\s+(?:to|for|at heart|in)\\b)|\\bout of retirement\\b'] : []),
    ];
    const unharmed = [
        'alive|surviv\\w*|unhurt|unharmed|uninjured|unscathed|unmaimed|intact|spared|regrown|regrew|restored|reattached|rewound|revived|resurrected|free(?!\\s+(?:on|for|this|tonight|today|time)\\b)|at large', '(?:dodged|avoided|evaded|escaped)\\s+the\\s+(?:[\\p{L}-]+\\s+)?(?:bullets?|blades?|blast|flames|fire|decay)', `still (?:has|have)\\s+${ITS}${POST}`,
        `(?:almost|nearly)\\s+(?:lost|losing)\\s+${ITS}${P}`,
        `${NEVER}${LITTLE_BEFORE}(?:die[ds]?|dead|killed|hurt|injur\\w*|wound\\w*|crippled|paraly[sz]ed|bedridden|captur\\w*|arrested|imprisoned|jailed|retire\\w*|lose|lost|hit|(?!recovered|healed|saved|rescued|freed|released|revived|resurrected)${DONE_TO})\\b(?!\\s+(?:his|her|their|the)?\\s*(?:temper|patience|cool|hope|faith|interest|sleep|touch|way|feelings|yet)\\b)`,
        // "no injuries from Jaku", "without injury", "not a scratch", "no prosthetic"; not "no new injuries", "without his prosthetic"
        `${NEVER}(?:(?:an?|any|serious(?:ly)?|bad(?:ly)?|visible|lasting|single|major|really|permanent(?:ly)?|been|was|ever|even|got|get|have|has|had|having|suffer(?:ed)?|sustain(?:ed)?|that)\\s+){0,5}(?:injur(?:y|ies|ed)|wounds?|wounded|harmed|scars?|scarred|maimed|disabled|amputat\\w*|damage[ds]?|scratch(?:es)?|burns?|burned)\\b(?!\\s+(?:yet|anyone|anybody|him|them|by (?:his|her|their|the) words)\\b)`,
        `\\b(?:no|without\\s+(?:an?|any))\\s+prosthe\\w*(?![^,;.]{0,20}\\byet\\b)|(?:\\b(?:never|not)|n[’']t)\\s+(?:have|has|had|need|needs|needed)\\s+(?:an?\\s+|any\\s+)?prosthe\\w*(?![^,;.]{0,20}\\byet\\b)`,
    ];
    // "was not at Jaku", "did not take part in the raid", "skipped Jaku", "stayed home during the raid"; not "never got over Jaku"
    const absent = [
        `(?:\\b(?:never|not)|n[’']t)\\s+(?:(?:been|even|really|actually|ever|present|there|in|at|on|to|near|part|of|went|go|gone|sent|called|come|came|set|foot|took|take|fought|fight|joined|join|attended|attend|involved|deployed|for|inside)\\s+){0,6}?${THE_DAY}(?!\\s+(?:any ?more|any longer|yet)\\b)`,
        `\\b(?:skip(?:ped|s)?|missed|sat\\s+out|avoided|dodged|evaded|escaped(?:\\s+from)?)\\s+${THE_DAY}`,
        `\\b(?:stay(?:ed|s)?\\s+(?:home|behind|away|out|back|with|at|in)|kept\\s+(?:away|out|home)|absent|away|at\\s+home|abroad|elsewhere|safe|hid|left)(?:\\s+[\\p{L}'’.-]+){0,6}?\\s+(?:during|from|before|through|throughout|when)\\s+${THE_DAY}`,
    ];
    const made = {
        whole: new RegExp(whole.map(x => `(?:${x})`).join('|'), 'iu'), unharmed: new RegExp(`(?<![\\p{L}])(?:${unharmed.join('|')})(?![\\p{L}])`, 'iu'), absent: absent.map(x => new RegExp(x, 'iu')),
        // "was not at the hospital", "never went to the lab", "was never there"
        spot: new RegExp(`(?:\\b(?:was|were)\\s+(?:never|not)|n[’']t|\\bnever)\\s+(?:(?:even|really|been|went|go|set foot)\\s+){0,2}(?:(?:at|in|to|inside|near)\\s+the\\s+${THE_SPOT}${NOT_THEN}|there(?=\\s*(?:$|[,;)—-]|(?:that (?:day|night)|at all|when it happened)\\b)))`, 'iu'),
        // It did come: "lost his right leg at Jaku", "leg gone", "new prosthetic".
        lost: new RegExp(`(?<!\\b(?:never|not|almost|nearly|without|of)\\s)(?<!n[’']t\\s)\\b(?:lost|loses|losing|lacks|without|missing|minus)\\s+${ITS}${P}\\b|\\b${P}\\s+(?:(?:is|are|was|were|still|now|all|mostly)\\s+){0,3}(?:lost|gone|missing|amputated|crushed|burned|severed|destroyed|stolen)\\b|(?<!\\b(?:no|without an?|without any|need an?|needs an?|needed an?|have an?|need|have|any)\\s)\\bprosthe\\w*`, 'iu'),
    };
    takes.set(what, made);
    return made;
}
/** A note made after a turning point that says it did not come, or has been undone: it names what was lost, or the day, and does not fit the loss. */
function deniesLoss(what, note, aboutAWound) {
    // "wants his Quirk back", "hopes his wings are restored": they are not.
    const text = plainLetters(note).slice(0, 600).split(/;|\.\s+(?=\p{Lu})/u).filter(s => !/\b(?:wants?|wish(?:es)?|hop(?:es|ing)|misses|longs|dreams?|begs?|tr(?:ies|ying)|promised|might|will|someday|one day)\b/i.test(s)).join(';'), t = takenBack(what);
    if (t.whole.test(text)) return true;
    if (t.lost.test(text)) return false;
    if (t.unharmed.test(text) || t.spot.test(text) || (!aboutAWound && RE_HEALED.test(text))) return true;
    // Jaku and Gunga are one day; "was not at Kamino" says nothing of what came at Jaku.
    const day = s => s.toLowerCase().replace('gunga', 'jaku');
    return t.absent.some(re => { const at = PLACES_OF_IT.exec(re.exec(text)?.[0] ?? '')?.[0], there = PLACES_OF_IT.exec(what)?.[0]; return re.test(text) && (!at || !there || day(at) === day(there)); });
}
const RE_FACT_CHANGES = /\b(?:alive|dead|dies|died|killed|surviv\w*|sav(?:ed|es)|rescued|wound\w*|injur\w*|hurt|decayed|crippled|paraly[sz]ed|bedridden|coma|blind|lost|loses|lacks|without|still has|kept|keeps|never|no longer|not|already|early|awaken\w*|captur\w*|arrested|jailed|prison\w*|custody|free|escaped|retired|expelled|left|joined|joins|betray\w*|defected|switched|quirkless|master\w*|unlock\w*|percent)\b/i;

/**
 * One line per person: a later note replaces an earlier one, whichever of their names it was made under, and "back to
 * normal" takes it away. That something of canon's did not happen (`turn`) stands beside what was noted before: Gran
 * Torino, maimed at Kamino, is still maimed when Jaku did nothing to him. `died` is the period in which they were noted as dead, while
 * the notes after it are about the body or the mourning.
 * @param {ReturnType<typeof buildCharacterIndex>} index
 * @param {{name: string, text: string, era: string|null, at?: number, turn?: number}[]} notes Oldest first
 */
export function mergeChanges(index, notes) {
    const out = [];
    for (const note of notes ?? []) {
        const names = [note.name, ...note.name.split(/\s*\/\s*/)].map(norm).filter(Boolean);
        const keys = new Set(names);
        for (const n of names) for (const e of index?.byName.get(n) ?? []) for (const x of e.names) keys.add(norm(x));
        let turn = note.turn, died;
        if (turn === undefined) {
            for (let i = out.length - 1; i >= 0; i--) {
                const c = out[i];
                if (!names.some(n => c.keys.includes(n)) && !c.names.some(n => keys.has(n))) continue;
                // Someone held before a turning point stays there when more is noted about them.
                turn ??= c.turn;
                died ??= c.died;
                out.splice(i, 1);
            }
        }
        const dead = deathNoted(note.text, [...keys]);
        died = dead ? died ?? { era: note.era } : dead === null ? died : undefined;
        if (note.text) out.push({ turn, ...(died ? { died } : {}), ...(note.fits ? { fits: true } : {}), name: note.name, text: note.text, era: note.era, at: note.at ?? -1, given: note.given ?? [], names, keys: [...keys] });
    }
    return out;
}

/** The player's persona name as a name of the book: "Ochaco!", "“Ochaco”" and "Izuku - " are names people give personas. */
const personaName = name => norm(plainLetters(name).replace(/\([^)]*\)/g, ' ').replace(/[^\p{L}\p{N}' .-]/gu, ' ').replace(/\s+/g, ' ').replace(/^[\s.'-]+|[\s.'-]+$/g, ''));
const RE_OWN_CHARACTER = /^(?:an? |the player's |their |my )?(?:own|original|non-?canon|not (?:a |from )?canon|oc)\b/i;
const RE_AS_CANON = /^(?:exactly |just |same )?(?:as (?:he |she |they )?(?:is |are |was )?(?:in )?canon|canon(?: version)?|no differences?|nothing(?: is)? different|unchanged|the same)\b[^a-z]*$/i;
/**
 * "I play Izuku", "I'll be Deku but overpowered", "Name: Tsuyu Asui": a hint for the replies before the bot has answered.
 * A wrong guess costs one person canon's state for a reply, and the answer sets it right.
 */
const RE_PLAYS = /(?:(?:\b(?:i(?:['’]m| am)|im|i(?:['’]ll| will)? (?:play|be)|(?:i want to|let me|let['’]s) (?:play|be)|(?:role)?play(?:ing)? as|playing|rp(?:ing)? as|you are|my character is)|\{\{user\}\} (?:is|plays))\s+|(?<!(?:family|last|sur|clan|former|maiden)[\s-]?)\bname\b[\s*|:]{1,10})(?:as )?((?:[\p{L}][\p{L}'’.-]*\s*){1,3})/giu;
/** "My name is Kai Mori", "call me Kai". */
const RE_CALLED = /\b(?:my (?:character['’]s )?name(?: is|['’]s)|call me|i go by)\s+((?:[\p{L}][\p{L}'’.-]*\s*){1,3})/giu;
/** "I play Rin Asano, an original student…" and "I play Himiko Toga. Canon Character.", as the quick start writes it. */
function startOf(setup) {
    const text = plainLetters(setup), own = /(?:^|[.!?]\s+)I play (?:([^\n,.!?]{1,80}), )?an original\b/m.exec(text);
    if (own) return { own: true, name: own[1] ?? '' };
    const canon = /(?:^|[.!?]\s+)I play ([^\n!?]{2,80}?)\. Canon Character\b/m.exec(text);
    return canon ? { own: false, name: canon[1] } : null;
}
/** A persona with less than this behind the name says too little to hold canon's state back for. */
const PERSONA_MIN = 40;

export const isEverydayName = name => EVERYDAY_NAMES.has(norm(name));
/**
 * First names of canon's people that players also give to characters of their own. A persona called just "Kai" is
 * somebody new far more often than Kai Chisaki, whom players call Overhaul. The names players do use for a canon person
 * (Izuku, Ochaco, Mina, Nejire) are not in here: those count as that person until the bot has answered.
 */
const EVERYDAY_NAMES = new Set(['anna', 'bruce', 'bruno', 'dai', 'daigo', 'david', 'deborah', 'eddie', 'emi', 'en', 'fumiko', 'gil', 'hana', 'hari', 'haruhisa', 'hikage',
    'hiroshi', 'hisashi', 'jin', 'johnny', 'kai', 'kaoruko', 'karasu', 'ken', 'kodama', 'koga', 'koji', 'kojiro', 'koki', 'kota', 'kotaro', 'leviathan', 'makoto', 'mako', 'masaki',
    'masaru', 'mei', 'melissa', 'meryl', 'mick', 'mika', 'mirai', 'mitsuki', 'miyuki', 'mocha', 'moe', 'nana', 'nao', 'natsuo', 'nobu', 'pamela', 'rei', 'reiko', 'ryo', 'saito', 'satsuki',
    'seiji', 'sen', 'shinji', 'shino', 'sho', 'shoko', 'simon', 'star', 'suzuki', 'takuto', 'tomoko', 'toshie', 'tsubasa', 'tsuyoshi', 'yu', 'yui', 'yuka']);

const entriesUnder = (index, n) => [...(index.byName.get(n) ?? []), ...(index.localNames ?? []).filter(x => x.key === n).flatMap(x => index.byName.get(norm(x.to)) ?? [])];
const shortVowels = s => s.replace(/ou/g, 'o').replace(/uu|oo/g, x => x[0]);
/** Whether this word is the first name of somebody in the book. "Bakugo" is not, though the book writes "Bakugo Katsuki" as well. */
const isGivenName = (index, n) => entriesUnder(index, n).some(e => e.names.some((x, i) => {
    const w = norm(x).split(' ');
    if (w[0] !== n) return false;
    if (w.length === 1) return EVERYDAY_NAMES.has(n);
    if (x.includes('/') || index.turned?.has(norm(x))) return false;
    const other = shortVowels(`${w[1]} ${w[0]}`);
    return !(w.length === 2 && (shortVowels(e.titleLabel) === other || e.names.slice(0, i).some(y => shortVowels(norm(y)) === other)));
}));

/** What stands around a name without being part of it: "Mr. Aizawa", "Pro Hero Mirko", "young Izuku", "Midoriya-kun". */
const RE_TITLE = /^(?:(?:the|a|an)\s+)?(?:(?:(?:pro|number one|no\.? ?1|top|retired|former|student|teen|teenage|young|little|old|older|younger|adult|injured|wounded|unconscious|captive|masked)\s+)?(?:hero|villain|vigilante|teacher|sensei|principal|professor|prof\.?|doctor|dr\.?|detective|inspector|officer|commander|captain|nurse|agent|sir|lady)|young|little|teen|teenage|old|older|adult|injured|wounded|unconscious|captive)\s+/i;
const RE_HONORIFIC = /-(?:san|sama|kun|chan|sensei|senpai|dono|tan|shi)\b/gi;
/** Teachers and other grown-ups whom people call by their family name; "Mr. Todoroki" is a student's father. */
const RE_MISTER = /^(?:mr|mister|mrs|ms|miss)\.?\s+(?=(?:aizawa|yamada|kayama|yagi|sekijiro|kan|maijima|ishiyama|inui|tsukauchi|hakamada|takami|shuzenji|nezu|compress)(?![a-z]))/i;
/**
 * A name of the Cast line as the book has it, where the bot has written something around it: "Izuku "Deku" Midoriya",
 * "Aizawa-sensei", "Detective Tsukauchi", "Izuku Midoriya - injured". Empty for everybody the book does not know, for
 * "Ochaco's father", and for a first name many people have ("Dr. Hana").
 */
export function namesWithin(index, label) {
    index.within ??= new Map();
    if (!index.within.has(label)) index.within.set(label, readWithin(index, label));
    return index.within.get(label);
}
function readWithin(index, label) {
    const plain = plainLetters(label).replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/[*_~`]+/g, '').replace(/\s+/g, ' ').trim();
    if (!plain || /['’]s?\s/.test(plain)) return [];
    const nick = /["“]([^"“”]+)["”]/.exec(plain)?.[1], bare = plain.replace(/\s*["“][^"“”]*["”]\s*/g, ' ').split(/\s+[-–—:]+\s+|:\s+/)[0].trim();
    const known = s => { const n = norm(s); return n && index.byName.has(n) && !NOT_A_MENTION.has(n) ? s : null; };
    const forms = [bare, bare.replace(RE_HONORIFIC, '')];
    for (let s = forms[1], i = 0; i < 3; i++) { const less = s.replace(RE_MISTER, '').replace(RE_TITLE, ''); if (less === s) break; forms.push(s = less); }
    for (const s of forms) if (known(s) && (/\s/.test(s) || !EVERYDAY_NAMES.has(norm(s)))) return [s];
    // Two words of a name inside a longer label.
    const inside = findMentions(index, forms.at(-1), true).filter(n => /\s/.test(n));
    if (inside.length) return inside;
    return nick && known(nick) && !EVERYDAY_NAMES.has(norm(nick)) ? [nick] : [];
}

/** The turn with the names of its Cast line, and of the tracker's, as the book has them. */
export function castAsKnown(index, state) {
    if (!index?.byName) return state;
    const known = n => { const bare = String(n).replace(/\([^)]*\)/g, ' ').trim(); return index.byName.has(norm(n)) || bare.split(/\s*\/\s*/).some(x => index.byName.has(norm(x))); };
    const names = n => { const to = known(n) ? [] : namesWithin(index, n); return to.length ? to : [n]; };
    const list = L => (Array.isArray(L) ? L.flatMap(names) : L);
    if (![...(state.cast ?? []), ...(state.trackerPresent ?? []), ...(state.trackerSeen ?? [])].some(n => names(n)[0] !== n)) return state;
    return {
        ...state, cast: list(state.cast), trackerPresent: list(state.trackerPresent), trackerSeen: list(state.trackerSeen),
        castFull: Array.isArray(state.castFull) ? state.castFull.flatMap(x => { const to = names(x.name); return to[0] === x.name ? [x] : to.map(name => ({ ...x, name, full: `${name} ${/\([^)]*\)\s*$/.exec(x.full ?? '')?.[0] ?? ''}`.trim() })); }) : state.castFull,
    };
}

/** What stands beside a first name without being a family name: in front of it ("Masked Izuku"), or on either side ("Mirio Senpai", "Izuku Clone"). */
const RE_DESCRIBED = /^(?:young|little|old|older|younger|elder|adult|teen|teenage|child|baby|chibi|tiny|small|big|injured|wounded|hurt|bleeding|bandaged|unconscious|sleeping|dying|dead|drunk|sick|feverish|tired|exhausted|angry|crying|masked|disguised|hooded|captive|captured|possessed|controlled|brainwashed|corrupted|transformed|evil|dark|real|fake|other|poor|dear)$/;
const RE_NO_SURNAME = /^(?:senpai|sempai|sensei|san|kun|chan|sama|dono|tan|villain|vigilante|hero|pro|future|past|alternate|quirkless|clone|copy|double|ghost|spirit|vestige|illusion|puppet)$/;
/** Family names too common to make somebody a relative of canon's. */
const RE_COMMON_SURNAME = /^(?:sat(?:ou?)|suzuki|mori|tanaka|got(?:ou?)|kud(?:ou?)|sait(?:ou?)|takagi|sasaki|kan|ito|kimura)$/;
/** The entries of whoever has this family name: "midoriya" of Izuku and Inko. All of them are read once for a book, whichever view of it asks. */
const families = new WeakMap();
function familyOf(index, w) {
    if (!families.has(index.entries)) {
        const all = new Map();
        for (const e of index.entries) for (const n of e.names) { const x = norm(n).split(' '); if (x.length === 2) for (const part of x) (all.get(part) ?? all.set(part, new Set()).get(part)).add(e); }
        families.set(index.entries, new Map([...all].map(([part, list]) => [part, [...list]])));
    }
    return families.get(index.entries).get(w) ?? [];
}
const RE_RELATIVE = /\b(?:sisters?|brothers?|twins?|siblings?|cousins?|nieces?|nephews?|daughters?|sons?|stepsister|stepbrother)\b/i;
/**
 * Whether the player has told of somebody of their own by this first name: "his best friend Kai Mori", "a little sister called
 * Mina". Not "sister of Mina", "son of Izuku and Ochaco", nor "his brother Shoto" of a Todoroki: that is the one of canon.
 */
function isToldOf(index, state, first) {
    const text = plainLetters([state.persona?.name, state.persona?.text, state.setup].filter(Boolean).join(' \n ')), all = norm(text), n = escapeRegex(first);
    if (!new RegExp(`(?<![\\p{L}])${n}(?![\\p{L}])`, 'u').test(all)) return false;
    const theirs = (index.byName.get(first) ?? []).flatMap(e => e.names.map(norm)), lasts = theirs.filter(x => x.split(' ').length === 2 && x.includes(first)).flatMap(x => x.split(' ')).filter(x => x !== first);
    const isCanon = other => index.byName.has(`${first} ${other}`) || index.byName.has(`${other} ${first}`) || lasts.some(x => x.length >= 4 && other.startsWith(x.slice(0, 4)));
    // "Mina Sato": both with a capital, which the flag for small letters does not ask for.
    for (const m of text.matchAll(new RegExp(`(?<![\\p{L}])(${n})[ \\t]+([\\p{L}][\\p{L}'’-]+)`, 'giu'))) {
        const other = norm(m[2].replace(/['’]s$/, ''));
        if (/^\p{Lu}/u.test(m[1]) && /^\p{Lu}/u.test(m[2]) && !isCanon(other) && !isDescription(other, false) && !/^(?:and|is|was|has|who|the|but|or)$/.test(other)) return true;
    }
    if ([...new Set(theirs.concat(lasts))].some(x => x !== first && x.length >= 4 && new RegExp(`(?<![\\p{L}])${escapeRegex(x)}(?![\\p{L}])`, 'u').test(all))) return false;
    const name = new RegExp(`(?<![\\p{L}])${n}(?![\\p{L}])`, 'iu'), of = new RegExp(`${RE_RELATIVE.source}\\s+(?:of|to)\\s+[^.;!?\\n]{0,40}?${n}(?![\\p{L}])`, 'iu');
    return text.split(/[.;!?\n]+/).some(s => name.test(s) && (EVERYDAY_NAMES.has(first) || (RE_RELATIVE.test(s) && !of.test(s))));
}
/** Whether the word beside a first name only describes them: "Masked Izuku", "Mirio Senpai". */
const isDescription = (other, inFront) => (inFront && RE_DESCRIBED.test(other)) || RE_NO_SURNAME.test(other);
/**
 * Whether a first name with a family name that is not theirs is somebody of canon after all: the family name is that of somebody of
 * canon who is about ("Ochaco Midoriya" beside Izuku, "Eri Aizawa"). Not what the player has told of as somebody new, nor a
 * namesake in the player's own family: "Mina Bakugo" in the scenes of a Ren Bakugo is his sister.
 */
function isStillThem(index, state, first, other, near) {
    if (EVERYDAY_NAMES.has(first)) return false;
    const family = familyOf(index, other);
    if (!family.length || RE_COMMON_SURNAME.test(other)) return false;
    const told = norm(plainLetters([state.persona?.name, state.persona?.text, state.setup, ...(state.changes?.players ?? []).map(a => a.name)].filter(Boolean).join(' \n ')));
    if (told.includes(`${first} ${other}`) || told.includes(`${other} ${first}`) || isToldOf(index, state, first)) return false;
    const me = norm(state.persona?.name ?? '');
    if (me.split(' ').length > 1 && me.split(' ').includes(other) && !index.byName.has(me)) return false;
    // Somebody without a family name in the book gets one by being adopted.
    if (index.byName.get(first).every(e => e.names.every(n => norm(n).split(' ').length !== 2))) return true;
    return family.some(e => near.has(e));
}

/** Whether a text gives somebody this Quirk. A name of one word ("Tape", "Steel") counts only with "Quirk" or a bracket at it. */
const hasQuirk = (text, quirk) => !!quirk && (/[ -]/.test(quirk) ? text.toLowerCase().includes(quirk.toLowerCase())
    : new RegExp(`\\bQuirk(?:\\s+(?:is|called|named)|:|,)?\\s+["“]?${escapeRegex(quirk)}\\b|\\b${escapeRegex(quirk)}["”]?\\s+Quirk\\b|\\(${escapeRegex(quirk)}\\b`).test(text));

/** For how many replies the first name of somebody the story has made up goes on being theirs. */
const NAMESAKE_REPLIES = 60, NAMESAKE_NOW = 3;
/**
 * First names of canon's people that somebody the story has made up goes by. With "Kai Mori" in the Cast line, "Kai" in the
 * player's next message is he and not Kai Chisaki. Family names are left alone: "Bakugo" is Katsuki, whatever the bot has
 * called a sister of his. A name fewer people have ("Mina Sato") counts only while that person is about, and none does
 * once the one of canon has been in the scene since.
 * @param {ReturnType<typeof buildCharacterIndex>} index
 * @param {{cast?: string[], changes?: {replies?: {names: string[]}[]}}} state
 * @returns {string[]}
 */
export function namesakes(index, state) {
    const replies = state.changes?.replies ?? [], seen = new Map();
    const note = (names, ago) => { for (const n of names ?? []) if (!seen.has(n)) seen.set(n, ago); };
    note(state.cast, 0);
    for (let i = replies.length - 1, ago = 0; i >= 0 && ago < NAMESAKE_REPLIES; i--, ago++) note(replies[i].names, ago);
    const made = new Map(), theirs = new Map(), near = new Set(), lately = new Map(), described = [];
    const isThem = (entries, ago) => { for (const e of entries) for (const n of e.names) if (!/\s/.test(n)) theirs.set(norm(n), Math.min(ago, theirs.get(norm(n)) ?? Infinity)); };
    const entriesIn = label => [label, ...namesWithin(index, label)].flatMap(n => index.byName.get(norm(plainLetters(n).replace(/\([^)]*\)/g, ' '))) ?? []);
    for (const [label, ago] of seen) if (ago < NAMESAKE_NOW) for (const e of entriesIn(label)) near.add(e);
    for (const [label, ago] of seen) {
        const key = norm(plainLetters(label).replace(/\([^)]*\)/g, ' ').replace(RE_HONORIFIC, '').replace(/["“”*]/g, ' ')), words = key.split(' ').filter(Boolean);
        if (index.byName.has(key) || (words.length === 2 && index.byName.has(`${words[1]} ${words[0]}`))) {
            // Someone of canon, by their full name or one that is not such a first name.
            if (words.length > 1 || !EVERYDAY_NAMES.has(key)) isThem(index.byName.get(key) ?? index.byName.get([...words].reverse().join(' ')) ?? [], ago);
        } else if (words.length === 2 && /^\p{L}/u.test(words[0])) {
            // "Injured Izuku", "Young Toshinori", "Mirio Senpai": whose name it is, the names with nothing around them say (see below).
            const inside = namesWithin(index, label), only = inside.length === 1 ? norm(inside[0]) : '';
            if (inside.length) { described.push({ w: words.includes(only) ? only : '', ago, entries: inside.flatMap(n => index.byName.get(norm(n)) ?? []) }); continue; }
            for (const [w, other] of [words, [...words].reverse()]) {
                if (!index.byName.has(w) || NOT_A_MENTION.has(w) || !isGivenName(index, w)) continue;
                if (isDescription(other, other === words[0])) { described.push({ w, ago, entries: index.byName.get(w) }); continue; }
                if (isStillThem(index, state, w, other, near)) { isThem(index.byName.get(w), ago); continue; }
                // "Mei Hatsumei": hers, with a slip in it.
                if (index.byName.get(w).some(e => e.names.some(n => norm(n).split(' ').some(x => x !== w && x.length >= 4 && other.startsWith(x.slice(0, 4)))))) continue;
                lately.set(w, Math.min(ago, lately.get(w) ?? Infinity));
                if (ago < (EVERYDAY_NAMES.has(w) ? NAMESAKE_REPLIES : NAMESAKE_NOW)) made.set(w, Math.min(ago, made.get(w) ?? Infinity));
            }
        }
    }
    // "Injured Kai" after "Kai Mori", or with a Kai Mori in the persona, is he. Otherwise it is the one of canon.
    const firm = new Map(theirs);
    for (const { w, ago, entries } of described) {
        const own = w && isGivenName(index, w) && ((lately.get(w) ?? Infinity) < (firm.get(w) ?? Infinity) || (!lately.has(w) && !firm.has(w) && isToldOf(index, state, w)));
        if (!own) isThem(entries, ago);
        else if (ago < (EVERYDAY_NAMES.has(w) ? NAMESAKE_REPLIES : NAMESAKE_NOW)) made.set(w, Math.min(ago, made.get(w) ?? Infinity));
    }
    return [...made].filter(([w, ago]) => !((theirs.get(w) ?? Infinity) <= ago)).map(([w]) => w);
}

/**
 * The names under which the player's own character stands in the story and which a person of canon has too: "Kai" in the
 * Cast line is not Kai Chisaki when the player made Kai up. Settled by the bot's answer; before it, by what the player
 * has written.
 * @param {ReturnType<typeof buildCharacterIndex>} index
 * @param {{name: string, text: string}|null} persona
 * @param {string} setup
 * @param {boolean} own The bot has said that the player's character is their own
 * @param {string} [said] The bot's answer, where it gives no more than such a first name
 * @returns {string[]}
 */
function sharedNames(index, persona, setup, own, said = '') {
    const entriesOf = n => entriesUnder(index, n), isFirstName = n => isGivenName(index, n);
    const everything = norm([persona?.text, setup, said].filter(Boolean).join(' \n '));
    const says = n => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(n)}(?![\\p{L}\\p{N}])`, 'u').test(everything);
    // "Mei Hatsume" or "Hatsume" somewhere in the persona: the player means her. "Todoroki" alone does not mean Rei.
    const isMeant = n => {
        const theirs = new Set(entriesOf(n));
        return [...new Set([...theirs].flatMap(e => e.names.map(norm)))].some(x => x !== n && x.length >= 4 && (x.includes(' ') || entriesOf(x).every(e => theirs.has(e))) && says(x));
    };
    const out = new Set();
    const look = (phrase, isName) => {
        const words = personaName(phrase).split(' ').filter(Boolean);
        if (!words.length) return;
        // "Mei Hatsume", and "Mei Hatsume's little brother" as well: this is about her, and "Mei" stays hers.
        if (words.length > 1 && [words[1], words[1].replace(/'?s$/, '')].some(w => index.byName.has(`${words[0]} ${w}`))) return;
        const surname = isName ? words.length > 1 : /^\p{Lu}/u.test(String(phrase).trim().split(/\s+/)[1] ?? '');
        for (const n of isName ? new Set([words[0], words.at(-1)]) : [words[0]]) {
            if (!isFirstName(n)) continue;
            if (own ? isName || surname || EVERYDAY_NAMES.has(n) : EVERYDAY_NAMES.has(n) && (surname || !isMeant(n))) out.add(n);
        }
    };
    look(persona?.name ?? '', true);
    for (const source of [persona?.text, setup]) for (const re of [RE_PLAYS, RE_CALLED]) for (const m of plainLetters(source).matchAll(re)) look(m[1].split(/[.,;:!?\n]/)[0], false);
    look(plainLetters(persona?.text).trim().split(/[.,;:!?\n]/)[0].split(/\s+/).slice(0, 2).join(' '), false);
    return [...out];
}

/**
 * The index of a chat in which these first names are the player's own character: the people of canon who share them
 * are found by all their other names.
 * @param {ReturnType<typeof buildCharacterIndex>} index
 * @param {string[]} [names] See whoIsPlayed
 */
export function withoutNames(index, names) {
    if (!index?.byName || !names?.length) return index;
    const hidden = new Set(names);
    const key = [...hidden].sort().join('+');
    index.unnamed ??= new Map();
    if (index.unnamed.has(key)) return index.unnamed.get(key);
    const without = map => new Map([...map].filter(([n]) => !hidden.has(n)));
    const view = Object.assign(Object.create(index), { hidden, byName: without(index.byName), dossiers: without(index.dossiers), localNames: (index.localNames ?? []).filter(x => !hidden.has(x.key)), views: new Map(), within: new Map(), fullNames: undefined, peopleTable: undefined });
    if (index.unnamed.size >= VIEWS_KEPT) index.unnamed.clear();
    index.unnamed.set(key, view);
    return view;
}

/** What stands in for such a name where scenes are matched by their words: a word no scene has, like any made-up name. */
const NO_NAME = 'Playersowncharacter';

/**
 * The turn as the scenes are matched with it: a player's own Kai does not call up the scenes that Kai Chisaki is in.
 * @param {ReturnType<typeof buildCharacterIndex>} index As withoutNames gives it
 * @param {object} state See readState in core.js
 */
export function withoutSharedNames(index, state) {
    state = castAsKnown(index, state);
    if (!index?.hidden?.size) return state;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...index.hidden].map(escapeRegex).join('|')})(?![\\p{L}\\p{N}])`, 'giu');
    const word = s => norm(/^\s+([\p{L}'’-]+)/u.exec(s)?.[1] ?? '').replace(/s$/, '');
    // "Kai Chisaki" and "Chisaki Kai" stay who they are.
    const text = t => (typeof t === 'string' ? t.replace(re, (n, at) => {
        const after = word(t.slice(at + n.length, at + n.length + 40)), before = norm(/([\p{L}'’-]+)\s+$/u.exec(t.slice(Math.max(0, at - 40), at))?.[1] ?? '');
        const whole = [`${norm(n)} ${after}`, `${norm(n)} ${after}s`, `${before} ${norm(n)}`];
        return whole.some(x => index.byName.has(x)) ? n : NO_NAME;
    }) : t);
    return {
        ...state,
        ...Object.fromEntries(['userText', 'botText', 'prevBotText', 'recentText', 'beat', 'sceneTitle'].map(k => [k, text(state[k])])),
        cast: (state.cast ?? []).map(text),
        ...(Array.isArray(state.segments) ? { segments: state.segments.map(s => ({ ...s, text: text(s.text) })) } : {}),
    };
}

/**
 * Whom the player plays. Personas come in every form (a table, three sentences, nothing at all with the premise told
 * in the first message), so they are not taken apart here: the bot, which reads all of it anyway, says it once in its
 * routing comment. Until then the persona's name is the only clue.
 * @param {ReturnType<typeof buildCharacterIndex>} index
 * @param {{name: string, text: string, at: number, speaker?: string|null}[]} answers See parsePlayer in core.js, oldest first
 * @param {{name: string, text: string}|null} persona
 * @param {string} [setup] The player's first messages, where the premise is told when there is no persona
 * @returns {{kind: 'open'|'canon'|'custom'|'own', name: string|null, text: string, hold: boolean, names: string[], keys: Set<string>, shared: string[]}}
 *   `shared`: first names of canon's people that are the player's own character in this chat (see sharedNames)
 */
export function whoIsPlayed(index, answers, persona, setup = '') {
    const portraitOf = name => (index.byName.get(name) ?? []).some(e => e.kind === 'p');
    const known = name => { const n = personaName(name); return n && !NOT_A_MENTION.has(n) && portraitOf(n) ? n : null; };
    const person = (name, shown) => {
        const names = [name], keys = new Set(names);
        for (const e of index.byName.get(name) ?? []) for (const n of e.names) keys.add(norm(n));
        return { name: shown, names, keys };
    };
    const nobody = { name: null, names: [], keys: new Set() };
    const nameOnly = known(persona?.name);
    const label = n => { const e = (index.byName.get(n) ?? []).find(x => x.kind === 'p'); return e?.names.find(x => norm(x) === n) ?? n; };
    // An answer belongs to the persona it was given for: switching personas in the middle of a chat asks again.
    const mine = (answers ?? []).filter(a => !a.speaker || !persona?.name || a.speaker === persona.name).at(-1);
    // "Player: Kai (fire from the hands)" is no more than the name the player gave: whose it is, the persona has to say.
    const bare = mine && known(mine.name) && EVERYDAY_NAMES.has(personaName(mine.name)) && !RE_AS_CANON.test(mine.text) ? personaName(mine.name) : null;
    // "Player: Kai Mori (first-year, Quirk Ember Palm)" says as much as "own character": nobody the book knows.
    const isNew = !!mine && !inAnswer(mine).found && (!nameOnly || (EVERYDAY_NAMES.has(nameOnly) && personaName(mine.name).split(' ').length > 1) || isSomebodyNew(personaName(mine.name).split(' ')));
    const isOwn = !!mine && (RE_OWN_CHARACTER.test(mine.name) || RE_OWN_CHARACTER.test(mine.text) || isNew);
    const shared = mine && !isOwn && !bare ? [] : sharedNames(index, persona, setup, isOwn, bare ? mine.text : '');
    const byPersona = shared.includes(nameOnly) ? null : nameOnly;
    if (mine) return { ...(bare && shared.includes(bare) ? { kind: 'own', text: '', hold: false, ...nobody } : answered(mine)), shared: bare && !shared.includes(bare) ? [] : shared, said: `${mine.name}|${mine.text}` };
    // The quick start's own sentences, or the same in the player's words: they say it outright, whatever the persona is called.
    const told = startOf(setup);
    if (told?.own) return { kind: 'own', text: '', hold: false, ...nobody, shared: sharedNames(index, { name: told.name || (persona?.name ?? ''), text: persona?.text ?? '' }, setup, true) };
    const toldName = told && known(told.name);
    if (toldName) return { kind: 'open', text: '', hold: true, ...person(toldName, label(toldName)), shared: shared.filter(n => n !== toldName) };
    if (byPersona) return { kind: 'open', text: '', hold: String(persona?.text ?? '').trim().length >= PERSONA_MIN || setup.trim().length >= PERSONA_MIN * 2, ...person(byPersona, label(byPersona)), shared };
    for (const source of [persona?.text, setup]) for (const m of plainLetters(source).matchAll(RE_PLAYS)) {
        const words = m[1].trim().split(/\s+/);
        for (let n = words.length; n > 0; n--) {
            // "Name: Mina Sato", "Shota Aizawa's daughter": the first word alone is not who is meant.
            if (n < words.length && /^\p{Lu}/u.test(words[n])) continue;
            const found = known(words.slice(0, n).join(' '));
            // "I'm curious", "I am nine years old".
            if (found && (ALSO_A_WORD.has(found) || WORD_CLUES.has(found) || CAPITALS_ONLY.has(found)) && !/^\p{Lu}/u.test(words[0])) continue;
            if (found && !shared.includes(found)) return { kind: 'open', text: '', hold: true, ...person(found, label(found)), shared };
        }
    }
    // Whose name it is besides, for the question.
    const namesake = shared.length ? (index.byName.get(shared[0]) ?? []).flatMap(e => e.names).find(n => norm(n).startsWith(`${shared[0]} `) && !/[/()]/.test(n)) ?? null : null;
    return { kind: 'open', text: '', hold: false, ...nobody, shared, namesake };

    /**
     * A persona called just "Mina" whose text and the bot's answer both say "Mina Sato": nobody of the book. Not "Izuku Yagi, All
     * Might's son" or a Mina who is Pinky: what ties them to canon makes them the player's version of canon's person.
     */
    function isSomebodyNew(words) {
        if (words.length !== 2 || !words.includes(nameOnly) || !isGivenName(index, nameOnly)) return false;
        const other = words[0] === nameOnly ? words[1] : words[0], names = [`${nameOnly} ${other}`, `${other} ${nameOnly}`];
        if (names.some(n => index.byName.has(n)) || RE_NO_SURNAME.test(other) || RE_DESCRIBED.test(other)) return false;
        const text = plainLetters([persona?.text, setup, mine.name, mine.text].filter(Boolean).join(' \n ')), all = norm(text);
        const says = (n, t = all) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(n)}s?(?![\\p{L}\\p{N}])`, 'u').test(t);
        const own = norm(plainLetters([persona?.text, setup].filter(Boolean).join(' \n ')));
        if (!names.some(n => says(n, own))) return false;
        const theirs = index.byName.get(nameOnly) ?? [], lasts = theirs.flatMap(e => e.names.map(norm)).filter(n => n.split(' ').length === 2 && n.includes(nameOnly)).flatMap(n => n.split(' '));
        const isTheirs = new Set(theirs), anyOf = list => [...new Set(list)].sort((a, b) => b.length - a.length).map(escapeRegex).join('|') || '(?!)';
        // Canon's Quirk of that person ("Explosion Quirk", "Half-Cold Half-Hot"), One For All, or Izuku without one.
        if (theirs.some(e => hasQuirk(text, index.records?.quirks?.get(e.uid))) || (nameOnly === 'izuku' && /\bquirkless\b|\bfreckle/.test(all))) return false;
        if (/\bone for all\b|\bofa\b|\binstead of\b|\bversion of\b|\balternate (?:universe|version)\b/.test(all) || /\bAU\b/.test(text)) return false;
        // The family name of somebody else of canon: "Ochaco Midoriya", "Izuku Yagi". Not one that many people have.
        if (!RE_COMMON_SURNAME.test(other) && !/^(?:yamada|yoshida)$/.test(other) && familyOf(index, other).length) return false;
        // Somebody of that person's own family is theirs: "mother Inko".
        const family = lasts.filter(n => n !== nameOnly && !RE_COMMON_SURNAME.test(n)).flatMap(n => familyOf(index, n)).filter(e => !isTheirs.has(e)).flatMap(e => e.names.map(norm)).filter(n => n.length >= 3 && !lasts.includes(n));
        if (new RegExp(`\\b(?:mother|father|mom|mum|dad|parents?|sister|brother|siblings?|(?:son|daughter|child|kid) of)[\\s:,]+(?:(?:is|are|was|named|called|the)\\s+)*(?:${anyOf(family)})(?![\\p{L}\\p{N}])`, 'u').test(all)) return false;
        // Another of that person's names, unless it is that of somebody beside them: "rival of Dabi" is not Dabi, "known as Dabi" is.
        const names2 = [...theirs, ...familyOf(index, other)].flatMap(e => e.names.map(norm)).concat(lasts).filter(n => n.length >= 4 && n !== nameOnly && n !== other && !names.includes(n)), name = `(?:${anyOf(names2)})(?![\\p{L}\\p{N}])`;
        const beside = new RegExp(`\\b(?:(?:rivals?|sidekicks?|friends?|fans?|students?|pupils?|apprentices?|interns?|classmates?|room-?mates?|partners?|colleagues?|admirers?|enem(?:y|ies)|nemesis|neighbou?rs?)\\s+(?:of|with|to|for|and)|hates|hunts|hunting|admires|idoli[sz]es|looks up to|works (?:for|with|under)|trains (?:under|with)|(?:taught|trained|rescued|saved|mentored) by)\\s+(?:the\\s+)?(?:(?:pro|hero|villain|number|one|rabbit|famous)\\s+){0,3}${name}`, 'u');
        const same = new RegExp(`\\b(?:aka|alias|known as|called|codename|(?:hero|villain) name|secretly|really|actually|becomes?|became|is|was)[\\s:,]+(?:the\\s+)?${name}`, 'u');
        if (names2.some(n => says(n)) && (!beside.test(all) || same.test(all))) return false;
        return !findMentions(index, text, true).some(n => norm(n) !== nameOnly && new RegExp(`(?<![a-z])${escapeRegex(norm(n))}s?\\s+(?:[a-z-]+\\s+){0,2}(?:son|daughter|child|kid|clone|heir)\\b|\\b(?:son|daughter|child|kid|clone|heir|raised|adopted)\\s+(?:of|to|by)\\s+(?:[a-z-]+\\s+){0,2}${escapeRegex(norm(n))}`).test(all));
    }
    /** An answer with the name as much of it as the book knows: "Izuku Midoriya at 95 percent of One For All". `found` is whom it names. */
    function inAnswer(mine) {
        const words = mine.name.split(/\s+/);
        if (!known(mine.name)) for (let n = words.length - 1; n > 0; n--) {
            const lead = words.slice(0, n).join(' ');
            if (!known(lead) || /^[A-Z]/.test(words[n])) continue;
            mine = { name: lead, text: [words.slice(n).join(' '), mine.text].filter(Boolean).join(', ') };
            break;
        }
        return { ...mine, found: known(mine.name) ?? mine.name.split(/\s*\/\s*/).map(known).find(Boolean) ?? null };
    }
    function answered(answer) {
        const mine = inAnswer(answer);
        if (isNew || RE_OWN_CHARACTER.test(mine.name) || RE_OWN_CHARACTER.test(mine.text)) return { kind: 'own', text: '', hold: false, ...nobody };
        const named = mine.found ?? byPersona;
        if (!named) return { kind: 'own', text: '', hold: false, ...nobody };
        const who = person(named, known(mine.name) ? mine.name.trim() : label(named));
        if (RE_AS_CANON.test(mine.text)) return { kind: 'canon', text: '', hold: false, ...who };
        if (mine.text) return { kind: 'custom', text: mine.text, hold: true, ...who };
        return { kind: 'open', text: '', hold: true, ...who };
    }
}

/** Whom the player plays in this state of the chat. With the setting off the bot is not asked and its answers do not count. */
export function playerIn(index, state, cfg) {
    const who = whoIsPlayed(index, cfg.playerCharacter ? (state.changes?.players ?? []).filter(a => !(state.changes?.struck ?? []).includes(`${a.name}|${a.text}`)) : [], state.persona, state.setup);
    // Others the story has made up have first names of canon's people too (see namesakes); not the name of whom the player plays.
    const more = namesakes(index, state).filter(n => !who.shared.includes(n) && !who.names.includes(n) && !who.keys.has(n));
    return more.length ? { ...who, shared: [...who.shared, ...more] } : who;
}

/** The note on whom the player plays: the question, or the answer given back. */
export function formatPlayer(who) {
    if (!who || who.kind === 'own' || who.kind === 'canon') return '';
    const head = 'This is routing data for you, not story text: never show or mention it.';
    if (who.kind === 'custom') return [
        `[The player's own character. ${head}`,
        `The player plays ${who.name}, and not as canon has them. In this story: ${who.text}`,
        `This, the player's persona and what has been played win over every canon entry about ${who.name}, for their past and their future too. Those entries only fill in what is left open. Let what they can do work as said here, at the cost said here. Other people know of it only what this story has let them find out. Write no state code for ${who.name}.]`,
    ].join('\n');
    return [
        `[Whom the player plays. ${head}`,
        'Say it once, in this reply, as a Player field in the MHA_CURRENT comment, just before Cast. Go by everything the player has told you: their persona, their messages, the facts of this story.',
        '- A person of canon, just as canon has them at this point: Player: Canon Name (as in canon)',
        '- A person of canon who is different in any way: Player: Canon Name (what is different). In the brackets, in up to 80 words, only what the player has said and only where it is not as in canon: whose side they are on, their Quirk by name, what they can do with it and what it costs, body, past, who knows. The canon name goes in front even if they go by another. This is their starting point and needs no Changed field.',
        '- Someone the player made up: Player: own character',
        `Leave the field out only if the player has not said yet.${who.name ? ` It should be ${who.name}.` : who.namesake ? ` The name alone does not make them ${who.namesake}: unless the player says so, they are somebody new who shares a first name.` : ''} Play this reply by it already: where the player's own words about their character and an entry of canon differ, the player is right, above all on what they can do, what it costs them and who knows.]`,
    ].join('\n');
}

/** The note that asks for changes, and gives back those there are. */
export function formatChanges(changes, reached = [], early = [], asks = []) {
    const lines = [
        '[What this story has changed. This is routing data for you, not story text: never show or mention it.',
        'Canon is only where people start. What has been played wins over every portrait, state, scene and event of canon, and nothing has to bring anyone back to it.',
        'When your reply, or what the player has set up, takes someone off the course canon has for them now, add a Changed field to the MHA_CURRENT comment, just before Cast, for example: Changed: Hawks (both wings gone, cannot fly). That covers a lasting injury or loss, a death, a capture, a change of side, a power come early that has no code of its own below, and also one of canon\'s that did not happen. Say in under 40 words what is true of them now, not how it feels. Once is enough, it is kept for you. Write it again only when it changes, with everything that still holds, or as (back to normal) when nothing does. No field for what canon has happen to them anyway, for moods or for wounds that heal within days.',
    ];
    const known = [...changes.slice(-CHANGES_SHOWN).map(c => `- ${c.name}: ${c.text}${c.era ? ` (since ${c.era})` : ''}`), ...reached.map(x => `- ${x.label}: ${x.title}, earlier than in canon`)];
    if (known.length) lines.push('Changed so far. Whatever these rule out did not happen, in the past or later, even where an entry tells it:', ...known);
    if (early.length) lines.push('Not yet reached, and only if what is played brings it about, never because canon has it later. If it does, write the code for that person once, in that reply; it is kept, and after that their other code goes there again:', ...early.map(x => `- ${x.label}=${x.code} ${x.title}: ${x.when}`));
    if (asks.length) lines.push('To be answered in this reply. Canon has the following behind it by now, and each of these people was in your scenes when it was due or has been changed by this story. What the chat and the player\'s set-up show decides whether it happened in this story; if they show nothing about it, it happened. Play the reply by that answer, and write it once in the MHA_CURRENT comment, before Cast: Happened: Name (yes), or Happened: Name (no, what is true instead).', ...asks.map(x => `- ${x.label}: ${x.what}. Did it happen?`));
    return `${lines.join('\n')}]`;
}
const CHANGES_SHOWN = 30;
/** After this many replies with the person in them the question is dropped. */
const TURN_ASKED = 3;

/** Where a period stands in time: the years long before the story come before everything. */
const timeOf = era => (era ? (isPastPeriod(era) ? -1 : periodOf(era)) : null);

/** Which of a person's turning points each of the bot's answers is about: the first one still open before that reply. */
function settleTurns(turns, answers, known) {
    for (const a of answers) {
        const open = turns.filter(x => !x.said && x.period < (timeOf(a.era) ?? 99));
        const turn = (a.yes ? null : open.find(x => BY_ID.has(x.id) && noteSays(BY_ID.get(x.id), a.text))) ?? open.find(x => !known?.has(x.id)) ?? open[0];
        if (turn) turn.said = a;
    }
}
/** How a turning point that did not come is put where the bot has said no more than "no". */
const NOT_SO = 'it did not happen that ';
/** An answer given again in the next replies is the same answer. */
const sayOnce = list => list.filter((a, i) => !(i && a.yes === list[i - 1].yes && a.text === list[i - 1].text && a.at - list[i - 1].at < 4));

/**
 * Which what-ifs hold in this chat (see whatif.js), from the player's choices, their words and the bot's notes.
 * @param {ReturnType<typeof buildCharacterIndex>|null} index
 * @param {{changes?: any, facts?: string[], persona?: {name: string, text: string}|null, setup?: string}} state
 * @param {{branches?: string[], off?: string[]}} [prefs]
 * @returns {Map<string, string>} The ids that are on, each with where that comes from
 */
export function whatIfsNow(index, state, prefs = {}) {
    const said = { on: prefs.branches, off: prefs.off, declared: state.changes?.declared, declaredAt: state.changes?.declaredAt, facts: state.facts, persona: state.persona?.text, setup: state.setup, startsAt: timeOf((state.changes?.replies ?? []).find(r => r.era)?.era), now: timeOf(state.era) };
    if (!index?.byName) return activeWhatIfs(said);
    const bare = name => String(name).replace(/\s*\([^)]*\)/g, '').trim();
    const entriesOf = name => new Set([name, bare(name), ...bare(name).split(/\s*\/\s*/)].flatMap(n => index.byName.get(norm(n)) ?? []));
    const namesOf = new Map();
    const names = w => {
        if (!namesOf.has(w.id)) namesOf.set(w.id, new Set([...entriesOf(w.name)].flatMap(e => e.names.map(norm))));
        return namesOf.get(w.id);
    };
    const isAbout = (name, w) => new RegExp(`^(?:${w.who})$`, 'u').test(bare(name)) || names(w).has(norm(bare(name)));
    const struck = new Set(state.changes?.struck ?? []);
    said.isAbout = isAbout;
    said.notes = (state.changes?.notes ?? []).filter(n => !struck.has(`${n.name}|${n.text}`)).map(n => ({ name: n.name, text: n.text, at: n.at ?? 0, place: timeOf(n.era) }));
    said.stood = w => (state.changes?.replies ?? []).filter(r => (timeOf(r.era) ?? -1) > w.from && (r.there ?? []).some(n => names(w).has(norm(n)))).length;
    // Behind a bare "no" the list shows words of its own, and those are what is struck out.
    const isStruck = a => struck.has(`${a.name}|${a.text}`) || (!a.text && [...struck].some(s => s.startsWith(`${a.name}|${NOT_SO}`)));
    const all = sayOnce((state.changes?.answers ?? []).filter(a => a.yes || !isStruck(a)));
    if (!all.length) return activeWhatIfs(said);
    // What the rest of the chat says comes first: an answer is about a turning point that was still open.
    const known = activeWhatIfs(said);
    const answers = [];
    const people = [];
    for (const a of all) {
        const mine = entriesOf(a.name);
        const person = people.find(p => [...mine].some(e => p.entries.has(e))) ?? { entries: mine, answers: [] };
        if (!person.answers.length) people.push(person);
        person.answers.push(a);
    }
    for (const p of people) {
        const turns = [...new Map([...p.entries].flatMap(e => e.turns ?? []).map(x => [x.period, { ...x }])).values()].sort((a, b) => a.period - b.period);
        settleTurns(turns, p.answers, known);
        for (const x of turns) if (x.said && x.id) answers.push({ id: x.id, yes: x.said.yes, at: x.said.at ?? 0, name: bare(x.said.name) });
    }
    said.answers = answers.sort((a, b) => a.at - b.at);
    return activeWhatIfs(said);
}

/** How long after the years before the story a set of periods begins: the two older flashbacks, Vigilantes, the main story. */
function fromStart(index, mask) {
    const order = era => { const n = Number(/(\d+)$/.exec(era)?.[1] ?? 0); return era.startsWith('MHA-VIG-FB') ? n : era.startsWith('MHA-VIG') ? 100 + n : era.startsWith('MHA-FILM') ? 300 + n : 200 + n; };
    let best = Infinity;
    index.eras.forEach((era, i) => { if (has(mask, i) && !isPastPeriod(era)) best = Math.min(best, order(era)); });
    return best;
}

/** "Dr. Sato" and "Mrs. Sato" are not Rikido, the student, "Officer Goto" is not Muscular: hardly any surnames in Japan are more common. */
const RE_OTHER_SATO = /(?<![\p{L}\p{N}])(?:Dr|Doctor|Nurse|Officer|Detective|Inspector|Professor|Prof|Mr|Mister|Mrs|Ms|Miss)\.?\s+(?:Sat(?:ou?|ō)|Sasaki|Got(?:ou?|ō)|Suzuki|Sait(?:ou?|ō)|Kud(?:ou?|ō)|Takagi)(?![\p{L}\p{N}])/u;

/** Between a description, or a number, and the name it belongs to: "the pale, six-armed Nomu", but not "out of the dark a Nomu". */
const LITTLE_WORDS = "(?:an?|the|th(?:is|at|ese|ose)|its?|his|her|their|my|your|our|of|in|on|at|to|from|for|by|with|and|or|as|but|is|was|are|were|when|while|then|later|one|every|each|no)(?![a-z'-])";
/** What a mention of several, or of another one, looks like: "three Nomu", "the other High-Ends", "one of the Nomu"; not "for a second the Nomu". */
const RE_SEVERAL = (() => {
    const number = 'two|three|four|five|six|seven|eight|nine|ten|\\d+', these = '\\s+(?:the|these|those)';
    return new RegExp(`(?<![a-z])(?:(?:${number}|dozens?|rows?|horde|swarm|pack|group|lots|one|some|most|none|any|all|both)\\s+of(?:${these})?|(?:all|both)${these}|${number}|several|many|more|others?|another|second|third|every|each|both|all)(?:\\s+(?!${LITTLE_WORDS})[a-z-]+){0,2}\\s+$`, 'i');
})();
const calledLike = L => (L?.length ? new RegExp(`(?<![a-z])(?:${L.map(escapeRegex).join('|')})(?:[\\s,-]+(?!${LITTLE_WORDS})[a-z'-]+){0,2}[\\s-]+$`, 'i') : null);
/** Place words: any of them at the beginning of a word, short ones ("bar", "sea") only as the whole word; "Jaku + corridor" wants both. */
const placeLike = L => { const all = (L ?? []).map(x => x.split(' + ').map(p => (/^[A-Za-z]{1,4}$/.test(p) ? new RegExp(`(?<![A-Za-z])${p}s?(?![A-Za-z])`, 'i') : anyOf([p])))); return all.length ? { test: place => all.some(parts => parts.every(p => p.test(place))) } : null; };

/** "Noumu" is how many write "Nomu". Only used to find people, like withKinds; a player's own character of that name keeps it. */
const RE_NOUMU = /(?<![A-Za-z])(no)u(mus?)(?![A-Za-z])/gi;
function withNomu(state) {
    const fix = t => (typeof t === 'string' ? t.replace(RE_NOUMU, '$1$2') : t), list = L => (Array.isArray(L) ? L.map(fix) : L);
    const texts = ['userText', 'botText', 'prevBotText', 'recentText', 'beat'];
    if (fix(state.persona?.name) !== state.persona?.name || ![...texts.map(k => state[k]), ...(state.cast ?? []), ...(state.trackerPresent ?? [])].some(t => fix(t) !== t)) return state;
    return {
        ...state, askedText: state.askedText ?? state.userText, ...Object.fromEntries(texts.map(k => [k, fix(state[k])])), cast: list(state.cast), trackerPresent: list(state.trackerPresent),
        castFull: Array.isArray(state.castFull) ? state.castFull.map(x => ({ ...x, name: fix(x.name), full: fix(x.full) })) : state.castFull,
    };
}

/**
 * The turn with the creatures called by their own names. The bot writes "Nomu" for every one of them, and the book has a page for
 * each: the one at the U.S.J., the three in Hosu, the one with the saws at the camp. Which one is meant follows from the period,
 * from the place, and from what the sentence says about it; where nothing tells them apart, all that are there come. Only used
 * to find people, like withLocalNames.
 */
function withKinds(index, state, eraIdx) {
    const rules = (index.kinds ?? []).filter(k => has(k.mask, eraIdx));
    if (!rules.length) return state;
    const place = plainLetters(state.location ?? '');
    const persona = norm(state.persona?.name ?? '').split(' ');
    if (persona.some(w => index.kindNames.has(w))) return state; // A player's own "Nomu" is nobody of the book.
    // Who stands in the Cast line is there, wherever that is ("cast"). Who is only named in the text has to fit the place.
    const listed = new Set((state.cast ?? []).flatMap(x => plainLetters(String(x ?? '')).replace(/\([^)]*\)/g, ' ').match(index.kindWords) ?? []).map(w => kindIn(w)).filter(Boolean));
    const here = k => (k.place ? k.place.test(place) : !k.cast) && !k.notPlace?.test(place);
    const near = rules.filter(k => !k.from && !k.spoken && (here(k) || (k.cast && k.names.some(n => listed.has(n)))));
    // "Did you really face a Nomu?", far from any: the one everybody means, who is only spoken of.
    const spoken = rules.filter(k => k.spoken && !k.notPlace?.test(place));
    // "The Nomu from the U.S.J.", years later: named by where it came from, and only spoken of. In that very place it is no such sign.
    const past = rules.filter(k => k.from && !k.from.test(place));
    const shown = L => [...new Set(L.map(k => k.shown))];
    // A rule for this very place goes before one for the whole period.
    const usual = kind => { const all = near.filter(k => !k.only && k.names.includes(kind)), fits = all.filter(k => k.place && here(k)); return fits.length ? fits : all; };
    /** The kind a word names; null for a creature's own name ("Winged Hosu Nomu") and for "high-end" as an ordinary word. */
    function kindIn(word) {
        const key = norm(word), one = key.replace(/s$/, ''), kind = [key, one].find(n => index.kindNames.has(n));
        return !kind || (CAPITALS_ONLY.has(kind) && /(?:^|[\s-])[a-z]/.test(word)) ? null : kind;
    }
    const byOwnName = name => { const uids = new Set((index.byName.get(norm(name)) ?? []).map(e => e.uid)); return near.filter(k => uids.has(k.uid)); };
    /** Those told apart in the scene as it stands now: "the winged Nomu dives", and in the next sentence just "the Nomu". */
    const seen = new Set(), found = new Set();
    const choose = (kind, told, several) => {
        if (told.length && !several) return told;
        const all = usual(kind), known = [...seen].filter(k => k.names.includes(kind));
        if (several) return told.length ? told : [...all, ...known];
        // The white ones drop out of Hood's body: he is still there, and still "the Nomu".
        return !known.length ? all : known.every(k => k.beside) ? [...all, ...known] : known;
    };
    // While Kurogiri is there and no other of his kind is, "the Nomu" is himself (since the heroes know whose body he is).
    const people = [...(state.cast ?? []), ...(state.castFull ?? []).map(x => x.full ?? x.name)].map(x => plainLetters(String(x ?? '')));
    const himself = eraIdx >= (index.eraIndex?.get?.('MHA-17') ?? Infinity) && people.some(x => /Kurogiri|Shirakumo/.test(x)) && !people.some(x => !/Kurogiri|Shirakumo/.test(x) && (x.match(index.kindWords) ?? []).some(kindIn));
    const read = (text, change) => {
        if (!text) return text;
        const plain = plainLetters(text), ends = plain.replace(/U\.S\.J\.?|U\.A\.|Mr\.|Ms\.|Dr\.|Mt\./g, m => m.replace(/\./g, '_'));
        return plain.replace(index.kindWords, (word, at) => {
            const kind = kindIn(word);
            if (!kind) { if (!change) for (const k of byOwnName(word)) seen.add(k); return word; }
            const from = Math.max(...['.', '!', '?', '\n'].map(c => ends.lastIndexOf(c, at - 1))) + 1, end = ends.slice(at).search(/[.!?\n]/);
            const sentence = plain.slice(from, end < 0 ? undefined : at + end), before = plain.slice(Math.max(from, at - 60), at);
            const old = past.filter(k => k.names.includes(kind) && k.from.test(sentence));
            if (old.length) return change ? shown(old).join(' and ') : word;
            const several = RE_SEVERAL.test(before) || /s$/i.test(word) || /^\s*x ?\d/.test(plain.slice(at + word.length));
            const called = near.filter(k => k.names.includes(kind) && k.called?.test(before));
            // Of several, only what is said right after counts: "a second Nomu spreads its wings".
            const said = several ? plain.slice(at + word.length, end < 0 ? undefined : at + end) : sentence;
            const told = called.length ? called : near.filter(k => k.names.includes(kind) && k.look?.test(said));
            if (!change) { for (const k of several ? near.filter(k => k.names.includes(kind) && (called.includes(k) || k.look?.test(sentence))) : told) seen.add(k); return word; }
            if (himself && !told.length && !several) return word;
            const names = shown(choose(kind, told, several));
            for (const n of names) found.add(norm(n));
            return names.join(' and ') || shown(spoken.filter(k => k.names.includes(kind))).join(' and ') || word;
        });
    };
    // "Winged Nomu", "Nomu (four eyes)", "Three Nomu", "Nomu B"; not "Kurogiri (Nomu)", "Nomu Tanaka" or a name the book has.
    function label(full) {
        const plain = plainLetters(full), bare = plain.replace(/\([^)]*\)/g, ' '), hit = [...bare.matchAll(index.kindWords)].find(m => kindIn(m[0]));
        if (!hit || (index.byName.has(norm(plain)) && !index.kindNames.has(norm(plain)))) return null;
        const kind = kindIn(hit[0]), after = bare.slice(hit.index + hit[0].length), about = `${plain.slice(0, hit.index)} ${plain.slice(hit.index + hit[0].length)} `.replace(/[()]/g, ' ');
        const rules = near.filter(k => k.names.includes(kind)), own = (plain.match(/\(([^)]*)\)/)?.[1] ?? '').split(/[,;]/).flatMap(byOwnName);
        const told = own.length ? own : rules.filter(k => k.look?.test(about) || k.called?.test(about));
        // A capital word behind it is somebody's name.
        if (!told.length && /^-?[ ]*[A-Z]?[a-z]+/.test(after.trim()) && /^\s*-?\s*[A-Z][a-z]|^-[a-z]/.test(after)) return null;
        return { kind, told, several: /s$/i.test(hit[0]) || RE_SEVERAL.test(`${about} `) || /\d/.test(after) };
    }
    const kindOf = full => (/\//.test(full) ? null : label(full));
    /** The names of a list with their notes: "Nomu (winged), Nomu (four eyes)" are two, told apart by the brackets alone. */
    const whole = L => { const left = [...(state.castFull ?? [])]; return (L ?? []).map(name => { const i = left.findIndex(x => x?.name === name); return { name, full: i < 0 ? name : left.splice(i, 1)[0].full ?? name }; }); };
    /** The parts of "Kurogiri / Nomu"; a slash in a note ("Midnight (tired / wounded)") parts nobody. */
    const partsOf = full => (/\//.test(String(full).replace(/\([^)]*\)/g, '')) ? String(full).split('/') : [String(full ?? '')]);
    const cast = whole(state.cast).map(x => x.full);
    for (const x of cast) for (const part of partsOf(x)) for (const k of label(part)?.told ?? byOwnName(part)) seen.add(k);
    // "Winged Nomu, Nomu": the second one is not the winged one again.
    const plainToo = seen.size > 0 && cast.some(x => { const l = partsOf(x).length === 1 && label(x); return l && !l.told.length; });
    for (const t of [state.beat, state.botText, state.userText]) read(t, false);
    if (!seen.size) read(state.prevBotText, false);
    /** What a Cast entry becomes; null for everybody who is no Nomu, whose entry stays as it is. */
    const names = full => {
        const to = partsOf(full).map(part => { const l = label(part); return l ? shown(choose(l.kind, l.told, l.several || (plainToo && !l.told.length))) : null; });
        if (!to.some(x => x?.length)) return null;
        for (const n of to.flatMap(x => x ?? [])) found.add(norm(n));
        return to.length === 1 ? to[0] : [to.map((x, i) => (x?.length ? x.join(' / ') : partsOf(full)[i].trim())).join(' / ')];
    };
    const list = L => (Array.isArray(L) ? [...new Set(whole(L).flatMap(x => names(x.full) ?? [x.name]))] : L);
    const noteOf = full => /\([^)]*\)\s*$/.exec(String(full ?? ''))?.[0] ?? '';
    const text = t => read(t, true);
    return {
        ...state,
        askedText: state.askedText ?? state.userText,
        cast: list(state.cast), trackerPresent: list(state.trackerPresent),
        castFull: Array.isArray(state.castFull) ? state.castFull.flatMap(x => names(x?.full ?? x?.name)?.map(name => ({ ...x, name, full: `${name} ${noteOf(x.full)}`.trim() })) ?? [x]) : state.castFull,
        userText: text(state.userText), botText: text(state.botText), prevBotText: text(state.prevBotText), recentText: text(state.recentText), beat: text(state.beat),
        kindsHere: found,
    };
}

/**
 * The turn with its short names written out. In the fourth film "Anna" is Anna Scervino and "Dark Might" is Valdo
 * Gollini; in any other period the same words are somebody else or nobody. Only used to find people.
 */
function withLocalNames(index, state, eraIdx) {
    const here = (index.localNames ?? []).filter(x => has(x.mask, eraIdx));
    if (!here.length && ![state.userText, state.botText, state.prevBotText, state.recentText, state.beat, ...(state.cast ?? [])].some(t => /[’‘]/.test(t ?? '') || RE_OTHER_SATO.test(t ?? ''))) return state;
    // One name can stand for two people ("the Serpenters").
    const meant = new Map();
    for (const x of here) {
        if (!meant.has(x.key)) meant.set(x.key, { res: [], to: [] });
        const m = meant.get(x.key);
        m.res.push(x.re);
        if (!m.to.includes(x.to)) m.to.push(x.to);
    }
    // The longest first, so that "Koichi's mother" is read before "Koichi".
    const inOrder = [...meant].sort((a, b) => b[0].length - a[0].length).map(([, m]) => m);
    const text = t => (t ? inOrder.reduce((s, x) => x.res.reduce((r, re) => r.replace(re, () => x.to.join(' and ')), s), t.replace(/[’‘](?!s\b)/g, "'").replace(new RegExp(RE_OTHER_SATO, 'g'), 'somebody')) : t);
    const all = n => (RE_OTHER_SATO.test(n ?? '') ? [] : meant.get(norm(n))?.to ?? [n]);
    const list = L => (Array.isArray(L) ? L.flatMap(all) : L);
    return {
        ...state,
        cast: list(state.cast),
        castFull: Array.isArray(state.castFull) ? state.castFull.flatMap(x => all(x.name).map(name => ({ ...x, name }))) : state.castFull,
        trackerPresent: list(state.trackerPresent),
        dossierRequests: list(state.dossierRequests),
        assignments: Array.isArray(state.assignments) ? state.assignments.map(a => ({ ...a, names: list(a.names) })) : state.assignments,
        earlierCodes: Array.isArray(state.earlierCodes) ? state.earlierCodes.map(a => ({ ...a, names: list(a.names) })) : state.earlierCodes,
        userText: text(state.userText),
        botText: text(state.botText),
        prevBotText: text(state.prevBotText),
        recentText: text(state.recentText),
        beat: text(state.beat),
    };
}

function nearestEra(mask, eraIdx, total) {
    let best = Infinity;
    for (let i = 0; i < total; i++) if (has(mask, i)) best = Math.min(best, Math.abs(i - eraIdx));
    return best;
}

/** What may stand behind a name without being a family name. */
const RE_TITLE_WORD = /^(?:sensei|senpai|san|kun|chan|sama|hero|jr\.?|sr\.?|nomu|ii|iii)$/i;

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
    // Asked for from the first reply on, when what the player has set up is all there is.
    const who = playerIn(index, state, cfg);
    const played = cfg.playerCharacter ? who : null;
    index = withoutNames(index, who.shared);
    result.player = played ? { kind: played.kind, name: played.name, text: played.text, said: played.said ?? null } : null;
    result.playerText = formatPlayer(played);
    // Without a known era the book keeps its own keys, so setup pages and start commands behave as before.
    if (eraIdx === undefined) return result;
    state = castAsKnown(index, withLocalNames(index, withKinds(index, withNomu(state), eraIdx), eraIdx));
    const longAgo = isPastPeriod(state.era);
    // What-ifs that hold in this story and that the book has pages for (see whatif.js).
    const whatIfs = state.whatIfs instanceof Map ? state.whatIfs : new Map();
    index = characterView(index, new Set(whatIfs.keys()));
    const fits = id => !!id && whatIfs.has(id) && !!index.whatIfs?.has(id);

    const picked = new Map();
    const pick = (entry, person, reason) => {
        if (!picked.has(entry.uid)) picked.set(entry.uid, { uid: entry.uid, title: entry.comment, chars: entry.chars, person, reason, kind: entry.kind });
    };
    /** Whether an entry answers to a name in this period (see "name_eras"). */
    const goesBy = (e, key) => { const m = e.limits?.get(key); return m === undefined || has(m, eraIdx); };
    const namesNow = e => (e.limits ? e.names.filter(n => goesBy(e, norm(n))) : e.names);
    const entriesFor = names => {
        const set = new Set();
        for (const n of names) for (const e of index.byName.get(norm(n)) ?? []) if (goesBy(e, norm(n))) set.add(e);
        return [...set];
    };

    // ---- who is in the scene -----------------------------------------------------------------------------------
    /** @type {{label: string, names: string[], source: string, code: string|null}[]} */
    const present = [];
    const claimed = new Set();
    // A bracket behind a name is a note ("on the phone") unless the book knows the person by it ("Victor (U.S.J.)").
    const namesIn = label => {
        const whole = [String(label), ...(state.castFull ?? []).filter(x => x.name === label).map(x => x.full)];
        const known = whole.find(x => x.includes('(') && index.byName.has(norm(x)));
        if (known) return [known.trim()];
        return String(label).replace(/\([^)]*\)/g, ' ').split(/\s*\/\s*/).map(x => x.trim()).filter(Boolean);
    };
    /** "Yui=YK08" while the Cast line has a Yui Tanabe: the code was meant for her, and she is nobody of the book. */
    const isNamesake = (name, aliases) => !/\s/.test(String(name).trim()) && (state.cast ?? []).some(label => {
        const words = String(label).trim().split(/\s+/);
        return words.length === 2 && norm(words[0]) === norm(name) && /^\p{Lu}/u.test(words[1]) && !RE_TITLE_WORD.test(words[1]) && !aliases.has(norm(label)) && !entriesFor([label]).length
            && ![...aliases].some(a => a.split(' ').includes(norm(words[1])));
    });
    const addPerson = (label, source) => {
        let names = namesIn(label);
        // "Aizawa-sensei" from a list that has not been gone through yet.
        if (names.length && !entriesFor(names).length) { const inside = namesWithin(index, label); if (inside.length) names = [inside[0]]; }
        if (!names.length || names.some(n => claimed.has(norm(n)))) return;
        // Claim every spelling this person goes by, so "Tomura" later is not taken for someone new.
        const aliases = new Set(names.map(norm));
        for (const e of entriesFor(names)) for (const n of namesNow(e)) aliases.add(norm(n));
        for (const a of aliases) claimed.add(a);
        const code = [...(state.assignments ?? []), ...(state.earlierCodes ?? [])].find(a => a.names.some(x => aliases.has(norm(x)) && !isNamesake(x, aliases)))?.code ?? null;
        present.push({ label: names.join(' / '), names, source, code, aliases });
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
        const asked = [...(state.dossierRequests ?? []), ...findDossierRequests(index, state.askedText ?? state.userText ?? '')];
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

    // Who is about already: in the Cast line, tracked by a code, or the villain of the film being played.
    const about = new Set([...(state.cast ?? []), ...(state.assignments ?? []).flatMap(a => a.names)].map(norm));
    if (state.era === NINES_FILM || NINES_PEOPLE.test(`${state.userText ?? ''}\n${state.botText ?? ''}`)) about.add('nine');
    for (const name of state.cast ?? []) addPerson(name, 'in the Cast line');
    if (cfg.namedCountsAsPresent) for (const name of findMentions(index, state.userText ?? '', about, lastAsked(state.botText), true)) addPerson(name, 'named in your message');
    // The bot keeps state codes for people it is tracking. A tracked person who also appears in its latest
    // reply is in the scene even when the Cast line (kept short by the card) leaves them out.
    const inLatestReply = new Set(findMentions(index, state.botText ?? '', about).map(norm));
    for (const a of state.assignments ?? []) {
        const aliases = new Set(a.names.map(norm));
        for (const e of entriesFor(a.names)) for (const n of namesNow(e)) aliases.add(norm(n));
        if ([...aliases].some(n => inLatestReply.has(n)) && !a.names.every(n => isNamesake(n, aliases))) addPerson(a.names.join(' / '), 'tracked by the bot and in its latest reply');
    }
    // Someone on the phone or in a chat is talking in the scene. The bot lists them in Cast in one reply and leaves
    // them out of the next, and the player answering a text rarely writes the name.
    result.contacts = cfg.contactsPresent ? findContacts(index, state.botText ?? '') : [];
    // The reply that only shows "Delivered" under the player's text does not say whose thread is open. While the
    // player goes on writing, it is still the one from the reply before.
    if (cfg.contactsPresent && !result.contacts.length && RE_CONTACT_CUE.test(state.botText ?? '') && RE_PLAYER_WRITES.test(state.userText ?? '')) {
        result.contacts = findContacts(index, state.prevBotText ?? '').slice(0, 1);
    }
    for (const name of result.contacts) addPerson(name, 'on the phone or in messages');
    // A scene tracker lists everyone physically there, where the Cast line stops at about six. They come after the
    // people above, so a limit on people per turn keeps the Cast first.
    if (cfg.trackerPresence) for (const name of state.trackerPresent ?? []) addPerson(name, 'placed in the scene by the tracker');
    // Somebody inside the walls, in the dark or behind a door is seldom in either, though the reply is a quarrel with them.
    if (cfg.contactsPresent) for (const name of findHidden(index, state.botText ?? '', state.beat)) addPerson(name, 'spoken to in the latest reply');
    // Many bots list only the others. Whom the player plays is there all the same, except in a scene of long ago.
    if (played?.said && played.names.length && !(longAgo && (state.changes?.replies ?? []).some(x => x.era && !isPastPeriod(x.era)))) addPerson(played.names[0], 'whom you play');
    // Creatures never go in the Cast line or the tracker, which the bot keeps for people: the High-Ends fought
    // through twenty replies in the Jaku laboratory without once being listed. One named in the latest reply, or
    // in the HUD's Scene line, is in the scene.
    if (cfg.creaturesPresent && index.creatureNames?.size) {
        const creature = name => index.creatureNames.has(norm(name)) || state.kindsHere?.has(norm(name));
        for (const name of findMentions(index, state.botText ?? '', about)) if (creature(name)) addPerson(name, 'a creature named in the latest reply');
        for (const name of findSceneLineMentions(index, state.beat)) if (creature(name)) addPerson(name, 'a creature named in the Scene line');
    }

    // ---- a stand-in state -----------------------------------------------------------------------------------------
    // A state loads when the bot writes a code for the person or the book has a default for the era. For the
    // second row of a scene neither tends to happen, and they are left with a portrait and no state. Such a
    // person gets the state they were in when the period opened: of the states that began in an earlier period
    // and still apply, the most recent, and of those the first in the book's order.
    //   - Never one that begins in the current period: the first of those is often its outcome (Re-Destro
    //     "after the loss of both legs" at the start of MHA-16).
    //   - Never one older than STAND_IN_AGE periods, or STAND_IN_AGE_MOMENT for a state that is a moment.
    //   - None for someone canon has gone by now (their latest state is one of GONE_STATE): if they are in the
    //     scene, the story has left canon for them. None for someone the player's facts name, for the same reason.
    // The state menu marks it "(now, by default)", so the bot keeps or replaces it, and from then on it is the
    // bot's own code.
    const nowPeriod = /^MHA-\d\d$/.test(String(state.era)) ? periodOf(state.era) : null;
    const factsText = cfg.standInStates || cfg.bookStarts ? factText((state.facts ?? []).join('\n')) : '';
    /** The player's facts for the story name this person. */
    const inFacts = (person, text = factsText) => !!text && [...person.aliases].some(a => a.length >= 3 && new RegExp(`(?<![a-z0-9])${escapeRegex(a)}(?![a-z0-9])`).test(text));
    const speaker = [state.persona?.name, String(state.persona?.name ?? '').split(' ')[0]].map(n => norm(n ?? '')).filter(Boolean);
    /** Where a part of a fact names them: not "Midoriya" in "Inko Midoriya" or "Akira Midoriya", who are others. */
    const namedAt = (person, part) => [...person.aliases].filter(a => a.length >= 3).flatMap(a => [...part.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(a)}(?![\\p{L}\\p{N}])`, 'giu'))].filter(m => {
        const before = /(\p{Lu}[\p{L}'’-]*)\s+$/u.exec(part.slice(0, m.index));
        if (!before) return true;
        const w = norm(before[1]);
        return person.aliases.has(w) || person.aliases.has(`${w} ${a}`) || (!index.byName.has(`${w} ${a}`) && !speaker.includes(w) && (OPENS_A_FACT.has(w) || (before.index === 0 && NOT_A_MENTION.has(w))));
    }).map(m => ({ at: m.index, end: m.index + m[0].length })));
    const factParts = line => plainLetters(line).replace(/[’']s\b/g, '').split(/(?<!\b(?:Mr|Mrs|Ms|Dr|Mt|St|Prof))[.;!?]+(?:\s+|$)|,\s+(?:and|but|while|so)\s+/).filter(x => x && !RE_JUST_KNOWS.test(x));
    /** A fact is about them: more than who knows, trusts or has met whom, and more than everyday life. */
    const factsAbout = person => (state.facts ?? []).some(line => factParts(line).some(part => namedAt(person, part).length && !isEveryday(person, part)));
    /** A part of a fact says that something about this person is not as canon has it. */
    const factTurns = (person, line) => factParts(line).some(part => partTurns(person, part));
    const partTurns = (person, whole) => {
        const first = RE_OF_THE_PLAYER_FIRST.exec(whole)?.[0];
        if (first && !namedAt(person, first).length) whole = whole.slice(first.length);
        const aside = RE_OF_THE_PLAYER.exec(whole), part = (aside && namedAt(person, whole.slice(0, aside.index)).length ? `${whole.slice(0, aside.index)}${/^because/.test(aside[0]) ? '' : '~'}` : whole).replace(RE_TO_THE_PLAYER, ' ');
        if (!RE_FACT_CHANGES.test(part)) return false;
        const hits = namedAt(person, part);
        if (!hits.length) return false;
        if (RE_FACT_CHANGES.test(part.replace(RE_LOOSE, ' '))) return true;
        // A small word ("not", "left", "early") counts for the one it is said of, their name in front of it and nobody else between,
        // and only where it says what has become of them (see FATE).
        return [...part.matchAll(RE_LOOSE)].some(m => hits.some(h => { const between = part.slice(h.end, m.index); return h.end <= m.index && !/\b(?:I|my|me|and|who|that)\b|\p{Lu}/u.test(between) && between.trim().split(/\s+/).length <= 4 && isFate(between, part.slice(m.index)); }));
    };
    /** Everyday life with the player: "saved my life", "never smiles at me", "is my adoptive father". Canon goes on as it was. */
    const isEveryday = (person, part) => {
        const hits = namedAt(person, part), behind = part.slice(Math.min(...hits.map(h => h.end)));
        if (partTurns(person, part) || RE_OFF_COURSE.test(behind)) return false;
        return RE_KIN_OR_FRIEND.test(behind) || [...behind.matchAll(RE_LOOSE)].some(m => { const between = behind.slice(0, m.index); return !/\b(?:and|who|that)\b|\p{Lu}/u.test(between) && between.trim().split(/\s+/).length <= 4; });
    };
    // ---- what this story has changed ------------------------------------------------------------------------------
    // A flashback shows people as they were: a note made in a later period says nothing about an earlier one.
    const placeInTime = timeOf;
    const nowPlace = placeInTime(state.era);
    const begunBy = era => { const at = placeInTime(era); return at === null || nowPlace === null || at <= nowPlace; };
    // Turning points. What canon does to somebody for good (a leg lost, a death, a Quirk gone) is taken for granted by
    // everything the book has on them for later. When the player was there and it went otherwise, those pages would
    // tell the bot that it happened all the same, and a small model believes the page over the chat. So where the
    // person was in the player's scenes in that period, the bot is asked once whether it happened. Until it has
    // answered, and for good when the answer is no, the person stays as the book has them before the turn.
    const replies = cfg.storyChanges ? (state.changes?.replies ?? []).filter(x => begunBy(x.era)).map(x => ({ place: placeInTime(x.era), names: new Set(x.names.map(norm)) })) : [];
    const answers = cfg.storyChanges ? (state.changes?.answers ?? []).filter(x => begunBy(x.era)) : [];
    const aliasesOf = names => { const out = new Set(names.map(norm)); for (const e of entriesFor(names)) for (const n of namesNow(e)) out.add(norm(n)); return out; };
    const nameHits = (aliases, name) => aliases.has(norm(name)) || aliases.has(norm(String(name).replace(/\s*\([^)]*\)/g, '')));
    const turnsOf = (names, aliases) => {
        const all = entriesFor(names);
        const turns = [...new Map(all.flatMap(e => e.turns ?? []).map(x => [x.period, { ...x }])).values()].filter(x => nowPlace !== null && x.period < nowPlace).sort((a, b) => a.period - b.period);
        if (!turns.length) return [];
        const mine = sayOnce(answers.filter(a => nameHits(aliases, a.name)));
        const states = all.filter(e => e.kind === 's' && e.code);
        const firstOf = e => { for (let p = 0; p <= 24; p++) { const i = index.periodEra?.get(p); if (i !== undefined && has(e.usable ?? 0n, i)) return p; } return null; };
        const given = (state.changes?.codes ?? []).filter(c => c.names.some(n => nameHits(aliases, n)));
        settleTurns(turns, mine, whatIfs);
        return turns.map(x => {
            const since = replies.filter(y => y.place !== null && y.place > x.period && [...y.names].some(n => aliases.has(n))).length;
            // A state from after the turn, or the moment itself, that the bot has already given them settles it.
            const coded = given.some(c => x.codes.includes(c.code) || states.some(e => e.code === c.code && (firstOf(e) ?? -1) > x.period));
            return { ...x, what: askedAs(x.what, whatIfs), said: undefined, answer: x.said ?? null, met: replies.some(y => y.place === x.period && [...y.names].some(n => aliases.has(n))), since, coded };
        });
    };
    const denied = [];
    for (const name of new Set(answers.filter(a => !a.yes).map(a => a.name))) {
        const names = namesIn(name);
        const aliases = aliasesOf(names);
        for (const x of turnsOf(names, aliases)) if (x.answer && !x.answer.yes && !denied.some(d => d.turn === x.period && aliases.has(norm(d.name)))) denied.push({ name: x.answer.name, text: x.answer.text || `${NOT_SO}${x.what}`, era: x.answer.era, at: x.answer.at, turn: x.period, given: [], ...(fits(x.id) ? { fits: true } : {}) });
    }
    const changes = cfg.storyChanges ? mergeChanges(index, [...denied, ...(state.changes?.notes ?? []).filter(n => begunBy(n.era))].filter(n => !(state.changes?.struck ?? []).includes(`${n.name}|${n.text}`)).sort((a, b) => (a.at ?? 0) - (b.at ?? 0))) : [];
    const asks = [];
    // A family name is shared, so one of the two has to be the very name the other was called by.
    // The what-ifs that are about this person: the pages say already what those change, so a note that says no more than
    // that takes nobody off course.
    const ownWhatIfs = person => (whatIfs.size ? new Set([...entriesFor(person.names).flatMap(e => e.turns ?? []).map(x => x.id), ...[...whatIfs.keys()].filter(id => BY_ID.has(id) && person.aliases.has(norm(BY_ID.get(id).name)))].filter(fits)) : new Set());
    const changeOf = (person, ids) => {
        const all = changes.filter(c => c.names.some(n => person.aliases.has(n)) || person.names.some(n => c.keys.includes(norm(n)))).filter(c => !(ids.size && coveredBy(ids, c.text, c.fits)));
        return all.length ? { at: Math.max(...all.map(c => c.at ?? -1)), given: all.flatMap(c => c.given), turn: all.find(c => c.turn !== undefined)?.turn } : undefined;
    };
    /** What the bot has noted about this person since they were last back to normal, oldest first. */
    const notesOn = (person, ids) => {
        const all = (state.changes?.notes ?? []).filter(n => begunBy(n.era) && nameHits(person.aliases, n.name) && !(state.changes?.struck ?? []).includes(`${n.name}|${n.text}`));
        return all.slice(all.findLastIndex(n => !n.text) + 1).filter(n => !(ids.size && coveredBy(ids, n.text, n.fits)));
    };
    /** Words that are somebody's name in a note: the player's, and those of the Cast. */
    const nameWords = new Set([state.persona?.name, ...(state.cast ?? []), ...(state.changes?.replies ?? []).slice(-NAMESAKE_REPLIES).flatMap(x => x.names ?? [])].flatMap(n => norm(n ?? '').split(' ')).filter(Boolean));
    /** "engaged to Ren", "new haircut": nothing but words of everyday life and names (see SMALL_WORDS). They are where canon has them. */
    const isSmallNote = text => {
        if (RE_NO_NAME.test(text)) return false;
        let small = false;
        const rest = text.replace(RE_SMALL_PHRASE, () => { small = true; return ' '; });
        for (const m of rest.matchAll(/\p{L}[\p{L}'’-]*/gu)) {
            const w = m[0].toLowerCase();
            if (SMALL_WORDS.has(w)) { small = true; continue; }
            if (SMALL_FILLERS.has(w)) continue;
            // A capital is a name, except where a sentence begins: "Ren's roommate", but not "Abroad with his wife".
            if (!/^\p{Lu}/u.test(m[0]) || !(/['’]s$/.test(m[0]) || nameWords.has(norm(m[0])) || /[\p{L}'’]\s+$/u.test(rest.slice(0, m.index)))) return false;
        }
        return small;
    };
    /** The notes that still count, each with whether it is small: a wound that they have recovered from since does not. */
    const standing = notes => notes.map((n, i) => {
        const wound = m => RE_FRESH_WOUND.test(m.text) && !RE_NO_NAME.test(m.text), over = RE_WELL_AGAIN.test(n.text) && notes.slice(0, i).some(wound);
        return { ...n, over, small: over || isSmallNote(n.text), past: wound(n) && notes.slice(i + 1).some(m => RE_WELL_AGAIN.test(m.text)) };
    }).filter(n => !n.past);
    /**
     * Whether the notes leave it open that this turning point came. One from before it or from its own period does, unless it is small
     * (the leg was saved at Jaku). One made later does when it takes the loss back; "engaged to Ren", two periods on, does not give
     * Aizawa his leg back. Whom canon has dead or in prison by then, every later note shows alive and about, but for those on the grave or the cell.
     */
    const reopens = (x, notes, aliases) => notes.some(n => {
        const at = placeInTime(n.era);
        if (at === null || at <= x.period) return !n.small;
        if (x.dead) return !saysDead(n.text, aliases) && !RE_LAID_TO_REST.test(n.text);
        if (RE_CUSTODY.test(x.what) && !RE_FOUND_OUT.test(x.what)) return !RE_IN_CUSTODY.test(n.text) || RE_OUT_OF_IT.test(n.text);
        return deniesLoss(x.what, n.text, n.over);
    });
    /** The first message in which the bot gave this person this code. */
    const firstGiven = (person, code) => Math.min(Infinity, ...(state.changes?.codes ?? []).filter(c => c.code === code && c.names.some(n => person.aliases.has(norm(n)))).map(c => c.first ?? Infinity));
    /** One of the player's facts says something about this person that canon's course may not survive. */
    const factChanges = (person, ids) => cfg.storyChanges && (state.facts ?? []).some(line => factTurns(person, line) && !(ids.size && coveredBy(ids, line)));
    /** The last word of this story on them is that they are dead. */
    const diedBy = person => changes.filter(c => c.names.some(n => person.aliases.has(n)) || person.names.some(n => c.keys.includes(norm(n)))).at(-1)?.died;
    const isDead = person => !!diedBy(person);
    /** The period in which this story noted them as dead, or null. */
    const diedIn = person => (isDead(person) ? placeInTime(diedBy(person).era) ?? nowPlace ?? 0 : null);
    /** They stand in the scene in person, by the Cast line. */
    const isBodily = person => (state.cast ?? []).some(n => person.aliases.has(norm(n)) && isThere((state.castFull ?? []).find(x => x.name === n)?.full ?? n));
    const reachedEarly = (person, e) => (state.changes?.codes ?? []).some(c => c.code === e.code && begunBy(c.era) && c.names.some(n => person.aliases.has(norm(n))));
    const earlyMenu = [];
    const earlyReached = [];
    const standInFor = (states, person) => {
        if (!cfg.standInStates || nowPeriod === null) return null;
        const begun = e => {
            for (let p = 0; p <= nowPeriod; p++) {
                const i = index.periodEra?.get(p);
                if (i !== undefined && has(e.usable ?? 0n, i)) return p;
            }
            return null;
        };
        const known = states.filter(e => e.code).map(e => ({ e, from: begun(e) })).filter(x => x.from !== null);
        if (known.some(x => GONE_STATE.test(stateTitle(x.e, index)))) return null;
        if (factsAbout(person)) return null;
        const earlier = known.filter(x => x.from < nowPeriod && has(x.e.usable ?? 0n, eraIdx));
        if (!earlier.length) return null;
        const latest = Math.max(...earlier.map(x => x.from));
        const found = earlier.filter(x => x.from === latest).sort((a, b) => codeNumber(a.e.code) - codeNumber(b.e.code) || a.e.code.localeCompare(b.e.code))[0].e;
        // A code with a letter behind its number is a moment (TS04L, back with the maritime crew; GT16H, during
        // the fight at Deika) and goes stale quickly; a plain one is a stretch of the person's life.
        const moment = /\d[A-Z]+$/.test(found.code);
        return nowPeriod - latest > (moment ? STAND_IN_AGE_MOMENT : STAND_IN_AGE) ? null : found;
    };
    const menuAll = [];
    // The player's version of a canon person takes the place of canon's state. A flashback to the years long before the
    // story keeps what the book has on that time.
    const flashback = longAgo && (state.changes?.replies ?? []).some(x => x.era && !isPastPeriod(x.era));
    const isPlayer = person => !!played?.hold && !flashback && (played.names.some(n => person.aliases.has(n)) || person.names.some(n => played.keys.has(norm(n))));
    /** What the story says of a person's powers, for choosing the page on their Quirk (see selectWorld in world.js). */
    const powersOf = (person, mine) => [
        // Before the bot has answered, the player's own words are searched for the powers they name.
        ...(mine ? [played.kind === 'open' ? `${state.persona?.text ?? ''}\n${state.setup ?? ''}` : played.text] : []),
        ...changes.filter(c => c.names.some(n => person.aliases.has(n)) || person.names.some(n => c.keys.includes(norm(n)))).map(c => c.text),
        ...(cfg.storyChanges ? (state.facts ?? []).filter(line => inFacts(person, factText(line))) : []),
    ].filter(Boolean).join('\n');

    let counted = 0;
    const presentUids = new Set();
    /** Everyone who got entries, for the sections of the long records further down. */
    const served = [];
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
        // The turning point this person is held before, if any (see above).
        const ids = ownWhatIfs(person);
        const change = changeOf(person, ids);
        const powerOnly = !!change && change.turn === undefined && change.given.some(g => g.names.some(n => person.aliases.has(norm(n))) && all.some(e => e.early && e.code === g.code));
        const notes = change && !powerOnly && change.turn === undefined ? standing(notesOn(person, ids)) : [];
        const byFacts = factChanges(person, ids), noted = !!change && !powerOnly, changed = (noted && !(notes.length && notes.every(n => n.small))) || byFacts;
        let held = null, heldAs = null, asked = false;
        if (cfg.storyChanges && !longAgo) for (const x of turnsOf(person.names, person.aliases)) {
            // Their pages say what is true without it.
            if (fits(x.id) || HANGS_ON.some(([words, id]) => fits(id) && words.test(x.what))) continue;
            // A route that rules the death out leaves no question: the pages stay those of before it.
            if (x.id && [...whatIfs.keys()].some(id => ROUTE_NOTES.get(id)?.rules === x.id)) { held = x.period; heldAs = x.as; break; }
            // Whom canon has dead by now, and who stands in the scene all the same.
            const stands = x.dead && !x.answer && isBodily(person);
            const open = byFacts || (noted && (notes.length ? reopens(x, notes, [...person.aliases]) : true));
            // Dead in this story: nothing that was still to come for them is a question any more. They stay as they were when they died.
            const died = !x.answer && !stands ? diedIn(person) : null;
            if (died !== null) {
                if (x.dead || x.coded || died > x.period) continue;
                held = x.period;
                heldAs = x.as;
                break;
            }
            if (x.answer ? x.answer.yes || change?.turn === undefined : x.coded && !open && !stands) continue;
            if (!x.answer) {
                if (!x.met && !open && !stands) continue;
                const ask = { label: person.label, what: x.what, key: `${x.period}|${norm(person.names[0])}` };
                // A bot that never answers: canon, unless the story had already changed this person. A chat that was
                // under way before there was such a question is asked it now, with canon's pages in the meantime.
                if (x.since >= TURN_ASKED && !open && !stands) {
                    if (state.askedBefore && (state.askedBefore[ask.key] ?? 0) < TURN_ASKED) { asked = true; asks.push({ ...ask, late: true }); }
                    continue;
                }
                if (x.since < TURN_ASKED || stands) { asked = true; asks.push(ask); }
            }
            held = x.period;
            // Their portrait goes out as of then; where it tells of the turn within its own period, as of the one before.
            heldAs = x.as;
            break;
        }
        // Eight years on people look different, so whoever has a page of their own for that time gets it all the same.
        // The dead have none: theirs is still the one that tells of the death.
        const grown = nowPeriod === 24 && all.some(e => e.kind === 'p' && !e.group && has(e.def, eraIdx) && !has(e.def, index.periodEra?.get(23) ?? eraIdx));
        const heldIdx = held === null || grown ? undefined : index.periodEra?.get(held);
        const asIdx = heldIdx ?? eraIdx;

        // What a route of the story makes of a person stands beside their portrait, and goes by the period the story is
        // in, also when the portrait itself is the one of an earlier time.
        const onRoute = e => e.kind === 'p' && !!e.whatIf?.when.length;
        const route = all.filter(e => onRoute(e) && has(e.def, eraIdx));
        const portraits = all.filter(e => e.kind === 'p' && !onRoute(e));
        // The name the bot wrote may reach only part of a person: "Shuichi Iguchi" finds Spinner's first portrait,
        // his states and the period's short notes, but not "Spinner — spring field portrait", which answers to
        // "Spinner", "Iguchi" and "Shuichi" only. When the name finds no portrait of its own for this era (short
        // notes aside, which a state replaces), the portraits filed under the same title label as the entries it
        // does find, and answering to one of their names, are this person's too.
        if (!portraits.some(e => !e.group && has(e.def, asIdx))) {
            const labels = new Set(all.map(e => e.titleLabel).filter(l => l && !index.sharedLabels?.has(l)));
            const have = new Set(portraits);
            for (const a of person.aliases) {
                for (const e of index.byName.get(a) ?? []) {
                    if (e.kind === 'p' && !onRoute(e) && !have.has(e) && labels.has(e.titleLabel)) { have.add(e); portraits.push(e); }
                }
            }
        }
        const live = portraits.filter(e => has(e.def, asIdx));
        if (live.length) {
            for (const e of live.sort(byPriority)) pick(e, person.label, 'portrait for this era');
        } else {
            const byOwnEra = portraits.filter(e => has(e.prim, asIdx)).sort((a, b) => byPriority(a, b) || b.chars - a.chars);
            // Long before the story every other period lies ahead: the first one the person is written for is nearest.
            const first = longAgo ? portraits.filter(e => e.def).sort((a, b) => fromStart(index, a.def) - fromStart(index, b.def) || byPriority(a, b))[0] : null;
            if (first) {
                pick(first, person.label, 'their earliest period (none for the years long before the story)');
            } else if (byOwnEra.length) {
                pick(byOwnEra[0], person.label, 'portrait for this era (its own keys never fire)');
            } else if (portraits.length) {
                // An earlier period is preferred: a later one describes the person as they have not become yet.
                const earlier = e => { for (let i = asIdx - 1; i >= 0; i--) if (has(e.def | e.prim, i)) return asIdx - i; return null; };
                const before = portraits.filter(e => earlier(e) !== null).sort((a, b) => earlier(a) - earlier(b) || byPriority(a, b))[0];
                if (before) {
                    pick(before, person.label, 'last earlier period (no portrait for this era)');
                } else {
                    const nearest = [...portraits].sort((a, b) =>
                        nearestEra(a.def | a.prim, asIdx, index.eras.length) - nearestEra(b.def | b.prim, asIdx, index.eras.length) || byPriority(a, b))[0];
                    pick(nearest, person.label, 'nearest later period (nothing earlier exists)');
                }
            }
        }
        if (heldIdx !== undefined) for (const [uid, p] of picked) if (p.person === person.label && p.kind === 'p') p.asOf = heldAs;
        for (const e of route) pick(e, person.label, 'what this route of the story makes of them');
        // Named only by its kind ("the High-End", "the Nomu"), a creature can be one particular creature in a period:
        // in Fukuoka it is Hood. The book says so on that creature's portrait ("stands_for"), and the portrait comes
        // along with the kind's own page.
        for (const e of index.standsFor ?? []) {
            if (e.standsFor.some(s => has(s.mask, eraIdx) && s.names.some(n => person.aliases.has(n)))) pick(e, person.label, `${e.comment.split(/\s+[—–]\s+/)[0]}, whom that name means in this period`);
        }

        // Progression state: the code the bot assigned wins; otherwise the default for this era. One per person.
        const states = all.filter(e => e.kind === 's');
        let chosen = null;
        let why = '';
        let keepNotes = false;
        // Off canon's course: the story has changed this person, and what canon has them do next may never happen.
        // A note made together with the code of a power that came early is about that power (powerOnly); the rest of
        // canon's course is still ahead of them.
        const mine = isPlayer(person), dead = cfg.storyChanges && isDead(person);
        const offCourse = changed || held !== null || mine;
        // A power that came early is one more thing about the person, beside the state they are in: the bot writes its
        // code once, and from then on it goes along until canon has caught up with it.
        const early = cfg.storyChanges && !mine ? states.filter(e => e.early && e.code && has(e.early.mask, eraIdx)) : [];
        for (const e of early) {
            if (reachedEarly(person, e)) {
                pick(e, person.label, `${e.code}, reached early in this story`);
                if (!change) earlyReached.push({ label: person.label, code: e.code, title: stateTitle(e, index) });
            } else if (!dead && (!e.early.after || states.some(x => x.code === e.early.after && reachedEarly(person, x)))) {
                earlyMenu.push({ label: person.label, code: e.code, title: stateTitle(e, index), when: e.early.when });
            }
        }
        let code = mine || early.some(e => e.code === person.code) ? null : person.code;
        // A code they had before the change, or beside it, is what the change did away with, however often the bot goes on
        // writing it; and one of an earlier period belongs to the course the person has left.
        if (code && offCourse && ((change && firstGiven(person, code) <= change.at) || !states.some(e => e.code === code && has(e.usable ?? (e.expl | e.def | e.prim), eraIdx)))) code = null;
        if (code) {
            const coded = states.filter(e => e.code === code);
            chosen = coded.filter(e => has(e.expl, eraIdx)).sort(byPriority)[0]
                ?? coded.filter(e => has(e.prim | e.def, eraIdx)).sort(byPriority)[0]
                ?? coded.sort(byPriority)[0] ?? null;
            if (chosen) why = `state ${code} (assigned by the bot)`;
        }
        // The states usable in this era, in the book's order: by its own period, or by where it was placed (see buildCharacterIndex).
        // A state filed under every period at once was never meant for the years long before the story.
        const everywhere = (1n << BigInt(index.eras.length)) - 1n, byCode = new Map();
        for (const e of states.filter(e => e.code && has(e.usable ?? (e.expl | e.def | e.prim), eraIdx) && !(longAgo && e.expl === everywhere))
            .sort((a, b) => Number(has(b.expl, eraIdx)) - Number(has(a.expl, eraIdx)) || byPriority(a, b))) if (!byCode.has(e.code)) byCode.set(e.code, e);
        const inOrder = () => [...byCode.values()].sort((a, b) => codeNumber(a.code) - codeNumber(b.code) || a.code.localeCompare(b.code));
        /** The state the period finds this person in, in canon. */
        const usual = () => {
            let chosen = null, why = '', keepNotes = false;
            const defaults = states.filter(e => has(e.def, eraIdx)).sort(byPriority);
            // The book's own table says which state this person starts the period in. An entry whose keys fire in
            // this period is kept when it is that state or a moment of it; otherwise the table's state is used.
            // Not for someone the player's facts name: canon's course is not this story's for them.
            const table = cfg.bookStarts && index.starts && !factsAbout(person)
                ? [...person.names.map(norm), ...person.aliases].map(n => index.starts.get(n)).find(Boolean) : null;
            const start = table?.get(eraIdx) ?? null;
            if (start) {
                const same = defaults.find(e => sameState(e.code, start));
                if (same) {
                    chosen = same;
                    why = `state ${same.code} (default for this era)`;
                } else {
                    // The code has to be one of this person's own, so a table reached through a shared name does nothing.
                    const coded = states.filter(e => e.code === start);
                    chosen = coded.filter(e => has(e.expl, eraIdx)).sort(byPriority)[0]
                        ?? coded.filter(e => has(e.prim | e.def, eraIdx)).sort(byPriority)[0]
                        ?? coded.sort(byPriority)[0] ?? null;
                    if (chosen) {
                        why = `state ${start} (the book's starting state for this era)`;
                        // Where no entry of this period was the default, the state fills a gap: it is added to
                        // the period's notes as a stand-in would be, and takes none of them away.
                        keepNotes = !defaults.length;
                    }
                }
            }
            if (!chosen && defaults.length) {
                chosen = defaults[0];
                why = `state ${chosen.code} (default for this era)`;
            }
            return { chosen, why, keepNotes };
        };
        // Once the main event of the period is over nobody is as it found them. Whoever has had no code by then, and has states that
        // come later, gets none by default: the bot chooses among the later ones.
        let late = false;
        if (!chosen && !offCourse) {
            const start = usual(), order = state.eventOver && cfg.stateMenu && start.chosen?.code ? inOrder() : [];
            late = order.length > 1 && order.findIndex(e => e.code === start.chosen.code) < order.length - 1;
            if (!late) ({ chosen, why, keepNotes } = start);
        }
        let standIn = false;
        if (!chosen && !offCourse && !late) {
            const stand = standInFor(states, person);
            if (stand) {
                chosen = stand;
                standIn = true;
                why = `state ${stand.code} (stand-in: none assigned)`;
            }
        }
        if (chosen) {
            // A progression group yields one entry: the state replaces that group's short period notes. A stand-in
            // does not: the note is written for this period and the stand-in comes from an earlier one, so the
            // note stays and the stand-in is added to it.
            if (chosen.group && !standIn && !keepNotes) {
                for (const [uid, p] of picked) {
                    if (p.person === person.label && p.kind === 'p' && index.byUid.get(uid).group === chosen.group) picked.delete(uid);
                }
            }
            pick(chosen, person.label, why);
        }

        // What the bot could move this person on to: the states usable in this era, in the book's order, from
        // the current one. Shown to the bot so that it can advance people other than the one it is watching.
        if (cfg.stateMenu && !asked && !mine && !dead) {
            if (chosen?.code && !byCode.has(chosen.code)) byCode.set(chosen.code, chosen);
            const ordered = inOrder(), most = Math.max(2, cfg.stateMenuOptions);
            // The one the period has for them comes first for somebody this story has changed: it is still the likeliest, but it is not sent unasked.
            const likely = !chosen && offCourse && !state.eventOver ? usual().chosen : null;
            const from = Math.max(0, ordered.findIndex(e => e.code === (chosen ?? likely)?.code)), rest = ordered.slice(from + 1);
            // Many small moments share a number. Two of them, and then the ones that lie further on.
            const further = rest.filter(e => codeNumber(e.code) > codeNumber(ordered[from]?.code)), near = rest.filter(e => codeNumber(e.code) === codeNumber(ordered[from]?.code)).slice(0, Math.max(2, most - 1 - further.length));
            const options = !chosen && state.eventOver ? ordered.slice(-most)
                : [...new Set(likely && from ? [ordered[from], ...rest.slice(0, 2), ...ordered] : [...ordered.slice(from, from + 1), ...near, ...further])].slice(0, most);
            if (options.length > (offCourse ? 0 : 1)) {
                // The bot carries a code from an earlier period while later states are on offer: it has not moved
                // this person on. The code still loads, because an explicit state outranks the era, and the menu
                // says that it is behind.
                const behind = index.placing && !offCourse && !!chosen && code === chosen.code && !has(chosen.usable ?? 0n, eraIdx)
                    && options.some(e => e !== chosen && codeNumber(e.code) > codeNumber(chosen.code));
                menuAll.push({
                    label: person.label,
                    current: chosen?.code ?? null,
                    behind,
                    standIn,
                    offCourse,
                    // The bot wrote a code for this person and that is the state in use.
                    assigned: !!code && chosen?.code === code,
                    options: options.map(e => ({ code: e.code, title: stateTitle(e, index), current: e.code === chosen?.code })),
                });
            }
        }

        // The short notes on where a person stands in a period are canon's course as well.
        if (mine) {
            const theirs = [...picked].filter(([, p]) => p.person === person.label && p.kind === 'p');
            const notes = theirs.filter(([uid]) => index.byUid.get(uid).group);
            if (notes.length < theirs.length) for (const [uid] of notes) picked.delete(uid);
        }

        // Someone present with nothing else still gets their short entry rather than nothing.
        if (picked.size === before) {
            const brief = all.filter(e => e.kind === 'm').sort(byPriority)[0];
            if (brief) pick(brief, person.label, 'short entry (no full portrait exists)');
        }
        // The dossier, where one is due. It repeats most of the standalone page word for word, so it takes that page's
        // place; what the page tells besides goes out with it, cut down to those lines.
        if (dossierMode !== 'off') {
            const dossier = findDossier(index, [...person.names, ...all.flatMap(namesNow)]);
            // A full portrait written for this one period tells who the person is by now; a dossier beside it would
            // bring back forty thousand characters of earlier years.
            const ownPortrait = [...picked].some(([uid, p]) => p.person === person.label && p.kind === 'p'
                && index.byUid.get(uid).def === 1n << BigInt(eraIdx) && index.byUid.get(uid).chars > WHOLE_PORTRAIT);
            const why = !dossier ? '' : askedUids.has(dossier.uid) ? 'dossier (asked for)'
                : dossierMode === 'always' ? 'dossier (always on)'
                : storyOver && !offCourse && !ownPortrait && !ids.size ? 'dossier (the story is over)' : '';
            if (why && !picked.has(dossier.uid)) {
                const page = dossier.replaces !== null ? picked.get(dossier.replaces) : null;
                const extra = page && !page.cut && cfg.pageBesideDossier !== false ? index.pageExtras?.get(page.uid) : undefined;
                if (extra) {
                    page.cut = { uid: page.uid, sections: [], besideDossier: true };
                    page.chars = extra.length;
                    page.reason = `${page.reason}, only what the dossier does not tell`;
                } else if (dossier.replaces !== null) picked.delete(dossier.replaces);
                pick(dossier, person.label, why);
                result.dossiers.push({ uid: dossier.uid, label: person.label, chars: dossier.chars, asked: askedUids.has(dossier.uid) });
            }
        }
        for (const e of all) presentUids.add(e.uid);
        const row = { label: person.label, source: person.source, ...(mine ? { mine } : {}), powers: powersOf(person, mine), code: person.code, entries: [...picked.values()].slice(before).map(p => p.uid) };
        result.people.push(row);
        served.push({ person, all, row });
    }
    // The state menu has room for a few people. Those the bot has given no code yet need it most, so they come
    // first; within each group the order of the scene is kept.
    const menuOrder = cfg.menuNeedFirst ? [...menuAll.filter(x => !x.assigned), ...menuAll.filter(x => x.assigned)] : menuAll;
    result.stateMenu = menuOrder.slice(0, Math.max(0, cfg.stateMenuPeople)).map(({ assigned, ...rest }) => rest);
    result.changes = changes.map(({ keys, names, at, given, turn, died, fits: _, ...rest }) => rest);
    result.asked = asks;
    // A what-if that nothing else the bot is sent has told it of: switched on by the player, or read from the scenes.
    const told = longAgo || nowPlace === null ? [] : [...whatIfs.keys()].map(id => BY_ID.get(id) ?? ROUTE_NOTES.get(id)).filter(w => w && w.from <= nowPlace && !changes.some(c => coveredBy([w.id], c.text, c.fits) && (c.keys.includes(norm(w.name)) || c.names.includes(norm(w.name)))));
    // In the period of the turning point itself it may still lie ahead, unless the bot has said that it has come. A list
    // of routes is no such word when it is about the final war: the bot only repeats there what was chosen.
    const ahead = w => w.from === nowPlace && !(w.war ? /^the bot's/ : /^the (?:bot|scenes)/).test(whatIfs.get(w.id));
    // How the war ends for somebody is no news before the story is at that fight, or has the person in the scene when nobody knows where it is.
    const tooSoon = w => ahead(w) && !!w.war && (state.scene?.code && state.scene.era === state.era ? Number(state.scene.code.split('.')[0]) < w.war : !result.people.some(p => norm(p.label) === norm(w.name)));
    const takenBack = w => BY_ID.has(w.id) && changes.some(c => (c.keys.includes(norm(w.name)) || c.names.includes(norm(w.name))) && noteDenies(w, c.text) && !(w.dead && noteSays(w, c.text)));
    result.changesText = cfg.storyChanges ? formatChanges([...told.filter(w => !tooSoon(w) && !takenBack(w)).map(w => ({ name: w.name, text: ahead(w) ? `${w.title}. That is settled for this story but may not have happened yet: let it come out that way when the story gets there, and let nobody know of it before` : w.tell, era: null })), ...changes], earlyReached, earlyMenu, asks) : '';

    // ---- sections of the long records -----------------------------------------------------------------------------
    // See "Sections of the long records" above. The backstory goes to people the messages being read name: those
    // in the player's newest message first, then those in the bot's latest reply, then those named just before.
    // The sections on manner go to anyone with little loaded.
    result.sections = [];
    // The records tell a whole life with few dates in it. In the years long before the story nearly all of it lies ahead.
    const records = longAgo ? null : index.records;
    if (records && (cfg.backstory || cfg.mannerWhenThin)) {
        const period = periodOf(state.era);
        // A portrait written for several periods goes out without its lines dated later than now (index.js hides
        // them with the same call). What such a line says, and whom it names, the bot has not been told yet.
        const periodSent = cfg.hideLater === false ? null : periodNumber(state.era);
        const namesSent = uid => {
            const sendPeriod = picked.get(uid)?.asOf ?? periodSent;
            const whole = sendPeriod === null ? undefined : records.datedText?.get(uid);
            if (whole === undefined) return records.named.get(uid) ?? [];
            const key = `${uid}|${sendPeriod}`;
            let names = records.namedAt.get(key);
            if (!names) records.namedAt.set(key, names = new Set(findMentions(index, hideLaterLines(whole, sendPeriod).text, true).map(norm)));
            return names;
        };
        const exchange = `${state.userText ?? ''}\n${state.botText ?? ''}`;
        // A scene about the past stays one for a while, though not every message of it says "remember". The past
        // is in play when the newest exchange has such a word, or the messages being read (the newest and the
        // few before it) have two between them.
        const recent = String(state.recentText ?? '');
        const pastInPlay = !!cfg.backstory && (PAST_CUES.test(exchange) || (recent.match(new RegExp(PAST_CUES.source, 'gi')) ?? []).length >= 2);
        const inUserMessage = new Set(findMentions(index, state.userText ?? '', about, lastAsked(state.botText), true).map(norm));
        const inRecent = new Set(recentMentions(index, state, about).map(norm));
        // What has come up in this story: the player's facts, and the messages of the chat (or, failing that,
        // the few being read), each on its own so that two names can be looked for in the same one.
        const word = key => new RegExp(`(?<![a-z0-9])${escapeRegex(key)}(?![a-z0-9])`);
        const facts = norm((state.facts ?? []).join('\n'));
        const inFacts = key => !!facts && word(key).test(facts);
        let messages = null;
        const saidWith = (key, others) => {
            if (messages === null) {
                const chat = typeof state.chatTexts === 'function' ? state.chatTexts() : state.chatTexts;
                messages = (chat ?? [`${state.recentText ?? ''}\n${exchange}`]).map(norm);
            }
            const first = word(key);
            const rest = others.filter(o => o !== key).map(word);
            return messages.some(m => first.test(m) && rest.some(re => re.test(m)));
        };
        let thinPeople = 0;
        const rank = aliases => {
            for (const a of aliases) if (inUserMessage.has(a)) return 0;
            for (const a of aliases) if (inLatestReply.has(a)) return 1;
            for (const a of aliases) if (inRecent.has(a)) return 2;
            return null;
        };
        const add = (entry, row, heading, kept, why, sealed) => {
            const size = kept.reduce((sum, k) => sum + k.chars, 0);
            const existing = picked.get(entry.uid);
            if (existing) {
                // The same record serves both purposes for this person.
                existing.cut.sections = [...new Set([...existing.cut.sections, ...kept.map(k => k.heading)])];
                existing.cut.sealed = [...new Set([...existing.cut.sealed, ...sealed])];
                existing.chars += size;
                existing.reason = `${existing.reason} + ${why}`;
            } else {
                picked.set(entry.uid, {
                    uid: entry.uid, title: entry.comment, chars: records.long.get(entry.uid).head + size, person: row.label, reason: why, kind: entry.kind,
                    cut: { uid: entry.uid, sections: kept.map(k => k.heading), period, sealed: [...sealed] },
                });
                row.entries.push(entry.uid);
            }
            result.sections.push({ label: row.label, uid: entry.uid, title: entry.comment, what: heading, chars: size });
        };
        let backstories = 0;
        const order = served.map((s, i) => ({ ...s, i, rank: rank(s.person.aliases) })).sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9) || a.i - b.i);
        for (const { person, all, row, rank: named } of order) {
            const own = row.entries.map(uid => picked.get(uid)).filter(Boolean);
            // A record that is already going out whole needs no sections.
            const names = [...person.names, ...all.flatMap(namesNow)];
            const candidates = all.filter(e => e.kind === 'p' && e.def === 0n);
            const dossier = findDossier(index, names);
            if (dossier) candidates.push(dossier);
            const long = [...new Set(candidates)].filter(e => records.long.has(e.uid) && !picked.has(e.uid));
            if (!long.length) continue;
            // Known this turn: the name the person is in the scene under, the names in the titles of the entries
            // chosen for them, and every name those entries use in their text as it is sent.
            const known = new Set(person.names.map(norm));
            for (const p of own) {
                for (const part of String(p.title).split(/\s+[—–]\s+/)[0].split(/\s*\/\s*/)) known.add(norm(part));
                for (const n of namesSent(p.uid)) known.add(n);
            }
            const sceneNames = [...new Set(person.names.map(norm))];
            const aliases = new Set([...person.aliases, ...names.map(norm)]);
            const verdicts = new Map();
            const isSealed = n => {
                if (verdicts.has(n)) return verdicts.get(n);
                const secret = records.secrets.get(n);
                // A secret counts before its period, and an identity only in the person's own record.
                let sealed = !!secret && period < secret.from && (!secret.own || aliases.has(n));
                if (sealed) sealed = !known.has(n) && !inFacts(n) && !(secret.own && saidWith(n, sceneNames));
                verdicts.set(n, sealed);
                return sealed;
            };
            const measure = (entry, headings) => {
                const info = records.long.get(entry.uid);
                const sealed = new Set();
                const kept = [];
                for (const heading of headings) {
                    const paragraphs = info.sections.get(heading);
                    if (!paragraphs) continue;
                    for (const p of paragraphs) for (const n of p.names) if (isSealed(n)) sealed.add(n);
                    const keep = keptParagraphs(heading, paragraphs, period, sealed);
                    // The heading with its rules, the paragraphs and the blank lines between them.
                    if (keep.length) kept.push({ heading, chars: heading.length + 12 + keep.reduce((sum, i) => sum + paragraphs[i].len + 2, 0) });
                }
                return { entry, kept, sealed, chars: kept.reduce((sum, k) => sum + k.chars, 0) };
            };
            const best = headings => long.map(e => measure(e, headings)).sort((a, b) => b.chars - a.chars || a.entry.uid - b.entry.uid)[0];

            if (pastInPlay && named !== null && backstories < BACKSTORY_PEOPLE) {
                // What the person's entries already tell of the past, as it is sent: a line of a dated portrait
                // that is still hidden in this period tells nothing yet.
                const backOf = uid => {
                    const sendPeriod = picked.get(uid)?.asOf ?? periodSent;
                    const body = sendPeriod === null ? undefined : records.datedBack?.get(uid);
                    return body === undefined ? records.backstory.get(uid) ?? 0 : hideLaterLines(body, sendPeriod).text.length;
                };
                const have = own.reduce((sum, p) => sum + (p.cut ? 0 : backOf(p.uid)), 0);
                const found = best([BACKSTORY]);
                if (found.chars >= BACKSTORY_MIN && found.chars >= have + BACKSTORY_GAIN && found.chars >= have * 1.5) {
                    backstories++;
                    add(found.entry, row, 'backstory', found.kept, 'backstory (the past is in play)', found.sealed);
                } else if (!found.chars && found.sealed.size) {
                    result.sections.push({ label: row.label, uid: found.entry.uid, title: found.entry.comment, what: 'backstory', chars: 0, held: [...found.sealed] });
                }
            }
            // Facts added to a portrait afterwards say who the person is and whom they know, not how they speak
            // and carry themself. They are left out of the count, so a short portrait that gained facts is topped
            // up exactly as it was before.
            const loaded = own.filter(p => !p.cut).reduce((sum, p) => sum + p.chars - (index.byUid.get(p.uid)?.added ?? 0), 0);
            // A portrait written for the years before the story only says how they were then; the long record says how
            // they turned out.
            const ofThen = own.some(p => { const e = index.byUid.get(p.uid); return e?.kind === 'p' && !e.group && e.def !== 0n && index.eras.every((era, i) => !has(e.def, i) || era.startsWith('MHA-VIG-') || (era === 'MHA-00' && String(state.era).startsWith('MHA-VIG-'))); });
            if (cfg.mannerWhenThin && !ofThen && loaded < THIN_CHARS && thinPeople < MANNER_PEOPLE) {
                const found = best(MANNER_SECTIONS);
                // One section after another, in the order above, until the person has about enough.
                const kept = [];
                let total = loaded;
                for (const k of found.kept) {
                    if (total >= MANNER_TARGET) break;
                    kept.push(k);
                    total += k.chars;
                }
                if (total - loaded >= MANNER_MIN) {
                    thinPeople++;
                    add(found.entry, row, 'manner', kept, 'manner (little else is loaded)', found.sealed);
                }
            }
        }
    }

    // ---- who is only talked about ---------------------------------------------------------------------------------
    result.cards = [];
    if (cfg.mentionEntries) {
        let mentions = 0;
        // Everyone who got a short entry this turn, under every name they go by, and the names that found none.
        const talkedOf = new Set();
        const without = [];
        // Names in the HUD's Scene line first: it says what is happening now, and the bot often names someone
        // there and nowhere else. They are talked about, not placed in the scene: the line also names people who
        // are only heard or thought of ("All For One's voice halts the titan").
        const sceneLine = findSceneLineMentions(index, state.beat, about);
        const fromLine = name => sceneLine.some(n => norm(n) === norm(name));
        for (const name of [...sceneLine, ...recentMentions(index, state, about)]) {
            if (cfg.maxMentions > 0 && mentions >= cfg.maxMentions) break;
            if (claimed.has(norm(name))) continue;
            claimed.add(norm(name));
            const theirs = entriesFor([name]);
            const brief = theirs.filter(e => e.kind === 'm' && !presentUids.has(e.uid) && has(longAgo ? e.def : e.def | e.prim, eraIdx)).sort(byPriority)[0];
            if (!brief) {
                without.push({ name, theirs });
                continue;
            }
            for (const e of theirs) for (const n of namesNow(e)) talkedOf.add(norm(n));
            if (picked.has(brief.uid)) continue;
            mentions++;
            pick(brief, name, fromLine(name) ? 'only mentioned (in the Scene line)' : 'only mentioned');
        }
        // Cards. The book's short entries cover only some periods and some of a person's names; whoever is
        // talked about and got none gets the basic-info lines of the portrait they would get if they were here:
        // the one for this era, else the one whose range covers it, else the last earlier one. Never a later
        // one, which would describe what has not happened yet. One per person, after the short entries, so that
        // a person found under one name with a short entry does not get a card under another.
        const basic = cfg.mentionCards ? index.records?.basic : null;
        const period = periodOf(state.era);
        for (const { name, theirs } of basic ? without : []) {
            if (result.cards.length >= CARD_PEOPLE || (cfg.maxMentions > 0 && mentions >= cfg.maxMentions)) break;
            const aliases = new Set(theirs.flatMap(e => namesNow(e).map(norm)));
            if ([...aliases].some(a => talkedOf.has(a))) continue;
            // Someone talked about in the years long before the story who has no page there stays a name.
            const portraits = theirs.filter(e => e.kind === 'p' && basic.has(e.uid) && !presentUids.has(e.uid) && !picked.has(e.uid) && (!longAgo || has(e.def, eraIdx)));
            const earlier = e => { for (let i = eraIdx - 1; i >= 0; i--) if (has(e.def | e.prim, i)) return eraIdx - i; return null; };
            const portrait = portraits.filter(e => has(e.def, eraIdx)).sort(byPriority)[0]
                ?? portraits.filter(e => has(e.prim, eraIdx)).sort((a, b) => byPriority(a, b) || b.chars - a.chars)[0]
                ?? portraits.filter(e => earlier(e) !== null).sort((a, b) => earlier(a) - earlier(b) || byPriority(a, b))[0];
            if (!portrait) continue;
            // A line that says who the person really is before the story has (IDENTITY_SECRETS) is left off the
            // card: the portrait tells the bot how to keep that to itself, and the card does not carry that part.
            // A card with nothing else on it is not sent.
            const sealed = [...index.records.secrets].filter(([n, s]) => s.own && period < s.from && aliases.has(n)).map(([n]) => n);
            const info = basic.get(portrait.uid);
            const size = info.lines.filter(l => !l.names.some(n => sealed.includes(n))).reduce((sum, l) => sum + l.len + 1, 0);
            if (size < 20) continue;
            for (const a of aliases) talkedOf.add(a);
            mentions++;
            picked.set(portrait.uid, {
                uid: portrait.uid, title: portrait.comment, chars: info.head + Math.min(size, CARD_CHARS) + 60, person: name, reason: `only mentioned${fromLine(name) ? ' in the Scene line' : ''} (a card from the portrait)`, kind: portrait.kind,
                cut: { uid: portrait.uid, sections: [CARD_SECTION], period, sealed, whole: true, limit: CARD_CHARS, note: CARD_NOTE },
            });
            result.cards.push({ name, uid: portrait.uid, title: portrait.comment });
        }
    }

    result.picks = [...picked.values()];
    result.stateMenuText = formatStateMenu(result.stateMenu, state.era);
    // Everyone who got a full entry, with every spelling of their name, so the world book can bring their
    // Quirks along. Cast order is kept.
    // Two answers to "who is here", for telling whether a loaded story scene takes place elsewhere. Physically
    // there: the Cast line, less those it marks as on the phone, and whoever a scene tracker places, under every
    // name they go by. Around: those plus
    // everyone counted as present above and everyone the bot's latest reply names, for a chat with no tracker,
    // where the Cast line alone (about six names) cannot rule anyone out.
    const everyName = label => {
        const names = namesIn(label);
        const all = new Set(names.map(norm));
        for (const e of entriesFor(names)) for (const n of namesNow(e)) all.add(norm(n));
        return all;
    };
    const physical = new Set();
    const remote = new Set((state.castRemote ?? []).map(norm));
    const here = (state.cast ?? []).filter(name => !remote.has(norm(name)));
    for (const name of [...here, ...(state.trackerSeen ?? state.trackerPresent ?? [])]) for (const a of everyName(name)) physical.add(a);
    const around = new Set([...claimed, ...physical]);
    for (const name of inLatestReply) for (const a of everyName(name)) around.add(a);
    result.physical = [...physical];
    result.around = [...around];
    // The world book's page on what many of a kind can do ("Super Regeneration", owner "nomu") goes with those of the kind who can.
    const kin = p => (index.kinds ?? []).filter(k => k.kin && has(k.mask, eraIdx) && p.entries.includes(k.uid)).flatMap(k => k.names);
    result.presentPeople = result.people.filter(p => p.entries?.length).map(p => ({
        label: p.label,
        ...(p.powers ? { powers: p.powers } : {}),
        ...(p.mine && played.kind === 'custom' ? { own: played.text } : {}),
        aliases: [...new Set([...p.entries.flatMap(uid => namesNow(index.byUid.get(uid)).map(norm)), ...kin(p)])],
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
