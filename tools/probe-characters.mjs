// Extracts what each character entry's keys are for, by running the entry's own keys against small synthetic
// scenes: every era, the person in the Cast line or only mentioned, with and without a state code.
//
// Usage: node probe-characters.mjs <characters lorebook.json> <raw-facts.json> [--workers N] [--only uid,uid]
// Then:  node build-character-facts.mjs <raw-facts.json> ../characters.facts.json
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

function botMessage(era, { cast = [], assign = [], prose = 'The street is quiet for the moment.' } = {}) {
    const hud = `### WORLD STATE ###\n**Time:** April 12 · 09:10 (Morning)\n**Season:** Spring\n**Location:** Musutafu → Side street\n**Affiliation:** Civilian\n**Quirk:** Quirkless\n**Scene:** ${era} — Ordinary day | Talking on a side street\n***\n\n`;
    const body = [assign.join('; '), cast.length ? `Cast: ${cast.join(', ')}` : ''].filter(Boolean).join('; ');
    return `${BOT}: ${hud}${prose}\n\n<!-- MHA_CURRENT ${era}${body ? ` | ${body}` : ''} -->`;
}
/** Builds the scan buffer SillyTavern would hand to the entry: newest message first. */
export function scene(era, { cast = [], assign = [], inProse = null, inUser = null } = {}) {
    const prose = inProse ? `${inProse} steps forward and speaks quietly to the others. They listen.` : 'The street is quiet for the moment.';
    const user = `${USER}: ${inUser ? `I turn to ${inUser} and ask what happened.` : 'I keep watching and listen.'}`;
    return [user, botMessage(era, { cast, assign, prose }), `${USER}: I look around.`, botMessage(era, { cast: [USER] })];
}

function compile(entry) {
    const prep = k => {
        const needle = k.trim();
        const { re } = parseRegexFromString(needle);
        return { needle, re };
    };
    return { keys: (entry.key || []).map(prep), sec: (entry.keysecondary || []).map(prep) };
}
function firesPrimary(entry, compiled, messages) {
    const text = bufferFor(messages, entry.scanDepth ?? GLOBALS.depth);
    return compiled.keys.some(k => { try { return k.re ? k.re.test(text) : matchPlain(text, k.needle, entry, GLOBALS); } catch { return false; } });
}
function fires(entry, compiled, messages) {
    const text = bufferFor(messages, entry.scanDepth ?? GLOBALS.depth);
    const test = k => { try { return k.re ? k.re.test(text) : matchPlain(text, k.needle, entry, GLOBALS); } catch { return false; } };
    if (!compiled.keys.some(test)) return false;
    if (!(entry.selective && compiled.sec.length)) return true;
    const logic = entry.selectiveLogic ?? 0;
    if (logic === 0) return compiled.sec.some(test);
    if (logic === 1) return !compiled.sec.every(test);
    if (logic === 2) return !compiled.sec.some(test);
    return compiled.sec.every(test);
}

const isRegexKey = k => /^\/[\w\W]+?\/[a-z]*$/.test(k);
const CODE = /\b([A-Z]{1,4}\d{2}[A-Z]{0,5})\b/;
export function candidates(entry) {
    const out = [];
    const trusted = [];
    const clean = n => String(n ?? '').replace(/[*#_`]/g, '').replace(/\s+/g, ' ').trim();
    const add = (n, isTrusted) => {
        n = clean(n);
        if (!n || n.length < 2 || n.length > 40 || !/\p{L}/u.test(n)) return;
        if (!out.includes(n)) out.push(n);
        if (isTrusted && !trusted.includes(n)) trusted.push(n);
    };
    const addAll = (text, isTrusted) => { add(text, isTrusted); for (const part of String(text ?? '').split(/\s*\/\s*/)) add(part, isTrusted); };
    const carry = /Carry ([^=\n]{2,60})=/.exec(entry.content || '');
    if (carry) addAll(carry[1], true);
    const head = /^\s*#{0,4}\s*([^\n—–|]{2,60}?)\s*(?:[—–|]|\n|$)/.exec(entry.content || '');
    if (head) addAll(head[1], true);
    const namePart = (entry.comment || '').split(/\s+[—–]\s+/)[0];
    addAll(namePart.split(/\s+(?:during|in|at|before|after|with|across|through)\s+/i)[0], true);
    for (const k of (entry.key || []).filter(k => !isRegexKey(k)).sort((a, b) => b.length - a.length)) add(k, true);
    // short literal alternations inside regex primaries, e.g. /(?:camie|mha_scene)/i  (only used if the keys confirm them)
    for (const k of (entry.key || []).filter(isRegexKey)) {
        if (k.length > 600) continue;
        for (const m of k.matchAll(/[A-Za-z][A-Za-z' .-]{2,30}/g)) {
            const w = m[0].trim();
            if (!/^(?:mha|film|vig|scene|stage|current|start|era|cast|world|state|handl|continu|flashback|rewind|retcon|alternate|history|timeline|continuity|branches|au|bmha|world state)$/i.test(w) && !/[.]{2}/.test(w)) add(w[0].toUpperCase() + w.slice(1), false);
        }
    }
    return { all: out.slice(0, 14), trusted: trusted.slice(0, 14) };
}

function probeEntry(entry) {
    const compiled = compile(entry);
    const code = CODE.exec(entry.comment || '')?.[1] ?? null;
    const { all: names, trusted } = candidates(entry);
    const fact = { uid: entry.uid, comment: entry.comment, code, group: entry.group || '', order: entry.order, chars: (entry.content || '').length, tried: names, trusted, name: null, eras: [], primaryEras: [], explicitEras: [], mentionEras: [], modes: {}, blockedByOther: null };
    // 1) find a name the entry accepts and the eras it is meant for (named in Cast and in the narration, no state code)
    for (const name of names) {
        const eras = ERAS.filter(era => fires(entry, compiled, scene(era, { cast: [name], inProse: name })));
        if (eras.length) { fact.name = name; fact.eras = eras; break; }
    }
    const probeName = fact.name ?? names[0];
    // 1b) the era window written into the primary key alone (the state's intended period)
    if (probeName) fact.primaryEras = ERAS.filter(era => firesPrimary(entry, compiled, scene(era, { cast: [probeName], inProse: probeName })));
    // 1c) entries meant for someone who is talked about but not in the scene
    if (!fact.eras.length && probeName) {
        fact.mentionEras = ERAS.filter(era => fires(entry, compiled, scene(era, { cast: [USER], inProse: probeName })));
        if (fact.mentionEras.length && !fact.name) fact.name = probeName;
    }
    // 2) where an explicit state code is honoured
    if (code && probeName) {
        fact.explicitEras = ERAS.filter(era => fires(entry, compiled, scene(era, { cast: [probeName], assign: [`${probeName}=${code}`], inProse: probeName })));
        if (fact.explicitEras.length && !fact.name) fact.name = probeName;
        if (fact.eras.length) fact.blockedByOther = !fires(entry, compiled, scene(fact.eras[0], { cast: [probeName], assign: [`${probeName}=ZZ99`], inProse: probeName }));
    }
    // 3) how present does the person have to be?
    if (fact.name && fact.eras.length) {
        const era = fact.eras[Math.floor(fact.eras.length / 2)];
        const n = fact.name;
        fact.modes = {
            castOnly: fires(entry, compiled, scene(era, { cast: [n] })),
            narrationOnly: fires(entry, compiled, scene(era, { cast: [USER], inProse: n })),
            userOnly: fires(entry, compiled, scene(era, { cast: [USER], inUser: n })),
            noName: fires(entry, compiled, scene(era, { cast: [USER] })),
        };
        // which other spellings does it accept?
        fact.accepts = names.filter(x => x === n || fires(entry, compiled, scene(era, { cast: [x], inProse: x })));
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
        for (const e of entries.filter((_, i) => i % 140 === 0)) console.log(String(e.uid).padStart(6), '|', e.comment.slice(0, 60).padEnd(60), '|', JSON.stringify(candidates(e).trusted));
        process.exit(0);
    }
    let uids = entries.filter(e => !e.constant).map(e => e.uid);
    if (opt('--only')) uids = opt('--only').split(',').map(Number);
    const workers = Number(opt('--workers') ?? 6);
    const timeoutMs = Number(opt('--timeout') ?? 60000);
    const facts = []; const stuck = [];
    const queue = [...uids];
    const t0 = Date.now();
    await new Promise(resolve => {
        let active = 0;
        const launch = () => {
            if (!queue.length) { if (!active) resolve(); return; }
            const slice = queue.splice(0, 40);
            active++;
            let current = null, beat = Date.now(), done = new Set();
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
                if (m.done) { facts.push(m.done); done.add(m.done.uid); current = null; if (facts.length % 250 === 0) process.stderr.write(`  ${facts.length}/${uids.length} (${Math.round((Date.now() - t0) / 1000)}s)\n`); }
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
