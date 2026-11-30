/**
 * MHA Story Router — SillyTavern glue.
 *
 * The MHA story lorebook gates each scene behind enormous regex keys that almost never match in real play.
 * This extension takes over that one book: just before every World Info scan it reads the era and scene from the
 * bot's HUD, picks the entries that fit (see core.js), switches those on and removes the rest from the scan.
 * Other lorebooks are left exactly as they are.
 */
import { DEFAULT_SETTINGS, SENSITIVITY, buildIndex, readState, select, searchTitles, normalizeEra } from './core.js';

const MODULE = 'mha_story_router';
const LOG = '[MHA Story Router]';
const SCENE_BASE_ORDER = 210;
/** Bumped when a default changes, so settings saved by an older version are brought up to date once. */
const SETTINGS_VERSION = 2;
const FRESH_MS = 120000;

/** @type {Map<string, {index: ReturnType<typeof buildIndex>, count: number}>} */
const indexCache = new Map();
/** The generation currently in flight, so the scan can use exactly the messages SillyTavern will send. */
let generation = null;
/** What the last scan decided, for the status panel and /mha-story. */
let lastDecision = null;
/** False when this SillyTavern build does not offer the hook the router needs. */
let supported = true;
/** True when saved settings were brought up to date and still have to be written back. */
let settingsUpgraded = false;

const ctx = () => globalThis.SillyTavern.getContext();

function settings() {
    const store = ctx().extensionSettings;
    store[MODULE] ??= { version: SETTINGS_VERSION };
    const saved = store[MODULE];
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
        if (saved[key] === undefined) saved[key] = value;
    }
    if ((saved.version ?? 1) < 2) {
        // Version 1 defaulted to "balanced"; the default is now the higher-success level.
        if (saved.sensitivity === 'balanced') saved.sensitivity = DEFAULT_SETTINGS.sensitivity;
    }
    if (saved.version !== SETTINGS_VERSION) {
        saved.version = SETTINGS_VERSION;
        settingsUpgraded = true;
    }
    if (!SENSITIVITY[saved.sensitivity]) saved.sensitivity = DEFAULT_SETTINGS.sensitivity;
    return saved;
}

function chatPrefs() {
    const saved = ctx().chatMetadata?.[MODULE] ?? {};
    return {
        eraOverride: typeof saved.eraOverride === 'string' ? saved.eraOverride : '',
        pins: Array.isArray(saved.pins) ? saved.pins : [],
        branches: Array.isArray(saved.branches) ? saved.branches : [],
    };
}

function saveChatPrefs(prefs) {
    const c = ctx();
    if (!c.chatMetadata) return;
    c.chatMetadata[MODULE] = prefs;
    c.saveMetadataDebounced();
}

// ---------------------------------------------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------------------------------------------

const isStoryEntry = e => !!(e && typeof e === 'object' && e.extensions && typeof e.extensions.mha_story === 'object' && e.extensions.mha_story);

function getIndex(world, entries) {
    const cached = indexCache.get(world);
    if (cached && cached.count === entries.length) return cached.index;
    const started = performance.now();
    const index = buildIndex(entries.map(e => ({ uid: e.uid, comment: e.comment, content: e.content, meta: e.extensions.mha_story })));
    indexCache.set(world, { index, count: entries.length });
    console.log(LOG, `indexed "${world}": ${index.size} entries, ${index.eras.size} eras in ${Math.round(performance.now() - started)} ms`);
    return index;
}

/** The visible messages the next reply is based on, oldest first. */
function currentMessages() {
    const fresh = generation && Date.now() - generation.at < FRESH_MS;
    if (fresh && generation.core) return generation.core;
    let messages = (ctx().chat ?? []).filter(m => m && !m.is_system).map(m => ({ mes: String(m.mes ?? ''), is_user: !!m.is_user }));
    // On a swipe the reply being replaced is still in the chat; it must not describe the scene to itself.
    if (fresh && generation.type === 'swipe' && messages.length && !messages[messages.length - 1].is_user) messages = messages.slice(0, -1);
    return messages;
}

/**
 * Decides which story entries fit the current moment, for every story book whose index is loaded.
 * @param {string[]} worlds Names of the active story lorebooks
 */
function decide(worlds) {
    const cfg = settings();
    const started = performance.now();
    const state = readState(currentMessages(), { readDepth: cfg.readDepth });
    const prefs = chatPrefs();
    const seenIds = new Set();
    const books = [];
    for (const world of worlds) {
        const cached = indexCache.get(world);
        if (!cached) continue;
        const result = select(cached.index, state, cfg, prefs);
        // Two copies of the story book active at once would inject every scene twice: the first book wins.
        result.picks = result.picks.filter(p => !seenIds.has(p.id));
        for (const p of result.picks) seenIds.add(p.id);
        books.push({ world, result, total: cached.count });
    }
    return {
        at: Date.now(),
        active: true,
        ms: performance.now() - started,
        books,
        removed: null,
        state: { era: state.era, eraSource: state.eraSource, sceneTitle: state.sceneTitle, beat: state.beat, location: state.location, cast: state.cast },
        duplicateBooks: worlds.length > 1,
    };
}

/** Recomputes the status panel from the already loaded indexes, without touching SillyTavern's lorebook loading. */
function preview() {
    const worlds = (lastDecision?.books ?? []).map(b => (typeof b === 'string' ? b : b.world)).filter(w => indexCache.has(w));
    if (!worlds.length) return false;
    lastDecision = settings().enabled
        ? decide(worlds)
        : { at: Date.now(), books: worlds, active: false, disabled: true };
    renderStatus();
    renderChatControls();
    return true;
}

function onEntriesLoaded(lists) {
    const cfg = settings();
    const allLists = [lists?.globalLore, lists?.characterLore, lists?.chatLore, lists?.personaLore].filter(Array.isArray);

    const byWorld = new Map();
    for (const list of allLists) {
        for (const e of list) {
            if (!isStoryEntry(e)) continue;
            if (!byWorld.has(e.world)) byWorld.set(e.world, []);
            byWorld.get(e.world).push(e);
        }
    }
    if (!byWorld.size) {
        lastDecision = { at: Date.now(), books: [], active: false };
        renderStatus();
        return;
    }
    if (!cfg.enabled) {
        lastDecision = { at: Date.now(), books: [...byWorld.keys()], active: false, disabled: true };
        renderStatus();
        return;
    }

    for (const [world, entries] of byWorld) getIndex(world, entries);
    const decision = decide([...byWorld.keys()]);
    const { books } = decision;

    /** @type {Map<string, object>} `${world}.${uid}` → pick */
    const keep = new Map();
    const keepNative = new Set();
    let removed = 0;
    for (const { world, result } of books) {
        for (const p of result.picks) keep.set(`${world}.${p.uid}`, p);
        // Reference pages answer explicit player commands; they keep their own keys.
        for (const doc of indexCache.get(world).index.special.reference) keepNative.add(`${world}.${doc.uid}`);
    }

    const sceneRank = new Map();
    [...keep.entries()].filter(([, p]) => p.era && p.kind !== 'overview').forEach(([key], i) => sceneRank.set(key, i));

    for (const list of allLists) {
        let write = 0;
        for (let read = 0; read < list.length; read++) {
            const e = list[read];
            if (!isStoryEntry(e)) {
                list[write++] = e;
                continue;
            }
            const key = `${e.world}.${e.uid}`;
            if (keepNative.has(key)) {
                list[write++] = e;
                continue;
            }
            const pick = keep.get(key);
            if (!pick || e.disable) {
                if (pick) pick.skipped = 'disabled in the lorebook';
                removed++;
                continue;
            }
            // Selected: always on for this scan. The heavy regex keys are dropped so nothing evaluates or copies them.
            e.constant = true;
            e.selective = false;
            e.key = [];
            e.keysecondary = [];
            e.useProbability = false;
            e.group = '';
            // Later beats sit closer to the chat than earlier ones.
            if (sceneRank.has(key)) e.order = SCENE_BASE_ORDER + sceneRank.get(key) / 100;
            list[write++] = e;
        }
        list.length = write;
    }

    lastDecision = { ...decision, removed };
    renderStatus();
    renderChatControls();

    if (cfg.notify && generation && !generation.dryRun && !generation.notified) {
        generation.notified = true;
        const scenes = books.flatMap(b => b.result.picks).filter(p => p.reason.startsWith('matches') || p.reason === 'pinned' || p.reason === 'next beat');
        const era = books[0]?.result.era ?? 'no era';
        globalThis.toastr?.info(scenes.length ? scenes.map(p => escapeHtml(p.title)).join('<br>') : 'No canon scene matches this moment.', `Story router · ${era}`, { escapeHtml: false, timeOut: 6000 });
    }
}

// ---------------------------------------------------------------------------------------------------------------
// Settings panel
// ---------------------------------------------------------------------------------------------------------------

function escapeHtml(text) {
    return String(text ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[ch]));
}

const PANEL_HTML = `
<div id="mha_router_panel" class="mha-router">
  <div class="inline-drawer">
    <div class="inline-drawer-toggle inline-drawer-header">
      <b>MHA Story Router</b>
      <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
    </div>
    <div class="inline-drawer-content">
      <label class="checkbox_label" for="mha_router_enabled">
        <input id="mha_router_enabled" type="checkbox">
        <span>Route the story lorebook</span>
      </label>
      <small class="mha-router-hint">Picks scene entries from the HUD's era and what is happening, instead of the book's own keys.</small>

      <div class="mha-router-grid">
        <label for="mha_router_sensitivity">Matching</label>
        <select id="mha_router_sensitivity" class="text_pole">
          <option value="strict">Strict — only very clear matches</option>
          <option value="balanced">Balanced — fewer scenes, fewer misses</option>
          <option value="high">High success — recommended</option>
          <option value="loose">Loose — most scenes, some off-topic</option>
        </select>
        <label for="mha_router_max">Scenes per turn</label>
        <input id="mha_router_max" class="text_pole" type="number" min="0" max="12" step="1">
        <label for="mha_router_depth">Messages to read</label>
        <input id="mha_router_depth" class="text_pole" type="number" min="1" max="10" step="1">
        <label for="mha_router_lookahead">Next beats to add</label>
        <input id="mha_router_lookahead" class="text_pole" type="number" min="0" max="3" step="1">
      </div>
      <label class="checkbox_label" for="mha_router_neighbours">
        <input id="mha_router_neighbours" type="checkbox">
        <span>Allow a scene from the era just before or after</span>
      </label>
      <label class="checkbox_label" for="mha_router_notify">
        <input id="mha_router_notify" type="checkbox">
        <span>Show what was picked on each reply</span>
      </label>

      <hr>
      <div class="mha-router-heading">This chat</div>
      <div class="mha-router-grid">
        <label for="mha_router_era">Era</label>
        <input id="mha_router_era" class="text_pole" type="text" placeholder="Automatic">
      </div>
      <div class="mha-router-row">
        <input id="mha_router_find" class="text_pole" type="text" placeholder="Find a scene to pin…">
        <div id="mha_router_find_button" class="menu_button">Find</div>
      </div>
      <div id="mha_router_find_results" class="mha-router-list"></div>
      <div id="mha_router_pins" class="mha-router-list"></div>
      <details id="mha_router_branches_box">
        <summary>What-if branches</summary>
        <div id="mha_router_branches" class="mha-router-list"></div>
      </details>

      <hr>
      <div class="mha-router-row mha-router-spread">
        <div class="mha-router-heading">Last scan</div>
        <div id="mha_router_refresh" class="menu_button">Check now</div>
      </div>
      <div id="mha_router_status" class="mha-router-status">Open an MHA chat to see what the router picks.</div>
    </div>
  </div>
</div>`;

function firstIndex() {
    return lastDecision?.books?.length ? indexCache.get(lastDecision.books[0].world ?? lastDecision.books[0])?.index : [...indexCache.values()][0]?.index;
}

function renderChatControls() {
    const prefs = chatPrefs();
    const index = firstIndex();
    const eraInput = document.getElementById('mha_router_era');
    if (!eraInput) return;
    if (document.activeElement !== eraInput) eraInput.value = prefs.eraOverride;

    const pins = $('#mha_router_pins').empty();
    for (const uid of prefs.pins) {
        const doc = index?.docs.get(Number(uid));
        const row = $('<div class="mha-router-item"></div>');
        row.append($('<span></span>').text(`Pinned: ${doc ? `${doc.era ?? ''} ${doc.title}` : `entry ${uid}`}`));
        row.append($('<div class="menu_button mha-router-small">Unpin</div>').on('click', () => {
            const next = chatPrefs();
            next.pins = next.pins.filter(x => Number(x) !== Number(uid));
            saveChatPrefs(next);
            renderChatControls();
        }));
        pins.append(row);
    }

    const box = $('#mha_router_branches').empty();
    if (!index?.branches.size) {
        box.append('<small>The story book has no what-if entries loaded yet.</small>');
        return;
    }
    for (const [code, docs] of index.branches) {
        const label = docs.find(d => d.kind === 'outcome')?.title ?? docs[0]?.chapterTitle ?? code;
        const id = `mha_router_branch_${code}`;
        const row = $(`<label class="checkbox_label" for="${id}"></label>`);
        row.append($(`<input id="${id}" type="checkbox">`).prop('checked', prefs.branches.includes(code)).on('change', function () {
            const next = chatPrefs();
            next.branches = this.checked ? [...new Set([...next.branches, code])] : next.branches.filter(x => x !== code);
            saveChatPrefs(next);
        }));
        row.append($('<span></span>').text(label));
        box.append(row);
    }
}

function renderStatus() {
    const box = $('#mha_router_status');
    if (!box.length) return;
    const d = lastDecision;
    if (!supported) {
        box.text('This SillyTavern version is too old for the router (it has no WORLDINFO_ENTRIES_LOADED event). Update SillyTavern to use it.');
        return;
    }
    if (!d) {
        box.text('Open an MHA chat to see what the router picks.');
        return;
    }
    if (!d.books.length) {
        box.text('No story lorebook is active here, so there is nothing to route.');
        return;
    }
    if (d.disabled) {
        box.text('Routing is switched off. The story lorebook is using its own keys.');
        return;
    }
    const lines = [];
    for (const book of d.books) {
        const r = book.result;
        const eraLine = r.era
            ? (r.eraKnown ? `Era ${r.era}, from ${r.eraSource}.` : `Era ${r.era} (from ${r.eraSource}) is not in the story book, so only the always-on entry is active.`)
            : 'No era found yet: the bot has not written a HUD or routing comment in this chat.';
        lines.push(`<div class="mha-router-book">${escapeHtml(book.world)}</div>`);
        lines.push(`<div>${escapeHtml(eraLine)}</div>`);
        if (d.state.beat || d.state.sceneTitle) lines.push(`<div class="mha-router-dim">HUD: ${escapeHtml([d.state.sceneTitle, d.state.beat].filter(Boolean).join(' | '))}</div>`);
        for (const p of r.picks) {
            const detail = p.score ? ` <span class="mha-router-dim">score ${p.score.toFixed(0)} · ${escapeHtml((p.hits ?? []).slice(0, 6).join(', '))}</span>` : '';
            const skipped = p.skipped ? ` <span class="mha-router-warn">(${escapeHtml(p.skipped)})</span>` : '';
            lines.push(`<div class="mha-router-pick"><span class="mha-router-tag">${escapeHtml(p.reason)}</span> ${escapeHtml(p.era ? `${p.era} · ` : '')}${escapeHtml(p.title)}${detail}${skipped}</div>`);
        }
        const sceneCount = r.picks.filter(p => p.era && p.kind !== 'overview').length;
        if (r.eraKnown && !sceneCount) lines.push('<div class="mha-router-dim">No canon scene matches this moment closely enough.</div>');
        if (r.nearMisses.length) {
            lines.push(`<details><summary>Closest scenes not picked</summary>${r.nearMisses.map(n => `<div class="mha-router-dim">${escapeHtml(`${n.era} · ${n.title}`)} — score ${n.score.toFixed(0)}, ${escapeHtml(n.hits.slice(0, 5).join(', '))}</div>`).join('')}</details>`);
        }
    }
    if (d.duplicateBooks) lines.push('<div class="mha-router-warn">More than one story lorebook is active. Scenes are taken from the first; switch the other off to save memory.</div>');
    lines.push(`<div class="mha-router-dim">${d.removed === null ? 'Preview' : `${d.removed} story entries left out of the scan`} · decided in ${d.ms.toFixed(0)} ms</div>`);
    box.html(lines.join(''));
}

/** Refreshes the status panel. Only asks SillyTavern to reload its lorebooks when no story book has been seen yet. */
async function rescan() {
    if (preview()) return;
    try {
        const wi = await import(new URL('../../../world-info.js', import.meta.url).href);
        await wi.getSortedEntries();
    } catch (error) {
        console.error(LOG, 'could not rescan', error);
        globalThis.toastr?.warning('Could not rescan. The status updates on the next reply.', 'MHA Story Router');
    }
    renderChatControls();
}

function bindPanel() {
    const cfg = settings();
    const save = () => ctx().saveSettingsDebounced();
    const clamp = (value, min, max, fallback) => Number.isFinite(Number(value)) ? Math.min(max, Math.max(min, Math.round(Number(value)))) : fallback;

    $('#mha_router_enabled').prop('checked', cfg.enabled).on('change', function () { cfg.enabled = this.checked; save(); rescan(); });
    $('#mha_router_sensitivity').val(cfg.sensitivity).on('change', function () { cfg.sensitivity = String(this.value); save(); rescan(); });
    $('#mha_router_max').val(cfg.maxScenes).on('change', function () { cfg.maxScenes = clamp(this.value, 0, 12, DEFAULT_SETTINGS.maxScenes); this.value = cfg.maxScenes; save(); rescan(); });
    $('#mha_router_depth').val(cfg.readDepth).on('change', function () { cfg.readDepth = clamp(this.value, 1, 10, DEFAULT_SETTINGS.readDepth); this.value = cfg.readDepth; save(); rescan(); });
    $('#mha_router_lookahead').val(cfg.lookahead).on('change', function () { cfg.lookahead = clamp(this.value, 0, 3, DEFAULT_SETTINGS.lookahead); this.value = cfg.lookahead; save(); rescan(); });
    $('#mha_router_neighbours').prop('checked', cfg.neighbourEras).on('change', function () { cfg.neighbourEras = this.checked; save(); rescan(); });
    $('#mha_router_notify').prop('checked', cfg.notify).on('change', function () { cfg.notify = this.checked; save(); });

    $('#mha_router_era').on('change', function () {
        const raw = String(this.value).trim();
        const era = raw ? normalizeEra(raw) : '';
        if (raw && !era) {
            globalThis.toastr?.warning('Use an era code such as MHA-09, MHA-FILM-02 or MHA-VIG-03.', 'MHA Story Router');
            this.value = chatPrefs().eraOverride;
            return;
        }
        const next = chatPrefs();
        next.eraOverride = era;
        this.value = era;
        saveChatPrefs(next);
        rescan();
    });

    const find = () => {
        const index = firstIndex();
        const out = $('#mha_router_find_results').empty();
        if (!index) {
            out.append('<small>Open an MHA chat first so the story book is loaded.</small>');
            return;
        }
        const results = searchTitles(index, String($('#mha_router_find').val()));
        if (!results.length) out.append('<small>No scene title matches that.</small>');
        for (const r of results) {
            const row = $('<div class="mha-router-item"></div>');
            row.append($('<span></span>').text(`${r.era ?? 'What-if'} · ${r.title}`));
            row.append($('<div class="menu_button mha-router-small">Pin</div>').on('click', () => {
                const next = chatPrefs();
                next.pins = [...new Set([...next.pins.map(Number), r.uid])];
                saveChatPrefs(next);
                out.empty();
                rescan();
            }));
            out.append(row);
        }
    };
    $('#mha_router_find_button').on('click', find);
    $('#mha_router_find').on('keydown', event => { if (event.key === 'Enter') find(); });
    $('#mha_router_refresh').on('click', rescan);
}

// ---------------------------------------------------------------------------------------------------------------
// Slash commands
// ---------------------------------------------------------------------------------------------------------------

function statusText() {
    const d = lastDecision;
    if (!supported) return 'MHA Story Router: this SillyTavern version is too old (no WORLDINFO_ENTRIES_LOADED event).';
    if (!d?.books?.length) return 'MHA Story Router: no story lorebook is active in this chat.';
    if (d.disabled) return 'MHA Story Router: routing is switched off.';
    return d.books.map(book => {
        const r = book.result;
        const picks = r.picks.map(p => `- [${p.reason}] ${p.era ? `${p.era} · ` : ''}${p.title}`).join('\n');
        return `${book.world}: era ${r.era ?? 'unknown'} (${r.eraSource})\n${picks}`;
    }).join('\n\n');
}

function registerCommands() {
    const { SlashCommandParser, SlashCommand, SlashCommandArgument, ARGUMENT_TYPE } = ctx();
    if (!SlashCommandParser || !SlashCommand) return;
    const text = description => [SlashCommandArgument.fromProps({ description, typeList: [ARGUMENT_TYPE.STRING], isRequired: false })];

    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'mha-story',
        callback: async () => { await rescan(); return statusText(); },
        returns: 'the era and story entries the router has active',
        helpString: 'Shows which MHA story entries the router has switched on for the current moment.',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'mha-pin',
        callback: async (_args, value) => {
            const index = firstIndex();
            const query = String(value ?? '').trim();
            if (!index) return 'Open an MHA chat first so the story book is loaded.';
            if (!query) return 'Give part of a scene title, for example: /mha-pin Hawks offers Jin a way out';
            const best = searchTitles(index, query, 1)[0];
            if (!best) return `No scene title matches "${query}".`;
            const next = chatPrefs();
            next.pins = [...new Set([...next.pins.map(Number), best.uid])];
            saveChatPrefs(next);
            await rescan();
            return `Pinned: ${best.era ?? 'What-if'} · ${best.title}`;
        },
        unnamedArgumentList: text('part of a scene title'),
        returns: 'the scene that was pinned',
        helpString: 'Keeps one MHA story scene active in this chat until you unpin it.',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'mha-unpin',
        callback: async () => {
            const next = chatPrefs();
            const count = next.pins.length;
            next.pins = [];
            saveChatPrefs(next);
            await rescan();
            return `Unpinned ${count} scene${count === 1 ? '' : 's'}.`;
        },
        returns: 'how many scenes were unpinned',
        helpString: 'Removes every pinned MHA story scene from this chat.',
    }));
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'mha-era',
        callback: async (_args, value) => {
            const raw = String(value ?? '').trim();
            const next = chatPrefs();
            if (!raw || /^auto(matic)?$/i.test(raw)) {
                next.eraOverride = '';
                saveChatPrefs(next);
                await rescan();
                return 'Era is read from the HUD again.';
            }
            const era = normalizeEra(raw);
            if (!era) return 'Use an era code such as MHA-09, MHA-FILM-02 or MHA-VIG-03, or "auto".';
            next.eraOverride = era;
            saveChatPrefs(next);
            await rescan();
            return `Era fixed to ${era} for this chat.`;
        },
        unnamedArgumentList: text('an era code, or "auto"'),
        returns: 'the era now in use',
        helpString: 'Fixes the story era for this chat, or returns to reading it from the HUD with "auto".',
    }));
}

// ---------------------------------------------------------------------------------------------------------------
// Start-up
// ---------------------------------------------------------------------------------------------------------------

/** Runs just before the World Info scan of a real generation, with the exact messages that will be sent. */
globalThis.mhaStoryRouterInterceptor = async function (chat, _contextSize, _abort, type) {
    try {
        generation ??= { type, dryRun: false, at: Date.now() };
        generation.at = Date.now();
        generation.core = chat.filter(m => m && !m.is_system).map(m => ({ mes: String(m.mes ?? ''), is_user: !!m.is_user }));
    } catch (error) {
        console.error(LOG, 'interceptor failed', error);
    }
};

jQuery(() => {
    try {
        const { eventSource, eventTypes } = ctx();
        settings();
        supported = !!eventTypes.WORLDINFO_ENTRIES_LOADED;

        eventSource.on(eventTypes.GENERATION_STARTED, (type, _options, dryRun) => { generation = { type, dryRun: !!dryRun, at: Date.now(), core: null }; });
        eventSource.on(eventTypes.GENERATION_ENDED, () => { generation = null; });
        eventSource.on(eventTypes.GENERATION_STOPPED, () => { generation = null; });
        if (supported) eventSource.on(eventTypes.WORLDINFO_ENTRIES_LOADED, lists => {
            try {
                onEntriesLoaded(lists);
            } catch (error) {
                // Never block a reply: on any failure the story book simply falls back to its own keys.
                console.error(LOG, 'routing failed, leaving the lorebook untouched', error);
            }
        });
        eventSource.on(eventTypes.WORLDINFO_UPDATED, name => { indexCache.delete(name); });
        eventSource.on(eventTypes.CHAT_CHANGED, () => { generation = null; setTimeout(renderChatControls, 0); });

        const host = document.getElementById('extensions_settings2') ?? document.getElementById('extensions_settings');
        if (host) {
            host.insertAdjacentHTML('beforeend', PANEL_HTML);
            bindPanel();
            renderChatControls();
            renderStatus();
        }
        registerCommands();
        // Write upgraded settings back once SillyTavern has finished starting (it ignores saves before that).
        eventSource.on(eventTypes.APP_READY, () => {
            if (!settingsUpgraded) return;
            settingsUpgraded = false;
            ctx().saveSettingsDebounced();
        });
        console.log(LOG, 'ready');
    } catch (error) {
        console.error(LOG, 'failed to start', error);
    }
});
