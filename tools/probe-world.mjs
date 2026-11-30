// Extracts what each world-lorebook entry's keys are for, by running the entry's own keys against small synthetic
// scenes: every era, with the entry's term in the HUD location, in the narration, or in the player's message.
//
// Usage: node probe-world.mjs <world lorebook.json> <raw-world.json> [--workers N] [--only uid,uid]
// Then:  node build-world-facts.mjs <raw-world.json> <world lorebook.json> ../characters.facts.json ../world.facts.json
import fs from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

// ---- SillyTavern's own key matching (world-info.js, 1.19.1), copied so the probe sees what the client sees ----
function parseRegexFromString(input) {
    let match = input.match(/^\/([\w\W]+?)\/([gimsuy]*)$/);
    if (!match) return { re: null, why: 'not-regex' };
    let [, pattern, flags] = match;
    if (pattern.match(/(^|[^\\])\//)) return { re: null, why: 'unescaped-slash' };
    pattern = pattern.replace('\\/', '/');
    try {
        return { re: new RegExp(pattern, flags), why: null };
    } catch (e) {
        return { re: null, why: 'compile-error: ' + String(e.message).slice(0, 160) };
    }
}
function escapeRegex(string) {
    return string.replace(/[/\-\\^$*+?.()|[\]{}]/g, '\\$&');
}
function matchPlain(haystack, needle, entry, globals) {
    const caseSensitive = entry.caseSensitive ?? globals.caseSensitive;
    const tr = s => caseSensitive ? s : s.toLowerCase();
    haystack = tr(haystack);
    const transformedString = tr(needle);
    const matchWholeWords = entry.matchWholeWords ?? globals.matchWholeWords;
    if (matchWholeWords) {
        const keyWords = transformedString.split(/\s+/);
        if (keyWords.length > 1) return haystack.includes(transformedString);
        const regex = new RegExp(`(?:^|\\W)(${escapeRegex(transformedString)})(?:$|\\W)`);
        return regex.test(haystack);
    }
    return haystack.includes(transformedString);
}
function bufferFor(messages, depth) {
    const depthBuffer = messages.map(m => m.trim());
    return '\x01' + depthBuffer.slice(0, depth).join('\n\x01');
}


export const ERAS = [
    ...Array.from({ length: 25 }, (_, i) => `MHA-${String(i).padStart(2, '0')}`),
    'MHA-FILM-01', 'MHA-FILM-02', 'MHA-FILM-03', 'MHA-FILM-04',
    ...Array.from({ length: 10 }, (_, i) => `MHA-VIG-${String(i).padStart(2, '0')}`),
    'MHA-VIG-FB-01', 'MHA-VIG-FB-02',
];
const BOT = 'My Hero Academia RPG - The Living World';
const USER = 'Bethoven';
const GLOBALS = { depth: 10, caseSensitive: false, matchWholeWords: true };

function botMessage(era, { location = 'Musutafu → Side street', prose = 'The street is quiet for the moment.' } = {}) {
    const hud = `### WORLD STATE ###\n**Time:** April 12 · 09:10 (Morning)\n**Season:** Spring\n**Location:** ${location}\n**Affiliation:** Civilian\n**Quirk:** Quirkless\n**Scene:** ${era} — Ordinary day | Talking things over\n***\n\n`;
    return `${BOT}: ${hud}${prose}\n\n<!-- MHA_CURRENT ${era} | Cast: ${USER} -->`;
}
/** Newest message first, as SillyTavern hands it to the entry. */
export function scene(era, { inLocation = null, inProse = null, inUser = null } = {}) {
    const prose = inProse ? `Everyone here is dealing with ${inProse} right now. ${inProse} matters to what happens next.` : 'The street is quiet for the moment.';
    const user = `${USER}: ${inUser ? `I ask about ${inUser} and wait for an answer.` : 'I keep watching and listen.'}`;
    const location = inLocation ? `${inLocation} → Main area` : 'Musutafu → Side street';
    return [user, botMessage(era, { location, prose }), `${USER}: I look around.`, botMessage(era)];
}

function compile(entry) {
    const prep = k => { const needle = k.trim(); const { re } = parseRegexFromString(needle); return { needle, re }; };
    return { keys: (entry.key || []).map(prep), sec: (entry.keysecondary || []).map(prep) };
}
function test(entry, k, text) { try { return k.re ? k.re.test(text) : matchPlain(text, k.needle, entry, GLOBALS); } catch { return false; } }
function firesPrimary(entry, compiled, messages) {
    const text = bufferFor(messages, entry.scanDepth ?? GLOBALS.depth);
    return compiled.keys.some(k => test(entry, k, text));
}
function fires(entry, compiled, messages) {
    const text = bufferFor(messages, entry.scanDepth ?? GLOBALS.depth);
    if (!compiled.keys.some(k => test(entry, k, text))) return false;
    if (!(entry.selective && compiled.sec.length)) return true;
    const logic = entry.selectiveLogic ?? 0;
    if (logic === 0) return compiled.sec.some(k => test(entry, k, text));
    if (logic === 1) return !compiled.sec.every(k => test(entry, k, text));
    if (logic === 2) return !compiled.sec.some(k => test(entry, k, text));
    return compiled.sec.every(k => test(entry, k, text));
}

const isRegexKey = k => /^\/[\w\W]+?\/[a-z]*$/.test(k);
export function candidates(entry) {
    const trusted = [];
    const loose = [];
    const add = (list, n) => {
        n = String(n ?? '').replace(/[*#_`]/g, '').replace(/\s+/g, ' ').trim();
        if (n.length < 3 || n.length > 60 || !/\p{L}/u.test(n)) return;
        if (![...trusted, ...loose].some(x => x.toLowerCase() === n.toLowerCase())) list.push(n);
    };
    for (const k of (entry.key || []).filter(k => !isRegexKey(k))) add(trusted, k);
    const tail = (entry.comment || '').split(/\s+[—–]\s+/).slice(1).join(' — ');
    add(trusted, tail);
    const head = /^\s*#{0,4}\s*([^\n]{3,60}?)\s*(?:\n|$)/.exec(entry.content || '');
    if (head) add(trusted, head[1]);
    // literal alternatives inside short regex primaries (only kept if the keys confirm them)
    for (const k of (entry.key || []).filter(isRegexKey)) {
        if (k.length > 900) continue;
        const body = k.replace(/^\/|\/[a-z]*$/g, '').replace(/\\x27|\\u2019/g, '\'');
        for (const m of body.matchAll(/[A-Za-z][A-Za-z' -]{2,40}/g)) {
            const w = m[0].trim();
            if (!/^(?:mha|film|vig|scene|stage|current|cast|world state|quirk|the|and|for)$/i.test(w)) add(loose, w);
        }
    }
    return { trusted: trusted.slice(0, 12), all: [...trusted, ...loose].slice(0, 20) };
}

function probeEntry(entry) {
    const compiled = compile(entry);
    const { trusted, all } = candidates(entry);
    const fact = { uid: entry.uid, comment: entry.comment, section: entry.extensions?.mha_atlas?.section ?? '', subject: entry.extensions?.mha_atlas?.subject ?? '', order: entry.order, chars: (entry.content || '').length, depth: entry.scanDepth ?? null, trusted, term: null, eras: [], primaryEras: [], modes: {}, accepts: [] };
    for (const term of all) {
        const eras = ERAS.filter(era => fires(entry, compiled, scene(era, { inLocation: term, inProse: term, inUser: term })));
        if (eras.length) { fact.term = term; fact.eras = eras; break; }
    }
    const probeTerm = fact.term ?? all[0];
    if (probeTerm) fact.primaryEras = ERAS.filter(era => firesPrimary(entry, compiled, scene(era, { inLocation: probeTerm, inProse: probeTerm, inUser: probeTerm })));
    if (fact.term) {
        const era = fact.eras[Math.floor(fact.eras.length / 2)];
        const t = fact.term;
        fact.modes = {
            locationOnly: fires(entry, compiled, scene(era, { inLocation: t })),
            narrationOnly: fires(entry, compiled, scene(era, { inProse: t })),
            userOnly: fires(entry, compiled, scene(era, { inUser: t })),
            nothing: fires(entry, compiled, scene(era, {})),
        };
        // which of its terms does it answer to (tested in the narration, the commonest way a topic comes up)
        fact.accepts = all.filter(x => x === t || fires(entry, compiled, scene(era, { inProse: x, inUser: x })));
        // an entry that fires with nothing named is driven by the era alone
        if (fact.modes.nothing) fact.erasAlone = ERAS.filter(e => fires(entry, compiled, scene(e, {})));
    } else {
        // maybe the era alone is enough
        const alone = ERAS.filter(e => fires(entry, compiled, scene(e, {})));
        if (alone.length) { fact.erasAlone = alone; fact.eras = alone; fact.modes = { nothing: true }; }
    }
    return fact;
}

if (!isMainThread) {
    const { bookPath, uids } = workerData;
    const entries = Object.values(JSON.parse(fs.readFileSync(bookPath, 'utf8')).entries);
    const byUid = new Map(entries.map(e => [e.uid, e]));
    for (const uid of uids) {
        parentPort.postMessage({ start: uid });
        const t0 = performance.now();
        const fact = probeEntry(byUid.get(uid));
        fact.ms = Math.round(performance.now() - t0);
        parentPort.postMessage({ done: fact });
    }
    parentPort.postMessage({ finished: true });
}

if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) {
    const [bookPath, outPath, ...rest] = process.argv.slice(2);
    const opt = k => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : undefined; };
    const entries = Object.values(JSON.parse(fs.readFileSync(bookPath, 'utf8')).entries);
    if (rest.includes('--sample')) {
        for (const e of entries.filter((_, i) => i % 190 === 0)) console.log(String(e.uid).padStart(6), '|', e.comment.slice(0, 56).padEnd(56), '|', JSON.stringify(candidates(e).all.slice(0, 7)));
        process.exit(0);
    }
    let uids = entries.filter(e => !e.constant).map(e => e.uid);
    if (opt('--only')) uids = opt('--only').split(',').map(Number);
    const workers = Number(opt('--workers') ?? 6);
    const timeoutMs = Number(opt('--timeout') ?? 120000);
    const facts = []; const stuck = []; const queue = [...uids]; const t0 = Date.now();
    await new Promise(resolve => {
        let active = 0;
        const launch = () => {
            if (!queue.length) { if (!active) resolve(); return; }
            const slice = queue.splice(0, 30);
            active++;
            let current = null, beat = Date.now(); const done = new Set();
            const w = new Worker(fileURLToPath(import.meta.url), { workerData: { bookPath, uids: slice } });
            const timer = setInterval(() => {
                if (current !== null && Date.now() - beat > timeoutMs) {
                    stuck.push(current);
                    clearInterval(timer); w.removeAllListeners(); w.terminate();
                    queue.unshift(...slice.filter(u => !done.has(u) && u !== current));
                    active--; launch();
                }
            }, 500);
            w.on('message', m => {
                beat = Date.now();
                if (m.start !== undefined) current = m.start;
                if (m.done) { facts.push(m.done); done.add(m.done.uid); current = null; if (facts.length % 300 === 0) process.stderr.write(`  ${facts.length}/${uids.length} (${Math.round((Date.now() - t0) / 1000)}s)\n`); }
                if (m.finished) { clearInterval(timer); active--; launch(); }
            });
            w.on('error', err => { clearInterval(timer); process.stderr.write(`worker error ${err.message}\n`); active--; launch(); });
        };
        for (let i = 0; i < workers; i++) launch();
    });
    facts.sort((a, b) => a.uid - b.uid);
    fs.writeFileSync(outPath, JSON.stringify({ book: bookPath, eras: ERAS, stuck, facts }));
    console.log(`probed ${facts.length}/${uids.length} entries in ${Math.round((Date.now() - t0) / 1000)}s, stuck: ${JSON.stringify(stuck)}`);
}
