/**
 * The Hero notebook: the extension's window, in the manner of a hero comic. It shows what the router decided and
 * offers what the settings panel, the "This chat" fields and the slash commands offer, as cards and buttons.
 * Nothing here is sent to the bot. Everything it knows or changes goes through `api`, which index.js hands over.
 */
import { lookNow } from './looks.js';

const PAGES = [['now', 'Now', 'fa-bolt'], ['story', 'Story', 'fa-map'], ['people', 'Characters', 'fa-users'], ['settings', 'Settings', 'fa-gear']];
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
    /** Which folding parts are open; what is not in here is as it is drawn. */
    const folds = new Map();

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
        return [box('Nothing to show yet', h('p', {}, why), button('Check now', () => api.rescan(), { on: true, key: 'check', glyph: 'fa-rotate' }))];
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
                era ? null : dim('The bot has not written its HUD in this chat yet.'),
                d.state.sceneTitle || d.state.beat ? h('p', {}, [d.state.sceneTitle, d.state.beat].filter(Boolean).join(' · ')) : null,
                d.state.location || d.state.time ? dim([d.state.location, d.state.time].filter(Boolean).join(' · ')) : null,
                canon ? h('p', { class: 'mha-nb-canon' }, h('b', {}, 'Canon scene: '), say(canon)) : r?.choice?.status === 'none' ? dim('A scene of your own: canon has no scene for it.') : null,
                next.length ? fold('next', 'What canon has next', false, h('ul', {}, next.map(x => h('li', {}, say(x.title))))) : null,
                api.prefs().eraOverride ? h('p', {}, `You fixed this chat to ${api.prefs().eraOverride}. `, button('Follow the story again', () => api.setEra(''), { small: true, key: 'era-auto' })) : null));
    }

    function personCard(person, byUid, say, asked) {
        const picks = (person.entries ?? []).map(uid => byUid.get(uid)).filter(Boolean);
        const state = picks.find(p => /^state /.test(p.reason ?? ''));
        const name = say(person.label, person.label);
        const dossier = api.dossierOf(person.label);
        const sent = dossier && asked.includes(dossier.person);
        return h('article', { class: 'mha-nb-box mha-nb-person' },
            h('div', { class: 'mha-nb-face', 'aria-hidden': 'true' }, initials(name)),
            h('div', { class: 'mha-nb-grow' },
                h('h4', {}, name),
                state ? h('p', {}, say(stateTitle(state.title), person.label)) : dim(person.skipped ? person.skipped : 'No state for this period'),
                dim(picks.length ? `${count(picks.length, 'page')} loaded` : 'nothing loaded', person.source ? `, ${person.source}` : ''),
                dossier ? button(sent ? 'Dossier goes out next' : 'Send dossier', () => api.askDossier(dossier.person, !sent), { small: true, on: sent, pressed: sent, key: `dossier-${dossier.person}`, glyph: 'fa-folder-open', label: `${sent ? 'Do not send' : 'Send'} the dossier of ${name}` }) : null));
    }

    function drawNow(d, say) {
        const none = nothingYet();
        if (none) return none;
        const out = [];
        if (api.notice()) out.push(box('Refresh the page', h('p', {}, api.notice())));
        if (d.unsure) out.push(dim(api.unsureText));
        if (d.worlds.story.length) out.push(sceneCard(d, say));
        const lines = [];
        if (d.player && d.storyOn) lines.push(row(h('p', {}, api.playedLine(d.player)), ['custom', 'canon', 'own'].includes(d.player.kind) ? button('Not right?', () => api.askPlayerAgain(), { small: true, key: 'player', label: 'Have the bot say again whom you play' }) : null));
        for (const s of d.swaps ?? []) lines.push(h('p', {}, api.swapText(s)));
        if (d.whatIfs?.length) lines.push(h('p', {}, api.whatIfLine(d)));
        if (lines.length) out.push(box('Your story', lines));
        if (d.fronts) out.push(box('Elsewhere in the battle', h('p', {}, api.frontsHead(d.fronts)), h('div', { class: 'mha-nb-bar', role: 'img', 'aria-label': `Step ${d.fronts.step + 1} of ${d.fronts.steps}` }, h('span', { style: `width:${Math.round(100 * (d.fronts.step + 1) / Math.max(1, d.fronts.steps))}%` })), d.fronts.text ? fold('fronts', 'What the bot is told', false, h('pre', {}, d.fronts.text)) : null));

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
        out.push(h('div', { class: 'mha-nb-end' }, button('Check now', () => api.rescan(), { small: true, key: 'check', glyph: 'fa-rotate' })));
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
        if (!index) return [box('The map is empty', h('p', {}, api.problem() || 'The story lorebook has not been read yet.'), button('Check now', () => api.rescan(), { on: true, key: 'check-map', glyph: 'fa-rotate' }))];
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

    function buildStory() {
        parts.map = h('div');
        parts.period = h('div');
        parts.pins = h('div');
        parts.found = h('div');
        parts.changes = h('div');
        const search = h('input', { type: 'search', id: 'mha_nb_find', placeholder: 'Find a scene…', autocomplete: 'off', oninput: () => { query = search.value; put(parts.found, drawFound(sayer())); } });
        parts.facts = h('textarea', { id: 'mha_nb_facts', rows: 5, placeholder: 'Twice is alive.\nMy character is Endeavor\'s sidekick.', oninput: () => { parts.facts.dataset.typed = '1'; } });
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
        if (!parts.facts.dataset.typed) parts.facts.value = facts.join('\n');
        parts.factsNote.textContent = api.factsNote();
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
        return h('div', { class: 'mha-nb-page mha-nb-two' },
            h('div', {}, box('Gender swap', f.names,
                h('label', { for: 'mha_nb_who' }, 'Who, by the name in canon'), f.who,
                h('label', { for: 'mha_nb_new' }, 'New name (may stay empty)'), f.name,
                h('label', { for: 'mha_nb_looks' }, 'Looks, manner, anything (may stay empty)'), f.looks, f.count,
                h('div', { class: 'mha-nb-row' }, h('div', { class: 'mha-nb-grow' }, f.say), button('Swap', add, { on: true, key: 'swap-add' })), f.everywhere, parts.swaps), parts.dossiers),
            parts.whatIfs);
    }

    function drawSwaps(d) {
        const prefs = api.prefs(), out = [];
        for (const [i, line] of api.swaps().entries()) {
            out.push(row([h('p', {}, h('b', {}, line.label), line.newName ? ` → ${line.newName}` : ' → the other sex'), line.looks ? h('p', { class: 'mha-nb-dim mha-nb-short' }, line.looks) : null, line.known ? null : h('p', { class: 'mha-nb-wrong' }, 'Not in the books. Use the name canon has.'), line.cut ? h('p', { class: 'mha-nb-wrong' }, 'The description is too long. The rest is left out.') : null],
                button('Edit', () => parts.form.edit(line), { small: true, key: `swap-edit-${i}`, label: `Edit ${line.label}` }), button('Undo', () => { quiet(); api.removeSwap(line.raw); }, { small: true, key: `swap-undo-${i}`, label: `Undo ${line.label}` })));
        }
        if (!d?.stale) for (const s of d?.swaps ?? []) if (s.from !== 'you') out.push(row(h('p', {}, api.swapText(s)), button('Undo', () => api.stopSwap(s.id, true), { small: true, key: `swap-stop-${s.id}` })));
        for (const id of prefs.swapsOff) out.push(row(h('p', {}, `As in canon here: ${api.personLabel(id)}`), button('Take back', () => api.stopSwap(id, false), { small: true, key: `swap-back-${id}` })));
        return out;
    }

    function drawWhatIfs(d) {
        const all = api.whatIfs();
        if (!all.length) return [box('What if', h('p', {}, 'The MHA lorebooks in use have no what-if pages, or no MHA chat is open.'))];
        const groups = new Map();
        for (const w of all) groups.set(w.era, [...(groups.get(w.era) ?? []), w]);
        const auto = api.autoWhatIfs();
        return [box('What if', dim('Switch one on, and the pages tell it your way.'),
            row(h('p', {}, 'Switch them on when the story shows them'), toggle(auto, () => api.setAutoWhatIfs(!auto), 'Switch what-ifs on when the story shows them', 'if-auto')),
            [...groups].sort((a, b) => String(a[0]).localeCompare(String(b[0]))).map(([era, list]) => [h('h4', {}, era ? `From ${era} · ${periodName(era)}` : 'Other'), list.map(w => row([h('p', {}, w.title), w.from && w.from !== 'you' ? dim(`on, from ${w.from}`) : w.off ? dim('off by you: as in canon') : null], toggle(w.on, () => api.setWhatIf(w.id, !w.on, w.from), w.title, `if-${w.id}`)))]))];
    }

    function updatePeople(d) {
        if (parts.form.names.childElementCount !== api.names().length) parts.form.names.replaceChildren(...api.names().map(n => h('option', { value: n })));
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

    function drawSettings() {
        const look = api.look(), sections = panelSettings();
        return [box('Look', h('div', { class: 'mha-nb-looks' }, LOOK_NAMES.map(([id, name, glyph]) => button(name, () => api.setLook(id), { on: look === id, pressed: look === id, key: `look-${id}`, glyph }))),
            dim('Automatic: day or night by the clock of your story when you are on the heroes\' side, the hideout when you play a villain, the rooftops when you play a vigilante.'),
            row(h('p', {}, 'Button beside the message box'), toggle(api.buttonOn(), () => api.setButton(!api.buttonOn()), 'Button beside the message box', 'nb-button'))),
        sections.map((list, i) => h('section', { class: 'mha-nb-box' }, fold(`section-${i}`, h('span', { class: 'mha-nb-h3' }, SECTIONS[i] ?? 'More'), false, list.map(settingRow)))),
        dim(`Version ${api.version}`)];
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
        parts.pages = { now: parts.now, story: buildStory(), people: buildPeople(), settings: parts.settings };
        for (const [id, el] of Object.entries(parts.pages)) { el.id = `mha_nb_page_${id}`; el.setAttribute('role', 'tabpanel'); el.setAttribute('aria-labelledby', `mha_nb_tab_${id}`); }
        parts.fault = h('p', { class: 'mha-nb-wrong', role: 'status' });
        body = h('div', { class: 'mha-nb-body' }, parts.fault, Object.values(parts.pages));
        dialog = h('dialog', { id: 'mha_nb', class: 'mha-nb', 'aria-labelledby': 'mha_nb_title' }, h('header', {}, title, close), parts.tabs, body);
        // SillyTavern listens for keys and presses on the whole page (Escape, arrows for swipes, a press outside closes its panels).
        for (const type of ['keydown', 'keyup', 'keypress', 'mousedown', 'pointerdown', 'touchstart', 'click', 'input', 'change']) dialog.addEventListener(type, e => e.stopPropagation(), { passive: true });
        dialog.addEventListener('mousedown', e => { if (e.target === dialog) dialog.close(); });
        parts.tabs.addEventListener('keydown', e => {
            const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key], at = PAGES.findIndex(([id]) => id === page);
            if (step) { show(PAGES[(at + step + PAGES.length) % PAGES.length][0]); parts.tabs.querySelector('[aria-selected=true]').focus(); }
        });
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
        title.textContent = look === 'villain' ? 'Villain notebook' : look === 'vigilante' ? 'Vigilante notebook' : 'Hero notebook';
        const key = document.activeElement?.dataset?.key;
        for (const tab of parts.tabs.children) { const on = tab.dataset.page === page; tab.classList.toggle('mha-nb-on', on); tab.setAttribute('aria-selected', String(on)); tab.tabIndex = on ? 0 : -1; }
        for (const [id, el] of Object.entries(parts.pages)) el.hidden = id !== page;
        const say = sayer(), at = body.scrollTop;
        parts.fault.textContent = '';
        try {
            if (page === 'now') put(parts.now, drawNow(d, say));
            else if (page === 'story') updateStory(d, say);
            else if (page === 'people') updatePeople(d);
            else put(parts.settings, drawSettings());
        } catch (error) {
            console.error('[MHA - Helper Bot Extension]', 'the notebook could not draw this page', error);
            parts.fault.textContent = 'This page could not be drawn in full. The settings panel under Extensions still works.';
        }
        body.scrollTop = at;
        // The button just pressed was drawn anew: the keyboard stays on it.
        if (key && !document.activeElement?.dataset?.key) dialog.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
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
        shownEra = null;
        delete parts.facts.dataset.typed;
        quiet();
        if (!dialog.open) dialog.showModal();
        body.scrollTop = 0;
        busy = true;
        refreshNow();
        parts.tabs.querySelector('[aria-selected=true]')?.focus({ preventScroll: true });
        Promise.resolve(api.rescan()).finally(() => { busy = false; refreshNow(); });
    }

    return { open, refresh, isOpen: () => !!dialog?.open, close: () => dialog?.close() };
}
