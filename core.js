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
import { BY_ID, ROUTE_NOTES, allowed, applyEdits, ruledOutBy, titleThen, whatIfsOf } from './whatif.js';

export const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    maxScenes: 5,
    sensitivity: 'high',
    readDepth: 4,
    neighbourEras: true,
    lookahead: 0,
    maxSceneChars: 9000,
    notify: false,
    // SillyTavern stops adding lorebook entries once its own budget is full (World Info, "Context %") and says
    // nothing. With this on, the entries chosen here are marked to load regardless, so a full scene is not cut.
    pastBudget: true,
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
    // A loaded scene whose people are not in the current scene, and which is somewhere else, is sent with a line
    // saying so (see sceneIsElsewhere).
    markElsewhere: true,
    // The book's page on who knows which secret is sent, cut to the current period, when a secret is in play.
    disclosures: true,
    // When the player asks for a time skip, or the last reply made one, the menu shows the periods that follow.
    skipHint: true,
    // In a story of its own (the bot named no scene two replies in a row): when a scene of the following period
    // matches the moment well enough to be loaded, or the player's newest message points at one, the menu shows
    // that period's matching scenes and says how to move the story on to it.
    leadOnMatch: true,
    /** Tell the bot when the main event of an arc is over in the story, and that the next arc begins with the next new day. */
    leadWhenOver: true,
    // A story of its own names no scenes, so the chapter guard has nothing to go by. With this on its place in
    // the period is then taken from the scene that matches the moment best, not from the period's first chapter.
    guardFromMatch: true,
    // A story that followed the book and then left the chapter it was in answers the menu with Scene=none. With
    // this on, once a reply names no scene, it is moved on to the later chapter the
    // best matches agree on (see stalledAt).
    moveOnStall: true,
    // Scenes the bot has already named in this chat are not offered again, and the menu says what has been played.
    playedScenes: true,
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
const MARKED_LETTERS = /[\u00c0-\u024f\u1e00-\u1eff]/g;
/**
 * The text with plain letters: "Kyōka Jirō" is Kyoka Jiro, "Café" is Cafe and "Pop☆Step" is Pop Step. The books write
 * most names plain, players and bots do not always. Used wherever the chat is compared with the books, on both sides;
 * nothing that is sent goes through it. Every letter stays one letter, so places in the text stay where they are.
 */
export function plainLetters(text) {
    const s = String(text ?? '');
    if (!/[\u00c0-\u024f\u0300-\u036f\u1e00-\u1eff☆★]/.test(s)) return s;
    return s.replace(/([A-Za-z])[\u0300-\u036f]+/g, '$1').replace(MARKED_LETTERS, c => c.normalize('NFD')[0]).replace(/[☆★]/g, ' ');
}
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
    let s = plainLetters(text).replace(/[‘’`]/g, '\'');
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

/**
 * What stands for this world however it is written: the title in its usual spellings and slips ("my-hero-academia" as a
 * tag, "Hero Academy"), the places, and names no other story is likely to have. The first few are found inside longer
 * words too ("KatsukiBakugo", "the Todorokis", "Bakugos Schwester").
 */
const RE_THIS_WORLD = /hero[\s_-]*ac+ad[aei]m|boku[\s_-]*no[\s_-]*hero|izuku|midoriya|bakugo|todoroki|uraraka|ochac?[ck]o|shigaraki|yaoyorozu|(?<![a-z])(?:(?:mha|bnha)(?:rpg|rp|ocs?|au|verse)?|my hero (?:rpg?|roleplay|ocs?|fic|au)|shiketsu|ketsubutsu|heights alliance|hero licen[sc]e|humarise|otheon|lemillion|suneater|chargebolt|kamui woods|wild wild pussycats|froppy|tentacole|musutafu|naruhata|quirkless|plus ultra|class[ -]?1-?[ab]|u\.a\. (?:high|academy)|ua (?:high|academy|students?|school|campus|teachers?|dorms?|entrance)|yuu?ei|hero(?:ics)? course|pro[- ]heroe?s?|league of villains|(?:paranormal|meta) liberation|hassaikai|nomu|kacchan|aizawa|eraser ?head|present mic|toshinori|tokoyami|kirishima|kaminari|ashido|mineta|jirou? kyouka|kyouka jirou?|kyoka jiro|tsuyu asui|asui tsuyu|tenya iida|iida tenya|mirio|togata|amajiki|nejire|shinsou?|monoma|tetsutetsu|himiko toga|toga himiko|dabi|kurogiri|gigantomachia|re-destro|bubaigawara|kai chisaki|chisaki kai|usagiyama|mirko|jeanist|edgeshot|nighteye|fat ?gum|gang orca|nezu|star and stripe|lady nagant|gran torino|m(?:oun)?t\.? lady|recovery girl|vlad king|cementoss|knuckleduster|haimawari|uravity|dynamight|all-?might)s?(?![a-z])/i;
/** The title and the best-known names in other scripts and languages. */
const RE_THIS_WORLD_ABROAD = /ヒーローアカデミア|ヒロアカ|雄英|緑谷|爆豪|轟焦凍|麗日お茶子|死柄木|オールマイト|히어로\s*아카데미아|나히아|미도리야|바쿠고|토도로키|시가라키|올마이트|英雄[学學]院|[绿綠]谷出久|геройск\S+\s+академ|геройськ\S+\s+академ|академи\S+\s+геро[еї]в|мидори[яеию]|мідорі[яї]|бакуго|изуку|ізуку|тодороки|шигараки|урарака|academia de hero[ei]s/i;
/** Names that do only as they are written here: "all might be lost" is not All Might, hawks circle, and Zelda has a Deku Tree. */
const RE_THIS_WORLD_AS_WRITTEN = /(?<![A-Za-z]|[A-Za-z]\.)U\.A\b(?!\.?[A-Z]\b)|\bRed Riot\b|\bEarphone Jack\b|\bAll Might\b|\bALL MIGHT\b(?! (?:BE|HAVE|AS)\b)/;
/** Names that may turn up elsewhere too, but hardly do: in 202 chats with other bots a "UA" stood in none and one of these names in three. */
const RE_THIS_WORLD_LIKELY = /\bOne [Ff]or All\b|\bAll [Ff]or One\b|\bHawks\b(?! (?:circle|circled|fly|flew|soar|soared|wheel|wheeled|glide|hunt|nest|scream|above|over|and|are|were|have)\b)|\b(?:Deku|DEKU)\b(?! (?:Tree|Shield|Nut|Stick|Baba|Scrub|Link|Leaf|Mask|Palace|Princess|Sprout)s?\b)|\bEndeavor\b(?! (?:to|of)\b)|(?<![A-Za-z'’])[a-z]+ Endeavors\b(?! (?:to|of)\b)|\bEndeavors (?!(?:to|of|and|or|in|with|for|are|were|have|include|such|that|which|as|at|on|like|will|can)\b)[A-Za-z]|\bSymbol of Peace\b|\bIngenium\b|\bCreati\b|\bToga\b[\s\S]{0,200}\b(?:blood|knife|knives|villains?|League)\b|\bkatsuki\b|\bdeku\b(?! (?:tree|shield|nut|stick|baba|scrub|link|leaf|mask|palace|princess|sprout)s?\b)|(?<!\b(?:we|you|they|it|that|this|these|those) )\ball might(?:['’]?s)?\b(?!\s+(?!(?:is|was|has|and|when|who|in|at|on|to|from|with|(?!as\b|always\b|sometimes\b|perhaps\b)[a-z]+[^s\W]s)\b)[a-z])|(?<!, ?)\bUA\b(?![- ]?\d)|\b(?:at|to|into|in|inside|outside|from|for|of|enter|attend) (?:ua|u\.a)\b(?![-@\d]|\.\w)|\b(?:himiko|kyou?ka|iida|hagakure|ojiro|natsuo|fuyumi|tou?ya|hatsume|shou?to|tomura|eijirou?|tsuyu|denki|fumikage|mashirao|keigo)(?:['’]?s)?\b|\b(?:Izuku|Ochac?[ck]o|Himiko|Momo|Kyou?ka|Hanta|Sero|Iida|Hagakure|Ojiro|Shou?ji|Koda|Natsuo|Fuyumi|Tou?ya|Itsuka|Setsuna|Ibara|Tamaki|Hatsume|Hosu|Katsuki|Shou?to|Tomura|Eijirou?|Tsuyu|Denki|Fumikage|Tenya|Mashirao|Keigo)\b/;
/**
 * "Quirk": the word for a power here. In those 202 chats the singular stood in none; what is left out is what a face does
 * ("a quirk of his lips", "her brows quirk up"). "Quirks" heads many a list of habits, so it counts beside heroes or villains,
 * as a name in the middle of a sentence ("in a world with Quirks") or where it is said to be a power.
 */
const RE_QUIRK = /(?<!\b(?:lips?|mouth|brows?|eyebrows?|smile) )\bquirk\b(?! of (?:his|her|their|my|your|the|an?) (?:lips?|mouth|brows?|eyebrows?)\b)(?! (?:up|upwards?|an? (?:eye)?brow)\b)/i;
const HABITS = '\\b(?:Personality|Character|Behaviou?r(?:al|s)?|Speech|Physical|Habits?|Traits?|Mannerisms?|Flaws?|Likes|Dislikes|Hobb(?:y|ies)|Accent|Tics|Kinks?|Peeves|Facts|Preferences|Appearance|Unique|Little|Weird|Odd|Cute|Funny|Strange|Endearing|Notable|Random|Minor)\\b';
/** "Quirks" as a name inside a sentence ("Without Quirks, you are nobody"), not in a heading about habits ("Personality Quirks and Habits"). */
const RE_QUIRKS_NAMED = new RegExp('[a-z,%] ["“]?Quirks\\b(?!["”*]*\\s*(?:[:=([\\n–—-]|$))(?<!' + HABITS + '[^.:\\n]{0,40}Quirks)(?![^.:\\n]{0,40}' + HABITS + ')');
const HERO_WORLD = String.raw`\b(?:heroes|villains?|pro[- ]?hero|hero (?:agency|school|student|training|society)|(?:number|no\.?) ?(?:one|1) hero|sidekick)\b`;
const RE_QUIRKS = new RegExp(String.raw`\bquirks\b(?! (?:up|an? |his|her|their)\b)[\s\S]{0,150}${HERO_WORLD}|${HERO_WORLD}[\s\S]{0,150}\bquirks\b|\bborn with (?:\w+ )?quirks\b|\b(?:powers?|abilit(?:y|ies))\b,? (?:\w+ )?(?:called|known as|named) [\"“']?quirks\b`, 'i');
/** Each of these alone is found in other stories as well; two different ones together are a sign. */
const WEAK_SIGNS = /\b(?:Toga|Overhaul|Endeavor|Eri|Hero Killer|(?<=[a-z,] )(?:Twice|Stain))\b/g;
/**
 * Whether a text shows that a story is set in My Hero Academia. Generous on purpose: taking another chat for one of
 * this world only leaves things as they were, while the reverse would keep the books out of a story that needs them.
 * @param {string} text
 * @param {boolean} [clearOnly] Only the title and names no other story has: for looking through a whole long chat, where
 *   a single "Hawks" somewhere would otherwise decide
 */
export function showsThisWorld(text, clearOnly = false) {
    const s = plainLetters(String(text ?? '').normalize('NFC'));
    if (RE_THIS_WORLD.test(s) || RE_THIS_WORLD_ABROAD.test(s) || RE_THIS_WORLD_AS_WRITTEN.test(s)) return true;
    if (clearOnly) return false;
    return RE_THIS_WORLD_LIKELY.test(s) || RE_QUIRKS_NAMED.test(s) || RE_QUIRK.test(s) || RE_QUIRKS.test(s) || new Set(s.match(WEAK_SIGNS) ?? []).size > 1;
}

/** Words hardly any English text of some length does without, and hardly any other language has. */
const ENGLISH = new Set(('the and of with you your yours his her hers my that these those this are for she it its they them their from have what which who whose when where how why here there not but him our some would could should were being very too much many more never always about because'
    + ' into onto out down off away around through toward towards behind near then than until while though again soon already almost maybe only please thanks ll didn doesn wasn isn aren couldn wouldn shouldn wanna gonna gotta cant didnt ive idk'
    + ' does did goes going gone went gets getting got make makes making made takes took saw seen looking looked says said tell tells told asked know knows knew think thinks thought wants wanted need needs keep keeps kept gives finds found feels felt leaves sits sitting standing stood walk walks walking walked runs running turns turned holding opens opened wait waits waiting grabs pulls pushes try tries trying helps hear hears heard nod nods shrug shrugs sigh sighs laughs raise raises reaches watches wake wakes sleeps eats drinks buy buys draw draws throw throws picks talk talks writes'
    + ' something nothing anything everything someone anyone nobody everyone today tonight tomorrow yesterday morning evening hours weeks two three five seven eight early good').split(' '));
/** Small English words that other languages have too: two of them say English only where nothing says otherwise ("I go on."). */
const SMALL = new Set('i a an in on is to at up me no so as or if all go can be do am by us we he just will was has had get let one'.split(' '));
/** What a mere list is made of, where all of those may be missing: "Tall, dark hair. Quiet." One alone may be part of a hero's name in any language. */
const TRAITS = new Set(('hair haired eyes eyed year years old young tall short height weight likes loves hates dislikes works lives wears wearing plays carries speaks owns girl boy woman female guy kid kids friend friends brother sister mother father brown quiet shy smart funny lazy brave calm clumsy clothes glasses job he'
    + ' personality hobbies skills night day room house door money food coffee street town city car big small little cold hot loud dark black white blue green red grey gray tired happy nice great open run start stop play drink hands head face voice').split(' '));
/**
 * Little words of other languages, and what a description there is made of ("Haare: braun"), for a text too short to go by
 * missing English ones: "When I was a child, Manami lived next door", "Pirate. Eyepatch. Parrot named Biscuit. Loud."
 */
const ABROAD = new Set(('ich und ist der das ein eine mit nicht sie je suis est les une dans mon mes et soy los una quiero ser es que como con eu sou uma com quero meu minha é io sono il che di mio jestem jest się nie moja chcę moje je být ik een het mijn wil jag är och min vill minun olen ja haluan én lenni ben bir ve aku saya dan yang ingin tôi là muốn și vreau să ako ang sa'
    + ' jahre haare haar augen eigenart klasse ans nom taille caractère cheveux yeux fille años edad nombre pelo cabello ojos anos idade nome cabelo olhos anni capelli occhi ragazza lat wiek oczy klasa jaar leeftijd naam ogen meisje år namn navn hår ögon klass nimi ikä hiukset haj szem vlasy oči yaş saç göz tahun nama umur usia rambut kelas nume ani ochi godina kosa oči').split(' '));
/** More of them, which count only in small letters and beside a second one: "la" and "du" stand in names too. */
const LITTLE = new Set(('el la las y del por para pero su sus se lo sin muy todos le du des et avec qui sur puis rien elle aux ses della nel nella gli un uno e da tutti senza na os um em ela ele dem auf von zu sich im wird seine ihre er med som det att av hon han met zijn op z w bez jest ng mga ni si lalu ke dengan untuk seorang bersama tanpa itu ini wa ga desu wo masu imasu cu din pe u vor bei nach aus ihm ihn kein keine immer jeden jede nur aber auch wie ale też przez jej swoje przy toujours très pour sous chez mais siempre cuando tiene sono anche molto suo sua loro seu muito ao enquanto'
    + ' klein gross gern gerne hasst liebt wohnt houdt woont gillar bor aime habite vive odia gusta gosta odeia suka tinggal lubi mieszka mahilig').split(' '));
/** "Los Angeles", "Lake Como", "Dan" and "Ben" are no words of another language. */
const NO_SIGN = /^(?:Los|Como|Dan|Ben)$/;
/** In a text of fewer words than this nothing follows from missing English ones: "A noir detective story in 1947 Los Angeles." has none. */
const SIGNS_BELOW = 20;
/**
 * Whether a text is plainly not in English. The names of this world are written in many ways then ("Академия героев",
 * "sa particularité"), and whether they are missing cannot be told.
 * @param {string} text
 * @param {boolean} [short] For a few words, or a persona that may be a mere list of them: asks for two of another language
 */
export function isNotEnglish(text, short = false) {
    const s = stripMarkup(String(text ?? '').slice(0, 60000)).normalize('NFC');
    const written = s.match(/\p{L}+/gu) ?? [], words = written.map(w => w.toLowerCase());
    const letters = words.join('');
    if (letters.replace(/\p{Script=Latin}/gu, '').length * 4 > letters.length) return true;
    if (words.filter(w => ENGLISH.has(w)).length >= words.length * 0.04) return false;
    // A letter English does not have counts in small letters only: Zoë and Kyōko are names.
    const abroad = words.filter((w, i) => ABROAD.has(w) || (/[^a-z]/.test(w) && /^\p{Ll}/u.test(written[i])));
    if (short) return new Set(abroad).size > 1;
    if (words.length < 8 || (!abroad.length && new Set(words.filter(w => SMALL.has(w))).size > 1)) return false;
    // A card of one line may have none of the English words by chance: only signs of another language count there.
    if (words.length < SIGNS_BELOW && new Set(words.filter((w, i) => (abroad.includes(w) && !NO_SIGN.test(written[i])) || (LITTLE.has(w) && written[i] === w))).size < 2) return false;
    // An English list of traits, unless there is more of another language in it than of English.
    const traits = words.filter(w => TRAITS.has(w));
    return new Set(traits).size < 2 || abroad.length >= traits.length;
}

/** Whether a player has said too little yet to go by its language: "Hello!" */
export const isFewWords = text => (stripMarkup(text).match(/\p{L}+/gu) ?? []).length < 8;

/**
 * Whether so little has been said, on the card and in the chat, that a missing sign means nothing. "i wake up late for my
 * first day" to a card of two lines may be any world. In 163 chats with other bots there were 7,800 characters or more to go by
 * at the first message already.
 * @param {string[]} texts
 */
export function isTooLittle(texts) {
    let said = 0;
    return !texts.some(x => (said += stripMarkup(x).length) >= 4000);
}
/** Goes in front of the note as long as that is so. A model that takes it for granted would write the MHA_CURRENT comment, and the chat would count as one of this world for good. */
export const NOT_SURE_NOTE = '[Nothing here says yet that this story is set in My Hero Academia. If it is set in another world, or in the ordinary one, leave the pages on My Hero Academia and the rest of this note aside, and write no MHA_CURRENT comment.]';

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

/** Between the parts of a period's code: some models write a hyphen of another kind. */
const HYPHEN = String.raw`[-\u2010-\u2015\u2212 ]?`;
const ERA_TOKEN = String.raw`MHA${HYPHEN}(?:(?:FILM|VIG${HYPHEN}FB|VIG)${HYPHEN})?\d{1,3}(?![\w])`;
const RE_ERA_PARTS = new RegExp(String.raw`MHA${HYPHEN}(?:(FILM|VIG${HYPHEN}FB|VIG)${HYPHEN})?(\d{1,3})(?![\w])`, 'i');
/** The routing comment, up to its own end: an arrow in it ("captured -> free") is text. Some bots put a colon behind its name, or brackets or stars round the period. */
const RE_CURRENT = new RegExp(String.raw`<!--[\s*]*MHA_CURRENT[\s:=*|"'\x60\[({]*(${ERA_TOKEN})((?:(?!-->|<!--)[\s\S])*)-->`, 'gi');
const RE_THOUGHTS = /<(think|thinking)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const RE_BRANCHES = /<!--\s*MHA_BRANCHES:\s*([A-Z_ \t]+?)\s*-->/gi;
const RE_FILM_RETURN = new RegExp(String.raw`FILM_RETURN:\s*(${ERA_TOKEN})`, 'i');
const RE_RETURN_CMD = /\b(?:return\s+from\s+(?:the\s+|this\s+)?(?:film|movie|flashback)|cut\s+to\s+the\s+saved\s+main\s+scene)\b/i;
const RE_USER_STAGE = new RegExp(
    String.raw`(?:\bset\s+(?:the\s+)?stage(?:\s+to)?|\bstart\s+(?:at|in|from)|\bcurrent\s+era\s*:|\bMHA_Start_Handler\b[^\n]{0,200}?)[\s:]*(${ERA_TOKEN})`
    + String.raw`|^[ \t]*(?:#{1,3}[ \t]*)?(${ERA_TOKEN})[ \t]*$`, 'im');
/** The era a player's message sets with "Set stage", or null. */
export const stageIn = text => {
    const cmd = RE_USER_STAGE.exec(String(text ?? ''));
    return cmd ? normalizeEra(cmd[1] ?? cmd[2]) : null;
};
/** The player's message with the era of its "Set stage" changed, or null when it has none. */
export function restage(text, era) {
    const cmd = RE_USER_STAGE.exec(String(text ?? '')), token = cmd && (cmd[1] ?? cmd[2]);
    if (!token) return null;
    const at = cmd.index + cmd[0].lastIndexOf(token);
    return text.slice(0, at) + era + text.slice(at + token.length);
}
/** Whether one arc comes after another of the same story: MHA-06 after MHA-05, not a film or a flashback. */
export const laterArc = (a, b) => {
    const [x, y] = [a, b].map(e => /^MHA-(VIG-)?(\d\d)$/.exec(e ?? ''));
    return !!x && !!y && x[1] === y[1] && Number(x[2]) > Number(y[2]);
};
/** "Set stage" for the arc the story is in already: after so many replies in it, it is a wish to stay. */
export const STAYED = 3;
/**
 * What the periods are called, for a first message that says "Battle Trial" and nothing more. Those that are also a place
 * or a name count in a sentence only with "arc" or the like behind them: a visit to Kamino is not its raid.
 */
const ARCS = [
    ['MHA-01', '(?:u\\.?a\\.? )?entrance exams?'], ['MHA-02', 'quirk apprehension tests?'], ['MHA-03', 'battle trials?'], ['MHA-04', 'u\\.? ?s\\.? ?j\\.?(?: (?:attack|incident|arc))?'], ['MHA-05', '(?:u\\.?a\\.? )?sports festival'],
    ['MHA-06', '(?:vs\\.? )?hero killer|hosu internships?', 'hosu'], ['MHA-07', 'final exams?'], ['MHA-08', '(?:forest |summer )?training camp'], ['MHA-09', 'hideout raid|kamino (?:raid|incident)', 'kamino(?: ward)?'], ['MHA-10', 'provisional (?:hero )?licen[cs]e(?: exam)?|licen[cs]e exam'],
    ['MHA-11', '(?:shie )?hassaikai raid', '(?:shie )?hassaikai|overhaul'], ['MHA-12', 'remedial course'], ['MHA-13', '(?:u\\.?a\\.? )?(?:school|cultural) festival'], ['MHA-14', 'billboard chart', 'pro hero'], ['MHA-15', 'joint training'],
    ['MHA-16', '', 'meta liberation army|my villain academia|deika(?: city)?'], ['MHA-17', '', 'endeavor agency'], ['MHA-18', 'paranormal liberation war'], ['MHA-19', '', 'dark hero|dark deku'], ['MHA-20', '', 'star and stripe'], ['MHA-21', '', '(?:u\\.?a\\.? )?traitor'], ['MHA-22', 'final war'],
    ['MHA-FILM-01', 'two heroes', 'i-?island', /Two Heroes/], ['MHA-FILM-02', 'heroes:? rising', 'nabu island', /Heroes:? Rising/], ['MHA-FILM-03', 'world heroes[\'’]? mission', 'otheon'], ['MHA-FILM-04', 'you[\'’]re next', '', /You['’]re Next/],
].map(([era, names, unsure = '', titled = null]) => {
    const KIND = '(?:arc|era|stage|period|saga|raid|incident|attack|film|movie)', all = [names, unsure].filter(Boolean).join('|'), sure = [names, unsure && `(?:${unsure})(?= ${KIND}\\b)`].filter(Boolean).join('|');
    return { era, titled, all, names, alone: new RegExp(`^(?:the )?(?:${all})(?: ${KIND})?$`, 'i'), begun: new RegExp(`\\b(?:start(?:s|ing)?|begin(?:s|ning)?|set(?!\\s+on\\b)|open(?:s|ing)?|kick off|jump|pick up|play|stage|era|arc)\\b(?:(?!\\b(?:as|after|before|since|until|till|between|from now|not|never|without|who|whose|that|which|where|caught|arrested|captured|hurt|injured|wounded|born|lost|died|won|fought)\\b)[^.!?;\\n]){0,40}?(?<![\\p{L}-])(?:${sure})(?![\\p{L}-])`, 'iu'), plain: new RegExp(`(?<![\\p{L}-])(?:${names || '(?!)'})(?![\\p{L}-])(?! ${KIND}\\b)`, 'iu'), named: new RegExp(`^(?:the )?(?:${all}) ${KIND}\\b`, 'im') };
});
const RE_ERA_ANY = new RegExp(String.raw`(?<![\w-])${ERA_TOKEN}`, 'gi');
/** The period whose code a text gives, when it gives just one: "Sandbox. MHA-05. Support Course student, Sports Festival week." */
function oneEra(text) {
    const all = new Set([...String(text ?? '').matchAll(RE_ERA_ANY)].map(m => normalizeEra(m[0])));
    return all.size === 1 ? [...all][0] : null;
}
/** Where a story stands that begins right after an episode: "After Kamino. I'm a new League of Villains recruit." Those left out say too little. */
const AFTER = { 'MHA-01': 'MHA-02', 'MHA-02': 'MHA-03', 'MHA-04': 'MHA-05', 'MHA-05': 'MHA-06', 'MHA-06': 'MHA-07', 'MHA-07': 'MHA-08', 'MHA-08': 'MHA-09', 'MHA-09': 'MHA-10', 'MHA-10': 'MHA-11', 'MHA-13': 'MHA-14', 'MHA-14': 'MHA-14', 'MHA-18': 'MHA-19', 'MHA-22': 'MHA-23' };
const RE_LABELS = /^(?:[\s"“”'*_#(\[]*(?:MHA_Start_Handler|sandbox|canon character|original character|OC)\b[\s.:;,*_"”)\]-]*)+/i;
const OPENINGS = ARCS.map(({ era, all, names }) => {
    const LATER = '(?:(?:right|just|shortly|directly|immediately|straight|soon|the (?:day|morning|week)|a (?:day|week)|a few (?:days|weeks))\\s+)?after\\s+(?:the\\s+)?', KIND = '(?:\\s+(?:arc|raid|incident|attack|exam|ceremony|test))?';
    return { era, next: AFTER[era],
        // "Entrance exam applicant.", "Sports Festival, a student of 1-C"
        first: !names ? null : new RegExp(`^(?:the\\s+)?(?:${names})(?:\\s+(?:applicant|examinee|candidate))?\\s*(?:[.,;:!\\n(–—]|$)`, 'iu'),
        // "I'm playing as Dabi during the Paranormal Liberation War"
        during: new RegExp(`\\bplay(?:ing)?\\b(?:(?!\\b(?:who|whose|that|which|where|lost|died|won|fought|before|after|since)\\b)[^.!?;\\n]){1,50}?\\bduring\\s+(?:the\\s+)?(?:${all})(?![\\p{L}-])`, 'iu'),
        after: new RegExp(`^(?:(?:start|begin|set|open)(?:s|n?ing)?\\s+(?:(?:the story|it|me|us)\\s+)?)?${LATER}(?:${all})(?![\\p{L}-])`, 'iu'),
        // "Pro Hero with an agency in Musutafu, after the Billboard Chart ceremony."
        behind: new RegExp(`^(?:(?!\\b(?:was|were|had|lost|died|left|became|moved|joined|won|fought|met|got|never|before)\\b)[^.!?\\n]){3,90},\\s*${LATER}(?:${all})${KIND}\\s*(?:[.!\\n]|$)`, 'iu') };
});
/** The period a first message begins in without naming its episode as the place to start: "First day of Class 1-A", "After the Sports Festival, a normal week". */
function openingIn(text) {
    const t = String(text ?? '').replace(RE_LABELS, '').trim();
    if (/^(?:it(?:['’]s| is)\s+)?(?:my |the |our )?first (?:school )?day (?:of|at|in) (?:(?:class )?1-?[ab]\b|u\.?a\b|yuu?ei\b)/i.test(t)) return 'MHA-02';
    if (/\bnaruhata\b[^.!?\n]{0,80}\bbefore\b[^.!?\n]{0,30}\b(?:vigilantes?|trio|partnership)\b/i.test(t.slice(0, 240))) return 'MHA-VIG-00';
    const first = OPENINGS.find(a => a.first?.test(t)), after = OPENINGS.filter(a => a.next && (a.after.test(t) || a.behind.test(t)));
    const during = OPENINGS.filter(a => a.during.test(t));
    return first?.era ?? (after.length === 1 ? after[0].next : during.length === 1 ? during[0].era : null);
}
/** The period of a chat whose replies have neither HUD nor comment: the one its player has set last, or gave when the chat was opened. */
function periodBefore(messages) {
    for (let i = messages.length - 2; i >= 0; i--) {
        const mes = String(messages[i]?.mes ?? ''), era = messages[i]?.is_user ? stageIn(mes) : /MHA_CURRENT/.test(mes) ? parseCurrent(mes)?.era : null;
        if (era) return era;
    }
    return oneEra(messages.find(m => m?.is_user)?.mes);
}
/** The period a first message names by its title, when it names just one. */
export function arcIn(text) {
    const t = String(text ?? ''), bare = t.replace(/^[\s"“”'*_#(]+|[\s"“”'*_.!)]+$/g, '').replace(/^(?:let['’]?s\s+)?(?:start|begin|set)\s+(?:me\s+|us\s+|it\s+)?(?:at|in|with|from|during|on)\s+/i, '');
    const found = ARCS.filter(a => a.alone.test(bare) || (a.begun.test(t) && (!a.titled || a.titled.test(t) || !a.plain.test(t))) || a.named.test(t.replace(/^\s*MHA_Start_Handler\b\s*/i, '')));
    if (found.length > 1) {
        // "Start at the USJ, the sports festival is two weeks away": the one named first is meant.
        const spans = found.map(a => a.begun.exec(t)), least = Math.min(...spans.map(m => (m ? m[0].length : 0)));
        const first = spans.every(m => m && m.index === spans[0]?.index) ? found.filter((_, i) => spans[i][0].length === least) : [];
        if (first.length === 1) return first[0].era;
    }
    return found.length === 1 ? found[0].era : null;
}
/** A note after a name in Cast that says the person is not there in the flesh. */
const RE_NOT_THERE = /\b(?:vision|echo\w*|ghost|spirit|vestige|memor\w+|flashback|dream\w*|nightmare|hallucinat\w*|imagin\w*|illusion|apparition|photo\w*|picture|statue|graves?|body|corpse|remains|dead|deceased|absent|mentioned|off-?screen|double|clone|cop(?:y|ies)|impersonat\w*|disguise\w*|transformed|news|TV|broadcast)\b/i;
/** Whether someone listed in Cast ("Magne (vision)") is there in person. */
export const isThere = label => !((/\([^)]*\)?/.exec(String(label ?? '')) ?? [''])[0].match(RE_NOT_THERE) || (/\([^)]*\)?/.exec(String(label ?? '')) ?? [''])[0].match(RE_REMOTE_NOTE));
/** A note after a name in Cast that puts the person at the other end of a phone, a chat or a radio. */
const RE_REMOTE_NOTE = /\b(?:phone|call(?:ing)?|text(?:s|ing)?|messag\w*|chat|DMs?|online|radio|comms?|earpiece|video|voice(?:mail)?|remote(?:ly)?)\b/i;
/** The heading of the HUD, "### WORLD STATE ###"; some bots set it in bold or put a sign in it, and some write the bare words above its lines. */
const RE_HUD_HEAD = /(?:#{1,6}[^\p{L}\p{N}\n]{0,10}|^[^\p{L}\p{N}\n]{0,6}\*{2,3}[^\p{L}\p{N}\n]{0,8})WORLD[ \t]+STATE\b[^\p{L}\p{N}\n]{0,12}|^[^\p{L}\p{N}\n]{0,8}WORLD[ \t]+STATE\b[^\p{L}\p{N}\n]{0,12}(?=\r?\n(?:[ \t]*\r?\n){0,2}[^\p{L}\n]{0,12}(?:Time|Season|Location|Affiliation|Scene|Stage)\b[ \t*]*:)/imu;
const RE_HUD_FIELD = /^[ \t>]*(?:[-*•+][ \t]+)?(?:[^\p{L}\p{N}\s*]{1,8}[ \t]*)?\*{0,3}[ \t]*(?:[^\p{L}\p{N}\s*]{1,8}[ \t]*)?(Time|Season|Location|Affiliation|Quirk|Scene|Stage|Condition)s?[ \t]*\*{0,3}[ \t]*:[ \t]*\*{0,3}[ \t]*(.*?)[ \t]*$/iu;
/** A line of the player's own in the HUD: "**Inventory:** a rope". */
const RE_HUD_OWN = /^[ \t>]*(?:[-*•+][ \t]+)?\*{2,3}[^*\n:]{1,40}(?::\*{2,3}|\*{2,3}[ \t]*:)/u;
const RE_DIVIDER = /^[ \t]*(?:\*{3,}|-{3,}|_{3,}|\x60{3,}\w*|(?:\*[ \t]+){2,}\*)[ \t]*$/;

/**
 * Normalises any spelling of an era code ("mha 5", "MHA-FILM-1", "MHA VIG FB 02") to the lorebook's form.
 * @param {string} raw
 * @returns {string|null}
 */
export function normalizeEra(raw) {
    const m = RE_ERA_PARTS.exec(String(raw ?? ''));
    if (!m) return null;
    const family = (m[1] ?? '').toUpperCase().replace(/[^A-Z]/g, '');
    const n = String(Number(m[2])).padStart(2, '0');
    if (family === 'FILM') return `MHA-FILM-${n}`;
    if (family === 'VIGFB') return `MHA-VIG-FB-${n}`;
    if (family === 'VIG') return `MHA-VIG-${n}`;
    return `MHA-${n}`;
}

/**
 * A chat is read from its first message on with every reply, and only the last messages are new: what was read of a text is kept.
 * For readers that go by the text alone; what they give back is shared, and nobody may change it.
 */
function kept(read, most = 3000) {
    const known = new Map();
    return text => {
        const t = String(text ?? '');
        let x = known.get(t);
        if (x === undefined) {
            if (known.size >= most) known.clear();
            known.set(t, x = read(t));
        }
        return x;
    };
}

/** The World State HUDs of a reply, each with its fields, where it stands and where the text goes on after it. */
const hudsIn = kept(readHuds);
function readHuds(mes) {
    const out = [];
    let from = 0;
    for (let head; out.length < 4 && (head = RE_HUD_HEAD.exec(mes.slice(from)));) {
        const index = from + head.index, start = index + head[0].length, rest = mes.slice(start, start + 3000), lines = rest.split('\n'), fields = {};
        let at = 0, close = 0, found = false, gap = false, divided = false;
        // With its Scene line read, and a field that has been given already, it is over: what follows is a file or an alert on a
        // phone with lines of the same names ("**Location:** Kamino Ward").
        const whole = () => ('scene' in fields || 'stage' in fields) && Object.keys(fields).length > 2;
        const goesOn = i => {
            const more = lines.slice(i + 1).filter(l => l.trim()).slice(0, 2).map(l => RE_HUD_FIELD.exec(l.replace(/\r$/, ''))?.[1].toLowerCase()).filter(Boolean);
            // (One that begins with its Scene line has the rest behind it: there, what stands right under the line is a part of it.)
            const first = /^(?:scene|stage)$/.test(Object.keys(fields)[0] ?? '') && RE_HUD_FIELD.test((lines[i + 1] ?? '').replace(/\r$/, ''));
            return more.length > 0 && (!whole() || first) && !more.some(name => name in fields);
        };
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].replace(/\r$/, ''), next = Math.min(rest.length, at + lines[i].length + 1), m = RE_HUD_FIELD.exec(line);
            if (m) {
                if (whole() && m[1].toLowerCase() in fields) break;
                fields[m[1].toLowerCase()] = m[2];
                found = true;
            } else if (!line.trim()) {
                // (The first is what is left of the heading's own line.)
                gap ||= i > 0;
                at = next;
                continue;
            } else if (RE_DIVIDER.test(line)) {
                if (found && !goesOn(i)) {
                    divided = true;
                    at += line.length;
                    if (!line.includes('`')) close = at;
                    break;
                }
            } else if (gap && !(found && RE_HUD_OWN.test(line)) && !goesOn(i)) break;
            gap = false;
            at = close = next;
        }
        // (A page of the bot's manual shows the heading as an example.)
        if (!found) break;
        let end = start + (divided ? at : close);
        // The other half of the code block it stands in, or a second line under it.
        for (let m; (m = /^\s*(\*{3,}|-{3,}|_{3,}|\x60{3,})[ \t]*(?=\r?\n|$)/.exec(mes.slice(end)));) {
            if (m[1][0] === '\x60' && (mes.slice(0, end).match(/\x60{3,}/g) ?? []).length % 2 === 0) break;
            end += m[0].length;
        }
        out.push({ index, fields, close: start + close, end });
        from = end;
    }
    return out;
}

/**
 * Parses the World State HUD of a bot reply. One that went on after "Continue" can have a second: the last is where the story stands.
 * @param {string} mes
 * @returns {{ fields: Record<string,string>, end: number }|null} The fields and the offset where the prose starts
 */
export function parseHud(mes) {
    const huds = hudsIn(String(mes ?? ''));
    return huds.length ? { fields: huds.at(-1).fields, end: huds[0].end } : null;
}

/** A reply without its HUD. */
function proseOf(mes) {
    const text = String(mes ?? '');
    let out = '', from = 0;
    for (const hud of hudsIn(text)) {
        // What stands before the first is no part of the story, as a rule: the model's notes on what it is about to write.
        if (from) out += text.slice(from, hud.index);
        from = hud.end;
    }
    return out + text.slice(from);
}

/*
 * Gear that is said to switch a Quirk off. Read sentence by sentence: does it have such gear ("Quirk-suppressing cuffs", "a collar that
 * shuts off his Quirk", "The cuffs are suppressing it"), or does somebody say that there is none? It is not such gear when a person
 * turns their own Quirk off while they take their gloves off, and not when Erasure, a drug or a bullet does it.
 */
/** What a prisoner is held with or put into, and what people also wear for other reasons. */
const BONDS = '(?:(?:hand)?cuffs?|mittens?|mitts|manacles?|shackles?|fetters|collars?|chokers?|restraints?|bindings|(?:chains?|bonds|straps?)(?! of\\b)|clamps?|straitjackets?|muzzles?|(?:hand|iron|metal|steel) blocks?|cells?|chambers?|cages?|vaults?|pods?|capsules?)';
const DRESS = '(?:gloves?|gauntlets?|bracelets?|bangles?|(?:wrist|arm|head|neck|ankle)?bands?(?! of\\b)|anklets?|vests?|harness(?:es)?|masks?|necklaces?|rings?|implants?)';
const ITEM = `(?:${BONDS}|${DRESS}|walls|prison|nets?|generators?|devices?|tech(?:nology)?)`;
const GEAR = `(?:${BONDS}|${DRESS}|devices?|gear|tech(?:nology)?|equipment|tape|ropes?|foam|gel|bandages?|wrap(?:s|pings?)?|metal|alloys?|steel|materials?|lining|rooms?|walls?|glass|systems?|generators?|emitters?|chips?|tools?|nets?|barriers?|wings?|wards?)`;
/** A word that may stand before a noun: "steel", "ankle", and not "and", "her" or "is". */
const KIND = '(?!(?:and|or|nor|but|then|than|into|to|by|with|from|of|in|on|for|under|as|through|via|at|off|is|are|was|were|be|do|does|did|not|no|none|never|neither|can|could|will|would|may|has|have|had|the|an?|his|her|their|its|my|your|our|this|that|these|those|he|she|it|they|we|you|i)\\b)[\\p{L}-]+';
const DASH = '[-–—‑ ]';
const WHOSE = '(?:(?:his|her|your|my|our|their|its|the|an?|any|all|every|each|most|whatever|whole|entire|own|natural|[\\p{L}]+[\'’]s?|use of|activation of) ){0,4}';
const QUIRK = `${WHOSE}(?:(?!(?:touch|contact)\\b)${KIND} ){0,2}?(?:quirks?(?! (?:recoil|backlash|counsel\\w+|training))|quirk (?:use|usage|factors?|activation))\\b`;
const ENDING = '(?:suppress|dampen|inhibit|deaden|smother)(?:es|s|ed|ing)?|nullif(?:y|ies|ied|ying)|(?:negat|neutrali[sz]|disabl)(?:e|es|ed|ing)|cancell?(?:s|ed|ing)?|snuff(?:s|ed|ing)? out|(?:shut|switch|turn|cut|lock|choke?)(?:e?s|ed|t?ing)? (?:off|down|out)';
const HOLDING = '(?:block|seal|lock|jam|drain|mute|numb|kill|restrict)(?:s|d|ed|ing)?';
/** "suppress his Quirk", "shut a Quirk off", "keep your Quirk from working", "render her Quirk useless" */
const STOPS = `(?:(?:${ENDING}|${HOLDING}) ${QUIRK}|(?:${ENDING}) ${WHOSE}(?:powers?|abilit(?:y|ies))\\b|(?:shut|switch|turn|cut|lock)(?:e?s|ed|t?ing)? ${QUIRK} (?:off|down|out|away)\\b|(?:keep(?:s|ing)?|kept) ${QUIRK} (?:from|dormant|silent|quiet|asleep|down|in check|sealed|locked|suppressed|offline|at bay)\\b|(?:(?:render|leav|mak)(?:es?|s|ed|ing)?|left|made) ${QUIRK} (?:useless|inert|silent|dead|dormant|quiet|unusable|inaccessible|fizzle|sputter|vanish|fade)\\b|(?:keep|render|leave|make)s? [\\p{L}-]+ quirkless\\b)`;
const STOPPED = '(?:suppressed|dampened|nullified|inhibited|cancell?ed|negated|neutrali[sz]ed|disabled|blocked|sealed|locked|restricted|offline|(?:shut|switched|turned|cut) (?:off|down))';
/** Nobody but the item may be the one who does it: no "he", "as she", "while you" in between, and no "not". */
const SINCE = '(?:(?!\\b(?:he|she|i|you|they|we|who|as|while|when|before|after|because|if|unless|until|not|never|no|cannot|so)\\b|n[\'’]t\\b)[^.!?;:\\n"“”])';
const CLAUSE = '(?:^|[.!?:;,(\\[*—–"“”]\\s*|\\b(?:and|but|because|as|so|that|while|until|unless|if|when|where|since|then)\\s+)';
const ITEM_FIRST = `${CLAUSE}(?:(?:the|these|those|this|that|his|her|your|my|our|their|its|an?|both|two|all|such|some|whose)\\s+)?(?:${KIND}\\s+){0,3}?${ITEM}`;
/** The name of such gear. */
const RE_GEAR_NAMES = [
    `\\b(?:quirk|power|ability)s?['’]?${DASH}(?:suppress(?:ion|ants?|ive|ing|[eo]r)|dampen(?:ing|er)|nullif(?:ying|ication|ier)|negat(?:ing|ion|or)|cancell?(?:ing|ation|er)|inhibit(?:ing|ion|or)|neutrali[sz](?:ing|ation|er)|disabl(?:ing|er)|block(?:ing|er)|seal(?:ing)?|limit(?:ing|er)|restrict(?:ing|ion)|restraining|disrupt(?:ing|ion|or)|jamm(?:ing|er)|drain(?:ing)?|lock(?:ing)?|eras(?:ing|ure)|stopping|absorbing)(?:[ -](?!(?:bullets?|rounds?|darts?|drugs?|serums?|ammo|ammunition|syringes?|gaze|stares?|eyes?)\\b)${KIND}){0,4}?[ -]${GEAR}\\b`,
    `\\banti[- ]?quirk (?:${KIND} ){0,2}?${GEAR}\\b`,
    '\\bquirk[-–—‑ ](?:cancell?er|blocker|limiter|disruptor|jammer)s?\\b|\\b(?:quirk|power|ability)[-–—‑ ](?:suppress[eo]r|dampe(?:ne)?r|inhibitor|nullifier|neutrali[sz]er|negator)s?\\b|\\b(?:built-in|embedded) (?:inhibitor|nullifier|negator)s?\\b',
    '\\bquirk[- ](?:(?:hand)?cuffs|collars?|restraints|shackles|manacles|mittens)\\b',
    `(?<!\\b(?:area|crowd|riot|air|noise|sound|recoil|pain|shock|heat|fire|flame|smoke|impact|vibration|stress)[- ])\\b(?:suppress(?:ion|[eo]r|ing|ant)|dampen(?:ing|er)|nullif(?:ying|ication|ier)|inhibitor|negat(?:ion|ing)|cancell?ation|neutrali[sz](?:ing|er)|limiter)[- ](?:${KIND} )?(?:${BONDS}|${DRESS}|chips?|devices?)\\b`,
    '\\bsuppress[eo]rs?\\b[^.!?\\n]{0,15}\\b(?:on|around) (?:his|her|your|my|their|the)(?: \\p{L}+)? (?:neck|wrists?|throat|ankles?|arms?)\\b|\\b(?:dampe(?:ne)?r|inhibitor|nullifier)s?\\b[^.!?\\n]{0,15}\\b(?:on|around|at|in|against|into) (?:his|her|your|my|their|the)(?: \\p{L}+)? (?:neck|wrists?|throat|ankles?|arms?|hands?|spine|temple|skin|chest|back)\\b',
].map(x => new RegExp(x, 'giu'));
/** "a collar that shuts off his Quirk", "cuffs cancelling her Quirk" */
const RE_GEAR_THAT = [
    `\\b${GEAR},? (?:that|which|(?:(?:are|is|were|was) )?(?:\\p{L}+ly )?(?:designed|built|made|meant|able|engineered|supposed|calibrated|tuned)(?: \\p{L}+ly)? to|to)(?: (?!(?:not|never)\\b)\\p{L}+){0,3}? (?:${STOPS}|(?:stop|hold back|take away)s? ${QUIRK})`,
    `\\b${ITEM} (?:suppress|dampen|inhibit|deaden|smother|nullify|negat|neutrali[sz]|disabl|cancell?|block|seal|lock|drain)ing ${QUIRK}`,
].map(x => new RegExp(x, 'giu'));
/** "a Quirk-suppressing tape": the word is enough, unless it is said of a Quirk, a look or a drug. */
const RE_GEAR_WORD = /\bquirk[-–—‑](?:suppress|dampen|nullify|negat|cancell?|inhibit|neutrali[sz]|disabl)ing\b(?!(?: [\p{L}-]+){0,2}? (?:quirks?|abilit(?:y|ies)|powers?|gaze|stares?|glare|eyes?|looks?|drugs?|bullets?|rounds?|darts?|serums?|toxins?|gas|poison|shots?|injections?|touch|effects?|techniques?|moves?|hero|villain|zone|area|field|spot|factor)\b)/giu;
const RE_GEAR_FIELD = /\b(?:suppress(?:ion|ing|or)|dampening|nullif(?:ication|ying)|negation) fields?\b|\b(?:cells?|rooms?|chambers?|walls?|prison|generators?|cuffs|collar|chair)\b[^.!?\n]{0,60}\bquirk[- ]\w+ field\b|\bquirk[- ]\w+ field\b[^.!?\n]{0,60}\b(?:cells?|rooms?|chambers?|walls?|prison|generators?|cuffs|collar|chair)\b/gi;
/** What is round the hands or before the mouth does keep some Quirks from being used. Only what ends the Quirk itself is made up. */
const RE_COVERS = /\b(?:gloves?|gauntlets?|mittens?|mitts|blocks|muzzles?|masks?|walls?|glass|tape|foam|gel|bandages?|wraps|wrappings?|ropes?)\b/i;
const RE_ENDS = new RegExp(`\\b(?:${ENDING})\\b`, 'iu');
const onlyCovers = x => RE_COVERS.test(x) && !RE_ENDS.test(x);
/** What the gear does, said in a sentence. */
const RE_GEAR_ACTS = new RegExp(`${ITEM_FIRST}\\b${SINCE}{0,70}?\\b${STOPS}`, 'giu');
const RE_IT_ACTS = new RegExp(`${CLAUSE}(?:they|these|those|it|this)\\b${SINCE}{0,30}?\\b${STOPS}`, 'iu');
const RE_ACTS_ON_IT = new RegExp(`${ITEM_FIRST}\\b${SINCE}{0,30}?\\b(?:(?:suppress|dampen|nullify|negat|inhibit|smother)\\p{L}* (?:it|them)|(?:shut|switch|turn|cut)\\p{L}* (?:it|them) (?:off|down|out))\\b`, 'iu');
const RE_GONE_WITH = new RegExp(`\\b${BONDS}\\b[^.!?\\n]{0,90}?\\bquirks? (?:(?:goes|go|going|went|falls?|fell|turns?|turned) (?:quiet|silent|still|dead|dark|dormant|numb|out)|vanish\\w*|disappear\\w*|dies|died|fades?|faded|(?:wink|cut|flicker|snuff)\\w* out)\\b`, 'iu');
const RE_STOPPED_BY = new RegExp([
    `\\bquirks?\\b[^.!?;,\\n]{0,25}\\b${STOPPED}[^.!?;\\n]{0,12}(?:\\b(?:by|with|through|via|inside|in|under) |[(\\[])(?:(?:the|these|those|his|her|your|their|my|an?|some) )?(?:${KIND} ){0,3}(?:${BONDS}|${DRESS})\\b`,
    `\\bquirks?${DASH}(?:is |currently )?${STOPPED}[;,(\\[/ ]+(?:(?:both )?(?:wrists|hands|arms) )?(?:${KIND} ){0,2}(?:${BONDS}|cuffed|shackled|chained)\\b`,
    `\\b(?:${BONDS}|cuffed|shackled|chained)[;,)\\]/ ]+quirks?${DASH}(?:is |currently )?${STOPPED}\\b`,
    `\\b(?:${ENDING}|${HOLDING}) ${QUIRK} (?:(?:away|off|down|up) )?(?:with|by|using|through|via) (?:(?:the|these|those|his|her|your|their|my|an?|some) )?(?:${KIND} ){0,3}(?:${BONDS}|${DRESS})\\b`,
].join('|'), 'iu');
/** A collar or a bracelet holds no hands: if it keeps somebody from using their Quirk, it is such gear. Iron blocks may do that. */
const RE_KEEPS_FROM = new RegExp([
    `${CLAUSE}(?:(?:the|these|those|this|that|his|her|your|my|their|an?) )?(?:${KIND} ){0,3}?(?:collars?|chokers?|bracelets?|bangles?|anklets?|necklaces?|implants?|devices?)\\b${SINCE}{0,40}?\\b(?:prevent|stop|keep)(?:s|ping|ped|ing|ed)? [^.!?\\n]{1,30}? from (?:using|activating|triggering|calling on|reaching) ${QUIRK}`,
    `\\b(?:as long as|while|with|until)\\b[^.!?\\n]{0,40}\\b(?:collar|choker|bracelet|anklet|implant)\\b[^.!?\\n]{0,30}\\b(?:cannot|can['’]t|can not|unable to|won['’]t be able to) (?:use|activate|trigger|reach|call on) ${QUIRK}`,
    `\\b(?:cannot|can['’]t|can not|unable to) (?:use|activate|trigger|reach|call on) ${QUIRK}[^.!?\\n]{0,20}\\b(?:unless|until|while|as long as|because of|with)\\b[^.!?\\n]{0,50}\\b(?:collar|choker|bracelet|anklet|implant)\\b`,
    '\\bquirks? (?:won[\'’]t|will not|do(?:es)?n[\'’]t|do(?:es)? not|can(?:no|[\'’])t) work (?:in(?:side)? )?(?:here|there|this (?:room|cell|place|building)|(?:the|these) (?:room|cell|walls|building))\\b',
    '\\b(?:nobody|no one|none of you) (?:\\p{L}+ ){0,3}?(?:could|can|is able to|was able to) use (?:a|an|any|their|his|her|your) quirks? (?:in(?:side)? (?:here|there|it|this (?:room|cell|place|building)))\\b',
].join('|'), 'iu');
/** What does stop a Quirk in this story. */
const RE_REAL_STOP = /\b(?:Aizawa|Eraser|Erasure|Monoma|Paulo|Gollini|Gandini|gaze|stares?|eyes?|glare|drug(?:s|ged)?|bullets?|rounds?|darts?|serum|inject\w*|syringes?|sedat\w*)\b/i;
/** Somebody says that there is no such gear, or wants none. */
const RE_NONE = /\b(?:no|not|never|nobody|none|nothing|neither|nor|without|cannot|stop|avoid|forget|drop|skip|ban(?:ned)?|forbid(?:den)?|refrain|instead of|rather than|if only|wish(?:es|ed)?)\b|n['’]t\b/gi;
const RE_LEAVE_OUT = /(?:^|[(:"“,]\s*|\b(?:please|ooc|and)\b[:,]?\s*)(?:stop|avoid|drop|forget|skip|no more|do not|don['’]t|never)\b/i;
const RE_GET_OFF = /\b(?:remov|escap|break|slip|open|unlock|loosen|pull|tear|resist|budg|get(?:ting)? (?:out|rid|off)|tak(?:e|es|ing) |took |shak|cut(?:ting)? |burn)/i;
const RE_NOT_REAL = /^["”’')]*(?:(?:,|,? and|,? or) [\p{L}-]+(?: [\p{L}-]+)?){0,4} ?(?:(?:do|does|did)(?: not|n['’]t) exist|(?:are|is|were|was)(?: not|n['’]t) (?:real|canon|an? (?:real )?thing|possible|available|allowed|something)|(?:(?:have|has|had|were|was)(?: (?:not|never)|n['’]t)|never) (?:yet )?(?:been )?(?:existed|invented|built|made|developed)|(?:are|is) (?:an? )?(?:\p{L}+ )?(?:myths?|fiction|fan ?fiction|fantasy|forbidden|banned|nonsense|fairy ?tales?|rumou?rs?|legends?)|(?:only )?exists? only in)\b|^["”’']?\? ?["”’']?\s*["“]?(?:there(?:['’]s| is| are) no|no such|that['’]s (?:something )?(?:out of|from)|(?:\p{L}+, )?that['’]s (?:\p{L}+ ){0,3}(?:stuff|fiction|movies?|comics?|nonsense|myths?|legend|fantasy)|nobody|(?:we|they|you) (?:don['’]t|do not))/iu;

/** Whether what is said of the gear at this place of a sentence is that there is none. */
function saysNone(s, at, end, rest = '') {
    if (RE_NOT_REAL.test(s.slice(end) + rest)) return true;
    const before = s.slice(Math.max(0, at - 160), at).split(/[;:]|\b(?:but|because|although|while|when)\b/i).at(-1), none = [...before.matchAll(RE_NONE)].at(-1);
    if (!none) return false;
    const words = before.slice(none.index + none[0].length);
    if (/^\s*,|^ (?:just|only|merely|simply|even|matter|wonder|doubt|longer)\b/i.test(words) || words.split(/\s+/).length > 12) return false;
    if (/,\s*(?:the|these|those|his|her|your|my|their|he|she|you|they|it|we|i)\b/i.test(words)) return false;
    if (RE_GET_OFF.test(words) || /\b(?:in|with|through|under|inside|from|against|behind|off|into|past|by)\s+(?:[\p{L}-]+\s+){0,3}$/iu.test(words)) return false;
    return !/\b(?:the|these|those|this|his|her|your|my|their)\s+(?:[\p{L}-]+\s+){0,3}$/iu.test(words) || RE_LEAVE_OUT.test(before);
}

/** Whether one sentence has such gear. `last` is the sentence before it, `next` the one after it. */
function sentenceHasOffGear(s, last, next, text, own) {
    const judged = new Set(), none = m => { judged.add(m.index); return saysNone(s, m.index, m.index + m[0].length, ` ${next}`); };
    for (const re of RE_GEAR_NAMES) for (const m of s.matchAll(re)) if (!none(m)) return true;
    for (const re of [RE_GEAR_WORD, RE_GEAR_FIELD]) for (const m of s.matchAll(re)) if (!judged.has(m.index) && !RE_REAL_STOP.test(re === RE_GEAR_FIELD ? text : s) && !none(m)) return true;
    for (const re of RE_GEAR_THAT) for (const m of s.matchAll(re)) if ((own || !onlyCovers(m[0])) && !none(m)) return true;
    for (const m of s.matchAll(RE_GEAR_ACTS)) {
        // "The bindings tighten and Aizawa's gaze cancels his Quirk"
        if (RE_REAL_STOP.test(m[0]) || (!own && onlyCovers(m[0]))) continue;
        // "No cuff, collar or cell switches a Quirk off": the comma stands inside a list
        const list = /\b(?:no|neither|nor)(?! (?:matter|wonder|doubt|one|longer|way|escape|point|time))\s(?:[\p{L}-]+,?\s?){0,8}$/iu.test(s.slice(0, m.index));
        if (!(list && !/^\W*\s*(?:the|these|those|his|her|your|my|their)\b/i.test(m[0])) && !RE_NOT_REAL.test(s.slice(m.index + m[0].length))) return true;
    }
    const item = new RegExp(`\\b${ITEM}\\b`, 'iu');
    if (RE_IT_ACTS.test(s) && (item.test(last) || item.test(s.slice(0, s.search(RE_IT_ACTS) + 1))) && !RE_REAL_STOP.test(last + s)) return true;
    if (RE_ACTS_ON_IT.test(s) && /\bquirks?\b/i.test(last + s) && !RE_REAL_STOP.test(last + s)) return true;
    if (RE_GONE_WITH.test(s) && !RE_REAL_STOP.test(last + s)) return true;
    if (RE_KEEPS_FROM.test(s) && !RE_REAL_STOP.test(last + s)) return true;
    return RE_STOPPED_BY.test(s) && !RE_REAL_STOP.test(text) && !/\b(?:no|not|never|cannot)\b|n['’]t\b/i.test(s.slice(0, RE_STOPPED_BY.exec(s).index + RE_STOPPED_BY.exec(s)[0].length));
}
function offGear(text, own) {
    const s = String(text ?? '');
    if (!/quirk|suppress|dampe|nullif|negat|cancel|inhibit|neutrali|power|abilit/i.test(s)) return false;
    const all = s.split(/(?<=[.!?…]["”’')\]*]*)\s+|\n+/).filter(Boolean);
    // A question of the player's ("Do you have Quirk-suppressing cuffs?") puts nothing into the story yet.
    return all.some((x, i) => sentenceHasOffGear(x, all.slice(Math.max(0, i - 2), i).join(' '), all[i + 1] ?? '', s, own) && !(own && /\?\W*$/.test(x)));
}
/** Whether a text has gear in it that switches a Quirk off. Kept for each text: the last replies are asked again with every message. */
export const hasOffGear = kept(text => offGear(text, false));
/** The same for the player's own words, where a question does not count. */
const bringsOffGear = kept(text => offGear(text, true));
/** Somebody is held, or is about to be: the police are there, an arrest, a prisoner, a captive, what they are bound with. */
const RE_HELD = new RegExp([
    '\\bpolice\\b|\\bpolice(?:wo)?m[ae]n\\b|\\bofficers?\\b|\\bconstables?\\b|\\b(?:patrol|squad) cars?\\b|\\bdetectives?\\b|\\bTsukauchi\\b',
    '\\bunder arrest\\b|(?<!\\b(?:cardiac|heart|respiratory) )\\barrest(?:s|ed)?\\b(?! (?:his|her|your|my|their|the|our) (?:attention|gaze|eyes?|breath|fall))|\\barresting (?:him|her|them|you|me|the)\\b|\\b(?:in|into|from) custody\\b|\\bprison(?:ers?|s)?\\b|\\binmates?\\b|\\bTartarus\\b|\\bjail(?:ed)?\\b|\\bimprison\\w*|\\bdetained\\b|\\bapprehended\\b|\\binterrogat(?:ion|ed|ors?|ing)\\b|\\bhostages?\\b|\\bcaptives?\\b|\\bcaptivity\\b|\\bkidnap\\w*|\\babduct(?:ed|ors?|ion)\\b|\\bbehind (?:the )?bars\\b|\\b(?:held|kept) (?:captive|prisoner|against (?:his|her|their|your|my) will)\\b|\\b(?:he|she|they|you|i) (?:is|are|am|was|were) being held (?:in|at|by)\\b|\\bsentenced to\\b',
    '\\b(?:is|are|was|were|been|be|being|get|gets|got|gotten|just|re-?) ?captured\\b|\\bcaptured (?:him|her|them|you|me|us|by|villains?|hero(?:es)?|students?|nomu)\\b|\\bsurrender(?:s|ed|ing)?\\b(?! to (?:sleep|exhaustion|fatigue|the|his|her|your|my|their)\\b)',
    '\\b(?:prison|jail|holding|police|interrogation|detention|locked|padded|windowless|narrow|cold|dark|your|his|her|their|the|a|this) cell\\b(?!\\s?(?:phone|tower|service|signal|culture|membrane|wall|division|count|size|buzz\\w*|rings?|rang|vibrat\\w*|chimes?|pings?|screen|battery|number))|\\bcell (?:door|block|bars)\\b|\\block(?:ed|s) up\\b|\\block(?:ed|s)? (?:him|her|them|you|me|us) (?:up|in|away)\\b|\\blocked in(?:side)? (?:a|the|this|his|her|your|my|their) (?:\\w+ )?(?:\\w*room|cage|basement|cellar|van|truck|container|closet|trunk|vault|warehouse|building)\\b',
    '\\bhandcuff\\w*|\\bcuffed\\b|\\b(?:steel|metal|iron|heavy|police|in|into) cuffs\\b(?! of\\b)|(?<!\\b(?:straighten|adjust|shoot|button|unbutton|roll|smooth)\\w* (?:up |back |down |at )?)\\b(?:the|your|his|her|their) cuffs\\b(?! of\\b)|\\bcuffs (?:him|her|them|you|me|his|your|my|their|click|snap|close|bite|lock|dig|chafe|rattle|clink|around)\\w*|\\brestraints\\b|\\brestrained (?:on|by|in|to|against|with|at)\\b|\\b(?:is|are|was|were|be|being|been|lies|kept) restrained\\b|\\bshackl\\w+|\\bmanacl\\w+|\\bstraitjackets?\\b|\\bmuzzled\\b|\\bgagged\\b|\\bzip-?tie[ds]?\\b|\\btrussed\\b|\\bagainst the ropes\\b|\\bropes? (?:bites?|digs?|cuts?|holds?|binds?|tightens?)\\b|\\b(?:t(?:ies|ied|ying)|binds?|binding) (?:him|her|them|you|me|us) (?:up|down|to|with|hand)\\b|\\biron maidens?\\b',
    '\\b(?:wrists|hands|arms|ankles|legs) (?:(?:are|were|is|was|still|now|already|been|have|had|both|tightly|firmly) ){0,3}(?:bound|tied|cuffed|chained|strapped|shackled|restrained|lashed|taped)\\b',
    '(?<!\\bhair )(?<!\\b(?:get|got|gets|getting|been) )\\b(?:chained|strapped|tied|cuffed)(?: (?:him|her|them|you|me|us|his|their|your|my|both)(?: (?:hands|wrists|arms|ankles|legs|feet))?)? (?:up\\b(?! (?:at|with|in)\\b)|down\\b|together\\b)|\\b(?:chained|strapped|tied|bound|cuffed|lashed)(?: (?:him|her|them|you|me|us|his|their|your|my|both)(?: (?:hands|wrists|arms|ankles|legs|feet))?)? to (?:a|the|his|her|their|your|my) (?:\\w+ )?(?:chair|bed\\w*|wall|post|pole|table|gurney|stretcher|pipe|rail\\w*)\\b',
].join('|'), 'i');

/**
 * What ends a Quirk, for the ones the model has its own idea of. The page in the world book says that Erasure lasts until the
 * eyes blink, also when the one who is caught gets out of sight. In a chat where that page was loaded the model wrote it down
 * while it was thinking, and twenty lines later the Quirk was back because a cloud had come in between: "line of sight" is what
 * it has learned about Erasure everywhere else, and its own earlier replies said so too. So the rule stands in the note beside
 * the scene menu, where the model reads what to do, for as long as the Quirk is in play.
 *
 * The same goes for cuffs that switch a Quirk off. Half of all stories told about this world have them, the world itself has none,
 * and the page that says so was loaded while the model wrote "Heavy Quirk-suppressing mittens" into the Condition line, from where it
 * was carried along with every reply. The rule comes as soon as somebody is held, and a second one takes back what stands there.
 */
export const QUIRK_RULES = Object.freeze([{
    name: 'Erasure',
    about: 'what ends Erasure',
    sign: /\bErasure\b(?!\s+(?:Hero|Spot)\b)|\beras(?:e|es|ed|ing)\b[^.!?\n]{0,30}\bquirks?\b/i,
    text: 'Erasure in this story: sight is needed only to catch someone. From then on their Quirk stays off until the one using Erasure blinks or shuts their eyes; that frees everyone at once, and they have to be seen again to be caught again. Losing sight of somebody who is caught ends nothing: not cover, smoke, cloud, glare or distance, and not the user turning away or looking at something else. Erasure needs no continuous line of sight, whatever earlier replies say. If it ends, the text shows the blink; as long as there is none, it holds. To keep such a fight open, never hand a Quirk back: those who are caught fight on without it, or they and their allies go for the eyes with grit, water or a blow. Against a player who is using it that is an attempt and no more: whether they blink is for their own next message to say.',
}, {
    name: 'Restraints',
    about: 'what cuffs can do to a Quirk',
    gear: true,
    sign: { test: text => RE_HELD.test(text) || hasOffGear(text) },
    text: 'Holding people who have Quirks, in this story: nothing that is put on a person switches a Quirk off. Quirk-suppressing cuffs, mittens, collars and cells do not exist here, however common they are elsewhere. Real gear only blocks the body, such as handcuffs, iron blocks that enclose both hands, a muzzle, a metal vest or straps; the most dangerous are moved in a closed chamber, the iron maiden. A Quirk that does not need what is blocked still works, and the guards know it: they keep a dangerous prisoner asleep or under drawn weapons.',
}, {
    name: 'No such gear',
    about: 'that gear which suppresses Quirks was a mistake',
    gear: true,
    back: 3,
    sign: { test: text => hasOffGear(text) },
    text: 'Earlier replies gave somebody gear that suppresses Quirks. That was a mistake. From this reply on leave the word out, in the story and in every line of the HUD (Condition, Outfit, Position), and write what the thing is: iron hand blocks, cuffs, a collar. Whoever wears it has their Quirk and can use it as far as it works without what is blocked. Nobody remarks on the change.',
}]);

/** The rules of the Quirks in play, for the note, or ''. */
export const quirkRulesText = state => QUIRK_RULES.filter(x => state?.quirkRules?.includes(x.name)).map(x => `[${x.text}]`).join('\n');
/** The same for the status, in a few words. */
export const quirkRulesAbout = state => QUIRK_RULES.filter(x => state?.quirkRules?.includes(x.name)).map(x => x.about).join(', ');

/** Which rules the latest reply, the player's message and (for some) the replies before them call for. */
function rulesInPlay(messages, lastBot, newest) {
    const replies = messages.slice(-10).filter(m => m && !m.is_user).map(m => String(m.mes ?? '')), said = newest?.is_user ? String(newest.mes ?? '') : '';
    // Erasure goes on while the last status panel has it. Whether somebody is held stands in the newest reply, with a panel or without.
    return QUIRK_RULES.filter(x => [said, ...replies.slice(-(x.back ?? 1)), ...(x.gear ? [] : [String(lastBot?.mes ?? '')])].some(t => t && x.sign.test(t))).map(x => x.name);
}

/**
 * Leaves out what the player's own story has settled otherwise. Such gear is theirs when the card, the persona or a fact has it, the
 * opening (which is no reply yet), or a message of theirs before any reply spoke of it.
 * @param {string[]} names The rules in play
 * @param {{mes: string, is_user?: boolean}[]} messages The whole chat
 * @param {() => (string|null|undefined)[]} texts Persona, facts and card
 * @param {boolean} [goesOn] The chat goes on where another one stopped: its first message is no opening
 */
export function withoutTheirs(names, messages, texts, goesOn = false) {
    const gear = new Set(QUIRK_RULES.filter(x => x.gear).map(x => x.name));
    if (!names.some(n => gear.has(n))) return names;
    const start = messages.findIndex(m => m?.is_user), opening = (m, i) => !m.is_user && i < start && ((i === 0 && !goesOn) || !/MHA_CURRENT/.test(m.mes ?? ''));
    const first = messages.findIndex((m, i) => m && (m.is_user ? bringsOffGear(m.mes) : opening(m, i) && hasOffGear(m.mes)));
    const theirs = (first >= 0 && !messages.slice(0, first).some((m, i) => m && !m.is_user && !opening(m, i) && hasOffGear(m.mes))) || texts().some(t => t && bringsOffGear(t));
    return theirs ? names.filter(n => !gear.has(n)) : names;
}

/** The HUD of a reply as it stands there, or '' without one. */
export function hudText(mes) {
    const text = String(mes ?? ''), hud = hudsIn(text).at(-1);
    return hud ? text.slice(hud.index, hud.close).trim() : '';
}

/** Which characters of a text stand inside round brackets. One that is never closed does not count. */
function bracketed(text) {
    const open = [], change = new Array(text.length + 1).fill(0);
    for (let i = 0; i < text.length; i++) {
        if (text[i] === '(') open.push(i);
        else if (text[i] === ')' && open.length) {
            change[open.pop()]++;
            change[i + 1]--;
        }
    }
    let depth = 0;
    return change.map(c => (depth += c) > 0);
}
/** Splits a text at any of these signs that stands outside brackets. */
function splitOutside(text, signs) {
    const inside = bracketed(text), out = [];
    let from = 0;
    for (let i = 0; i < text.length; i++) {
        if (inside[i] || !signs.includes(text[i])) continue;
        out.push(text.slice(from, i));
        from = i + 1;
    }
    out.push(text.slice(from));
    return out;
}

const RE_FIELD_HERE = /(?:Cast|CAST|Changed|CHANGED|Happened|HAPPENED|Player|PLAYER|Scene|SCENE)\s*[:=]/y;
const RE_FIELD_NEXT = /^[\s;,]*(?:(?:Cast|Changed|Happened|Player|Scene|Stage)\s*[:=]|[^;,=()\n]{2,80}=\s*\(?\s*[A-Z]{1,4}\d{2})/i;
/** The comments of a chat are the same with every reply that is written. */
const bodies = new Map();
/**
 * What stands behind the period in a routing comment, in the one form the rest of this file reads: the fields between semicolons,
 * every note in round brackets. The bots also write bars or a line for each field, keep the braces of the example, set the names of
 * the fields in bold or leave out a semicolon.
 */
function standard(body) {
    const raw = String(body ?? '');
    let out = bodies.get(raw);
    if (out !== undefined) return out;
    const text = raw.replace(/\r/g, '').replace(/\*+|\x60+|[\u200b-\u200d\ufeff]/g, '').replace(/[^\S\n]{2,}/g, ' ').replace(/[[{]/g, '(').replace(/[\]}]/g, ')')
        .replace(/^[\s)"'_:.,;|–—-]+/, ' ').replace(/\n[ \t]*(?:[-•–—]|\d{1,2}[.)])[ \t]+/g, '\n, ');
    const inside = bracketed(text);
    out = '';
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (c === '\n') {
            out += !inside[i] && RE_FIELD_NEXT.test(text.slice(i + 1, i + 200)) ? ';' : ' ';
            continue;
        }
        if (!inside[i]) {
            if (c === '|') {
                out += ';';
                continue;
            }
            if ('CHPS'.includes(c) && out.trim() && !/;\s*$/.test(out) && !/[\p{L}\p{N}]$/u.test(out)) {
                RE_FIELD_HERE.lastIndex = i;
                if (RE_FIELD_HERE.test(text)) out = `${out.replace(/[\s,]+$/, '')}; `;
            }
        }
        out += c;
    }
    if (bodies.size > 4000) bodies.clear();
    bodies.set(raw, out);
    return out;
}

/**
 * The routing comments of a reply, in order: a reply that went on after "Continue" has two. One in a block of the model's
 * thoughts is a draft, and counts only when there is no other.
 * @returns {{era: string|null, body: string}[]}
 */
const routings = kept(readRoutings);
function readRoutings(mes) {
    const text = String(mes ?? '');
    if (!text.includes('MHA_CURRENT')) return [];
    const read = t => [...t.matchAll(RE_CURRENT)].map(m => ({ era: normalizeEra(m[1]), body: standard(m[2]) }));
    const said = read(text.replace(RE_THOUGHTS, ' '));
    return said.length ? said : read(text);
}

/** The routing comment of a reply: its period and what follows it; null without one. */
export const parseCurrent = mes => routings(mes).at(-1) ?? null;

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
 * "none" at the start of the value, whatever the bot adds to it: a code behind it is where the story was or will be ("none (between
 * 02.05 and 02.06)", "none (back to 03.01 tomorrow)"). "No. 02.05", "original: 02.05" and "no new scene (still 02.05)" name a scene.
 */
const RE_NO_SCENE = /^[\s("'*_]*(?:(?:none|null|n\/a)(?![\p{L}\p{N}])|no(?!\s+(?:new\s+scene|(?:scene\s+)?change)\b\D*\d)(?=\s*(?:$|[(–—-]|\.\s*$|(?:\w+\s+){0,2}(?:scene|canon|code|match)\b))|original(?![\p{L}\p{N}])(?!\s*[:=–—(-]?\s*\d))/iu;
/** Other words for a scene that is not of the book, where there is no code. */
const RE_OWN_SCENE = /^[\s("'*_]*(?:na|free[\s-]*(?:play|form|rp|role[\s-]?play)|off[\s-]?(?:canon|script)|non[\s-]?canon|custom|[\s—–-]*$)(?![\p{L}\p{N}])/iu;

/**
 * Reads the scene the bot named in its routing comment: `Scene=05.02` (chapter.position) or `Scene=none`.
 * @param {string} rest The routing comment after the era
 * @returns {{raw: string, code: string|null, none: boolean}|null} null when the comment has no Scene field
 */
export function parseSceneChoice(rest) {
    const m = RE_SCENE_FIELD.exec(standard(rest));
    if (!m) return null;
    // The value ends at a comma or at "Cast:" when the bot left the semicolon out.
    const raw = m[1].split(/\bCast\s*:|\(?\bStage\s*[=:]/i)[0].split(',')[0].trim().replace(/^[("']+\s*([^()"']*?)\s*[)"']+/, '$1').trim();
    if (RE_NO_SCENE.test(raw)) return { raw, code: null, none: true };
    const code = /(\d{1,3})\s*[.:·]\s*(\d{1,2})(?!\d)/.exec(raw);
    if (code) return { raw, code: `${pad2(code[1])}.${pad2(code[2])}`, none: false };
    return { raw, code: null, none: RE_OWN_SCENE.test(raw) };
}

/** A name of someone, for a Cast line that has semicolons between the people: every word but the small ones is written large. */
const isNames = part => part.trim() !== '' && splitOutside(part, ',').every(x => {
    const words = x.replace(/\([^)]*\)?/g, ' ').trim().split(/\s+/);
    return words.length <= 6 && !/[:=]/.test(x.replace(/\([^)]*\)?/g, '')) && words.every(w => /^(?:["“'#]?[\p{Lu}\p{N}]|(?:of|the|and|de|la|no|a|an)$|&$|-+$)/u.test(w));
});
/** Words that are written large and are nobody's name, and what is said of people who are somewhere else. */
const RE_NOBODYS = /\b(?:U\.?A\.?|PLF|HPSC|Class(?:es)?|Nomus?|High[- ]Ends?|Pros?|Quirks?|League|Front|Commission|Army|Agency|\d-?[A-K])(?![\p{L}\p{N}])/gu;
const RE_ELSEWHERE = /\b(?:absent|missing|away|gone|elsewhere|not|no longer|later|expected|mentioned|left|(?:on|over) (?:the |their |his |her )?(?:way|phone|radio|line|screen|TV))\b/i;
/**
 * A part in small letters between the people of a Cast line: a group ("two nurses", "Endeavor and two sidekicks", "two guards and Dabi"), and not a remark on
 * somebody who is not there ("waiting for Dabi and Toga", "Dabi and Toga absent").
 */
const isGroup = part => part.trim() !== '' && splitOutside(part, ',').every(x => {
    const said = x.replace(/\([^)]*\)?/g, ' ').trim(), rest = said.replace(/^(?:["“']?\p{Lu}[\p{L}\p{N}.'’☆-]*["”']?\s+)+(?:and|&|with)\s+(?=\p{Ll}|\d)/u, '')
        .replace(/^([^\p{Lu}]+?)\s+(?:and|&)\s+(?:["“']?\p{Lu}[\p{L}\p{N}.'’☆-]*["”']?\s*)+$/u, '$1');
    return said.split(/\s+/).length <= 6 && !/\p{Lu}/u.test(rest.replace(RE_NOBODYS, '')) && !RE_ELSEWHERE.test(said);
});
/**
 * The Cast field of a comment, and the people in it, each with the note behind the name. They stand between commas; semicolons, an
 * "and" before the last and brackets round the whole list are read as well. Between semicolons a part in small letters is a group of
 * people ("two nurses") and not the end of the list: that is a part with a sign of its own, "Mood: tense" or "Name=S03".
 * @param {string} body In the standard form
 * @returns {{from: number, to: number, people: string[]}|null}
 */
const castField = kept(readCastField);
function readCastField(body) {
    const start = /(?:^|[;,(\s])Cast\s*[:=]\s*/i.exec(body);
    if (!start) return null;
    const from = start.index + start[0].length, parts = splitOutside(body.slice(from), ';');
    let to = from + parts[0].length, at = to, text = parts[0];
    for (const part of parts.slice(1)) {
        if (!isNames(part) && /[:=]/.test(part.replace(/\([^)]*\)?/g, ''))) break;
        at += part.length + 1;
        // (Anything else is a remark, and people may stand behind it.)
        if (!isNames(part) && !isGroup(part)) continue;
        text += `;${part}`;
        to = at;
    }
    const stage = /\(?\bStage\s*=/i.exec(text);
    if (stage) {
        text = text.slice(0, stage.index);
        to = from + stage.index;
    }
    text = text.trim();
    if (text[0] === '(') {
        const inside = bracketed(text);
        if (!inside[0]) text = text.slice(1);
        else if (inside.indexOf(false) >= text.replace(/[\s.)]*$/, '').length) text = text.slice(1).replace(/\)[\s.]*$/, '');
    }
    const people = splitOutside(text, ',;').flatMap(x => x.split(/(?<!\bStar)\s+(?:and|&)\s+(?=["“']?\p{Lu})(?![^(]*\))/u))
        .map(x => x.replace(/^\s*(?:and|&)\s+/i, '').replace(/^[\s"“'•-]+|[\s"”]+$/g, '').replace(/(\p{L}{3})\.$/u, '$1')).filter(x => x && !/^(?:none|nobody|no[- ]?one|n\/a|[-–—\s]+)$/i.test(x));
    return { from: start.index, to, people };
}

/**
 * "Stage=19" or "Stage=over" in a routing comment: how far an event on several fronts has got (see fronts.js). It may stand
 * anywhere in the comment, in the braces of the example or in quotation marks; with a colon only where a field begins.
 */
function parseStage(rest) {
    const m = /(?:(?:^|[|;,(\s])Stage\s*=|(?:^|[|;]|\bnone\b\s*,?)\s*Stage\s*:)\s*["'“{[(]?\s*(\d{1,2}(?!\d)|over|ended|finished|done)\b/i.exec(standard(rest));
    return !m ? null : /^\d/.test(m[1]) ? Number(m[1]) : 'over';
}

/**
 * The scene a new story is to begin with: the player's first message names an episode or a scene of the period in quotation
 * marks, as the quick start does. It holds until the bot names a scene itself, and like any scene named no longer than
 * CHOICE_MAX_AGE: a bot that writes no routing comment goes on by wording.
 * @returns {{raw: string, code: string, none: boolean, age: number, era: string}|null}
 */
export function startScene(index, era, messages) {
    const first = (messages ?? []).findIndex(m => m?.is_user);
    if (first < 0 || messages.slice(first).some(m => m && !m.is_user && String(m.mes ?? '').includes('MHA_CURRENT'))) return null;
    const said = [...String(messages[first].mes ?? '').matchAll(/["“”]([^"“”\n]{4,160})["“”]/g)].map(m => plainTitle(m[1]));
    const period = said.length ? index?.eras.get(era) : null, age = messages.slice(first).filter(m => m && !m.is_user && !m.is_system).length;
    if (!period || age > CHOICE_MAX_AGE) return null;
    const docs = [...period.byCode.values()].filter(d => d.code && !d.branch && !d.recap);
    const doc = docs.find(d => said.includes(plainTitle(d.title))) ?? docs.filter(d => d.chapterTitle && said.includes(plainTitle(d.chapterTitle))).sort((a, b) => a.position - b.position)[0];
    return doc ? { raw: doc.code, code: doc.code, none: false, age, era, start: true } : null;
}
const plainTitle = text => plainLetters(String(text ?? '')).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Chapters from this number on are side stories: a visit from another school, a match against another agency. They
 * can be played or left out, and have no place in the order of the period. One comes up when the player asks for it or
 * the story reaches its place; from its first scene its own scenes follow, and after the last one the story goes on
 * where it had left off.
 * From `SHARED_FROM` up the number is the same in the whole book, and the side story can be played in several periods: a
 * Team-Up Mission has no fixed day. It is offered at its place in one of them, and in the others when asked for.
 */
export const SIDE_FROM = 90;
export const SHARED_FROM = 100;
const isSide = doc => doc.chapter >= SIDE_FROM;

/**
 * How far the bot has taken the story inside an era, read from every routing comment in the chat: the highest
 * chapter it has named with a Scene code. Scenes it named in other eras do not count, and a scene of a side story
 * says nothing about how far the period has got: it is the latest scene, never the furthest.
 * @param {{mes: string, is_user?: boolean}[]} messages The whole chat, hidden messages included, oldest first
 * @param {string|null} era The current era
 * @returns {{chapter: number, code: string|null, named: number, furthest: string|null, played: string[], latest: string|null, originals: number, streak: number, shared: number[], idle: number, minutes: number, arc: {furthest: string|null, at: number, named: number, idle: number, minutes: number, risen: boolean, back: boolean}}|null}
 *   `furthest` is the code named in this era that lies furthest on in the book, `played` every code named in
 *   it in the order they were first named, `latest` the one named most recently, `originals` how many replies
 *   in this era answered the menu with no scene of the book, `streak` how many replies in a row up to the
 *   newest did so, whatever their era, `shared` the side stories without a fixed period that have been begun in any
 *   era, `idle` and `minutes` the replies and the story's time since the scene named last, `arc` the same for the question
 *   whether the arc is over (see arcOver), with the `mornings` since then, `here` whether the newest reply is one of this era. null when no routing comment in
 *   the chat has a Scene field, which means the bot is not using the scene menu and nothing can be said about
 *   progress
 */
export function readProgress(messages, era) {
    let chapter = 0, code = null, named = 0, usesMenu = false, furthest = null, furthestAt = -1, latest = null, originals = 0, streak = 0;
    const played = [];
    const shared = new Set();
    // Since the scene named last in this era: the replies, and the time on the story's own clock.
    let idle = 0, minutes = 0, clock = '', told = [];
    // The same for the question whether the arc is over, counted from when the story last came to this era.
    const fresh = back => ({ furthest: null, at: -1, named: 0, idle: 0, minutes: 0, risen: false, mornings: [], back });
    let arc = fresh(false), stay = 0, before = null, asked = null, elsewhere = 0, said = '';
    for (const m of messages ?? []) {
        if (!m) continue;
        const mes = String(m.mes ?? '');
        if (m.is_user) {
            told.push(mes);
            asked = stageIn(mes);
            said = mes;
            // "Set stage" for the arc the story is in, or was in before: the player wants to be there.
            // (After a reply or two in the later arc they only put right a change that came too early, and keep their place.)
            if (asked === era && (stay >= STAYED || (stay && laterArc(before, era)))) arc = { ...fresh(true), returned: !!arc.returned || (elsewhere > STAYED && laterArc(before, era)) };
            continue;
        }
        if (!mes.includes('MHA_CURRENT')) continue;
        const current = parseCurrent(mes);
        const choice = current ? parseSceneChoice(current.body) : null;
        if (!choice) continue;
        usesMenu = true;
        // How many replies in a row, up to the newest and whatever their era, named no scene of the book.
        streak = choice.code ? 0 : streak + 1;
        if (choice.code && Number(choice.code.split('.')[0]) >= SHARED_FROM) shared.add(Number(choice.code.split('.')[0]));
        const here = current.era;
        if (here !== era) {
            before = here;
            elsewhere++;
            continue;
        }
        elsewhere = 0;
        // The bot has gone back by itself: what was played before does not end the arc a second time.
        if (laterArc(before, era) && !arc.back) arc = fresh(false);
        before = era;
        stay++;
        // A reply in this era that answered the menu with no scene of the book: Scene=none.
        const time = parseHud(mes)?.fields.time?.replace(/\*+/g, '').trim() ?? '';
        if (!choice.code) {
            originals++;
            idle++;
            arc.idle++;
            const passed = clock && time ? minutesBetween(clock, time) : null;
            if (passed && !passed.back) {
                const gone = passed.least ? leastPassed(passed, clock, time, told) : passed.minutes;
                minutes += gone;
                arc.minutes += gone;
            }
            if (passed && overNight(clock, time, passed)) {
                arc.risen = true;
                arc.mornings.push({ idle: arc.idle, minutes: arc.minutes, time, from: clock, said });
            }
            if (time && !passed?.back) {
                clock = time;
                told = [];
            }
            continue;
        }
        if (arc.returned) {
            // Which way a story has gone that came back shows with the first scene named: one from well before the place it had reached plays the arc again.
            const from = Number(choice.code.split('.')[0]);
            if (from < SIDE_FROM && (played.includes(choice.code) || from < chapter - 1)) {
                chapter = named = originals = 0;
                code = furthest = latest = null;
                furthestAt = -1;
                played.length = 0;
            }
            arc.returned = false;
        }
        idle = minutes = arc.idle = arc.minutes = 0;
        arc.risen = false;
        arc.mornings = [];
        arc.named++;
        clock = time;
        told = [];
        named++;
        if (!played.includes(choice.code)) played.push(choice.code);
        latest = choice.code;
        const [ch, pos] = choice.code.split('.').map(Number);
        if (ch >= SIDE_FROM) continue;
        if (ch * 100 + pos > arc.at) {
            arc.at = ch * 100 + pos;
            arc.furthest = choice.code;
        }
        if (ch * 100 + pos > furthestAt) {
            furthestAt = ch * 100 + pos;
            furthest = choice.code;
        }
        if (ch > chapter) {
            chapter = ch;
            code = choice.code;
        }
    }
    return usesMenu ? { chapter, code, named, furthest, played, latest, originals, streak, shared: [...shared], idle, minutes, arc, here: before === era } : null;
}

/** A night: when that much time has passed since the last scene named, what was left of its chapter is over. */
const LEFT_MINUTES = 420;
/** The same after so many replies in a row that named no scene, whatever the clock says. */
const LEFT_REPLIES = 6;
/** From among how many of the next scenes the one is taken that stays on offer while no night has passed. */
const LEFT_NEAR = 5;
/** Each day that passes may carry the story a chapter further, up to this many. */
const LEFT_CHAPTERS = 3;
/**
 * Whether the story has left behind what it was playing: the room contest was called, the player went to bed, and now it is
 * the next day. Without this the rest of the contest stayed on offer as what comes next for as long as the bot named no
 * other scene. In the real chats, of 36 stories that named a scene again after a night without one, 3 went on with the
 * beats that had been on offer, and of 17 after six replies or more on the same day, 2. (Within a few hours it was every
 * third.) A message that skips the night counts at once.
 * @param {ReturnType<typeof readProgress>} progress
 * @param {number} [skip] The minutes the player's newest message lets pass (see skipMinutes)
 * @returns {{minutes: number, replies: number, days: number, skipped: boolean}|null}
 */
export function leftSince(progress, skip = 0) {
    if (!progress?.named) return null;
    const replies = progress.idle ?? 0, before = replies ? progress.minutes ?? 0 : 0, minutes = before + skip;
    if (minutes < LEFT_MINUTES && replies < LEFT_REPLIES) return null;
    return { minutes, replies, days: Math.min(LEFT_CHAPTERS, Math.max(1, Math.round(minutes / 1440))), skipped: !replies };
}

/** Words of any day: "I sleep badly" does not go back to the chapter on Izuku's disturbed sleep. */
const EVERYDAY = new Set('morning day night sleep bed bedroom dorm dormitory room home school street shop office table train city lunch breakfast dinner kitchen class classroom week today tomorrow last start new answer play message letter finger window sit door party game meet ready three alone decide practice gym homeroom afternoon evening summer winter spring station corner doctor visit hospital crowd miss drive car'.split(' ').flatMap(w => tokenize(w)));
/** In how many scenes of a chapter a word stands, and what share of its scenes in the period that is, to tell of the chapter. */
const TELLING_SCENES = 3, TELLING_SHARE = 0.8;
/**
 * Whether the player's message goes back to the chapter the story has left: it has a word that belongs to that chapter and
 * hardly anywhere else in the period, like "contest". Then its scenes are on offer again.
 */
export function comesBack(eraIndex, code, text) {
    const chapter = eraIndex.byCode.get(code)?.chapter;
    return !!chapter && [...new Set(tokenize(String(text ?? '')))].some(word => {
        if (EVERYDAY.has(word)) return false;
        const all = eraIndex.ordered.filter(d => d.tf.has(word)), here = all.filter(d => d.chapter === chapter).length;
        return here >= TELLING_SCENES && here >= all.length * TELLING_SHARE;
    });
}

/** The chapters a text tells of: those with a word that stands in several of their scenes and hardly anywhere else. */
function chaptersMeant(eraIndex, text) {
    const meant = new Set();
    for (const word of new Set(tokenize(String(text ?? '')))) {
        if (EVERYDAY.has(word)) continue;
        const count = new Map();
        let all = 0;
        for (const doc of eraIndex.ordered) if (doc.tf.has(word)) {
            all++;
            count.set(doc.chapter, (count.get(doc.chapter) ?? 0) + 1);
        }
        for (const [chapter, here] of count) if (here >= TELLING_SCENES && here >= all * TELLING_SHARE) meant.add(chapter);
    }
    return meant;
}

/** Where the book stays with one day over several chapters: once a night has passed, nothing up to its last scene is still to come. */
const ONE_DAY = Object.freeze({
    'MHA-02': [101, 302], 'MHA-03': [101, 509], 'MHA-04': [201, 1003], 'MHA-05': [205, 1605], 'MHA-06': [704, 913], 'MHA-07': [202, 815], 'MHA-08': [601, 1304], 'MHA-09': [108, 912], 'MHA-10': [501, 1402],
    'MHA-11': [1101, 1810], 'MHA-12': [101, 405], 'MHA-13': [701, 933], 'MHA-14': [301, 509], 'MHA-15': [104, 667], 'MHA-16': [215, 1006], 'MHA-18': [113, 1306], 'MHA-20': [202, 511], 'MHA-22': [109, 2811],
});
/** The place of a scene in its arc as one number: 1605 for 16.05. */
const spot = doc => Number(String(doc.code).replace('.', ''));
/** The last place that is over with the day a scene is set on: that of such a day, or else the end of its chapter. */
const dayEnd = (era, doc) => { const day = ONE_DAY[era], n = spot(doc); return day && n >= day[0] && n <= day[1] ? day[1] : doc.chapter * 100 + 99; };

/**
 * How far behind the story a scene it skipped may lie, counted in scenes, and still be offered: two at most, and only one of them
 * from further back than BACK_CLOSE. Only one as near as that is loaded for its wording.
 */
const BACK_FAR = 12, BACK_CLOSE = 3;
/**
 * What the story has gone past in this era. A scene is found by its wording, and the scenes an arc began with have the same
 * people, rooms and talk as the ones it is in: on 2,705 turns of the real chats three of four scenes loaded for their wording lay
 * behind the story, and the bot went back to 15 of these 3,585. Of those that had been played, which were 2,066, to none.
 * @param {ReturnType<typeof readProgress>} progress
 * @param {object|null} from The scene the story is in, or the one named last
 * @returns {(doc: object) => number} 0 for a scene that is not behind, else how many scenes back it lies; Infinity when played
 */
function goneBy(eraIndex, era, progress, from, away, battle, text) {
    // The years long before the story are entered anywhere and left again.
    if (!eraIndex || !progress?.named || isPastPeriod(era)) return () => 0;
    const { ordered } = eraIndex, side = from ? sideStand(eraIndex, from, progress) : null;
    let place = side ? side.at : from ? ordered.indexOf(from) : -1;
    // Come back to this era from another one, the story has no place in it until a scene is named.
    if (place < 0 || !progress.here || !progress.arc.named) return () => 0;
    const played = new Set(progress.played ?? []), here = ordered[place].chapter, stood = place, night = !side && !!away && away.minutes >= LEFT_MINUTES;
    // After a night what was left of the chapter is over as well (see leftSince). Straight after a scene the beat that follows it may still come.
    const beat = night && away.skipped ? ordered.slice(place + 1).find(d => d.chapter === here && !played.has(d.code)) : null;
    if (night) for (const end = dayEnd(era, ordered[place]); ordered[place + 1] && spot(ordered[place + 1]) <= end;) place++;
    // So is a side story the story has walked out of, but for a scene of it that is set as many days later.
    const walkedOut = !!side && !!away && !away.skipped, days = away ? Math.round(away.minutes / 1440) : 0;
    // And so is not a scene of the chapter that is set as many days later, with what follows it on that day.
    const back = !night || !days ? null : backIn(ordered.slice(stood + 1).filter(d => d.chapter === here), ordered[stood], days), sideBack = walkedOut ? backIn(side.rest, from, days) : null;
    let meant = null;
    return doc => {
        const at = ordered.indexOf(doc);
        if (walkedOut && doc.chapter === side.chapter && !(sideBack && doc.position >= sideBack.position && doc.day === sideBack.day)) return Infinity;
        // One the bot named too early, or in an arc the player has gone back to, still lies ahead.
        if (played.has(doc.code)) return at > place ? 0 : Infinity;
        // The player's own front has gone past it, although the battle has not.
        if (battle?.past?.has(doc.code)) return battle.past.get(doc.code);
        // The fronts of a battle have no order among them; and another chapter the player or the HUD's scene line speaks of is there.
        if (at < 0 || at > place || battle?.all.has(doc.code)) return 0;
        if (doc.chapter !== here && (meant ??= chaptersMeant(eraIndex, text)).has(doc.chapter)) return 0;
        // (The bot is told not to go back to it: then it is not offered either.)
        if (at > stood) return doc === beat || (back && doc.position >= back.position && doc.day === back.day) ? 0 : Infinity;
        return place - at + 1;
    };
}

/** How many changes are kept in front of the bot, and how long one may be. */
export const CHANGES_LIMIT = Object.freeze({ lines: 30, chars: 220, player: 900 });
const RE_CHANGED = /\bChanged\s*[:=]\s*/gi;
const RE_HAPPENED = /\bHappened\s*[:=]\s*/gi;
const RE_PLAYER = /\bPlayer\s*[:=]\s*/i;
const RE_UNCHANGED = /^(?:back to (?:normal|canon)|as in canon|none|nothing|no change|cleared)\b[^a-z]*$/i;
/** "Same as before", "(unchanged)", "see above": what was noted last goes on. */
const RE_AS_BEFORE = /^[^\p{L}\p{N}]*(?:(?:it['’]?s |it is |is |are |still |all |everything |everybody |everyone )*(?:the )?(?:same|unchanged)(?: (?:as|like) (?:it was )?(?:before|above|earlier|ever|always|last (?:time|reply|turn)|in the last (?:reply|turn)))?|(?:still |all |everything )?(?:as|see|like) (?:before|above|earlier|last (?:time|reply|turn))|no (?:new |further |other |more )?changes|no (?:new|further|other|more) change|nothing (?:new|else|changed|has changed))[^\p{L}\p{N}]*$/iu;
/** The same said of nobody in particular, or that all is well: "[As in canon]", "(Everybody is fine)". */
const RE_NO_NEWS = /^[^\p{L}\p{N}]*(?:(?:all |everything |same )?as in (?:the )?canon|(?:all|everything|everybody|everyone)(?: is| are)? (?:fine|ok|okay|well|normal|unharmed|as in canon))[^\p{L}\p{N}]*$/iu;

/** Both fields, as they stand in the comment. */
const changedIn = kept(body => readField(body, RE_CHANGED)), happenedIn = kept(body => readField(body, RE_HAPPENED));
/**
 * The "Changed" field of a routing comment: "Changed: Gran Torino (chest decayed, cannot fight), Victor (U.S.J.) (free)".
 * The last bracket behind a name is what is true of that person; brackets before it belong to the name.
 * @param {string} body What follows the era in the comment
 * @returns {{name: string, text: string}[]} `text` is empty for someone who is back to normal
 */
export function parseChanged(body) {
    return changedIn(body).filter(x => !RE_AS_BEFORE.test(x.text) && ![RE_AS_BEFORE, RE_NO_NEWS].some(re => re.test(`${x.name} ${x.text}`)))
        .map(x => ({ name: x.name, text: RE_UNCHANGED.test(x.text) ? '' : x.text }));
}

/**
 * The "Happened" field: the bot's answer to whether a turning point of canon took place in this story,
 * "Happened: Gran Torino (yes)" or "Happened: Gran Torino (no, he came away unhurt)".
 * @param {string} body What follows the era in the comment
 * @returns {{name: string, yes: boolean, text: string}[]}
 */
export function parseHappened(body) {
    const out = [];
    for (const x of happenedIn(body)) {
        const m = /^(yes|no|not?\b|it did(?: not|n[’']t)?|did(?: not|n[’']t) happen)\b[\s,.;:–—-]*(.*)$/i.exec(x.text);
        if (m) out.push({ name: x.name, yes: /^(?:yes|it did)$/i.test(m[1]), text: m[2].trim() });
    }
    return out;
}

/**
 * The "Player" field: whom the player plays, as the bot reads it from the persona, the chat and the player's facts,
 * "Player: Canon Name (what is different)", "Player: Izuku Midoriya (as in canon)" or
 * "Player: own character".
 * @param {string} body What follows the era in the comment
 * @returns {{name: string, text: string, same?: boolean}|null} `text` is empty when nothing stands behind the name; `same` when the
 *   bot only says that it is as before
 */
export function parsePlayer(body) {
    const source = standard(body);
    const start = RE_PLAYER.exec(source);
    if (!start) return null;
    // Up to the next field of the comment. The answer itself may hold semicolons, inside brackets or without any.
    let end = start.index + start[0].length, depth = 0;
    for (; end < source.length; end++) {
        if (source[end] === '(') depth++;
        else if (source[end] === ')') depth = Math.max(0, depth - 1);
        else if (source[end] === ';' && (!depth || !source.slice(end).includes(')')) && /^;\s*(?:(?:Cast|Changed|Happened|Scene|Stage)\s*[:=]|[^;,|=()]{2,80}=\s*[A-Z]{1,4}\d{2})/i.test(source.slice(end))) break;
    }
    let said = source.slice(start.index + start[0].length, end).replace(/\s*-{2,}\s*$/, '').replace(/\s+/g, ' ').replace(/[\s;,.]+$/, '').trim();
    for (let open; (open = withoutWrap(said, 0)) !== null;) {
        said = open.replace(/[\s;,.]+$/, '').trim();
        // "[as in canon]", "{not known yet}": nobody is named.
        if (RE_UNCHANGED.test(said) || /^(?:unknown|unclear|undecided|not|nobody|n\/?a|null|tbd)\b/i.test(said)) return null;
    }
    if (RE_AS_BEFORE.test(said)) return null;
    // "Name (what is different)", or with a comma, a dash or a colon in place of the bracket.
    const m = /^([^(,;:–—]{2,}?)\s*(?:\((.*?)\)?|(?:[,;:–—]|\s-\s)\s*(.+))?$/.exec(said);
    // "Player=S03" is a state for somebody the bot calls "Player".
    if (!m || /^[A-Z]{1,4}\d{2}[A-Z]{0,5}$/.test(m[1])) return null;
    const name = m[1].trim(), text = bare(m[2] ?? m[3] ?? '').slice(0, CHANGES_LIMIT.player);
    return text && RE_AS_BEFORE.test(text) ? { name, text: '', same: true } : { name, text };
}

/** One name with capitals, and the start of a note on several people at once: "Dabi, Himiko Toga and Magne (in custody)". */
const NAME_WORDS = "\\p{Lu}[\\p{L}\\p{M}\\p{N}_.'’☆★-]*(?:\\s+(?:of\\s+|the\\s+)?\\p{Lu}[\\p{L}\\p{M}\\p{N}_.'’☆★-]*){0,3}";
const RE_SEVERAL_NAMES = new RegExp(`^[\\s;,|]*(?:and\\s+)?(${NAME_WORDS}(?:\\s*(?:,\\s*(?:and\\s+|&\\s*)?|\\s(?:and|&)\\s+)${NAME_WORDS})+)\\s*(?=\\()`, 'u');
/** "Gran Torino, the old hero (dead)". */
const RE_NAME_AND_MORE = new RegExp(`^[\\s;,|]*(${NAME_WORDS}),\\s+\\p{Ll}[^;|(),]{2,60}?\\s*(?=\\()`, 'u');
/** The people of such a list; "Star and Stripe" is one. */
const eachName = list => list.split(/\s*,\s*(?:and\s+|&\s*)?|(?<!\bStars?)\s+(?:and|&)\s+(?!Stripes?\b)/).map(x => x.trim()).filter(Boolean);

/** Where the bracket at this place closes, or -1. */
function closing(text, at) {
    for (let i = at, depth = 0; i < text.length; i++) {
        if (text[i] === '(') depth++;
        else if (text[i] === ')' && --depth === 0) return i;
    }
    return -1;
}
/** A note without a second pair of brackets round all of it: "{Dabi} ({captured})". */
function bare(text) {
    let out = text.trim();
    while (out[0] === '(' && closing(out, 0) === out.length - 1) out = out.slice(1, -1).trim();
    return out;
}
/**
 * The text without the bracket or the quotation mark at this place, and without the one that closes it. Where a name is to begin it
 * is no part of the name: the bot has put the whole list in it, one person or only the name ("[Dabi (captured), Toga (free)]",
 * "{Dabi} (captured)", '"Mirko (lost both legs)"'). The length stays as it was.
 * @returns {string|null} null without such a sign, or where it does belong to the name: '"Kai" Mori (left-handed)'
 */
function withoutWrap(text, at) {
    const isQuote = text[at] === '"' || text[at] === '“';
    if (!isQuote && text[at] !== '(') return null;
    let end = isQuote ? -1 : closing(text, at);
    if (isQuote) for (let i = at + 1, depth = 0; i < text.length && end < 0; i++) {
        if (text[i] === '(') depth++;
        else if (text[i] === ')') depth = Math.max(0, depth - 1);
        else if (!depth && (text[i] === '"' || text[i] === '”')) end = i;
    }
    if (end < 0) return `${text.slice(0, at)} ${text.slice(at + 1)}`;
    const inner = text.slice(at + 1, end), after = text.slice(end + 1);
    if (isQuote && !/^\s*(?:[(;,|:–—-]|$)/.test(after)) return null;
    // Round the name alone, or the name and another one of the same person: what is said of them stands behind.
    const isName = (!/[(;|:]|\s[-–—]\s/.test(inner) && /^\s*[(:–—-]/.test(after)) || (/^[^(;|:,]+\((?:\p{Lu}[\p{L}.'’-]*\s*){1,4}\)\s*$/u.test(inner) && /^\s*(?:\([^()]*\)|[:–—-])/.test(after));
    return `${text.slice(0, at)} ${inner}${isName ? ' ' : ';'}${after}`;
}

function readField(body, field) {
    const out = [];
    let source = standard(body);
    for (const start of source.matchAll(field)) {
        let i = start.index + start[0].length;
        while (i < source.length) {
            const rest = source.slice(i);
            // The next field of the comment: Cast, another Changed, or somebody's state code.
            if (/^[\s;,|]*(?:Cast|Changed|Happened|Player|Scene|Stage)\s*[:=]/i.test(rest) || /^[\s;,|]*[^;,|=()]{2,80}=\s*[A-Z]{1,4}\d{2}/.test(rest)) break;
            const at0 = i + /^[\s;,|]*(?:and\s+)?/.exec(rest)[0].length, open = withoutWrap(source, at0);
            if (open !== null) {
                source = open;
                i = at0 + 1;
                continue;
            }
            const head = RE_SEVERAL_NAMES.exec(rest) ?? /^[\s;,|]*(?:and\s+)?([^;,|()]{2,60}?)\s*(?=\()/.exec(rest) ?? RE_NAME_AND_MORE.exec(rest);
            if (!head) {
                // Written with a dash or a colon instead of brackets, one person after the other.
                const plain = /^[\s;,|]*([^;,|():–—]{2,60}?)\s*(?:\s[-–—]\s|[:=–—])\s*([^;|]{2,300}?)(?=\s*(?:[;|]|$|,\s*(?:and\s+)?\p{Lu}[^,;:()]{1,40}?(?:\s[-–—]\s|:\s)))/u.exec(rest);
                // Or as a sentence: "Gran Torino has a Decay wound over his chest".
                const sentence = plain ? null : /^[\s;,|]*((?:\p{Lu}[\p{L}\p{M}\p{N}_.'’☆★-]*|\/)(?:\s+(?:\p{Lu}[\p{L}\p{M}\p{N}_.'’☆★-]*|\/))*)\s+([a-z][^;|]{2,300})/u.exec(rest);
                const found = plain ?? sentence;
                if (found) out.push({ name: found[1].trim(), text: found[2].trim() });
                // "Class 1-A, Eri (safe at U.A.)": what is no name is passed over, not the person behind it.
                i += (found ?? /^[\s;,|]*(?:[^;|,(]+(?=,\s*(?:and\s+)?\p{Lu}[^;|,()]{1,60}\()|[^;|]*)/u.exec(rest))[0].length || rest.length;
                continue;
            }
            let at = i + head[0].length;
            const groups = [];
            while (source[at] === '(') {
                let depth = 0, end = at;
                for (; end < source.length; end++) {
                    if (source[end] === '(') depth++;
                    else if (source[end] === ')' && --depth === 0) break;
                }
                groups.push(source.slice(at + 1, end).trim());
                at = end + 1;
                while (source[at] === ' ' && source.slice(at).trimStart()[0] === '(') at++;
            }
            const text = groups.pop() ?? '', people = eachName(head[1].trim());
            // What is said of several goes to each of them. A bracket in the middle belongs to the last name.
            people.forEach((name, n) => out.push({ name: [name, ...(n === people.length - 1 ? groups.map(g => `(${g})`) : [])].join(' '), text }));
            i = at;
        }
    }
    return out.map(x => ({ name: x.name.replace(/\s*[:–—-]+$/, ''), text: bare(x.text.replace(/\s+/g, ' ')).slice(0, CHANGES_LIMIT.chars) })).filter(x => /[a-z\u3040-\u9fff]/i.test(x.name) && !/^(?:(?:no|n\/?a|null)$|(?:none|nobody|no[- ]?one|nothing|no (?:\w+ )?changes?)(?![\p{L}\p{N}]))/iu.test(x.name));
}

/**
 * What this story has changed about people, as the bot has noted it over the whole chat, and every state code it has
 * ever given anyone. A later note about the same person replaces the earlier one (characters.js knows which names
 * are the same person). Both come from the messages themselves, so a deleted or swiped reply takes its note along.
 * @param {{mes: string, is_user?: boolean}[]} messages The whole chat, hidden messages included, oldest first
 * @returns {{notes: {name: string, text: string, era: string|null, at: number, given: {names: string[], code: string}[]}[], codes: {names: string[], code: string, era: string|null, first: number, last: number}[],
 *   answers: {name: string, yes: boolean, text: string, era: string|null, at: number}[], replies: {era: string|null, names: string[]}[]}}
 *   `replies` is every reply with its period and the people in it; `first` and `last` are the oldest and the newest message
 *   that give the code. `players` is whom the player plays (see parsePlayer), with the name the player wrote under then.
 *   `declared` is the bot's latest list of branches, `declaredAt` since which message each of them has been in it
 */
export function readChanges(messages) {
    const notes = [], codes = [], seen = new Map(), answers = [], replies = [], players = [];
    let speaker = null, declared = null;
    // "Izuku Midoriya (same as before)" is what was said of him last.
    const plays = ({ same, ...player }, era, at) => players.push({ ...player, text: (same && players.findLast(p => p.speaker === speaker && plainLetters(p.name).toLowerCase() === plainLetters(player.name).toLowerCase())?.text) || player.text, era, at, speaker });
    (messages ?? []).forEach((m, i) => {
        if (m?.is_user) speaker = m.name ?? null;
        if (!m || m.is_user) return;
        const mes = String(m.mes ?? ''), said = routings(mes), current = said.at(-1);
        if (!current) return;
        // The bot notes a change once. One that went on after "Continue" has written it in the comment before the last.
        for (const earlier of said.slice(0, -1)) {
            const given = codesIn(earlier.body), player = parsePlayer(earlier.body);
            for (const note of parseChanged(earlier.body)) notes.push({ ...note, era: earlier.era, at: i, given });
            for (const answer of parseHappened(earlier.body)) answers.push({ ...answer, era: earlier.era, at: i });
            if (player) plays(player, earlier.era, i);
        }
        const { era, body } = current, given = codesIn(body);
        for (const x of given) {
            const key = `${x.names.join('/')}|${x.code}`, before = seen.get(key);
            if (before) {
                before.last = i;
                continue;
            }
            const entry = { ...x, era, first: i, last: i };
            seen.set(key, entry);
            codes.push(entry);
        }
        // The codes given in the same reply stay with the note: one that only spells out a power that came early
        // takes nobody off course.
        for (const note of parseChanged(body)) notes.push({ ...note, era, at: i, given });
        for (const answer of parseHappened(body)) answers.push({ ...answer, era, at: i });
        const player = parsePlayer(body);
        if (player) plays(player, era, i);
        const cast = castIn(body);
        // `there` is who stands in the scene in person: someone canon has dead by now, reply after reply, is alive here.
        replies.push({ era, names: [...cast.flatMap(x => [x, x.replace(/\s*\([^)]*\)/g, '')]), ...given.flatMap(g => g.names)], there: standing(cast) });
        const branches = mes.includes('MHA_BRANCHES') ? lastMatch(RE_BRANCHES, mes) : null;
        if (branches) {
            const before = declared, at = new Map(branches[1].split(/\s+/).filter(Boolean).map(id => [id, before?.at.get(id) ?? i]));
            declared = { reply: replies.length, at };
        }
    });
    if (declared && declared.reply <= replies.length - DECLARED_FOR) declared = null;
    return { notes, codes, answers, replies, players, declared: [...declared?.at.keys() ?? []], declaredAt: declared?.at ?? new Map() };
}

/**
 * The latest list of branches the bot has declared is the whole of it: what an earlier one had besides was put right or
 * is over. It holds for this many of the bot's replies, so that one reply without the comment changes nothing.
 */
const DECLARED_FOR = 10;

/** The names after "Cast:" in a routing comment, each with its note in brackets. */
export const castIn = body => [...castField(standard(body))?.people ?? []];
/** Those of them who stand in the scene in person. */
const standing = cast => cast.filter(isThere).map(x => x.replace(/\s*\([^)]*\)/g, ''));

/**
 * Every reply of the bot, oldest first, with the period and the scene its routing comment names: the clock of the
 * other fronts of a battle (see fronts.js). A reply with no routing comment has `era` null; one that names no scene
 * of the book has `code` null. `paused` is an answer to something said beside the story, which takes no time in it.
 * @param {{mes: string, is_user?: boolean}[]} messages The whole chat, hidden messages included, oldest first
 * `gap` is how many minutes of the story have passed since the reply before it in the same period: by the HUD's clock, or
 * by what the player wrote when the HUD has none. The list's own `pending` is the same for a message not answered yet.
 * `stage` is what the bot says about how far an event on several fronts has got, for a reply that names no scene of it.
 * `there` are the people its Cast line has in the scene in person, `codes` the states it gives them. `set` is whether the player
 * has set the stage to this period with the message it answers, `anew` whether that message says that it starts again, and `turned` whether
 * the HUD's clock has gone back with this reply.
 * @returns {{era: string|null, code: string|null, stage: number|'over'|null, there: string[], paused: boolean, gap: number, set: boolean, anew: boolean, turned: boolean}[] & {pending: number}}
 */
export function sceneTrail(messages) {
    /** Neither the player's nor the bot's: a comment, a line of the narrator, the call of a tool, a picture made on the side. */
    const isNotice = m => !!m.extra && (/^(?:narrator|comment)$/.test(m.extra.type ?? '') || !!m.extra.tool_invocations?.length || (!!m.is_system && !!(m.extra.media?.length || m.extra.image))) && !/MHA_CURRENT/.test(m.mes ?? '') && !RE_HUD_HEAD.test(m.mes ?? '');
    const trail = [];
    let aside = false, before = '', reply = '', said = 0, told = [], era = null, back = 0, stage = null, anew = false;
    const clocks = new Map();
    for (const m of messages ?? []) {
        if (!m) continue;
        if (m.is_user) { const cmd = RE_USER_STAGE.exec(String(m.mes ?? '')); if (cmd) { stage = normalizeEra(cmd[1] ?? cmd[2]); anew = RE_ANEW.test(String(m.mes).replace(cmd[0], ' ')); } told.push(m.mes); aside = isAside(m.mes); if (!aside) said = Math.max(said, skipMinutes(m.mes, clocks.get(era), reply)); continue; }
        if (isNotice(m)) continue;
        const mes = reply = String(m.mes ?? '');
        const current = parseCurrent(mes);
        const choice = current ? parseSceneChoice(current.body) : null;
        // A player who gives directions in brackets is playing all the same: then the HUD has moved on.
        const stand = aside ? standOf(mes) : '';
        era = current?.era ?? era;
        const time = parseHud(mes)?.fields?.time ?? '', passed = time && clocks.has(era) ? minutesBetween(clocks.get(era), time) : null;
        const paused = aside && (!stand || stand === standOf(before));
        trail.push({ era: current?.era ?? null, set: !!stage && stage === current?.era, anew: !!stage && anew, turned: !!passed?.back, code: choice?.code ?? null, codes: current ? codesIn(current.body) : [], stage: current ? parseStage(current.body) : null, there: current ? standing(castIn(current.body)) : [], paused, gap: paused ? 0 : passed?.sure && !passed.least ? passed.minutes : Math.max(passed?.least ? leastPassed(passed, clocks.get(era), time, told) : passed?.minutes ?? 0, said) });
        // A look back leaves the clock of the present alone. One that goes on for long is the bot putting its clock right.
        if (time && (!passed?.back || ++back >= LOOK_BACK_ENDS)) { clocks.set(era, time); back = 0; }
        said = 0;
        told = [];
        stage = null;
        if (!aside || stand) before = mes;
    }
    trail.pending = said;
    return trail;
}
/** "Set stage MHA-18. We start the war from the beginning." */
const RE_ANEW = /\b(?:start(?:s|ing)?|begin(?:s|ning)?|restart|redo|replay|repeat|again|anew|over|reset|rewind|(?:go|going|back) (?:back )?to)\b/i;
/** The clock and the scene line of a reply's HUD. */
const standOf = mes => { const f = parseHud(mes)?.fields; return f ? `${f.time ?? ''}|${f.scene ?? f.stage ?? ''}` : ''; };
/** Commands that ask the bot for a report and leave the scene where it is. */
const RE_REPORT = /^(?:hud: ?\w+|status|save(?: state| game)?|checkpoint|pause|recap|(?:show|list) (?:the |my )?(?:ledger|inventory|profile|resources|relationships?|known information|divergences?|viable canon beats|blocked canon beats|status|hud|stats?))[.!]*$/i;
/** Whether a message is nothing but a word beside the story: "[OOC: what is my name?]", "Status." */
export const isAside = kept(onlyAside);
function onlyAside(text) {
    let t = String(text ?? '').trim(), rest = '';
    if (!/\bOOC\b/i.test(t) && t.length > 60) return false;
    for (let m; (m = /([([{])\s*\1?\s*\/?OOC\b/i.exec(t));) {
        const close = { '(': ')', '[': ']', '{': '}' }[m[1]];
        let depth = 0, end = m.index;
        for (; end < t.length; end++) if (t[end] === m[1]) depth++; else if (t[end] === close && !--depth) break;
        rest += `${t.slice(0, m.index)}\n`;
        t = t.slice(end + 1);
    }
    const lines = (rest + t).split('\n').map(x => x.replace(/^[\s*_>-]+|[\s*_]+$/g, '')).filter(Boolean), left = lines.filter(x => !/^\/?OOC\b/i.test(x) && !RE_REPORT.test(x));
    return !!String(text ?? '').trim() && !left.some(x => /[\p{L}\p{N}]/u.test(x));
}

export function splitSceneLine(value) {
    let v = String(value ?? '').replace(/\*+/g, '').trim();
    const eraMatch = new RegExp(`^(${ERA_TOKEN})`, 'i').exec(v);
    const era = eraMatch ? normalizeEra(eraMatch[1]) : null;
    if (eraMatch) v = v.slice(eraMatch[0].length).replace(/^[\s—–:-]+/, '');
    const bar = v.indexOf('|');
    const title = (bar >= 0 ? v.slice(0, bar) : v).trim();
    // ("Sports Festival | Now: the crowd settles" in the HUD of older versions of the bot.)
    const beat = bar >= 0 ? v.slice(bar + 1).trim().replace(/^Now\s*:\s*/i, '') : '';
    return { era, title, beat };
}

/** A greeting that is a page of the bot's manual: its catalog of periods, roles and commands says nothing of a scene. */
export const isManual = m => !!m && !m.is_user && /\bMHA_Start_Handler\b|^\s*#{1,3}[^\n]*\bCATALOG\b/m.test(String(m.mes ?? '')) && !/MHA_CURRENT/.test(m.mes);

const RECENCY = [1.0, 0.9, 0.5, 0.4, 0.3, 0.25, 0.2, 0.2, 0.15, 0.15];

/** How many messages back the latest reply with a HUD or a routing comment is looked for. */
const HUD_BACK = 40;

/**
 * Works out where the story currently is from the visible chat.
 * @param {{mes: string, is_user?: boolean}[]} messages Visible messages, oldest first
 * @param {{readDepth?: number}} [options]
 */
export function readState(messages, { readDepth = DEFAULT_SETTINGS.readDepth } = {}) {
    const state = {
        era: null, eraSource: 'none',
        /** The period of the bot's latest reply, also when the player's message sets another. */
        fromEra: null,
        sceneTitle: '', beat: '', location: '',
        /** The HUD's Affiliation line: the player's own organisation and rank. */
        affiliation: '',
        /** The HUD's Quirk line and its Condition line ("Erasure · Stolen", "Erasure active"). */
        quirks: '', condition: '',
        /** The Quirks in play whose rule goes into the note (see QUIRK_RULES). */
        quirkRules: [],
        /** The HUD's Time line, and that of the bot's reply before it with the era it carried: for time skips. */
        time: '', prevTime: '', prevEra: null,
        cast: [], branches: [],
        /** Those of the cast the bot marked as talking from elsewhere: "Ochaco Uraraka (on the phone)". */
        castRemote: [],
        castFull: [],
        assignments: [],
        castCarried: false,
        /** @type {{raw: string, code: string|null, none: boolean, era: string|null, age: number}|null} The bot's scene choice */
        scene: null,
        userText: '', botText: '', recentText: '',
        /** The bot's reply before its latest one, for a text thread that goes on without naming anyone. */
        prevBotText: '',
        segments: [],
    };
    if (!Array.isArray(messages) || !messages.length) return state;
    // Nothing below looks further back than this.
    const readFrom = messages.length - Math.max(HUD_BACK, readDepth);
    messages = messages.map((m, i) => (m && i >= readFrom ? { ...m, mes: plainLetters(m.mes) } : m));

    const newest = messages[messages.length - 1];
    let lastBot = null;
    for (let i = messages.length - 1; i >= 0 && i >= messages.length - HUD_BACK; i--) {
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
        } else if (!lastBot) {
            const code = oneEra(text), named = code ?? arcIn(text) ?? openingIn(text);
            if (named) {
                state.era = named;
                state.eraSource = code ? 'the period you name' : 'the episode you name';
            }
        }
    }
    // A bot that writes neither HUD nor comment: what the player has set goes on.
    if (!lastBot && !state.era) {
        state.era = periodBefore(messages);
        if (state.era) state.eraSource = 'your earlier message';
    }

    // (The hidden updates count too: "Condition: Quirk suppressed by Erasure".)
    state.quirkRules = rulesInPlay(messages, lastBot, newest);
    if (lastBot) {
        const mes = String(lastBot.mes ?? '');
        let current = parseCurrent(mes);
        let currentAt = messages.indexOf(lastBot);
        // A reply that was cut short has no routing comment. The cast and state codes then carry over from the
        // last reply that had one, as long as it is recent.
        if (!current) {
            for (let i = messages.length - 1; i >= 0 && i >= messages.length - 8; i--) {
                if (messages[i].is_user) continue;
                const earlier = parseCurrent(messages[i].mes);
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

        state.fromEra = (current && !state.castCarried ? current.era : null) ?? sceneLine?.era ?? current?.era ?? null;
        if (!state.era) {
            // The newest HUD outranks a routing comment carried over from an earlier reply.
            if (current && !state.castCarried) {
                state.era = current.era;
                state.eraSource = 'routing comment';
            } else if (sceneLine?.era) {
                state.era = sceneLine.era;
                state.eraSource = 'HUD scene line';
            } else if (current) {
                state.era = current.era;
                state.eraSource = 'earlier routing comment';
            }
        }
        if (current) {
            const cast = castIn(current.body).map(label => ({ name: label.replace(/\([^)]*\)?/g, '').replace(/\s+/g, ' ').trim(), notes: label.match(/\([^)]*\)?/g) ?? [] })).filter(x => x.name);
            // A note in brackets after a name says how the person is there ("Inko Midoriya (hallucination)", the
            // scene menu allows it for visions and echoes). The name is what counts, and a comma inside the note
            // must not split it into two names.
            for (const x of cast) if (x.notes.some(n => RE_REMOTE_NOTE.test(n))) state.castRemote.push(x.name);
            // Some people are only told apart by their bracket ("Victor (U.S.J.)", "Red (PLF adviser)"). The whole label is
            // kept beside the short one; the characters book knows which of the two is a name.
            for (const x of cast) if (x.notes[0]?.endsWith(')')) state.castFull.push({ name: x.name, full: `${x.name} ${x.notes[0]}` });
            state.cast = cast.map(x => x.name);
            // Progression states the bot has assigned.
            state.assignments.push(...codesIn(current.body));
            // The scene the bot picked from the menu, and how many of its replies ago that was.
            const choice = parseSceneChoice(current.body);
            if (choice) {
                const age = messages.slice(currentAt + 1).filter(m => !m.is_user).length;
                state.scene = { ...choice, era: current.era, age };
            }
        }
        if (sceneLine) {
            state.sceneTitle = sceneLine.title;
            state.beat = sceneLine.beat;
        }
        if (hud?.fields.location) state.location = hud.fields.location.replace(/\*+/g, '').trim();
        if (hud?.fields.affiliation) state.affiliation = hud.fields.affiliation.replace(/\*+/g, '').trim();
        state.quirks = (hud?.fields.quirk ?? '').replace(/\*+/g, '').trim();
        state.condition = (hud?.fields.condition ?? '').replace(/\*+/g, '').trim();
        if (hud?.fields.time) {
            state.time = hud.fields.time.replace(/\*+/g, '').trim();
            // The bot's reply before this one, to see whether the clock jumped between them.
            for (let i = messages.indexOf(lastBot) - 1; i >= 0 && i >= messages.length - 8; i--) {
                if (messages[i].is_user) continue;
                const earlier = parseHud(String(messages[i].mes ?? ''));
                if (!earlier?.fields.time) continue;
                state.prevTime = earlier.fields.time.replace(/\*+/g, '').trim();
                const comment = parseCurrent(messages[i].mes);
                state.prevEra = comment ? comment.era : (splitSceneLine(earlier.fields.scene ?? earlier.fields.stage).era ?? null);
                break;
            }
        }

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
        if (!m.is_user) mes = proseOf(mes);
        // Of a very long reply the end counts: that is where the story stands.
        const text = m.is_user ? stripMarkup(mes).slice(0, 8000) : stripMarkup(mes).slice(-8000);
        if (text.trim()) state.segments.push({ label: m.is_user ? 'your message' : 'bot message', weight: RECENCY[i] ?? 0.15, text });
        texts.push(text);
        if (i === 0 && m.is_user) state.userText = text;
        if (!m.is_user && !state.botText) state.botText = text;
    });

    state.recentText = texts.join('\n');
    const replies = messages.slice(-8).filter(m => !m.is_user);
    if (replies.length > 1) {
        state.prevBotText = stripMarkup(proseOf(replies[replies.length - 2].mes)).slice(-8000);
    }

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
// Facts of this story
// ---------------------------------------------------------------------------------------------------------------

/** How many facts a chat may carry, and how long one may be. */
export const FACTS_LIMIT = Object.freeze({ lines: 40, chars: 300 });

/**
 * Tidies the player's list of facts: one per line, list marks and blank lines dropped, no line twice.
 * @param {string|string[]} input Text with one fact per line, or a list
 * @returns {string[]}
 */
export function cleanFacts(input) {
    const out = [];
    for (const whole of factLines(input)) {
        // (Too long: it ends with a whole word.)
        const line = whole.length <= FACTS_LIMIT.chars ? whole : whole.slice(0, FACTS_LIMIT.chars + 1).replace(/\s+\S*$/, '').slice(0, FACTS_LIMIT.chars);
        if (line && !out.some(x => x.toLowerCase() === line.toLowerCase())) out.push(line);
        if (out.length >= FACTS_LIMIT.lines) break;
    }
    return out;
}
const factLines = input => (Array.isArray(input) ? input : String(input ?? '').split(/\r?\n/)).map(raw => String(raw ?? '').replace(/^\s*(?:[-*•]|\d{1,2}[.)])\s+/, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
/** What of the typed facts there is no room for, in words for the player; '' when everything fits. */
export function factsLeftOut(input) {
    const lines = [...new Map(factLines(input).map(x => [x.toLowerCase(), x])).values()], over = lines.length - FACTS_LIMIT.lines, cut = lines.slice(0, FACTS_LIMIT.lines).filter(x => x.length > FACTS_LIMIT.chars).length;
    return [over > 0 ? `${over} more did not fit (${FACTS_LIMIT.lines} at most).` : '', cut ? `${cut === 1 ? 'One was' : `${cut} were`} cut to ${FACTS_LIMIT.chars} characters: make two of it.` : ''].filter(Boolean).join(' ');
}

/**
 * The note that carries the player's facts to the bot. The lorebooks tell canon, and canon text loads every turn;
 * where a story has gone its own way nothing else in the prompt says so with any authority. The card ranks "the
 * user's explicit current continuity decision" above everything, so the facts are presented as exactly that.
 * @param {string[]} facts
 * @returns {string} Empty when there are none
 */
export function formatFacts(facts) {
    const lines = cleanFacts(facts);
    if (!lines.length) return '';
    return [
        '[Facts of this story, set by the player. Each is a continuity decision: it is what happened or what is true in this story, and it outranks any lorebook entry or canon event that says otherwise. Keep to them. Never show or mention this note.',
        ...lines.map(line => `- ${line}`),
    ].join('\n') + ']';
}

// ---------------------------------------------------------------------------------------------------------------
// The scene tracker some setups add to each reply
// ---------------------------------------------------------------------------------------------------------------

const RE_TRACKER_BLOCK = /<World_(State|Update)>([\s\S]*?)(?:<\/World_\1>|$)/gi;
const RE_TRACKER_FIELD = /^(.{1,60}?)\.(?:Outfit|Position|Mood|Agenda|Secret|Condition|Carrying)\s*:/i;
/** A tracked person counts as present while the tracker has touched them within this many of the bot's replies. */
const TRACKER_STALE = 8;

/**
 * Who a scene tracker places in the scene. Some setups (the Megumin Suite's World State, for one) have the bot end
 * each reply with a hidden block: a full `<World_State>` at first, then a `<World_Update>` listing what changed:
 * "+ Name" when someone enters, "- Name: where they went" when someone leaves, "Name.Position: …" for someone who
 * is there. The Cast line of the routing comment is kept to about six names, so in a full room the tracker knows
 * more. The blocks are replayed in order. Someone counts as present when they entered or had a field written since
 * the last change of place, within the last few replies, and have not left since.
 * @param {{mes: string, is_user?: boolean}[]} messages The whole chat, oldest first
 * @returns {{present: string[], used: boolean}} Names as the tracker writes them, first seen first. `used` is
 *   false when the chat has no such block
 */
export function readTracker(messages) {
    const clean = name => String(name).replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
    const touched = new Map();
    let reply = 0, moved = 0, used = false;
    for (const m of messages ?? []) {
        if (!m || m.is_user) continue;
        const mes = String(m.mes ?? '');
        if (!mes.trim()) continue;
        reply++;
        if (!mes.includes('<World_')) continue;
        RE_TRACKER_BLOCK.lastIndex = 0;
        let block;
        while ((block = RE_TRACKER_BLOCK.exec(mes)) !== null) {
            used = true;
            // A full state replaces whatever was known before it.
            if (block[1].toLowerCase() === 'state') {
                touched.clear();
                moved = reply;
            }
            for (const raw of block[2].split(/\r?\n/)) {
                const line = raw.trim();
                let x;
                if (/^Loc\s*:/i.test(line)) moved = reply;
                else if ((x = /^\+\s*(.{1,60})$/.exec(line))) touched.set(clean(x[1]), reply);
                else if ((x = /^-\s*([^:]{1,60})(?::|$)/.exec(line))) touched.delete(clean(x[1]));
                else if ((x = /^Offscreen\s*:\s*([^=]{1,60})=/i.exec(line))) touched.delete(clean(x[1]));
                else if ((x = RE_TRACKER_FIELD.exec(line))) touched.set(clean(x[1]), reply);
            }
        }
    }
    const present = [...touched].filter(([name, at]) => name && at >= moved && at > reply - TRACKER_STALE).map(([name]) => name);
    return { present, used };
}

// ---------------------------------------------------------------------------------------------------------------
// Time skips
// ---------------------------------------------------------------------------------------------------------------

const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH = `${MONTH_NAMES.join('|')}|${MONTH_NAMES.map(m => m.slice(0, 3)).filter(m => m !== 'may').join('|')}|sept`;
/** The days of a year before each month. */
const MONTH_BEGINS = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
/** "April 4", "April 30th", "30 April", "the 4th of April", "Late May", "Apr 4". The number behind it is no day when a clock begins with it: "4 April 22:30". */
const RE_DATE = new RegExp(String.raw`(?:(?<![\d:.])\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?|\b(early|mid|late)[\s-]+|\b)(${MONTH})\b\.?(?:\s+(\d{1,2})(?:st|nd|rd|th)?\b(?!\s*[:.]\s*\d|\s*[ap]\.?m\b))?`, 'i');
/** The first date in a text: the day of the year, and how exactly the text gives it. */
function dateIn(text) {
    const m = RE_DATE.exec(String(text ?? ''));
    if (!m) return null;
    const number = Number(m[4] ?? m[1] ?? 0), day = number >= 1 && number <= 31 ? number : null, third = String(m[2] ?? '').toLowerCase();
    return { day: MONTH_BEGINS[MONTH_NAMES.findIndex(x => x.startsWith(m[3].toLowerCase().slice(0, 3)))] + (day ?? { early: 5, mid: 15, late: 25 }[third] ?? 15), exact: day ? 'day' : third ? 'third' : 'month', text: m[0].trim() };
}

/**
 * A HUD date as a day of the year, near enough to tell a jump of weeks from a change of hour.
 * @param {string} text "April 4 · 09:05 (Morning)", "Late May — Night", "December 3, Thursday, late afternoon"
 * @returns {number|null} null when no month is named
 */
export const dayOfYear = text => dateIn(text)?.day ?? null;

const SKIP_NUMBER = String.raw`half\s+an?|\d{1,3}(?:[.,]\d{1,2})?|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:a\s+)?few|several|(?:a\s+)?couple(?:\s+of)?`;
const SKIP_COUNT = Object.freeze({ a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, few: 3, several: 4, couple: 2 });
const SKIP_UNIT = Object.freeze({ day: 1, week: 7, month: 30, year: 365 });
const RE_SKIP_SPAN = new RegExp(String.raw`(?:\b(${SKIP_NUMBER})\s+)?\b(day|week|month|year)(s?)\s+(?:later|pass(?:es|ed)?|go(?:es)?\s+by|went\s+by|(?:slid(?:e|es)?|slip(?:s|ped)?|roll(?:s|ed)?|fl(?:y|ies|ew)|crawl(?:s|ed)?|drag(?:s|ged)?|tick(?:s|ed)?)\s+(?:by|past)|ha(?:ve|s)\s+passed)\b(?!\s+(?:since|than)\b)`, 'i');
/**
 * Time passing with no length given: "MUCH LATER", "Some time passes.", "A lot more time passed". On the real chats
 * the bot's clock moved a week or more after 7 of the 9 such messages that had a dated HUD on both sides. "A bit
 * later", "a while later" and a bare "later" are left out: they are usually hours.
 */
const RE_SKIP_VAGUE = new RegExp(String.raw`\b(?:much|long|(?:a\s+)?(?:long|good)\s+(?:while|time)|some\s+time|quite\s+(?:a\s+while|some\s+time))\s+later\b(?!\s+than\b)|\b(?:(?:a\s+lot\s+(?:of\s+|more\s+)?|lots\s+(?:of\s+|more\s+)?|much\s+(?:more\s+)?)?time)\s+(?:passes|passed|goes\s+by|went\s+by|flies|flew|has\s+passed|had\s+passed)\b(?!\s+(?:when|while|since|so|very|too|as|slow|quick|like|differently)\w*)`, 'i');
/** After this many replies in a row dated before the one they follow, the clock is taken to be right as it is. */
const LOOK_BACK_ENDS = 6;
const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
/** The parts of a day, for a HUD that gives no clock, with an hour that stands for each. */
const DAY_PARTS = [[/\bmidnight\b/i, 0], [/\blate[\s-]night\b|\bsmall hours\b|\bbefore dawn\b|\bpre-?dawn\b/i, 2], [/\bdawn\b|\bday ?break\b|\bsunrise\b|\bearly[\s-]morning\b/i, 6], [/\bmorning\b/i, 9], [/\bnoon\b|\bmidday\b/i, 12],
    [/\bafternoon\b/i, 15], [/\bevening\b|\bdusk\b|\bsunset\b|\bnightfall\b/i, 19], [/\bnight\b/i, 22]];
/** What a HUD's Time line says: "Mid-June · 14:26 (Afternoon)", "Day 3, 2:15 PM", "Late Autumn · Night". */
const readClock = kept(clockIn);
function clockIn(text) {
    const t = String(text ?? ''), clock = /\b(\d{1,2}):(\d{2})(?!\d)\s*([ap])?\.?m?\b/i.exec(t) ?? /\b(\d{1,2})\.(\d{2})(?![\d.])\s*([ap])?\.?m?\b/i.exec(t) ?? /\b(\d{1,2})()\s*([ap])\.?m\b/i.exec(t), date = dateIn(t);
    let min = null;
    if (clock && Number(clock[1]) < 24 && Number(clock[2]) < 60) min = (clock[3] ? (Number(clock[1]) % 12) + (clock[3].toLowerCase() === 'p' ? 12 : 0) : Number(clock[1])) * 60 + Number(clock[2]);
    const nth = /\bday\s+(\d{1,3})\b/i.exec(t), week = WEEKDAYS.findIndex(d => new RegExp(`\\b${d}\\b`, 'i').test(t));
    return {
        min, half: min !== null && !!clock[3], hour: min !== null ? min / 60 : DAY_PARTS.find(([re]) => re.test(t))?.[1] ?? null,
        day: date?.day ?? null, exact: date?.exact ?? null,
        nth: nth ? Number(nth[1]) : null, week: week < 0 ? null : week, next: /\b(?:next|following)\s+(?:day|morning|afternoon|evening|night)\b/i.test(t),
    };
}
/**
 * The time that passes in the story from one HUD Time line to the next. Two clocks give the minutes. Parts of the day
 * give something only when one lies between them ("afternoon" to "evening" may be five minutes).
 * @returns {{minutes: number, sure: boolean, back?: boolean}|null} null when the two lines do not tell; `sure` when both
 *   have a clock, `back` when the later line lies before the earlier one: a slip or a look back, `least` when the labels
 *   say only that one month or part of a month has given way to the next: it is that long at least
 * @param {boolean} [apart] Take such labels for as far apart as their middles, all the same: the player has asked for a skip
 */
export function minutesBetween(from, to, apart = false) {
    const a = readClock(from), b = readClock(to), sure = a.min !== null && b.min !== null, back = { minutes: 0, sure, back: true };
    let days = 0, least = false;
    // "Late March", then "Early April", or "March", then "April": that a midnight lies between them is all it tells, so the clocks count, and a day at the most.
    if (a.exact === b.exact && (a.exact === 'third' || a.exact === 'month')) {
        const all = a.exact === 'month' ? 12 : 36, place = x => {
            const month = MONTH_BEGINS.findLastIndex(d => d < x.day);
            return all === 12 ? month : month * 3 + [5, 15, 25].indexOf(x.day - MONTH_BEGINS[month]);
        };
        least = !apart && (place(b) - place(a) + all) % all === 1;
    }
    if (!least && a.day !== null && b.day !== null) {
        days = (b.day - a.day + 365) % 365;
        // "Late October" and "October 28" are the same time told differently.
        if (a.exact !== b.exact && (days <= 16 || days >= 349)) days = 0;
        if (days > 180) return back;
    }
    if (!days && a.nth !== null && b.nth !== null) {
        if (b.nth < a.nth && !least) return back;
        days = Math.max(0, b.nth - a.nth);
    }
    if (!days && a.week !== null && b.week !== null) days = (b.week - a.week + 7) % 7;
    if (!days && ((b.next && !a.next) || least)) days = 1;
    const more = least ? { least } : {};
    if (!sure && (a.hour === null || b.hour === null)) return days ? { minutes: days * 1440, sure: false, ...more } : null;
    let rest = sure ? b.min - a.min : (b.hour - a.hour) * 60;
    if (!days && !sure) {
        // Round the clock: from "Night" to "Late Night" or back it is the same night.
        rest = (rest + 1440) % 1440;
        if (rest <= 420 || rest >= 1080) rest = 0;
    } else if (!days) {
        // AM or PM given once and left out the next time: the reading that lies nearer.
        if (a.half !== b.half && (a.half ? b : a).min < 780) rest = Math.min(...[0, 720].map(h => (rest + h + 1440) % 1440));
        // The clock put back by an hour is a slip of the bot's. Put back by half a day it is the next morning, unless
        // the line has a date that says it is still the same day.
        const night = a.hour >= 18 && b.hour <= 12;
        const today = (a.exact === 'day' && b.exact === 'day') || (a.nth !== null && b.nth !== null) || (a.week !== null && b.week !== null);
        if (rest < 0 && (rest > -180 || (today && !night))) return rest > -180 ? { minutes: 0, sure } : back;
        if (rest < 0) rest += 1440;
    }
    return { minutes: Math.max(0, Math.round(days * 1440 + rest)), sure, ...more };
}
/** "Later", "A bit later", "Much later" on a line of its own: hours or days, and days when the date has moved on as well. */
const RE_LATER_LINE = /^[^\p{L}\p{N}\n]*(?:(?:much|way|even|some|a|time|little|bit|while|few|days?|sometime)\s+){0,4}later(?:\s+(?:on|again|once\s+(?:again|more)|that\s+\w+))?[^\p{L}\p{N}\n]*$/imu;
/** "The next few days bring rain", "the weeks went by", "we use the other days for the decorations", "the rest of the week is quiet": days that have gone by. (Not "the exam is in a few days", "some days ago".) */
const RE_DAYS_ON = /(?<!\b(?:in|within|last|past|previous)\s(?:just\s|about\s|only\s|a\s|the\s){0,2})\b(?:next|following|other|few|several|couple\s+of|many|some)\s+(?:few\s+|couple\s+(?:of\s+)?|more\s+)?(?:days|weeks)\b(?!\s+(?:ago|before|earlier|back|left|until|till|away|from\s+now)\b)|\b(?:days|weeks)\s+(?:go(?:es)?|went|pass(?:es|ed)?|kept|keep|roll(?:ed)?|fly|flew|flow(?:ed)?|slip(?:ped)?|turn(?:ed)?|blur(?:red)?|drag(?:ged)?|crawl(?:ed)?)\b|\b(?:rest|remainder)\s+of\s+(?:the|my|our|his|her|their|that|this)\s+(?:weekly\b|week\b(?!\s*-?\s*end)|month\b|days\b)/i;
/** From "Early May" to "Mid-May" it is a night, unless the player has let more time pass in between, or has asked for a skip and not said how long. */
function leastPassed(passed, from, to, told) {
    // (More than the night the scene goes on into: "LATER" between 22:00 and 01:00 is an hour or two.)
    const on = passed.minutes > 720;
    const far = told.some(x => { const t = outsideQuotes(x), asked = skipAsked(t, from); return (on && (RE_LATER_LINE.test(t) || RE_DAYS_ON.test(t))) || (asked && !asked.minutes) || RE_SKIP_VAGUE.test(t) || skipGoal(t) || (RE_DAY_OF.test(t.trim()) && skipMinutes(x, from)); });
    return Math.max(passed.minutes, far ? minutesBetween(from, to, true)?.minutes ?? 0 : 0, ...told.map(x => skipMinutes(x, from)));
}
/** The start of a sentence, a line or a clause, with the small words that may stand before a skip: "And then, about". */
const SKIP_START = String.raw`(?:^|[.!?…:;\n(\[])[\s.…>-]*(?:(?:a+nd|then|so|as|after|once|about|around|roughly|only|just|almost|nearly|over|another|some|maybe|exactly|until|when|the|these|those|my|our|next|in\s+the\s+end)[\s,]+){0,4}`;
const RE_SPAN = new RegExp(String.raw`(?:${SKIP_START}|,\s*(?:(?:a+nd|then|until|about|around|some|almost|nearly)\s+){1,3})(?:(?<!\d[.,])(${SKIP_NUMBER})\s+(?:more\s+|whole\s+|long\s+)?)?(minute|hour|night|day|week|month|year)(s?)\s+(?:later|pass(?:es|ed)?|go(?:es)?\s+by|went\s+by|(?:slid(?:e|es)?|slip(?:s|ped)?|roll(?:s|ed)?|fl(?:y|ies|ew)|crawl(?:s|ed)?|drag(?:s|ged)?|tick(?:s|ed)?)\s+(?:by|past)|ha(?:ve|s)\s+(?:passed|gone\s+by))\b(?!\s+(?:since|than)\b|,?\s+\w+(?:\s+would|\s+will|'d|'ll)\b)`, 'gi');
const RE_NEXT = /(?:^|[.!?…:;\n(\[])[\s.…>-]*(?:(?:a+nd|then)\s+)?(?:on\s+|over\s+|for\s+)?(the\s+)?(?:next|following)\s+(?:few\s+)?(days?|morning|afternoon|evening|night|week(?:end)?|month|year)\b(['’]s\b)?(?:\s+([\p{L}']+))?/giu;
/** What "the next week" lets pass. A day, a morning or a night is over with the night before it. */
const NEXT_MINUTES = Object.freeze({ days: 4320, week: 10080, weekend: 4320, month: 43200, year: 525600 });
const RE_NEXT_GOES_ON = /^(?:at|in|on|by|around|after|before|when|while|as|comes?|came|arrives?|arrived|i|i'm|we|he|she|they|it|it's|you|the|a|an|my|his|her|their|our|everyone|everybody|nobody|and|with|there)$/i;
/** A length not given: "Much later", "Aaand as more time passed", "And then after my rest, time passes". */
const RE_A_WHILE = new RegExp(String.raw`${SKIP_START}(?:(?:(?:much|way)\s+)+|(?:a\s+)?(?:long|good)\s+(?:while|time)\s+|quite\s+(?:a\s+while|some\s+time)\s+)later\b(?!\s+than\b)|(?:${SKIP_START}|,\s*(?:a+nd\s+|then\s+)*)(?:(?:some|more|much|enough|a\s+lot(?:\s+of)?|lots(?:\s+of)?|a\s+(?:long|good))\s+)*time\s+(?:passes|passed|goes\s+by|went\s+by|flies|flew|has\s+passed)\b(?!\s+(?:so|very|too|as|slow|quick|like|differently|since|when|while)\w*)`, 'i');
const SKIP_UNITS = 'minute|hour|night|day|week|month|year';
/** Not a word against it before the skip: "no time skip, please", "don't skip ahead", "I did not ask for a time skip", "instead of a time skip", "before we timeskip", "undo the time skip", "why did you time skip?" (Not "I get off at the bus stop *time skip*", "never before *time skip*".) */
const NOT_REFUSED = String.raw`(?<!\b(?:(?:no|not|never|don['’]?t|didn['’]?t|won['’]?t|without|avoid|undo|fewer|less|instead\s+of|rather\s+than|hold\s+off\s+on)\s(?:(?:do|doing|want|need|ask|asked|for|any|an?|the|that|this|you\sto|another|more|to|please)\s){0,3}|stop\s(?:doing|the|that|this|these|any)\s|why\sdid\s(?:you|we)\s|before\s(?:(?:we|you|i|do|the|any|an?|another)\s){1,2}))`;
const SKIP_ASK = String.raw`(?:(?:let['’]?s|let\s+us|please|we|now|just|and|then|can\s+(?:we|you)|could\s+(?:we|you)|i(?:['’]d|\s+would)\s+like\s+to|i\s+want\s+to|i\s+wanna)\s+(?:do\s+)?)*`;
/** "timeskip 3 days", "a 3 day time skip" */
const RE_TIME_SKIP = new RegExp(String.raw`${NOT_REFUSED}\b(?:(${SKIP_NUMBER})[\s-]+(${SKIP_UNITS})(s?)[\s-]+)?time[\s-]?skip\b((?:[^.\n]|(?<=\d)\.(?=\d)){0,60})`, 'i');
/** "skip ahead two weeks", "fast forward" */
const RE_SKIP_AHEAD = new RegExp(String.raw`${SKIP_START}${SKIP_ASK}${NOT_REFUSED}(?:skip\s+(?:(?:way|far)\s+)?(?:ahead|forward)|jump\s+(?:(?:way|far)\s+(?:ahead|forward)|ahead\s+in\s+time)|fast[\s-]?forward)\b(?!\s+of\b)((?:[^.\n]|(?<=\d)\.(?=\d)){0,60})`, 'i');
/** "skip two weeks" */
const RE_SKIP_LENGTH = new RegExp(String.raw`${SKIP_START}${SKIP_ASK}${NOT_REFUSED}skip\s+(?:by\s+|about\s+|the\s+next\s+)?(${SKIP_NUMBER})\s+(${SKIP_UNITS})(s?)\b(?!\s+of\b)`, 'i');
/** "skip to the next morning" */
const RE_SKIP_TO = new RegExp(String.raw`${NOT_REFUSED}\bskip\s+(?:ahead\s+|forward\s+|straight\s+|right\s+)*((?:to|until|till)\s+[^.\n]{0,40})`, 'i');
/** "Skip to the Sports Festival", "can we jump to the camp?", "skip the training and go straight to the exam": a skip when what it leads to is a later arc (see TIMES), a season, or "when …". */
const SKIP_WAY = String.raw`\s+(?:way\s+|far\s+|ahead\s+|forward\s+|straight\s+|right\s+)*`, SKIP_PAST = String.raw`\s+[^.\n]{0,60}?\b(?:straight|right|directly|ahead|forward|on)\s+`;
// ("I wait, then jump to where he stands" is only a jump. So "jump" and "cut" begin a sentence, or what is asked for.)
const RE_SKIP_TO_ARC = new RegExp(String.raw`(?:(?:${SKIP_START}|,\s*)${SKIP_ASK}${NOT_REFUSED}(?:(?:skip|fast[\s-]?forward)${SKIP_WAY}|skip${SKIP_PAST})|(?:${SKIP_START}${SKIP_ASK}|,\s*(?:(?:please|just|can\s+(?:we|you)|could\s+(?:we|you)|let['’]?s|let\s+us)\s+)*)${NOT_REFUSED}(?:(?:jump|cut)${SKIP_WAY}|jump\s+(?:past|over)${SKIP_PAST}))(?:to|until|till)\s+([^.\n]{0,80})`, 'i');
const RE_GOAL_WHEN = /^(?:when\b|(?:the\s+)?(?:time|moment|scene|day)\s+(?:when|where|that|of)\b|the\s+(?:part|point)\s+when\b|(?:the\s+)?(?:next\s+)?(?:spring|summer|autumn|winter)\b(?!\s+(?:camp|internship|break|holiday)))/i;
/** Where the goal of such a skip begins in the message, and what it is; null when it is no time. */
function skipGoal(text) {
    const m = RE_SKIP_TO_ARC.exec(text);
    return m && (RE_GOAL_WHEN.test(m[1]) || TIMES.some(t => m[1].search(t.re) >= 0)) ? { at: m.index + m[0].length - m[1].length, text: m[1] } : null;
}
/** "Christmas comes and goes", "The Sports Festival came and went". */
const RE_CAME_AND_WENT = new RegExp(String.raw`(?:${SKIP_START}|,\s*)([^.,;:!?\n]{3,50}?)\s+(?:came|comes|(?:has|had)\s+come)\s+and\s+(?:went|goes|gone)\b`, 'i');
const RE_SKIP_GOAL = /^[\s,:(-]*(?:(?:ahead|forward|straight|right)\s+)*(?:to|until|till)\s+(?:the\s+)?(?:(?:next|following)\s+(day|morning|afternoon|evening|night|week|month|year)\b|(tomorrow)\b)/i;
const RE_SKIP_TAIL = new RegExp(String.raw`^[^.\n]{0,40}?\b(${SKIP_NUMBER})\s+(${SKIP_UNITS})(s?)\b`, 'i');
/** Words of someone who is telling of another time. */
const RE_RECALL = /\b(?:remember(?:s|ed|ing)?|recall(?:s|ed|ing)?|memor(?:y|ies)|back then|ago|that day|flashbacks?|reminisc\w+|when i was|used to)\b/i;
/** How many of its unit a number stands for: "half a", "1.5", "1,5", "a couple of". With none, "months later" means a few of them. */
function countOf(number, plural) {
    const word = String(number ?? '').toLowerCase().replace(/^a\s+/, '').replace(/\s+of$/, '').trim();
    return /^half\b/.test(word) ? 0.5 : /^\d/.test(word) ? Number(word.replace(',', '.')) : (SKIP_COUNT[word] ?? (plural ? 3 : 1));
}
const SPAN_MINUTES = Object.freeze({ minute: 1, hour: 60, night: 1440, day: 1440, week: 10080, month: 43200, year: 525600 });
function countMinutes(number, unit, plural) {
    return countOf(number, plural) * SPAN_MINUTES[unit.toLowerCase()];
}
/** The same for a match of RE_SPAN. "The night passes" is the rest of that night, and "The day goes by" ends on the same day. */
const spanMinutes = m => (!m[1] && !m[3] && /^(?:minute|hour|night|day)$/i.test(m[2]) && !/\b(?:another|next)\b/i.test(m[0]) ? (/^night$/i.test(m[2]) ? 720 : 0) : countMinutes(m[1], m[2], m[3]));
/** "One and a half years", "a year and a half" and "1½ years" in figures: "1.5 years". */
const HALF_NUMBER = String.raw`\b(\d{1,3}|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+`;
const RE_HALF_BEFORE = new RegExp(String.raw`${HALF_NUMBER}and\s+a\s+half\s+(?=(?:${SKIP_UNITS})s?\b)`, 'gi'), RE_HALF_BEHIND = new RegExp(String.raw`${HALF_NUMBER}(${SKIP_UNITS})s?\s+and\s+a\s+half\b`, 'gi');
const halvesInFigures = text => text.replace(/½\s+(?=an?\b)/g, 'half ').replace(/(\d{1,3})?\s?½/g, (all, n) => `${/^\s/.test(all) ? ' ' : ''}${n ?? 0}.5`)
    .replace(RE_HALF_BEFORE, (all, n) => `${countOf(n) + 0.5} `).replace(RE_HALF_BEHIND, (all, n, unit) => `${countOf(n) + 0.5} ${unit}s`);
/**
 * A text typed in small letters the way others write it: "I" for "i", and a capital where a sentence begins. What tells "on monday we have
 * a test, so i ask him for his notes" from a jump to Monday is "I ask", and the patterns go by that.
 */
const SMALL_I = String.raw`(?<![\p{L}\p{N}.'’&/-])i(?=['’](?:m|ve|ll|d)(?!\p{L})|[\s,;:!?…)*"”—–]|\.(?!\p{L})|$)`;
const RE_HAS_SMALL_I = new RegExp(SMALL_I, 'u'), RE_SMALL_I = new RegExp(SMALL_I, 'gu'), RE_SENTENCE_SMALL = /(^[^\p{L}\p{N}\n]*|(?<!\.)\.\s+|[!?]\s+|\n[^\p{L}\p{N}\n]*)(\p{Ll})/gu;
const asOthersWrite = text => (!RE_HAS_SMALL_I.test(text) && /\p{Lu}/u.test(text) ? text : text.replace(RE_SMALL_I, 'I').replace(RE_SENTENCE_SMALL, (all, before, c) => before + c.toUpperCase()));
/** What a player's message says outside quotation marks: what somebody says in them is not the player letting time pass. */
// (A row of a thousand dots or empty lines says no more than three of them, and would take the patterns seconds.)
const outsideQuotes = text => halvesInFigures(asOthersWrite(String(text ?? '')).replace(/([\s.…>=-])\1{7,}/g, '$1$1$1').replace(/[*_~]+/g, '').replace(/"[^"\n]*"|“[^”\n]*”|«[^»\n]*»/g, ' " '));
/** The minutes until what a skip is to: "to the next morning"; null when it does not say. */
function goalMinutes(tail) {
    const m = RE_SKIP_GOAL.exec(tail);
    return !m ? null : /^(?:week|month|year)$/i.test(m[1] ?? '') ? SPAN_MINUTES[m[1].toLowerCase()] : 720;
}
/** Goals of a skip that lie within the day or the week, with the hour that stands for each: "to lunch", "to after school", "to tonight". */
const NEAR_GOALS = [['breakfast', 7.5], ['dawn|sunrise', 6], ['morning', 9], ['after\\s+lunch', 13.5], ['noon|midday|lunch(?:\\s*(?:time|break|hour))?', 12.5], ['after\\s+dinner', 20], ['dinner(?:\\s*time)?|supper|evening|dusk|sunset|nightfall|end\\s+of\\s+the\\s+day', 19],
    ['after\\s+(?:the\\s+)?school(?:\\s+day)?|(?:the\\s+)?end\\s+of\\s+the\\s+school\\s+day|afternoon', 16], ['tonight|night|bed\\s?time|curfew', 21.5], ['midnight', 24],
    // (A place or a lesson: a few hours at the most.)
    ['(?:after|(?:the\\s+)?end\\s+of)\\s+(?:the\\s+)?(?:class(?:es)?|lessons?|training|practice|work|patrol)|class|lessons?|homeroom|training|practice|cafeteria|canteen|gym|classroom|library|roof(?:top)?|locker\\s+rooms?|room|home', null]]
    .map(([words, hour]) => [new RegExp(`^(?:${words})$`, 'i'), hour, words]);
const RE_NEAR_GOAL = new RegExp(String.raw`^[\s,:(-]*(?:(?:ahead|forward|straight|right)\s+)*(?:to|until|till)\s+(?:the\s+|my\s+|our\s+|that\s+|this\s+)?(?:(?:early|late|later\s+(?:that|in\s+the)|same)\s+)?(?:(?:(?:next|coming)\s+)?(${WEEKDAYS.join('|')})|(${NEAR_GOALS.map(g => g[2]).join('|')}))\b(?!['’-]|\s+(?:of|before|after|when|where|that|camp|year|week|month|with|against|exams?|finals|festival|trip|arc|in)\b)`, 'i');
/**
 * The minutes until such a goal by the HUD's clock; null when it is another one. "Time skip to the evening of the raid" and
 * "to training, late June" name more than an hour, and the story may be in another arc then.
 */
function nearGoal(tail, clock) {
    const m = RE_NEAR_GOAL.exec(tail);
    if (!m || dateIn(tail) || /\b(?:spring|summer|autumn|winter|graduation)\b/i.test(tail) || TIMES.some(t => tail.search(t.re) >= 0)) return null;
    const now = readClock(clock);
    if (m[1]) return now.week === null ? 720 : ((WEEKDAYS.indexOf(m[1].toLowerCase()) - now.week + 7) % 7 || 7) * 1440;
    const hour = NEAR_GOALS.find(([re]) => re.test(m[2]))[1];
    const on = hour === null || now.hour === null ? 3 : (hour - now.hour + 24) % 24;
    // ("To lunch" at a quarter to one is not the lunch of the next day. But in the forenoon "to morning" is the next one.)
    return on > 22 && hour > 9 ? 60 : Math.max(60, Math.round(on * 60));
}
/**
 * The skip a player asks for in so many words.
 * @param {string} t The message, without what is said in quotation marks
 * @param {string} [clock] The HUD's Time line before it
 * @returns {{minutes: number|null, spoken: boolean}|null} `minutes` null when no length is given; `spoken` when it is only talked of: "a time skip"
 */
function skipAsked(t, clock = '') {
    let vague = null;
    const time = RE_TIME_SKIP.exec(t), before = time ? t.slice(0, time.index) : '';
    // ("That time skip was too long" and "that was a weird time skip" are about the last one.)
    if (time && !/\bthat\s+was\s+(?:an?|the)\s+(?:\w+\s+){0,2}$/i.test(before) && !(/\b(?:that|this|the|your|last)\s+(?:(?:last|big|long|huge)\s+)*$/i.test(before) && /^\s+(?:was|were|felt|went|has\s+been|is\s+(?:too|so|very|really|way)\b)/i.test(time[4]))) {
        // "A small time skip", with nothing it leads to, is a matter of hours.
        const small = /\b(?:small|short|little|tiny|quick|brief)[\s-]+$/i.test(before) && !/\b(?:to|until|till|exams?|over)\b/i.test(time[4]) && !TIMES.some(x => time[4].search(x.re) >= 0) ? 180 : null;
        const tail = RE_SKIP_TAIL.exec(time[4]), minutes = time[2] ? countMinutes(time[1], time[2], time[3]) : goalMinutes(time[4]) ?? (tail ? countMinutes(tail[1], tail[2], tail[3]) : null) ?? nearGoal(time[4], clock) ?? small;
        if (minutes) return { minutes, spoken: false };
        // "After the time skip I feel lost" asks for none. "After the time skip, we are second years" does.
        const behind = /\bafter\s+(?:the|that|this|your|our)\s+(?:(?:last|big|long|huge)\s+)*$/i.test(before) && /^,?\s+I(?:['’]m|\s+am|\s+feel)\s+(?:\w+\s+){0,3}(?:lost|confused|dizzy|disoriented)\b/i.test(time[4]);
        if (!behind) vague = { minutes: null, spoken: /\ban?\s$/i.test(before) };
    }
    const length = RE_SKIP_LENGTH.exec(t);
    if (length) return { minutes: countMinutes(length[1], length[2], length[3]), spoken: false };
    const to = RE_SKIP_TO.exec(t), until = to ? goalMinutes(to[1]) : null;
    if (until) return { minutes: until, spoken: false };
    const ahead = RE_SKIP_AHEAD.exec(t);
    if (ahead) {
        const tail = RE_SKIP_TAIL.exec(ahead[1]);
        return { minutes: goalMinutes(ahead[1]) ?? (tail ? countMinutes(tail[1], tail[2], tail[3]) : null) ?? nearGoal(ahead[1], clock), spoken: false };
    }
    return vague;
}
const IRREGULAR_PAST = 'was|were|had|did|lost|saw|came|went|got|took|found|left|met|told|said|gave|heard|broke|burnt|died|fell|ran|began|became|knew|thought|felt|stood|sat|lay|fought|won|made|kept|held|brought|bought|caught|taught|sent|spent|slept|woke|wrote|spoke|stole|snuck|drew|grew|threw|flew|drove|rode|rose|chose|froze|swore|wore|tore|bit|hid|led|paid|sold|shot|struck|stuck|swung|sang|sank|drank|ate|built|dreamt|learnt|lent|meant|understood|forgot|forgave|shook|awoke|dealt|dug|hung|slid|sprang|swam'
    + '|knelt|bent|crept|leapt|leant|clung|flung|slung|stung|wrung|strung|sped|bled|fled|fed|wept|swept|overslept|spun|strode|shrank|stank|dove|lit|spat|shone|sought|mistook|overheard|withdrew|overcame|undid|blew|rang|arose|strove|trod|wove|withstood|overtook|undertook|beheld|upheld|spilt|spelt|smelt|dwelt|wound|outran|foresaw|befell|misunderstood';
/** Regular ones: "sneaked", "vanished". Not "need" and "shed". */
const REGULAR_PAST = String.raw`(?!(?:need|feed|speed|bleed|heed|proceed|succeed|exceed|breed|shed|seed|weed|hundred|indeed)\b)\p{Ll}{2,}ed`;
/** Somebody did something: "my mother got sick", "it finally showed", "he never came home". Not "I am tired", nor "we need". */
const RE_DID = new RegExp(String.raw`\b(?:[Ii]|[Ww]e|[Hh]e|[Ss]he|[Ii]t|[Tt]hey|[Yy]ou|[Ww]ho|[Ee]very(?:one|body|thing)|[Ss]ome(?:one|body|thing)|[Nn]o(?:body|\s+one|thing)|[Pp]eople|[Tt]here|\p{Lu}\p{Ll}+|(?:[Mm]y|[Oo]ur|[Hh]is|[Hh]er|[Tt]heir|[Yy]our|[Tt]he|[Aa]n?)\s+\p{L}+(?:\s+\p{L}+)?)\s+(?:(?:never|finally|first|just|almost|even|all|\p{Ll}+ly)\s+)?(?:(?:${IRREGULAR_PAST})(?:n['’]t)?|${REGULAR_PAST})\b`, 'u');
/** Words that cannot belong to the subject of a clause: what follows them is another clause, or the verb has come already ("the gym is crowded", "the man who attacked us"). */
const NO_SUBJECT = 'who|whom|whose|that|which|what|where|when|while|why|how|as|and|or|but|if|because|so|than|then|to|of|in|on|at|for|with|from|by|is|are|am|be|been|was|were|has|have|had|do|does|did|can|could|will|would|shall|should|must|might|may|i|we|he|she|it|they|you|me|us|him|them|my|our|his|her|their|your|the|an?|not|no|very|too|more|most';
const SUBJECT_WORD = String.raw`(?!(?:${NO_SUBJECT})\b)[\p{Ll}-]+`;
/**
 * The main clause right behind an opening when its verb stands in the past: ", I lost my parents", " in Hosu my brother never came home".
 * Not "the camp is attacked", "I think about what Aizawa said", "I eat the soup my mother made", "I feel a little bit better", "we meet behind the old shed".
 */
const PAST_CLAUSE = String.raw`(?:,?\s+(?:back\s+)?(?:in|at|on|near|outside|behind|during|after|before|with)\s+(?:[^.,;:!?…\n"]{2,40},|\p{Lu}[\p{L}.]*))?,?\s+(?:`
    + String.raw`(?<who>(?:[Ii]|[Ww]e|[Hh]e|[Ss]he|[Ii]t|[Tt]hey|[Yy]ou|[Ee]very(?:one|body|thing)|[Ss]ome(?:one|body|thing)|[Nn]o(?:body|\s+one|thing)|[Tt]here|[Pp]eople)(?:\s+(?:all|both))?|\p{Lu}\p{Ll}+(?:\s+\p{Lu}\p{Ll}+)?(?:\s+and\s+(?:I|\p{Lu}\p{Ll}+))?)\s+(?:(?:never|finally|first|just|almost|even|\p{Ll}+ly)\s+)?(?:(?:${IRREGULAR_PAST})(?:n['’]t)?|${REGULAR_PAST})`
    // ("The two wounded students limp": behind the verb stands no noun of its own.)
    + String.raw`|(?:(?<whose>[Mm]y|[Oo]ur|[Hh]is|[Hh]er|[Tt]heir|[Yy]our)|[Tt]he|[Aa]n?)\s+(?:${SUBJECT_WORD}|(?!\p{Ll}+s\s)${SUBJECT_WORD}\s+(?!\p{Ll}+s\s)${SUBJECT_WORD})\s+(?:(?:never|finally|first|just|almost|even|\p{Ll}+ly)\s+)?(?:(?!(?:bit|rose|shot|spoke|lent|dove|wound|saw|stole)\b)(?:${IRREGULAR_PAST})(?:n['’]t)?|${REGULAR_PAST}(?=\s*(?:[.,;:!?…\n—–]|$)|\s+(?:the|an?|my|our|his|her|their|your|me|us|him|them|it|you|in|on|at|to|from|with|by|for|into|through|behind|before|after|around|up|down|away|off|out|over|back|and|but|when|while|because|\p{Ll}+ly|\p{Lu}\p{Ll}+)(?![\p{L}])))`
    + String.raw`)(?![\p{L}])`;
const RE_PAST_CLAUSE = new RegExp(`^${PAST_CLAUSE}`, 'u'), RE_DAY_OF = /^(?:(?:and|then)\s+)*(?:on\s+)?the\s+(?:day|morning|evening|night)\s+of\s+(?:the|my|our|his|her|their)(?=\s)/i, RE_PAST_BEHIND_DAY = new RegExp(String.raw`^(?:\s+[\p{L}\d'’.-]+){1,3}?${PAST_CLAUSE}`, 'u');
/** Somebody is telling of it: "…, I tell Deku". */
const RE_TELLING = /,\s*(?:[Ii]|[Ww]e|[Hh]e|[Ss]he|[Tt]hey|\p{Lu}\p{Ll}+)\s+(?:\p{Ll}+ly\s+)?(?:tells?|says?|explains?|admits?|confess(?:es)?|repl(?:y|ies)|answers?)\b/u;
const RE_THATS_WHY = /\b(?:[Tt]hat|[Tt]his|which)(?:['’]s|\s+is)\s+why\b/;
/** What somebody does at this moment: "I look at my hands", "He shrugs", "I'm here". */
const RE_DOES = new RegExp(String.raw`\b[Ii](?:['’]m|\s+am|\s+have)\b|\b[Ii]\s+(?:(?:just|still|now|then|only|\p{Ll}+ly)\s+)?(?!(?:${IRREGULAR_PAST}|put|hit|cut|let|set|shut|read|hurt|quit|beat|bet|cast|split|spread|burst|would|could|should|might|must|may|can|cannot|will|shall|never|always|also|almost|even|ever|just|still|now|then|only|and|or|but|too|alone|who|once|first|finally|instead|soon|again|later|very|quite|kind|sort|myself|both|all|to|in|on|at|with|for)\b|\p{Ll}+ly\b|${REGULAR_PAST}\b)\p{Ll}+(?!['’]t)\b|\b(?:[Hh]e|[Ss]he)\s+(?!(?:was|always|perhaps|sometimes|as|his)\b)\p{Ll}+s\b`, 'u');
/** The first sentence of a text. */
const firstSentence = text => /^[^.!?…\n]{0,240}/.exec(text)[0];
/**
 * Whether a message that opens with another day (`head`) only tells of it: "That night, I lost my parents. That's why I want to be a
 * hero", "On the day of the exam I saw you smash the robot". For that the verb of its first main clause has to stand in the past, and
 * somebody has to speak of it behind it, or act in the present when it was somebody else who did something: "That evening my father
 * never came home. I show her the picture." ("In the evening I finished my homework. Now I sit on the roof" goes on, and so does "By
 * nightfall the rain stopped. I look out".) A message that stays in the past ("That night, I sneaked out to
 * train. I crept past his door.") is being played, and so is one whose speech stands in quotation marks: the rest of it is no speech.
 * `part`: whether it opens with a part of the day or another day, not with a date or a heading.
 */
function isTold(t, head, part) {
    const of = part ? RE_DAY_OF.exec(t) : null, at = of ? of[0].length : head.length, clause = (of ? RE_PAST_BEHIND_DAY : RE_PAST_CLAUSE).exec(t.slice(at, at + 300));
    if (!clause) return false;
    if (RE_TELLING.test(t)) return true;
    const rest = t.slice(at + clause[0].length), first = firstSentence(rest);
    // ("That night the door was locked. I knock.")
    if (!part || t.includes('"') || (/\b(?:was|were)$/.test(clause[0]) && /^\s+(?:\p{Ll}+ly\s+)?\p{Ll}+(?:ed|en|ing|ught|ound)\b/u.test(rest))) return false;
    // "…, and I still feel terrible about it", "…, so I ask Kirishima if he comes"
    const goesOn = /,?\s+(?:so|and)\s+(?:now\s+)?(?=I\s+(?:still\s+)?\p{Ll})/u.exec(first);
    const why = RE_THATS_WHY.exec(rest), { who, whose } = clause.groups, other = who ? !/^(?:i|we|it|there|every\w+|some\w+|no(?:body|thing|\s+one)|people)\b|\sI$/i.test(who) : !!whose;
    return (!!why && RE_DOES.test(rest.slice(why.index))) || (!!of && /\byou\b/i.test(clause[0] + first)) || (!!goesOn && /\bso\b|\bstill\b|\bnow\b/.test(first.slice(goesOn.index)) && RE_DOES.test(first.slice(goesOn.index))) || (other && RE_DOES.test(rest.slice(first.length)));
}
/** The day itself is what comes: "The day of the festival is getting closer". */
const RE_DAY_NEARS = /^(?:(?:and|then)\s+)*(?:on\s+)?the\s+(?:day|morning|evening|night)\s+of\s+[^.,;:!?\n]{2,40}?(?:(?:\s+(?:is|are)|['’]s)\s+(?:(?:finally|already|still|slowly|only|\w+ly)\s+)?(?:coming(?!\s+to\b)|getting\s+(?:closer|near(?:er)?)|(?:drawing|moving|creeping)\s+(?:closer|near(?:er)?)|approaching|near(?=\s*(?:[,.!]|$))|(?:\w+\s+){0,2}(?:away|off)\b)|\s+(?:approaches|draws?\s+near(?:er)?|(?:comes|gets)\s+closer))\b/i;
/** A visit that is announced: "my parents are coming, so I clean my room". Not somebody "coming down the hallway". */
const RE_VISIT = /^,?\s+(?:(?:my|our|his|her|their)\s+[\p{Ll}-]+(?:\s+[\p{Ll}-]+)?|\p{Lu}\p{Ll}+(?:\s+(?:and\s+)?\p{Lu}\p{Ll}+)?)(?:\s+(?:is|are)|['’]s)\s+coming(?=\s*(?:[.,!]|$)|\s+(?:over|by|to\s+(?:visit|see))\b)/u;
/** What one has an appointment for: "we have a test", "there's a party", "the exams start". */
const WHO_HAS = String.raw`(?:[Ii]|[Ww]e|[Tt]hey|[Hh]e|[Ss]he|\p{Lu}\p{Ll}+)(?:\s+(?:have|has)(?:\s+got)?|['’](?:ve|s)\s+got|(?:['’](?:m|re|s)|\s+(?:am|are|is))\s+having)|[Tt]here(?:['’]s|\s+is|\s+are)`, TO_PASS = 'tests?|exams?|quiz|finals|presentation', TO_MEET = 'match|date|meeting|appointment|interview|party|competition|tournament|trip|concert';
const RE_APPOINTED = new RegExp(String.raw`^,?\s+(?:(?:${WHO_HAS})\s+(?:(?:an?|another|our|my|the)\s+)?(?:${SUBJECT_WORD}\s+){0,2}?(?:(${TO_PASS})|${TO_MEET})|(?:the|our|my)\s+(?:${SUBJECT_WORD}\s+)?(?:(${TO_PASS})|${TO_MEET})\s+(?:starts?|begins?))\b`, 'u');
/** A day of the week, and then nothing but what one has to do or wants to: "On Friday I have to hand in the form." */
const RE_ONLY_MEANT = new RegExp(String.raw`^,?\s+(?:[Ii]|[Ww]e)\s+(?:(?:have|need|want|plan)\s+to|have\s+an?\s+(?:test|exam|quiz|date|meeting|appointment|interview))\b(?![^\n]*\b(?:and|so|but)\b)[^.,;:!?…\n"]{0,60}[.!…]?\s*$`, 'u');
/** All of it is said to somebody: "On Sunday I'm free, I tell her." */
const RE_ALL_SAID = /^,?\s+[^.,;:!?…\n"]{2,80},\s*I\s+(?:\p{Ll}+ly\s+)?(?:tell|remind|assure|promise)\s+(?:her|him|them|\p{Lu}\p{Ll}+|my\s+\p{Ll}+)\s*(?:[.!…]|$)/u;
/**
 * Whether the opening that `head` ends is a plan or a habit, or the reason of something: "That night in Kamino is why I'm here".
 * In the present tense an opening is being played ("In the evening we have a small party", "On Friday I can hardly walk"), unless the day
 * or a visit is what comes, or the sentence itself shows that it is said now and for later: "On Monday we have a test, so I study now".
 */
function isPlanned(t, head, day) {
    const rest = t.slice(head.length);
    if (/^(?:(?:and|then)\s+)*by\s+night,?\s+(?:I|we|he|she)\s+(?:works?|am\s+an?|is\s+an?)\b/i.test(t) || /^,?\s+(?:I|we|he|she|they)\s+(?:usually|often|always|normally)\b/i.test(rest) || RE_DAY_NEARS.test(t)) return true;
    if (/\bthat\b/i.test(head)) return /^(?:\s+(?:in|at|on|with)\s+(?:the\s+)?[\p{L}.-]+(?:\s+[\p{L}-]+)?)?\s+is\s+(?:the\s+reason|why|how|when)\b/u.test(rest);
    if (RE_VISIT.test(rest)) return true;
    const weekday = !!day?.[1], appointed = RE_APPOINTED.exec(rest);
    if (appointed) {
        const more = firstSentence(rest.slice(appointed[0].length));
        if (/,?\s+so\s+(?!now\b).*\bnow\s*$/.test(more) || (weekday && (((appointed[1] ?? appointed[2]) && /,\s*so\s+(?:now\s+)?I\b/.test(more)) || (/,\s*(?:do|are|will|would|can|could|want|wanna)\b.*\b(?:you|come)\b/i.test(more) && rest[appointed[0].length + more.length] === '?')))) return true;
    }
    return weekday && (RE_ONLY_MEANT.test(rest) || RE_ALL_SAID.test(rest));
}
/** A question that a day, a month or a name answers: "So when do we meet?", "What is your name?" Not "Text me when you get home, okay?" */
const RE_ASKS_WHEN = new RegExp(String.raw`^\s*(?:(?:so|and|but|well|oh|ah|hey|ok|okay|wait|now|then|by\s+the\s+way|tell\s+me,|\p{L}+,)[,\s]+){0,3}(?:(?:(?:do|can|could)\s+you\s+(?:know|tell\s+me|remember)|tell\s+me)\s+(?:when|(?:what|which)\s+(?:day|date|month))\b|(?:since\s+|until\s+)?when(?:['’]s|\s+(?:is|are|was|were|do|does|did|will|would|should|shall|can|could|have|has|am))\b|(?:on\s+|in\s+)?(?:what|which)(?:['’]s|\s+(?:is|was|are))?\s+(?:(?:your|the|his|her|our)\s+)?(?:[\p{L}-]+\s+)?(?:day|date|month|week|year|season|holiday|time|names?|birthday)\b|how\s+soon\b|what\s+(?:should|can|do|are)\s+(?:i|we|they|you)\s+call(?:ed)?\b|who\s+are\s+you\b|(?:what\s+about\s+)?your\s+(?:name|birthday)\s*\?)`, 'iu');
/** Whether one of the last things said in the bot's reply is such a question. */
function asksWhen(reply) {
    const prose = proseOf(reply).replace(/<!--[\s\S]*?-->/g, ''), speech = prose.match(/"[^"\n]*"|“[^”\n]*”|«[^»\n]*»/g);
    return ((speech ? speech.slice(-2).join(' ') : prose.slice(-300)).match(/[^.!?…"“”«»\n]{1,200}\?/g) ?? []).some(q => RE_ASKS_WHEN.test(q));
}
/** What somebody does who has just answered: "I smile at her", "I shrug". */
const RE_ANSWERED = /^[\s.!…]*(?:$|(?:I|He|She)\s+(?:\p{Ll}+ly\s+)?(?:smiles?|grins?|winks?|nods?|shrugs?|laughs?|chuckles?|blush(?:es)?|says?|answers?|repl(?:y|ies)|tells?|mumbles?|mutters?)\b|I\s+(?:give|offer|hold\s+out|shake)\s+(?:(?:her|him|them)\s+)?(?:my|her|his)\s+hand\b|(?:[Ww]hy|[Ww]hat|[Hh]ow|[Aa]nd)\b[^.!…\n]{0,60}\?)/u;
/**
 * Whether a day or a month at the start of a message is an answer or a name: "October 3rd. Why, when's yours?", "Saturday? Sure",
 * "June. June Carter.", "It's August, my brother!" `named` is the day, `rest` what follows it. "Saturday morning. I wait at the gate." is a
 * heading, whatever was asked.
 */
function isAnswer(named, rest, reply) {
    if (/^\s*\?/.test(rest) || /^[\s.,!…]*[^.!?…\n]{0,30}?(?:\b(?:and|about)\s+you|\byours)\s*\?/i.test(rest)) return true;
    if (/^\s*,\s*(?:I\s+(?:say|answer|reply|respond|think|guess|mumble|mutter)\b(?=\s*(?:[.,;!?…\n]|$)|\s+(?:when|as|to|with|and|because|\w+ly)\b)|(?:of\s+course|obviously|maybe|probably)\s*(?:[.!?…\n]|$))/i.test(rest)) return true;
    const name = named.replace(/^(?:(?:and|now|then|it['’]?s|it\s+is)\s+)+/i, '').trim(), again = /^[.,!…\s]+(\p{L}+)\s+\p{Lu}\p{Ll}/u.exec(rest)?.[1];
    if ((again && again.toLowerCase() === name.toLowerCase()) || /^(?:April|May|June|August)\s+(?!Fool|Day\b)\p{Lu}\p{Ll}/u.test(name)) return true;
    if (/^(?:april|may|june|august)$/i.test(name) && /^\s*,\s*(?:my|our|his|her)\b/i.test(rest)) return true;
    return /^\s*(?:[.!…]|$)/.test(rest) && RE_ANSWERED.test(rest) && asksWhen(reply);
}
/** The teacher and hero of that name, in the last reply or its Cast line. (The time of day has a small letter.) */
const RE_MIDNIGHT_HERSELF = /\b(?:Midnight|Nemuri|Kayama)\b/;
/** Days that go by a name. */
const NAMED_DAYS = [[/\bchristmas\s+eve\b/i, 'December 24'], [/\b(?:christmas|x-?mas)(?:\s+day)?\b/i, 'December 25'], [/\bnew\s+year['’]?s\s+eve\b/i, 'December 31'], [/\bnew\s+year(?:['’]?s)?(?:\s+day)?\b/i, 'January 1'],
    [/\bhalloween\b/i, 'October 31'], [/\bvalentine['’]?s(?:\s+day)?\b/i, 'February 14'], [/\bwhite\s+day\b/i, 'March 14']];
/** A date as somebody writes it: "late November", "the end of March", "Christmas". */
const NAMED_DATE = String.raw`(?:the\s+)?(?:(?:(?:early|mid|late)[\s-]+|(?:beginning|start|middle|end|first\s+days?|last\s+days?)\s+of\s+)?(?:${MONTH})\b(?!['’]s)|(?:christmas|x-?mas|new\s+year|halloween|valentine|white\s+day)(?!(?:['’]?s)?\s+(?:tree|party|market|presents?|gifts?|lights?|decorations?|cake|cookies|dinner|songs?|carols?|ball|cards?|shopping|stockings?|sweaters?|hats?|chocolates?)\b))[^.,;:!?\n]{0,24}`;
/** "Skip to late November", "can we jump to Christmas?" And "… now it's late March", "It was already December." */
const RE_SKIP_TO_DATE = new RegExp(String.raw`${NOT_REFUSED}\b(?:(?:time[\s-]?)?skip|jump|fast[\s-]?forward)\s+(?:way\s+|far\s+|ahead\s+|forward\s+|straight\s+|right\s+)*(?:to|until|till)\s+(${NAMED_DATE})`, 'i');
// ("Now April laughs" is about somebody of that name.)
const RE_TODAY = new RegExp(String.raw`(?:\bnow\s+(?:it['’]?s\s+|it\s+is\s+|(?=(?:early|mid|late|the\s+(?:beginning|start|middle|end))\b)|(?=(?:${MONTH})\b(?:\s*(?:[.,;:!?…*\n)]|$)|\s+(?:is\s+here|has\s+come|has\s+begun)\b)))|\bit(?:['’]?s|\s+is|\s+was)\s+(?:now|already)\s+|^[^\p{L}\p{N}"]*it(?:['’]?s|\s+is)\s+)(?:already\s+)?(${NAMED_DATE})`, 'iu');
/** How many days after the HUD's date a named one is; 0 when it is none, or not ahead. A month is taken from its first day on, a third of one from its middle. */
function daysUntil(named, clock, most = 200) {
    const text = (NAMED_DAYS.find(([re]) => re.test(named))?.[1] ?? named).replace(/\b(?:(first\s+days?|beginning|start)|(middle)|last\s+days?|end)\s+of\s+/i, (all, begins, middle) => (begins ? 'early ' : middle ? 'mid ' : 'late '));
    const goal = dateIn(text), today = dateIn(clock);
    const days = goal && today ? (goal.day - (goal.exact === 'month' ? 14 : 0) - today.day + 365) % 365 : 0;
    return days <= most ? days : 0;
}
/** How many days a message lets pass by giving a date: the one it asks to skip to, or the one it is now. `reply`: see skipMinutes. */
function dateAhead(text, clock, reply = '') {
    const t = outsideQuotes(text), to = RE_SKIP_TO_DATE.exec(t), now = to || RE_RECALL.test(t) ? null : RE_TODAY.exec(t);
    if (to) return daysUntil(to[1], clock, 330);
    if (now && !/\b(?:now|already)\b/i.test(now[0]) && isAnswer(now[1], t.slice(now.index + now[0].length), reply)) return 0;
    // ("Now march!" is an order.)
    return now && !(/^march\b/i.test(now[1]) && t[now.index + now[0].search(/march/i) + 5] === '!') ? daysUntil(now[1], clock) : 0;
}
/** The words such an opening is made of: "April", "Mid-April", "The last days of March", "Monday morning", "On the third evening". */
const MOMENT_WORDS = new RegExp(String.raw`^(?:${MONTH}|${WEEKDAYS.join('|')}|the|a|an|of|in|on|at|it|it['’]?s|is|now|then|and|by|already|finally|again|around|about|early|mid|late|later|same|that|end|beginning|start|middle|half|days?|weeks?|weekend|morning|noon|midday|afternoon|evening|night|midnight|dawn|dusk|sunrise|sunset|school|class|classes|lessons|christmas|x-?mas|eve|halloween|valentine['’]?s|white|new|year['’]?s?|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|\d{1,2}(?:st|nd|rd|th)?)$`, 'i');
const NTH = String.raw`(?:second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|(?:[2-9]|[1-9]\d)(?:nd|rd|th))\s+(?:day|morning|afternoon|evening|night)\b`, RE_NTH = new RegExp(String.raw`\b${NTH}`, 'i');
/** "On the third evening we are on patrol", "The day of the festival." and "On Monday everybody talks": another day, however the sentence goes on. */
const RE_DAY_OPENS = new RegExp(String.raw`^(?:(?:and|then)\s+)*(?:on\s+the\s+(?:${NTH}|(?:last|final)\s+(?:day|morning|evening|night)\b)|(?:on\s+)?the\s+(?:day|morning|evening|night)\s+of\s+(?:the|my|our|his|her|their)\s+[^.,:;!?\n]{2,40}(?=[.,:;!\n])|on\s+(${WEEKDAYS.join('|')})\b(?!s\b|['’]|,?\s+[\w'’]+(?:\s+would|\s+will|\s+shall|['’]d|['’]ll)\b))`, 'i');
/** "In the evening we sit in the corridor": a part of the day at the start of a sentence that goes on. Not "In the morning light", nor "In the morning I will ask her". */
const RE_PART_OPENS = /^(?:(?:and|then)\s+)*(?:(?:(?:late|early)\s+)?in\s+the|by|towards?|later\s+(?:that|in\s+the)|that\s+same|that)\s+(?:(?:early|late)\s+)?(morning|noon|midday|afternoon|evening|night|midnight|dusk|dawn|nightfall|sunset)\b(?!\s+(?:light|sun|sky|air|mist|fog|chill|cold|heat|rain|breeze|wind|rush|news|shift|glow|hours?|before|of|is|was|when)\b|['’]|,?\s+[\w'’]+(?:\s+would|\s+will|\s+shall|['’]d|['’]ll)\b)/i;
/**
 * The time a message lets pass by naming a moment at its very start: "April. The first day of school.", "Christmas Eve:",
 * "Monday morning,", "In the evening we sit in the corridor". Counted from the clock of the HUD.
 * @param {string} text The player's message
 * @param {string} clock The HUD's Time line
 * @param {string} [reply] See skipMinutes
 * @returns {number} Minutes; 0 when it names no moment, or one that is not ahead
 */
function momentAhead(text, clock, reply = '') {
    const t = outsideQuotes(text).replace(/^[^\p{L}\p{N}"]+/u, ''), now = readClock(clock);
    if (!clock || !t || RE_RECALL.test(t.slice(0, 240))) return 0;
    const day = RE_DAY_OPENS.exec(t), part = day ?? RE_PART_OPENS.exec(t);
    if (part && (isTold(t, part[0], true) || isPlanned(t, part[0], day) || isAnswer(part[0], t.slice(part[0].length), reply))) return 0;
    if (day && !(day[1] && now.week !== null)) return 720;
    let head = part ? part[0] : (/^[^.,;:!?…—–\n()[\]{}|"]{2,60}(?=[.,;:!?…—–\n()[\]{}|]|$)/.exec(t)?.[0] ?? '').trim();
    if (!head || (!part && !head.split(/[\s-]+/).every(w => MOMENT_WORDS.test(w)))) return 0;
    // ("March!" is an order.)
    if (/(?:^|\s)march$/i.test(head) && t[head.length] === '!') return 0;
    if (!part && (isTold(t, head, false) || isAnswer(head, t.slice(head.length), reply))) return 0;
    // "Midnight! Behind you!" calls the hero of that name. By itself the word is an hour only as "Midnight." or "Midnight:", and when she is not about.
    if (!part && (/^midnight$/i.test(head) || (/\sMidnight$/.test(head) && !/\b(?:at|by|around|about)\sMidnight$/i.test(head))) && (!/^(?:\.(?!\.)|\s*(?:[—–:]|$)|[^\S\n]*\n)/.test(t.slice(head.length)) || RE_MIDNIGHT_HERSELF.test(proseOf(reply)))) return 0;
    // "April. That was when it all began": somebody is telling of it.
    if (/^[\s.,;:!?…—–-]*(?:that|this|it)\s*(?:was|['’]s\s+(?:when|how)|is\s+when)\b/i.test(t.slice(head.length))) return 0;
    // (The day of the month may stand behind a comma: "Monday, April 8".)
    if (!part && !dateIn(head)) head += /^,[^.;:!?…\n—–]{2,24}/.exec(t.slice(head.length))?.[0] ?? '';
    for (const [re, date] of NAMED_DAYS) if (re.test(head)) { head = date; break; }
    head = head.replace(/\b(?:(first)\s+(?:days?|week)|(last)\s+(?:days?|week)|(beginning|start)|(middle)|(end))\s+of\s+(?=[A-Z])/, (all, first, last, begins, middle) => (first || begins ? 'early ' : middle ? 'mid ' : 'late '));
    const goal = dateIn(head), today = dateIn(clock);
    if (goal) {
        if (!today) return 0;
        // Where only the month or a part of it is named, it begins with its first day; a clock that is as vague stands in its middle.
        const from = goal.day - (goal.exact === 'day' ? 0 : goal.exact === 'third' ? 4 : 14), days = (from - today.day + 365) % 365;
        return days > 0 && days <= 200 ? days * 1440 : 0;
    }
    const then = readClock(head);
    if (then.week !== null) return now.week === null ? 720 : ((then.week - now.week + 7) % 7) * 1440;
    if (RE_NTH.test(head)) return 720;
    if (then.hour === null || now.hour === null || /\b(?:first|last)\b/i.test(head)) return 0;
    // A part of the day: the next one of its kind. Less than two hours on it is the same afternoon.
    const on = ((then.hour - now.hour + 24) % 24) * 60;
    return on >= 120 && on <= 1080 ? Math.round(on) : 0;
}
/**
 * The minutes a player's message lets pass: "3 hours later", "The next morning,", a line that says only "LATER". 0 when it says nothing of the kind.
 * @param {string} text
 * @param {string} [clock] The HUD's Time line before it, for a message that names a day or an hour
 * @param {string} [reply] The bot's reply before it: whether it has asked for a day, and whether Midnight is there
 */
export function skipMinutes(text, clock = '', reply = '') {
    // (Once for the battles and once for the scene menu, each with the reply it knows of.)
    const t = String(text ?? ''), had = skipsKept.get(t) ?? [], was = had.find(x => x.clock === clock && x.reply === reply);
    if (was) return was.minutes;
    const minutes = minutesSkipped(text, clock, reply);
    if (skipsKept.size >= 3000) skipsKept.clear();
    skipsKept.set(t, [...had.slice(-3), { clock, reply, minutes }]);
    return minutes;
}
const skipsKept = new Map();
function minutesSkipped(text, clock, reply) {
    let t = outsideQuotes(text);
    let most = 0;
    // In a message that remembers something, only the present tense ("A week passes") and a line of its own ("2 WEEKS LATER") count.
    if (RE_RECALL.test(t)) {
        for (const m of t.matchAll(RE_SPAN)) if (/(?:pass|passes|go(?:es)?\s+by)$/i.test(m[0])) most = Math.max(most, spanMinutes(m));
        t = t.split('\n').filter(l => l.trim().split(/\s+/).length <= 5).join('\n');
    }
    // ("He vanished in Kyoto, and two months later they found his mask, I tell the detective": told, not played.)
    for (const m of t.matchAll(RE_SPAN)) if (!(m[0][0] === ',' && didBehind(t, m.index + m[0].length) && RE_TELLING.test(t))) most = Math.max(most, spanMinutes(m));
    for (const m of t.matchAll(RE_NEXT)) {
        const [, the, unit, own, word] = m, long = NEXT_MINUTES[unit.toLowerCase()];
        // "Next week I have a test" is talk of what is to come. "The next week I train" is not.
        if (long ? own || (!the && word) : false) continue;
        if (!word || own || /^\p{Lu}/u.test(word) || RE_NEXT_GOES_ON.test(word)) most = Math.max(most, long ?? 720);
    }
    most = Math.max(most, momentAhead(text, clock, reply), dateAhead(text, clock, reply) * 1440);
    const asked = skipAsked(t, clock);
    if (asked && !asked.spoken) most = Math.max(most, asked.minutes ?? 180);
    if (RE_A_WHILE.test(t)) most = Math.max(most, 180);
    // No length given. In the middle of a battle it is a matter of an hour or two.
    if (/^[\s.…>:-]*later[\s.…:!-]*$/im.test(t) || /(?:^|[.!?…\n(\[])[\s.…>-]*(?:a+nd\s+|then\s+)?(?:some\s?time|a\s+while)\s+later\b/i.test(t)) most = Math.max(most, 120);
    return Math.round(most);
}

/** A skip shorter than this stays inside its period and needs no hint. */
const SKIP_MIN_DAYS = 7;
/** The clock has to move this far between two replies to count as a skip the bot made. */
const CLOCK_JUMP_DAYS = 28;

function skipDays(number, unit, plural) {
    return Math.round(countOf(number, plural) * SKIP_UNIT[String(unit).toLowerCase()]);
}

/** Whether the first words behind a span of time tell what somebody did: "a year later my mother got sick", "two years later it finally showed". */
const didBehind = (text, at) => RE_DID.test(/^[\s,]*(?:[^\s.!?…\n]+\s+){0,3}[^\s.!?…\n]*/.exec(text.slice(at, at + 120))?.[0] ?? '');
const RE_SPAN_OPENS = new RegExp(String.raw`${SKIP_START}(?:(?:but|yet|well|many|countless|more\s+than|a\s+good)\s+)*$`, 'i');
/** Words of remembering that are not taken back: not "I don't remember anything". */
const recalls = text => RE_RECALL.test(text.replace(/\b(?:(?:don|can|didn|couldn|won)['’]?t|cannot|not|nothing|never|no|barely|hardly)\s+(?:\w+\s+){0,2}?(?:remember\w*|recall\w*|memor(?:y|ies))\b|\b(?:remember|recall)\w*\s+(?:nothing|anything)\b/gi, ''));
/**
 * Whether a span of time is only talked of: somebody tells of the past ("My father left and a year later my mother got sick. I look
 * away"), supposes something ("If a month goes by", "We should meet again a week later") or asks ("How many months passed?"). Not "I wake
 * up three weeks later in the hospital", nor "Two weeks later I got into U.A.", "Finally, two weeks later the cast came off" and "I
 * trained and two weeks later I passed the test" of a player who writes in the past tense.
 * @param {boolean} aside Whether the message stands outside the story: "[OOC: I would like to continue two weeks later]" asks for it
 */
function isTalkOf(text, m, aside) {
    const before = text.slice(0, m.index), behind = text.slice(m.index + m[0].length);
    if (/\b(?:if|before|once|every|each|whenever|unless|how\s+many)\s+(?:(?:the|an?|another|this|that|even|just)\s+)*$/i.test(before)) return true;
    if (aside) return false;
    if (/^,?\s+\w+(?:\s+would|\s+will|['’]ll)\b/i.test(behind)) return true;
    const sentence = before.slice(-400).split(/[!?…\n;:([]|\.(?=\s)/).pop(), did = didBehind(text, m.index + m[0].length), phrase = /^(.*?),\s*(?:(?:and|then|about|around|only|just|some)\s+)*$/.exec(sentence)?.[1];
    // "Finally, two weeks later", "Back at U.A., three weeks later"
    if (RE_SPAN_OPENS.test(before.slice(-80)) || (phrase && phrase.trim().split(/\s+/).length <= 6 && !RE_DID.test(phrase))) return did && recalls(before);
    if (recalls(sentence)) return true;
    if (/(?:\b(?:should|would|will|shall|might)|['’]ll)\b(?:(?!\band\b)[^,]){0,120}$/i.test(sentence) && !/\b(?:continue|pick|resume|start|scene|story|skip|jump)\b/i.test(sentence)) return true;
    // ("I come back two weeks later, the wounds healed": what I do is the sentence.)
    return did && !RE_DOES.test(sentence.split(',').pop()) && (RE_TELLING.test(behind) || (!/^[\s,]*(?:finally\s+)?(?:i|we)\b/i.test(behind) && RE_DOES.test(behind)));
}
/** What of the bot's last reply tells how the player's message is meant (see skipMinutes). */
const lastReply = state => `${state.botText ?? ''}\nCast: ${[...(state.cast ?? []), ...(state.castFull ?? []).map(x => x.full)].join(', ')}`;

/**
 * A time skip that can carry the story out of its period: asked for in the player's newest message ("2 MONTHS
 * LATER", "Timeskip three weeks.", or with no length, "MUCH LATER"), or made by the bot's last reply, whose HUD date jumped while the era stayed.
 * @param {ReturnType<typeof readState>} state
 * @param {string|null} era The era in use
 * @returns {{source: 'message'|'clock', days: number|null, from?: string, to?: string}|null}
 */
export function readSkip(state, era) {
    // A stage command in the same message has already settled the period.
    if (!state || state.eraSource === 'your stage command') return null;
    const text = outsideQuotes(state.userText), reply = lastReply(state), minutes = skipMinutes(state.userText, state.time, reply), aside = isAside(state.userText);
    // ("The days slipped by, then the weeks slipped by": the longest of them.)
    const long = m => (!m[1] && /^year/i.test(m[2]) ? 0 : skipDays(m[1], m[2], !!m[3]));
    const span = [...text.matchAll(new RegExp(RE_SKIP_SPAN.source, 'gi'))].filter(m => minutes >= (long(m) - 1) * 1440 || !isTalkOf(text, m, aside)).sort((a, b) => long(b) - long(a))[0], date = span ? 0 : dateAhead(state.userText, state.time, reply), asked = span ? null : skipAsked(text, state.time);
    if (date >= SKIP_MIN_DAYS) return { source: 'message', days: date, dated: true };
    if (span || asked) {
        const days = span ? skipDays(span[1], span[2], !!span[3]) : asked.minutes ? Math.floor(asked.minutes / 1440) : null;
        return days === null || days >= SKIP_MIN_DAYS ? { source: 'message', days } : null;
    }
    // "The next month", "April. The first day of school."
    const named = Math.floor(minutes / 1440);
    if (named >= SKIP_MIN_DAYS) return { source: 'message', days: named };
    // Its length unknown, the skip is offered as one: the bot is told to keep the period if the story is still in it.
    if (RE_SKIP_VAGUE.test(text)) return { source: 'message', days: null };
    const goal = skipGoal(text)?.text;
    if (goal && (RE_GOAL_WHEN.test(goal) || TIMES.some(t => t.era > era && goal.search(t.re) >= 0))) return { source: 'message', days: null };
    const gone = RE_CAME_AND_WENT.exec(text)?.[1], until = gone ? daysUntil(gone, state.time) : 0;
    if (until >= SKIP_MIN_DAYS) return { source: 'message', days: until + 3, dated: true };
    if (gone && TIMES.some(t => t.era >= era && [...gone.matchAll(t.re)].some(m => t.era > era || !NOT_ITS_END.test(m[0])))) return { source: 'message', days: null };
    const before = dayOfYear(state.prevTime), now = dayOfYear(state.time);
    if (before !== null && now !== null && state.prevEra && state.prevEra === era) {
        const days = (now - before + 365) % 365;
        const date = text => dateIn(text).text;
        // ("March · 23:50", then "April · 00:10": twenty minutes. At the most it is a day and some hours.)
        const turned = minutesBetween(state.prevTime, state.time);
        if (days >= CLOCK_JUMP_DAYS && days <= 300 && !(turned?.least && turned.minutes < 2880)) return { source: 'clock', days, from: date(state.prevTime), to: date(state.time) };
    }
    return null;
}

/** A length of time in words, the same wherever it is named: "about 10 days", "about 2 weeks", "about 8 years". */
function spanText(days) {
    if (days === null || days === undefined) return '';
    const say = (n, unit) => (n <= 1 ? `about a ${unit}` : `about ${n} ${unit}s`);
    if (days >= 330) return say(Math.round(days / 365), 'year');
    if (days >= 25) return say(Math.round(days / 30), 'month');
    return days >= 14 || days === 7 ? say(Math.round(days / 7), 'week') : say(days, 'day');
}

/**
 * Roughly when each main-story period falls, in a school year that starts in April. The story book names a month
 * for a handful of periods only (the late-November ranking, the late-March raids, April on the streets); the rest
 * follows the usual calendar of the series. It is a guide for a time skip and nothing more: a campaign keeps its
 * own clock, and the bot is told to go by where its story stands.
 */
export const ERA_CALENDAR = Object.freeze({
    'MHA-00': 'the months up to late February', 'MHA-01': 'late February', 'MHA-02': 'early April', 'MHA-03': 'April',
    'MHA-04': 'April', 'MHA-05': 'early May', 'MHA-06': 'May to early June', 'MHA-07': 'late June to July',
    'MHA-08': 'late July to August', 'MHA-09': 'August', 'MHA-10': 'late August to September',
    'MHA-11': 'September to October', 'MHA-12': 'October to November', 'MHA-13': 'November', 'MHA-14': 'late November',
    'MHA-15': 'late November to December', 'MHA-16': 'December', 'MHA-17': 'late December to late March',
    'MHA-18': 'late March to early April', 'MHA-19': 'April', 'MHA-24': 'eight years on',
});

// ---------------------------------------------------------------------------------------------------------------
// When an arc is over
// ---------------------------------------------------------------------------------------------------------------

/** Events that are several: "the final exams", "the raids on Gunga and Jaku". */
const RE_MANY = /^the (?:\w+ ){0,2}(?:exams|studies|raids|weeks|preparations|years)\b/;

/**
 * What each arc of the main story turns on, the chapter with which that is over (`over`: what comes after it is
 * aftermath, which a story may play or leave out), and what the arc begins with. `from` stands where weeks or months lie
 * between the arc before and this one: the day of the year on which it usually begins, in the calendar of the series.
 * (`within`: for so many days from then on the story counts as having got there; 150 where nothing is said. `still`: the
 * last chapter of the event, where it goes on past `over`: once a night has passed it is over all the same. `parts`: the
 * battles of the period are only parts of the event, and when they are over it is not.)
 * The words name nobody's fate: in this story it may have gone another way.
 */
export const MAIN_EVENT = Object.freeze({
    // Its last chapter is the ten months of training: only its last scene ends it.
    'MHA-00': { event: '', over: Infinity, begins: 'the years before U.A.' },
    'MHA-01': { event: 'the U.A. entrance exam', over: 3, begins: 'the morning of the entrance exam', from: 'February 20', within: 45 },
    'MHA-02': { event: 'the Quirk Apprehension Test', over: 2, begins: 'the first day of school', from: 'April 1' },
    'MHA-03': { event: 'the Battle Trial', over: 4, begins: 'the first Hero Basic Training lesson, a day or two into the term' },
    'MHA-04': { event: 'the attack on the U.S.J.', over: 8, still: 9, begins: 'the class election, a few days later' },
    'MHA-05': { event: 'the U.A. Sports Festival', over: 15, parts: true, begins: 'the first school days after the U.S.J.' },
    'MHA-06': { event: 'the night of the Hero Killer and the Nomu in Hosu', over: 9, begins: 'the return to class after the Sports Festival and the choice of internships' },
    'MHA-07': { event: 'the final exams', over: 8, begins: 'the week before the final exams', from: 'June 15' },
    'MHA-08': { event: 'the attack on the training camp', over: 12, begins: 'the days after the exams and the start of the summer holidays' },
    'MHA-09': { event: 'the night at Kamino', over: 7, still: 9, begins: 'the days right after the training camp' },
    'MHA-10': { event: 'the Provisional Hero License Exam', over: 13, begins: 'the move into the dorms', from: 'August 12' },
    'MHA-11': { event: 'the raid on the Shie Hassaikai', over: 17, begins: 'the start of the second term' },
    'MHA-12': { event: 'the remedial course for the license', over: 4, begins: 'the weeks after the raid on the Shie Hassaikai', from: 'October 5' },
    'MHA-13': { event: 'the School Festival', over: 9, begins: 'the preparations for the School Festival' },
    'MHA-14': { event: 'the battle over Fukuoka', over: 5, begins: 'the days after the School Festival and the new Hero Billboard Chart' },
    'MHA-15': { event: 'the joint training of Class 1-A and Class 1-B', over: 6, begins: 'the day of the joint training' },
    'MHA-16': { event: 'the battle of Deika', over: 9, begins: 'the weeks the League spends without a home, up to the invitation to Deika' },
    'MHA-17': { event: 'the winter work studies', over: 6, begins: 'the last days of December', from: 'December 22' },
    'MHA-18': { event: 'the raids on Gunga and Jaku and the night after them', over: 15, begins: 'the days before the raids at the end of March', from: 'March 20' },
    'MHA-19': { event: 'the weeks on the streets after the raids', over: 10, parts: true, begins: 'the days after the raids' },
    'MHA-20': { event: 'the battle over the sea', over: 5, begins: 'the days in which help from abroad is on its way' },
    'MHA-21': { event: 'the preparations for the last battle', over: 9, begins: 'the days after the battle over the sea' },
    'MHA-22': { event: 'the final war', over: 28, begins: 'the day of the final war' },
    'MHA-23': { event: 'the time of rebuilding', over: 10, begins: 'the days after the final war' },
    'MHA-24': { event: 'the adult years', over: 7, begins: 'a time eight years on', from: 'never' },
});

/**
 * Whether the story has come to its next day between two Time lines: five in the morning lies between them, or, where the
 * HUD gives no clock, the night does.
 */
export function overNight(from, to, passed = minutesBetween(from, to)) {
    const a = readClock(from), b = readClock(to), small = h => h !== null && h < 5;
    // Both lines give the day: the small hours still belong to the night before.
    if (a.exact === 'day' && b.exact === 'day') {
        const days = (b.day - a.day + 365) % 365;
        return days < 180 && days + (small(a.hour) ? 1 : 0) - (small(b.hour) ? 1 : 0) > 0;
    }
    if (!passed || passed.back || (passed.sure && !passed.minutes)) return false;
    if (passed.minutes >= 1440) return true;
    if (a.hour === null || b.hour === null) return passed.minutes >= LEFT_MINUTES;
    // "Night", then "Morning"; "Afternoon", then "Morning": the hours alone say it.
    if (!passed.sure) return !small(b.hour) && b.hour < 18 && (a.hour >= 18 || small(a.hour) || a.hour - b.hour >= 3);
    return a.hour * 60 + passed.minutes >= (small(a.hour) ? 300 : 1740);
}

/** Whether the story's own date has got to the day of the year on which an arc usually begins. null: its date is not known. */
function dateReached(time, { from, within = 150 }) {
    const now = dayOfYear(time), begin = dayOfYear(from);
    return now === null || begin === null ? null : (now - begin + 365) % 365 < within;
}

/** After so many replies without a scene of the arc a new day is the moment to ask where the story stands. */
const MISSED_REPLIES = 3;
/** A bot that has kept the period when it was asked is asked again on the fourth morning after that, and not on the next. */
const ASK_AGAIN = 4 * 1440 - LEFT_MINUTES;
/**
 * Whether the next arc is still ahead by the story's date, also where no day is given on which it begins: before the time the note
 * itself names for it ("usually September to October") there is nothing to ask. Only for that question: once the main event has been
 * played the story may go on at once. Where both arcs fall into the same month (the festival and the internships in May) the date
 * does not tell them apart. (Within half a year: a story with a calendar of its own is asked all the same.)
 */
function isTooEarly(time, era, next) {
    const main = MAIN_EVENT[next], begins = e => /^(?:early |mid |late )?([A-Z][a-z]+)/.exec(ERA_CALENDAR[e] ?? ''), from = begins(next);
    if (main?.from) return dateReached(time, main) === false;
    return !!from && from[1] !== begins(era)?.[1] && dateReached(time, { from: from[0] === from[1] ? `${from[1]} 1` : from[0], within: 185 }) === false;
}

/**
 * Whether the story is through with its arc. A story that follows the book comes to the arc's last scenes; one of its own
 * does not: a villain has no use for the ambulances at the camp, and after the exam somebody goes their own way for weeks.
 * On the real chats six of 56 changes of period had to be made by the player, all of them in such stories: the bot had
 * been told to keep the period until it played a scene of the next one, or nothing at all.
 * `over`: the main event has been played, and the story has left what was going on (see leftSince), or the arc's last scene
 * has been played and the story goes on. `missed`: a new day begins, and the bot has named no scene of the arc for a while, or
 * never: only the bot can tell whether the main event lies behind the story.
 * A player who has gone back to an arc with "Set stage" wants to be there: nothing is said until they go on themselves.
 * @returns {{kind: 'over'|'missed', event: string, begins: string, when: string, morning: boolean, gap: boolean, reached: boolean|null, named: boolean, now: boolean}|null}
 */
function arcOver(era, next, eraIndex, progress, state) {
    const arc = progress?.arc;
    if (!arc || arc.back || !next || isPastPeriod(era)) return null;
    const main = MAIN_EVENT[era], then = MAIN_EVENT[next], skip = skipMinutes(state.userText, state.time, lastReply(state)), all = eraIndex.ordered;
    if (then?.from === 'never') return null;
    // (A scene named in the newest reply is where the story stands, also when the bot had named a later one by mistake.)
    const inPlay = arc.named && !arc.idle && progress.here && !progress.cleared ? eraIndex.byCode.get(progress.latest) : null;
    const far = inPlay && !isSide(inPlay) && all.includes(inPlay) ? inPlay : arc.furthest ? eraIndex.byCode.get(arc.furthest) : null, at = all.indexOf(far);
    // The story has left what was going on; not when the player's message goes back to it.
    const gone = comesBack(eraIndex, progress.latest, state.userText) ? null : leftSince({ named: arc.named, idle: arc.idle, minutes: arc.minutes }, skip);
    // Slept through already, or let pass in the message just written.
    const morning = arc.risen || skip >= LEFT_MINUTES, dawn = skip >= LEFT_MINUTES || (state.prevEra === era && overNight(state.prevTime, state.time));
    const about = kind => {
        const gap = !!then?.from, reached = gap ? dateReached(state.time, then) : null;
        return { kind, event: main?.event ?? '', begins: then?.begins ?? '', when: ERA_CALENDAR[next] ?? '', morning, named: !!far, gap, reached, now: kind === 'over' && morning && (!gap || reached === true) };
    };
    // In the chapter of the main event itself the end counts only from its last scenes on, or once a night has passed.
    const last = main?.still ?? main?.over;
    const ended = main && at >= 0 && (far.chapter > last || (far.chapter >= main.over && (morning || (far.chapter === last && !all.slice(at + ERA_END_ZONE + 1).some(d => d.chapter === far.chapter)))));
    if ((ended && gone) || (at >= 0 && at === all.length - 1 && (arc.idle > 0 || morning))) {
        const over = about('over');
        // Weeks to go: the bot is reminded when a day begins, not with every reply.
        return over.gap && !over.reached && !dawn ? null : over;
    }
    if (!main?.event || ended || (far && !gone) || arc.idle < MISSED_REPLIES || !dawn) return null;
    // By its date the story is still weeks away from the next arc: there is nothing to ask yet.
    if (isTooEarly(state.time, era, next)) return null;
    // On which of the mornings before this one it has been asked already: with the reply that had come to a new day, or one turn
    // earlier, with the player's message that skipped the night.
    let asked = -Infinity;
    for (const m of arc.mornings) {
        if (m.minutes - asked < ASK_AGAIN) continue;
        const then = m.idle >= MISSED_REPLIES && m.idle < arc.idle && !isTooEarly(m.time, era, next);
        if (then || (m.idle > MISSED_REPLIES && !isTooEarly(m.from, era, next) && skipMinutes(m.said, m.from) >= LEFT_MINUTES)) asked = m.minutes;
    }
    return arc.minutes + skip - asked < ASK_AGAIN ? null : about('missed');
}

/**
 * Whether the main event of the period lies behind the story: by the scene that came furthest, or by the battles it consists of.
 * @param {object[]} arcs The timetables of the period, and `events` how far each of them has got (fronts.js)
 */
export function mainEventOver(era, progress, arcs = [], events = []) {
    const over = MAIN_EVENT[era]?.over, chapterOf = code => Number(String(code ?? '').split('.')[0]);
    if (!over) return false;
    if (chapterOf(progress?.arc?.furthest) > (MAIN_EVENT[era].still ?? over)) return true;
    if (MAIN_EVENT[era].parts) return false;
    const battles = arcs.filter(a => a.pace === 'battle' && Math.min(...[...a.codeStep.keys()].map(chapterOf)) <= over);
    return battles.length > 0 && battles.every(a => events.some(x => x.id === a.id && x.state === 'past'));
}

/** What the bot is told when the arc is over, or when a new day begins and only the bot can tell. */
function arcLines({ over, title, era: next, scenes }, era, rest) {
    const { event, begins, when, gap, reached } = over;
    const then = `${next}${title || when ? ` (${[title, when && `usually ${when}`].filter(Boolean).join(', ')})` : ''}${begins ? `, which begins with ${begins}` : ''}`;
    const how = `write ${next} in place of ${era} in the HUD's Scene line and in the comment. No canon scene is needed for that: an original scene is Scene=none there as well, for example: <!-- MHA_CURRENT ${next} | Scene=none; {assignments}; Cast: {names} -->${scenes.length ? ' If your reply plays one of the scenes below, write its code in place of none.' : ''} This changes only which pages you are given. The story itself goes on as it is, and the change is never mentioned in it.`;
    if (over.kind === 'missed') return [
        `A new day begins in this story. ${era} turns on ${event}, and ${over.named ? 'the story has gone its own way since the last scene of it' : 'no scene of it has been named so far'}. After it comes ${then}.`,
        `If ${event} already ${RE_MANY.test(event) ? 'lie' : 'lies'} behind this story, whether the player was there or not, the story has moved on${gap && reached !== true ? `, as soon as ${begins} has come` : ''}. Then change the period in this reply: ${how}`,
        `If ${event} ${RE_MANY.test(event) ? 'are' : 'is'} still to come or going on, keep ${era}.`,
    ];
    const keep = [rest && `your reply plays one of the ${era} scenes above`, 'the player wants to stay with what this period is about'].filter(Boolean).join(' or ');
    return [
        event ? `The main event of ${era}, ${event}, is over in this story. After it comes ${then}.` : `The story has played the last scene of ${era} and gone on. After it comes ${then}.`,
        gap && reached !== true
            ? `${reached === false ? 'By its date this story has not got there yet' : 'That is usually some weeks later'}: until then keep ${era}, from day to day. In the reply that gets there, by a jump in time or as the days go by, change the period: ${how}`
            : over.now
                ? `A new day has begun since${reached ? ', and by its date this story has got there' : ''}. So change the period in this reply: ${how}`
                : `Keep ${era} for the rest of this day. In the reply that begins a new day, jumps ahead in time or plays one of the ${next} scenes below, change the period: ${how}`,
        `Keep ${era} longer only if ${keep}.`,
    ];
}

// ---------------------------------------------------------------------------------------------------------------
// Who knows what
// ---------------------------------------------------------------------------------------------------------------

/** The story book's page "MHA Story — major disclosures and their audiences". */
const DISCLOSURE_ID = 'disclosure-reference';
/** The page's opening section, which says how information travels. It goes out with any other section. */
const DISCLOSURE_LEAD = 'WITNESSES AND DISCLOSURES';
/**
 * The page's sections, and the words that show one of its secrets is being talked about. A person's name alone
 * is not enough for the first section, because its people are in most scenes.
 */
const DISCLOSURE_SECTIONS = Object.freeze([
    { heading: 'ALL MIGHT, OFA AND AFO', terms: ['One For All', 'OFA', 'All For One', 'AFO', 'vestige', 'vestiges', 'Blackwhip', 'successor', 'true form', 'inherited', 'inheritance'] },
    { heading: 'THE LEAGUE AND TODOROKIS', terms: ['Dabi', 'Toya', 'Hawks', 'Jeanist', 'Best Jeanist', 'Tenko', 'Nana', 'Rei', 'Todoroki family'] },
    { heading: 'KUROGIRI, ERI AND AOYAMA', terms: ['Kurogiri', 'Oboro', 'Shirakumo', 'Eri', 'Rewind', 'Aoyama', 'Yuga'] },
    { heading: 'COMMISSION LEADERSHIP', terms: ['Nagant', 'Commission', 'president', 'chairman', 'Mera'] },
]);
/** Signs that who knows what is at stake in the scene: something hidden, found out, told or passed on. */
const SECRECY_CUES = Object.freeze(['secret*', 'find out', 'finds out', 'found out', 'figure out', 'figured out', 'figures out',
    'who knows', 'who else knows', 'nobody knows', 'no one knows', 'anyone know', 'anyone else know', 'anyone knows',
    'anyone else knows', 'knows about', 'know about', 'knew about', 'reveal*', 'expos*', 'confess*', 'hiding',
    'hides', 'hid', 'hidden', 'conceal*', 'cover story', 'his cover', 'her cover', 'my cover', 'your cover', 'their cover',
    'undercover', 'double agent', 'spy', 'spies', 'spying', 'mole', 'traitor*', 'infiltrat*', 'true identity', 'real identity',
    'real name', 'truth about', 'the truth', 'lying', 'lied', 'rumor*', 'rumour*', 'leak*', 'overhear*', 'overheard', 'eavesdrop*',
    'suspect*', 'suspicio*', 'broadcast*', 'recording*', 'footage', 'keep it quiet', 'kept quiet', 'tell no one', 'tell anyone',
    'told anyone', 'told no one', 'behind his back', 'behind her back', 'behind their backs', 'pretend*', 'fake', 'faking', 'faked']);
/**
 * The period from which each sentence of the page may be shown, by how the sentence begins. The page tells the
 * whole story's revelations in undated sentences, so it cannot be sent as it stands: in MHA-10 it would give away
 * who Dabi is, the traitor, and who dies at Gunga. A standing secret that the other two books also keep until its
 * reveal (Dabi's name, the Aoyamas, Jeanist's staged death) is dated to the reveal. A sentence that is not listed
 * shows only once the story is over.
 */
const DISCLOSURE_FROM = Object.freeze([
    ['A witness, confession, interview', 0], ['Knowing a hero\'s name', 0],
    ['Izuku learns All Might\'s injury', 0], ['A small established circle', 0], ['Kamino publicly exposes', 9],
    ['Izuku receives OFA', 0], ['Katsuki reaches the decisive', 10], ['Blackwhip\'s Joint Training', 15],
    ['During the first war, OFA\'s name', 18], ['The subsequent hospital discussions', 19],
    ['Hawks and Jeanist receive a private', 18], ['Shelter residents know', 19], ['AFO\'s public appearance and capture', 9],
    ['His physical prison escape', 18],
    ['AFO reveals Tomura\'s relationship', 9], ['Izuku\'s later vestige contact', 22], ['AFO\'s final revelations', 22],
    ['Dabi conceals his Toya identity', 18], ['His war broadcast exposes', 18], ['Jeanist\'s arrival at Jaku', 18],
    ['A civilian who has only watched', 18], ['Shoto and Endeavor hear Toya', 18], ['Rei encounters the broadcast', 18],
    ['The family\'s conversation at Endeavor\'s', 18], ['A later account of Toya\'s recovery', 22],
    ['Dabi attacks Hawks\'s standing', 18], ['When Hawks kills Jin', 18], ['If Jin survives', 18], ['Dabi can still lie', 18],
    ['Hawks subsequently addresses', 19], ['Records of his instructions', 19], ['Endeavor receives the coded book', 17],
    ['Hawks and Jeanist\'s staged death', 18], ['Dabi\'s doubts and recordings', 18],
    ['Kurogiri\'s capture after Kamino', 11], ['Identification of Oboro\'s remains', 17], ['Their emotional contact produces', 17],
    ['Spinner\'s later intervention', 22], ['Eri\'s exploitation is uncovered', 11], ['The rescue team learns more', 11],
    ['Rewind training, Mirio\'s restoration', 18], ['The Aoyama family and AFO know', 21], ['Hagakure\'s discovery', 21],
    ['The classmates\' willingness', 21],
    ['Lady Nagant killed', 19], ['Izuku learns that history', 19], ['The female president killed', 18],
    ['Dabi\'s broadcast and Hawks\'s public reply', 19], ['The account of killings ordered', 19],
    ['The public remembers her', 19], ['A disclosure to a colleague', 19], ['During the Final War Principal Nezu', 22],
    ['Hawks enters the presidency', 23], ['The date of an attack', 18],
]);
const DISCLOSURE_UNLISTED = 23;
/** A section goes out only when it has at least this many sentences to show for the period. */
const DISCLOSURE_MIN_SENTENCES = 2;
/** Where a film sits in the main story, as in the world book. */
const FILM_PERIOD = Object.freeze({ 'MHA-FILM-01': 7, 'MHA-FILM-02': 16, 'MHA-FILM-03': 17, 'MHA-FILM-04': 21 });

/** The main-story period an era stands at, as a number, or null for Vigilantes. */
function storyPeriod(era) {
    const main = /^MHA-(\d\d)$/.exec(String(era ?? ''));
    return main ? Number(main[1]) : (FILM_PERIOD[era] ?? null);
}

const straight = text => String(text ?? '').replace(/[’‘`]/g, '\'');

/**
 * The disclosures page cut down to the sections asked for and to what has been revealed by the given period.
 * @param {string} content The page as the book has it
 * @param {string[]} headings Section headings to keep, besides the opening one
 * @param {number} period The main-story period the story is in
 * @returns {{text: string, sentences: number, hidden: number, sections: string[]}} `sections` lists the kept
 *   sections that still have something to say
 */
export function disclosureText(content, headings, period) {
    const want = new Set([DISCLOSURE_LEAD, ...headings]);
    const out = [];
    const kept = [];
    let sentences = 0, hidden = 0;
    const parts = String(content ?? '').split(/^\[([^\]\n]+)\]\s*$/m);
    // parts: text before the first heading, then heading and body in turn.
    const title = parts[0].trim();
    for (let i = 1; i + 1 < parts.length; i += 2) {
        const heading = parts[i].trim();
        if (!want.has(heading)) continue;
        const lines = [];
        let own = 0;
        for (const paragraph of parts[i + 1].split(/\r?\n/)) {
            const shown = [];
            for (const sentence of paragraph.split(/(?<=[.!?])\s+(?=[A-Z"“])/)) {
                if (!sentence.trim()) continue;
                const start = straight(sentence.trim());
                const from = DISCLOSURE_FROM.find(([prefix]) => start.startsWith(prefix))?.[1] ?? DISCLOSURE_UNLISTED;
                if (from <= period) shown.push(sentence.trim()); else hidden++;
            }
            if (shown.length) lines.push(shown.join(' '));
            own += shown.length;
        }
        // A section that has one thing to say so far, or nothing, is not worth sending yet.
        if (!lines.length || (heading !== DISCLOSURE_LEAD && own < DISCLOSURE_MIN_SENTENCES)) {
            hidden += own;
            continue;
        }
        sentences += own;
        if (heading !== DISCLOSURE_LEAD) kept.push(heading);
        out.push(`[${heading}]\n${lines.join('\n')}`);
    }
    if (!kept.length) return { text: '', sentences: 0, hidden, sections: [] };
    return { text: [title, ...out].filter(Boolean).join('\n\n'), sentences, hidden, sections: kept };
}

function cueRegex(list, flags) {
    const body = list.map(raw => {
        const open = raw.endsWith('*');
        return escapeRegexText(open ? raw.slice(0, -1) : raw).replace(/ /g, '\\s+') + (open ? '[a-z]*' : '');
    }).join('|');
    return new RegExp(`(?<![A-Za-z0-9])(?:${body})(?![A-Za-z0-9])`, flags);
}
const escapeRegexText = s => s.replace(/[/\-\\^$*+?.()|[\]{}]/g, '\\$&');
const RE_SECRECY = cueRegex(SECRECY_CUES, 'gi');
const DISCLOSURE_TERMS = DISCLOSURE_SECTIONS.map(s => ({ heading: s.heading, re: cueRegex(s.terms, 'g') }));

/**
 * Which sections of the disclosures page the scene calls for: one of the section's secrets or people is named in
 * the player's newest message or the bot's latest reply, and the same text shows that who knows what is at stake.
 * @param {ReturnType<typeof readState>} state
 * @returns {{headings: string[], signs: string[]}|null}
 */
export function disclosureCall(state) {
    const now = straight([state?.userText, state?.botText].join(' \n '));
    RE_SECRECY.lastIndex = 0;
    const cues = [...new Set([...now.matchAll(RE_SECRECY)].map(m => m[0].toLowerCase()))];
    if (!cues.length) return null;
    const found = [];
    for (const section of DISCLOSURE_TERMS) {
        section.re.lastIndex = 0;
        const names = [...new Set([...now.matchAll(section.re)].map(m => m[0]))];
        if (names.length) found.push({ heading: section.heading, names, hits: [...now.matchAll(section.re)].length });
    }
    if (!found.length) return null;
    found.sort((a, b) => b.hits - a.hits);
    const top = found.slice(0, 2);
    return { headings: top.map(x => x.heading), signs: [...top.flatMap(x => x.names.slice(0, 2)), ...cues.slice(0, 2)] };
}

// ---------------------------------------------------------------------------------------------------------------
// Scenes that take place elsewhere
// ---------------------------------------------------------------------------------------------------------------

/** The line put in front of a loaded scene that takes place away from the current one. */
/** Goes in front of a scene from the years long before the story that somebody remembers. */
export const MEMORY_NOTE = '[A memory: this happened years before the current scene and is not happening now. Use what comes back to the person who remembers it; where the player tells it differently, the player is right. Nobody else present sees it or learns of it.]';
export const ELSEWHERE_NOTE = '[Elsewhere: none of the people in this entry are in the current scene. It is background for the narrator. Nobody in the current scene sees it or knows of it unless word actually reaches them.]';

/**
 * Whether a loaded scene takes place away from the current one. About a third of the scenes that load by wording
 * are about other people somewhere else (the heroes' side of a raid while the player sits with the villains), and
 * as plain text nothing tells the bot that the people in the room do not know it. The test is cautious, because
 * a wrong "nobody here sees this" is worse than a missing one: the scene has to name known characters, none of
 * them may be in the current scene under any of their names, and neither it nor the chapter it belongs to may
 * share a place name with the HUD's Location line. That last rule leaves out the room upstairs in the same
 * building, and it also leaves out the heroes breaking into the hall the player is standing in, who are in no
 * list of who is present.
 * @param {ReturnType<typeof buildIndex>} index
 * @param {object} doc The scene, from the index
 * @param {string[]} people Normalised names of the known characters the scene's text mentions
 * @param {Set<string>} present Every normalised name of everyone in the current scene
 * @param {string} location The HUD's Location line
 */
export function sceneIsElsewhere(index, doc, people, present, location) {
    if (!doc || !people?.length || !present?.size || !location) return false;
    if (people.some(name => present.has(name))) return false;
    const chapter = index.eras.get(doc.era)?.chapterNames?.get(doc.chapter);
    for (const t of new Set(tokenize(location))) if (index.proper.has(t) && (doc.tf.has(t) || chapter?.has(t))) return false;
    return true;
}

/**
 * Which of the chosen scenes take place away from the current one (see sceneIsElsewhere). Only scenes found by
 * wording and "next beats" are looked at: a scene the bot named is the one being played. A scene from the chapter
 * the story is in is never marked either, because that chapter is the front the player is on even when its scenes
 * do not name the place (two brothers fighting at Kamino while the player stands in Kamino with someone else).
 * Nothing is marked on a turn without a HUD location and a Cast line: there is nothing to judge by.
 * @param {ReturnType<typeof buildIndex>} index
 * @param {ReturnType<typeof select>} result
 * @param {{location: string, cast: string[]}} state
 * @param {Set<string>} present Every normalised name of everyone in the current scene
 * @param {(uid: number) => string[]|undefined} peopleOf Normalised names of the known characters a scene mentions
 * @returns {Set<number>} Entry numbers of the scenes to mark
 */
export function scenesElsewhere(index, result, state, present, peopleOf) {
    const marked = new Set();
    if (!state?.location || !(state.cast?.length > 0) || !present?.size) return marked;
    const chapters = new Set();
    if (result.choice?.code) chapters.add(Number(result.choice.code.split('.')[0]));
    if (result.progress?.named) chapters.add(result.progress.chapter);
    for (const p of result.picks ?? []) {
        if (!p.era || !(p.reason === 'next beat' || p.reason.startsWith('matches the scene'))) continue;
        if (p.era === result.era && chapters.has(p.chapter)) continue;
        const people = peopleOf(p.uid);
        if (people && sceneIsElsewhere(index, index.docs.get(p.uid), people, present, state.location)) marked.add(p.uid);
    }
    return marked;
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

/**
 * The years long before the story, each a period of its own: the first brothers, the Shimura house and so on. The
 * book files them behind the two Vigilantes flashbacks, because that is a form of code the card and its HUD know.
 * They are generations apart, so they have no neighbouring periods, and Naruhata's continuity is not theirs.
 */
/** How many scenes such a period counts as having when its words are weighed (see buildIndex). */
const PAST_PERIOD_SIZE = 90;
const RE_PAST_PERIOD = /^MHA-VIG-FB-(?!0[0-2]$)\d+$/;
export const isPastPeriod = era => RE_PAST_PERIOD.test(era ?? '');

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
/** A name found in at least this share of a chapter's scenes counts as one the chapter is about. */
const CHAPTER_NAME_SHARE = 0.25;
const isRecap = (title, chars) => /^looking back on\b/i.test(title)
    || (/\b(?:completed|concluded)\b/i.test(title) && chars >= RECAP_MIN_CHARS);

/** Runs work written as a series of small steps to its end, and gives its result. */
export function runThrough(steps) {
    for (;;) {
        const step = steps.next();
        if (step.done) return step.value;
    }
}

/** Builds the search index for one story lorebook at one go (see indexing). */
export const buildIndex = entries => runThrough(indexing(entries));

/**
 * Builds the search index for one story lorebook, a small step at a time: every `yield` is a place to pause.
 * @param {{uid: number, comment: string, content: string, meta: object}[]} entries Entries carrying `mha_story` metadata
 */
export function* indexing(entries) {
    const docs = new Map();
    const eras = new Map();
    const special = { continuity: [], routing: [], reference: [] };
    const branches = new Map();
    const globalDf = new Map();
    // The periods long before the story keep tables of their own: their scenes must not shift what counts as rare,
    // or as a name, in the rest of the book.
    const pastDf = new Map();
    const pastWritten = new Map();
    let pastSize = 0;
    /** @type {Map<string, {cap: number, low: number}>} How often each term was written as a name vs. an ordinary word */
    const written = new Map();
    /** @type {Map<string, string>} A readable spelling for each term, preferring the capitalised form of a name */
    const labels = new Map();
    const nameSpellings = new Map();
    const plainSpellings = new Map();

    for (const e of entries) {
        yield;
        const meta = e.meta ?? {};
        const dossier = meta.dossier ?? {};
        const title = titleOf(e.comment);
        // Neither the years long before the story nor the side stories have a say in how rare a word is.
        const past = isPastPeriod(meta.era) || Number(dossier.chapter ?? 0) >= SIDE_FROM;
        const seenIn = past ? pastWritten : written;
        const doc = {
            uid: e.uid,
            id: meta.id ?? String(e.uid),
            era: meta.era ?? null,
            kind: meta.kind ?? 'scene',
            branch: meta.branch ?? null,
            // On the overview of a period long before the story: whom it is about and when it is (see earlierYears),
            // and the period that comes after it.
            past: meta.past ?? null,
            then: meta.then ?? null,
            // Other words for what happens in such a scene, for finding the one somebody remembers (see memoryScene).
            cues: Array.isArray(meta.cues) ? new Set(tokenize(meta.cues.join(' '))) : null,
            // Its own words. The title of the chapter is the same for every scene in it and tells none of them apart.
            own: isPastPeriod(meta.era) ? new Set(tokenize(`${title}\n${e.content ?? ''}`)) : null,
            applicableEras: Array.isArray(dossier.applicable_eras) ? dossier.applicable_eras : null,
            chapter: Number(dossier.chapter ?? 0),
            position: Number(dossier.position ?? 0),
            /** Chapter and position as the titles show them, e.g. "05.02": how the bot names a scene. */
            code: `${pad2(dossier.chapter ?? 0)}.${pad2(dossier.position ?? 0)}`,
            opens: dossier.opens ?? null,
            // The scene of the period a side story comes after, where nothing else says how far the story has got.
            after: dossier.after ?? null,
            // Where it tells some of the next scenes in full, the last of them: the story goes on after that one.
            until: dossier.until ?? null,
            // What a player says who wants that side story by name ("Isami Academy"), and what may point to it ("zombie").
            asks: Array.isArray(dossier.asks) ? dossier.asks : [],
            hints: Array.isArray(dossier.hints) ? dossier.hints : [],
            // What asks for any side story of its kind ("Team-Up Mission"), and the other periods it can be played in.
            kin: Array.isArray(dossier.kin) ? dossier.kin : [],
            group: Array.isArray(dossier.for) ? dossier.for : [],
            groupOnly: dossier.own === true,
            waitsFor: dossier.if ?? null,
            also: Array.isArray(dossier.also) ? dossier.also : [],
            title,
            chapterTitle: dossier.title ?? '',
            chars: String(e.content ?? '').length,
            recap: isRecap(title, String(e.content ?? '').length),
            daysLater: daysLater(title, e.content),
            // A reference page is cut to fit the moment when it is chosen, so its text stays at hand.
            text: meta.kind === 'reference' ? String(e.content ?? '') : null,
            // What-ifs that keep it out or give it another title, and what they change in a text kept here (see whatif.js).
            whatIf: withBranches(whatIfsOf(meta), meta, dossier, title, String(e.content ?? '')),
            edits: meta.kind === 'reference' && Array.isArray(meta.edits) ? meta.edits : null,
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
                    const seen = seenIn.get(t) ?? { cap: 0, low: 0 };
                    if (cap) seen.cap++; else seen.low++;
                    seenIn.set(t, seen);
                }
            }
        };
        add(title, TITLE_BOOST, true);
        add(doc.chapterTitle, 1);
        add(e.content, 1);
        docs.set(doc.uid, doc);
        const df = past ? pastDf : globalDf;
        for (const t of doc.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
        if (past) pastSize++;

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
    // A side story without a fixed period stands in each of its periods. Away from home it has no place of its own.
    for (const doc of docs.values()) {
        if (doc.chapter < SHARED_FROM) continue;
        for (const era of doc.also) if (era !== doc.era) eras.get(era)?.docs.push({ ...doc, era, after: null, until: null, visiting: true });
    }

    // Names of people, places, Quirks and organisations: written with a capital in mid-sentence nearly every time.
    const proper = new Set(ALWAYS_PROPER);
    for (const [t, seen] of written) {
        if (seen.cap >= 2 && seen.cap / (seen.cap + seen.low) >= 0.7) proper.add(t);
    }
    for (const [t, seen] of pastWritten) {
        if (!written.has(t) && seen.cap >= 2 && seen.cap / (seen.cap + seen.low) >= 0.7) proper.add(t);
    }

    for (const t of new Set([...nameSpellings.keys(), ...plainSpellings.keys()])) {
        const asName = nameSpellings.get(t);
        const asWord = plainSpellings.get(t);
        labels.set(t, proper.has(t) ? (asName ?? asWord) : (asWord ?? asName.toLowerCase()));
    }

    const globalN = docs.size - pastSize;
    const idf = (n, df) => Math.log(1 + (n - df + 0.5) / (df + 0.5));
    for (const eraIndex of eras.values()) {
        let total = 0;
        const weighed = eraIndex.docs.filter(doc => !isSide(doc));
        for (const doc of weighed) {
            total += doc.len;
            for (const t of doc.tf.keys()) eraIndex.df.set(t, (eraIndex.df.get(t) ?? 0) + 1);
        }
        const n = weighed.length;
        eraIndex.avgLen = n ? total / n : 1;
        // The era's beats in book order, and by the code the bot uses for them. Recaps are not beats to play: they
        // stay out of the order, and count as the last chapter when it comes to how far the story has got.
        const inOrder = [...eraIndex.docs].sort((a, b) => a.chapter - b.chapter || a.position - b.position);
        setDays(eraIndex.era, inOrder);
        // Side stories stay out of it as well, each in an order of its own.
        eraIndex.ordered = inOrder.filter(doc => !doc.recap && !isSide(doc));
        eraIndex.sides = inOrder.filter(doc => !doc.recap && isSide(doc));
        eraIndex.lastChapter = eraIndex.ordered.length ? eraIndex.ordered[eraIndex.ordered.length - 1].chapter : 0;
        eraIndex.byCode = new Map();
        for (const doc of inOrder) if (!eraIndex.byCode.has(doc.code)) eraIndex.byCode.set(doc.code, doc);
        // The names a chapter keeps coming back to. Its scenes are set where the chapter is set, even when one of
        // them does not say so ("Great Glacial Aegir catches up to Toya" never names Kamino).
        eraIndex.chapterNames = new Map();
        const byChapter = new Map();
        for (const doc of eraIndex.docs) {
            if (!byChapter.has(doc.chapter)) byChapter.set(doc.chapter, []);
            byChapter.get(doc.chapter).push(doc);
        }
        for (const [chapter, list] of byChapter) {
            const counts = new Map();
            for (const doc of list) for (const t of doc.tf.keys()) if (proper.has(t)) counts.set(t, (counts.get(t) ?? 0) + 1);
            eraIndex.chapterNames.set(chapter, new Set([...counts].filter(([, n]) => n >= 2 && n >= list.length * CHAPTER_NAME_SHARE).map(([t]) => t)));
        }
        // A term has to be rare both inside the era and across the whole book to count as distinctive,
        // and ordinary vocabulary counts for much less than a name does.
        const [allN, dfOf] = isPastPeriod(eraIndex.era)
            ? [docs.size, t => (globalDf.get(t) ?? 0) + (pastDf.get(t) ?? 0)]
            : [globalN, t => globalDf.get(t) ?? 0];
        // Inside a period of twenty scenes no word looks rare, and the thresholds are made for a hundred. The years long
        // before the story are all that small, so they are weighed as if they were bigger.
        const size = isPastPeriod(eraIndex.era) ? Math.max(n, PAST_PERIOD_SIZE) : n;
        eraIndex.idf = t => Math.min(idf(size, eraIndex.df.get(t) ?? 0), idf(allN, dfOf(t)));
        // How rare a word is in the whole book, whatever the size of the period.
        eraIndex.rarity = t => idf(allN, dfOf(t));
        eraIndex.weight = t => eraIndex.idf(t) * (proper.has(t) ? 1 : COMMON_WORD_FACTOR);
        for (const doc of eraIndex.docs) {
            yield;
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
    const whatIfs = new Set([...docs.values()].flatMap(d => [...(d.whatIf ? [...d.whatIf.when, ...d.whatIf.unless, ...d.whatIf.titles.flatMap(x => x[0])] : []), ...(d.edits ?? []).flatMap(x => [...Object.keys(x.p ?? {}), ...Object.keys(x.n ?? {})].flatMap(k => k.split('+')))]));
    return { docs, eras, eraOrder, special, branches, proper, labels, size: docs.size, whatIfs };
}

/** A scene that needs All Might alive is not one of canon's any more once he has died at Kamino (see ruledOutBy in whatif.js). */
function withBranches(whatIf, meta, dossier, title, text) {
    if (meta.branch || (meta.kind ?? 'scene') !== 'scene') return whatIf;
    const by = ruledOutBy(meta.era, `${pad2(dossier.chapter ?? 0)}.${pad2(dossier.position ?? 0)}`, title, dossier.title ?? '', text, Number(dossier.chapter ?? 0) >= SIDE_FROM);
    return by.length ? { when: [], titles: [], ...whatIf, unless: [...(whatIf?.unless ?? []), ...by] } : whatIf;
}

/** How many combinations of what-ifs are kept ready. */
const VIEWS_KEPT = 8;

/**
 * The index with these what-ifs on (see whatif.js): scenes of canon that they rule out are not offered any more, and
 * titles say what is true then. The wording that scenes are found by stays the one they were indexed with.
 * @param {ReturnType<typeof buildIndex>} index
 * @param {Set<string>} on
 */
export function storyView(index, on) {
    const active = new Set([...(on ?? [])].filter(id => index?.whatIfs?.has(id)));
    if (!active.size) return index;
    const key = [...active].sort().join('+');
    index.views ??= new Map();
    if (index.views.has(key)) return index.views.get(key);
    const now = new Map();
    const touched = d => !!d && (!!d.whatIf || !!d.edits);
    const stand = d => {
        if (!touched(d)) return d;
        if (!now.has(d)) {
            const title = titleThen(d.whatIf, active);
            now.set(d, allowed(d.whatIf, active) ? { ...d, ...(title ? { title } : {}), text: d.text && applyEdits(d.text, d.edits, active) } : null);
        }
        return now.get(d);
    };
    const list = docs => (docs.some(touched) ? docs.map(stand).filter(Boolean) : docs);
    const eras = new Map([...index.eras].map(([era, x]) => [era, !touched(x.overview) && !x.docs.some(touched) ? x : {
        ...x, overview: stand(x.overview), docs: list(x.docs), ordered: list(x.ordered), sides: list(x.sides),
        byCode: new Map([...x.byCode].map(([code, d]) => [code, stand(d)]).filter(([, d]) => d)),
    }]));
    const view = {
        ...index, eras, views: null,
        docs: new Map([...index.docs].map(([uid, d]) => [uid, stand(d) ?? d])),
        special: Object.fromEntries(Object.entries(index.special).map(([kind, docs]) => [kind, list(docs)])),
    };
    if (index.views.size >= VIEWS_KEPT) index.views.clear();
    index.views.set(key, view);
    return view;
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
    if (i < 0 || isPastPeriod(era)) return [];
    const family = eraSortKey(era)[0];
    return [index.eraOrder[i - 1], index.eraOrder[i + 1]].filter(x => x && eraSortKey(x)[0] === family && !isPastPeriod(x));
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
            // A side story takes part only while the story is in it, and its first scene while it is on offer: the
            // second rescue training reads like the first, and half of the winter reads like the baseball match.
            if (isSide(doc) && (isNeighbour || (cfg.sceneMenu !== false && doc.chapter !== cfg.side && !cfg.sidesOpen?.includes(doc)))) continue;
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
/**
 * How many replies in a row have to name no scene of the book before the story counts as one of its own: the
 * chapter guard then takes its place from the best match, and the menu may lead into the next era by a match.
 */
const GUARD_OWN_AFTER = 2;
/**
 * In a battle, and in the years long before the story, it can have left a chapter only when the last scene it named there has no more than this many after it:
 * the scenes there share their people, so matches tell little. After a chapter's last scene the menu already offers where the
 * next chapter begins, so there is nothing to leave.
 */
const STALL_END_ZONE = 4;
/**
 * Of the best matches, how many are compared and how many of them have to lie in the same chapter. Three of five
 * rather than two of three: a word or two in the latest reply can put a scene from far ahead at the very top
 * ("One For All" brought up "17.34 Hawks asks Endeavor what One For All means" at Jaku).
 */
const STALL_TOP = 5;
const STALL_AGREE = 3;
/**
 * How many replies in a row have to answer Scene=none after the scene named near a chapter's end. One: the reply
 * that leaves the chapter is often already playing a scene of the next one (at Jaku, Shigaraki calling Machia,
 * 07.02), and the menu it was shown had only the old chapter's last beats on offer.
 */
const STALL_AFTER = 1;
/** How many of a scene's distinctive words the player's newest message has to hit, a name among them, to point at it. */
const SAID_WORDS = 3;
/** How many scenes the menu's "already played" line names; earlier ones are counted. */
const PLAYED_SHOWN = 8;
/** How many scenes of the following era the menu lists while an era is ending. */
const NEXT_ERA_SCENES = 4;
/** How far into the following era a scene may lie and still be offered by wording while this era runs out. */
const NEXT_ERA_EARLY = 10;

/**
 * The era the story moves on to. The main story and Vigilantes each run in order; a film or a flashback returns
 * to wherever it was entered from, so nothing follows it. A period from long before the story can be lived through
 * from start to end, so its overview may name the one that comes after it.
 * @param {ReturnType<typeof buildIndex>} index
 * @param {string|null} era
 * @returns {string|null}
 */
export function followingEra(index, era) {
    if (isPastPeriod(era)) {
        const then = index.eras.get(era)?.overview?.then;
        return then && index.eras.has(then) ? then : null;
    }
    const family = eraSortKey(era)[0];
    if (family !== 0 && family !== 2) return null;
    const i = index.eraOrder.indexOf(era);
    const next = i >= 0 ? index.eraOrder[i + 1] : null;
    return next && eraSortKey(next)[0] === family ? next : null;
}

/**
 * The scene of the following era that the player's newest message points to, if it points to one. A player in a
 * story of their own often says what comes next ("…until today, when Giran was bringing in new recruits"), while
 * everything before that message still describes the old scene and keeps this era's entries on top. The message
 * alone has to hit several of the scene's distinctive words, a name among them, and rate that scene above every
 * scene of the current era; on the whole conversation the scene has to pass as any neighbouring scene must.
 * @returns {object|null} the entry of `scored` for that scene
 */
function saidScene(index, era, nextEra, state, scored, cfg) {
    const text = String(state.userText ?? '').trim();
    if (!text) return null;
    const said = rankScenes(index, era, { ...state, beat: '', sceneTitle: '', segments: [{ label: 'your message', weight: 1, text }] }, cfg);
    const own = said.find(x => !x.isNeighbour)?.combined ?? 0;
    const byUid = new Map(said.map(x => [x.doc.uid, x]));
    let found = null;
    for (const x of scored) {
        if (!x.isNeighbour || x.doc.era !== nextEra || !x.passes || x.doc.recap) continue;
        const s = byUid.get(x.doc.uid);
        if (!s || s.combined <= own || s.hits.length < SAID_WORDS || !s.hits.some(t => index.proper.has(t))) continue;
        if (!found || s.combined > found.said) found = { entry: x, said: s.combined };
    }
    return found?.entry ?? null;
}

/** By what a player names the time an arc is set in: "Finals are next week", "Christmas at the dorm". */
const TIMES = Object.entries({
    'MHA-01': 'entrance exams?',
    'MHA-02': "first (?:school )?day (?:of|at|in) (?:school|class|high school|hero school|u\\.?a\\b|yuu?ei)|first school day|first day(?! (?:of|at|in|on) )|entrance ceremony|quirk apprehension|quirk assessment",
    'MHA-03': 'battle trials?|battle training|hero basic training|first (?:hero|combat) (?:lesson|class|training)', 'MHA-04': 'u\\. ?s\\. ?j\\b|usj|class (?:president|rep\\w*) election|rescue training',
    'MHA-05': 'sports? festival|cavalry battle|obstacle (?:race|course)', 'MHA-06': '(?<!winter )internships?|workplace experience|hosu|hero killer', 'MHA-07': 'finals(?! (?:of|match|round|bracket|against|vs))|final exams?|end-of-term exams?|(?:written|practical) exams?',
    'MHA-08': '(?:training|summer|forest) camp|(?:for|to|at|the) camp\\b|test of courage', 'MHA-09': "kamino|hideout raid|rescue (?:of )?bakugo|bakugo['’]s rescue", 'MHA-10': "mov(?:e|es|ed|ing) (?:\\w+ ){0,3}into (?:\\w+ ){0,2}dorm\\w*|room contest|licen[cs]e exam|provisional (?:hero )?licen[cs]e|ultimate moves?|super moves?",
    'MHA-11': "work[- ]stud(?:y|ies)|hassaikai|overhaul|chisaki|nighteye", 'MHA-12': 'remedial', 'MHA-13': '(?:school|cultural) festival|gentle criminal', 'MHA-14': 'billboard chart|(?:new|latest|first) top (?:ten|10)|hero rankings?|high-?end|fukuoka|hakata|endeavor(?:[\'’]s)? (?:fights?|fighting|against|vs\\.?|versus) [^.!?\\n]{0,30}nomu|nomu\\b[^.!?\\n]{0,60}\\b(?:number|no\\.?) ?(?:1|one)\\b', 'MHA-15': 'joint training|class (?:1-?)?b (?:against|versus|vs)|against class (?:1-?)?b\\b',
    'MHA-16': 'deika|meta liberation|re-destro', 'MHA-17': "christmas|new year(?:['’]?s)?\\b|winter (?:internships?|work[- ]stud\\w+|break|holidays?)", 'MHA-18': 'gunga|jaku|paranormal liberation|(?:the|both|big) raids?\\b', 'MHA-19': "nagant|(?:dark|vigilante|rogue) deku|(?:deku|izuku|midoriya) (?:has |had )?(?:left|leaves|gone|is gone|ran away)",
    'MHA-20': "star and stripe|cathleen", 'MHA-21': 'traitor|troy\\b|(?:feeding|leaking|leaked) (?:\\w+ ){0,3}(?:information|intel)', 'MHA-22': '(?:final|last) (?:war|battle)|(?:floating|flying) (?:fortress|coffin)|coffin in the sky', 'MHA-23': "rebuil[dt]\\w*|the war is over|after the (?:final )?war\\b", 'MHA-24': 'eight years|(?:seven|eight|ten) years later|pro heroes now',
}).map(([era, words]) => ({ era, re: new RegExp(`(?<![\\p{L}\\d-])(?:${words})(?![\\p{L}])`, 'giu') }));
/** Words that mean an arc to one side only, or only from certain arcs on: "recruits" at the League's bar, "until the day came" before the last war. */
const THE_DAY = '(?:the )?big day|the (?:final |last )?day (?:finally |has |had )*(?:came|comes|come|arrive[ds]|is here|is today)(?! (?:when|where|that|for|to|of)\\b)';
const TIMES_IF = [
    { era: 'MHA-07', side: 'villain', from: ['MHA-04', 'MHA-05', 'MHA-06'], words: 'recruits?|scouted by giran|giran (?:\\w+ ){0,3}(?:brings?|bringing|brought|introduces?|presents?)' },
    { era: 'MHA-08', side: 'villain', from: ['MHA-06', 'MHA-07'], words: 'vanguard(?: action)?(?: squad)?|more members|(?:a ton|tons|lots?|plenty|many|a (?:lot|bunch))(?: of)?(?: more| new)* (?:members|faces|villains)' },
    { era: 'MHA-22', side: 'villain', from: ['MHA-19'], words: THE_DAY },
    { era: 'MHA-22', from: ['MHA-20', 'MHA-21'], words: THE_DAY },
].map(({ words, ...rest }) => ({ ...rest, re: new RegExp(`(?<![\\p{L}\\d-])(?:${words})(?![\\p{L}])`, 'giu') }));
/** What makes it a thing of the past: "after the Sports Festival", "the finals are over". */
const TIME_PAST = [/\b(?:after|since|past|from|remember\w*|about|like at|back at|talk\w* (?:of|about))\s+(?:the\s+|my\s+|our\s+|u\.?a\.?['’]?s?\s+)*$/i, /^(?:\s+\w+){0,2}\s+(?:is|are|was|were|has|have|had)\s+(?:finally\s+|long\s+|already\s+|been\s+)*(?:over|done|finished|behind|past|ended|gone|weeks|months|a while)\b/i];

/**
 * What tells that an arc is over by the time the skip leads to, so that the story goes on after it: "after the Sports Festival",
 * "the finals are over", "Star and Stripe arrives, and the aftermath cost us a week". Not for what an arc begins with or has in
 * its middle (New Year is over, and the winter internships go on), and "after" somebody may mean at their heels.
 */
const TIME_GONE = [/\b(?:after|since|past|aftermath\s+of)\s+(?:the\s+|my\s+|our\s+|all\s+|u\.?a\.?['’]?s?\s+)*$/i, /^(?:\s+\w+){0,2}\s+(?:is|are|was|were|has|have|had)\s+(?:finally\s+|long\s+|already\s+|been\s+)*(?:over|done|finished|behind|past|ended|gone)\b|^(?:\s+\w+)?\s+(?:came|comes|(?:has|had)\s+come)\s+and\s+(?:went|goes|gone)\b/i, /\baftermath\b(?!\s+of\b)/i];
const NOT_ITS_END = /^(?:christmas|new year|mov(?:e|es|ed|ing) |room contest|billboard|hero ranking|winter (?:break|holiday)|first|entrance|recruit|(?:deku|izuku|midoriya|the (?:big |final |last )?day)\b)/i;
const SOMEBODY = /^(?:hero killer|gentle criminal|overhaul|chisaki|nighteye|re-destro|star and stripe|cathleen|nagant|traitor|giran)/i;
const isOver = (word, before, after) => !NOT_ITS_END.test(word) && ((TIME_GONE[0].test(before) && !(SOMEBODY.test(word) && !/aftermath\s+of\s/i.test(before))) || TIME_GONE[1].test(after) || TIME_GONE[2].test(after));

/** About when each arc begins, in days from the first of April of the first school year. */
const ERA_BEGINS = Object.freeze({
    'MHA-00': -400, 'MHA-01': -38, 'MHA-02': 0, 'MHA-03': 2, 'MHA-04': 8, 'MHA-05': 20, 'MHA-06': 40, 'MHA-07': 75, 'MHA-08': 100, 'MHA-09': 130, 'MHA-10': 135, 'MHA-11': 155, 'MHA-12': 187, 'MHA-13': 205, 'MHA-14': 235,
    'MHA-15': 240, 'MHA-16': 255, 'MHA-17': 265, 'MHA-18': 355, 'MHA-19': 370, 'MHA-20': 390, 'MHA-21': 395, 'MHA-22': 402, 'MHA-23': 415, 'MHA-24': 2000,
});
/** A season named as where a skip of no length leads: "MUCH LATER, WINTER.", "It was now autumn.", "so it went until spring". And the day of the year a story is in the thick of it. */
const SEASONS = Object.freeze({ spring: 93, summer: 203, autumn: 265, winter: 356 });
const RE_SEASON = new RegExp(String.raw`(?:\bit\s+(?:was|is)\s+(?:now\s+|already\s+)?|\bit['’]s\s+(?:now\s+|already\s+)?|\b(?:until|till|by)\s+(?:the\s+)?|\b(?:skip|jump|forward|ahead|straight)\s+to\s+(?:the\s+)?(?:next\s+)?)(?:early\s+|late\s+|mid-?\s*)?(${Object.keys(SEASONS).join('|')})\b`
    + String.raw`|(?:^|[.,;:!?…\n*(\[–—-])\s*(?:in\s+(?:the\s+)?)?(?:early\s+|late\s+|mid-?\s*)?(${Object.keys(SEASONS).join('|')})\b(?=\s*(?:[.,;:!?…\n*)\]–—-]|$|(?:came|comes|has\s+come|had\s+come|arrive[ds]|begins|began)\b))`, 'i');
/**
 * The day a skip the player asks for leads to, counted like ERA_BEGINS: from the HUD's date on, or from the middle of the arc
 * in a story that keeps a calendar of its own. Null when nothing tells how long it is, or the arc has no date.
 */
function dayAfter(index, era, skip, state) {
    const begins = ERA_BEGINS[era], ends = ERA_BEGINS[followingEra(index, era)];
    if (begins === undefined || ends === undefined) return null;
    const date = dayOfYear(state.time), at = (date === null ? [] : [-365, 0, 365].map(y => date - 91 + y)).find(d => d >= begins - 10 && d <= ends + 10) ?? (begins + ends) / 2;
    if (skip.days) return at + skip.days;
    const named = RE_SEASON.exec(outsideQuotes(state.userText)), season = named && SEASONS[(named[1] ?? named[2]).toLowerCase()] - 91;
    return named ? [0, 365].map(y => season + y).find(d => d > at && d - at <= 250) ?? null : null;
}
/** Where a skip carries the story by its length: the arc that day falls in, a week after its beginning at the earliest when it is not a date. Only for a skip that leaves the next arc behind as well; null otherwise. */
function landing(index, era, day, dated = false) {
    const next = followingEra(index, era);
    // MHA-00 is ten years of a childhood: its date does not tell which of them it is, and "two years later" may still be before the exam.
    if (day === null || !next || era === 'MHA-00') return null;
    const there = Object.keys(ERA_BEGINS).filter(e => index.eras.get(e)?.ordered.length && ERA_BEGINS[e] <= day - (dated ? 0 : 7)).pop();
    return there && ERA_BEGINS[there] > (ERA_BEGINS[next] ?? Infinity) ? there : null;
}
/** Arcs that play among the students only. Somebody on the villains' side skips right past them. */
const SCHOOL_ARCS = Object.freeze(['MHA-12', 'MHA-13', 'MHA-15']);
/** Arcs with a few scenes of the villains' beside those of the students. A skip that is said to be a long one leaves them behind as well. */
const HALF_SCHOOL_ARCS = Object.freeze(['MHA-07', 'MHA-10', 'MHA-21']);
/** "MUCH LATER. After a long while of silence, a message came." (Beside the words of the skip itself.) */
const RE_LONG_WHILE = /\b(?:after|for|in)\s+(?:such\s+)?(?:an?\s+)?(?:very\s+|really\s+|quite\s+(?:an?\s+)?)?long\s+(?:while|time)\b|\b(?:after|for)\s+(?:many\s+|several\s+|a\s+few\s+)?(?:weeks|months)\b/i;
/** So many days a player's words and the length of their skip may lie apart: "a month later, at the villa in Gunga" is not the raid in March. */
const SAID_DAYS = 30;

/** Where a skip most likely leads, and how that is known, for the bot. */
const landsText = ({ era, by, passed = [] }) => ({
    words: ` By the player's words the skip comes to ${era}.`, length: ` By its length the skip comes to about ${era}.`, season: ` By the season the player names it comes to about ${era}.`,
    side: ` ${passed.join(' and ')} ${passed.length > 1 ? 'play' : 'plays'} mostly among the students; on the villains' side the story most likely goes on in ${era}.`,
}[by] ?? '');

/** What a message says from its last jump in time on: what stands before it is told as past. All of it when the jump is the last thing it says. `after`: without the words of the jump. */
function fromSkipOn(text, after = false) {
    const last = [RE_SKIP_SPAN, RE_SKIP_VAGUE, RE_TIME_SKIP, RE_SKIP_AHEAD, RE_SKIP_LENGTH, RE_SKIP_TO].flatMap(re => [...text.matchAll(new RegExp(re.source, `${re.flags.replace('g', '')}g`))]).sort((a, b) => b.index - a.index)[0];
    const rest = last ? text.slice(last.index + last[0].length) : '', told = (rest.match(/\p{L}{2,}/gu) ?? []).length > 3;
    // "Skip the exam and the raid and go straight to the festival": what stands before the goal is left out.
    const goal = after ? -1 : skipGoal(text)?.at ?? -1;
    return after ? (told ? rest : '') : goal > (last?.index ?? -1) ? text.slice(goal) : told ? text.slice(last.index) : text;
}

/**
 * The arc the player's own words name for the time after a skip: "Five weeks later. April. The first day of school." is
 * MHA-02, whatever the days add up to. Only an arc that lies about there; one that is told as over stands for the one after
 * it; and where no word names one, the one that has the scene the message tells of.
 * @param {number|null} day See dayAfter; null for a skip whose length nothing tells ("skip to the final exams")
 * @param {number|null} days The length of the skip
 * @param {string} [side] Whose side the player is on
 */
function saidArc(index, era, day, days, state, cfg, side = '') {
    const text = fromSkipOn(String(state.userText ?? '').trim());
    if (!text || ERA_BEGINS[era] === undefined) return null;
    const later = [];
    for (let e = followingEra(index, era); e && ERA_BEGINS[e] !== undefined; e = followingEra(index, e)) if (index.eras.get(e)?.ordered.length) later.push(e);
    const within = reach => later.filter(e => day === null || (ERA_BEGINS[e] <= day + reach && (ERA_BEGINS[followingEra(index, e)] ?? Infinity) >= day - reach));
    const on = within(SAID_DAYS), times = [...TIMES, ...TIMES_IF.filter(t => (!t.side || t.side === side) && (!t.from || t.from.includes(era)))];
    const named = times.filter(t => later.includes(t.era)).flatMap(t => [...text.matchAll(t.re)].map(m => {
        const before = text.slice(Math.max(0, m.index - 40), m.index), rest = text.slice(m.index + m[0].length), over = isOver(m[0], before, rest);
        return { era: t.era, at: m.index, over, past: over || TIME_PAST[0].test(before) || TIME_PAST[1].test(rest.slice(0, 40)) };
    })).sort((a, b) => a.at - b.at);
    const first = named.find(n => !n.past && on.includes(n.era));
    if (first) return first.era;
    const over = named.findLast(n => n.over);
    if (over) {
        let then = followingEra(index, over.era);
        while (then && side === 'villain' && SCHOOL_ARCS.includes(then)) then = followingEra(index, then);
        if (on.includes(then)) return then;
    }
    if (day === null) return null;
    // A scene is a weaker sign than a name: after a week the story has not got as far as after a month.
    const told = { ...state, beat: '', sceneTitle: '', segments: [{ label: 'your message', weight: 1, text }] };
    const best = within(Math.min(SAID_DAYS, days ?? SAID_DAYS)).map(e => ({ e, x: rankScenes(index, e, told, { ...cfg, neighbourEras: false }).find(s => !s.doc.recap && !isSide(s.doc) && s.hits.length >= SAID_WORDS && s.hits.some(t => index.proper.has(t))) })).filter(b => b.x).sort((a, b) => b.x.combined - a.x.combined);
    return best.length && (best.length === 1 || best[0].x.combined > best[1].x.combined * 1.25) ? best[0].e : null;
}

/**
 * Works out whether the era is ending, and if so where the story goes next. The bot is shown a menu of the
 * current era only, so without this nothing tells it that the next scene belongs to another era: it stays on the
 * old code, and none of the new era's entries can load.
 * @returns {{era: string, title: string, last: object, atLast: boolean, scenes: {doc: object, opening: boolean}[]}|null}
 */
function eraEnding(index, era, eraIndex, choice, progress, state, cfg, skip = null, drift = false, first = null, stand = null, away = null, done = null, sideFor = null) {
    // Where a skip the player asks for leads: by their words, by its length, or past what has nothing for their side. One the bot
    // has made itself by moving the clock has skipped no arc: it kept the period, and goes on with the next.
    const order = [];
    for (let e = era; e && !order.includes(e); e = followingEra(index, e)) order.push(e);
    let nextEra = order[1] ?? null, by = null, passed = [];
    if (skip?.source === 'message' && nextEra) {
        const side = sideFor?.() ?? '', day = dayAfter(index, era, skip, state), said = saidArc(index, era, day, skip.days, state, cfg, side), landed = said ? null : landing(index, era, day, skip.dated);
        if (said ?? landed) [nextEra, by] = [said ?? landed, said ? 'words' : skip.days ? 'length' : 'season'];
        if (!said && side === 'villain' && (day === null || SCHOOL_ARCS.includes(nextEra))) {
            const past = day === null && RE_LONG_WHILE.test(fromSkipOn(String(state.userText ?? '').trim(), true)) ? [...SCHOOL_ARCS, ...HALF_SCHOOL_ARCS] : SCHOOL_ARCS;
            const on = past.includes(nextEra) && order.slice(order.indexOf(nextEra)).find(e => !past.includes(e) && index.eras.get(e)?.ordered.length);
            if (on) [nextEra, by, passed] = [on, 'side', order.slice(order.indexOf(nextEra), order.indexOf(on))];
        }
    }
    const nextIndex = nextEra ? index.eras.get(nextEra) : null;
    if (!nextIndex?.ordered.length || !eraIndex.ordered.length) return null;
    // Where the story has got to: the scene the bot names now, or the furthest one it has named in this era. (One named too early,
    // the walk home on the first morning, is not where the story stands once the bot names the scene it is in. A battle that is over is.)
    const now = choice.status === 'chosen' ? choice.doc : null, sure = now && eraIndex.ordered.includes(now) && !progress?.cleared;
    const named = [now, !sure && progress?.furthest ? eraIndex.byCode.get(progress.furthest) : null];
    const at = stand ? stand.at : Math.max(-1, ...named.filter(Boolean).map(doc => eraIndex.ordered.indexOf(doc)));
    const left = eraIndex.ordered.length - 1 - at;
    // A side story is played to its end before the period closes.
    // What was left of the era's last chapter has been skipped with it.
    const over = !!away && !stand && at >= 0 && !eraIndex.ordered.some(d => d.chapter > eraIndex.ordered[at].chapter);
    const closing = at >= 0 && (left < ERA_END_ZONE || over) && !(stand?.rest.length > 1 && !(away && !away.skipped));
    // A time skip can leave the era from anywhere in it. So can the story itself, by playing a scene the book
    // files in the following era: a story of its own does not pass through this era's last scenes first.
    if (!skip && !closing && !drift && !done) return null;
    // Scenes of the next era that fit what is going on now say more than "the arc is over, but not today".
    const match = drift && !skip && !closing;
    if (match && !done?.now) done = null;
    const byMatch = match && !done;
    // The next era's scenes that fit what is going on now, then the scene it opens with. A scene the player's
    // message points to comes first.
    const scenes = first && match ? [{ doc: first, opening: false }] : [];
    // An era that is running out leads into where the next one opens: that scene comes first, so the example in
    // the menu names it, and the matches by wording follow it.
    if (!skip && !match) scenes.push({ doc: nextIndex.ordered[0], opening: true });
    for (const s of rankScenes(index, nextEra, state, { ...cfg, neighbourEras: false })) {
        if (scenes.length >= NEXT_ERA_SCENES - 1) break;
        if (s.doc.recap || isSide(s.doc) || (s.names < 1 && s.line < 0.5) || scenes.some(x => x.doc === s.doc)) continue;
        // Near the end of an era only the first scenes of the next one are on the way; a match deep inside it is not.
        if (!skip && !match && nextIndex.ordered.indexOf(s.doc) >= NEXT_ERA_EARLY) continue;
        scenes.push({ doc: s.doc, opening: false });
    }
    for (const doc of nextIndex.ordered) {
        // A story that walks into the next era through a scene from its middle has no use for where it opens.
        if (byMatch) break;
        if (scenes.length >= Math.max(scenes.filter(x => !x.opening).length + 1, 3)) break;
        if (!scenes.some(x => x.doc === doc)) scenes.push({ doc, opening: true });
    }
    if (!scenes.length) return null;
    // For a skip: this era and those after it, with roughly when each falls. Where nothing tells how long it is, a few more to choose from.
    const to = order.indexOf(nextEra), vague = skip?.source === 'message' && !skip.days && by !== 'words';
    const chain = !skip ? [] : [era, ...order.slice(Math.max(1, to - 3), Math.max(to + 2, vague ? 6 : 3))].map(e => ({ era: e, title: index.eras.get(e)?.overview?.title ?? '', when: ERA_CALENDAR[e] ?? '' }));
    return { era: nextEra, title: nextIndex.overview?.title ?? '', last: eraIndex.ordered[eraIndex.ordered.length - 1], atLast: at >= 0 && left === 0, scenes, skip, chain, by, passed, byMatch, over: done };
}

/**
 * Where a story stands that is in a side story: what is left of it, and the place in the period's order to which it
 * goes back afterwards. That is the furthest scene named of the period; when none has been named, the scene the side
 * story comes after. Scenes of the period that the side story has told itself are not played again.
 * @returns {{chapter: number, rest: object[], at: number}|null} null when the scene named last is no side story's
 */
function sideStand(eraIndex, doc, progress) {
    if (!doc || !isSide(doc)) return null;
    const chapter = eraIndex.sides.filter(d => d.chapter === doc.chapter);
    const back = eraIndex.byCode.get(progress?.furthest) ?? eraIndex.byCode.get(chapter[0]?.after);
    const told = chapter[0]?.until ? eraIndex.ordered.indexOf(eraIndex.byCode.get(chapter[0].until)) : -1;
    return { chapter: doc.chapter, rest: chapter.filter(d => d.position > doc.position), at: Math.max(back ? eraIndex.ordered.indexOf(back) : -1, told) };
}

/** How many scenes past the place a side story belongs to it is still offered without being asked for. */
const SIDE_NEAR = 2;
/** How many scenes past its place a story of the player's own group is still offered: what is over in time has gone by. */
const OWN_LATE = 10;
/** How many are offered to a player who asks for a kind of them ("Is there a Team-Up Mission for us?"). */
const SIDE_KIN = 3;
/** In what share of a side story's scenes somebody has to be named to be one of those who go on it. */
const SIDE_PART = 0.5;
/**
 * How well a side story fits those who are to be in it: "a Team-Up Mission with Bakugo" is one he goes on.
 * @param {object[]} scenes All scenes of the side story
 * @param {{names: string[], weight: number}[]} company Everyone asked for, and the character the player plays
 */
function companyIn(scenes, company) {
    const isIn = (doc, name) => { const words = tokenize(name); return words.length > 0 && words.every(w => doc.tf.has(w)); };
    return company.reduce((sum, who) => sum + (scenes.filter(doc => who.names.some(n => isIn(doc, n))).length >= scenes.length * SIDE_PART ? who.weight : 0), 0);
}
/**
 * The side stories to offer: those the player's message asks for, and those whose place in the period the story has
 * just reached. One that has been begun in this chat is not offered again. While one is being played no other is
 * offered; after its last scene one can be asked for.
 * @param {object|null} from The scene the story stands at, none in a story that has named none
 * @param {(kin: string[]) => {names: string[], weight: number}[]} [companyFor] Who is to go along (see companyIn)
 * @param {ReturnType<typeof leftSince>} [away] The story has left what it was playing: a side story as well
 * @param {string} [side] The affiliation in the status panel. The side stories of a group ("for") are offered to its members
 *   before anything else, the next one in the period's order first: who plays a student of Class 1-B and is alone in the
 *   dormitory was offered nothing but Class 1-A's scenes. With "own" nobody else is offered them unasked.
 * @param {Set<string>} [holds] The what-ifs that hold: a side story with "if" waits for its what-if, or for a player who names it
 * @returns {{doc: object, asked: boolean, byName: boolean, mine?: boolean}[]}
 */
function sidesOnOffer(eraIndex, from, progress, text, companyFor = () => [], away = null, side = '', holds = new Set()) {
    if (from && isSide(from) && !(away && !away.skipped) && eraIndex.sides.some(d => d.chapter === from.chapter && d.position > from.position)) return [];
    const begun = new Set([...(progress?.played ?? []).map(code => Number(code.split('.')[0])), ...(progress?.shared ?? [])]);
    const at = from ? eraIndex.ordered.indexOf(from) : -1;
    const stand = sideStand(eraIndex, from, progress)?.at ?? at;
    const offer = [], kin = [], own = [];
    let company = null;
    for (const doc of eraIndex.sides) {
        if (doc.position !== 1 || begun.has(doc.chapter)) continue;
        const byName = saysAny(text, doc.asks).length > 0;
        if (doc.waitsFor && !holds.has(doc.waitsFor) && !byName) continue;
        const member = doc.group.length > 0 ? saysAny(side, doc.group).length > 0 : !!doc.waitsFor;
        const asked = byName || (!doc.visiting && saysAny(text, doc.hints).length > 0);
        const place = doc.visiting ? -1 : doc.after ? eraIndex.ordered.indexOf(eraIndex.byCode.get(doc.after)) : 0;
        const near = at >= 0 && place >= 0 && at >= place && at - place < (doc.until ? 1 : SIDE_NEAR);
        const anyOfThem = saysAny(text, doc.kin).length > 0;
        if (asked || (near && !anyOfThem && !member && !doc.groupOnly)) offer.push({ doc, asked, meant: asked, byName });
        else if (anyOfThem && (member || !doc.groupOnly)) kin.push({ doc, asked: true, meant: false, byName, near, far: Math.abs(place - stand), fits: companyIn(eraIndex.sides.filter(d => d.chapter === doc.chapter), company ??= companyFor(doc.kin)) });
        else if (member && (doc.visiting || stand - place <= OWN_LATE)) own.push({ doc, asked: false, meant: false, byName, mine: true, far: doc.visiting ? Infinity : Math.abs(place - stand) });
    }
    // Those with the people asked for first, then the one whose place the story has reached, those at home in this period,
    // and of these the nearest to where the story stands: one winter holds a dozen stories, from Christmas to March. Who
    // names one mission means that one, whatever else is on offer.
    const meant = offer.some(x => x.meant);
    offer.push(...kin.filter(x => !meant || x.near).sort((a, b) => b.fits - a.fits || b.near - a.near || !!a.doc.visiting - !!b.doc.visiting || a.far - b.far).slice(0, SIDE_KIN));
    // Those at home in this period first, the nearest before the others.
    if (!meant) offer.push(...own.sort((a, b) => (a.far === b.far ? a.doc.chapter - b.doc.chapter : a.far - b.far)).slice(0, SIDE_KIN));
    return offer.sort((a, b) => b.asked - a.asked);
}

/**
 * The chapter a story has moved on to after leaving the one it was following, or 0. The bot named scenes of this
 * era, then answered the menu with Scene=none: the story has gone somewhere the menu did not offer. (Until 1.47.0 only from
 * near a chapter's end. In the finals of MHA-07 every pair has its match: whoever watched the first one, 03.02, and then stood
 * in the gate for their own, chapter 04, was offered the rest of the other pairs' matches as what comes next.) In the real chats, when a story that had named no scene two replies or more
 * named one of the same era again, it was in another chapter 59 times in 66. Without this the menu kept offering
 * the old chapter's last beats, which no longer fit, strict matching after Scene=none loaded nothing, and the
 * chapter guard held back the chapter the story had reached. (When the last scene named closes its chapter, the
 * menu already moves on to the next one. On the real chats, moving such a story by its matches sent a camp raid
 * that was just beginning to the chapter where it ends.) Three of the five best matches that have not been played
 * (in this era, at the usual sensitivity) have to lie in the same chapter, and it has to be later than any chapter
 * named.
 * @param {object[]} scored rankScenes at the usual sensitivity
 * @param {ReturnType<typeof readProgress>} progress
 * @param {ReturnType<typeof leftSince>} [away] After a night the story can have left its chapter from anywhere in it
 * @returns {number}
 */
function stalledAt(eraIndex, era, scored, progress, away = null, tight = false) {
    if (!progress?.named || (progress.streak ?? 0) < STALL_AFTER) return 0;
    const last = eraIndex.byCode.get(progress.latest);
    if (!last) return 0;
    // (A recap has no place in the order.)
    const chapter = eraIndex.ordered.filter(d => d.chapter === last.chapter);
    const at = chapter.indexOf(last);
    const left = chapter.length - 1 - at;
    if (at < 0 || (!away && (left < 1 || (tight && left > STALL_END_ZONE)))) return 0;
    const agreed = agreedOn(era, scored, progress);
    return agreed > (Number(progress.chapter) || 0) ? agreed : 0;
}

/**
 * Whether a chapter lies in the middle of a battle that has not begun. Its scenes match only because the same people stand in them:
 * on the first evening at the camp Kota and Mandalay brought up the raid two nights later. The chapters it begins in are open, and
 * so are those that an event which has begun plays in as well: all three parts of the final war have scenes on the school's deck.
 * @param {object[]} waiting The timetables of the events still to come (see eventStates in fronts.js)
 * @param {object[]} begun Those of the others
 */
function inComingBattle(waiting, begun, chapter) {
    const chapterOf = code => Number(code.split('.')[0]), plays = arc => [...arc.codeStep.keys()].some(code => chapterOf(code) === chapter);
    return !(begun ?? []).some(plays) && (waiting ?? []).some(arc => arc.pace === 'battle' && plays(arc) && ![...arc.codeStep].some(([code, x]) => !x.step && chapterOf(code) === chapter));
}

/** The best matches of the era that have not been played. */
function bestUnplayed(era, scored, progress) {
    const played = new Set(progress.played ?? []);
    return scored.filter(x => x.passes && !x.isNeighbour && !x.doc.recap && !isSide(x.doc) && x.doc.era === era && !played.has(x.doc.code)).slice(0, STALL_TOP);
}

/**
 * The chapter in which most of the best matches lie that have not been played, or 0. Where one scene of the chapter the story was
 * following fits better than all of them, it is still there: three faint matches do not outvote the scene that is being played.
 */
function agreedOn(era, scored, progress) {
    const top = bestUnplayed(era, scored, progress);
    const last = Number(String(progress.latest ?? '').split('.')[0]);
    if (top[0]?.doc.chapter === last) return last;
    const count = new Map();
    for (const x of top) count.set(x.doc.chapter, (count.get(x.doc.chapter) ?? 0) + 1);
    return [...count].find(([, n]) => n >= STALL_AGREE)?.[0] ?? 0;
}

/**
 * The chapter an earlier reply had moved the story on to since the last scene named, or 0. The moment decides which scenes match
 * best, so one reply about something else would take the story back to the beats it had left. When the matches lie in the chapter
 * it had left again, it has gone back.
 * @param {{messages: object[], clean?: (state: object) => object}|null} before The chat, and how the player's own names are taken out
 * @param {(chapter: number) => boolean} shut The chapters it cannot have moved on to (see inComingBattle)
 */
function movedBefore(index, era, eraIndex, before, progress, cfg, now, shut) {
    const { messages, clean = state => state } = before ?? {}, replies = [], left = eraIndex.byCode.get(progress.latest)?.chapter;
    if (agreedOn(era, now, progress) === left) return 0;
    let first = false, none = 0;
    for (let i = (messages?.length ?? 0) - 1; i >= 0 && replies.length < MOVED_BACK && !first; i--) {
        const m = messages[i], mes = String(m?.mes ?? '');
        if (!m || m.is_user) continue;
        replies.push(i);
        const current = parseCurrent(mes), choice = current ? parseSceneChoice(current.body) : null;
        if (!choice) continue;
        if (choice.code || current.era !== era) first = true;
        else none = replies.length - 1;
    }
    // The first that named none answered the turn on which the last scene named was still the newest.
    if (first) replies.length = none;
    for (const i of replies) {
        const state = clean(readState(messages.slice(0, i), { readDepth: cfg.readDepth }));
        if (comesBack(eraIndex, progress.latest, state.userText)) return 0;
        const key = [era, progress.latest, progress.played.length, eraIndex.ordered.length, cfg.sensitivity, i, state.userText, state.beat, state.botText].join('|');
        let place = placed.get(key);
        if (place === undefined) {
            const scored = rankScenes(index, era, state, cfg);
            place = stalledAt(eraIndex, era, scored, progress) || (agreedOn(era, scored, progress) === left ? -1 : 0);
            if (placed.size >= 60) placed.delete(placed.keys().next().value);
            placed.set(key, place);
        }
        if (place && !shut(place)) return Math.max(0, place);
    }
    return 0;
}
/** How many replies back that is looked for, and what has been found: every one of them is a search through the whole era. */
const MOVED_BACK = 12;
const placed = new Map();

/** Tells the bot that what the story was playing is over, so that it does not lead back into it. */
function leftLine({ minutes, replies, skipped, chapter, title, rest, listed = 0 }) {
    const what = `chapter ${pad2(chapter)}${title ? ` (${title})` : ''}`, days = Math.round(minutes / 1440);
    const time = minutes < LEFT_MINUTES ? '' : days > 1 ? spanText(days) : 'a night or most of a day';
    if (skipped) return `The player's message lets ${time} pass. ${rest && listed < 2 ? `Anything else ${what} had for that time is over: do not go back to it.` : ''}`.trim();
    const since = time ? `Since then ${time} ${/^about \d/.test(time) ? 'have' : 'has'} passed in this story.` : `For ${replies} replies now this story has gone its own way.`;
    return `${since} ${!rest ? '' : time ? `What was left of ${what} was skipped: do not go back to it or announce it as still to come, unless the player does.` : `What was left of ${what} is most likely over: do not lead back to it unless the player does.${listed ? ' One scene of it is listed in case the player goes back.' : ''}`}`.trim();
}

/**
 * Writes the scene menu the bot is shown.
 * @param {{era: string, current: object|null, next: object[], opening: object[], others: object[], ending?: object|null}} menu
 *   Entries with `code`, `title`, `chapterTitle`; `ending` as eraEnding returns it, with brief entries
 * @returns {string} Empty when there is nothing to offer
 */
export function formatMenu(menu) {
    if (!(menu.current ?? menu.next[0] ?? menu.opening[0] ?? menu.others[0] ?? menu.ending?.scenes[0])) return '';
    // (A menu with nothing on offer is not written, whatever has been played.)
    // A chapter's title is given once, on the first of its scenes.
    let named = new Set();
    const menuLine = doc => {
        const chapter = doc.code.split('.')[0];
        const withChapter = doc.chapterTitle && doc.chapterTitle !== doc.title && !named.has(chapter);
        named.add(chapter);
        return `${doc.code} ${doc.title}${withChapter ? ` (${Number(chapter) >= SIDE_FROM ? 'side story' : `chapter ${chapter}`}: ${doc.chapterTitle})` : ''}`;
    };
    const lines = [
        `[Canon scene menu for ${menu.era}. This is routing data for you, not story text: never show or mention it.`,
        // The example has a real code only when it is that of the current scene. A small model copies what it is shown: with
        // the best match in it, a chat that stood an hour before the raid went on at "The students find Midnight".
        `In the MHA_CURRENT comment that ends your reply, write Scene={code} as the first item after the bar, for example: <!-- MHA_CURRENT ${menu.era} | Scene=${menu.current?.code ?? '{code}'}; {assignments}; Cast: {names} -->`,
        'The code belongs in that comment only: keep it out of the HUD\'s Scene line and out of the story.',
        // Someone at the other end of a phone, or who appears only as a vision, hallucination or echo, is left out of
        // Cast, and then counts as merely talked about: a few lines of basic information instead of the portrait
        // that says how they speak.
        'Cast also names anyone who takes part unseen (inside a wall, behind a door, in the dark), by phone, text, chat or radio, and anyone who appears in the scene only as a vision, hallucination, dream or echo; a short note in brackets after the name may say so, for example Cast: {names}, {name} (on the phone), {name} (hallucination).',
        'Use the code of the scene below that your reply plays out. When the reply moves on to another listed scene, use that one. When it is an original scene that none of them describes, write Scene=none.',
        ...(menu.stages ?? []),
    ];
    if (menu.current) lines.push(`Current: ${menuLine(menu.current)}`);
    else if (menu.lastNamed) lines.push(`Last scene named in this story: ${menuLine(menu.lastNamed)}`);
    lines.push(...(menu.passed ?? []));
    if (menu.left) lines.push(leftLine(menu.left));
    for (const doc of menu.next) lines.push(`Next: ${menuLine(doc)}`);
    if (menu.apart) lines.push('The chapters of this period are separate lives in different years. Stay with the one this story is about.');
    for (const doc of menu.opening) lines.push(`${menu.apart ? 'A life begins with' : 'The era opens with'}: ${menuLine(doc)}`);
    for (const doc of menu.others) lines.push(`${doc.later ? 'Only once the story has got that far' : menu.current ? 'Also possible' : 'Possible'}: ${menuLine(doc)}`);
    if (menu.played?.length) {
        const earlier = menu.playedEarlier ? `${menu.playedEarlier} earlier ${menu.playedEarlier === 1 ? 'scene' : 'scenes'}, then ` : '';
        lines.push(`Already played in this story, oldest first: ${earlier}${menu.played.map(doc => `${doc.code} ${doc.title}`).join(' · ').replace(/\.$/, '')}. ${menu.played.length > 1 || earlier ? 'They have happened and are not on offer again. Where this story went differently from canon in them' : 'It has happened and is not on offer again. Where this story went differently from canon in it'}, the story stands.`);
    }
    const ending = menu.ending;
    if (ending?.scenes.length) {
        // The next era numbers its chapters from 01 again, so its chapter titles are given afresh.
        named = new Set();
        const where = ending.atLast ? `${ending.last.code} is the last scene of ${menu.era}` : `${menu.era} is almost over: its last scene is ${ending.last.code}`;
        if (ending.skip) {
            const span = spanText(ending.skip.days), main = MAIN_EVENT[menu.era]?.event;
            const about = !main ? [] : [ending.over?.kind === 'over' ? `The main event of ${menu.era}, ${main}, is over in this story already.` : `${menu.era} turns on ${main}.`];
            const order = ending.chain.map(c => `${c.era}${c.title ? ` ${c.title}` : ''}${c.when ? ` (usually ${c.when})` : ''}`).join(', then ');
            lines.push(
                ending.skip.source === 'clock'
                    ? `The last reply moved the clock on${span ? ` ${span}` : ''} (${ending.skip.from} to ${ending.skip.to}) and kept ${menu.era}.`
                    : `The player's message asks for a time skip${span ? ` of ${span}` : ''}.`,
                `A skip can carry the story out of ${menu.era}. In story order: ${order}.${landsText(ending)} The months are a rough guide; this story keeps its own calendar.`,
                ...about,
                `Decide which period the story stands in after the skip, from what has happened in it and how much time has passed. If that is a later period, write its code in place of ${menu.era} in the HUD's Scene line and in the comment in that same reply, for example: <!-- MHA_CURRENT ${ending.era} | Scene={code}; {assignments}; Cast: {names} -->, or Scene=none for an original scene. Otherwise keep ${menu.era}.`,
            );
        } else if (ending.over) lines.push(...arcLines(ending, menu.era, !!(menu.current || menu.next.length)));
        else if (ending.byMatch) lines.push(
            `What is happening now matches scenes of ${ending.era}${ending.title ? ` (${ending.title})` : ''}, the period that follows ${menu.era}. Its scenes have their own codes.`,
            `If your reply plays one of the ${ending.era} scenes below, the story has moved on to that period: write ${ending.era} in place of ${menu.era} in the HUD's Scene line and in the comment in that same reply, with the scene's code, for example: <!-- MHA_CURRENT ${ending.era} | Scene=${ending.scenes[0].doc.code}; {assignments}; Cast: {names} -->`,
            `If the story is still in ${menu.era}, keep ${menu.era}.`,
        );
        else lines.push(
            `${where}. After it the story continues in ${ending.era}${ending.title ? ` (${ending.title})` : ''}, whose scenes have their own codes.`,
            `When your reply plays one of the ${ending.era} scenes below, or the story has otherwise left ${menu.era} behind, change the period in that same reply: write ${ending.era} in place of ${menu.era} in the HUD's Scene line and in the comment, with the new scene's code, for example: <!-- MHA_CURRENT ${ending.era} | Scene=${ending.scenes[0].doc.code}; {assignments}; Cast: {names} -->`,
            isPastPeriod(menu.era) ? `Until then keep ${menu.era}. If these years were a flashback, the story goes back to the period it came from instead.` : `Until then keep ${menu.era}.`,
        );
        for (const { doc, opening } of ending.scenes) lines.push(`${opening ? `${ending.era} opens with` : `In ${ending.era}`}: ${menuLine(doc)}`);
    }
    return `${lines.join('\n')}]`;
}

/**
 * Chooses what the menu offers: the scene the bot last named, the beats that follow it in the book, and the
 * scenes of the era that best match the conversation.
 */
/** How a scene says that it is set days after the one before it, and how many days that is at least. */
const RE_DAYS_LATER = /\b(?:(?:several|some|a few|two|three|four|five|six|seven|ten|many) (day|week|month)s|an? (day|week|month)|(day|week|month)s) (?:later|after|have passed|has passed|of (?:training|practice))\b/i;
const DAYS_LATER = { day: 2, week: 5, month: 20 };
/** How far into the first sentence under a scene's heading that is looked for: further on it is a matter within the scene. */
const DAYS_LATER_WITHIN = 60;

/**
 * Where a chapter stretches over days and its scenes do not say so: how many days after the beginning of the chapter a scene is
 * set. (Two weeks are down as ten days: from "Mid-April" to "Late April" it cannot be told more exactly.) The class chooses its internships, and about a week later it stands at the station; the festival is two weeks after the
 * day it is announced. In the real chats the players skipped those days and the bot played exactly these scenes, while the menu
 * had already closed the chapter.
 */
const CHAPTER_DAYS = {
    'MHA-00': { '08.02': 2, '08.03': 60, '08.04': 280 }, 'MHA-01': { '04.05': 30 }, 'MHA-05': { '02.05': 10 }, 'MHA-06': { '03.05': 4 }, 'MHA-07': { '01.10': 2, '02.02': 3 },
    'MHA-11': { '01.15': 3, '04.19': 2, '10.30': 2 }, 'MHA-13': { '01.31': 25, '05.10': 5 }, 'MHA-15': { '08.05': 5 }, 'MHA-16': { '11.06': 7 },
    'MHA-17': { '01.15': 5, '01.25': 10, '02.31': 6, '09.03': 7, '09.05': 45 }, 'MHA-19': { '02.11': 4, '08.11': 3 }, 'MHA-23': { '02.08': 7, '10.05': 60, '10.06': 150 }, 'MHA-24': { '07.03': 3 },
};
/** Writes down for every scene of an era how many days after the beginning of its chapter it is set. */
function setDays(era, docs) {
    let chapter = null, day = 0;
    for (const doc of docs) {
        if (doc.chapter !== chapter) { chapter = doc.chapter; day = 0; }
        const told = CHAPTER_DAYS[era]?.[doc.code];
        day = told === undefined ? day + (doc.daysLater ?? 0) : Math.max(day, told);
        doc.day = day;
    }
}
/** With how many more days than a scene is set later the chapter is over as well: two weeks after the choice nobody stands at the station. */
const DAYS_BEYOND = days => days * 1.5 + 4;
/**
 * Where a story that has let days pass comes back into a chapter: the first scene of the last day in it that has been reached, or null.
 * @param {object[]} docs Scenes of one chapter, in order
 * @param {object|null} from The scene the story was at, when it is in the same chapter
 * @param {number} days How many days have passed since
 */
function backIn(docs, from, days) {
    const on = doc => (doc.day ?? 0) - (from?.day ?? 0), last = docs.reduce((most, doc) => (on(doc) <= days ? Math.max(most, on(doc)) : most), 0);
    return last >= DAYS_LATER.day && days <= DAYS_BEYOND(last) ? docs.find(doc => on(doc) === last) : null;
}

/**
 * How many days have to have passed for a scene that the book itself sets later than the one before it, or 0: "The class tries
 * its developing techniques several days later", "[IN CLASS A AFTER A WEEK OF PRACTICE]".
 */
function daysLater(title, content) {
    const text = String(content ?? '').replace(/^MHA-[^\n]*\n/, '').trim(), heading = /^\[[^\]\n]*\]\s*/.exec(text)?.[0] ?? '';
    const said = RE_DAYS_LATER.exec(`${title}\n${text.slice(0, heading.length + DAYS_LATER_WITHIN)}`);
    return said ? DAYS_LATER[(said[1] ?? said[2] ?? said[3]).toLowerCase()] : 0;
}

/**
 * The scenes of a chapter from where a story comes into it that has let days pass. Its first scenes mostly belong to the day the
 * chapter begins: after half a week of training the visit to the workshop that starts it was still offered as what comes next.
 * The book marks some scenes as set days later: then from there. Where the matches say that the story has gone to a
 * chapter further on, from the first scene that matches. (In the real chats, a story that had let two days or more pass came into
 * the later chapter past its third scene 7 times in 13.)
 * @param {object[]} docs The chapter's scenes, in order
 * @param {number} days How many days have passed
 * @param {object[]|null} [matches] The best matches, best first, where the story has gone to the chapter by them
 */
function comeIn(docs, days, matches = null) {
    if (days < DAYS_LATER.day) return docs;
    const found = (matches ?? []).map(doc => docs.indexOf(doc)).filter(i => i >= 0);
    const later = docs.indexOf(backIn(docs, null, days));
    const at = found.length ? Math.min(...found) : 0;
    return docs.slice(later > at && (!found.length || found[0] >= later) ? later : at);
}

/**
 * The scenes in which canon itself lets somebody die. What comes after them reckons with it: "The students find Midnight", "Mic tries to
 * talk to Aizawa about Kayama".
 */
const CANON_DEATHS = [
    ['MHA-11', '04.10', /^(?:Magne|Kenji|Hikiishi|Kenji Hikiishi|Hikiishi Kenji|Big Sis(?:ter)?(?: Magne)?)$/i], ['MHA-11', '18.10', /^(?:(?:Sir )?Nighteye|Mirai|Sasaki|Mirai Sasaki|Sasaki Mirai)$/i],
    ['MHA-16', '03.11', /^(?:Curious|Chitose|Kizuki|Chitose Kizuki|Kizuki Chitose)$/i], ['MHA-18', '02.28', /^(?:X-Less|Eye-Gun Hero:? X-Less)$/i], ['MHA-18', '02.31', /^(?:Crust|Shield Hero:? Crust)$/i],
    ['MHA-18', '04.10', /^(?:Twice|Jin|Bubaigawara|Jin Bubaigawara|Bubaigawara Jin)$/i], ['MHA-18', '08.05', /^(?:Midnight|Nemuri|Kayama|Nemuri Kayama|Kayama Nemuri|R-Rated Hero:? Midnight)$/i],
    ['MHA-20', '05.06', /^(?:Star(?:(?: and| &) Stripe)?|Cathleen|Bate|Cathleen Bate|Bate Cathleen)$/i], ['MHA-22', '20.44', /^(?:Toga|Himiko|Himiko Toga|Toga Himiko)$/i],
    ['MHA-22', '21.46', /^(?:Stain|Chizome|Akaguro|Chizome Akaguro|Akaguro Chizome|(?:The )?Hero Killer(?::? Stain)?)$/i], ['MHA-22', '28.06', /^(?:Kurogiri|Oboro|Shirakumo|Oboro Shirakumo|Shirakumo Oboro)$/i],
    ['MHA-22', '28.07', /^(?:All For One|Zen Shigaraki|Shigaraki Zen|AFO)$/i], ['MHA-22', '28.10', /^(?:Tomura|Tenko|Shimura|Shigaraki|Tomura Shigaraki|Shigaraki Tomura|Tenko Shimura|Shimura Tenko)$/i],
];
/**
 * Those of the dead whom canon still has alive at a place of its story.
 * @param {string[]} names
 * @param {string} era The period of that place
 * @param {(code: string) => boolean} past Whether a scene of that period lies before it
 */
export const deadBeforeCanon = (names, era, past) => (names ?? []).filter(n => !CANON_DEATHS.some(([e, code, who]) => who.test(n) && (laterArc(era, e) || (era === e && past(code)))));

/**
 * Whether a title or a sentence has somebody in it who is dead in this story, other than as the one who is dead: "Hawks offers Jin a way
 * out" and "Dabi presses Hawks over the death he witnessed", but not "Mina refuses to make Midnight’s death a reason for revenge".
 * @param {string[]} names Every name of the dead, as written
 * @returns {(text: string) => boolean}
 */
export function needsDead(names) {
    const one = [...new Set(names ?? [])].filter(n => n.length > 2).sort((a, b) => b.length - a.length).map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    if (!one) return () => false;
    const who = `(?<![\\p{L}\\p{N}-])(?:${one})(?![\\p{L}\\p{N}-])`, named = new RegExp(who, 'u');
    const loss = new RegExp([
        `\\b(?:death|loss|murder|killing|funeral|memory|grave|body|corpse|ashes) of ${who}`,
        `\\b(?:without|mourn(?:s|ed|ing)?|aveng(?:e|es|ed|ing)|(?:grief|grieves?|grieved|grieving|revenge|vengeance) (?:for|over)|has lost) ${who}(?!['’]s)`,
        `${who}['’]s (?:\\p{Ll}+ )?(?:death|funeral|loss|murder|grave|ashes|corpse|sake|last words|memory)\\b`,
        `\\b(?:beside|over|guards?|carr(?:y|ies)|bur(?:y|ies)|finds?|found|account for|shows? (?:him|her|them)) ${who}['’]s body\\b`,
        `(?<!\\bwant(?:s|ed|ing)? )${who} (?:(?:is|was|has|had|been|lies|lay|now|already) )*(?:dead|died)\\b`, `${who} (?:was|has been|had been) killed\\b`,
        // (And what is left of them, or a thought of them: "Dabi puts Jin's blood in Himiko's hands", "Star’s former flight", "the time Star bought".)
        `\\b(?:remembers?|recalls?|imagines?|thinks? of|thought (?:for|of)|dreams? (?:about|of))\\b[^.;]{0,24}?${who}`, `\\b(?:face|form|name) of ${who}`,
        `${who}['’]s (?:blood|form|name|old|former|late|final|greeting|farewell)\\b`, `${who} (?:once|believed|bought)\\b`,
    ].join('|'), 'gu');
    return text => named.test(text) && named.test(text.replace(loss, ' '));
}

function buildMenu(eraIndex, era, choice, scored, cfg, ending = null, progress = null, moved = 0, sides = [], limit = Infinity, behind = null, battle = null, away = null, gone = () => 0, onto = 0) {
    const fit = doc => scored.find(x => x.doc === doc)?.combined ?? 0;
    const isGone = doc => !!behind?.codes.has(doc.code);
    const brief = doc => ({ uid: doc.uid, code: doc.code, title: doc.title, chapterTitle: doc.chapterTitle });
    const current = choice.status === 'chosen' ? choice.doc : null;
    // Scenes the bot has named earlier in this chat have been played. They are not offered again, the beats listed
    // as next skip them, and when the latest reply named no scene the menu carries on from the last one named.
    const remember = cfg.playedScenes && progress;
    const playedDocs = remember ? (progress.played ?? []).map(code => eraIndex.byCode.get(code)).filter(doc => doc && doc !== current) : [];
    const played = new Set(playedDocs.map(doc => doc.uid));
    const lastNamed = remember && !current && progress.latest ? (eraIndex.byCode.get(progress.latest) ?? null) : null;
    const listed = new Set();
    const next = [];
    const from = current ?? lastNamed;
    // The scenes of the chapter left that are set on the later day the story has come to (see backIn).
    let thatDay = () => false;
    // A period whose chapters are separate lives has no order to follow from one chapter into the next.
    const apart = !!eraIndex.overview?.past?.apart;
    if (from) {
        listed.add(from.uid);
        // A recap the bot named has no place in the order, so nothing follows it. A story that has left the
        // chapter of the last scene named (see stalledAt) carries on where the chapter it has moved to begins.
        // A side story goes on to its own end, and then back to where the period stood.
        const side = sideStand(eraIndex, from, progress);
        const at = side ? side.at : eraIndex.ordered.indexOf(from);
        // In an event on several fronts the story goes on where the player is: with the scenes of the fronts whose people are
        // there, from the stage the event has reached, and not with the front of the scene that was named last.
        // (Unless the story has gone on to a chapter in which the event has no scenes.)
        const inBattle = battle && from === lastNamed && battle.all.has(from.code) && !isSide(from) && (!moved || [...battle.all.keys()].some(code => eraIndex.byCode.get(code)?.chapter === moved));
        // What was left of a chapter the story has gone away from is not offered any more: instead, where the chapters after
        // it begin. Straight after a scene the beat that follows it may still be the next day's, so it stays; and as long as
        // no night has passed the story may yet come back, so the scene of the chapter that fits best stays.
        // (Nor, after a night, what the book has for the rest of the same day.)
        const end = !away || side || at < 0 ? 0 : away.minutes >= LEFT_MINUTES ? dayEnd(era, from) : from.chapter * 100 + 99;
        const ahead = eraIndex.ordered.slice(at + 1).filter(d => spot(d) > end);
        const starts = !away || inBattle || side ? null : ahead.filter((doc, i) => doc.chapter >= onto && doc.chapter !== ahead[i - 1]?.chapter && !ahead.some(d => d.chapter === doc.chapter && played.has(d.uid)));
        const rest = starts ? eraIndex.ordered.slice(at + 1).filter(d => d.chapter === from.chapter && !played.has(d.uid) && !isGone(d)) : [];
        const night = !!starts && away.minutes >= LEFT_MINUTES && (starts.length > 0 || !!ending?.scenes.length), over = night && !away.skipped;
        // Days have passed: a scene of the same chapter that is set as long after the others comes next.
        const days = away ? Math.round(away.minutes / 1440) : 0;
        const later = days ? backIn(rest, from, days) : null;
        if (later) thatDay = d => d.chapter === from.chapter && d.position >= later.position && d.day === later.day;
        const kept = later ? [later, ...rest.filter(d => d !== later && thatDay(d)).sort((a, b) => fit(b) - fit(a)).slice(0, 1)] : !starts || over ? [] : (away.skipped ? rest : rest.slice(0, LEFT_NEAR).sort((a, b) => fit(b) - fit(a))).slice(0, 1);
        // Where its matches say it has gone to (see stalledAt) comes with the chapter in between, if there is one.
        const on = moved && from === lastNamed;
        const chapterOf = n => eraIndex.ordered.filter(d => d.chapter === n);
        const there = on ? comeIn(chapterOf(moved), days, bestUnplayed(era, scored, progress).map(x => x.doc)) : [];
        // In a calm stretch, on the same day, a chapter further on matches mostly because the same people stand in it. Then what comes
        // next here and where the following chapter begins stay on offer beside it: the class was still to have its bath at the camp.
        const onward = on && !away && !cfg.inFight && !isPastPeriod(era) ? eraIndex.ordered.slice(at + 1).filter(d => d.chapter < moved && !played.has(d.uid) && !isGone(d)) : [];
        const between = onward.find(d => d.chapter !== from.chapter && !chapterOf(d.chapter).some(x => played.has(x.uid)));
        const into = between ? [...onward.filter(d => d.chapter === from.chapter).slice(0, 1), between, ...there] : there;
        const after = starts && (starts.length || night || later) ? (on ? [...starts.filter(d => d.chapter < moved).slice(0, 1), ...into] : [...kept, ...starts.map((d, i) => (i || later ? d : comeIn(ahead.filter(x => x.chapter === d.chapter), days)[0])), ...(starts.length ? [] : ahead)])
            : inBattle ? [...battle.next.map(code => eraIndex.byCode.get(code)).filter(Boolean), ...eraIndex.ordered.slice(Math.max(...[...battle.all.keys()].map(code => eraIndex.ordered.indexOf(eraIndex.byCode.get(code)))) + 1)]
            : on ? into
            // (What the main story had left of that day is not waiting once the arc is over.)
            : side ? [...(!away ? side.rest : away.skipped ? side.rest.slice(0, 1) : [backIn(side.rest, from, days)].filter(Boolean)), ...eraIndex.ordered.slice(at + 1).filter(d => !(away && !away.skipped && ending?.over?.kind === 'over') || spot(d) > dayEnd(era, eraIndex.ordered[at]))]
            : at < 0 ? [] : eraIndex.ordered.slice(at + 1);
        // A scene whose title needs somebody who is dead in this story comes only after the others, as long as canon has them alive by then.
        const last = [], tests = new Map(), placeOf = new Map(cfg.dead?.length ? eraIndex.ordered.map((d, i) => [d.code, i]) : []);
        const acts = doc => {
            if (!cfg.dead?.length) return false;
            const place = placeOf.get(doc.code) ?? -1, names = deadBeforeCanon(cfg.dead, era, code => placeOf.has(code) && placeOf.get(code) < place), key = names.join('|');
            if (!tests.has(key)) tests.set(key, needsDead(names));
            return tests.get(key)(doc.title);
        };
        for (const doc of after) {
            if (next.length >= Math.max(0, cfg.menuNext)) break;
            if (played.has(doc.uid) || listed.has(doc.uid) || isGone(doc) || (apart && doc.chapter !== from.chapter)) continue;
            if (acts(doc)) { last.push(doc); continue; }
            next.push(doc);
            listed.add(doc.uid);
        }
        for (const doc of last) {
            if (next.length >= Math.max(0, cfg.menuNext)) break;
            if (listed.has(doc.uid)) continue;
            next.push(doc);
            listed.add(doc.uid);
        }
    }
    // Without a scene to carry on from there is room for more candidates.
    const room = Math.max(0, cfg.menuOthers) + (from ? 0 : Math.max(0, cfg.menuNext));
    const others = [];
    // A side story the player asks for comes first. One that is only near its place comes on top of the matches.
    for (const { doc, asked } of sides) {
        if (listed.has(doc.uid)) continue;
        if (asked) others.push(doc);
        listed.add(doc.uid);
    }
    let backs = 0;
    // A scene whose title names somebody who is dead in this story comes only where there is still room.
    const dead = cfg.dead?.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${cfg.dead.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`, 'u') : null, late = [];
    // The chapter the story has gone away from is not offered any more, but for the scene of it that stands among the next ones.
    const leftBy = from && away && !cfg.inFight && !isSide(from) ? from.chapter : null;
    for (const s of scored) {
        if (others.length >= room) break;
        // A recap is reference for after the event, not a scene to play.
        if (s.isNeighbour || s.doc.recap || listed.has(s.doc.uid) || played.has(s.doc.uid) || isGone(s.doc)) continue;
        // A candidate has to share at least a name with the conversation, or most of the HUD's own line.
        if (s.names < 1 && s.line < 0.5) continue;
        if (s.doc.chapter === leftBy && !thatDay(s.doc)) continue;
        if (dead?.test(s.doc.title)) { late.push(s.doc); continue; }
        // What the story has gone past takes no room from what may come, but for a scene or two it may have stepped over.
        const back = gone(s.doc);
        if (back && (back > BACK_FAR || backs >= (back <= BACK_CLOSE ? 2 : 1))) continue;
        if (back) backs++;
        others.push(s.doc);
        listed.add(s.doc.uid);
    }
    for (const doc of late.filter(doc => !gone(doc)).slice(0, Math.max(0, room - others.length))) {
        others.push(doc);
        listed.add(doc.uid);
    }
    for (const { doc, asked, mine } of sides) if (!asked && !mine && !others.includes(doc)) others.push(doc);
    others.unshift(...sides.filter(x => x.mine && !others.includes(x.doc)).map(x => x.doc));
    // A fresh era with nothing to go on: offer where it begins.
    // The years long before the story are mostly chosen in the player's first message, whose names fit half of their
    // scenes: there the beginning is offered as well, that of the life in question where the chapters are lives.
    const fresh = isPastPeriod(era) && !from;
    const inLine = eraIndex.ordered.filter(doc => !played.has(doc.uid) && !isGone(doc));
    const opening = from || (others.length && !fresh) ? []
        : apart ? inLine.filter((doc, i) => doc.chapter !== inLine[i - 1]?.chapter && (!others.length || doc.chapter === others[0].chapter))
            : inLine.slice(0, others.length ? 1 : 3);
    for (const doc of opening) if (others.includes(doc)) others.splice(others.indexOf(doc), 1);
    // The line of what has been played names the most recent ones and counts the rest.
    const shown = playedDocs.slice(-PLAYED_SHOWN);
    // What the player's words point to may lie well past where the story stands. It is offered all the same: that is how a
    // story moves on by more than a chapter. But the bot is told so.
    // Without any scene named so far, the best match shows about where the story stands.
    const best = current || lastNamed ? null : others.find(doc => !isSide(doc));
    const reach = progress && !moved ? Math.max(limit, best ? best.chapter + 1 : 0) : Infinity;
    // Within an event the stage tells what is still to come, and not the number of the chapter.
    const later = doc => (isSide(doc) ? false : battle?.all.has(doc.code) ? battle.all.get(doc.code) > Math.max(battle.step, battle.lead?.get(doc.code) ?? 0) + battle.near : battle?.beyond?.has(doc.code) ? true : doc.chapter > reach);
    const menu = {
        stages: battle?.ask, era, apart, current: current && brief(current), next: next.map(brief), opening: opening.map(brief), others: others.map(doc => ({ ...brief(doc), ...(later(doc) ? { later: true } : {}) })),
        passed: from ? (behind?.events ?? []).filter(e => e.all.has(from.code)).map(e => e.text) : [],
        left: from && away && !(battle?.all.has(from.code)) && (away.skipped || away.minutes < LEFT_MINUTES || !next.some(d => d.chapter === from.chapter)) ? { ...away, chapter: from.chapter, title: from.chapterTitle, rest: (isSide(from) ? eraIndex.sides : eraIndex.ordered).some(d => d.chapter === from.chapter && d.position > from.position), listed: next.filter(d => d.chapter === from.chapter).length } : null,
        lastNamed: lastNamed && brief(lastNamed), played: shown.map(brief), playedEarlier: playedDocs.length - shown.length,
        ending: ending && { era: ending.era, title: ending.title, atLast: ending.atLast, last: brief(ending.last), scenes: ending.scenes.map(x => ({ doc: brief(x.doc), opening: x.opening })), skip: ending.skip ?? null, chain: ending.chain ?? [], by: ending.by ?? null, passed: ending.passed ?? [], byMatch: !!ending.byMatch, over: ending.over ?? null },
    };
    return { ...menu, text: formatMenu(menu) };
}

// ---------------------------------------------------------------------------------------------------------------
// The years long before the story
// ---------------------------------------------------------------------------------------------------------------

/** What a player writes who wants to play years long gone, or a scene from them. */
const RE_EARLY_YEARS = new RegExp([
    String.raw`\b(?:childhood|boyhood|girlhood|infancy|flash-?backs?|back ?stor(?:y|ies)|origin(?:s| story)?|birth|born|orphans?|prequel|pre-?u\.?\s?a\b)`,
    String.raw`\b(?:years?|decades?|generations?|centur(?:y|ies)|long) (?:ago|before|earlier|prior)\b`,
    String.raw`\b(?:as|was|were|is|am|when|still|just) (?:\w+ ){0,3}(?:child(?:ren)?|kids?|boys?|girls?|infants?|bab(?:y|ies)|toddler|teen(?:ager)?|little|young)\b`,
    String.raw`\b(?:child|kid|young|younger|little|baby|toddler|teen(?:age)?)\s+(?=[A-Z])`,
    String.raw`\b(?:early|first|younger|earliest) (?:years|days|life|lives)\b|\bdawn of quirks\b|\b(?:\d|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen)[- ]years?[- ]old\b`,
].join('|'), 'i');
/** The ones that ask for a scene from the past out loud. In the main story nothing less brings the list up. */
const RE_FLASHBACK = /\b(?:flash-?backs?|childhood|back ?stor(?:y|ies)|pre-?u\.?\s?a\b)|\b(?:years?|decades?|generations?|centuries) (?:ago|before|earlier)\b/i;

/** What a player writes when the past breaks into the present, said outright: a flashback, being small again. */
const RE_RELIVED = new RegExp([
    String.raw`\bflash-?backs?\b|\bptsd\b|\breliv(?:e|es|ed|ing)\b|\bflash(?:es)? of (?:the |a |my |his |her |their )?(?:past|memor|childhood)`,
    String.raw`\bi(?:'m| am) (?:not|no longer) (?:really |even )?(?:here|in the present)\b(?! (?:to|for|because))|\b(?:small|little|young|a (?:child|kid|boy|girl)|(?:\d|five|six|seven|eight|nine|ten|eleven|twelve|thirteen)(?: years old)?) again\b`,
    String.raw`\b(?:back|dragged|thrown|pulled|transported) (?:back )?(?:in|into|to) (?:that|the) (?:night|day|room|house|past|memory)\b`,
].join('|'), 'i');
/** The weaker signs, which come up in talk about yesterday just as well. */
const RE_REMEMBERED = new RegExp([
    String.raw`\bmemor(?:y|ies)\b|\bremember(?:s|ed|ing)?\b|\brecall(?:s|ed|ing)?\b|\bnightmares?\b|\bdream(?:s|ed|t|ing)?\b|\bback then\b|\bhaunt(?:s|ed|ing)?\b|\btrauma`,
    String.raw`\b(?:years?|decades?) ago\b|\bchildhood\b|\bwhen (?:i|he|she|they|we) (?:was|were) (?:still |just |only )?(?:a |little|small|young|\d)|\bthe past\b|\bcan still (?:hear|see|feel|smell|taste)\b`,
].join('|'), 'i');
/** The end of a flashback, in the card's own words or in the story's. One that "stops me cold" or "breaks over me" is only starting. */
const RE_FLASHBACK_OVER = /\b(?:return(?:s|ing)? from|back from|out of|exit|end(?: of)?|leave|stop)(?: the| this| my)? flash-?back\b|\bflash-?back (?:is over|is done|ends|ended|fades|faded|(?:stops|stopped|breaks off|broke off)(?=\s*(?:[.,;:!?*)\n]|$|and\b)))|\bback (?:to|in|into) the present\b/i;
/** Someone small, or their family: with one of these the memory is most likely one of those years. */
const RE_FAMILY = /\b(?:small|little|family|child(?:hood|ren)?|kids?|bab(?:y|ies)|boy|girl|young(?:er)?|years ago|mothers?|mom(?:my)?|mum|mama|fathers?|dad(?:dy)?|papa|parents?|brothers?|sisters?|master|grand(?:pa|ma|father|mother))\b/i;
/**
 * What it takes for a scene to be the one that is remembered: words of its own that the message uses too, names of
 * those who are there anyway left out. Only telling words count ("sparrow" weighs 7, "kettle" 8; "look" and "hand"
 * weigh 2 and say nothing), and the weights have to add up: to less when the player says outright that the past comes
 * back or speaks of family and childhood. The usual match by wording is no measure here: a nice smile at Toga in a
 * nice dream scores higher than most real memories. Measured on 4,337 real messages and on written ones.
 */
const MEMORY_TELLING = 2.5;
const MEMORY_WORDS = 3;
const MEMORY_WEIGHT = 12;
const MEMORY_WEIGHT_WEAK = 18;
/** The same for a flashback that is asked for by that name, which is often done in a few words. */
const FLASHBACK_WORDS = 2;
const FLASHBACK_WEIGHT = 7.5;
const RE_BY_NAME = /\bflash-?backs?\b|\bptsd\b|\breliv(?:e|es|ed|ing)\b/i;
/** Words that count as one when a memory is looked up: what the player calls "mom" is "mother" in the book. */
const SAME_WORD = new Map(['mother mom mommy mum mama', 'father dad daddy papa', 'brother bro', 'sister sis', 'baby infant newborn', 'find found', 'shoot shot shooting', 'take took taken taking',
    'die died dies dying death dead', 'kill killed killing murder murdered', 'freeze froze frozen', 'fall fell fallen', 'wake woke woken', 'leave left', 'steal stole stolen', 'give gave given', 'drown drowned drowning', 'hit struck slapped slap']
    .flatMap(line => { const all = [...new Set(tokenize(line))]; return all.map(w => [w, all]); }));
/** What a word counts at most that only the list of other words has: it may be missing from the rest of the book by chance. */
const CUE_WEIGHT = 5;
/** What a word counts more when that list has it: those words say what the scene is about. */
const CUE_BONUS = 1;
/** How much of a long message is read before and after the sign that something is remembered: more of it for a flashback. */
const MEMORY_WINDOW = [300, 700];
const MEMORY_WINDOW_WEAK = [150, 350];

/**
 * The scene from the years long before the story that the player's message goes back to, for a moment that stays in
 * the present: a burst of fire at the Sports Festival, and Dabi is in his mother's room again. The period of the
 * story does not change and nobody turns into a child; the one scene comes along as a memory.
 *
 * It takes a sign that something is remembered, someone those years are about (in the scene or named), and a scene
 * the message really describes. A memory goes on in the next message without the sign being repeated.
 * @param {ReturnType<typeof buildIndex>} index
 * @param {string|null} era
 * @param {ReturnType<typeof readState>} state
 * @param {string} [before] The player's message before this one
 * @returns {{doc: object, score: number, words: string[]}|null} The scene, and the telling words it shares with the message
 */
export function memoryScene(index, era, state, before = '') {
    const said = straight(state.userText);
    if (!said.trim() || !era || !index.eras.has(era) || isPastPeriod(era) || RE_FLASHBACK_OVER.test(said)) return null;
    const sign = RE_RELIVED.exec(said) ?? RE_REMEMBERED.exec(said);
    const earlier = straight(before);
    if (!sign && !(RE_RELIVED.test(earlier) && !RE_FLASHBACK_OVER.test(earlier))) return null;
    const around = `${state.cast.join(', ')}\n${said}`;
    const at = sign?.index ?? 0;
    const [back, on] = RE_RELIVED.test(said) || !sign ? MEMORY_WINDOW : MEMORY_WINDOW_WEAK;
    const read = said.slice(Math.max(0, at - back), at + on);
    const words = new Set(tokenize(read));
    for (const name of tokenize(state.cast.join(', '))) words.delete(name);
    let best = null;
    for (const past of index.eraOrder.filter(isPastPeriod)) {
        const eraIndex = index.eras.get(past);
        const about = eraIndex?.overview?.past;
        if (!about || !saysAny(around, [...(about.who ?? []), ...(about.then ?? [])]).length) continue;
        // Where every chapter is the life of someone else, it has to be a life of someone who is there or named, and
        // the name alone is no sign of a memory.
        const theirs = about.lives ? new Set(Object.keys(about.lives).filter(c => saysAny(around, about.lives[c]).length).map(Number)) : null;
        const names = new Set(about.lives ? tokenize(Object.values(about.lives).flat().join(', ')) : []);
        for (const doc of eraIndex.docs) {
            if (doc.kind === 'overview' || (theirs && !theirs.has(doc.chapter))) continue;
            // The form of each word that the scene has, its own text first; two words for one thing count once.
            const own = doc.own ?? doc.tf;
            const formOf = w => { const forms = SAME_WORD.get(w) ?? [w]; return forms.find(f => own.has(f)) ?? forms.find(f => doc.cues?.has(f)); };
            const shared = [...new Set([...words].filter(w => !names.has(w)).map(formOf).filter(Boolean))];
            const rarity = w => (own.has(w) ? eraIndex.rarity(w) : Math.min(CUE_WEIGHT, eraIndex.rarity(w)));
            const weigh = list => list.reduce((sum, w) => sum + rarity(w) + (doc.cues?.has(w) ? CUE_BONUS : 0), 0);
            // Every shared word helps to choose between the scenes; whether it is a memory at all is up to the telling ones.
            const all = weigh(shared);
            const telling = shared.filter(w => rarity(w) >= MEMORY_TELLING || doc.cues?.has(w));
            if (!best || all > best.all) best = { doc, all, score: weigh(telling), words: telling };
        }
    }
    const sure = RE_RELIVED.test(said) || !sign || RE_FAMILY.test(read);
    const byName = RE_BY_NAME.test(said);
    return best && best.words.length >= (byName ? FLASHBACK_WORDS : MEMORY_WORDS) && best.score >= (byName ? FLASHBACK_WEIGHT : sure ? MEMORY_WEIGHT : MEMORY_WEIGHT_WEAK) ? best : null;
}

/**
 * The messages as they stood before a flashback, for the reply that ends it. The bot's last reply still carries the
 * code, the cast and the states of the past, and the reply to come is set in the present again.
 * @param {{mes: string, is_user: boolean}[]} messages
 * @returns {{mes: string, is_user: boolean}[]|null} null when no flashback is being left
 */
export function afterFlashback(messages) {
    const last = messages?.[messages.length - 1];
    if (!last?.is_user || !RE_FLASHBACK_OVER.test(straight(last.mes))) return null;
    const eraOf = m => (m.is_user ? null : readState([m]).era);
    let left = false;
    for (let i = messages.length - 2; i >= 0; i--) {
        const era = eraOf(messages[i]);
        if (!era) continue;
        if (!era.startsWith('MHA-VIG-FB-')) return left ? [...messages.slice(0, i + 1), last] : null;
        left = true;
    }
    return null;
}

/** For so many of the bot's replies the code of a passing moment is remembered. */
const MOMENT_KEPT = 4;

/**
 * The state codes the bot gave earlier in this period to people its latest comment says nothing about, the newest first.
 * It is told to write a code for everyone, and leaves out those who are somewhere else at the moment: when they come
 * back they are still what they were.
 * @param {{mes: string, is_user: boolean}[]} messages The chat, oldest first
 * @param {string|null} era The period the story stands in
 * @returns {{names: string[], code: string}[]}
 */
export function earlierCodes(messages, era) {
    const out = [], have = new Set();
    let replies = 0;
    if (!era) return out;
    for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i].is_user) continue;
        replies++;
        if (!/MHA_CURRENT/.test(messages[i].mes ?? '')) continue;
        const comment = parseCurrent(plainLetters(messages[i].mes));
        if (!comment) continue;
        if (comment.era !== era) break;
        for (const a of codesIn(comment.body)) {
            const keys = a.names.map(n => n.toLowerCase());
            // A letter behind the number is a passing moment ("badly wounded after her escape"): it is over before long.
            if (!keys.some(k => have.has(k)) && (replies <= MOMENT_KEPT || !/\d[A-Z]+$/.test(a.code))) out.push(a);
            for (const k of keys) have.add(k);
        }
    }
    return out;
}

/** The states a comment assigns, "Izuku Midoriya=S03" or "Chizome Akaguro / Stain=SN07". The card asks for semicolons between them; in practice the bot also uses commas, and some write them behind the Cast. */
const codesKept = kept(readCodes), codesIn = body => codesKept(body).map(x => ({ ...x, names: [...x.names] }));
function readCodes(body) {
    const out = [], text = standard(body), cast = castField(text);
    for (const part of (cast ? `${text.slice(0, cast.from)};${text.slice(cast.to)}` : text).split(/[;,|]/)) {
        if (/^\s*Scene\s*[=:]/i.test(part)) continue;
        const m = /^\s*([^=]{2,80}?)\s*=\s*[("']*\s*([A-Z]{1,4}\d{2}[A-Z]{0,5})\b/.exec(part);
        if (m) out.push({ names: m[1].split('/').map(x => x.trim()).filter(Boolean), code: m[2] });
    }
    return out;
}

/** The greeting and one reply that only talks about the setup: up to here a chat counts as just beginning. */
const GUESS_REPLIES = 2;

/** The patterns of saysAny, which are the same thousands with every message. */
const sayers = new Map();
const sayer = (term, flags) => {
    const key = `${flags} ${term}`;
    let is = sayers.get(key);
    if (!is) {
        if (sayers.size > 20000) sayers.clear();
        const word = plainLetters(term);
        sayers.set(key, is = { word: flags.includes('i') ? word.toLowerCase() : word, re: new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, flags) });
    }
    return is;
};
/** Which of these terms a text has as words of their own. Most are not in it at all, and that is quicker to see. */
const saysAny = (text, terms, flags = 'iu') => {
    const t = String(text ?? ''), low = flags.includes('i') ? t.toLowerCase() : t;
    return (terms ?? []).filter(term => { const is = sayer(term, flags); return low.includes(is.word) && is.re.test(t); });
};
/**
 * Names of those years that are also a word or an everyday name: "I have died twice", "Mina is my sister". One of them
 * alone does not make a chat with no other sign of this world a story of it.
 */
const EVERYDAY_NAMES = new Set(['Twice', 'Stain', 'Overhaul', 'Hawks', 'Toga', 'Bruce', 'Mina', 'Jin', 'Rei', 'Hana', 'Nana', 'Nao', 'Banjo', 'Lariat', 'Kotaro', 'Manami', 'Tensei', 'Natsuo', 'Fuyumi', 'Tamaki']);

/**
 * The periods from long before the story that the moment may belong to. Nothing else tells the bot that All For One's
 * childhood, for one, has a code of its own: it stays on MHA-00, and none of those years can load.
 *
 * Before the main story starts it is enough that the player speaks of early years and of someone they are about, that
 * the bot has put a person in a state from those years, or that someone is there who lived only then. Later on the
 * player has to ask for the past: people talk about their childhood all the time.
 * @param {ReturnType<typeof buildIndex>} index
 * @param {string|null} era
 * @param {ReturnType<typeof readState>} state
 * @param {number} [replies] How many replies of the bot the whole chat has, the greeting included
 * @param {ReturnType<typeof memoryScene>} [memory] The scene of those years that goes out with this reply as a memory
 * @returns {{periods: {era: string, title: string, when: string}[], guess: string|null, sure: boolean, text: string}|null}
 *   `sure`: the message names someone who can only be of this world, or two people of those years.
 *   `guess`: the one period the player's message describes, for a story that is only beginning and has none yet. A
 *   story under way whose replies carry no HUD may well speak of a childhood; it is not moved there.
 */
export function earlierYears(index, era, state, replies = 0, memory = null) {
    const all = index.eraOrder.filter(e => isPastPeriod(e) && index.eras.get(e)?.overview?.past).map(e => index.eras.get(e).overview);
    if (!all.length) return null;
    const said = straight(state.userText);
    if (RE_FLASHBACK_OVER.test(said)) return null;
    const early = !era || !index.eras.has(era) || era === 'MHA-00' || era.startsWith('MHA-VIG');
    const inPast = isPastPeriod(era);
    const asked = (early ? RE_EARLY_YEARS : RE_FLASHBACK).test(said);
    const cast = state.cast.join(', ');
    const codes = new Set(state.assignments.map(a => a.code));
    const rated = [];
    for (const doc of all) {
        if (doc.era === era) continue;
        const { who = [], then = [], words = [], codes: own = [] } = doc.past;
        const named = saysAny(said, [...who, ...then]);
        const signs = saysAny(said, words);
        const lived = early && (saysAny(cast, then).length > 0 || own.some(c => codes.has(c)));
        // Someone who lives through several of these periods is told of the others while in one of them.
        const same = inPast && saysAny(cast, who).length > 0;
        if (!(asked && named.length) && !lived && !same && doc.era !== memory?.doc.era) continue;
        rated.push({ doc, score: named.length + signs.length * 2 + (saysAny(said, then).length ? 2 : 0) });
    }
    if (!rated.length) return null;
    const best = [...rated].sort((a, b) => b.score - a.score);
    const guess = !era && replies <= GUESS_REPLIES && asked && best[0].score > (best[1]?.score ?? 0) && saysAny(said, [...(best[0].doc.past.who ?? []), ...(best[0].doc.past.then ?? [])]).length ? best[0].doc.era : null;
    const written = guess ? saysAny(said, [...(best[0].doc.past.who ?? []), ...(best[0].doc.past.then ?? [])], 'u').filter(n => n !== 'Demon Lord') : [];
    const sure = written.some(n => !EVERYDAY_NAMES.has(n)) || new Set(written).size > 1;
    const periods = rated.map(({ doc }) => ({ era: doc.era, title: doc.title, when: doc.past.when ?? '' }));
    const now = era && index.eras.has(era) ? era : null;
    const text = [
        '[Years long before the story have periods of their own in the lorebook. This is routing data for you, not story text: never show or mention it.',
        ...periods.map(p => `${p.era} ${p.title}${p.when ? `: ${p.when}` : ''}`),
        ...(memory && now ? [`The player's message goes back to ${memory.doc.era} ${memory.doc.code} "${memory.doc.title}". That scene is in the lorebook for this reply, marked as a memory. If it only comes back to someone for a moment, write it as a memory inside the present scene: keep ${now} and everyone's present states, and leave people who are only in the memory out of Cast. If the reply is set there instead, its scene is ${memory.doc.code}.`] : []),
        `When the scene is set in one of these times, whether the story is played there or goes back there for a flashback, write that code${now ? ` in place of ${now}` : ''} in the HUD's Scene line and in the MHA_CURRENT comment in that same reply.${now ? ` Otherwise keep ${now}.` : ''}]`,
    ].join('\n');
    return { periods, guess, sure, text };
}

/** How far the story has got when an event the bot never named to its end is over by the story's clock. */
function withPassed(progress, codes) {
    const at = code => { const [c, p] = String(code ?? '').split('.').map(Number); return c < SIDE_FROM ? c * 100 + p : -1; };
    const last = [...codes, progress.furthest].filter(Boolean).sort((a, b) => at(b) - at(a))[0];
    if (at(last) <= at(progress.furthest)) return progress;
    const { arc } = progress;
    return { ...progress, cleared: true, furthest: last, chapter: Math.max(Number(progress.chapter) || 0, Number(last.split('.')[0])), arc: !arc || arc.back || at(last) <= arc.at ? arc : { ...arc, furthest: last, at: at(last), named: Math.max(1, arc.named) } };
}

/**
 * Chooses which story entries should be active for this turn.
 * @param {ReturnType<typeof buildIndex>} index
 * @param {ReturnType<typeof readState>} state
 * @param {Partial<typeof DEFAULT_SETTINGS>} [settings]
 * @param {{eraOverride?: string|null, pins?: number[], branches?: string[], progress?: ReturnType<typeof readProgress>, behind?: object|null, battle?: object|null, fight?: object|null, waiting?: object[], before?: {messages: object[], clean?: Function}|null}} [prefs]
 *   Per-chat choices, and how far the bot has taken the story in this era (see readProgress); `waiting` are the timetables of the
 *   events that have not begun
 */
export function select(index, state, settings = {}, prefs = {}) {
    // The battle under way. With the other fronts switched off the menu takes no order from it, but it is a battle all the same: no
    // front of it lies behind another, and the story does not move on out of the middle of it.
    const battle = prefs.battle ?? null, fight = battle ?? prefs.fight ?? null;
    const behind = prefs.behind?.codes?.size ? prefs.behind : null;
    if (behind?.done.size && prefs.progress) prefs = { ...prefs, progress: withPassed(prefs.progress, behind.done) };
    // Gone back to an arc played before: where in it the story stands is open until the bot names a scene, and not where it once ended.
    if (prefs.progress?.arc?.returned) prefs = { ...prefs, progress: { ...prefs.progress, chapter: 0, code: null, named: 0, furthest: null, latest: null, played: [] } };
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
    if (era?.startsWith('MHA-VIG') && !isPastPeriod(era)) for (const doc of index.special.routing) pick(doc, 'Vigilantes continuity');

    // Scenes
    // The scene the bot named in its routing comment. It is loaded as it stands; wording decides the rest.
    const choice = cfg.sceneMenu ? resolveChoice(eraIndex, state.scene, era) : { status: 'off' };
    // When the bot has just called the scene original, only a very clear wording match still gets in. Not when the
    // story has left the chapter it was following (see stalledAt): the scenes of the chapter it is in now are what
    // it needs, and the matches at the usual sensitivity are what tell which chapter that is.
    // The side story the scene named last belongs to, if it does: its other scenes are found by wording as well then.
    const lastDoc = choice.status === 'chosen' ? choice.doc : eraIndex?.byCode.get(prefs.progress?.latest) ?? null;
    const side = cfg.sceneMenu && eraIndex ? sideStand(eraIndex, lastDoc, prefs.progress) : null;
    cfg.side = side?.chapter ?? 0;
    const calledOriginal = choice.status === 'none' && choice.age === 0;
    const mayStall = cfg.sceneMenu && cfg.moveOnStall && !!eraIndex && !!prefs.progress?.named && (prefs.progress.streak ?? 0) >= STALL_AFTER;
    // What the story was playing is over: a night has passed, or it has gone its own way for a while. A battle has a clock of
    // its own, and the years long before the story lie far apart anyway.
    const away = cfg.sceneMenu && cfg.moveOnStall && eraIndex && !isPastPeriod(era) && !battle && !comesBack(eraIndex, prefs.progress?.latest, state.userText) ? leftSince(prefs.progress, skipMinutes(state.userText, state.time, lastReply(state))) : null;
    const sides = cfg.sceneMenu && eraIndex ? sidesOnOffer(eraIndex, lastDoc, prefs.progress, String(state.userText ?? ''), prefs.companyFor, away, String(state.affiliation ?? ''), new Set(prefs.active ?? [...(prefs.branches ?? []), ...(state.branches ?? [])])) : [];
    cfg.sidesOpen = sides.map(x => x.doc);
    const usual = mayStall || !calledOriginal ? rankScenes(index, era, state, cfg) : null;
    // (Not when the player's words go back to the chapter the story has left.)
    const returns = !!eraIndex && !!prefs.progress?.latest && comesBack(eraIndex, prefs.progress.latest, state.userText);
    // (In a battle the rule below says where it can have gone: one part of the final war leads into the next.)
    const shut = chapter => !fight?.battle && inComingBattle(prefs.waiting, prefs.begun, chapter);
    const match = mayStall && !returns ? stalledAt(eraIndex, era, usual, prefs.progress, away, !!fight || isPastPeriod(era)) : 0, found = match && shut(match) ? 0 : match;
    // In the middle of a battle a chapter that has no part in it does not come next, however many of the same people it has.
    const agreed = found && fight && fight.step < Math.max(...fight.all.values()) - 1 && ![...fight.all.keys()].some(code => eraIndex.byCode.get(code)?.chapter === found) ? 0 : found;
    cfg.dead = isPastPeriod(era) ? [] : prefs.dead ?? [];
    cfg.inFight = !!fight;
    const stays = mayStall && !returns && !agreed && !fight && !isPastPeriod(era) ? movedBefore(index, era, eraIndex, prefs.before, prefs.progress, cfg, usual, shut) : 0;
    // A night later the chapter it had moved to is over too, and the story goes on from there.
    const night = !!away && away.minutes >= LEFT_MINUTES;
    const moved = agreed || (night ? 0 : stays), after = night && !agreed ? stays : 0;
    const strict = calledOriginal && !agreed;
    const gone = cfg.sceneMenu && cfg.playedScenes ? goneBy(eraIndex, era, prefs.progress, lastDoc, fight ? null : away, fight, `${state.userText ?? ''}
${state.beat ?? ''}`) : () => 0;
    const matchCfg = strict ? { ...cfg, sensitivity: 'strict' } : cfg;
    const matchLimits = strict ? SENSITIVITY.strict : limits;
    const scored = strict ? rankScenes(index, era, state, matchCfg) : usual;
    result.considered = scored.considered;

    const anchor = choice.status === 'chosen' && choice.age <= CHOICE_MAX_AGE && cfg.maxScenes > 0 ? choice.doc : null;
    const anchorScore = anchor ? (scored.find(x => x.doc === anchor)?.combined ?? 0) : 0;
    result.choice = { status: choice.status, raw: choice.raw ?? '', age: choice.age ?? 0, code: choice.doc?.code ?? null, title: choice.doc?.title ?? '', loaded: !!anchor, heldBack: 0, moved };

    // The bot's era label can lag or run ahead by one, so a neighbouring era's scene is allowed in,
    // but only when it clearly beats everything the labelled era has to offer.
    const bestInEra = scored.find(x => x.passes && !x.isNeighbour)?.combined ?? 0;
    // A recap of the era that follows tells what has not happened yet, however well its wording matches.
    const recapAhead = x => x.isNeighbour && x.doc.recap && compareEras(x.doc.era, era) > 0;
    // In a story of its own the player's newest message can point at a scene of the following era. That scene is
    // let in without having to beat this era's best, which the earlier conversation keeps high.
    const nextEra = eraIndex ? followingEra(index, era) : null;
    const ownStory = (prefs.progress?.streak ?? 0) >= GUARD_OWN_AFTER;
    // In the reply that opens another arc ("Next arc", "Set stage") the words around it still tell of the one just left.
    const opens = state.eraSource === 'your stage command' && !!state.fromEra && state.fromEra !== era;
    const pointed = cfg.leadOnMatch && cfg.sceneMenu && cfg.neighbourEras && cfg.maxScenes > 0 && nextEra && ownStory && !opens
        ? saidScene(index, era, nextEra, state, scored, cfg) : null;
    const isBehind = x => !!behind && x.doc.era === era && !x.viaLine && behind.codes.has(x.doc.code);
    let passing = scored.filter(x => x.passes && !recapAhead(x) && !isBehind(x) && (!x.isNeighbour || x === pointed || x.combined > bestInEra * NEIGHBOUR_MARGIN));
    // Nor does what the story has gone past, whatever its wording: at most one scene right behind it, or the one the HUD's own
    // scene line describes. The arc before is behind as well once this one has begun.
    const begun = cfg.sceneMenu && cfg.playedScenes && !!prefs.progress?.named && !!prefs.progress.here && prefs.progress.arc.named > 0 && !isPastPeriod(era);
    let backs = 0;
    passing = passing.filter(x => {
        // A front that has outrun its battle is not in the next one yet.
        if (fight?.beyond?.has(x.doc.code) && x.doc.era === era && !x.viaLine) return false;
        if (x.isNeighbour) return !opens && (!begun || compareEras(x.doc.era, era) > 0);
        // (Without a comment in the newest replies the scene named last is still the one in play.)
        const back = choice.status === 'chosen' && x.doc === choice.doc ? 0 : gone(x.doc);
        return !back || (x.viaLine && back !== Infinity) || (back <= BACK_CLOSE && ++backs <= 1);
    });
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
    // Chapters that are separate lives have no far end to hold back.
    const progress = cfg.sceneMenu && cfg.holdAhead && eraIndex && !eraIndex.overview?.past?.apart ? (prefs.progress ?? null) : null;
    if (progress) {
        const chapters = [...new Set(eraIndex.ordered.map(d => d.chapter))].sort((a, b) => a - b);
        // (A side story counts as the place in the period it comes after.)
        const named = Math.max(Number(progress.chapter) || 0, side ? eraIndex.ordered[side.at]?.chapter ?? 0 : anchor ? anchor.chapter : 0);
        // A story of its own names no scenes: the bot answers the menu with Scene=none reply after reply. It has
        // no place in the book's order to hold on to, and "only just begun" is wrong for it: it may have walked
        // into the period half-way through. After a few such replies in a row, in this period or the one before,
        // its place is taken from the scene of this period that matches the moment best.
        // The years long before the story are often entered in the middle, so there this holds from the first reply.
        const own = cfg.guardFromMatch && named === 0 && ((progress.streak ?? 0) >= GUARD_OWN_AFTER || isPastPeriod(era) || progress.arc?.returned)
            ? (passing.find(x => !x.isNeighbour && !x.doc.recap && !isSide(x.doc) && x.doc.era === era)?.doc.chapter ?? 0) : 0;
        // A chapter number the era does not have counts as the nearest one below it. Nothing named yet in this
        // era, and no place of its own, means the era has only just begun.
        // A story that has left the chapter it was following stands in the chapter it has moved to.
        const reached = chapters.filter(c => c <= Math.max(named, own, moved, after)).pop() ?? chapters[0] ?? 0;
        const limit = reached + Math.max(0, Math.round(Number(cfg.aheadChapters)) || 0) + (away && !moved ? away.days : 0);
        // A recap counts as the era's last chapter wherever the book files it, and the HUD line does not let it
        // through early.
        const chapterOf = doc => (doc.recap ? Math.max(doc.chapter, eraIndex.lastChapter) : doc.chapter);
        // A scene of the event under way that is due by its stage is not ahead, whatever chapter the book files it in.
        const isDue = doc => battle?.all.has(doc.code) && battle.all.get(doc.code) <= battle.step + 1;
        const tooFar = x => !x.isNeighbour && !isSide(x.doc) && (x.doc.recap || !x.viaLine) && x.doc.era === era && chapterOf(x.doc) > limit && !isDue(x.doc);
        result.progress = { chapter: reached, limit, named: named > 0, own: own > 0, heldBack: passing.filter(tooFar).length, ...(moved && reached === moved ? { moved: true } : {}) };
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
        pick(anchor, state.scene?.start ? 'named in your first message' : choice.age === 0 ? 'chosen by the bot' : 'chosen by the bot earlier');
        usedChars += anchor.chars;
        sceneCount++;
        // The beat that follows it in the chapter, so the story can move on without waiting a turn for its entry.
        const following = (isSide(anchor) ? eraIndex.sides : eraIndex.ordered).filter(d => d.chapter === anchor.chapter && d.position > anchor.position).slice(0, Math.max(0, cfg.chosenLookahead));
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
    // The scene the player's message points to goes in before the matches by wording, which could crowd it out.
    if (pointed && sceneCount < cfg.maxScenes && !chosen.has(pointed.doc.uid)) {
        usedChars += pointed.doc.chars;
        sceneCount++;
        pick(pointed.doc, 'matches your message (neighbouring era)', { score: pointed.combined, coverage: pointed.coverage, hits: pointed.hits.map(label) });
    }
    // So does a side story the player asks for by name: the reply that opens it needs its first scene.
    for (const { doc, byName } of sides) {
        if (!byName || sceneCount >= cfg.maxScenes || chosen.has(doc.uid)) continue;
        usedChars += doc.chars;
        sceneCount++;
        pick(doc, 'the side story you ask for');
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

    // Nothing fits yet: the scene the arc opens with, so that its first reply has more to go by than a title.
    if (opens && !sceneCount && cfg.sceneMenu && cfg.maxScenes > 0 && !prefs.progress?.named && eraIndex?.ordered.length && !isPastPeriod(era)) pick(eraIndex.ordered[0], 'the arc opens with it');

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
    // A time skip does the same from anywhere in the era, and adds the periods that follow with their months.
    const skip = cfg.sceneMenu && cfg.skipHint && eraIndex ? readSkip(state, era) : null;
    // So does a scene of the following era that matched the moment well enough to be loaded just above, in a
    // story of its own: one whose last replies named no scene of the book. A story that follows the book reaches
    // the era's last scenes and gets the ordinary lead there; on the real chats a match alone was followed by a
    // move to that era only four times in ten.
    const drift = !!cfg.leadOnMatch && !!nextEra && ownStory
        && [...chosen.values()].some(p => p.era === nextEra && /\(neighbouring era\)$/.test(p.reason));
    const first = pointed && chosen.has(pointed.doc.uid) ? pointed.doc : null;
    // Whether the story is through with its arc, also one that has not played its last scenes. Not while a battle is
    // fought, and not in a chat the player has fixed to one era.
    const done = cfg.sceneMenu && cfg.leadWhenOver && eraIndex && !normalizeEra(prefs.eraOverride) && !fight && !(side?.rest.length > 1 && !(away && !away.skipped)) ? arcOver(era, nextEra, eraIndex, prefs.progress ?? null, state) : null;
    const ending = cfg.sceneMenu && eraIndex ? eraEnding(index, era, eraIndex, choice, prefs.progress ?? null, state, cfg, skip, drift, first, side, away, done, prefs.sideFor) : null;
    result.menu = cfg.sceneMenu && eraIndex ? buildMenu(eraIndex, era, choice, scored, cfg, ending, prefs.progress ?? null, moved, sides, result.progress?.limit, behind, battle, away, gone, after) : null;

    result.nearMisses = scored.filter(x => !chosen.has(x.doc.uid)).slice(0, 4)
        .map(x => ({ uid: x.doc.uid, title: x.doc.title, era: x.doc.era, score: x.combined, coverage: x.coverage, hits: x.hits.map(label) }));

    // Divergence branches the player has switched on (or the bot has declared).
    // Where the what-ifs that hold have been worked out already (see whatif.js), those are the ones, and one of them
    // says nothing yet of the periods before its turning point.
    const activeBranches = new Set(prefs.active ?? [...(prefs.branches ?? []), ...(state.branches ?? [])]);
    const at = storyPeriod(era);
    for (const code of activeBranches) {
        if (prefs.active && (at ?? -1) < ((BY_ID.get(code) ?? ROUTE_NOTES.get(code))?.from ?? 0)) continue;
        for (const doc of index.branches.get(code) ?? []) {
            if (doc.kind === 'outcome' || !doc.applicableEras || (era && doc.applicableEras.includes(era))) pick(doc, `branch ${code}`);
        }
    }

    for (const uid of prefs.pins ?? []) pick(index.docs.get(Number(uid)), 'pinned');

    // Who knows what: the page on disclosures, cut to the secrets in play and to what this period has revealed.
    result.disclosure = null;
    const period = storyPeriod(era);
    const page = cfg.disclosures && period !== null && result.eraKnown ? index.special.reference.find(d => d.id === DISCLOSURE_ID && d.text) : null;
    const call = page ? disclosureCall(state) : null;
    if (call) {
        const cut = disclosureText(page.text, call.headings, period);
        if (cut.text) {
            pick(page, `who knows what (${call.signs.slice(0, 3).join(', ')})`, { chars: cut.text.length, text: cut.text, sections: cut.sections });
            result.disclosure = { sections: cut.sections, sentences: cut.sentences, hidden: cut.hidden };
        }
    }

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
        // A word that only the chapter has says where to look, and not which scene is meant.
        const titleTerms = new Set(tokenize(doc.title)), chapterTerms = new Set(tokenize(doc.chapterTitle));
        let overlap = 0;
        for (const t of wanted) overlap += titleTerms.has(t) ? 1 : chapterTerms.has(t) ? 0.5 : 0;
        if (!overlap) continue;
        out.push({ uid: doc.uid, era: doc.era, title: doc.title, chapterTitle: doc.chapterTitle, rank: overlap / Math.max(1, wanted.size) + (era && doc.era === era ? 0.5 : 0) });
    }
    return out.sort((a, b) => b.rank - a.rank).slice(0, limit);
}

/** What a prompt holds besides the pages, in tokens: the newest part of the chat (about its last fifteen messages), and a preset and a bot's card of usual length. */
const CHAT_NEEDS = 20000, PRESET_NEEDS = 4000, USUAL_CARD = 8000;
/** About so many characters of these pages, of a card or of a chat make a token. */
export const CHARS_PER_TOKEN = 4.2;

/**
 * What to tell a player whose context the pages of a scene fill so far that the bot's card and the newest part of the chat no
 * longer fit beside them. A long chat never fits whole, with or without these pages: that is nothing to warn about.
 * @param {object} x Sizes in tokens
 * @param {number} x.pages The pages of this scene
 * @param {number} x.room The context size less what is kept free for the reply
 * @param {() => number} [x.card] The bot's card and the persona: asked for only when it can make the difference
 * @param {number} [x.chat] The chat, as far as it is not hidden
 * @param {number} [x.limit] "People per turn" as it is set, 0 for everyone
 * @param {{result: {people?: {label: string, entries?: number[]}[], picks?: {person?: string, chars: number}[]}}[]} [x.characters] The decision's people
 * @returns {string} '' when everything fits
 */
export function roomWarning({ pages, room, card = () => USUAL_CARD, chat = Infinity, limit = 0, characters = [] }) {
    if (!(room > 0) || !(pages > 0)) return '';
    const least = PRESET_NEEDS + Math.min(chat, CHAT_NEEDS);
    if (pages + least + 5 * USUAL_CARD <= room) return '';
    const rest = least + (Number(card()) || USUAL_CARD), left = room - pages;
    if (rest <= left) return '';
    // So many people's pages would leave enough.
    const people = characters.flatMap(c => c.result.people ?? []).filter(p => p.entries?.length), labels = new Set(people.map(p => p.label));
    const theirs = characters.flatMap(c => c.result.picks ?? []).reduce((n, p) => n + (labels.has(p.person) ? p.chars : 0), 0) / CHARS_PER_TOKEN;
    const fit = people.length > 1 && theirs > 0 ? Math.floor((room - rest - (pages - theirs)) / (theirs / people.length)) : 0, most = Math.max(limit === 2 ? 1 : 2, fit);
    const say = n => (Math.round(n / 1000) * 1000).toLocaleString('en-US');
    return `The pages for this scene need about ${say(pages)} tokens. Your context size has room for about ${say(room)} once the space for the reply (the response length) is taken off, so ${left >= 1000 ? `only about ${say(left)} are left` : 'nothing is left'} for the bot's card and the chat. `
        + `Raise the context size if your model allows it, or lower the response length${limit === 1 || people.length < 2 ? '' : `, or set "People per turn" to ${most} (now ${limit || 'everyone'})`}.`;
}
