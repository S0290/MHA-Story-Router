// Turns the raw probe output into the compact rule table the extension ships.
// Usage: node build-character-facts.mjs <raw-facts.json> <characters.facts.json>
import fs from 'node:fs';
const [rawPath, outPath] = process.argv.slice(2);
const raw = JSON.parse(fs.readFileSync(rawPath, 'utf8'));
const ERAS = raw.eras;
const eraIndex = new Map(ERAS.map((e, i) => [e, i]));
const mask = list => { let m = 0n; for (const e of list) m |= 1n << BigInt(eraIndex.get(e)); return m.toString(16); };

const REFERENCE = /complete (?:historical|character) dossier|full creature dossier|progression reference/i;
const MENTION = /character when mentioned/i;
const JUNK = new Set(['bmha', 'world state', 'mha profile selection', 'mha', 'cast', 'has', 'been', 'is', 'was', 'the', 'and']);

const entries = [];
const groupNames = {};
for (const f of raw.facts) {
    const names = [];
    for (const n of [...(f.accepts ?? []), ...(f.trusted ?? [])]) {
        const clean = n.replace(/\s+/g, ' ').trim();
        if (clean.length < 2 || JUNK.has(clean.toLowerCase())) continue;
        if (!names.some(x => x.toLowerCase() === clean.toLowerCase())) names.push(clean);
    }
    const kind = REFERENCE.test(f.comment) ? 'r' : MENTION.test(f.comment) ? 'm' : f.code ? 's' : 'p';
    const e = { u: f.uid, c: f.comment, k: kind, n: names, o: f.order, s: f.chars, e: mask(f.eras), p: mask(f.primaryEras), x: mask(f.explicitEras) };
    if (f.code) e.d = f.code;
    if (f.group) {
        e.g = f.group;
        if (kind !== 'r') (groupNames[f.group] ??= new Set()).forEach(() => {});
        if (kind !== 'r') for (const n of (f.trusted ?? [])) if (!JUNK.has(n.toLowerCase())) groupNames[f.group].add(n.replace(/\s+/g, ' ').trim());
    }
    entries.push(e);
}
const groups = Object.fromEntries(Object.entries(groupNames).map(([g, set]) => [g, [...set]]));
const out = { version: 1, source: 'probed from the entries\' own keys', eras: ERAS, groups, entries };
fs.writeFileSync(outPath, JSON.stringify(out));
const kinds = entries.reduce((acc, e) => (acc[e.k] = (acc[e.k] ?? 0) + 1, acc), {});
const routable = entries.filter(e => e.k !== 'r' && (e.k === 's' || e.e !== '0' || e.p !== '0')).length;
console.log(`entries ${entries.length} | kinds ${JSON.stringify(kinds)} | routable ${routable} | groups ${Object.keys(groups).length} | file ${(fs.statSync(outPath).size / 1024).toFixed(0)} KB`);
console.log('group sample:', Object.entries(groups).slice(0, 3).map(([g, n]) => `${g}: ${n.join(', ')}`).join(' | '));
