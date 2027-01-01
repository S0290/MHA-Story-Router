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
const ALIVE = String.raw`(?:${IS}(?:alive|living|spared|saved|rescued)\b(?!\s+(?:in(?!\s+(?:this|my|our)\b)|with|at(?!\s+the end\b)|by herself|alone))|${IS}(?:lives|lived)\b(?=\s*(?:[.,;!)]|$|instead|on\b|through|and (?:is|stays|remains|continues)|because|thanks|after))|${IS}surviv(?:ed|es|e|ing)\b(?!\s+(?:on|by|alone))|${IS}${NOT}\s+(?:actually\s+|really\s+)?(?:die[ds]?|dead|killed|be killed|get killed|murdered)\b|makes? it out\b|made it (?:out|through)\b|pulled through\b)`;
const SAVED = String.raw`(?:sav(?:e|ed|es|ing)|rescu(?:e|ed|es|ing)|spar(?:e|ed|es|ing)|reviv(?:e|ed|es|ing)|resurrect\w*|brought back|kept alive|keeps? alive)\s+(?:(?:Big Sis|both|her|him)\s+)?(?:[A-Z][\w.'’-]*(?:\s*,\s*|\s+and\s+|\s*&\s*)){0,4}`;
const NO_DEATH = who => String.raw`(?:prevent|avert|avoid|stop|undo|undid|cheat)\w*\s+(?:the\s+)?(?:death|murder|killing)s?\s+of\s+(?:${who})|(?:prevent|avert|avoid|stop)\w*\s+(?:${who})(?:['’]s)?\s+(?:death|murder|from (?:dying|being killed))|(?:${who})(?:['’]s)?\s+(?:death|murder)\s+(?:never|did ?n[o'’]?t|was (?:prevented|averted|avoided|stopped))`;
/** "Hawks never killed Twice": only of the one who does it in canon. That Dabi did not kill him is so in canon as well. */
const NOT_KILLED = by => String.raw`(?:${by})\s+(?:did ?n[o'’]?t|never|fail(?:s|ed) to)\s+(?:actually\s+)?(?:kill(?:ed)?|murder(?:ed)?)\s+`;
const FREE = String.raw`(?:${IS}(?:${NOT}\s+(?:been\s+|get\s+|got\s+)?(?:captured|caught|arrested|imprisoned|jailed|taken(?=\s*(?:[.,;)]|$)))|(?:avoid|evad|escap|dodg)(?:e|ed|es|ing)\s+(?:capture|arrest|the (?:raids?|heroes|police))|got away\b|gets away\b|(?:still\s+)?(?:free|at large)\b(?!\s+(?:to|from|of|time|spirit|will))))`;
const WHOLE = part => String.raw`(?:(?:still\s+|now\s+)?(?:has|have|had|keeps?|kept|retains?|retained)\s+(?:still\s+)?(?:both\s+(?:of\s+)?|all\s+(?:of\s+)?)?(?:(?:his|her|their)\s+)?(?:(?:left|right|real|own|original|two)\s+)*(?:${part})\b(?!\s+(?:blown|cut|torn|replaced|amputated|destroyed|missing|gone))|${NOT}\s+(?:lose|lost|loses)\s+(?:(?:his|her|their|an?|the|any|either)\s+)?(?:(?:left|right|own|lower)\s+)*(?:${part})\b|(?:both\s+)?(?:(?:his|her|their|the)\s+)?(?:(?:left|right)\s+)?(?:${part})\s+(?:is|are|was|were|stays?|remains?|being)?\s*(?:still\s+)?(?:intact|whole|fine|unharmed|unhurt|spared|saved|restored|healed|regrown|regrew|back)\b)`;
const HEALED = (who, part) => String.raw`(?:heal|restor|sav|regr[eo]w|reattach|fix|kept)\w*\s+(?:${who})['’]s\s+(?:\w+\s+){0,2}(?:${part})\b`;

/** "Izuku has his own Quirk, telekinesis" is a story in which he never had One For All; "has his own Quirk, One For All", "has his own Quirk again" and "has his Quirk" are about it. */
const A_QUIRK_OF_HIS_OWN = String.raw`(?!(?:now\s+)?(?:has|have|had)\s+(?:(?:his|her|their|a|the)\s+)?(?:(?:very|real)\s+)*own\s+Quirks?\b(?!\s+(?:back|again)\b)(?!\s*(?:[,(:–—-]\s*|and\s+|called\s+|named\s+)*(?:One For All|OFA)\b(?!\s+(?:never|not|went|goes|was|is)\b)))`;

/**
 * Every what-if the books are written for.
 *   from   the last period in which canon has not done it yet, or does it: what the switch changes shows from there on
 *   who    the names it is about, as a pattern; `says` what is said behind the name (or in the bot's note on them);
 *          `also` whole phrases; `later` what counts only in a note made after the turning point
 *   tell   what is true then, for the note to the bot
 *   war    it is decided in the final war, in this chapter of MHA-22
 *   dead   canon has the person dead from the turning point on; `by` who kills them there
 */
export const WHAT_IFS = Object.freeze([
    { id: 'TENSEI_WHOLE', from: 5, title: 'Tensei Iida is not crippled', name: 'Tensei Iida', tell: 'never crippled; still Ingenium, on duty as before', who: 'Tensei(?: Iida)?', says: `${WHOLE('legs?')}|(?:still\\s+)?(?:walks|can (?:still )?walk)|${IS}${NOT}\\s+(?:paraly[sz]ed|crippled|maimed)|(?:is\\s+)?still (?:Ingenium|a hero|an active hero)`, also: w => `(?:sav|rescu)\\w*\\s+(?:${w})\\s+from\\s+(?:Stain|the Hero Killer)` },
    { id: 'DABI_KNOWN', from: 5, title: 'The Todorokis know that Dabi is Toya', name: 'Dabi', tell: 'his family has known for a long time that he is Toya; the public has not', who: 'Dabi|Toya|Touya', says: `(?:['’]s\\s+)?(?:his\\s+)?(?:whole\\s+)?family (?:already\\s+)?(?:knows?|found out|has learn(?:ed|t))`, also: () => `(?:[Tt]he Todorokis?|(?:[Tt]he|whole|entire|Todoroki) family|Endeavor and (?:the|his) (?:family|kids|children))\\s+(?:already\\s+|all\\s+)?(?:knows?|knew|found out|has learn(?:ed|t)|learn(?:ed|t))\\s+(?:that\\s+)?(?:Dabi|Toya|Touya)\\b` },
    { id: 'STAIN_FREE', from: 6, title: 'Stain gets away in Hosu', name: 'Stain', tell: 'free; he was never arrested in Hosu', who: 'Stain|the Hero Killer|Chizome(?: Akaguro)?', says: FREE },
    { id: 'RAGDOLL_QUIRK', from: 8, title: 'Ragdoll keeps her Quirk', name: 'Ragdoll', tell: 'never carried off by the League; she still has Search', who: 'Ragdoll|Tomoko Shiretoko', says: `${WHOLE('Quirk|Search')}|${NOT}\\s+(?:been\\s+|get\\s+)?(?:kidnapped|abducted|captured|taken)` },
    { id: 'MAGNE_ALIVE', from: 11, title: 'Magne lives', name: 'Magne', tell: 'alive; she came away from the League\'s first meeting with Overhaul and is with the League', who: '(?:Big Sis )?Magne|Kenji Hikiishi|Hikiishi', by: 'Overhaul|(?:Kai )?Chisaki', says: ALIVE, dead: true, later: '(?:still |back )?(?:with|in) the League' },
    { id: 'COMPRESS_ARM', from: 11, title: 'Mr. Compress keeps his left arm', name: 'Mr. Compress', tell: 'still has both of his own arms; his Quirk works through either hand', who: '(?:Mr\\.? )?Compress|Atsuhiro(?: Sako)?|Sako', says: WHOLE('arms?|hands?'), also: w => HEALED(w, 'arms?'), later: '(?:both arms|(?:left )?arm (?:regrown|restored|healed|whole|intact)|unhurt|unharmed|unmaimed)' },
    { id: 'KUROGIRI_FREE', from: 11, title: 'Kurogiri is never caught', name: 'Kurogiri', tell: 'free and with the League; the heroes never caught him and do not know who he was', who: 'Kurogiri', says: FREE, later: '(?:still |back )?(?:free|with the League|at the League)' },
    { id: 'NIGHTEYE_ALIVE', from: 11, title: 'Sir Nighteye lives', name: 'Sir Nighteye', tell: 'alive; he came through the wounds from the raid on the Shie Hassaikai without his left arm, and heads his agency', who: '(?:Sir )?Nighteye|Mirai(?: Sasaki)?', by: 'Overhaul|(?:Kai )?Chisaki', says: ALIVE, dead: true },
    { id: 'MIRIO_QUIRK', from: 11, title: 'Mirio keeps his Quirk', name: 'Mirio Togata', tell: 'never lost Permeation', who: 'Mirio(?: Togata)?|Lemillion|Togata', says: WHOLE('Quirk|powers?|Permeation'), also: w => HEALED(w, 'Quirk|powers?'), later: '(?:Quirk|Permeation) (?:intact|never lost|not lost)' },
    { id: 'GENTLE_FREE', from: 13, title: 'Gentle and La Brava are let go', name: 'Gentle Criminal', tell: 'free, and La Brava with him; they were never arrested', who: 'Gentle(?: Criminal)?|Danjuro(?: Tobita)?|La Brava|Manami(?: Aiba)?', says: `${FREE}|(?:was|were|been)\\s+let go`, also: w => `let\\s+(?:${w})(?:\\s+and\\s+\\w+(?: \\w+)?)?\\s+(?:go|get away|escape)`, later: '(?:free|let go|at large)' },
    { id: 'CURIOUS_ALIVE', from: 16, title: 'Curious lives', name: 'Curious', tell: 'alive; Toga did not kill her at Deika', who: 'Curious|Chitose(?: Kizuki)?|Kizuki', by: '(?:Himiko )?Toga|Himiko', says: ALIVE, dead: true },
    { id: 'REDESTRO_LEGS', from: 16, title: 'Re-Destro keeps his legs', name: 'Re-Destro', tell: 'still has both of his own legs', who: 'Re-?Destro|Rikiya(?: Yotsubashi)?', says: WHOLE('legs?'), also: w => HEALED(w, 'legs?'), later: '(?:both legs|legs (?:regrown|restored|healed|whole|intact)|unhurt|unmaimed)' },
    { id: 'TWICE_ALIVE', from: 18, title: 'Twice lives', name: 'Twice', tell: 'alive; Hawks tried to kill him at Gunga and did not succeed', who: 'Twice|Jin(?: Bubaigawara)?|Bubaigawara', by: 'Hawks|Keigo(?: Takami)?|Takami', says: ALIVE, dead: true },
    { id: 'HAWKS_WINGS', from: 18, title: 'Hawks\'s wings are not burned', name: 'Hawks', tell: 'his wings were not burned at Gunga; he has all his feathers', who: 'Hawks|Keigo(?: Takami)?', says: WHOLE('wings?|feathers'), also: w => HEALED(w, 'wings?'), later: '(?:both wings|wings (?:regrown|restored|healed|whole|intact|full))' },
    { id: 'COMPRESS_FREE', from: 18, title: 'Mr. Compress gets away from Jaku', name: 'Mr. Compress', tell: 'free; he got away from Jaku with the League', who: '(?:Mr\\.? )?Compress|Atsuhiro(?: Sako)?|Sako', says: FREE, later: '(?:free|escaped|with the League|at the hideout)' },
    { id: 'PLF_FREE', from: 18, title: 'Re-Destro, Geten and Trumpet escape', name: 'Re-Destro', tell: 'free, with Geten and Trumpet; they were not caught at Gunga and lead what is left of the Front from hiding', who: 'Re-?Destro|Rikiya(?: Yotsubashi)?', says: FREE, needs: 2, later: '(?:free|escaped|in hiding|at large)' },
    { id: 'MACHIA_FREE', from: 18, title: 'Gigantomachia is not captured', name: 'Gigantomachia', tell: 'free, hidden in the mountains; he was not captured', who: '(?:Giganto)?[Mm]achia', says: FREE, later: '(?:free|escaped|awake|at large)' },
    { id: 'MIDNIGHT_ALIVE', from: 18, title: 'Midnight lives', name: 'Midnight', tell: 'alive; she was found badly wounded near Gunga and has recovered', who: 'Midnight|Nemuri(?: Kayama)?|Kayama', says: ALIVE, dead: true },
    { id: 'AIZAWA_WHOLE', from: 18, title: 'Aizawa keeps his leg and his eye', name: 'Shota Aizawa', tell: 'still has both legs and both eyes', who: 'Aizawa|Shota Aizawa|Eraser ?[Hh]ead', says: WHOLE('legs?|eyes?'), also: w => HEALED(w, 'legs?|eyes?'), later: '(?:unhurt|unharmed|both (?:legs|eyes))' },
    { id: 'MIRKO_WHOLE', from: 18, title: 'Mirko keeps her arms and legs', name: 'Mirko', tell: 'still has both arms and both legs of her own', who: 'Mirko|Rumi(?: Usagiyama)?|Usagiyama', says: WHOLE('arms?|legs?|limbs?'), also: w => HEALED(w, 'arms?|legs?|limbs?'), later: '(?:unhurt|unharmed|both (?:arms|legs)|all (?:her )?limbs)' },
    { id: 'TORINO_WHOLE', from: 18, title: 'Gran Torino is not crippled', name: 'Gran Torino', tell: 'was not run through at Jaku; he is on his feet', who: '(?:Gran )?Torino|Sorahiko(?: Torino)?', says: `${IS}${NOT}\\s+(?:wounded|crippled|injured|hurt|run through|impaled|bedridden)|(?:is|was|came (?:away|out))\\s+(?:unhurt|unharmed|on his feet)`, later: '(?:unhurt|unharmed|on his feet|came away unhurt)' },
    { id: 'STAR_ALIVE', from: 20, title: 'Star and Stripe lives', name: 'Star and Stripe', tell: 'alive; she came out of the fight with Shigaraki over the sea and reached Japan, and still has New Order', who: 'Star(?: and Stripe)?|Cathleen(?: Bate)?', by: '(?:Tomura )?Shigaraki|Tomura|All [Ff]or One|AFO', says: ALIVE, dead: true },
    { id: 'KUROGIRI_LIVES', from: 22, title: 'Kurogiri survives the final war', name: 'Kurogiri', tell: 'alive after the final war, in custody', who: 'Kurogiri', says: ALIVE, dead: true, war: 28 },
    { id: 'TOGA_ALIVE', from: 22, title: 'Toga survives the final war', name: 'Himiko Toga', tell: 'alive; she was brought to hospital in time', who: '(?:Himiko )?Toga|Himiko', says: ALIVE, dead: true, war: 20 },
    { id: 'TOMURA_ALIVE', from: 22, title: 'Shigaraki survives the final war', name: 'Tomura Shigaraki', tell: 'alive after the final war, without any Quirk, under guard', who: '(?:Tomura )?Shigaraki|Tomura|Tenko(?: Shimura)?', by: '(?:Izuku )?Midoriya|Izuku|Deku', says: ALIVE, dead: true, war: 25 },
    { id: 'IZUKU_OFA', from: 22, title: 'Izuku keeps One For All', name: 'Izuku Midoriya', tell: 'still has One For All and all its Quirks', who: 'Izuku(?: Midoriya)?|Deku|Midoriya', says: `${WHOLE('One For All|OFA')}|${A_QUIRK_OF_HIS_OWN}${WHOLE('Quirks?')}|${NOT}\\s+(?:gave|give|given)\\s+(?:up|away)\\s+(?:One For All|OFA|his Quirk)`, war: 24 },
    { id: 'BAKUGO_WHOLE', from: 22, title: 'Bakugo\'s heart never stops', name: 'Katsuki Bakugo', tell: 'his heart was never stopped and his right arm never crushed', who: '(?:Katsuki )?Bakugou?|Katsuki|Kacchan', says: `${NOT}\\s+(?:die[ds]?|killed)\\b|heart never stopped|${WHOLE('arms?')}`, war: 7 },
    { id: 'HAWKS_QUIRK', from: 22, title: 'Hawks keeps his Quirk', name: 'Hawks', tell: 'still has Fierce Wings after the final war', who: 'Hawks|Keigo(?: Takami)?', says: WHOLE('Quirk|Fierce Wings'), war: 13 },
    { id: 'ENDEAVOR_ARM', from: 22, title: 'Endeavor keeps his right arm', name: 'Endeavor', tell: 'still has both arms after the final war', who: 'Endeavor|Enji(?: Todoroki)?', says: WHOLE('arms?'), also: w => HEALED(w, 'arms?'), war: 5 },
    { id: 'JIRO_EAR', from: 22, title: 'Jiro keeps her ear', name: 'Kyoka Jiro', tell: 'still has both ears and both Earphone Jacks', who: '(?:Kyoka )?Jiro|Kyoka', says: WHOLE('ears?|(?:Earphone )?Jacks?'), war: 5 },
].map(Object.freeze));

export const BY_ID = new Map(WHAT_IFS.map(w => [w.id, w]));

/** The story book's other branches: scenes of their own, and pages beside the portraits of the people they touch. What the panel calls them, from which period on, whom they are about, what is true then, and the what-if whose turn of canon does not come to pass on them either. */
export const BRANCHES = {
    IZUKU_NO_OFA: ['Izuku never gets One For All', 1, 'Izuku Midoriya', 'was never given One For All; still Quirkless'],
    MIRIO_OFA: ['Mirio is given One For All', 3, 'Mirio Togata', 'All Might gave him One For All; Izuku does not have it'],
    USJ_CUSTODY: ['Shigaraki is arrested at the U.S.J.', 4, 'Tomura Shigaraki', 'arrested at the U.S.J. and in custody since'],
    KAMINO_AFO: ['All For One kills All Might at Kamino', 9, 'All Might', 'dead; All For One killed him at Kamino'],
    KAMINO_TOMURA: ['Shigaraki kills All Might at Kamino', 9, 'All Might', 'dead; Tomura Shigaraki killed him at Kamino'],
    ERI_MISSING: ['Eri is not found at the Shie Hassaikai', 11, 'Eri', 'was not found in the raid on the Shie Hassaikai; still missing'],
    HOOD_END: ['Hood kills Endeavor at Hakata', 14, 'Endeavor', 'dead; Hood killed him at Hakata'],
    STAR_EARLY: ['Star and Stripe reaches Japan early', 20, 'Star and Stripe', 'reached Japan early and is alive', 'STAR_ALIVE'],
};
/** Of these only one can be so. */
const ONE_OF = new Map([['KAMINO_AFO', ['KAMINO_TOMURA']], ['KAMINO_TOMURA', ['KAMINO_AFO']]]);
/** What the bot's note on a person says when such a branch is over, or was put right. */
const BRANCH_ENDS = {
    ERI_MISSING: [/^Eri\b/i, /\b(?:found|rescued|recovered|safe|saved|freed|brought (?:back|home)|returned|no longer missing)\b/i],
    USJ_CUSTODY: [/\b(?:Shigaraki|Tomura|Tenko)\b/i, /\b(?:escaped|broke(?:n)? out|freed|free|at large|on the run)\b/i],
    HOOD_END: [/\b(?:Endeavor|Enji)\b/i, /\b(?:alive|survived|lives)\b/i],
    KAMINO_AFO: [/\b(?:All Might|Toshinori)\b/i, /\b(?:alive|survived|lives)\b/i],
    KAMINO_TOMURA: [/\b(?:All Might|Toshinori)\b/i, /\b(?:alive|survived|lives)\b/i],
};
/**
 * Scenes of canon that need somebody a branch has dead, lost or locked up by then: who their titles name, and the
 * period and scene from which on it counts, and the chapters that rest on them as a whole. They are not offered while the branch holds (see storyView in core.js).
 */
const RULED_OUT = {
    HOOD_END: [/\b(?:Endeavor|Enji)\b/, 14, '04.17', ['14.08', '17.02', '17.92', '17.140', '17.175', '17.180']],
    KAMINO_AFO: [/\b(?:All Might|Toshinori)\b/, 9, '09.09', ['9.11', '10.15', '19.11', '22.21', '12.101', '13.104', '13.172', '14.108', '14.117', '17.131']],
    KAMINO_TOMURA: [/\b(?:All Might|Toshinori)\b/, 9, '09.09', ['9.11', '10.15', '19.11', '22.21', '12.101', '13.104', '13.172', '14.108', '14.117', '17.131']],
    ERI_MISSING: [/\bEri\b/, 11, '16.31', ['13.168', '13.171', '15.132', '17.174', '17.182', '17.185']],
    USJ_CUSTODY: [/\b(?:Shigaraki|Tomura)\b/, 5, '00.00', ['16.08']],
};
const RE_LOOKS_BACK = /\b(?:remember\w*|memor(?:y|ies)|mourn\w*|without|absence|legacy|grave)\b/i;
/** What is only wished for, still to come or did not work: "Mirio wants her found", "before she could be rescued". */
const NOT_OVER = /\b(?:not|never|nobody|could|cannot|wants?|wanted|hop(?:es?|ing)|wish(?:es)?|before|until|till|must|needs?|to be|should|would|will|if|try(?:ing)?|tries|tried|search\w*|legacy|memory|spirit|no longer (?!missing))\b|n[’']t\b/i;
/** What a note says that keeps the branch going, whatever else it says. */
const STILL_SO = /(?<!\bno longer\s+)\bmissing\b|(?<!\b(?:not|never|nearly|almost|no longer|thought|believed|presumed)\s+(?:\w+\s+)?)\b(?:dead|died|killed)\b|\b(?:in custody|in prison|behind bars|locked up)\b/i;
const isOver = (end, text) => !STILL_SO.test(text) && String(text).split(/[,;.]|\bbut\b/).some(c => end.test(c) && !NOT_OVER.test(c));
/** "Endeavor wakes and remembers freezing" is his own scene; "Hawks remembers who kept trying to reach All Might" is not. */
const isOwnScene = (who, title) => { const m = who.exec(title); return !!m && m.index === 0 && /^(?:\s+[A-Z]\w+)?\s+[a-z]/.test(title.slice(m[0].length)); };
const ruledOut = (who, title) => who.test(title) && (!RE_LOOKS_BACK.test(title) || isOwnScene(who, title));
/** The branches that rule out a scene of the main story. A chapter named after somebody has scenes without them as well: there the scene's own text decides, unless the whole chapter rests on them. */
export const ruledOutBy = (era, code, title, chapterTitle = '', text = '', side = false) => {
    const at = Number(/^MHA-(\d\d)$/.exec(era ?? '')?.[1] ?? 0);
    return at ? Object.entries(RULED_OUT).filter(([, [who, from, scene, whole = []]]) => (at > from || (at === from && code >= scene)) && (whole.includes(`${at}.${code.split('.')[0]}`) || (!side && ruledOut(who, title)) || (!side && who.test(chapterTitle) && !RE_LOOKS_BACK.test(chapterTitle) && who.test(text)))).map(([id]) => id) : [];
};
/**
 * From which period on somebody is gone in a branch, for the pages about everybody else.
 * `kin`: what the family calls them, on the pages of whom. `undone`: what never came about without them, whoever is said to have done it; `so`: on lines and pages about whom, what followed from that.
 */
const GONE = {
    HOOD_END: {
        who: '(?:Endeavor|Enji(?: Todoroki)?)', from: 15, he: 'He|His|Him',
        kin: [[/^(?:Fuyumi|Natsuo|Shoto|Toya|Dabi)\b/, '(?:[Hh]er|[Hh]is|[Tt]heir) father'], [/^Rei\b/, '(?:[Hh]er husband|[Tt]heir father)']],
        // Of the weeks after Hakata only what rests on his having won: the scar, the way home, the dinner.
        also: /\b(?:home(?:coming)?|w[io]ns?|winning|victory|surviv\w+|scar\w*|congratulat\w+|greet\w*|dinner|meals?|first real conversation|together and happy|stands? first|is Number One|as Number One|after (?:the fight|the battle|Hood|Hakata|Fukuoka)|atone\w*|amends|apolog\w+|earn it)\b/i,
        // The villain Ending seized Natsuo to make Endeavor kill him.
        so: [/\bTodoroki\b/, /\bEnding\b(?! (?:the|a|an|his|her|it|this|that)\b)/],
    },
    KAMINO_AFO: { who: '(?:All Might|Toshinori(?: Yagi)?)', from: 10, he: 'He|His|Him' },
    KAMINO_TOMURA: { who: '(?:All Might|Toshinori(?: Yagi)?)', from: 10, he: 'He|His|Him' },
    ERI_MISSING: { who: 'Eri', from: 12, he: 'She|Her', also: /\b(?:rescu\w+|sav(?:e[sd]?|ing)|freed|carri(?:es|ed)|safe|hospital|out of)\b/i, undone: /\b(?:rewound|Rewind|given? (?:it|him|his)|gave him|School Festival|smile[sd]?|look(?:s|ed|ing)? after|in charge of|big brother|calls him|asked Eri|practi[cs]\w+|with Eri|likes)\b/i,
        so: [/\b(?:Mirio|Togata|Lemillion)\b/, /\b(?:Quirk|Permeation) (?:(?:is|comes|came|was) )?(?:back|returned|restored)\b|\bturns up with it\b|\bWith it back\b|\bhis again\b/] },
    USJ_CUSTODY: { who: '(?:Tomura(?: Shigaraki)?|Shigaraki)', from: 5, he: 'He|His|Him' },
};
const gone = new Map();
function goneNow(id, label = '') {
    const kin = GONE[id].kin?.find(([page]) => page.test(label))?.[1] ?? '', key = `${id} ${kin}`;
    if (gone.has(key)) return gone.get(key);
    const { from, he, also, undone, so } = GONE[id], who = kin ? `(?:${GONE[id].who}|${kin})` : GONE[id].who, is = `(?<![\\p{L}])${who}(?![\\p{L}])(?!['’]s?\\b|['’](?=\\s))`;
    const g = {
        from, also, undone, so, any: new RegExp(is, 'u'), named: new RegExp(`(?<![\\p{L}])${who}(?![\\p{L}])`, 'u'), own: new RegExp(`^(?:${who})\\b`),
        // "Endeavor sends them out", "All Might, too, has heard"; "She answers to Endeavor", "tells All Might".
        acts: new RegExp(`${is}(?:,[^,.;]{0,40},)?(?:\\s+(?:and|or)\\s+[A-Z][\\w'’-]+(?:\\s+[A-Z][\\w'’-]+)?)?\\s+(?:(?:still|now|also|only|often|just|always|never|himself|herself|then|too|even|soon|once|finally|already)\\s+){0,2}(?:is|are|has|have|does|do|will|can|may|[a-z]+(?:[^s\\W]s))\\b|\\b(?:tells?|asks?|visits?|phones?|calls?|meets?|sees?|joins?|helps?|answers? to|works? (?:for|with|under)|beside|alongside|together with|under|with)\\s+(?:[A-Z][\\w'’-]+(?: [A-Z][\\w'’-]+)?,?\\s+and\\s+)?${is}`, 'u'),
        // The same in what is told of a later date: "Endeavor lost his right arm", "sent for Endeavor", but not "how Enji had treated his wife" or "an Endeavor plush".
        did: new RegExp(`${is}(?:,[^,.;]{0,60},)?(?:\\s+(?:and|or)\\s+[A-Z][\\w'’-]+(?:\\s+[A-Z][\\w'’-]+)?)?\\s+(?:(?:still|now|also|only|often|just|always|never|himself|herself|then|too|even|soon|once|finally|already|later)\\s+){0,2}(?:is|are|has|have|does|will|can|was|were|did|gave|took|came|went|saw|said|told|got|brought|led|left|kept|held|lost|put|set|threw|drove|spoke|stood|found|met|made|broke|let|sent|fought|began|became|ran|flew|fell|hit|knew|thought|heard|caught|cut|shot|paid|won|wore|taught|[a-z]+(?:ed|[^s\\W]s))\\b|\\b(?:on the phone|sp(?:oke|eaks?)|talk(?:s|ed)?) (?:to|with) ${is}|\\b(?:tells?|told|asks?|asked|visit(?:s|ed)?|phones?|phoned|call(?:s|ed)?(?: for)?|sen[dt]s?(?: for)?|meets?|met|sees?|saw|join(?:s|ed)?|help(?:s|ed)?|find|found|beside|alongside|together with|under|with|by|against|for|to|from|in front of|behind|near|and|at)\\s+(?:[A-Z][\\w'’-]+(?: [A-Z][\\w'’-]+)?,?\\s+and\\s+)?${is}(?=\\s*(?:[,.;:]|$|and\\b|or\\b|in\\b|at\\b|on\\b|to\\b|was\\b|for\\b|with\\b|when\\b|while\\b|who\\b|that\\b|against\\b|before\\b|after\\b|again\\b))`, 'u'),
        opens: new RegExp(`^["“*\\s-]*${is}`, 'u'), heads: new RegExp(`^\\s*(?:-\\s+|\\*\\*)(?:${who})(?:\\s*\\([^)]*\\)|,? (?:more|later|afterwards|now|too))*\\s*:`, 'u'), goesOn: new RegExp(`^(?:${he})\\b`),
        retired: new RegExp(`(?<![\\p{L}])(${who})(?: has| is| had)? (?:now )?retired(?:(?: as an? \\w+| from (?:the )?(?:active )?(?:hero (?:work|world|society|life|duty)|heroics))?(?:, [^.;!?]*|(?=[\\s,.;])))`, 'gu'), retirement: new RegExp(`(?<![\\p{L}])(${who}['’]s?) retirement`, 'gu'),
    };
    gone.set(key, g);
    return g;
}
/** What may be said of the dead and the missing. */
const OF_THE_GONE = /\b(?:dead|death|died?|dies|killed|murder\w*|missing|lost|losing|loss|grave|memor\w+|remember\w*|miss(?:es|ed)?|mourn\w*|griev\w*|funeral|gone|custody|prison\w*|arrest\w*|behind bars|no longer|used to|once|had|was|were)\b/i;
const splitSentences = line => line.split(/(?<=(?<!\b(?:Mr|Mrs|Ms|Dr|No|St|vs|[A-Z]))[.!?]["”’')]?)\s+(?=["“‘'(*]?[A-Z0-9])/);
/**
 * A page about somebody else, in a story in which one of these is dead, lost or locked up: the sentences that have them
 * act after that are left out. Of a page for one period those in the present, of a page for all the years those with a
 * later date. What a page says of the time before stays.
 * @param {string} text
 * @param {{label: string, eras: string, state: boolean}} page Whose page it is, for which periods, and whether it is written for one time
 * @param {Set<string>} active
 */
export function withoutGone(text, page, active) {
    for (const id of Object.keys(GONE)) {
        if (!active?.has(id)) continue;
        const g = goneNow(id, page.label), without = (part, line = part) => !!g.undone && g.named.test(part) && g.undone.test(part) || !!g.so && g.so[1].test(part) && g.so[0].test(line + page.label);
        if (!(g.any.test(text) || without(text)) || g.own.test(page.label)) continue;
        const starts = [...String(page.eras ?? '').matchAll(/MHA-(\d\d)\b/g)].map(m => Number(m[1])), nowOnly = starts.length > 0 && Math.min(...starts) >= g.from;
        const lines = [];
        for (const line of text.split('\n')) {
            const eol = line.endsWith('\r') ? '\r' : '', bare = line.replace(/\r$/, '');
            if (!(g.any.test(bare) || without(bare)) || /^(?:#|◈|◇|◆|---|\[|Use\b|Window\b|Carry\b|Entry\b)|=[A-Z]{1,3}\d/.test(bare.trim())) { lines.push(line); continue; }
            const when = [...bare.matchAll(/(in the course of )?MHA-(\d\d)\b/g)].map(m => Number(m[2]) - (m[1] ? 0 : 1)), dated = when.length > 0 && Math.min(...when) >= g.from - (g.also ? 1 : 0);
            if (!dated && !nowOnly) { lines.push(line); continue; }
            const strict = !dated || Math.min(...when) >= g.from, kept = [];
            let after = false, lost = false, over = false, date = '';
            for (const whole of splitSentences(bare.replace(g.retired, id === 'USJ_CUSTODY' || id === 'ERI_MISSING' ? '$&' : '$1 is dead').replace(g.retirement, '$1 death'))) {
                // "Likes: comedy; Eri's smile" is still about comedy.
                const part = whole.split(';').length > 2 || /^[\s*-]*[A-Z]\w+(?: \w+)?:/.test(whole) && whole.includes(';') ? whole.split(/(?<=;)/).filter((c, i) => !(i ? without(c) : without(c.replace(/^[^:]*:/, '')) && !c.includes(':'))).join('').replace(/;$/, '.') : whole;
                const out = after && g.goesOn.test(part) && !(after === 'dead' && OF_THE_GONE.test(part)) ? true : without(part, bare) || lost && g.goesOn.test(part) && !!g.undone?.test(part) || g.any.test(part) && (dated ? (strict ? g.did.test(part) && !/\b(?:dead|death|died|killed|missing|grave|custody)\b/i.test(part) : g.also.test(part)) : g.acts.test(part) && !OF_THE_GONE.test(part));
                // "All Might is dead. He teaches and advises": what followed on his retirement goes as well.
                after = out ? after || g.opens.test(part) : g.opens.test(part) && /^\S+(?:\s+\S+){0,3} is dead\b/.test(part.replace(/^[\s*-]+/, '')) && !bare.includes(' is dead') ? 'dead' : false;
                // "Shota Aizawa: the teacher in charge of Eri. He lost a leg": whose line it is has to stay.
                if (out && !kept.length && g.so?.[0].test(page.label) && g.so[1].test(/^[^:]{0,70}:/.exec(part)?.[0] ?? '')) { over = true; break; }
                // "- Endeavor (MHA-17): his teacher for the winter" is about them as a whole.
                if (dated && strict && !kept.length && g.heads.test(whole) && !/\b(?:dead|death|died|killed|missing|grave|custody|mourn\w*|miss(?:es|ed)?)\b/i.test(bare)) { over = true; break; }
                const head = out && !kept.length ? /^\s*-\s[^:.;]{1,70}:/.exec(part)?.[0] : null;
                lost = out;
                if (!out) kept.push(part);
                else if (head && !g.named.test(head)) { kept.push(head); date ||= /(?:in the course of )?MHA-\d\d\b/.exec(part.slice(head.length))?.[0] ?? ''; }
                else date ||= /(?:in the course of )?MHA-\d\d\b/.exec(part)?.[0] ?? '';
            }
            if (over) continue;
            // The head of a line, "- Jaku (MHA-19):", says nothing by itself.
            let left = kept.join(' ');
            // Its date must not go with the sentence it stood in: later years are hidden by it.
            if (left && date && !/MHA-\d\d\b/.test(left)) left += ` (${date})`;
            if (kept.length && !/^[\s*-]*[^.!?]{0,60}:\**$/.test(left)) lines.push((/^\s*-\s/.test(bare) && !/^\s*-\s/.test(left) ? /^\s*-\s/.exec(bare)[0] : '') + left + eol);
        }
        text = lines.join('\n');
    }
    return text;
}
/** Turning points that hang on what became of somebody else, by the words the book has for them: with this what-if they cannot have come, and the pages say so. */
export const HANGS_ON = Object.freeze([[/\bto mend his heart\b/, 'BAKUGO_WHOLE']]);
/** A turning point as it is asked about: what a what-if takes back is not taken for granted in the question. */
export const askedAs = (what, on) => (on?.has('TWICE_ALIVE') ? what.replace(/ after he had killed Twice$/, '') : what);

/** The same as notes to the bot, in the form of the what-ifs. */
export const ROUTE_NOTES = new Map(Object.entries(BRANCHES).map(([id, [title, from, name, tell, rules]]) => [id, Object.freeze({ id, title, from, name, tell, rules })]));

const compiled = new Map();
/** The patterns of one what-if, made once. */
function patterns(w) {
    if (compiled.has(w.id)) return compiled.get(w.id);
    const who = `(?<![\\p{L}])(?:${w.who})(?![\\p{L}])`;
    const p = {
        // "Magne (Kenji Hikiishi), Twice and Midnight are alive"
        said: new RegExp(`${who}(?:\\s*\\([^)]{0,60}\\))?${LIST}(?:\\s*,)?\\s+(?:(?:who|and (?:she|he|they))\\s+)?(?:${w.says})`, 'u'),
        done: w.dead ? new RegExp(`(?:${who}\\s+(?:(?:was|is|got)\\s+)?(?:almost|nearly|badly|gravely|severely|wounded|hurt|injured|stabbed|shot)\\b[^.;!?]{0,40}\\b(?:but|and|yet)\\s+(?:he|she|they)\\s+(?:(?!never|almost|nearly|hardly|not\\b)\\w+\\s+)?(?:survive[sd]|lived|lives|pulled through|made it)\\b|${SAVED}${who}(?!['’]s\\s+(?!life))|${NO_DEATH(w.who)}|${w.by ? `${NOT_KILLED(w.by)}${who}(?=\\s*(?:[.,;:!)—-]|$|and\\b|but\\b|so\\b|at\\b|in\\b|during\\b|when\\b|because\\b|that day\\b))(?![\\s,;:—-]*(?:but\\s+)?(?:it was|[A-Z][\\w.]+ (?:did|was)|(?:he|she|they)\\s+(?:only|just|merely))\\b)` : '(?!)'})`, 'u') : null,
        also: w.also ? new RegExp(w.also(who), 'u') : null,
        // In a note on the person themself the name is not said again.
        note: new RegExp(`(?:^|[\\s,;(])(?:${w.says}${w.later ? `|${w.later}` : ''})`, 'iu'),
    };
    compiled.set(w.id, p);
    return p;
}

/** Not a statement of what is so: a wish, a rumour, a condition. */
const UNREAL = /\b(?:if|unless|wish(?:es|ed)?|hop(?:es|ed|ing)|wants?|wanted|would|could(?!\s?not\b|n[’']t)|might|maybe|perhaps|dream\w*|pretend\w*|imagin\w*|believ\w*|thinks?|thought|rumou?r\w*|as though|until|try(?:ing)?|tries|tried|goal|plans? to|swore|vow\w*|before)\b/i;
/** "isn't", "wasnt": a word that ends in a not, with its apostrophe or without. */
const NT = "(?:ai|are|ca|could|did|does|do|had|has|have|is|must|should|was|were|wo|would)n[’']?t";
/** Said in front of it, these turn it around: "I failed to save Twice", "it is not true that Twice is alive", "I wasn't sure Twice was alive". */
const NOT_SO = new RegExp(`\\b(?:fail(?:s|ed|ing)? to|unable to|(?:can|could)(?:\\s?not|n[’']?t)|too late to|(?:not|${NT}) able to|(?:never|not|${NT}) manage[sd]? to|doubt\\w*|(?:never|not|${NT}|nobody|no one) (?:\\w+ ){0,4}?(?:true|sure|certain|convinced|clear)|can(?:not|[’']?t| not) (?:be|say|tell|prove)|unsure|uncertain|unclear|untrue|false(?:ly)?|a lie|lied (?:that|about)|whether|wonder\\w*|den(?:y|ies|ied)|no (?:longer|more|way|idea|clue))\\b`, 'i');
/** "There is no proof that Twice is alive", "it was never confirmed": that leaves it open. */
const NO_PROOF = new RegExp(`\\b(?:(?:no|nothing|without|lack\\w*|never|not|${NT})\\b[^,;]{0,30}?\\b(?:proof|evidence|confirmation|signs?|indication|guarantee|proves?|proved|proven|confirms?|confirmed)|little (?:proof|evidence)|unconfirmed|unproven)\\b(?!\\s+(?:of|from)\\b)`, 'i');
/** Straight in front of "save Twice": it was not done, or is still to be done. */
const NOT_DONE = new RegExp(`(?:\\b(?:not|never|nobody|no one|none|nor|neither|will|shall|must|should|can|gonna|let us|let me|${NT})|['’]ll|\\blet['’]s)\\s+(?:\\w+ly\\s+|ever\\s+|even\\s+|have\\s+)?$`, 'i');
const TO_DO = /\bto\s+(?:\w+ly\s+)?$/i, DID_IT = /\b(?:manag(?:e[sd]?|ing)|able|in time|succeed(?:s|ed)?|chose|decided|got|was there|were there|came back|went back)\s+(?:\w+\s+)?to\s+(?:\w+ly\s+)?$/i;
/** "I almost saved Twice." */
const NEARLY = /\b(?:almost|nearly|practically|about to)\s+(?:manag(?:e|ed) to\s+|got to\s+)?$/i;
/** What others say is not yet so: "They say Twice is alive", '"Twice is alive," she whispers'. The player's own word is. */
const HEARSAY = /\b(?:[Ss]upposedly|[Aa]llegedly|[Rr]eportedly|[Aa]pparently|[Pp]resumably|[Aa]ccording to|(?:[Tt]hey|[Pp]eople|[Ss]ome|[Ss]omeone|[Ss]omebody|[Ee]very(?:one|body)|[Hh]e|[Ss]he|(?:[Tt]he|[Mm]y|[Oo]ur|[Hh]is|[Hh]er|[Tt]heir) \w+|(?!I\b)[A-Z][\w'’-]+)\s+(?:says?|said|claim(?:s|ed)?|insist(?:s|ed)?|swears?|report(?:s|ed)|mention(?:s|ed)|whisper(?:s|ed)|hint(?:s|ed)|(?:tells?|told)\s+(?:me|us|him|her|them)))\b/;
const SAID_BY = /^[^"“”]{0,60}["”]\s*(?:he|she|they|the \w+|(?!I\b)[A-Z][\w'’-]+)\s+(?:\w+ly\s+)?(?:says?|said|asks?|asked|whispers?|whispered|tells?|told|claims?|claimed|insists?|insisted|answers?|answered|repl(?:y|ies|ied)|mutters?|muttered|shouts?|shouted)\b/;
/** What only reached somebody, or only seems so: "I heard Twice is alive", "I was told that Twice is alive", "it looks like Twice is alive". */
const REPORTED = /\b(?:hear|hears|heard|(?:am|is|are|was|were|be|been|being|gets?|got|I['’]?m|we['’]?re)\s+(?:\w+ly\s+|just\s+|also\s+|once\s+)?(?:told|informed|assured)|(?:it is|it was|it['’]s|been)\s+(?:\w+ly\s+)?(?:said|reported|claimed|alleged|rumou?red)|(?:I|we|he|she) read|rumou?rs?|gossip|word (?:is|was|has it|had it|got|reached|came|spread|on)|(?<!\b(?:good|great|best|big)\s)(?:news|reports?|claims?|talk|whispers?|hints?|signs?)\s+(?:\w+\s+){0,3}that|seems?|seemed|it appear(?:s|ed)|(?:looks?|looked|sounds?|sounded|feels?|felt) (?:like|as if|as though)|maybe|perhaps|possibly|probably|suspect\w*|guess(?:es|ed)?|reckon\w*|presum\w*|(?:I|he|she|they|people|everyone|everybody) (?:assum|suppos)\w*|(?:I|we|you|they|people) (?:still |\w+ly )?hope)\b/i;
/** Who has not been told of it, or has at last, knows what is so: "Nobody was told that Twice is alive", "when I heard that Twice is alive". */
const TOLD_OF = new RegExp(`\\b(?:(?:nobody|no one|neither)\\s+(?:\\w+\\s+){0,4}?|(?:never|not|${NT})\\s+(?:(?:yet|even|ever|been|\\w+ly)\\s+){0,3}|(?:when|after)\\s+(?:the\\s+)?\\w+\\s+(?:(?:was|were|had|been)\\s+){0,2})(?:hear|heard|told|informed)\\b`, 'i'), NEVER_HEARD = new RegExp(`\\b(?:I|we)\\b[^,]*(?:\\b(?:never|not)|${NT})\\s+(?:\\w+\\s+)?(?:hear|heard)\\b`, 'i');
const isReported = (said, behind) => REPORTED.test(said) && (!TOLD_OF.test(said) || NEVER_HEARD.test(said)) && !/^\s+(?:is|was|turned out(?: to be)?|proved(?: to be)?)\s+(?:true|right|correct)\b/i.test(behind);
/** The same behind it: "Twice is alive, or so I heard", "Twice is alive, I think", "Twice is alive if the rumour is true". */
const OR_SO = /^\s*[,(–—-]?\s*(?:(?:(?:or )?so |at least |that['’]s what |that is what )*(?:(?:I|we)(?:['’]?ve)? (?:hear|heard|was told|were told|am told|guess|suppose|think|thought|hope|believe|assume|suspect|read)|I['’]?m told|(?!I\b|we\b)\w+ (?:says?|said|claim(?:s|ed)?|told (?:me|us))|supposedly|allegedly|apparently|reportedly|maybe|perhaps|probably|possibly|rumou?r has it)\s*(?:[.!…)*"”]|$)|(?:according to|if|unless)\b(?!\s+(?:barely|only|just|badly|not)\b))/i;
/** "I saved Twice, but he died in my arms." */
const AFTER_ALL = /^[^.;]{0,60}\b(?:but|though|only for|yet)\b[^.;]{0,40}\b(?:(?:he|she|they)\s+(?:\w+\s+)?(?:died|dies|bled out|was killed|were killed|is dead|did ?n[’']?t (?:make it|survive))|(?:him|her|them) to die)\b/i;
/** What others believe of it: "Twice is alive, but the heroes think he died". */
const BELIEVED = /\b(?:th(?:ink|inks|ought)|believ\w*|assum\w*|suppos\w*|say|says|said|told|tell|report\w*|rumou?r\w*|official\w*|convinced|pretend\w*|fak\w*|presum\w*|claim\w*)\b/i;
/** The words that govern what follows: the last clause in front of it, without the other names of a list. */
/** "Rumor: Twice is alive", "Hawks said: ...": what stands behind the colon is talk. */
const NO_LABEL = /\b(?:rumou?rs?|gossip|hearsay|lies?|theor(?:y|ies)|myths?|jokes?|dreams?|wish(?:es)?|hopes?|goals?|plans?|false|untrue|has it|says?|said|claims?|claimed|told (?:me|us|him|her|them))\s*:[\s"“”'‘*_–—-]*$/i;
const NAMES_BEFORE = /(?:(?!Heard\b)[A-Z][\w.'’-]*(?:\s+[A-Z][\w.'’-]*){0,2}(?:\s*,\s*(?:and\s+)?|\s+and\s+|\s*[&/]\s*))+$/;
const governing = before => before.replace(NAMES_BEFORE, '').split(/[,;:—]|\b(?:so|but|and|because|yet|though|although|whereas)\b/).at(-1).replace(/\b(?:no|without(?: a)?|beyond(?: a)?) doubts?\b/gi, ' ');
/** A question tells nothing, unless it asks for a story in which it is so: "Can we play a world where Twice is alive?" */
const ASKS = /\?["'”’)*\]\s]*$|^["'“‘(*\s]*(?:is|are|was|were|did|does|has|can|will|should|how|why)\b/i;
const ASKS_FOR = /\b(?:story|stories|au|universe|world|timeline|scenario|version|rp|roleplay|game|campaign)\b[^?]*\b(?:where|in which|with)\b/i;
/** "survived the raid at Kamino" says nothing about the final war, and "survived Deika" nothing about Gunga. */
const OUTLIVED = '\\b(?:[Ss]urviv\\w*|alive|lives|lived|made it (?:out|through))\\s+(?:(?:at|in|during|of|through)\\s+)?';
const OUTLIVED_AFTER = '\\b(?:[Ss]urviv\\w*|alive|lives|lived|made it (?:out|through))\\s+(?:after|since)\\s+';
/** The letters of a pattern both ways: a title may be written "the Final War", a place "deika". Beside it, names of people are told by their capital. */
const anyCase = s => s.replace(/\\.|[a-z]/gi, c => (c[1] ? c : `[${c.toUpperCase()}${c.toLowerCase()}]`));
/** The final war itself, by any of its names. "The final exam" is another matter. */
const THE_WAR = anyCase('(?:the |this |his |her |their )?(?:events? of (?:the )?)?(?:(?:final|last|whole)\\b(?! (?:exams?|tests?|raid|camp|festival)\\b)|(?:second |2nd |big |great )?war\\b|end\\b|MHA-2[2-4]\\b)'), FINAL = `(?!${THE_WAR})`;
const OTHER_EVENT = new RegExp(`${OUTLIVED}${FINAL}(?:(?:the|an?|his|her|their)\\s+\\w|(?!I\\b)[A-Z])|${OUTLIVED_AFTER}${FINAL}(?:(?:the|an?|his|her|their)\\s+(?:[\\w-]+\\s+(?=${anyCase('(?:camp|exam|festival|raid|attack|battle|fight|incident)')}))?[\\w-]+|(?!I\\b)[A-Z][\\w.'’-]*(?:\\s+[A-Z][\\w.'’-]*){0,2})(?=\\s*(?:[.,;:!?)]|$|and\\b|but\\b|(?:at|in|on|of)\\b))`);
/** What has a name of its own, and the period it falls in. A person only with their capital: "survived nine shots". */
const DATED = [['usj|u\\.s\\.j', 4], ['hosu', 6], ['(?:training|forest|summer) camp', 8], ['kamino', 9], ['(?:entrance|license|licence) exam', 10], ['chisaki|(?:shie )?hassaikai', 11], ['hakata|fukuoka', 14], ['deika', 16], ['gunga|jaku|(?:first|liberation) war', 18], ['tartarus', 19], ['nagant', 21], ['troy', 22]].map(([p, at]) => [anyCase(p), at]).concat([['Stain', 6], ['Muscular', 8], ['Overhaul', 11], ['Hood|Nine', 14], ['Re-Destro|Curious', 16]]);
const EVENTS = `(?:${DATED.map(([p]) => p).join('|')})`;
const NAMED_EVENT = new RegExp(`(?:${OUTLIVED}|${OUTLIVED_AFTER})(?:the\\s+|his\\s+|her\\s+)?(?:(?:raid|attack|battle|fight|meeting)\\s+(?:on|at|of|in|with|against)\\s+)?(?:the\\s+)?${EVENTS}\\b`);
/** "was badly hurt at Kamino, but survived": the event stands in front. */
const HURT = '\\b(?:almost|nearly|badly|gravely|severely|wounded|hurt|injured|stabbed|shot|died|killed)\\b[^.;!?]{0,40}?\\b(?:at|in|by|during|against|on)\\s+(?:the\\s+)?';
const HURT_THEN = new RegExp(`${HURT}${FINAL}[A-Z]`), HURT_AT = new RegExp(`${HURT}${EVENTS}\\b`);
/** Where a death lies that is not the final war's: outliving this one is what counts. The last fight of those who die in the war. */
const ITS_EVENT = { MAGNE_ALIVE: /Overhaul|Chisaki|Hassaikai/, NIGHTEYE_ALIVE: /Overhaul|Chisaki|Hassaikai/, CURIOUS_ALIVE: /Deika/, TWICE_ALIVE: /Gunga|Jaku/, MIDNIGHT_ALIVE: /Gunga|Jaku/, TOGA_ALIVE: /Ochaco|Uraraka/, TOMURA_ALIVE: /Izuku|Midoriya|Deku/ };
/** The final war named as an event, and what may be any raid: with these the war's own what-ifs are told apart. */
const IN_WAR = anyCase('(?:(?:final|last|second|2nd|whole|big|great) (?:war|battle|fight|showdown|stand)|(?:the|this) (?:war|end(?! of (?!(?:the |this )?(?:(?:final|last|whole) )?war)))|MHA-2[2-4])');
const A_RAID = anyCase('(?:the|an?|that|this|his|her|our|my) (?:[\\w-]+ ){0,2}(?:raid|ambush|attack|camp|exams?|festival|incident|meeting|(?:battle|fight)(?! (?:with|against|for|of|at|in|on)\\b))');
const EVENT = `(?:${EVENTS}|${IN_WAR}|MHA-\\d\\d)(?![\\p{L}\\d])`, RAID = `(?:${A_RAID})(?![\\p{L}\\d])`;
/** The words between "at" and the name: "during the raid on Kamino". "In a world where Overhaul is dead" names no event. */
const ON_THE_WAY = "(?:\\s+(?!(?:where|who|story|world|timeline|version|universe|fact|game|roleplay)\\b)(?:[Tt]he|[a-z][\\w'’-]*)){0,6}?\\s+";
const AT = anyCase('(?:at|in|on|during|near|outside|inside|around|over|through|throughout|before|until)'), AFTER = anyCase('(?:after|since)');
/**
 * Where a clause puts what it tells: "At Deika, …", "when Curious attacked, …", "we were at Deika when …" in front of
 * the claim, "… at Deika", "… from Curious" behind it. "Ren, a nurse from Hosu" puts nothing there.
 */
const where = event => {
    const opens = `^[\\s"“'‘*(]*(?:${anyCase('(?:it was|back|then|once|earlier|later|down|over|even|already|first|again)')}\\s+)*`, when = `\\b${anyCase('(?:when|while)')}\\b[^,]*(?<![\\p{L}])${event}`;
    return { at: new RegExp(`${opens}${AT}${ON_THE_WAY}${event}|${when}|(?<![\\p{L}])${AT}${ON_THE_WAY}${event}[^,]*\\bwhen\\b`, 'u'), after: new RegExp(`${opens}${AFTER}${ON_THE_WAY}${event}`, 'u'), behind: new RegExp(`(?<![\\p{L}])(?:${AT}|from|against|of)${ON_THE_WAY}${event}|${when}`, 'u') };
};
const WHERE = where(EVENT), WHERE_IN_WAR = where(`(?:${EVENT}|${RAID})`);
const PERIODS = [...DATED, [IN_WAR, 22]].map(([p, at]) => [new RegExp(`(?<!\\p{L}|[Bb]efore |[Uu]ntil )(?:${p})(?!\\p{L})`, 'u'), at]);
/** Gunga is a front of the final war as well, unless it is the raid that is told of. */
const GUNGA_AGAIN = /(?<!\braid (?:on|at) )\bgunga\b/i;
/** The latest period a phrase names; 0 for a raid without a name. */
const latest = (w, text) => Math.max(w.war && GUNGA_AGAIN.test(text) ? w.from : 0, ...PERIODS.filter(([re]) => re.test(text)).map(([, at]) => at), ...[...text.matchAll(/(?<!before |until )MHA-(\d\d)/gi)].map(m => Number(m[1])));
/** What is so at the time of telling, wherever it is said to be: "In Kamino Twice is alive". */
const NOW = /\b(?:is|are|lives|stays?|remains?|keeps?|has|have)\b|['’]s\b/;
const LATER = /\b(?:later|years?|months?|weeks?|now|today|eventually|in the end)\b/i;
/**
 * Whether the claim is bound to something that lies before the turning point: "At Deika, Toga survived", "I saved Toga
 * at Deika" say nothing about the final war. What stands behind the claim counts, or else what stands last in front of it.
 */
const earlier = (w, before, hit, behind, done) => {
    const at = w.war ? WHERE_IN_WAR : WHERE, now = !done && NOW.test(hit), own = ITS_EVENT[w.id];
    const tail = behind.split(/[,;:—(]|\b(?:but|so|yet|because|though|although|who|which|and(?!\s+(?:\w+\s+)?(?:at|in|during)\b))\b/i)[0];
    if (own?.test(tail) || (w.by && new RegExp(w.by).test(tail))) return false;
    if (!now && at.behind.test(tail)) return latest(w, tail) < w.from;
    const parts = before.split(/[,;:—(]|\b(?:but|and|so|yet|because|though|although|who|which|that)\b/i), lead = parts.findLastIndex(p => (!now && at.at.test(p)) || (!done && w.dead && at.after.test(p)));
    // "At Kamino I met him, and years later I saved Twice."
    return lead >= 0 && !parts.slice(lead + 1).some(p => LATER.test(p)) && !own?.test(parts[lead]) && latest(w, parts[lead]) < w.from;
};
/** "Toga survived Deika and the final war." */
const AND_THE_WAR = new RegExp(`^[^,;]*\\band\\s+(?:(?:also|later|then|even)\\s+)?${THE_WAR}(?:\\s+${anyCase('(?:war|battle|fight|arc)')})*\\s*(?:[.,;!)]|$)`);
const elsewhere = (w, text) => {
    const m = (w.war && OTHER_EVENT.exec(text)) || NAMED_EVENT.exec(text), hurt = (w.war ? HURT_THEN : HURT_AT).exec(text), own = ITS_EVENT[w.id];
    // Who outlived something later than the turning point has outlived that as well: "Magne survived Deika".
    return (!!m && !own?.test(text.slice(m.index)) && (w.war ? !AND_THE_WAR.test(text.slice(m.index)) : latest(w, m[0]) < w.from)) || (!!hurt && !own?.test(hurt[0] + text.slice(hurt.index + hurt[0].length)) && latest(w, w.war ? text : hurt[0]) < w.from && !(w.by && new RegExp(w.by).test(text.slice(hurt.index))));
};
/** What is so in canon as well until the turning point: "Toga is alive and well" in a story that begins long before the war. */
const STILL_CANON = /\b(?:is|are|was|were|['’]s)\s+(?:(?:still|both|very much|actually|all)\s+)*(?:alive|living|free|at large)\b|\b(?:has|have|had)\s+/i;
const FRAMED = /\b(?:in (?:this|my|our) (?:story|au|world|timeline|version|universe|rp|roleplay|chat|game|campaign|one)|LORE-CHOICE|what[- ]if|canon|au|alternate|differen\w+|diverg\w+|instead|despite|even though|at the end|after the (?:final |last |whole )?war|for good|always|forever|because|thanks to|since I|after I|I (?:saved|rescued|healed|spared))\b/i;
/** The same of what has not happened yet in canon either: "Stain, who was never caught", "Gran Torino is not hurt". */
const NOT_YET = /(?:\b(?:never|not|yet to be)|n['’]?t)\s+(?:(?:been|get|got|be|yet|even)\s+)*(?:captured|caught|arrested|imprisoned|jailed|taken|wounded|crippled|injured|hurt|maimed|paraly[sz]ed|bedridden|run through|impaled|kidnapped|abducted)\b|\bwalks?\b|\bstill\s+(?:Ingenium|a hero)|\b(?:never|n['’]?t)\s+(?:die[ds]?|dead)\b/i;
/** Of a fact that much settles it: "Twice is alive.", "Compress still has both arms." This does not: "Izuku has One For All.", "Stain is still at large." */
const SAID_ANYHOW = /\b(?:still|both|own|all (?:of )?(?:his|her|their|the)|keeps?|kept|retain\w*|never|alive|living|free)\b/i, AT_LARGE = /\bat large\b|\b(?:never|not)\s+(?:been\s+|yet\s+)*(?:caught|captured|arrested)\b/i;
/** And of these, what goes on saying no more than that once the turning point is past. "Stain was never caught" is then the player's own story. */
const FOR_NOW = /\bat large\b|\b(?:still|yet)\b/i;
/** No word on what somebody has or has lost: "has his Quirk under control", "has his hands full", "is not hurt easily". */
const IDIOM = /^\s+(?:under\s+(?:\w+\s+){0,2}(?:control|training)\b|full\b|of\s+(?:steel|iron|stone|gold)\b|(?:all|everywhere)\s+over\b|on\s+(?:his|her|their|the|every)\b|easily\b|faster\b|better than\b|when the story (?:starts|begins|opens)\b)/i;
/** What says that all that follows is the player's own version of the story, as a heading does. */
const OWN_VERSION = /\bAU\b|\balternat\w+|\bLORE-CHOICE|\b[Ww]hat[- ][Ii]f|\b[Dd]iverg\w+|\b[Dd]ifferen(?:t|ces?)\b/;
const sentences = text => String(text ?? '').split(/(?<=[.!?])\s+|[\n;]+/).map(s => s.trim()).filter(Boolean);

/**
 * Whether a text of the player's says that a what-if holds. `plain` for their list of facts, where every line is one;
 * `early` for a story that begins before the turning point: what is so in canon as well until then settles nothing. Of a fact
 * more counts than of what stands in a persona, as the player writes it down to have it so. `past`: the story has come
 * past the turning point since.
 */
export function saysSo(w, text, plain = false, early = false, past = false) {
    const p = patterns(w);
    let own = false;
    return sentences(text).some(s => {
        own ||= OWN_VERSION.test(s);
        const said = p.said.exec(s), done = said ? null : p.done?.exec(s), m = said ?? done ?? p.also?.exec(s);
        if (!m) return false;
        const before = s.slice(0, m.index), behind = s.slice(m.index + m[0].length), clause = before.split(/[;—]|\bbut\b|\bhowever\b/i).at(-1);
        const over = governing(before);
        if (NO_LABEL.test(before) || IDIOM.test(behind)) return false;
        if (NEARLY.test(before) || HEARSAY.test(over) || SAID_BY.test(behind) || OR_SO.test(behind)) return false;
        // "I heard the shot in time to save Twice" is no hearsay.
        if (isReported(over, behind) && !(done && TO_DO.test(before))) return false;
        if (NOT_SO.test(over) || NO_PROOF.test(over) || (ASKS.test(s) && !ASKS_FOR.test(before))) return false;
        if (done && (NOT_DONE.test(before) || (TO_DO.test(before) && !DID_IT.test(before)))) return false;
        const after = w.dead ? AFTER_ALL.exec(behind) : null;
        if (after && !BELIEVED.test(after[0])) return false;
        if ((w.dead && elsewhere(w, m[0] + behind)) || earlier(w, before, m[0], behind, !!done)) return false;
        if (early && !own && !FRAMED.test(s) && latest(w, s.replace(new RegExp(w.who, 'gu'), '')) < w.from && (plain ? (STILL_CANON.test(m[0]) && !SAID_ANYHOW.test(m[0])) || (AT_LARGE.test(m[0]) && !(past && !FOR_NOW.test(m[0]))) : STILL_CANON.test(m[0]) || NOT_YET.test(m[0]))) return false;
        return plain ? !/\b(?:if|unless|wish\w*|hop(?:es|ed|ing)|thinks?|thought|believe[sd]?)\b/i.test(clause) : !UNREAL.test(clause + m[0]);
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
        const said = own.some(w => noteHits(w, c) || patterns(w).said.test(c));
        hit ||= said;
        return !said;
    });
    return hit && !rest.some(c => MORE.test(c) && !new RegExp(`${NOT}\\s+(?:\\w+\\s+){0,3}(?:${MORE.source})`, 'i').test(c));
}

const DENIED = new RegExp(`\\b(?:not|never|no longer|cannot|hardly|${NT})\\s*(?:\\w+\\s*)?$`, 'i');
/** What a note says of the person, unless it is taken back on the spot: "not alive any more", "could not be rescued". */
const noteHits = (w, text) => {
    const line = ` ${String(text ?? '')}`, m = patterns(w).note.exec(line);
    return !!m && !DENIED.test(line.slice(0, m.index)) && !/^\s*(?:any ?more|no more|no longer)\b/i.test(line.slice(m.index + m[0].length));
};
/** Whether a note the bot made on this person says that a what-if holds. */
export const noteSays = (w, text) => noteHits(w, text) && !UNREAL.test(String(text ?? '').slice(0, 40));
/** What each what-if says is still there; without it, it is about a death or an arrest. */
const PART_OF = { TENSEI_WHOLE: 'legs?', RAGDOLL_QUIRK: 'Quirk|Search', COMPRESS_ARM: 'arms?|hands?', MIRIO_QUIRK: 'Quirk|powers?|Permeation', REDESTRO_LEGS: 'legs?', HAWKS_WINGS: 'wings?|all (?:of )?(?:his |her |their |the )?feathers', AIZAWA_WHOLE: 'legs?|eyes?', MIRKO_WHOLE: 'arms?|legs?|limbs?', IZUKU_OFA: 'One For All|OFA|Quirks?', BAKUGO_WHOLE: 'arms?|heart', HAWKS_QUIRK: 'Quirk|Fierce Wings', ENDEAVOR_ARM: 'arms?', JIRO_EAR: 'ears?|jacks?' };
const LOST = '(?:lost|loses|lacks|gone|missing|severed|amputated|cut off|torn off|ripped off|burn(?:ed|t)(?: off| away| to\\w*)?|destroyed|crushed|erased|stolen|blinded|without|no)';
const UNDONE = /(?:\b(?:not|never|nearly|almost|no longer|thought|believed|presumed|supposedly|officially|pretends? to be)\s+(?:\w+\s+)?|n[’']t\s+(?:\w+\s+)?)$/i;
/** "never survived", "did not make it", "no longer alive", "could not be saved". "Never made it to the meeting" is no death. */
const NEVER = `(?:never|not|no longer|${NT})\\s+(?:(?:even|quite|really|actually|ever|\\w+ly)\\s+)?`, ends = more => `(?=\\s*(?:$|[,;.!)])|\\s+(?:${more})\\b)`;
const NOT_ALIVE = `${NEVER}(?:surviv(?:e|ed)\\b|(?:alive|living)\\b(?!\\s+(?:with|in|at|on|under|alone|by)\\b)|lived?${ends('through|to see')}|pull(?:ed)? through\\b|ma(?:k|d)e it${ends('out|through|alive|past|in time|after all|off|to (?:the |a |any )?(?:hospital|safety|surgery|doctors?)')}|(?:be |been )?(?:saved|revived)${ends('in time|after all')}|(?:be |been )?rescued\\s+(?:in time|after all)\\b)`;
const NOT_FREE = `${NEVER}(?:(?:escaped?|g[eo]t away)${ends('from|after all|in time')}|(?:free|at large)\\b)`;
/** Where a note begins to say something of the person: at its start, behind a comma, behind "but". */
const OPENS = who => `(?:^|[,;.(]|\\b(?:but|and|then)\\b)\\s*(?:(?:he|she|they|who|is|was|were|has|had|been|did|could|can|now|then|later|actually|really|finally|already|found|confirmed|officially|sadly|unfortunately|eventually|in the end|shot|stabbed|${who})\\s+)*`;
const denials = new Map();
/** Whether a later note on this person takes the what-if back: "dead" after "alive", "both wings gone". An empty one is "back to normal". */
export function noteDenies(w, text) {
    const line = String(text ?? '').trim();
    if (!line) return true;
    if (!denials.has(w.id)) {
        const part = PART_OF[w.id];
        denials.set(w.id, new RegExp(w.dead ? `${OPENS(w.who)}(?:(?:dead|died|dies|deceased|passed away|perished|succumbed|bled (?:out|to death)|(?:killed|murdered)(?=\\s*(?:$|[,;.)]|(?:by|in|at|on|during|when|after|while|for|with|off)\\b)))\\b|${NOT_ALIVE})` : part ? `\\b${LOST}\\b(?:\\s+(?!and\\b|but\\b)[\\w'’-]+){0,3}?\\s+(?:${part})\\b|\\b(?:${part})\\b(?:\\s+(?!and\\b|but\\b|not\\b|never\\b)[\\w'’-]+){0,3}?\\s+${LOST}\\b${/Quirk|One/.test(part) ? '|\\b[Qq]uirkless\\b' : ''}`
            : w.says.includes(FREE) ? `${OPENS(w.who)}${NOT_FREE}|\\b(?:captured|caught|arrested|imprisoned|jailed|in (?:police )?custody|in prison|in Tartarus|behind bars|locked up)\\b` : '(?!)', 'i'));
    }
    const m = denials.get(w.id).exec(line);
    return !!m && !UNDONE.test(line.slice(0, m.index));
}

const DEAD = `(?:dead(?!\\s+(?:tired|set|serious|certain|sure|weight|silent|quiet|drunk|asleep|last|on (?:his|her|their|my)))|died|dies|deceased|passed away|perished|succumbed|bled (?:out|to death)|(?:burn(?:ed|t)|beaten|crushed|frozen|tortured|starved) to death|(?:turned|crumbled|decayed|reduced) (?:in)?to (?:dust|ash(?:es)?|nothing)|beheaded|decapitated|(?:killed|murdered|slain|executed|assassinated)(?=\\s*(?:$|[,;.:)]|[–—-]|(?:by|in|at|on|during|when|after|while|for|with|off|last|this|that|before|instead)\\b)))\\b`;
const deaths = new Map();
/**
 * Whether these words say of a person that they are dead: "dead, Hawks killed him", "found dead", "no longer alive". Not
 * "killed two High-Ends", "almost died", "believed dead" or "dead, then brought back by Eri".
 * @param {string} text
 * @param {string[]} [names] What the person may be called in it
 */
export function saysDead(text, names = []) {
    const line = String(text ?? '').trim(), who = names.map(n => String(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') || '(?!)';
    if (!deaths.has(who)) { if (deaths.size > 200) deaths.clear(); deaths.set(who, new RegExp(`${OPENS(who)}(?:${DEAD}|${NOT_ALIVE})`, 'i')); }
    const m = deaths.get(who).exec(line);
    return !!m && !/\b(?:officially|legally|publicly|supposedly|allegedly|presumed|believed|thought|nearly|almost|pretend\w*)\b/i.test(line.slice(0, m.index + m[0].length))
        && !/\b(?:(?<!(?:not|longer|n[’']t) )alive|revived|resurrected|brought back|came back|back to life|fak(?:e|ed|ing)|staged)\b/i.test(line);
}

/** What may stand behind the words for a death, so that nobody counts as dead who did it to somebody else: "stabbed to death a guard". */
const DEATH_ENDS = String.raw`(?=\s*(?:$|[,;.:)]|(?:by|in|at|on|during|when|after|while|for|with|before|near|inside|under|outside|beside|alone|as|to|last|this|that|saving|protecting|defending|fighting|shielding|trying)\b))`;
/** Ways to say it that saysDead does not know. */
const DEATHS = [
    String.raw`(?:stabbed|shot|choked|strangled|suffocated|smothered|battered|bludgeoned|trampled|hacked|slashed|clubbed|kicked|mauled|electrocuted|drained|torn|bled|fell|fallen|falls|plunged|plummeted|jumped|leapt|thrown|dropped|dragged) to (?:(?:his|her|their) )?death${DEATH_ENDS}`,
    String.raw`(?:killed|murdered|slain) (?:instantly|outright|on the spot|saving|protecting|defending|shielding|fighting|trying|covering)\b`,
    String.raw`lost (?:his|her|their) (?:own )?life${DEATH_ENDS}`, String.raw`(?:gave|laid down) (?:his|her|their) (?:own )?life(?=\s*(?:$|[,;.)]|(?:for|so|in|at|on|saving|protecting|defending|shielding|to (?:save|protect|defend|shield|stop|hold|cover|buy|let|free))\b))`,
    String.raw`(?:(?:his|her|their) )?death (?:(?:is|was|has been) )?confirmed\b`, String.raw`pronounced dead\b`, String.raw`fatally (?:shot|stabbed)\b`,
    String.raw`drowned(?=\s*(?:$|[,;.)]|(?:by|at sea|when|while|during|in the (?:sea|ocean|river|lake|flood|harbor|bay|water|sewers?))\b))`,
    String.raw`(?:(?:his|her) )?head (?:torn|blown|cut|ripped|bitten|chopped) off\b`,
].join('|');
/** And those that are as often said of an arm, a glove or a friendship: only of the person, and with who did it. "Left arm gone, decayed by Shigaraki" is an injury. */
const TORN = String.raw`(?:(?:torn|ripped|blown) (?:apart|to (?:pieces|shreds|bits)) by(?! (?:(?:his|her|the|their) )?(?:guilt|grief|doubts?|remorse|shame|love|worry|loyalt\w+|press|media|crowd|heart|mind))|(?:disintegrated|vaporized|dusted|decayed) by)\b`;
const DEATH_OPENS = '(?:is|was|were|has|had|been|be|got|then|later|finally|already|sadly|eventually|confirmed|found|he|she|they|who)';
const RE_DEATHS = new RegExp(String.raw`(?:^|[,;.:(]|\b(?:but|and|then)\b)\s*(?:${DEATH_OPENS}\s+)*(?:${DEATHS})`, 'i'), RE_TORN = new RegExp(String.raw`^\W*(?:${DEATH_OPENS}\s+)*${TORN}`, 'i'), RE_KIA = /(?:^|[,;.:(])\s*KIA(?=\s*(?:$|[,;.)]|(?:at|in|by|during|on|while)\b))/;
const RE_UNSURE = /\b(?:officially|legally|publicly|supposedly|allegedly|presumed|believed|thought|nearly|almost|pretend\w*|not|never|would|could|might|half)\b/i;
const RE_ALIVE = /(?<!\b(?:not|never|longer|n[’']t) )\b(?:alive|surviv(?:es|ed|ing)(?! by\b)|revived|resurrected|brought back|(?:comes?|came) back|back (?:to life|from the dead)|fak(?:e|ed|ing)|staged|awake|wakes?|woke|conscious|breathing|undone|rewound)\b|\b(?:not (?:really |actually )?dead|never (?:really |actually )?died|did(?: not|n[’']t) die)\b/i;
/**
 * What is noted of somebody who is dead: where the body is, who mourns. Not "body healed", "remains at U.A.", "carried Midnight's body". With any
 * other note they are about again: "in intensive care", "knocked out", "engaged to Ren".
 */
const RE_BURIED = /(?<!['’]s )\b(?:corpse|ashes|autopsy|(?<!\b(?:at|attend(?:s|ed|ing)?|visit(?:s|ed|ing)?|during|after|before|to|from|by|plans?|planning|speaks at|spoke at) (?:the |a |an )?)(?:grave|tomb|coffin|funeral|burial|memorial)|(?:lifeless |dead )?bod(?:y|ies)(?![^,;.]*\b(?:heal\w*|recover(?:s|ing)|ach\w*|hurt\w*|sore|strong\w*|weak\w*|failing|regenerat\w*|intact|respond\w*|tired|trembl\w*|shak\w*|bandag\w*|bruis\w*|broken|changed|enhanced|modified|scar\w*|wound\w*|covered in|full of)\b)|remains (?:were|was|are|found|buried|brought|taken|recovered|returned|never|cremated|identified))\b|\b(?:cremated|buried(?! (?:under|beneath|alive|in (?:work|rubble|debris|paperwork)))|laid to rest|(?:in|at|to) the morgue|(?:mourned|avenged|grieved|remembered) by|survived by|posthumous\w*)\b|\b(?:secrets?|past|crimes?|identity|name|betrayal|story|deeds)\b[^,;.]*\b(?:exposed|revealed|cleared|made public|known|told)\b|^\W*(?:(?:his|her|their|the) )?death\b/i;
const BODY = '(?:lifeless |dead )?body|corpse|remains|ashes|grave|tomb|coffin|funeral|burial|memorial|death';
const escaped = names => names.map(n => String(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
/**
 * The words without what they say of somebody else: "mourns Midnight, who was killed at Gunga" makes nobody dead but Midnight. Behind the
 * person's own name it stays.
 */
function aboutThem(text, names) {
    const line = String(text ?? '').replace(/\s+[–—-]+\s+/g, ', ').replace(/\bdead (?:inside\b|to (?:me|us|him|her|them|his|the|their|everyone)\b)/gi, '');
    const own = names.length && /\bwho/i.test(line) ? new RegExp(`(?:^|[^\\p{L}])(?:${escaped(names)})\\s*$`, 'iu') : null;
    return line.replace(/,?\s+who(?:se)?\b[^,;.]*/gi, (m, at) => { const before = line.slice(Math.max(0, at - 60), at); return !before.trim() || own?.test(before) ? m : ''; })
        .replace(/\b((?:mourn|griev|aveng)(?:s|es|ed|ing)\b(?! by\b)[^,;.]*),[^,;.]*/gi, '$1');
}
/** Whether these words say of a person that they are dead. In one of the player's facts (`fact`) the person has to stand there by name. */
export function saysDeath(text, names, fact = false) {
    const line = aboutThem(text, names);
    if (saysDead(line, names)) return true;
    if (RE_ALIVE.test(line)) return false;
    const m = fact ? new RegExp(`(?<![\\p{L}-])(?:${escaped(names)}),?\\s+(?:${DEATH_OPENS}\\s+)*(?:${DEATHS}|${TORN})`, 'iu').exec(line) : RE_DEATHS.exec(line) ?? RE_TORN.exec(line) ?? RE_KIA.exec(line);
    return !!m && !RE_UNSURE.test(line.slice(0, m.index + m[0].length));
}
/**
 * What a note on somebody says of whether they are dead. A death stands while later notes are about the body or the mourning ("body
 * carried below deck by Ren", "funeral held in Musutafu"), and ends with any other. A note without words is "back to canon".
 * @returns {boolean|null} null when it leaves that as it was
 */
export function deathNoted(text, names) {
    const says = String(text ?? '').trim();
    if (!says) return false;
    if (saysDeath(says, names)) return true;
    return !RE_ALIVE.test(says) && RE_BURIED.test(says) && RE_BURIED.test(says.replace(new RegExp(`(?<![\\p{L}-])(?:${escaped(names)})['’]s (?=(?:${BODY})\\b)`, 'giu'), '')) ? null : false;
}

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
 * @param {string[]} [x.declared] What the bot's latest MHA_BRANCHES comment says
 * @param {Map<string, number>} [x.declaredAt] The reply in which it first said so
 * @param {string[]} [x.facts] The player's facts of this story
 * @param {string} [x.persona] The persona's text
 * @param {string} [x.setup] The player's first messages
 * @param {number|null} [x.startsAt] The period of the bot's first reply
 * @param {number|null} [x.now] The period the story is in
 * @param {{name: string, text: string, place: number|null, at: number}[]} [x.notes] The bot's Changed notes, oldest first
 * @param {{id: string, yes: boolean, at: number, name: string}[]} [x.answers] Its answers to whether a turning point happened, oldest first
 * @param {(name: string, w: object) => boolean} [x.isAbout] Whether a name in a note is this what-if's person
 * @param {(w: object) => number} [x.stood] In how many replies after the turning point the person was in the scene
 * @returns {Map<string, string>} The ids that are on, each with where that comes from
 */
export function activeWhatIfs(x) {
    const out = new Map();
    const off = new Set(x.off ?? []);
    // The bot's newest word on a what-if's person: "alive" is over once "dead" or "back to normal" follows.
    const noted = (w, counts) => (x.notes ?? []).filter(n => x.isAbout?.(n.name, w) && counts(n)).map((n, i, all) => {
        // "Back to normal" ends what was noted last: after a broken arm that is the arm, and not the life that was saved before.
        const was = n.text ? '' : all.slice(0, i).filter(o => o.name === n.name).at(-1)?.text;
        const no = noteDenies(w, n.text) && !(was && !noteSays(w, was)), yes = noteSays(w, n.text);
        return { at: n.at, yes: yes && (w.dead || !no), no: no && !(w.dead && yes) };
    }).filter(n => n.yes || n.no).at(-1);
    const inTime = w => n => n.place === null || n.place >= w.from;
    const put = (id, from) => { if (!off.has(id) && !out.has(id)) out.set(id, from); };
    for (const id of x.on ?? []) put(id, 'you');
    for (const w of WHAT_IFS) {
        if (off.has(w.id) || out.has(w.id)) continue;
        const early = typeof x.startsAt === 'number' && x.startsAt < w.from;
        if ((x.facts ?? []).some(line => saysSo(w, line, true, early, typeof x.now === 'number' && x.now > w.from))) { put(w.id, 'your facts'); continue; }
        if (saysSo(w, x.persona, false, early)) { put(w.id, 'your persona'); continue; }
        if (saysSo(w, x.setup, false, early)) { put(w.id, 'your first messages'); continue; }
        // The bot's word: its answer when it was asked, or what it noted by itself, whichever is later.
        const answers = (x.answers ?? []).filter(a => a.id === w.id);
        const last = answers.at(-1);
        const note = noted(w, inTime(w));
        if (note?.no && note.at > (last?.at ?? -1)) continue;
        if (last && !last.yes && (!w.needs || new Set(answers.filter(a => !a.yes).map(a => a.name)).size >= w.needs || new RegExp(`^(?:${w.who})$`, 'u').test(last.name))) { put(w.id, 'the bot\'s answer'); continue; }
        if (note?.yes && !(last?.yes && last.at > note.at)) { put(w.id, 'the bot\'s note'); continue; }
        if (last?.yes) continue;
        if (w.dead && (x.stood?.(w) ?? 0) >= STANDS_THERE) put(w.id, 'the scenes so far');
    }
    for (const id of x.declared ?? []) {
        // All Might has one killer: what the player has switched on stands against what the bot declares.
        if ((ONE_OF.get(id) ?? []).some(other => out.has(other))) continue;
        // And what has come to an end since is over: Eri has been found.
        const end = BRANCH_ENDS[id], note = end && (x.notes ?? []).filter(n => n.text && end[0].test(String(n.name))).at(-1);
        if (note && note.at > (x.declaredAt?.get(id) ?? Infinity) && isOver(end[1], note.text)) continue;
        // The same goes for a what-if whose person the bot has noted as dead since. Somebody killed before canon's turning point is dead by then as well.
        const w = BY_ID.get(id), word = w && noted(w, n => inTime(w)(n) || (w.dead && !!n.text));
        if (word?.no && word.at > (x.declaredAt?.get(id) ?? Infinity)) continue;
        put(id, 'the bot');
    }
    return out;
}
