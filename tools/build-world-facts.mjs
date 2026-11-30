// Turns the raw world-book probe output into the compact rule table the extension ships.
// Usage: node build-world-facts.mjs <raw-facts.json> <world lorebook.json> <characters.facts.json> <world.facts.json>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [rawPath, bookPath, characterFactsPath, outPath] = process.argv.slice(2);
const raw = JSON.parse(fs.readFileSync(rawPath, 'utf8'));
const book = JSON.parse(fs.readFileSync(bookPath, 'utf8'));
const byUid = new Map(Object.values(book.entries).map(e => [e.uid, e]));
const ERAS = raw.eras;
const eraIndex = new Map(ERAS.map((e, i) => [e, i]));
const mask = list => { let m = 0n; for (const e of list) m |= 1n << BigInt(eraIndex.get(e)); return m.toString(16); };

// characters.js sits next to this script's parent folder in the extension, or is given through MHA_ROUTER_DIR
const here = path.dirname(fileURLToPath(import.meta.url));
const extDir = process.env.MHA_ROUTER_DIR ?? path.join(here, '..');
const chars = await import(pathToFileURL(path.join(extDir, 'characters.js')).href);
const characterIndex = chars.buildCharacterIndex(JSON.parse(fs.readFileSync(characterFactsPath, 'utf8')));

/**
 * Eras named inside an entry's keys, e.g. /MHA[- ]?0?9(?![\w])/ → MHA-09. Used for entries whose keys never fire,
 * where probing cannot show the era window.
 */
function erasNamedInKeys(entry) {
    const found = new Set();
    const text = [...(entry.key ?? []), ...(entry.keysecondary ?? [])].join('\n');
    const re = /MHA\[- \]\??(FILM\[- \]\??|VIG\[- \]\??FB\[- \]\??|VIG\[- \]\??)?/g;
    let m;
    while ((m = re.exec(text)) !== null) {
        const family = !m[1] ? '' : m[1].startsWith('FILM') ? 'FILM-' : m[1].includes('FB') ? 'VIG-FB-' : 'VIG-';
        const rest = text.slice(re.lastIndex, re.lastIndex + 24);
        // the number pattern is the longest prefix made only of digit-pattern characters that compiles
        let sub = /^[0-9?[\]-]*/.exec(rest)[0];
        let pattern = null;
        while (sub.length) {
            try { pattern = new RegExp(`^(?:${sub})$`); break; } catch { sub = sub.slice(0, -1); }
        }
        if (!pattern || !/\d/.test(sub)) continue;
        for (let n = 0; n <= 24; n++) {
            if (pattern.test(String(n)) || pattern.test(String(n).padStart(2, '0'))) {
                const era = `MHA-${family}${String(n).padStart(2, '0')}`;
                if (eraIndex.has(era)) found.add(era);
            }
        }
    }
    return [...found];
}

function ownerIn(text) {
    for (const name of chars.findMentions(characterIndex, text)) {
        const at = text.indexOf(name);
        const before = text.slice(Math.max(0, at - 24), at);
        const after = text.slice(at + name.length, at + name.length + 24);
        // part of a longer capitalised name: "Fa Jin", "Jin Dynasty"
        if (/[A-Z][\w'\u2019-]*\s$/.test(before) && !/[.!?:/\u2014\u2013]\s*[A-Z][\w'\u2019-]*\s$/.test(before) && !/^(?:The|A|An|When|If|As|While|After|Before|During|In|At|On|For|With)\s$/.test(before.split(/\s+/).slice(-2).join(' '))) continue;
        if (/^\s[A-Z]/.test(after) && !/^\s(?:The|And|Or|At|In|On|Is|Was|Can|Has|Uses|Secretes|Controls)\b/.test(after)) continue;
        return name;
    }
    return null;
}

const entries = [];
const stats = { topics: 0, situations: 0, sitWithEras: 0, owned: 0 };
for (const f of raw.facts) {
    const entry = byUid.get(f.uid);
    const trusted = new Set((f.trusted ?? []).map(t => t.toLowerCase()));
    const terms = [];
    for (const t of f.accepts ?? []) {
        const clean = t.replace(/\s+/g, ' ').trim();
        // leftovers of possessives cut out of a regex ("s air walk") and very short fragments are not terms
        if (clean.length < 3 || /^s /i.test(clean)) continue;
        // a term that only came from a regex literal has to be specific: several words, or a longer single word
        if (!trusted.has(clean.toLowerCase()) && !(clean.includes(' ') || clean.length >= 5)) continue;
        if (!terms.some(x => x.toLowerCase() === clean.toLowerCase())) terms.push(clean);
    }
    const live = terms.length > 0 && (f.eras ?? []).length > 0;
    const e = { u: f.uid, c: f.comment, s: f.section, o: f.order, z: f.chars, k: live ? 't' : 's', p: mask(f.primaryEras ?? []) };
    if (live) {
        e.e = mask(f.eras);
        e.n = terms;
        stats.topics++;
        // Whose Quirk is it? Only for plain "Quirk — …" entries: the person named in the title, otherwise the
        // first person named in the opening sentence. A name inside a longer proper noun ("Fa Jin") is not one.
        if (entry && /^Quirk\s+[\u2014\u2013]/.test(entry.comment)) {
            const owner = ownerIn(entry.comment.replace(/^Quirk\s+[\u2014\u2013]\s*/, '')) ?? ownerIn(String(entry.content ?? '').replace(/^[#\s]*[^\n]*\n/, '').replace(/-{3}[^\n]*-{3}/g, ' ').slice(0, 200));
            if (owner) { e.w = [chars.normalizeName(owner)]; stats.owned++; }
        }
    } else {
        // keys never fire: take the eras the keys name; if they name none, the entry is not tied to an era
        const named = entry ? erasNamedInKeys(entry) : [];
        const informative = (f.primaryEras ?? []).length > 0 && (f.primaryEras ?? []).length < ERAS.length;
        const eras = named.length ? named : informative ? f.primaryEras : ERAS;
        e.e = mask(eras);
        if (eras.length < ERAS.length) stats.sitWithEras++;
        stats.situations++;
    }
    entries.push(e);
}
fs.writeFileSync(outPath, JSON.stringify({ version: 1, source: 'probed from the entries\' own keys', eras: ERAS, entries }));
console.log(`entries ${entries.length} | topic entries ${stats.topics} (${stats.owned} linked to an owner) | situation entries ${stats.situations} (${stats.sitWithEras} tied to eras) | file ${(fs.statSync(outPath).size / 1024).toFixed(0)} KB`);
