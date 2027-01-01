/**
 * The Hero notebook: the extension's window, in the manner of a hero comic. It shows what the router decided and
 * offers what the settings panel, the "This chat" fields and the slash commands offer, as cards and buttons.
 * Nothing here is sent to the bot. Everything it knows or changes goes through `api`, which index.js hands over.
 */
import { lookNow, sideOf } from './looks.js';
import { TO_NEWS, LICENSE_FIELDS } from './license.js';
import { STANDINGS, articleOn, caseNow, edition, editions, paperOf } from './news.js';
import { STATES, MOODS, CITIES, spotOn, closeUpFrame, mapPeriods, countryIn, mapIn, historyOf } from './map.js';

const PAGES = [['now', 'Now', 'fa-bolt'], ['story', 'Story', 'fa-route'], ['map', 'Map', 'fa-map-location-dot'], ['people', 'Characters', 'fa-users'], ['diary', 'Diary', 'fa-book-open'], ['news', 'News', 'fa-newspaper'], ['settings', 'Settings', 'fa-gear']];
const LOOK_NAMES = [['auto', 'Automatic', 'fa-wand-magic-sparkles'], ['day', 'Hero day', 'fa-sun'], ['night', 'Night patrol', 'fa-moon'], ['vigilante', 'Vigilante rooftop', 'fa-person-running'], ['villain', 'Villain hideout', 'fa-skull']];

/** What the periods are called on the map; a period that is not here goes by the title the book gives it. */
const PERIODS = {
    'MHA-00': 'Before U.A.', 'MHA-01': 'Entrance Exam', 'MHA-02': 'Quirk Apprehension Test', 'MHA-03': 'Battle Trial', 'MHA-04': 'U.S.J.', 'MHA-05': 'Sports Festival',
    'MHA-06': 'Vs. Hero Killer', 'MHA-07': 'Final Exams', 'MHA-08': 'Forest Training Camp', 'MHA-09': 'Hideout Raid / Kamino', 'MHA-10': 'Provisional Hero License', 'MHA-11': 'Shie Hassaikai',
    'MHA-12': 'Remedial Course', 'MHA-13': 'School Festival', 'MHA-14': 'Pro Hero', 'MHA-15': 'Joint Training', 'MHA-16': 'Meta Liberation Army', 'MHA-17': 'Endeavor Agency',
    'MHA-18': 'Paranormal Liberation War', 'MHA-19': 'Dark Hero', 'MHA-20': 'Star and Stripe', 'MHA-21': 'U.A. Traitor', 'MHA-22': 'Final War', 'MHA-23': 'Epilogue', 'MHA-24': 'Eight years later',
    'MHA-FILM-01': 'Two Heroes', 'MHA-FILM-02': 'Heroes Rising', 'MHA-FILM-03': 'World Heroes\' Mission', 'MHA-FILM-04': 'You\'re Next',
    'MHA-VIG-00': 'Naruhata beginnings', 'MHA-VIG-01': 'Stendhal', 'MHA-VIG-02': 'Senpai and the Cat-Bus', 'MHA-VIG-03': 'Narufest and Queen Bee', 'MHA-VIG-04': 'Osaka and the Factory',
    'MHA-VIG-05': 'Local team-ups', 'MHA-VIG-06': 'Sky Egg', 'MHA-VIG-07': 'Final performance', 'MHA-VIG-08': 'Naruhata lockdown', 'MHA-VIG-09': 'Recovery and the Skycrawler',
};
const GROUPS = [['Main story', /^MHA-\d+$/], ['Films', /^MHA-FILM-/], ['Vigilantes', /^MHA-VIG-\d/], ['Long before', /^MHA-VIG-FB-/]];

/** An element: h('div', {class, onclick, ...attributes}, ...children). Text always goes in as text, never as HTML. */
function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(props ?? {})) {
        if (value === undefined || value === null || value === false) continue;
        if (key === 'class') el.className = value;
        else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
        else if (key === 'value' || key === 'checked') el[key] = value;
        else el.setAttribute(key, value === true ? '' : String(value));
    }
    for (const child of children.flat(3)) if (child !== undefined && child !== null && child !== false && child !== '') el.append(child);
    return el;
}
const icon = name => h('i', { class: `fa-solid ${name}`, 'aria-hidden': 'true' });
const dim = (...text) => h('p', { class: 'mha-nb-dim' }, ...text);
const count = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** "Toga — TG05 - A place in the League" and "Himiko Toga": only what the state is. */
const stateTitle = title => String(title ?? '').replace(/^.*?\s[—–-]\s(?:[A-Z]{1,4}\d{1,3}[A-Za-z]{0,2}\s*[-–—·:]\s*)?/, '') || String(title ?? '');
const initials = name => String(name ?? '').replace(/\([^)]*\)/g, '').split(/[\s-]+/).filter(w => /^\p{L}/u.test(w)).map(w => w[0].toUpperCase()).slice(0, 2).join('') || '?';

/** What put somebody or something on the list, in plain words. */
function plainReason(reason) {
    const r = String(reason ?? '');
    if (/^chosen by the bot/.test(r)) return 'named by the bot';
    if (/^next beat/.test(r)) return 'comes next';
    if (/^pinned/.test(r)) return 'pinned by you';
    if (/^matches/.test(r)) return 'fits the moment';
    return r;
}

export function createNotebook(api) {
    let dialog = null, page = 'now', shownEra = null, query = '', waiting = false, busy = false, title = null, body = null;
    const parts = {};
    let framing = null, framed = '', framedWhen = null, wide = false;
    /** What came of adding pictures, for the people, the places and the episodes. */
    const added = { pictures: '', places: '', episodes: '', pack: '' };
    let packing = false;
    /** Which folding parts are open; what is not in here is as it is drawn. */
    const folds = new Map();
    /** The edition that is leafed to; null: the one of today. */
    let shownPaper = null;
    /** Whether the diary starts with the latest or with the beginning. */
    let latestFirst = true;
    /** What the diary shows: 'story', 'people', 'stars' or 'numbers'; the person whose history is open; what is looked for. */
    let view = 'story', shownPerson = null, sought = '';
    /** The button that is to have the keyboard after the next drawing. */
    let focusNext = '';

    const button = (text, act, { on = false, pop = false, small = false, key, label, glyph, pressed } = {}) => h('button', {
        type: 'button', class: ['mha-nb-button', on && 'mha-nb-on', pop && 'mha-nb-pop', small && 'mha-nb-small'].filter(Boolean).join(' '),
        'data-key': key, 'aria-label': label, 'aria-pressed': pressed === undefined ? undefined : String(!!pressed), onclick: act,
    }, glyph && icon(glyph), glyph && text ? ' ' : '', text);
    const toggle = (on, act, label, key) => h('button', {
        type: 'button', role: 'switch', class: `mha-nb-switch${on ? ' mha-nb-on' : ''}`, 'aria-checked': String(!!on), 'aria-label': label, 'data-key': key, onclick: act,
    }, on ? 'On' : 'Off');
    const box = (heading, ...children) => h('section', { class: 'mha-nb-box' }, heading && h('h3', {}, heading), ...children);
    const row = (left, ...right) => h('div', { class: 'mha-nb-row' }, h('div', { class: 'mha-nb-grow' }, left), ...right);
    const fold = (id, summary, open, ...children) => {
        const el = h('details', { class: 'mha-nb-fold', open: folds.has(id) ? folds.get(id) : open }, h('summary', { 'data-key': `fold-${id}` }, summary), ...children);
        el.addEventListener('toggle', () => folds.set(id, el.open));
        return el;
    };
    /** A folding part that is only filled when it is opened: a long story has hundreds of moments. */
    const lateFold = (id, summary, open, fill) => {
        const el = fold(id, summary, open), add = () => { if (el.open && el.children.length === 1) el.append(...[fill()].flat(3).filter(Boolean)); };
        add();
        el.addEventListener('toggle', add);
        return el;
    };
    const periodName = era => PERIODS[era] ?? api.index()?.eras.get(era)?.overview?.title ?? era ?? '';
    /** The period in use: the one the player fixed, or the one the HUD names. */
    const eraNow = d => (d && !d.stale ? d.books?.[0]?.result?.era ?? d.state?.era ?? null : null);
    const periodNumber = era => String(era ?? '').replace(/^MHA-(?:VIG-FB-|VIG-|FILM-)?/, '');

    // -----------------------------------------------------------------------------------------------------------
    // Now
    // -----------------------------------------------------------------------------------------------------------

    /** What stands on the page when there is nothing to show yet. */
    function nothingYet() {
        const why = api.problem();
        if (!why) return null;
        if (busy) return [box('One moment', h('p', {}, 'Looking at your chat and the books…'))];
        if (api.otherWorld()) {
            const pick = h('select', { id: 'mha_nb_start', 'data-key': 'start' }, Object.entries(PERIODS).map(([era, name]) => h('option', { value: era }, `${era} · ${name}`)));
            return [box('Not an MHA story?', h('p', {}, why), h('label', { for: 'mha_nb_start' }, 'If it is one after all, choose the period it plays in:'), pick,
                button('It is an MHA story', () => api.setEra(pick.value), { on: true, key: 'start-go' }))];
        }
        return [box('Nothing to show yet', h('p', {}, why), button('Check now', () => api.rescan(true), { on: true, key: 'check', glyph: 'fa-rotate' }))];
    }

    /** The episode the story is in, or else where the scene is, across the page. Pressing it shows the whole picture. */
    function placeBanner(say) {
        const episode = api.episodes.now(), pic = episode ?? api.places.now();
        if (!pic) return null;
        const figure = h('figure', { class: episode ? 'mha-nb-place mha-nb-episode' : 'mha-nb-place' },
            h('button', { type: 'button', 'data-key': 'place', 'aria-expanded': String(wide), 'aria-label': `${pic.label}: ${wide ? 'show less of' : 'show all of'} the picture`, onclick: () => { wide = !wide; refreshNow(); } },
                picture(pic, {}, () => figure.remove())),
            h('figcaption', {}, say(pic.label)));
        return figure;
    }

    function sceneCard(d, say) {
        const r = d.books[0]?.result, era = eraNow(d);
        const pick = r?.picks.find(p => /^chosen by the bot/.test(p.reason));
        const canon = r?.choice?.status === 'chosen' ? r.choice.title : pick?.title;
        const next = (r?.menu?.next ?? []).slice(0, 2);
        return h('section', { class: 'mha-nb-box mha-nb-scene' },
            h('div', { class: 'mha-nb-burst', 'aria-hidden': 'true' }, periodNumber(era) || '?'),
            h('div', { class: 'mha-nb-grow' },
                h('h3', {}, era ? periodName(era) : 'No period yet'),
                era ? null : dim('The bot has not written its HUD in this chat yet. You can set the period yourself: page Story, "Fix this chat to this period".'),
                d.state.sceneTitle || d.state.beat ? h('p', {}, [d.state.sceneTitle, d.state.beat].filter(Boolean).join(' · ')) : null,
                d.state.location || d.state.time ? dim([d.state.location, d.state.time].filter(Boolean).join(' · ')) : null,
                canon ? h('p', { class: 'mha-nb-canon' }, h('b', {}, 'Canon scene: '), say(canon)) : r?.choice?.status === 'none' ? dim('A scene of your own: canon has no scene for it.') : null,
                next.length ? fold('next', 'What canon has next', false, h('ul', {}, next.map(x => h('li', {}, say(x.title))))) : null,
                arcPart(era, r?.menu?.ending),
                api.prefs().eraOverride ? h('p', {}, `You fixed this chat to ${api.prefs().eraOverride}. `, button('Follow the story again', () => api.setEra(''), { small: true, key: 'era-auto' })) : null));
    }

    /** The way into the next arc, or into a later one. */
    function arcPart(era, ending) {
        const later = era && !api.prefs().eraOverride ? api.arcs.after(era) : [];
        if (!later.length) return null;
        const over = ending?.over?.kind === 'over', pick = later.length > 1 && h('select', { id: 'mha_nb_arc', 'data-key': 'arc' }, later.slice(1).map(e => h('option', { value: e }, `${periodNumber(e)} · ${periodName(e)}`)));
        return h('div', { class: 'mha-nb-arc' },
            over ? dim('What this arc is about is over in your story.') : null,
            button(`Next arc: ${periodName(later[0])}`, () => api.arcs.go(later[0]), { small: true, on: over, key: 'arc-next', glyph: 'fa-forward' }),
            fold('arcs', 'How this works, and other arcs', false,
                dim(`${api.arcs.alone(era) ? 'The bot goes on to the next arc by itself, usually when a new day begins. The button is for when it does not: it' : 'The button'} puts a line into your message that sets the arc. Write on after it, or send it as it is. To go back to an arc, write "Set stage" and its number, for example "Set stage ${era}".`),
                pick ? [h('label', { for: 'mha_nb_arc' }, 'Skip ahead to a later arc'), h('div', { class: 'mha-nb-row' }, h('div', { class: 'mha-nb-grow' }, pick), button('Go there', () => api.arcs.go(pick.value), { small: true, key: 'arc-go', label: 'Go to the arc chosen' }))] : null));
    }

    function personCard(person, byUid, say, asked) {
        const picks = (person.entries ?? []).map(uid => byUid.get(uid)).filter(Boolean);
        const state = picks.find(p => /^state /.test(p.reason ?? ''));
        const name = say(person.label, person.label);
        const dossier = api.dossierOf(person.label);
        const sent = dossier && asked.includes(dossier.person);
        return h('article', { class: 'mha-nb-box mha-nb-person' },
            face(person, name, state),
            h('div', { class: 'mha-nb-grow' },
                h('h4', {}, name),
                state ? h('p', {}, say(stateTitle(state.title), person.label)) : dim(person.skipped ? person.skipped : 'No state for this period'),
                dim(picks.length ? `${count(picks.length, 'page')} loaded` : 'nothing loaded', person.source ? `, ${person.source}` : ''),
                dossier ? button(sent ? 'Dossier goes out next' : 'Send dossier', () => api.askDossier(dossier.person, !sent), { small: true, on: sent, pressed: sent, key: `dossier-${dossier.person}`, glyph: 'fa-folder-open', label: `${sent ? 'Do not send' : 'Send'} the dossier of ${name}` }) : null),
            framing === person.label ? frameForm(person, name, state) : null);
    }

    /** A picture that asks for its file a second time before it gives up: one lost request is no missing picture. */
    function picture(pic, attrs, gone) {
        const image = h('img', { src: pic.url, alt: '', decoding: 'async', ...attrs, onerror: () => {
            const url = pic.again?.();
            if (url) setTimeout(() => { image.src = url; }, 400);
            else gone(image);
        } });
        return image;
    }

    /** The picture of somebody, or the outline that keeps its place. Pressing it is how to change it. */
    function face(person, name, state) {
        const pic = api.pictures.of(person.label, name, state?.title, state?.wears), blank = h('span', { class: 'mha-nb-blank', 'aria-hidden': 'true' }, h('span', {}, initials(name)));
        const image = pic && picture(pic, { loading: 'lazy' }, lost => lost.replaceWith(blank));
        return h('button', { type: 'button', class: 'mha-nb-face', 'data-key': `face-${person.label}`, 'aria-expanded': String(framing === person.label), title: pic ? 'Change this picture' : 'Add a picture', 'aria-label': `${pic ? 'Change the' : 'Add a'} picture of ${name}`,
            onclick: () => { framing = framing === person.label ? null : person.label; framed = ''; framedWhen = null; refreshNow(); } }, image ?? blank);
    }

    /** Whose picture is being changed, and what came of it. */
    function frameForm(person, name, state) {
        const era = eraNow(api.decision()), code = api.pictures.stateCode(state?.title), scene = api.pictures.sceneMark(), pic = api.pictures.of(person.label, name, state?.title, state?.wears);
        const when = h('select', { id: 'mha_nb_when', 'data-key': 'when' }, h('option', { value: '' }, 'Always'), era && h('option', { value: era }, `From ${periodName(era)} on`), code && h('option', { value: code }, 'In this state only'), scene && h('option', { value: pic?.scenes ? pic.mark : scene }, 'In this scene only'), Object.entries(api.pictures.looks).map(([id, title]) => h('option', { value: id }, `Look: ${title.toLowerCase()}`)));
        // What the card shows now is what a new picture most likely replaces.
        const nowFor = p => (p?.scenes ? p.mark : p?.look ?? (p?.code && p.code === code ? code : p?.era && era ? era : ''));
        when.value = framedWhen ?? nowFor(pic);
        if (when.selectedIndex < 0) when.value = nowFor(pic);
        // A finished reply draws the page anew: what was chosen here stays chosen.
        when.addEventListener('change', () => { framedWhen = when.value; });
        const done = async work => { framed = 'One moment…'; refreshNow(); framed = await work; framedWhen = null; if (!framed) framing = null; refreshNow(); };
        // Another picture can fit the moment more closely than the one just saved, "Always" most of all.
        const save = async chosen => {
            const fault = await api.pictures.set(api.pictures.nameFor(person.label, name), when.value, chosen), now = fault ? null : api.pictures.of(person.label, name, state?.title, state?.wears);
            if (!now || now.file === api.pictures.saved()) return fault;
            const why = now.scenes ? 'this scene' : now.look ? `"${api.pictures.looks[now.look]}"` : now.code ? 'this state' : now.era ? periodName(now.era) : '';
            return why ? `Saved. Just now the card still shows the picture made for ${why}. To have yours there as well, choose it once more.` : '';
        };
        const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => { if (file.files[0]) done(save(file.files[0])); } });
        return h('div', { class: 'mha-nb-frame' }, h('label', { for: 'mha_nb_when' }, 'When to show the picture'), when, file,
            h('div', { class: 'mha-nb-chips' }, button('Choose a picture', () => file.click(), { small: true, on: true, key: 'frame-file' }), pic && button('Remove this one', () => done(api.pictures.remove(pic.file)), { small: true, key: 'frame-remove' })),
            h('p', { class: 'mha-nb-dim', role: 'status' }, framed));
    }

    // The quick start: what the first page shows while the chat has not begun.
    const START_ERA = 'MHA-02';
    const options = (list, group) => {
        const out = [], groups = new Map();
        for (const x of list) { const o = h('option', { value: x.value }, x.text), g = group && x.group; if (!g) out.push(o); else { if (!groups.has(g)) { groups.set(g, h('optgroup', { label: g })); out.push(groups.get(g)); } groups.get(g).append(o); } }
        return out;
    };
    const oneOf = list => list[Math.floor(Math.random() * list.length)];
    const labelled = (id, text, el) => [h('label', { for: id }, text), Object.assign(el, { id })];

    function buildStart() {
        const s = parts.s = { who: 'own', index: null };
        s.auto = {};
        const pick = onchange => h('select', { onchange }), write = (rows, placeholder, props = {}) => h('textarea', { rows, placeholder, oninput: () => writeStart(), ...props });
        s.era = pick(() => { fillStart(); writeStart(); });
        s.moment = pick(() => writeStart());
        s.role = pick(() => writeStart());
        s.otherRole = h('input', { type: 'text', maxlength: 200, placeholder: 'a retired hero who runs a ramen shop', autocomplete: 'off', oninput: () => writeStart() });
        s.name = h('input', { type: 'text', maxlength: 80, autocomplete: 'off', oninput: () => writeStart() });
        s.person = h('input', { type: 'text', list: 'mha_nb_names', placeholder: 'Himiko Toga', autocomplete: 'off', oninput: () => writeStart() });
        s.quirk = pick(() => writeStart());
        s.quirkText = write(3, 'What it does, what sets it off, what it costs you.');
        s.about = write(2, 'Looks, manner, what you want. Leave out what your persona says already.');
        s.unlike = write(2, 'She left the League. Leave it empty to play them as in canon.');
        s.freedom = h('select', { onchange: () => writeStart() }, options(api.start.freedoms.map(([value, text]) => ({ value, text }))));
        s.changes = write(2, 'Twice is alive.\nAll For One was never caught.');
        s.message = h('textarea', { rows: 9, id: 'mha_nb_first', oninput: () => { s.typed = true; s.anew.hidden = false; } });
        s.anew = button('Write it from the form again', () => { s.typed = false; writeStart(); }, { small: true, key: 'start-anew' });
        s.strip = h('figure', { class: 'mha-nb-start-strip' });
        s.face = h('div', { class: 'mha-nb-start-face' });
        s.said = h('p', { class: 'mha-nb-said', role: 'status' });
        s.own = button('A character of my own', () => { s.who = 'own'; s.chosen = true; writeStart(); }, { key: 'start-own' });
        s.canon = button('Somebody from canon', () => { s.who = 'canon'; s.chosen = true; writeStart(); s.person.focus(); }, { key: 'start-canon' });
        const begin = async send => { s.said.textContent = 'One moment…'; s.said.textContent = await api.start.begin({ message: s.message.value.trim(), changes: s.changes.value, send }); };
        s.ownPart = h('div', { class: 'mha-nb-fields' }, labelled('mha_nb_s_role', 'Who that is', s.role), s.otherPart = h('div', {}, labelled('mha_nb_s_other', 'In your words', s.otherRole)), labelled('mha_nb_s_name', 'Name', s.name),
            labelled('mha_nb_s_quirk', 'Quirk', s.quirk), s.quirkPart = h('div', {}, labelled('mha_nb_s_quirktext', 'What your Quirk does', s.quirkText)), labelled('mha_nb_s_about', 'More about you (optional)', s.about));
        s.canonPart = h('div', { class: 'mha-nb-fields' }, labelled('mha_nb_s_person', 'Who', s.person), s.face, labelled('mha_nb_s_unlike', 'What is different about them (optional)', s.unlike));
        return h('div', { class: 'mha-nb-page mha-nb-start' },
            h('section', { class: 'mha-nb-box' }, row(h('div', {}, h('h3', {}, 'Quick start'), h('p', {}, 'Three questions, and your story begins. Everything has a sensible answer already, so change only what you like.')),
                button('Surprise me', surprise, { pop: true, key: 'start-surprise', glyph: 'fa-dice' }))),
            h('div', { class: 'mha-nb-two' },
                box([h('span', { class: 'mha-nb-number' }, '1'), 'When does it begin?'], labelled('mha_nb_s_era', 'Period', s.era), labelled('mha_nb_s_moment', 'Moment', s.moment), s.strip),
                box([h('span', { class: 'mha-nb-number' }, '2'), 'Who are you?'], h('div', { class: 'mha-nb-looks' }, s.own, s.canon), s.ownPart, s.canonPart)),
            box([h('span', { class: 'mha-nb-number' }, '3'), 'How does it go on?'], labelled('mha_nb_s_free', 'The story', s.freedom), labelled('mha_nb_s_changes', 'What went another way than in canon (optional, one per line; it is kept under "What is different in your story")', s.changes)),
            box('Your first message', h('label', { for: 'mha_nb_first' }, 'This is what the bot gets. You can still change it.'), s.message,
                h('div', { class: 'mha-nb-chips' }, button('Start the story', () => begin(true), { on: true, key: 'start-send', glyph: 'fa-paper-plane' }), button('Only put it into the message box', () => begin(false), { key: 'start-put' }), s.anew), s.said));
    }

    /** What the lists offer in the chosen period. */
    function fillStart() {
        const s = parts.s, index = api.index(), era = index.eras.get(s.era.value), keep = s.role.value, chapters = new Map();
        for (const doc of era.ordered.length ? era.ordered : era.docs) if (doc.kind !== 'overview' && !doc.branch && doc.code && !chapters.has(doc.chapter)) chapters.set(doc.chapter, doc);
        s.first = [...chapters.values()];
        s.moment.replaceChildren(...options([...s.first.map((doc, i) => ({ value: doc.code, text: `${i + 1}. ${doc.chapterTitle || doc.title}` })), { value: '', text: 'Let the bot choose the day' }]));
        const roles = api.start.roles(s.era.value);
        s.role.replaceChildren(...options([...roles.map(r => ({ value: r.text, text: r.name, group: r.group })), { value: 'other', text: 'Somebody else…' }], true));
        s.role.value = roles.some(r => r.text === keep) || keep === 'other' ? keep : roles[0]?.text ?? 'other';
    }

    function surprise() {
        const s = parts.s, eras = [...s.era.options].map(o => o.value);
        s.era.value = oneOf(eras.filter(e => GROUPS[0][1].test(e)).concat(eras.filter(e => GROUPS[2][1].test(e))));
        fillStart();
        s.moment.value = oneOf(s.first)?.code ?? '';
        if (!s.person.value.trim()) s.who = 'own';
        s.role.value = oneOf([...s.role.options].map(o => o.value).filter(v => v !== 'other'));
        s.typed = false;
        writeStart();
    }

    /** The message as the form has it, and what of the form there is to see. */
    function writeStart() {
        const s = parts.s, own = s.who === 'own', era = s.era.value, doc = s.first.find(x => x.code === s.moment.value), other = s.role.value === 'other';
        for (const [el, on] of [[s.own, own], [s.canon, !own]]) { el.classList.toggle('mha-nb-on', on); el.setAttribute('aria-pressed', String(on)); }
        s.ownPart.hidden = !own;
        s.canonPart.hidden = own;
        s.otherPart.hidden = !other;
        s.quirkPart.hidden = s.quirk.value !== 'told';
        const typed = s.person.value.trim(), person = own || !typed ? undefined : api.start.known(typed), pic = api.start.episode(era, s.moment.value), face = person && api.start.face(person, era);
        const note = person === undefined ? '' : person ? `${person}. The bot gets their pages. Not born yet in this period, or dead by then? Say below how they come to be here.`
            : 'The book has nobody by this name. Pick somebody from the list that opens while you type.';
        if (s.shown !== `${pic?.url}`) { s.shown = `${pic?.url}`; put(s.strip, pic ? [picture(pic, {}, () => { s.strip.hidden = true; }), h('figcaption', {}, doc?.chapterTitle || pic.label)] : []); s.strip.hidden = !pic; }
        if (s.faced !== `${note}|${face?.url}`) { s.faced = `${note}|${face?.url}`; put(s.face, note ? h('div', { class: 'mha-nb-row' }, face && h('div', { class: 'mha-nb-start-portrait' }, picture(face, {}, lost => lost.remove())), h('p', {}, note)) : []); }
        if (s.typed) return;
        s.anew.hidden = true;
        s.message.value = api.start.message({
            era, period: periodName(era), moment: doc?.chapterTitle || doc?.title, who: s.who, name: own ? s.name.value : person ?? s.person.value, role: other ? s.otherRole.value : s.role.value,
            quirk: s.quirk.value, quirkText: s.quirkText.value, about: own ? s.about.value : s.unlike.value, freedom: s.freedom.value, changes: s.changes.value,
        });
    }

    function updateStart() {
        const s = parts.s, index = api.index(), name = api.start.playerName(), chat = api.diary.chat(), persona = String(api.persona() ?? '').trim();
        if (s.chat !== chat) {
            Object.assign(s, { chat, typed: false, index: null, chosen: false, auto: {} });
            for (const el of [s.quirkText, s.about, s.unlike, s.changes, s.otherRole, s.person]) el.value = '';
            s.said.textContent = '';
            s.name.value = '';
            s.quirk.replaceChildren();
        }
        // The persona gives the first answers, also one put on while the form was closed. What the player has answered stays.
        const known = api.start.personaIs(), about = [name, known, persona].join('\n');
        if (s.auto.about !== about) {
            const kept = s.quirk.value !== (s.auto.quirk ?? '') ? s.quirk.value : null;
            if (s.name.value === (s.auto.name ?? '')) s.name.value = name;
            if (!s.chosen && s.person.value === (s.auto.person ?? '')) { s.person.value = known; s.who = known ? 'canon' : 'own'; }
            s.quirk.replaceChildren(...options([{ value: 'choose', text: 'Let the bot choose one' }, { value: 'told', text: 'I describe it' }, persona ? { value: 'persona', text: 'It is in my persona' } : null, { value: 'none', text: 'I am Quirkless' }].filter(Boolean)));
            const quirk = /quirk/i.test(persona) ? 'persona' : 'choose';
            s.quirk.value = kept && [...s.quirk.options].some(o => o.value === kept) ? kept : quirk;
            s.auto = { about, name, person: known, quirk };
        }
        if (s.index !== index) {
            const keep = s.era.value;
            s.index = index;
            s.era.replaceChildren(...options(GROUPS.flatMap(([group, test]) => index.eraOrder.filter(e => test.test(e)).map(era => ({ value: era, text: `${periodNumber(era)} · ${periodName(era)}`, group }))), true));
            s.era.value = index.eras.has(keep) ? keep : index.eras.has(START_ERA) ? START_ERA : index.eraOrder[0];
            fillStart();
        }
        if (parts.form.names.childElementCount !== api.names().length) parts.form.names.replaceChildren(...api.names().map(n => h('option', { value: n })));
        writeStart();
    }

    function drawNow(d, say) {
        const none = nothingYet();
        if (none) return none;
        const out = [];
        if (api.notice()) out.push(box('Refresh the page', h('p', {}, api.notice())));
        if (d.unsure) out.push(dim(api.unsureText));
        const missing = api.missing?.() ?? [];
        if (missing.length) out.push(box(missing.length > 1 ? 'Two lorebooks are missing' : 'A lorebook is missing', missing.map(line => h('p', {}, line))));
        const advice = api.advice?.() ?? [];
        if (advice.length) out.push(box('Worth a look', advice.map(line => h('p', {}, line))));
        out.push(placeBanner(say));
        if (d.worlds.story.length) out.push(sceneCard(d, say));
        const lines = [];
        if (d.player && d.storyOn) lines.push(row(h('p', {}, api.playedLine(d.player)), d.player.said && ['custom', 'canon', 'own'].includes(d.player.kind) ? button('Not right?', () => api.askPlayerAgain(), { small: true, key: 'player', label: 'Have the bot say again whom you play' }) : null));
        for (const s of d.swaps ?? []) lines.push(h('p', {}, api.swapText(s)));
        if (d.whatIfs?.length) lines.push(h('p', {}, api.whatIfLine(d)));
        if (lines.length) out.push(box('Your story', lines));
        if (d.fronts) out.push(box('Elsewhere in the battle', h('p', {}, api.frontsHead(d.fronts)), d.fronts.over ? null : h('div', { class: 'mha-nb-bar', role: 'img', 'aria-label': `Step ${d.fronts.step + 1} of ${d.fronts.steps}` }, h('span', { style: `width:${Math.round(100 * (d.fronts.step + 1) / Math.max(1, d.fronts.steps))}%` })), d.fronts.text ? fold('fronts', 'What the bot is told', false, h('pre', {}, d.fronts.text)) : null));

        const asked = api.dossiersAsked();
        for (const { result } of d.characters ?? []) {
            if (!result.active) continue;
            const byUid = new Map(result.picks.map(p => [p.uid, p])), listed = new Set((result.people ?? []).flatMap(p => p.entries ?? []));
            const people = result.people ?? [], mentioned = result.picks.filter(p => !listed.has(p.uid));
            out.push(h('h3', { class: 'mha-nb-heading' }, `In the scene (${people.length})`));
            out.push(people.length ? h('div', { class: 'mha-nb-grid' }, people.map(p => personCard(p, byUid, say, asked))) : dim('Nobody from the books is in this scene.'));
            if (mentioned.length) out.push(fold('mentioned', `Only talked about (${mentioned.length})`, false, h('div', { class: 'mha-nb-chips' }, mentioned.map(p => h('span', {}, say(p.title))))));
            if (result.unknown?.length) out.push(dim(`Not in the books: ${result.unknown.join(', ')}`));
        }
        const scenes = d.books.flatMap(b => b.result.picks.filter(p => p.era && p.kind !== 'overview'));
        if (scenes.length) out.push(fold('scenes', `Scenes loaded (${scenes.length})`, false, h('ul', {}, scenes.map(p => h('li', {}, say(p.title), ' ', h('small', {}, plainReason(p.reason)))))));
        const world = (d.atlas ?? []).flatMap(a => a.result.active ? a.result.picks : []);
        if (world.length) out.push(fold('world', `Places, Quirks and groups loaded (${world.length})`, false, h('ul', {}, world.map(p => h('li', {}, say(p.title), ' ', h('small', {}, p.term ? `${p.reason}: ${p.term}` : p.reason))))));
        out.push(fold('last', 'Everything about the last reply', false, h('div', { class: 'mha-router mha-nb-last' }, api.lastScan())));
        out.push(h('div', { class: 'mha-nb-end' }, button('Check now', () => api.rescan(true), { small: true, key: 'check', glyph: 'fa-rotate' })));
        return out;
    }

    // -----------------------------------------------------------------------------------------------------------
    // Story
    // -----------------------------------------------------------------------------------------------------------

    function sceneRow(doc, prefs, say, here) {
        const pinned = prefs.pins.map(Number).includes(Number(doc.uid));
        return row(h('p', {}, say(doc.title), here === doc.code && doc.code ? h('small', { class: 'mha-nb-tag' }, 'now') : null),
            button(pinned ? 'Pinned' : 'Pin', () => api.pin(doc.uid, !pinned), { small: true, on: pinned, pressed: pinned, key: `pin-${doc.uid}`, label: `${pinned ? 'Unpin' : 'Pin'}: ${say(doc.title)}` }));
    }

    function drawMap(d) {
        const index = api.index();
        if (!index) return [box('The map is empty', h('p', {}, api.problem() || (api.missing?.() ?? []).find(line => /^The story /.test(line)) || 'The story lorebook has not been read yet.'), button('Check now', () => api.rescan(true), { on: true, key: 'check-map', glyph: 'fa-rotate' }))];
        const now = eraNow(d);
        if (!shownEra || !index.eras.has(shownEra)) shownEra = index.eras.has(now) ? now : index.eraOrder[0];
        return GROUPS.map(([name, test]) => {
            const eras = index.eraOrder.filter(e => test.test(e));
            return eras.length ? h('div', { class: 'mha-nb-line' }, h('h4', {}, name), h('div', { class: 'mha-nb-stops' }, eras.map(era => {
                const past = now && test.test(now) && index.eraOrder.indexOf(era) < index.eraOrder.indexOf(now);
                return h('button', { type: 'button', class: ['mha-nb-stop', past && 'mha-nb-past', era === now && 'mha-nb-pop', era === shownEra && 'mha-nb-shown'].filter(Boolean).join(' '), title: periodName(era), 'aria-label': `${periodName(era)}${era === now ? ' (now)' : ''}`, 'aria-pressed': String(era === shownEra), 'data-key': `era-${era}`, onclick: () => { shownEra = era; refreshNow(); parts.period.querySelector('h3')?.scrollIntoView({ block: 'nearest' }); } }, periodNumber(era));
            }))) : null;
        });
    }

    function drawPeriod(d, say) {
        const index = api.index(), era = index?.eras.get(shownEra);
        if (!era) return [];
        const prefs = api.prefs(), fixed = prefs.eraOverride === shownEra, r = d?.stale ? null : d?.books?.[0]?.result;
        const here = r?.era === shownEra && r?.choice?.status === 'chosen' ? r.choice.code : null;
        const chapters = new Map();
        for (const doc of era.ordered.length ? era.ordered : era.docs) if (doc.kind !== 'overview' && !doc.branch) chapters.set(doc.chapter, [...(chapters.get(doc.chapter) ?? []), doc]);
        const sides = era.sides?.filter?.(x => x.kind !== 'overview' && !chapters.get(x.chapter)?.includes(x)) ?? [];
        for (const doc of sides) chapters.set(doc.chapter, [...(chapters.get(doc.chapter) ?? []), doc]);
        const all = [...chapters.values()].reduce((n, list) => n + list.length, 0), when = api.calendar(shownEra);
        return [h('section', { class: 'mha-nb-box' },
            h('h3', {}, periodName(shownEra)),
            dim([shownEra, when, count(all, 'scene')].filter(Boolean).join(' · ')),
            h('p', {}, fixed ? 'This chat is fixed to this period. ' : '', button(fixed ? 'Follow the story again' : 'Fix this chat to this period', () => api.setEra(fixed ? '' : shownEra), { small: true, on: fixed, pressed: fixed, key: 'era-fix' })),
            dim('A pinned scene is loaded with every reply until you unpin it.'),
            [...chapters].map(([chapter, docs]) => fold(`${shownEra}-${chapter}`, `${say(docs[0].chapterTitle || docs[0].title)} (${docs.length})`, docs.some(x => x.code && x.code === here), docs.map(doc => sceneRow(doc, prefs, say, here)))))];
    }

    function drawPins(say) {
        const index = api.index(), pins = api.prefs().pins;
        if (!pins.length) return [];
        return [box(`Pinned (${pins.length})`, pins.map(uid => {
            const doc = index?.docs.get(Number(uid));
            return row(h('p', {}, doc ? say(doc.title) : `Entry ${uid}`, doc?.era ? h('small', {}, ` ${periodName(doc.era)}`) : null), button('Unpin', () => api.pin(uid, false), { small: true, key: `unpin-${uid}` }));
        }))];
    }

    function drawFound(say) {
        const index = api.index();
        if (!query.trim() || !index) return [];
        const found = api.find(query);
        return found.length ? found.map(r => sceneRow({ ...r, code: null, title: `${r.title}` }, api.prefs(), t => `${say(t)}${r.era ? ` · ${periodName(r.era)}` : ''}`, null)) : [dim('No scene title matches that.')];
    }

    function drawChanges(d) {
        const list = d?.stale ? [] : d?.changed?.list ?? [];
        const out = list.length ? [h('h4', {}, 'Noted by the bot'), list.map((c, i) => row(h('p', {}, h('b', {}, `${c.name}: `), c.text, c.era ? h('small', {}, ` since ${c.era}`) : null), button('Strike out', () => api.strike(c), { small: true, key: `strike-${i}`, label: `Strike out: ${c.name}: ${c.text}` })))] : [];
        const struck = api.prefs().struck.length;
        return struck ? [...out, row(dim(`${count(struck, 'note')} struck out.`), button('Bring back', () => api.restoreChanges(), { small: true, key: 'strike-back' }))] : out;
    }

    const NOT_SAVED = 'Not saved yet: press Save, and the bot gets it.';
    function buildStory() {
        parts.map = h('div');
        parts.period = h('div');
        parts.pins = h('div');
        parts.found = h('div');
        parts.changes = h('div');
        const search = h('input', { type: 'search', id: 'mha_nb_find', placeholder: 'Find a scene…', autocomplete: 'off', oninput: () => { query = search.value; put(parts.found, drawFound(sayer())); } });
        parts.facts = h('textarea', { id: 'mha_nb_facts', rows: 5, placeholder: 'Twice is alive.\nMy character is Endeavor\'s sidekick.', oninput: () => { if (!parts.facts.dataset.typed) parts.factsNote.textContent = NOT_SAVED; parts.facts.dataset.typed = '1'; parts.factsChat = api.diary.chat(); } });
        parts.factsNote = h('p', { class: 'mha-nb-dim', 'aria-live': 'polite' });
        return h('div', { class: 'mha-nb-page' }, parts.map, parts.period,
            box('Find a scene', h('label', { for: 'mha_nb_find' }, 'In any period, by words of its title'), search, parts.found), parts.pins,
            box('What is different in your story', h('label', { for: 'mha_nb_facts' }, 'One fact per line. The bot gets them with every reply, and they outrank canon.'), parts.facts,
                h('div', { class: 'mha-nb-row' }, h('div', { class: 'mha-nb-grow' }, parts.factsNote), button('Save', () => { delete parts.facts.dataset.typed; api.setFacts(parts.facts.value); }, { on: true, key: 'facts-save' })), parts.changes));
    }

    function updateStory(d, say) {
        put(parts.map, drawMap(d));
        put(parts.pins, drawPins(say));
        put(parts.found, drawFound(say));
        put(parts.period, drawPeriod(d, say));
        put(parts.changes, drawChanges(d));
        const facts = api.prefs().facts;
        // What was typed stays while the window is closed, but it belongs to the chat it was typed in.
        if (parts.facts.dataset.typed && (parts.factsChat !== api.diary.chat() || parts.facts.value.trim() === facts.join('\n'))) delete parts.facts.dataset.typed;
        if (!parts.facts.dataset.typed) parts.facts.value = facts.join('\n');
        parts.factsNote.textContent = parts.facts.dataset.typed ? NOT_SAVED : api.factsNote();
    }

    // -----------------------------------------------------------------------------------------------------------
    // Characters
    // -----------------------------------------------------------------------------------------------------------

    function buildPeople() {
        const f = parts.form = {};
        f.names = h('datalist', { id: 'mha_nb_names' });
        f.who = h('input', { type: 'text', id: 'mha_nb_who', list: 'mha_nb_names', placeholder: 'Shoto Todoroki', autocomplete: 'off', oninput: () => { f.say.textContent = ''; } });
        f.name = h('input', { type: 'text', id: 'mha_nb_new', placeholder: 'Shoko', maxlength: 80, autocomplete: 'off' });
        const counted = () => { f.count.textContent = `${f.looks.value.length.toLocaleString('en-US')} of ${api.looksMax.toLocaleString('en-US')} characters. It goes out with every reply this person is in, so a long one costs tokens.`; };
        f.looks = h('textarea', { id: 'mha_nb_looks', rows: 4, maxlength: api.looksMax, placeholder: 'Short hair, quiet, blunt, loves soba', oninput: counted });
        f.count = h('p', { class: 'mha-nb-dim' });
        f.say = h('p', { class: 'mha-nb-said', role: 'status' });
        f.everywhere = h('div');
        counted();
        f.clear = () => { f.who.value = f.name.value = f.looks.value = ''; counted(); };
        f.edit = line => { f.who.value = line.name; f.name.value = line.newName; f.looks.value = line.looks; counted(); f.say.textContent = ''; f.who.scrollIntoView({ block: 'center' }); f.name.focus({ preventScroll: true }); };
        const add = () => {
            const said = api.addSwap({ name: f.who.value, newName: f.name.value, looks: f.looks.value });
            f.say.textContent = said.text;
            f.say.classList.toggle('mha-nb-wrong', !said.ok);
            if (said.ok) f.clear(); else f.who.focus();
        };
        parts.swaps = h('div');
        parts.whatIfs = h('div');
        parts.sent = h('div');
        f.files = h('datalist', { id: 'mha_nb_files' });
        f.file = h('input', { type: 'text', id: 'mha_nb_file', list: 'mha_nb_files', placeholder: 'Mirko', autocomplete: 'off', oninput: () => { f.fileSaid.textContent = ''; } });
        f.fileSaid = h('p', { class: 'mha-nb-wrong', role: 'status' });
        parts.dossiers = box('Send a dossier', f.files, h('label', { for: 'mha_nb_file' }, 'One person\'s whole history goes out with your next message, later events included.'), f.file,
            h('div', { class: 'mha-nb-row' }, h('div', { class: 'mha-nb-grow' }, f.fileSaid), button('Send', () => {
                const found = f.file.value.trim() ? api.dossierOf(f.file.value.trim()) : null;
                f.fileSaid.textContent = found ? '' : f.file.value.trim() ? 'There is no dossier for that name. Side characters have one, the main cast do not.' : 'Say first who it is.';
                if (found) { f.file.value = ''; api.askDossier(found.person, true); }
            }, { on: true, key: 'file-send' })), parts.sent);
        return h('div', { class: 'mha-nb-page' }, buildLicense(), h('div', { class: 'mha-nb-two' },
            h('div', {}, box('Gender swap', f.names,
                h('label', { for: 'mha_nb_who' }, 'Who, by the name in canon'), f.who,
                h('label', { for: 'mha_nb_new' }, 'New name (may stay empty)'), f.name,
                h('label', { for: 'mha_nb_looks' }, 'Looks, manner, anything (may stay empty)'), f.looks, f.count,
                h('div', { class: 'mha-nb-row' }, h('div', { class: 'mha-nb-grow' }, f.say), button('Swap', add, { on: true, key: 'swap-add' })), f.everywhere, parts.swaps), parts.dossiers),
            parts.whatIfs));
    }

    // The hero license
    const FIELD_NAMES = { name: 'Name', alias: 'Hero or villain name', quirk: 'Quirk', group: 'School, agency or group', since: 'Since' };
    function buildLicense() {
        const l = parts.license = { photo: null };
        const tell = change => { l.said.textContent = ''; api.license.set(change); };
        l.canvas = h('canvas', { class: 'mha-nb-card', role: 'img' });
        l.state = h('select', { id: 'mha_nb_lic_state', 'data-key': 'lic-state', onchange: () => tell({ state: l.state.value }) }, h('option', { value: '' }, 'What the story shows by itself'), api.license.states.map(([id, name]) => h('option', { value: id }, name)));
        l.fields = LICENSE_FIELDS.map(id => { const el = h('input', { type: 'text', id: `mha_nb_lic_${id}`, maxlength: 60, autocomplete: 'off', 'data-key': `lic-${id}`, onchange: () => tell({ [id]: el.value }) }); return [id, el, h('div', {}, h('label', { for: el.id }, FIELD_NAMES[id]), el)]; });
        l.said = h('p', { class: 'mha-nb-said', role: 'status' });
        l.file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
            const file = l.file.files[0], { name } = api.license.now();
            l.file.value = '';
            if (!file) return;
            if (!name) { l.said.textContent = 'Write your name on the license first: the photo is kept under it.'; return; }
            l.said.textContent = await api.license.setPhoto(name, file);
            l.photo = null;
            refreshNow();
        } });
        l.back = button('Take this photo off', async () => { const pic = api.license.photo(api.license.now().name); if (pic?.file) l.said.textContent = await api.license.removePhoto(pic.file); l.photo = null; refreshNow(); }, { small: true, key: 'lic-photo-off' });
        l.early = dim('The bot has not written a HUD yet. Its first reply will tell the card more.');
        l.box = box('Your hero license', l.canvas, h('label', { for: 'mha_nb_lic_state' }, 'What you have'), l.state, l.early,
            h('div', { class: 'mha-nb-chips' }, button('Save as a picture', async () => {
                l.said.textContent = '';
                // On a phone the last word typed is not on the card yet, and the photo may still be on its way.
                updateLicense();
                await l.photo?.ready;
                if (!await api.license.save(l.canvas, l.card)) l.said.textContent = 'Your browser could not make a picture of it.';
            }, { on: true, small: true, key: 'lic-save', glyph: 'fa-download' }),
                button('Put it in my message', () => api.license.quote(api.license.now()), { small: true, key: 'lic-quote' }), button('Another photo', () => l.file.click(), { small: true, key: 'lic-photo' }), l.back), l.file, l.said,
            fold('lic-fields', 'Change what it says', false, h('div', { class: 'mha-nb-two' }, l.fields.map(x => x[2])), dim('An empty field goes by the story: your HUD, your persona and the period. The bot does not see the license, unless you put it into your message.')));
        return l.box;
    }

    function updateLicense() {
        const l = parts.license, own = api.license.prefs(), card = api.license.now(), { what, parts: told } = api.license.text(card);
        l.state.value = own.state;
        for (const [id, el] of l.fields) { if (document.activeElement !== el) el.value = own[id]; el.placeholder = own[id] ? '' : card[id] || 'unknown'; }
        l.canvas.setAttribute('aria-label', [what, ...told].join(', '));
        l.box.querySelector('h3').textContent = card.state === 'wanted' ? 'Your wanted poster' : 'Your hero license';
        const pic = api.license.photo(card.name);
        l.back.hidden = !pic?.file;
        l.card = card;
        l.early.hidden = !(card.early && !own.state);
        if (!pic) l.photo = null;
        const draw = () => api.license.draw(l.canvas, l.card, l.photo?.image);
        if (pic && l.photo?.url !== pic.url) { const now = l.photo = { url: pic.url, image: null }; now.ready = api.license.load(pic).then(image => { now.image = image; if (l.photo === now) draw(); }, () => {}); }
        draw();
        // The letters and the photo may still be on their way.
        if (!l.lettered) document.fonts?.load?.('40px "MHA Bangers"').then(() => { l.lettered = true; draw(); }, () => {});
    }

    function drawSwaps(d) {
        const prefs = api.prefs(), out = [];
        for (const [i, line] of api.swaps().entries()) {
            out.push(row([h('p', {}, h('b', {}, line.label), line.newName ? ` → ${line.newName}` : ' → the other sex'), line.looks ? h('p', { class: 'mha-nb-dim mha-nb-short' }, line.looks) : null, line.known ? null : h('p', { class: 'mha-nb-wrong' }, 'Not in the books. Use the name canon has.'), line.cut ? h('p', { class: 'mha-nb-wrong' }, 'The description is too long. The rest is left out.') : null],
                button('Edit', () => parts.form.edit(line), { small: true, key: `swap-edit-${i}`, label: `Edit ${line.label}` }), button('Undo', () => { quiet(); api.removeSwap(line.raw); }, { small: true, key: `swap-undo-${i}`, label: `Undo ${line.label}` })));
        }
        if (!d?.stale) for (const s of d?.swaps ?? []) if (s.from !== 'you') out.push(row(h('p', {}, api.swapText(s)), button('Undo', () => api.stopSwap(s.id, true), { small: true, key: `swap-stop-${s.id}` })));
        for (const id of prefs.swapsOff) {
            // The line may still count in the other stories.
            const shared = api.sharesSwap?.(id);
            out.push(row([h('p', {}, `As in canon here: ${api.personLabel(id)}`), shared ? dim('In your other stories the swap still counts.') : null], button('Take back', () => api.stopSwap(id, false), { small: true, key: `swap-back-${id}` }),
                shared ? button('Remove for all chats', () => { quiet(); api.dropSwap(id); }, { small: true, key: `swap-drop-${id}` }) : null));
        }
        return out;
    }

    function drawWhatIfs(d) {
        const all = api.whatIfs();
        if (!all.length) return [box('What if', h('p', {}, api.problem() || 'The MHA lorebooks in use have no what-if pages.'))];
        const groups = new Map();
        for (const w of all) groups.set(w.era, [...(groups.get(w.era) ?? []), w]);
        const auto = api.autoWhatIfs();
        return [box('What if', dim('Switch one on, and the pages tell it your way.'),
            row(h('p', {}, 'Switch them on when the story shows them'), toggle(auto, () => api.setAutoWhatIfs(!auto), 'Switch what-ifs on when the story shows them', 'if-auto')),
            [...groups].sort((a, b) => String(a[0]).localeCompare(String(b[0]))).map(([era, list]) => [h('h4', {}, era ? `From ${era} · ${periodName(era)}` : 'Other'), list.map(w => row([h('p', {}, w.title), w.from && w.from !== 'you' ? dim(`on, from ${w.from}`) : w.off ? dim('off by you: as in canon') : null], toggle(w.on, () => api.setWhatIf(w.id, !w.on, w.from), w.title, `if-${w.id}`)))]))];
    }

    function updatePeople(d) {
        if (parts.form.names.childElementCount !== api.names().length) parts.form.names.replaceChildren(...api.names().map(n => h('option', { value: n })));
        updateLicense();
        const all = api.swapsEverywhere();
        put(parts.form.everywhere, row(h('p', {}, 'These swaps count in every chat'), toggle(all, () => api.setSwapsEverywhere(!all), 'These swaps count in every chat', 'swap-all')));
        put(parts.swaps, drawSwaps(d));
        const files = api.dossierNames();
        parts.dossiers.hidden = !files.length;
        if (parts.form.files.childElementCount !== files.length) parts.form.files.replaceChildren(...files.map(n => h('option', { value: n })));
        put(parts.sent, api.dossiersAsked().map(p => row(h('p', {}, `${p}: goes out next`), button('Take back', () => api.askDossier(p, false), { small: true, key: `file-back-${p}` }))));
        put(parts.whatIfs, drawWhatIfs(d));
    }

    // -----------------------------------------------------------------------------------------------------------
    // Settings: the look, and every setting of the extension's panel, taken from the panel itself
    // -----------------------------------------------------------------------------------------------------------

    const SECTIONS = ['Story', 'Characters', 'World', 'Messages'];
    /** The panel's settings in its order: a rule between two of them starts the next section. */
    function panelSettings() {
        const root = api.panel(), out = [[]];
        if (!root) return [];
        const helpOf = el => String(el?.getAttribute('title') ?? '').trim();
        const take = (input, label, help) => { if (input && label) out.at(-1).push({ input, label: label.trim(), help }); };
        for (const el of root.children) {
            if (el.classList.contains('mha-router-heading')) break;
            if (el.tagName === 'HR') out.push([]);
            else if (el.matches('label.checkbox_label')) take(el.querySelector('input'), el.textContent, helpOf(el));
            else if (el.matches('.mha-router-hint') && out.at(-1).length) out.at(-1).at(-1).help ||= el.textContent.trim();
            else if (el.matches('.mha-router-grid')) for (const label of el.querySelectorAll('label')) take(root.querySelector(`#${CSS.escape(label.getAttribute('for'))}`), label.textContent, helpOf(label));
        }
        return out.filter(x => x.length);
    }

    function settingRow({ input, label, help }) {
        const id = `mha_nb_set_${input.id}`, change = value => { api.setInput(input, value); refresh(); };
        const control = input.type === 'checkbox' ? toggle(input.checked, () => change(!input.checked), label, id)
            : input.tagName === 'SELECT' ? h('select', { id, 'data-key': id, onchange: e => change(e.target.value) }, [...input.options].map(o => h('option', { value: o.value, selected: o.value === input.value }, o.textContent)))
            : h('input', { id, 'data-key': id, type: 'number', min: input.min, max: input.max, step: 1, value: input.value, onchange: e => change(e.target.value) });
        const name = input.type === 'checkbox' ? h('p', {}, label) : h('label', { for: id }, label);
        return h('div', { class: 'mha-nb-setting' }, row(name, control), help ? fold(`help-${input.id}`, 'What it does', false, h('p', { class: 'mha-nb-dim' }, help)) : null);
    }

    /** Counting, adding and naming the pictures of one folder: the people's or the places'. */
    function pictureSet(id, what, unknown, ...naming) {
        const set = api[id], strangers = set.strangers(), wait = ` of ${what}`;
        const file = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: async () => {
            if (!file.files.length) return;
            added[id] = `Adding ${count(file.files.length, 'picture')}…`;
            refreshNow();
            const { done, wrong, unread = [] } = await set.add([...file.files]), some = list => `${list.slice(0, 5).join(', ')}${list.length > 5 ? ` and ${list.length - 5} more` : ''}`;
            added[id] = [`${count(done, 'picture')} added.`, wrong.length ? `Not taken: ${some(wrong)}.` : '', unread.length ? `Your browser cannot read ${some(unread)}. Save it as JPG or PNG and choose it again.` : ''].filter(Boolean).join(' ');
            refreshNow();
        } });
        return [h('div', { class: 'mha-nb-chips' }, file, button('Add pictures', () => file.click(), { small: true, on: true, key: `${id}-add`, glyph: 'fa-image', label: `Add pictures${wait}` }), button('Look again', async () => { await set.load(); added[id] = 'Looked again.'; refreshNow(); }, { small: true, key: `${id}-read`, glyph: 'fa-rotate', label: `Look again for pictures${wait}` })),
            h('p', { class: 'mha-nb-dim', role: 'status' }, added[id]),
            strangers.length ? fold(`${id}-strangers`, `Names that are not in the books (${strangers.length})`, false, h('p', { class: 'mha-nb-dim' }, unknown, strangers.join(', '))) : null,
            fold(`${id}-names`, 'How to name the files', false, naming.map(([name, shown]) => h('p', {}, h('b', {}, name), shown)), dim(`You can also put files straight into SillyTavern's folder data/default-user/user/images/${set.folder}. Pictures cost no tokens: the bot never sees them.`))];
    }

    /** The ZIP with all the pictures, chosen once and added by itself. */
    function packBox() {
        const file = h('input', { type: 'file', accept: '.zip,application/zip,application/x-zip-compressed', hidden: true, onchange: async () => {
            const zip = file.files[0];
            if (!zip || packing) return;
            packing = true;
            added.pack = 'Reading the ZIP…';
            refreshNow();
            let last = Date.now();
            const { done, there, wrong, left, fault } = await api.pack.add(zip, (at, all) => {
                if (Date.now() - last < 700) return;
                last = Date.now();
                added.pack = `${at.toLocaleString('en-US')} of ${count(all, 'picture')}… You can go on reading, but leave SillyTavern open.`;
                refreshNow();
            });
            packing = false;
            added.pack = fault || [`${count(done, 'picture')} added.`, there ? `${there.toLocaleString('en-US')} were there already.` : '', left ? `It broke off with ${left.toLocaleString('en-US')} to go. Choose the ZIP again to go on.` : '', wrong.length && !left ? `Not taken: ${wrong.slice(0, 5).join(', ')}${wrong.length > 5 ? ` and ${wrong.length - 5} more` : ''}.` : ''].filter(Boolean).join(' ');
            refreshNow();
        } });
        return box('Picture pack', h('p', {}, 'All the pictures in one go: people, places and episodes. The pack is a ZIP of its own that is shared beside the extension. Download it and choose it here as it is, without unpacking.'),
            h('div', { class: 'mha-nb-chips' }, file, button('Add picture pack', () => { if (!packing) file.click(); }, { small: true, on: true, key: 'pack-add', glyph: 'fa-file-zipper' })),
            h('p', { class: 'mha-nb-dim', role: 'status' }, added.pack));
    }

    function pictureBox() {
        const n = api.pictures.count(), m = api.places.count(), e = api.episodes.count();
        return [packBox(), box('Pictures of people', h('p', {}, n === null ? 'The picture folder has not been read yet.' : n ? `${count(n, 'picture')} in the folder.` : 'No pictures yet. The cards show an outline until you add some.'),
            pictureSet('pictures', 'people', '', ['Himiko Toga.png', ' is shown whenever nothing better fits.'], ['Himiko Toga [MHA-16].png', ' is shown from that period on.'], ['Himiko Toga [TG05].png', ' is shown in that one state.'], ['Himiko Toga - Costume.png', ' is shown when that is what she wears (also Uniform, Gym clothes, Everyday clothes, Hospital, No mask).'])),
        box('Pictures of places', h('p', {}, m === null ? 'The picture folder has not been read yet.' : m ? `${count(m, 'picture')} in the folder.` : 'No pictures yet. With one, the place of the scene stands at the top of the first page.'),
            row(h('p', {}, 'Show the place on the first page'), toggle(api.places.on(), () => api.places.setOn(!api.places.on()), 'Show the place on the first page', 'places-on')),
            pictureSet('places', 'places', 'They are shown when the location line of the HUD says the same words: ', ['Heights Alliance.png', ' is shown whenever nothing better fits.'], ['Heights Alliance - Common room.png', ' is a spot inside it.'], ['Jaku City [MHA-18 to MHA-22].png', ' is shown in these periods only, one with [MHA-18] from that period on.'], ['Any - Rooftop.png', ' is shown for a rooftop that has no picture of its own.'], ['My own agency.png', ' is shown when the location line names it.'])),
        box('Pictures of episodes', h('p', {}, e === null ? 'The picture folder has not been read yet.' : e ? `${count(e, 'picture')} in the folder.` : 'No pictures yet. With one, the episode you are in stands at the top of the first page instead of the place.'),
            row(h('p', {}, 'Show the episode while the story follows canon'), toggle(api.episodes.on(), () => api.episodes.setOn(!api.episodes.on()), 'Show the episode while the story follows canon', 'episodes-on')),
            pictureSet('episodes', 'episodes', 'Their names do not start with the code of an episode: ', ['MHA-05.03 - The obstacle course.jpg', ' is shown during episode 3 of MHA-05; the words after the code are up to you.'], ['MHA-05.03.09 - Mine field.jpg', ' is shown from the ninth scene of that episode on.']))];
    }

    function drawSettings() {
        const look = api.look(), sections = panelSettings();
        return [box('Look', h('div', { class: 'mha-nb-looks' }, LOOK_NAMES.map(([id, name, glyph]) => button(name, () => api.setLook(id), { on: look === id, pressed: look === id, key: `look-${id}`, glyph }))),
            dim('Automatic: day or night by the clock of your story when you are on the heroes\' side, the hideout when you play a villain, the rooftops when you play a vigilante.'),
            row(h('p', {}, 'Button beside the message box'), toggle(api.buttonOn(), () => api.setButton(!api.buttonOn()), 'Button beside the message box', 'nb-button')),
            row(h('p', {}, 'Bar above the chat with the place and who is there'), toggle(api.bar.on(), () => api.bar.setOn(!api.bar.on()), 'Bar above the chat with the place and who is there', 'nb-bar'))),
        pictureBox(),
        sections.map((list, i) => h('section', { class: 'mha-nb-box' }, fold(`section-${i}`, h('span', { class: 'mha-nb-h3' }, SECTIONS[i] ?? 'More'), false, list.map(settingRow)))),
        dim(`Version ${api.version}`)];
    }

    // -----------------------------------------------------------------------------------------------------------
    // Diary
    // -----------------------------------------------------------------------------------------------------------

    const VIEWS = [['story', 'Chapters', 'fa-book-open'], ['people', 'People', 'fa-users'], ['stars', 'Starred', 'fa-star'], ['numbers', 'Numbers', 'fa-chart-simple']];
    const RECAP_NAMES = { '': 'Do not send it', short: 'Short', normal: 'Normal', long: 'Long' };
    const sizeOf = text => (text ? `about ${Math.max(10, Math.round(api.diary.tokens(text) / 10) * 10).toLocaleString('en-US')} tokens` : 'nothing yet');
    const recapChoice = (id, onchange) => h('select', { id, 'data-key': id, onchange }, ['', ...api.diary.sizes].map(size => h('option', { value: size }, RECAP_NAMES[size] ?? size)));

    function buildDiary() {
        const r = parts.recap = {}, c = parts.carry = {};
        r.size = recapChoice('mha_nb_recap', () => { api.diary.set({ recap: r.size.value }); });
        r.text = h('textarea', { id: 'mha_nb_recap_text', 'data-key': 'recap-text', rows: 9, maxlength: api.diary.most, oninput: () => { if (!r.typed) r.at = api.diary.mark(); r.typed = true; r.unsaved.hidden = false; } });
        r.unsaved = h('p', { class: 'mha-nb-dim', role: 'status', hidden: true }, 'Not saved yet: press "Save my wording", and the bot gets it.');
        r.note = h('p', { class: 'mha-nb-dim', 'aria-live': 'polite' });
        r.back = button('Make it from the diary again', () => { r.typed = false; api.diary.set({ text: '' }); }, { small: true, key: 'recap-back' });
        r.words = h('div', {}, h('label', { for: 'mha_nb_recap_text' }, 'What the bot gets. Change it as you like: your wording stays, and only what happens later is added.'), r.text, r.unsaved,
            h('div', { class: 'mha-nb-chips' }, button('Save my wording', () => { r.typed = false; api.diary.set({ text: r.text.value.trim() === r.made.trim() ? '' : r.text.value, at: r.at }); }, { small: true, on: true, key: 'recap-save' }), r.back));
        c.keep = h('input', { type: 'number', id: 'mha_nb_keep', 'data-key': 'mha_nb_keep', min: 2, max: 400, step: 1, inputmode: 'numeric', oninput: () => { c.typed = true; } });
        c.recap = recapChoice('mha_nb_carry', () => { c.typed = true; });
        c.why = h('p', { class: 'mha-nb-dim' });
        c.said = h('p', { class: 'mha-nb-said', role: 'status' });
        c.go = button('Continue in a new chat', async () => {
            c.go.disabled = true;
            c.said.textContent = 'One moment…';
            const answer = await api.diary.start({ keep: Math.min(400, Math.max(2, Math.round(Number(c.keep.value)) || 20)), recap: c.recap.value });
            c.go.disabled = false;
            if (answer.ok) { c.typed = r.typed = false; body.scrollTop = 0; }
            refreshNow();
            c.said.textContent = answer.text;
        }, { on: true, key: 'carry-go', glyph: 'fa-forward' });
        parts.diaryTop = h('div');
        parts.diaryPages = h('div');
        let wait = null;
        r.find = h('input', { type: 'search', id: 'mha_nb_seek', placeholder: 'Dabi, Kamino, "final exam" …', autocomplete: 'off', oninput: () => { clearTimeout(wait); wait = setTimeout(() => { sought = r.find.value.trim(); refreshNow(); }, 200); } });
        r.views = VIEWS.map(([id, name, glyph]) => [id, button(name, () => { view = id; shownPerson = null; sought = r.find.value = ''; refreshNow(); }, { key: `view-${id}`, glyph })]);
        r.tools = h('section', { class: 'mha-nb-box' }, h('div', { class: 'mha-nb-looks' }, r.views.map(x => x[1])), h('label', { for: 'mha_nb_seek' }, 'Search the diary'), r.find);
        const f = parts.file = {};
        f.whole = h('input', { type: 'checkbox', id: 'mha_nb_file_whole', checked: true });
        f.pics = h('input', { type: 'checkbox', id: 'mha_nb_file_pics', checked: true });
        f.said = h('p', { class: 'mha-nb-said', role: 'status' });
        f.go = button('Save as a file', async () => {
            if (f.busy) return;
            // Not "disabled": that would throw the keyboard out of the notebook.
            f.busy = true;
            f.go.setAttribute('aria-disabled', 'true');
            f.said.textContent = 'One moment…';
            try { f.said.textContent = await api.diary.book({ whole: f.whole.checked, pictures: f.pics.checked, step: (n, of) => { f.said.textContent = `Packing the pictures (${n} of ${of})…`; } }); } catch (error) {
                console.error('[MHA - Helper Bot Extension]', 'the diary could not be saved as a file', error);
                f.said.textContent = 'That did not work. The browser console (F12) says why.';
            }
            f.busy = false;
            f.go.removeAttribute('aria-disabled');
        }, { on: true, key: 'file-go', glyph: 'fa-book' });
        f.box = box('Keep the story', h('p', {}, 'Your whole diary as one file that opens in any browser, also without SillyTavern. It can be printed as well.'),
            h('label', { class: 'mha-nb-check', for: 'mha_nb_file_whole' }, f.whole, 'Every moment (otherwise the first and last of each chapter, and those with a star)'), h('label', { class: 'mha-nb-check', for: 'mha_nb_file_pics' }, f.pics, 'With pictures'), f.go, f.said);
        c.box = h('section', { class: 'mha-nb-box' }, h('h3', {}, 'Continue in a new chat'),
            h('p', {}, 'For a chat that has become long and slow. The new chat picks up right where this one stands and takes along the diary, the scenes already played, what you changed and your facts. This chat stays as it is.'),
            fold('carry', 'Start the next part…', false, h('label', { for: 'mha_nb_keep' }, 'How many of the last messages the bot still gets word for word'), c.keep,
                h('label', { for: 'mha_nb_carry' }, 'The story so far, for everything before them'), c.recap, c.why, c.go), c.said);
        r.box = box('The story so far', h('p', {}, 'A recap made from the diary, for a bot that has lost sight of how the story began. It goes out with every reply.'), h('label', { for: 'mha_nb_recap' }, 'How long'), r.size, r.note, r.words);
        return h('div', { class: 'mha-nb-page' }, parts.diaryTop, r.tools, parts.diaryPages, f.box, r.box, c.box);
    }

    function updateDiary() {
        const { moments, chapters } = api.diary.read(), own = api.diary.prefs(), offer = api.diary.offer(), r = parts.recap, c = parts.carry;
        // What was typed belongs to the chat it was typed in.
        if (parts.diaryChat !== api.diary.chat()) { parts.diaryChat = api.diary.chat(); r.typed = c.typed = false; c.said.textContent = parts.file.said.textContent = r.find.value = sought = ''; view = 'story'; shownPerson = null; }
        r.tools.hidden = parts.file.box.hidden = !moments.length;
        for (const [id, el] of r.views) { const on = !sought && id === view; el.classList.toggle('mha-nb-on', on); el.setAttribute('aria-pressed', String(on)); }
        const stars = api.diary.stars();
        put(parts.diaryPages, !moments.length ? [] : sought ? drawFoundMoments(stars) : view === 'people' ? drawPeople(stars) : view === 'stars' ? drawStarred(moments, stars) : view === 'numbers' ? drawNumbers() : drawChapters(chapters, moments, stars));
        r.size.value = own.recap;
        r.made = own.recap ? api.diary.recap(own.recap) : '';
        const goes = own.recap ? api.diary.recap() : '', aside = api.diary.aside();
        r.note.textContent = own.recap && aside ? `${sizeOf(goes)} with every reply, made from the diary. Your own words are not sent now: they end at a moment that is no longer in this chat. They are still below; save them once more if they are right for it.` : !own.recap ? 'Nothing is sent now. If another extension already sums up your chat, leave it at that.' : `${sizeOf(goes)} with every reply${own.text.trim() ? ', in your own words; what happens after that is added by itself' : goes ? ', and it grows with the story' : ': the story is still short enough without it'}.`;
        r.words.hidden = !own.recap;
        r.back.hidden = !own.text.trim();
        if (!r.typed) r.text.value = aside ? own.text : goes;
        r.unsaved.hidden = !r.typed;
        r.box.hidden = !moments.length;
        c.box.hidden = offer.group || !moments.length;
        put(parts.diaryTop, drawDiaryTop(moments, chapters, own));
        if (!c.typed) { c.keep.value = Math.min(offer.keep, Math.max(2, offer.messages - 1)); c.recap.value = own.recap || (offer.summarized ? '' : 'normal'); }
        c.why.textContent = offer.summarized ? 'Another extension has summed up this chat, and its summary comes along. The two together would tell the bot everything twice.' : 'You can change both later on this page.';
    }

    function drawDiaryTop(moments, chapters, own) {
        if (!moments.length) return box('Nothing written yet', h('p', {}, 'The diary fills itself while you play, from the HUD the bot writes above each reply. There is nothing to do, and it costs no tokens.'));
        const periods = new Set(chapters.map(x => x.era)).size;
        const down = (to, text, glyph) => !to.hidden && button(text, () => to.scrollIntoView({ block: 'start', behavior: 'smooth' }), { small: true, key: `diary-down-${glyph}`, glyph });
        return [box(own.part > 1 ? `Your story, part ${own.part}` : 'Your story so far', row(h('p', {}, `${count(moments.length, 'moment')}, ${count(chapters.length, 'chapter')}, ${count(periods, 'period')}.`),
            view === 'story' && !sought && button(latestFirst ? 'From the beginning' : 'Latest first', () => { latestFirst = !latestFirst; refreshNow(); }, { small: true, key: 'diary-order', glyph: 'fa-arrow-down-up-across-line' })),
            h('div', { class: 'mha-nb-chips' }, down(parts.file.box, 'Keep the story', 'fa-book'), down(parts.recap.box, 'The story so far', 'fa-scroll'), down(parts.carry.box, 'Continue in a new chat', 'fa-forward')))];
    }

    /** Periods one after the other, and in each the places the story stayed in. */
    function drawChapters(chapters, moments, stars) {
        const runs = [], marks = moments.some(m => m.code);
        chapters.forEach((chapter, i) => { if (runs.at(-1)?.era === chapter.era) runs.at(-1).list.push([chapter, i]); else runs.push({ era: chapter.era, title: chapter.title, first: i, list: [[chapter, i]] }); });
        const last = runs.length - 1, shown = runs.map((run, n) => {
            const { era, list } = run, order = latestFirst ? [...list].reverse() : list;
            const heading = h('span', { class: 'mha-nb-h3' }, h('span', { class: 'mha-nb-number' }, periodNumber(era)), PERIODS[era] ?? (periodName(era) === era ? run.title || era : periodName(era)));
            return lateFold(`diary-${run.first}-${era}`, [heading, h('span', { class: 'mha-nb-dim' }, ` ${count(list.length, 'chapter')}`)], n === last, () => h('div', { class: 'mha-nb-chapters' }, drawGlance(list.map(x => x[0]), n < last), order.map(([chapter, i]) => drawChapter(chapter, i, marks, stars))));
        });
        return latestFirst ? shown.reverse() : shown;
    }

    /** One period in short: its pictures, its people, what went another way. A single short stay needs none. */
    function drawGlance(list, over) {
        const moments = list.flatMap(c => c.moments);
        if (list.length < 2 || moments.length < 6) return null;
        const g = api.diary.glance(moments), pics = [];
        for (const c of list) { const pic = api.diary.picture(c); if (pic && !pics.some(p => p.url === pic.url)) pics.push(pic); }
        // Spread over the period, not the first four.
        const some = pics.length <= 4 ? pics : [0, 1, 2, 3].map(n => pics[Math.round(n * (pics.length - 1) / 3)]);
        const people = g.people.filter(p => p.known);
        return h('section', { class: 'mha-nb-box mha-nb-glance' },
            some.length > 1 ? h('div', { class: 'mha-nb-panels' }, some.map(pic => picture(pic, { loading: 'lazy' }, lost => lost.remove()))) : null,
            h('h4', {}, over ? 'This part in short' : 'This part so far'),
            g.places.length ? h('p', {}, h('b', {}, 'Places: '), g.places.slice(0, 6).map(p => p.label).join(', '), g.places.length > 6 ? ` and ${g.places.length - 6} more` : '') : null,
            people.length ? h('div', { class: 'mha-nb-crowd' }, people.slice(0, 10).map(p => personFace(p, p.moments.at(-1))), people.length > 10 ? dim(`+${people.length - 10}`) : null) : null,
            g.turns.length ? [h('p', {}, h('b', {}, 'What changed')), turnList(g.turns, 8)] : null,
            g.stars.length ? [h('p', {}, h('b', {}, 'Starred')), h('ul', {}, g.stars.slice(0, 6).map(m => h('li', {}, m.beat || m.title)))] : null);
    }

    const turnList = (turns, most) => h('ul', { class: 'mha-nb-turns' }, turns.slice(0, most).map(t => h('li', {}, `${t.name}: ${t.text}`)), turns.length > most ? h('li', {}, `and ${turns.length - most} more`) : null);

    /** The star of a moment. `where` tells apart the places on the page the same moment stands in. */
    const starButton = (m, stars, where) => { const on = stars.has(m); return h('button', { type: 'button', class: `mha-nb-star${on ? ' mha-nb-on' : ''}`, 'data-key': `star-${where}-${m.at}`, 'aria-pressed': String(on), title: on ? 'Take the star off' : 'Keep this moment with a star', 'aria-label': on ? 'Take the star off this moment' : 'Give this moment a star', onclick: () => api.diary.star(m) }, h('i', { class: `${on ? 'fa-solid' : 'fa-regular'} fa-star`, 'aria-hidden': 'true' })); };
    const momentList = (moments, stars, where) => h('ol', { class: 'mha-nb-moments' }, moments.map(m => h('li', {}, momentButton(m), starButton(m, stars, where))));
    /** Moments under the period they belong to. */
    function byPeriod(moments, stars, where) {
        const runs = [];
        for (const m of moments) if (runs.at(-1)?.[0] === m.era) runs.at(-1)[1].push(m); else runs.push([m.era, [m]]);
        return runs.map(([era, list]) => box([h('span', { class: 'mha-nb-number' }, periodNumber(era)), periodName(era)], momentList(list, stars, where)));
    }

    const MOST_FOUND = 200;
    function drawFoundMoments(stars) {
        const found = api.diary.find(sought);
        if (!found.length) return box(`Nothing with "${sought}"`, h('p', {}, 'The search looks at what happened, the places, the people in the scene, what changed and the periods. It finds words by their beginning; words in quotation marks have to stand together.'));
        return [dim(`${count(found.length, 'moment')} with "${sought}"${found.length > MOST_FOUND ? `, the latest ${MOST_FOUND} of them` : ''}`), byPeriod(found.slice(-MOST_FOUND), stars, 'find')];
    }

    function drawStarred(moments, stars) {
        return stars.size ? byPeriod(moments.filter(m => stars.has(m)), stars, 'kept') : box('No stars yet', h('p', {}, 'Press the star beside a moment to keep it here. If the bot gets a recap from this diary, starred moments go into it first.'));
    }

    // People
    const openPerson = id => { focusNext = 'person-back'; shownPerson = id; view = 'people'; sought = parts.recap.find.value = ''; body.scrollTop = 0; refreshNow(); body.scrollTop = parts.recap.tools.offsetTop - body.offsetTop; };
    /** A small face that leads to the person's history. */
    function personFace(p, moment, where = 'here') {
        const name = p.label, pic = api.diary.face(p.label, moment), blank = h('span', { class: 'mha-nb-initials' }, initials(name));
        return h('button', { type: 'button', class: 'mha-nb-small-face', 'data-key': `face-${where}-${moment.at}-${p.id}`, title: name, 'aria-label': `${name}: their history in this story`, onclick: () => openPerson(p.id) }, pic ? picture(pic, { loading: 'lazy' }, lost => lost.replaceWith(blank)) : blank);
    }
    const portrait = (label, moment) => { const pic = api.diary.face(label, moment), blank = h('span', { class: 'mha-nb-blank', 'aria-hidden': 'true' }, h('span', {}, initials(label))); return h('span', { class: 'mha-nb-face' }, pic ? picture(pic, { loading: 'lazy' }, lost => lost.replaceWith(blank)) : blank); };

    function drawPeople(stars) {
        const people = api.diary.people(), one = shownPerson && people.find(p => p.id === shownPerson);
        if (one) return drawPerson(one, stars);
        const known = people.filter(p => p.known), others = people.filter(p => !p.known);
        if (!people.length) return box('Nobody yet', h('p', {}, 'The diary knows who was there from the note the bot writes under each reply. This chat has none so far.'));
        return [known.length ? h('div', { class: 'mha-nb-meet' }, known.map(p => { const name = p.label; return h('button', { type: 'button', class: 'mha-nb-met', 'data-key': `met-${p.id}`, onclick: () => openPerson(p.id) }, portrait(p.label, p.moments.at(-1)), h('b', {}, name), h('span', { class: 'mha-nb-dim' }, count(p.moments.length, 'moment'))); })) : null,
            others.length ? fold('met-others', `Not in the books (${others.length})`, !known.length, h('div', { class: 'mha-nb-chips' }, others.slice(0, 80).map(p => button(`${p.label} (${p.moments.length})`, () => openPerson(p.id), { small: true, key: `met-${p.id}` })), others.length > 80 ? dim(`and ${others.length - 80} more`) : null)) : null];
    }

    /** What somebody has been through in this story, from the first meeting to the last. */
    function drawPerson(p, stars) {
        const name = p.label, first = p.moments[0], last = p.moments.at(-1), where = m => [m.place, periodName(m.era)].filter(Boolean).join(', ');
        return [h('div', { class: 'mha-nb-chips' }, button('Everybody', () => { focusNext = `met-${p.id}`; shownPerson = null; refreshNow(); }, { small: true, key: 'person-back', glyph: 'fa-chevron-left' })),
            h('section', { class: 'mha-nb-box' }, h('h3', {}, name), dim(`${count(p.moments.length, 'moment')} in ${count(p.eras.length, 'period')}`),
                h('div', { class: 'mha-nb-life' }, p.eras.map(e => h('figure', {}, portrait(p.label, e.moments.at(-1)), h('figcaption', {}, h('b', {}, periodName(e.era)), h('span', { class: 'mha-nb-dim' }, count(e.moments.length, 'moment')))))),
                h('p', {}, h('b', {}, `First in the scene (${where(first)}): `), first.beat || first.title), last !== first ? h('p', {}, h('b', {}, `Last in the scene (${where(last)}): `), last.beat || last.title) : null,
                p.notes.length ? [h('p', {}, h('b', {}, 'What has changed for them')), turnList(p.notes, 20)] : null),
            p.eras.map((e, i) => lateFold(`person-${p.id}-${e.era}`, [h('span', { class: 'mha-nb-number' }, periodNumber(e.era)), `${periodName(e.era)}: ${count(e.moments.length, 'moment')}`], p.eras.length === 1 || i === p.eras.length - 1, () => momentList(e.moments.filter(m => m.beat), stars, 'person')))];
    }

    // Numbers
    function drawNumbers() {
        const n = api.diary.numbers(), tile = (value, name) => h('div', { class: 'mha-nb-tile' }, h('b', {}, value.toLocaleString('en-US')), h('span', {}, name));
        const bars = (heading, list, act) => { const most = Math.max(1, ...list.map(x => x.times)); return list.length ? box(heading, h('ul', { class: 'mha-nb-bars' }, list.map(x => h('li', {}, act ? h('button', { type: 'button', class: 'mha-nb-plain', 'data-key': `num-${x.id}`, onclick: () => act(x) }, x.label) : h('span', {}, x.label), h('span', { class: 'mha-nb-track', 'aria-hidden': 'true' }, h('span', { style: `width:${Math.max(2, Math.round(100 * x.times / most))}%` })), h('span', {}, x.times.toLocaleString('en-US')))))) : null; };
        return [h('div', { class: 'mha-nb-tiles' }, tile(n.moments, n.moments === 1 ? 'moment' : 'moments'), tile(n.eras.length, n.eras.length === 1 ? 'period' : 'periods'), tile(n.places.length, n.places.length === 1 ? 'place' : 'places'), tile(n.people.length, n.people.length === 1 ? 'person of canon met' : 'people of canon met'), n.others ? tile(n.others, n.others === 1 ? 'other met' : 'others met') : null, tile(n.turns, n.turns === 1 ? 'change noted' : 'changes noted'), tile(n.stars, 'starred')),
            n.canon === null ? null : box('Canon and your own', h('div', { class: 'mha-nb-bar', role: 'img', 'aria-label': `${n.canon} of ${n.moments} moments in scenes of canon` }, h('span', { style: `width:${Math.round(100 * n.canon / Math.max(1, n.moments))}%` })), dim(`${count(n.canon, 'moment')} in scenes of canon, ${(n.moments - n.canon).toLocaleString('en-US')} of your own`)),
            bars('Most often with you', n.people.slice(0, 10).map(p => ({ id: p.id, label: p.label, times: p.moments.length })), x => openPerson(x.id)), bars('Where the story was', n.places.slice(0, 8)), n.eras.length > 1 ? bars('By period', n.eras.map(e => ({ label: periodName(e.era), times: e.times }))) : null,
            dim('Counted from the HUD of each reply. One moment is one reply.')];
    }

    function drawChapter(chapter, i, marks, stars) {
        const { moments, people } = chapter, first = moments[0], last = moments.at(-1), pic = api.diary.picture(chapter);
        const strip = pic && h('div', { class: 'mha-nb-strip' }, picture(pic, { loading: 'lazy' }, () => strip.remove()));
        const turns = api.diary.turns(moments), seen = new Set();
        // Everybody once, however many names the bot has for them, and without the player.
        const met = people.map(name => { const who = api.diary.who(name); return { name, who: who && { ...who, book: who.label, label: name } }; })
            .filter(({ name, who }) => { const id = who?.id ?? name; return !api.diary.isMe(name) && !(who && api.diary.isMe(who.book)) && !seen.has(id) && seen.add(id); });
        const beats = moments.filter(m => m.beat), canon = moments.filter(m => m.code).length;
        return h('article', { class: 'mha-nb-box mha-nb-chapter' }, strip,
            h('div', { class: 'mha-nb-grow' },
                h('h4', {}, chapter.place || 'Somewhere', marks ? h('span', { class: 'mha-nb-tag' }, canon * 2 >= moments.length ? 'Canon' : 'Your own') : null),
                chapter.region || chapter.times.length ? dim([chapter.region, chapter.times.join(' to ')].filter(Boolean).join(' · ')) : null,
                met.length ? h('div', { class: 'mha-nb-crowd' }, met.slice(0, 6).map(({ name, who }) => (who ? personFace(who, last, 'chapter') : smallFace(name, last))), met.length > 6 ? h('span', { class: 'mha-nb-dim', title: met.slice(6).map(x => x.name).join(', ') }, `+${met.length - 6}`) : null) : null,
                beats.length ? h('div', { class: 'mha-nb-told' }, h('p', {}, beats[0].beat), starButton(beats[0], stars, 'first')) : null,
                beats.length > 1 ? h('div', { class: 'mha-nb-told' }, h('p', {}, h('b', {}, beats.length > 2 ? '… and at the end: ' : 'Then: '), beats.at(-1).beat), starButton(beats.at(-1), stars, 'last')) : null,
                turns.length ? turnList(turns, 6) : null,
                beats.length > 2 ? lateFold(`chapter-${i}-${first.at}`, `All ${beats.length} moments`, false, () => momentList(beats, stars, 'all')) : button('Go to it in the chat', () => api.diary.goTo(first.at), { small: true, key: `go-${first.at}` })));
    }

    const hourOf = time => /\d{1,2}:\d{2}(?:\s*[ap]\.?m\.?)?/i.exec(time)?.[0] ?? '';
    const momentButton = m => h('button', { type: 'button', class: 'mha-nb-moment', 'data-key': `moment-${m.at}`, title: 'Go to it in the chat', onclick: () => api.diary.goTo(m.at) },
        h('span', { class: 'mha-nb-dim' }, [hourOf(m.time), m.spot].filter(Boolean).join(' · ') || `Message ${m.at}`), h('span', {}, m.beat), m.condition ? h('span', { class: 'mha-nb-dim' }, `Condition: ${m.condition}`) : null);

    function smallFace(name, moment) {
        const pic = api.diary.face(name, moment), blank = h('span', { class: 'mha-nb-initials' }, initials(name));
        return h('span', { class: 'mha-nb-small-face', title: name, role: 'img', 'aria-label': name }, pic ? picture(pic, { loading: 'lazy' }, lost => lost.replaceWith(blank)) : blank);
    }

    // -----------------------------------------------------------------------------------------------------------
    // News
    // -----------------------------------------------------------------------------------------------------------

    const KINDS = { notice: 'Notice', letter: 'Letter to the editor', advert: 'Advertisement', sport: 'Sports', local: 'Local news', review: 'Review', weather: 'Weather', search: 'Search notice', travel: 'Trains and roads', business: 'Business', you: 'About you' };
    const NEWS_FIELDS = [['name', 'Your name in the paper'], ['school', 'Your school'], ['agency', 'Your agency'], ['place', 'The town']];

    function buildNews() {
        const y = parts.you = {}, groups = [...new Set(STANDINGS.map(s => s[0]))];
        const tell = change => api.news.set({ ...change });
        y.about = h('select', { id: 'mha_nb_news_about', 'data-key': 'news-about', onchange: () => tell({ about: y.about.value, turn: 0 }) },
            h('option', { value: '' }, 'What the story shows by itself'), h('option', { value: 'none' }, 'Nothing about me'),
            groups.map(g => h('optgroup', { label: g }, STANDINGS.filter(s => s[0] === g).map(([, id, text]) => h('option', { value: id }, text)))));
        y.fields = NEWS_FIELDS.map(([id, text]) => {
            const el = h('input', { id: `mha_nb_news_${id}`, type: 'text', maxlength: 60, 'data-key': `news-${id}`, onchange: () => tell({ [id]: el.value }) });
            return [id, el, h('div', {}, h('label', { for: el.id }, text), el)];
        });
        y.note = dim('');
        parts.paper = h('div');
        return h('div', { class: 'mha-nb-page' }, parts.paper, box('You in the paper',
            h('p', {}, 'The paper is put together from finished articles. It costs no tokens and the bot does not see it, unless you put an article into your message.'),
            h('label', { for: 'mha_nb_news_about' }, 'What the paper knows about you'), y.about, h('div', { class: 'mha-nb-two' }, y.fields.map(f => f[2])), y.note));
    }

    function updateNews(d, say) {
        const y = parts.you, own = api.news.prefs(), here = d && !d.stale && !d.otherWorld ? d.state : null, era = eraNow(d), days = editions(era);
        const guess = api.news.guess(here), who = Object.fromEntries(NEWS_FIELDS.map(([f]) => [f, own[f] || guess[f]]));
        y.about.value = own.about;
        for (const [id, el] of y.fields) { if (document.activeElement !== el) el.value = own[id]; el.placeholder = guess[id] || 'unknown'; }
        const data = api.news.data();
        if (data === undefined) return put(parts.paper, dim('One moment…'));
        if (!data) return put(parts.paper, box('No paper today', h('p', {}, 'The file with the articles (news.json) could not be loaded. Install the extension again, then reload the page.')));
        if (!days.length) return put(parts.paper, box('No paper today', h('p', {}, era ? 'There are editions for the main story, from the entrance exam on. This part of the story has none.' : 'Open an MHA chat and play a turn: the paper goes by the period the story is in.')));
        const shown = days.includes(shownPaper) ? shownPaper : era, at = days.indexOf(shown), today = shown === era, on = new Set((d.whatIfs ?? []).map(([id]) => id));
        const chapter = today ? d.books?.find(b => b.result?.progress)?.result.progress.chapter ?? 1 : Infinity;
        const articles = edition(data, { era: shown, chapter, on, hidden: own.hidden });
        const side = sideOf({ affiliation: here?.affiliation, player: d.player, persona: api.persona() }).side;
        const id = caseNow({ era: shown, now: era, chapter, side, about: own.about || (TO_NEWS[api.license.prefs().state] ?? ''), played: api.news.played(), course: guess.course && !d.player?.name, exam: api.license.guess().exam });
        const you = id && !own.hidden.includes(`you-${id}`) ? articleOn(data, id, who, { chat: api.diary.chat(), turn: own.turn }) : null;
        const fromCard = !own.about && !!TO_NEWS[api.license.prefs().state];
        y.note.textContent = id && !you && !own.hidden.includes(`you-${id}`) ? 'The paper has something about you, but it needs your name for it. Write it in the first field.' : fromCard ? 'What the paper knows comes from your hero license, on the page Characters.' : '';
        const turnTo = n => { shownPaper = days[n] === era ? null : days[n]; body.scrollTop = 0; refreshNow(); };
        const thin = paperOf(shown) >= 19 && paperOf(shown) <= 22;
        const [lead, ...rest] = articles, struck = own.hidden.length;
        put(parts.paper, h('section', { class: 'mha-nb-box mha-nb-paper' },
            h('h3', { class: 'mha-nb-masthead' }, thin ? 'Emergency Edition' : 'Morning Edition'),
            h('div', { class: 'mha-nb-dateline' }, button('', () => turnTo(at - 1), { small: true, key: 'news-back', glyph: 'fa-chevron-left', label: 'Earlier edition' }),
                h('span', {}, [`${shown} · ${periodName(shown)}`, api.calendar(shown)].filter(Boolean).join(' · ')),
                button('', () => turnTo(at + 1), { small: true, key: 'news-on', glyph: 'fa-chevron-right', label: 'Later edition' })),
            lead ? drawArticle(lead, say, true) : h('p', {}, 'Nothing in this edition fits your story.'),
            h('div', { class: 'mha-nb-columns' }, you && drawArticle(you, x => x), rest.map(a => drawArticle(a, say))),
            struck ? h('div', { class: 'mha-nb-chips' }, button(`Bring back ${count(struck, 'struck article')}`, () => api.news.set({ hidden: [] }), { small: true, key: 'news-all' })) : null));
        parts.paper.querySelector('[data-key=news-back]').disabled = at === 0;
        parts.paper.querySelector('[data-key=news-on]').disabled = today;
    }

    function drawArticle(a, say, big = false) {
        const told = { ...a, head: say(a.head), text: say(a.text) };
        return h('article', { class: `mha-nb-article${big ? ' mha-nb-lead' : ''}${a.kind === 'you' ? ' mha-nb-you' : ''}` },
            KINDS[a.kind] && h('small', {}, KINDS[a.kind]), h('h4', {}, told.head), h('p', {}, told.text),
            h('div', { class: 'mha-nb-chips' },
                button('Put it in my message', () => api.news.quote(told), { small: true, key: `news-quote-${a.id}` }),
                a.more > 1 && button('Another version', () => api.news.set({ turn: api.news.prefs().turn + 1 }), { small: true, key: 'news-turn' }),
                button('Not in my story', () => api.news.set({ hidden: [...api.news.prefs().hidden, a.id] }), { small: true, key: `news-off-${a.id}` })));
    }

    // -----------------------------------------------------------------------------------------------------------
    // The map of Japan
    // -----------------------------------------------------------------------------------------------------------

    const GLYPHS = { quiet: '', uneasy: '', fight: 'fa-burst', ruins: 'fa-house-crack', hold: 'fa-shield-halved', build: 'fa-hammer' };
    /** The period the map shows (null: the story's), the place that is open, and whether later periods may be seen. */
    let mapEra = null, mapPlace = null, mapAhead = false;

    function buildMap() {
        const m = parts.japan = {};
        const sheet = (id, alt) => { const img = h('img', { alt, draggable: 'false' }), pins = h('div', { class: 'mha-nb-pins' }); const el = h('div', { class: `mha-nb-sheet mha-nb-${id}` }, h('div', { class: 'mha-nb-land' }, img, pins)); m[id] = { img, pins, el }; return el; };
        m.head = h('div', { class: 'mha-nb-grow' });
        m.range = h('input', { type: 'range', min: 0, step: 1, 'data-key': 'map-range', 'aria-label': 'Period', oninput: () => { mapEra = m.eras[Number(m.range.value)]; refresh(); } });
        m.back = button('', () => step(-1), { key: 'map-back', label: 'One period back', glyph: 'fa-chevron-left' });
        m.on = button('', () => step(1), { key: 'map-on', label: 'One period on', glyph: 'fa-chevron-right' });
        m.under = h('div', { class: 'mha-nb-under' });
        m.card = h('div', { class: 'mha-nb-box mha-nb-spot', 'aria-live': 'polite' });
        m.list = h('div', { class: 'mha-nb-box' });
        const step = by => { const at = m.eras.indexOf(m.era) + by; if (m.eras[at]) { mapEra = m.eras[at]; refreshNow(); } };
        return h('div', { class: 'mha-nb-page' },
            h('section', { class: 'mha-nb-box' }, m.head, h('div', { class: 'mha-nb-row mha-nb-time' }, m.back, m.range, m.on), m.under),
            h('div', { class: 'mha-nb-atlas' }, h('div', { class: 'mha-nb-side' }, sheet('japan', 'Map of Japan'), m.list), h('div', { class: 'mha-nb-side' }, sheet('tokyo', 'Map of Tokyo and the coast to Aichi'), m.card)));
    }

    function choosePin(id) {
        mapPlace = mapPlace === id ? null : id;
        refreshNow();
        // In a narrow window the card is far below the map that was pressed.
        if (mapPlace && globalThis.matchMedia?.('(max-width: 860px)').matches) parts.japan.card.scrollIntoView({ block: 'nearest' });
    }

    /** One pin: a round sign with its state, and the name beside it. */
    function pin(p, at, here, small) {
        const where = `left:${at.x.toFixed(2)}%;top:${at.y.toFixed(2)}%`, mark = GLYPHS[p.state] && !small ? icon(GLYPHS[p.state]) : null;
        const looks = ['mha-nb-pin', small && 'mha-nb-dot', here && 'mha-nb-here', p.id === mapPlace && 'mha-nb-chosen', !small && `mha-nb-${p.side}`].filter(Boolean).join(' ');
        if (small) return h('span', { class: looks, style: where, 'data-state': p.state, 'aria-hidden': 'true' });
        return h('button', { type: 'button', class: looks, style: where, 'data-state': p.state, 'data-key': `pin-${p.id}`, 'aria-pressed': String(p.id === mapPlace), 'aria-label': `${p.name}: ${STATES[p.state].toLowerCase()}${here ? ', you are here' : ''}`, onclick: () => choosePin(p.id) },
            h('span', { class: 'mha-nb-sign' }, mark), h('span', { class: 'mha-nb-tag' }, p.name));
    }

    function drawSheets(places, country, here) {
        const m = parts.japan, url = name => `${api.map.folder}${name}-${country.mood}.jpg`;
        for (const id of ['japan', 'tokyo']) if (m[id].img.getAttribute('src') !== url(id)) m[id].img.setAttribute('src', url(id));
        const f = closeUpFrame(), city = ([name, lon, lat], id) => { const at = spotOn(id, lon, lat); return at && h('span', { class: 'mha-nb-city', style: `left:${at.x.toFixed(2)}%;top:${at.y.toFixed(2)}%`, 'aria-hidden': 'true' }, name); };
        // The open one lies on top, and one with fighting above a quiet one.
        const order = p => (p.id === mapPlace ? 3 : p.id === here ? 2 : p.state === 'fight' ? 1 : 0), sorted = [...places].sort((a, b) => order(a) - order(b));
        put(m.japan.pins, [
            CITIES.filter(([, lon, lat]) => !spotOn('tokyo', lon, lat)).map(c => city(c, 'japan')),
            h('button', { type: 'button', class: 'mha-nb-frame', 'data-key': 'map-frame', style: `left:${f.x}%;top:${f.y}%;width:${f.w}%;height:${f.h}%`, 'aria-label': 'To the close-up of Tokyo and the coast', onclick: () => m.tokyo.img.scrollIntoView({ block: 'nearest' }) }, h('span', { class: 'mha-nb-tag' }, 'Close-up')),
            sorted.filter(p => p.japan).map(p => pin(p, p.japan, p.id === here, !!p.tokyo)),
        ]);
        put(m.tokyo.pins, [CITIES.map(c => city(c, 'tokyo')), sorted.filter(p => p.tokyo).map(p => pin(p, p.tokyo, p.id === here, false))]);
    }

    /** On a phone the maps are wider than the window: they start where the story is, or else in the middle of the pins. */
    function centre(places, here) {
        const m = parts.japan;
        if (m.centred) return;
        for (const id of ['japan', 'tokyo']) {
            const el = m[id].el, at = places.find(p => p.id === here)?.[id]?.x ?? 50;
            if (el.scrollWidth > el.clientWidth) el.scrollLeft = el.scrollWidth * at / 100 - el.clientWidth / 2;
        }
        m.centred = true;
    }

    /** "As in canon", or what the player says it is like in their story. */
    const ownState = (key, label, options, value, set) => h('label', { class: 'mha-nb-own' }, label, h('select', { 'data-key': key, onchange: e => set(e.target.value) },
        h('option', { value: '' }, 'As in canon'), Object.entries(options).map(([id, name]) => h('option', { value: id, selected: id === value }, name))));

    function drawSpot(places, at, here, say) {
        const p = places.find(x => x.id === mapPlace);
        if (!p) {
            const fights = places.filter(x => x.state === 'fight');
            return [h('h3', {}, fights.length ? 'Where the fighting is' : 'Pick a place'), fights.length && at.current ? h('p', {}, fights.map(x => x.name).join(', ')) : null, dim('Press a pin, and you see what the place is like at this point of the story.')];
        }
        const pic = api.map.picture(p.at, at.era, p.ruined), figure = pic && h('figure', { class: 'mha-nb-view' }, picture(pic, {}, () => figure.remove()));
        const before = historyOf(p.id, at.era, at);
        return [
            figure,
            h('div', { class: 'mha-nb-row' }, h('h3', { class: 'mha-nb-grow' }, p.name), h('span', { class: 'mha-nb-state', 'data-state': p.state }, GLYPHS[p.state] ? icon(GLYPHS[p.state]) : null, ' ', STATES[p.state])),
            p.id === here ? h('p', { class: 'mha-nb-youhere' }, icon('fa-location-dot'), ' You are here.') : null,
            p.own ? h('p', {}, h('b', {}, 'You have set this. '), `In canon: ${STATES[p.canon].toLowerCase()}. `, say(p.text)) : h('p', {}, say(p.text)),
            p.after ? h('p', {}, h('b', {}, 'Afterward: '), say(p.after)) : null,
            p.live.length ? h('div', {}, h('h4', {}, 'Right now'), h('ul', {}, p.live.map(l => h('li', {}, say(l.now))))) : null,
            p.guess ? dim('Canon never says where this is. The spot is a guess.') : p.sure ? null : dim('Canon gives no exact spot. It lies about here.'),
            at.current ? ownState(`map-own-${p.id}`, 'In your story it is', STATES, at.own[p.id]?.state ?? '', state => { focusNext = `map-own-${p.id}`; api.map.set(p.id, state, at.era); }) : null,
            before.length ? fold('map-before', 'What happened here before', false, h('ul', { class: 'mha-nb-past-of' }, before.map(x => h('li', {}, h('b', {}, `${periodName(x.era)}: `), say(x.text))))) : null,
        ];
    }

    function updateMap(d, say) {
        const m = parts.japan, now = eraNow(d), own = api.prefs().map ?? { places: {}, country: null };
        const all = mapPeriods([...Object.keys(PERIODS), ...(api.index()?.eraOrder ?? [])]), known = all.includes(now) ? now : null;
        // Periods the story has not come to stay closed: the map would tell what becomes of a place.
        m.eras = mapAhead ? all : all.slice(0, all.indexOf(known ?? 'MHA-00') + 1);
        m.era = m.eras.includes(mapEra) ? mapEra : known ?? 'MHA-00';
        const at = { era: m.era, current: m.era === known, events: d && !d.stale ? d.events ?? null : null, active: new Set(d && !d.stale ? d.on ?? [] : []), own: own.places };
        const country = countryIn(m.era, own.country), places = mapIn(at), spot = api.map.here(), here = at.current ? spot?.id ?? null : null;
        if (mapPlace && !places.some(p => p.id === mapPlace)) mapPlace = null;
        put(m.head, [
            h('h3', {}, country.title), h('p', {}, h('b', {}, periodName(m.era)), at.current ? ' · where your story is' : known ? ' · a look at another time' : ''),
            country.text ? dim(say(country.text)) : null,
        ]);
        m.range.max = m.eras.length - 1;
        m.range.value = m.eras.indexOf(m.era);
        m.range.setAttribute('aria-valuetext', periodName(m.era));
        m.range.disabled = m.eras.length < 2;
        m.back.disabled = m.era === m.eras[0];
        m.on.disabled = m.era === m.eras.at(-1);
        put(m.under, [
            h('div', { class: 'mha-nb-row mha-nb-wrap' },
                known && !at.current ? button('Back to your story', () => { mapEra = null; refreshNow(); }, { on: true, small: true, key: 'map-now' }) : null,
                mapAhead || m.eras.length < all.length ? button(mapAhead ? 'Hide what is still to come' : 'Show later periods too', () => { mapAhead = !mapAhead; refreshNow(); }, { small: true, key: 'map-ahead', pressed: mapAhead }) : null,
                at.current ? ownState('map-country', 'The country in your story', MOODS, own.country?.state ?? '', state => { focusNext = 'map-country'; api.map.set('country', state, m.era); }) : null),
            !known ? dim('The map follows your story as soon as the bot has written its HUD.') : null,
            at.current && spot && !spot.id ? dim(`You are at: ${spot.location}. The books don't say where in Japan that is, so there is no pin for it.`) : null,
        ]);
        drawSheets(places, country, here);
        centre(places, here);
        put(m.card, drawSpot(places, at, here, say));
        const used = [...new Set(places.map(p => p.state))];
        put(m.list, [
            h('h3', {}, 'All places'),
            h('div', { class: 'mha-nb-legend' }, Object.keys(STATES).filter(s => used.includes(s)).map(s => h('span', { class: 'mha-nb-state', 'data-state': s }, GLYPHS[s] ? icon(GLYPHS[s]) : null, ' ', STATES[s]))),
            h('div', { class: 'mha-nb-chips' }, [...places].sort((a, b) => a.name.localeCompare(b.name)).map(p => h('button', { type: 'button', class: `mha-nb-small mha-nb-chip${p.id === mapPlace ? ' mha-nb-on' : ''}`, 'data-key': `chip-${p.id}`, 'data-state': p.state, 'aria-pressed': String(p.id === mapPlace), onclick: () => choosePin(p.id) }, h('span', { class: 'mha-nb-sign', 'aria-hidden': 'true' }), ' ', p.name))),
            dim('The map is only for you. Nothing of it is sent to the bot.'),
        ]);
    }


    // -----------------------------------------------------------------------------------------------------------
    // The window
    // -----------------------------------------------------------------------------------------------------------

    const put = (el, children) => el.replaceChildren(...[children].flat(4).filter(x => x !== undefined && x !== null && x !== false && x !== ''));
    const sayer = () => { const say = api.sayer(); return (text, owner) => { try { return say(String(text ?? ''), owner); } catch { return String(text ?? ''); } }; };

    function build() {
        title = h('h2', { id: 'mha_nb_title' });
        const close = h('button', { type: 'button', class: 'mha-nb-close', 'aria-label': 'Close', onclick: () => dialog.close() }, icon('fa-xmark'));
        parts.tabs = h('div', { class: 'mha-nb-tabs', role: 'tablist' }, PAGES.map(([id, name, glyph]) => h('button', { type: 'button', role: 'tab', id: `mha_nb_tab_${id}`, 'aria-controls': `mha_nb_page_${id}`, 'data-page': id, 'data-key': `tab-${id}`, onclick: () => show(id) }, icon(glyph), h('span', {}, name))));
        parts.now = h('div', { class: 'mha-nb-page' });
        parts.settings = h('div', { class: 'mha-nb-page' });
        parts.start = buildStart();
        Object.assign(parts.start, { hidden: true, role: 'tabpanel' });
        parts.start.setAttribute('aria-labelledby', 'mha_nb_tab_now');
        parts.pages = { now: parts.now, story: buildStory(), map: buildMap(), people: buildPeople(), diary: buildDiary(), news: buildNews(), settings: parts.settings };
        for (const [id, el] of Object.entries(parts.pages)) { el.id = `mha_nb_page_${id}`; el.setAttribute('role', 'tabpanel'); el.setAttribute('aria-labelledby', `mha_nb_tab_${id}`); }
        parts.fault = h('p', { class: 'mha-nb-wrong', role: 'status' });
        body = h('div', { class: 'mha-nb-body' }, parts.fault, parts.start, Object.values(parts.pages));
        dialog = h('dialog', { id: 'mha_nb', class: 'mha-nb', tabindex: -1, 'aria-labelledby': 'mha_nb_title' }, h('header', {}, title, close), parts.tabs, body);
        // SillyTavern listens for keys and presses on the whole page (Escape, arrows for swipes, a press outside closes its panels).
        for (const type of ['keydown', 'keyup', 'keypress', 'mousedown', 'pointerdown', 'touchstart', 'click', 'input', 'change']) dialog.addEventListener(type, e => e.stopPropagation(), { passive: true });
        dialog.addEventListener('mousedown', e => { if (e.target === dialog) dialog.close(); });
        parts.tabs.addEventListener('keydown', e => {
            const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key], at = PAGES.findIndex(([id]) => id === page);
            if (step) { show(PAGES[(at + step + PAGES.length) % PAGES.length][0]); parts.tabs.querySelector('[aria-selected=true]').focus(); }
        });
        // With nothing in focus an arrow key would swipe the chat behind the notebook, and that can write a new reply.
        globalThis.addEventListener?.('keydown', e => {
            if (!dialog.open || (e.target !== document.body && e.target !== document.documentElement) || !/^Arrow/.test(e.key)) return;
            e.stopImmediatePropagation();
            dialog.focus({ preventScroll: true });
        }, true);
        document.body.append(dialog);
    }

    /** What the forms said last does not belong to the next visit. */
    const quiet = () => { parts.form.say.textContent = parts.form.fileSaid.textContent = ''; };

    function show(id) {
        page = id;
        quiet();
        body.scrollTop = 0;
        refreshNow();
    }

    function refreshNow() {
        waiting = false;
        if (!dialog?.open) return;
        const d = api.decision(), look = lookNow(api.look(), d && !d.stale && !d.otherWorld ? { affiliation: d.state?.affiliation, time: d.state?.time, player: d.player, persona: api.persona() } : {});
        dialog.dataset.look = look;
        dialog.dataset.page = page;
        title.textContent = look === 'villain' ? 'Villain notebook' : look === 'vigilante' ? 'Vigilante notebook' : 'Hero notebook';
        const key = focusNext || document.activeElement?.dataset?.key, inside = !!focusNext || dialog.contains(document.activeElement);
        focusNext = '';
        for (const tab of parts.tabs.children) { const on = tab.dataset.page === page; tab.classList.toggle('mha-nb-on', on); tab.setAttribute('aria-selected', String(on)); tab.tabIndex = on ? 0 : -1; }
        const starting = page === 'now' && api.start.fresh() && !!api.index();
        for (const [id, el] of Object.entries(parts.pages)) el.hidden = id !== page || starting;
        parts.start.hidden = !starting;
        const say = sayer(), at = body.scrollTop;
        parts.fault.textContent = '';
        try {
            if (starting) updateStart();
            else if (page === 'now') put(parts.now, drawNow(d, say));
            else if (page === 'story') updateStory(d, say);
            else if (page === 'map') updateMap(d, say);
            else if (page === 'people') updatePeople(d);
            else if (page === 'diary') updateDiary();
            else if (page === 'news') updateNews(d, say);
            else put(parts.settings, drawSettings());
        } catch (error) {
            console.error('[MHA - Helper Bot Extension]', 'the notebook could not draw this page', error);
            parts.fault.textContent = 'This page could not be drawn in full. The settings panel under Extensions still works.';
        }
        body.scrollTop = at;
        // The button just pressed was drawn anew: the keyboard stays on it.
        // (A button that has just been switched off loses the focus as well, only a moment later.)
        const lost = () => !document.activeElement || document.activeElement === document.body || document.activeElement.disabled;
        if (key && document.activeElement?.dataset?.key !== key && (lost() || dialog.contains(document.activeElement))) dialog.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
        // Never out of the notebook: an arrow key would swipe the chat behind it.
        if (inside && lost()) dialog.focus({ preventScroll: true });
    }

    /** Draws the open page again, once for everything that changes at a time. */
    function refresh() {
        if (!dialog?.open || waiting) return;
        waiting = true;
        setTimeout(refreshNow, 0);
    }

    function open(id) {
        if (!dialog) build();
        if (PAGES.some(([x]) => x === id)) page = id;
        shownEra = framing = shownPaper = shownPerson = mapEra = mapPlace = null;
        mapAhead = parts.japan.centred = false;
        sought = parts.recap.find.value = '';
        parts.license.said.textContent = parts.file.said.textContent = '';
        framed = added.pictures = added.places = '';
        if (!packing) added.pack = '';
        wide = false;
        framedWhen = null;
        if (parts.recap.typed && parts.recap.text.value.trim() === String(parts.recap.made ?? '').trim()) parts.recap.typed = false;
        parts.carry.said.textContent = '';
        quiet();
        if (!dialog.open) dialog.showModal();
        body.scrollTop = 0;
        busy = true;
        refreshNow();
        parts.tabs.querySelector('[aria-selected=true]')?.focus({ preventScroll: true });
        api.news.load().then(refresh);
        api.pictures.load().then(refresh);
        api.places.load().then(refresh);
        api.episodes.load().then(refresh);
        Promise.resolve(api.rescan()).finally(() => { busy = false; refreshNow(); });
    }

    return { open, refresh, isOpen: () => !!dialog?.open, close: () => dialog?.close(), periodName };
}
