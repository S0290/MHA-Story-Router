/**
 * The quick start: who one can be in which period, and the first message that comes of the form in the notebook.
 * The message is plain English that any card understands; a card with a start command of its own gets that in front.
 */

/** Main story by number, the others by their family: [from, to] or a test of the period's code. */
const inStory = (from, to) => era => { const n = /^MHA-(\d+)$/.exec(era)?.[1]; return n !== undefined && Number(n) >= from && Number(n) <= to; };
const VIG = /^MHA-VIG-\d/, FILM = /^MHA-FILM-/, EARLIER = /^MHA-VIG-FB-/;
const any = (...tests) => era => tests.some(t => (typeof t === 'function' ? t(era) : t.test(era)));

/** [group, what the list says, what the message says, when] */
const ROLES = [
    ['School', 'Student in Class 1-A', 'an original student of U.A.\'s Hero Course in Class 1-A', any(inStory(2, 22), FILM)],
    ['School', 'Student in Class 1-B', 'an original student of U.A.\'s Hero Course in Class 1-B', any(inStory(2, 22), FILM)],
    ['School', 'Student in the year of Izuku Midoriya', 'an original student of U.A.\'s Hero Course, in the same year as Izuku Midoriya', inStory(23, 23)],
    ['School', 'Applicant for the U.A. entrance exam', 'an original character who wants to pass the U.A. entrance exam', inStory(0, 1)],
    ['School', 'Student in General Studies', 'an original General Studies student at U.A.', inStory(2, 23)],
    ['School', 'Student in the Support Course', 'an original Support Course student at U.A. who builds gear', inStory(2, 23)],
    ['School', 'Student in the Management Course', 'an original Management Course student at U.A.', inStory(2, 23)],
    ['School', 'Student at Shiketsu, Ketsubutsu or another hero school', 'an original hero student from another school than U.A.', inStory(2, 23)],
    ['School', 'Student at U.A., eight years later', 'an original student at U.A., eight years after the war', inStory(24, 24)],
    ['School', 'Teacher or staff at U.A.', 'an original member of U.A.\'s staff', any(inStory(0, 24), /^MHA-VIG-FB-01$/)],
    ['School', 'Student in the year of Shota Aizawa', 'an original U.A. student in the year of Shota Aizawa', /^MHA-VIG-FB-01$/],
    ['Hero work', 'Pro Hero', 'an original licensed Pro Hero', any(inStory(0, 24), VIG, FILM, /^MHA-VIG-FB-0[124567]$/)],
    ['Hero work', 'Sidekick at an agency', 'an original sidekick at a hero agency', any(inStory(0, 24), VIG, FILM, /^MHA-VIG-FB-0[1267]$/)],
    ['Hero work', 'Police officer or detective', 'an original police detective', any(inStory(0, 24), VIG, FILM, /^MHA-VIG-FB-0[24567]$/)],
    ['Hero work', 'Paramedic or doctor', 'an original medic', any(inStory(0, 24), VIG, FILM)],
    ['Hero work', 'Hero Public Safety Commission', 'an original agent of the Hero Public Safety Commission', any(inStory(0, 18), VIG)],
    ['Hero work', 'Hero from abroad', 'an original foreign hero who works in Japan', inStory(0, 24)],
    ['Underworld', 'Member of the League of Villains', 'an original member of the League of Villains', inStory(4, 16)],
    ['Underworld', 'Member of the Paranormal Liberation Front', 'an original member of the Paranormal Liberation Front', inStory(17, 22)],
    ['Underworld', 'Member of the Meta Liberation Army', 'an original member of the Meta Liberation Army', inStory(9, 16)],
    ['Underworld', 'Member of the Shie Hassaikai', 'an original member of the Shie Hassaikai', inStory(6, 11)],
    ['Underworld', 'Escaped prisoner', 'an original villain who has escaped from prison', inStory(19, 22)],
    ['Underworld', 'Villain of your own', 'an original villain who belongs to nobody', any(inStory(0, 24), VIG, FILM, /^MHA-VIG-FB-0[24567]$/)],
    ['Underworld', 'Broker or black-market dealer', 'an original broker on the black market', any(inStory(0, 24), VIG, /^MHA-VIG-FB-0[2467]$/)],
    ['Underworld', 'Fighter in the underground arena', 'an original fighter in the underground arena', /^MHA-VIG-FB-02$/],
    ['Underworld', 'Follower of All For One', 'an original follower of All For One', /^MHA-VIG-FB-0[34]$/],
    ['On your own', 'Vigilante', 'an original vigilante without a licence', any(inStory(0, 24), VIG, /^MHA-VIG-FB-0[2467]$/)],
    ['On your own', 'One of those who resist All For One', 'an original character who resists All For One', /^MHA-VIG-FB-0[34]$/],
    ['Ordinary life', 'Resident of Naruhata', 'an original resident of Naruhata', VIG],
    ['Ordinary life', 'Student at a university', 'an original university student', any(VIG, inStory(0, 24))],
    ['Ordinary life', 'Resident of the place', 'an original resident of the place the film is set in', FILM],
    ['Ordinary life', 'Civilian', 'an original civilian', () => true],
    ['Ordinary life', 'Reporter or streamer', 'an original reporter', any(inStory(0, 24), VIG, FILM)],
    ['Ordinary life', 'Volunteer in a shelter', 'an original civilian who helps in an evacuation shelter', inStory(18, 23)],
];

/** Who one can be in a period: [{group, name, text}]. */
export const rolesIn = era => ROLES.filter(([, , , when]) => (typeof when === 'function' ? when(era) : when.test(era))).map(([group, name, text]) => ({ group, name, text }));

/** How close to canon the story stays: [what the list says, what the message says]. */
export const FREEDOMS = Object.freeze([
    ['', 'Canon goes on around me', ''],
    ['near', 'Stay close to canon', 'Canon path on.'],
    ['free', 'Free play: nothing big from canon starts by itself', 'Sandbox.'],
]);

const line = text => String(text ?? '').replace(/\s+/g, ' ').trim();
const stop = text => (!text || /[.!?…]["”']?$/.test(text) ? text : `${text}.`);
/** A name that is not one: what SillyTavern calls a player who has not said who they are. */
export const RE_NO_NAME = /^(?:user|you|me|player|anon(?:ymous)?|\{\{user\}\}|\[?unnamed(?: persona)?\]?)?$/i;

/**
 * The first message.
 * @param {object} choice
 * @param {string} choice.era The period's code
 * @param {string} [choice.period] What the period is called
 * @param {string} [choice.moment] The title of the episode to begin with
 * @param {'own'|'canon'} choice.who
 * @param {string} [choice.name] The name of the player's character, or of the person from canon
 * @param {string} [choice.role] For a character of one's own: who that is, one of ROLES or in the player's own words
 * @param {'told'|'none'|'choose'|'persona'} [choice.quirk]
 * @param {string} [choice.quirkText]
 * @param {string} [choice.about] More about the character, or what is different about the person from canon
 * @param {string} [choice.freedom] One of FREEDOMS
 * @param {string} [choice.changes] What went another way than in canon, one per line
 * @param {string} [command] The card's own start command
 */
export function startMessage(choice, command = '') {
    const { era, who } = choice, name = line(choice.name), about = line(choice.about), out = [];
    out.push(command || 'Let us begin a new story in the world of My Hero Academia.');
    out.push(`Start at ${era}${choice.period && choice.period !== era ? ` (${line(choice.period)})` : ''}${line(choice.moment) ? `, with "${line(choice.moment).replace(/"/g, '\'')}"` : ''}.`);
    if (who === 'canon') {
        out.push(name ? `I play ${name}. Canon Character.` : 'I play somebody from canon. Ask me who.');
        if (about) out.push(`What is different about ${name || 'them'}: ${stop(about)}`);
    } else {
        const role = line(choice.role), who = !role ? 'an original character' : /^an original\b/i.test(role) ? role : `an original character: ${role}`;
        out.push(`I play ${RE_NO_NAME.test(name) ? '' : `${name.replace(/[,.]+/g, '')}, `}${stop(who)}`);
        if (choice.quirk === 'none') out.push('I am Quirkless.');
        else if (choice.quirk === 'persona') out.push('For my Quirk, or whether I have one, go by my persona.');
        else if (choice.quirk === 'told' && line(choice.quirkText)) out.push(`My Quirk: ${stop(line(choice.quirkText))}`);
        else out.push('Choose a Quirk that suits me, and tell me in the first scene what it does.');
        if (about) out.push(`About me: ${stop(about)}`);
    }
    const free = FREEDOMS.find(([id]) => id === (choice.freedom ?? ''))?.[2];
    if (free || who !== 'canon') out.push(free || 'Canon Insert.');
    for (const change of changesOf(choice.changes)) out.push(`LORE-CHOICE: ${stop(change)}`);
    return out.join('\n');
}

/** What went another way than in canon, one per line. */
export const changesOf = text => String(text ?? '').split(/\r?\n/).map(line).filter(Boolean).slice(0, 12);

/** The start command a card asks for, if it has one. */
export const commandOf = texts => /\bMHA_Start_Handler\b/.exec(texts.filter(Boolean).join('\n'))?.[0] ?? '';

/** Which greeting to begin with: a card whose greetings are pages of a manual has an empty one for the story itself. -1 leaves it as it is. */
export function blankGreeting(message) {
    if (!message || message.is_user || !/MHA_Start_Handler|\bCATALOG\b/.test(String(message.mes ?? '')) || !Array.isArray(message.swipes)) return -1;
    return message.swipes.findIndex(s => typeof s === 'string' && s.trim().length <= 3);
}
