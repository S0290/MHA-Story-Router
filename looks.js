/**
 * Which look the Hero notebook wears: day or night on the heroes' side, the hideout on the villains', the rooftops for a vigilante.
 * No imports from SillyTavern, so it can be tested in Node.
 */

export const LOOKS = Object.freeze(['day', 'night', 'vigilante', 'villain']);
export const NOTEBOOK_DEFAULTS = Object.freeze({ notebookLook: 'auto', notebookButton: true, placePictures: true, episodePictures: true, sceneBar: true });

const VILLAIN_GROUPS = 'League of Villains|Vanguard Action Squad|(?:Paranormal|Meta) Liberation (?:Front|Army)|\\bPLF\\b|\\bMLA\\b|\\bLOV\\b|Shie Hassaikai|Eight Bullets|Black Regiment|Creature Rejection Clan|Humarise|Gollini|Villain Factory|All For One';
const RE_VILLAIN = new RegExp(`${VILLAIN_GROUPS}|(?<!\\b(?:anti|vs\\.?|versus|against|hunting|fighting|former|ex)[- ])\\bvillain(?:s|ess)?\\b(?!\\s+hunt)|\\byakuza\\b`, 'i');
const RE_HERO = /\bU\.? ?A\.?(?=\s|$|[,;)·])|\bhero(?:es|ine)?\b|\bagency\b|\bpolice\b|\bsidekick\b|\bClass [1-3]-[A-K]\b|\b(?:Shiketsu|Ketsubutsu|Isamu|Seijin|Seiai)\b|\bcivilian\b/i;
const RE_GROUP = new RegExp(VILLAIN_GROUPS, 'i');
const RE_VIGILANTE = /(?<!\b(?:anti|vs\.?|versus|against|hunting|former|ex)[- ])\bvigilant(?:e|ism)\b|\bNaruhata Vigilantes\b/i;
const RE_UNDERCOVER = /\bunder ?cover\b|\binfiltrat|\bdouble agent\b|\bmole for (?:the )?(?:heroes|Commission|police)\b/i;
/** Where the words on what somebody has left end: "Former hero | turned villain", "Former student | and member of the League", "Defected from the heroes | to the League". */
const SINCE = '\\s+(?:turned|now|who\\s+(?:(?:has|have|later|then|since|recently)\\s+)*(?:joined|turned|became|become|works?|serves?)|(?:and|but)\\s+(?:(?:is|now|since|then|later)\\s+)*(?:(?:an?|the)\\s+)?(?:(?:current|active|new|secret|full|founding|core|proud|loyal)\\s+)*(?:member|part|leader|recruit|joined|villain|commander|lieutenant))\\b';
/** "Former U.A. student and League of Villains recruit": a group behind "and" is where they are now, unless they have left two at once ("former League of Villains and Shie Hassaikai member"). */
const AND_NOW = `(?<!(?:${VILLAIN_GROUPS}))\\s+(?:and|but)\\s+(?:(?:an?|the|now|current|new|active)\\s+)*(?:${VILLAIN_GROUPS})\\s+(?:recruit|member|ally|operative|agent|lieutenant|commander|leader|villain|associate|supporter)\\b`;
const OVER_TO = `\\s+(?:to|for)\\s+(?:(?:join|follow|serve|work|fight|side)\\w*\\s+(?:for\\s+|with\\s+)?)?(?:(?:the|a|an)\\s+)?(?:${VILLAIN_GROUPS}|villains?\\b)`;
// "(former U.A. student · Class 1-A)", "formerly League of Villains; ...", "Reformed villain": what somebody has left does not count.
const RE_LEFT = new RegExp(`\\((?:[^()]*?\\b)?(?:former(?:ly)?|ex-|reformed|redeemed|defected from)[^()]*\\)|\\b(?:former(?:ly)?|ex-|reformed|redeemed|one-?time)\\s*(?:(?!${SINCE}|${AND_NOW})[^();,·|])*|\\bvillain(?:ess)?[- ]turned\\b\\s*[^();,·|]*|\\b(?:defected from|deserted|ran away from)\\s*(?:(?!${SINCE}|${OVER_TO})[^();,·|])*`, 'gi');
/**
 * Villains who are only named: a task force, whoever holds somebody captive or is being looked for. It says nothing of the side
 * the player is on. ("Fighting for the League of Villains" does, and "Combat medic for the League of Villains".)
 */
const RE_ONLY_NAMED = new RegExp([
    `(?:\\bvillains?|\\b(?:${VILLAIN_GROUPS}))['’]?s?\\s+(?:(?:special|joint)\\s+)?(?:task ?force|attacks?|incidents?|rehabilitation|containment|investigations?|cases?|studies|crimes?)\\b[^()·|;,]*`,
    '\\bteam\\s+[A-K]\\s*[(:–—-]\\s*villains?\\b', '\\b(?:role-?)?play(?:s|ing)?\\s+(?:the\\s+|an?\\s+)?villains?\\b[^()·|;,]*',
    '\\b(?:captives?|hostages?|prisoners?|victims?|targets?|survivors?)\\s+(?:of|by|from)\\s+[^()·|;,]*', '\\b(?:kidnapped|abducted|captured|taken|held|hunted|wanted|saved|rescued|attacked|threatened)\\s+(?:\\w+\\s+)?by\\s+[^()·|;,]*',
    `\\b(?:against|versus|(?:rescued|saved|freed|liberated|escaped|fled)\\s+from)\\s+(?:the\\s+)?(?:${VILLAIN_GROUPS}|villains?\\b)[^()·|;,]*`,
    `\\b(?:investigat|hunt|track|fight|pursu|monitor|combat)(?:e|es|ing|ting|s)?\\s+(?:(?!(?:for|alongside|beside|with|under|as|on|in|behalf|to)\\b)[^()·|;,\\s]+\\s+){0,6}?(?:the\\s+)?(?:${VILLAIN_GROUPS}|villains?\\b)[^()·|;,]*`,
].join('|'), 'gi');
/** The villains' side in an exercise, "Class 1-A (Villain Team)", or people who deal with them, "police, League of Villains unit". */
const RE_MAYBE_NAMED = new RegExp(`(?:\\bvillains?|\\b(?:${VILLAIN_GROUPS}))['’]?s?\\s+(?:teams?|side|roles?|units?|response|experts?|analysts?|research\\w*)\\b[^()·|;,]*`, 'gi');
const RE_EXERCISE = /\b(?:trial|exercise|training|mock|practical|simulation|drill|lesson|class|team [a-k])\b/i;
/** Without them, where the rest of the line says that this is a hero, a student or the police: "League of Villains, unit leader" is one of the villains. */
const withoutNamed = text => { const left = text.replace(RE_ONLY_NAMED, ' '), rest = left.replace(RE_MAYBE_NAMED, ' '); return rest !== left && (RE_HERO.test(rest) || RE_EXERCISE.test(rest)) ? rest : left; };
/** "Civilian · sister of a villain": with a side of their own beside it, the family says nothing either. */
const RE_FAMILY = /\b(?:son|daughter|child|brother|sister|twin|father|mother|husband|wife|cousin|nephew|niece|grand\w+)\s+(?:of|to)\s+[^()·|;,]*/gi;

/** The people of canon who stand on the villains' side, for a player who plays one of them and has no Affiliation line yet. */
const VILLAINS = new RegExp(`^(?:${[
    'Himiko Toga', 'Toga', 'Dabi', 'Toya Todoroki', 'Tomura Shigaraki', 'Shigaraki', 'Tenko Shimura', 'Jin Bubaigawara', 'Twice', 'Mr\\.? Compress', 'Atsuhiro Sako', 'Spinner', 'Shuichi Iguchi',
    'Magne', 'Kenji Hikiishi', 'Muscular', 'Moonfish', 'Mustard', 'Kurogiri', 'All For One', 'Kyudai Garaki', 'Giran', 'Overhaul', 'Kai Chisaki', 'Chronostasis', 'Mimic', 'Kendo Rappa', 'Rikiya Katsukame',
    'Re-Destro', 'Rikiya Yotsubashi', 'Destro', 'Skeptic', 'Trumpet', 'Geten', 'Curious', 'Stain', 'Chizome Akaguro', 'Gentle Criminal', 'Gentle', 'La Brava', 'Gigantomachia',
    'Nine', 'Slice', 'Chimera', 'Mummy', 'Wolfram', 'Flect Turn', 'Dark Might', 'Number Six', 'Queen Bee', 'Hood',
].join('|')})$`, 'i');
/** And those who are neither: heroes without a license. */
const VIGILANTES = /^(?:Koichi(?: Haimawari)?|(?:The )?(?:Sky)?Crawler|Nice Guy|Kazuho(?: Haneyama)?|Pop[ ☆★]?Step|Iwao Oguro|Knuckleduster|Stendhal)$/i;
const RE_PLAYS_VIGILANTE = /^\W*vigilante\b(?=\s*(?:[,.;]|$))|^[^.\n]{0,80},\s+an?\s+(?:[\w-]+\s+){0,2}vigilante\b(?!['’]s)|\b(?:is|as|am|being|become|became|becomes)\s+(?:an?|the)\s+(?:[\w-]+\s+){0,2}vigilante\b|\bvigilante (?:name|identity|work|activity)\b/i;
const RE_PLAYS_VILLAIN = new RegExp(`^\\W*(?:[\\w-]+\\s+)?villain(?:ess)?\\b(?=\\s*(?:[,.;]|$))|^[^.\\n]{0,80},\\s+an?\\s+(?:[\\w-]+\\s+){0,2}villain(?:ess)?\\b(?!['’]s|\\s*(?:hunter|hater|fan|expert|analyst|researcher|attack|victim))|\\b(?:is|as|am|being|become|became|becomes)\\s+(?:an?|the)\\s+(?:[\\w-]+\\s+){0,2}villain(?:ess)?\\b(?!\\s*(?:hunter|hater))|\\b(?:member|leader|part|recruit|lieutenant|commander|advis[eo]r|student|successor|heir|son|daughter)\\s+(?:of|for|to)\\s+(?:the\\s+)?(?:${VILLAIN_GROUPS})|\\b(?:joined|joins|works? for|serves?)\\s+(?:the\\s+)?(?:${VILLAIN_GROUPS})`, 'i');
/** "His brother became a villain.", "her father, a villain": somebody in the family, and not the player. */
const RE_KIN_VILLAIN = /\b(?:his|her|their|my|your|whose)\s+(?:[\w-]+\s+){0,2}?(?:brother|sister|sibling|twin|father|mother|dad|mom|mum|parent|uncle|aunt|cousin|grand\w+|friend|partner|boyfriend|girlfriend|husband|wife|son|daughter|teacher|mentor|rival)s?\b(?:,|(?:\s+(?!(?:and|but|so|then)\b)[\w'’-]+){0,3}?\s+(?:is|was|are|were|became|becomes?|turned|being|as))\s+(?:an?\s+|the\s+)?(?:[\w-]+\s+){0,2}?villain(?:ess|s)?\b/gi;
const RE_NOT_VILLAIN = /\b(?:not|never|no longer|isn'?t|wasn'?t|pretend(?:s|ing)? to be)\s+(?:\w+\s+){0,2}villain/i;

/**
 * The side the player is on. What the HUD says last counts most: a hero of canon can have gone over in this story.
 * @param {{affiliation?: string, player?: {name?: string|null, text?: string}|null, persona?: string}} from
 * @returns {{side: 'hero'|'villain'|'vigilante', by: 'affiliation'|'player'|'persona'|'nothing'}}
 */
export function sideOf({ affiliation = '', player = null, persona = '' } = {}) {
    const whole = String(affiliation ?? '').replace(RE_LEFT, ' ');
    if (RE_UNDERCOVER.test(whole)) return { side: 'hero', by: 'affiliation' };
    const mine = withoutNamed(whole), alone = mine.replace(RE_FAMILY, ' '), line = RE_HERO.test(alone) ? alone : mine;
    // "Vigilante, hunts villains": the word alone does not make a villain of a vigilante, a villains' group does.
    if (RE_VIGILANTE.test(line) && !RE_GROUP.test(line)) return { side: 'vigilante', by: 'affiliation' };
    if (RE_VILLAIN.test(line)) return { side: 'villain', by: 'affiliation' };
    if (RE_HERO.test(line)) return { side: 'hero', by: 'affiliation' };
    const said = String(player?.text ?? '').replace(RE_ONLY_NAMED, ' ');
    if (said && !RE_NOT_VILLAIN.test(said) && RE_VILLAIN.test(said.replace(RE_LEFT, ' '))) return { side: 'villain', by: 'player' };
    if (said && RE_VIGILANTE.test(said.replace(RE_LEFT, ' '))) return { side: 'vigilante', by: 'player' };
    if (player?.name) return { side: /\bhero\b/i.test(said) ? 'hero' : VILLAINS.test(player.name) ? 'villain' : VIGILANTES.test(player.name) ? 'vigilante' : 'hero', by: 'player' };
    const text = String(persona ?? '').slice(0, 6000).replace(RE_KIN_VILLAIN, ' ');
    if (RE_PLAYS_VILLAIN.test(text) && !RE_NOT_VILLAIN.test(text)) return { side: 'villain', by: 'persona' };
    if (RE_PLAYS_VIGILANTE.test(text)) return { side: 'vigilante', by: 'persona' };
    return { side: 'hero', by: 'nothing' };
}

/** Whether it is night in the story, from the HUD's Time line ("Late May, Night (21:42)", "3:48 PM", "Nightfall"). */
export function isNight(time) {
    const text = String(time ?? '');
    const clock = /\b(\d{1,2})[:.](\d{2})\s*([ap])?\.?m?\b/i.exec(text);
    if (clock && Number(clock[1]) < 24 && Number(clock[2]) < 60) {
        let hour = Number(clock[1]);
        if (clock[3]) hour = (hour % 12) + (clock[3].toLowerCase() === 'p' ? 12 : 0);
        return hour >= 19 || hour < 5;
    }
    if (/\b(?:morning|noon|afternoon|midday|dawn|day ?break|sunrise)\b/i.test(text)) return false;
    return /\b(?:night|nightfall|midnight|evening|dusk|after dark)\b/i.test(text);
}

/** The look to wear: the one chosen by hand, else by side and time of day. */
export function lookNow(chosen, from) {
    if (LOOKS.includes(chosen)) return chosen;
    const { side } = sideOf(from);
    if (side !== 'hero') return side;
    return isNight(from?.time) ? 'night' : 'day';
}
