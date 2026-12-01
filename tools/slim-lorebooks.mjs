// Writes "slim" copies of the MHA lorebooks: the regex keys are removed and each entry's rule is stored on the
// entry as plain data (extensions.mha_router), where the router reads it and you can edit it.
//
// Usage: node tools/slim-lorebooks.mjs [--characters <file>] [--world <file>] [--story <file>] [--out <folder>]
//
// The characters and world books are matched against ../characters.facts.json and ../world.facts.json. If your
// books differ from the ones those tables were built from, rebuild the tables first (see the README).
// A slim book only works with the MHA - Helper Bot Extension: without it, its entries never activate.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ext = path.join(here, '..');
const load = file => import(pathToFileURL(path.join(ext, file)).href);
const [chars, world, embedded] = await Promise.all([load('characters.js'), load('world.js'), load('embedded.js')]);

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const outDir = opt('out');
if (!opt('characters') && !opt('world') && !opt('story')) {
    console.log('Usage: node tools/slim-lorebooks.mjs [--characters <file>] [--world <file>] [--story <file>] [--out <folder>]');
    process.exit(1);
}

const keyChars = entry => [...(entry.key ?? []), ...(entry.keysecondary ?? [])].reduce((n, k) => n + k.length, 0);
/** Only the MHA information is kept under `extensions`; the copies of SillyTavern's own fields are redundant. */
const mhaOnly = extensions => Object.fromEntries(Object.entries(extensions ?? {}).filter(([key]) => key.startsWith('mha_')));
function strip(entry) {
    entry.key = [];
    entry.keysecondary = [];
    entry.selective = false;
}
function write(sourcePath, book, stats) {
    const target = path.join(outDir ?? path.dirname(sourcePath), `${path.basename(sourcePath, '.json')}_slim.json`);
    fs.writeFileSync(target, JSON.stringify(book));
    const mb = file => (fs.statSync(file).size / 1048576).toFixed(1);
    console.log(`${path.basename(sourcePath)}: ${mb(sourcePath)} MB → ${path.basename(target)}: ${mb(target)} MB`);
    console.log(`   ${stats.managed} entries now carry a rule and no keys · ${stats.kept} keep their own keys (${(stats.keptKeyChars / 1048576).toFixed(1)} MB of key text) · ${stats.unknown} not in the rule table, left as they were`);
    return target;
}

if (opt('characters')) {
    const source = opt('characters');
    const book = JSON.parse(fs.readFileSync(source, 'utf8'));
    const index = chars.buildCharacterIndex(JSON.parse(fs.readFileSync(path.join(ext, 'characters.facts.json'), 'utf8')));
    const kinds = { p: 'portrait', s: 'state', m: 'mention', r: 'reference' };
    const stats = { managed: 0, kept: 0, keptKeyChars: 0, unknown: 0 };
    for (const entry of Object.values(book.entries)) {
        const fact = index.byUid.get(entry.uid);
        if (!fact || fact.comment !== entry.comment) {
            stats.unknown++;
            continue;
        }
        const rule = { book: 'characters', kind: kinds[fact.kind], names: fact.names, eras: embedded.formatEras(fact.def) };
        if (fact.prim !== fact.def) rule.fallback_eras = embedded.formatEras(fact.prim);
        if (fact.code) {
            rule.code = fact.code;
            rule.code_eras = embedded.formatEras(fact.expl);
        }
        if (fact.group) rule.group = fact.group;
        entry.extensions = { ...mhaOnly(entry.extensions), mha_router: rule };
        // On-request pages and entries the router has no rule for keep their keys, so they behave as before.
        if (index.routable.has(entry.uid)) {
            strip(entry);
            stats.managed++;
        } else {
            stats.kept++;
            stats.keptKeyChars += keyChars(entry);
        }
    }
    write(source, book, stats);
}

if (opt('world')) {
    const source = opt('world');
    const book = JSON.parse(fs.readFileSync(source, 'utf8'));
    const index = world.buildWorldIndex(JSON.parse(fs.readFileSync(path.join(ext, 'world.facts.json'), 'utf8')));
    const stats = { managed: 0, kept: 0, keptKeyChars: 0, unknown: 0 };
    for (const entry of Object.values(book.entries)) {
        const fact = index.byUid.get(entry.uid);
        if (!fact || fact.comment !== entry.comment) {
            stats.unknown++;
            continue;
        }
        const rule = { book: 'world', kind: fact.kind === 't' ? 'topic' : 'situation', eras: embedded.formatEras(fact.def) };
        if (fact.kind === 't') rule.terms = fact.terms;
        if (fact.owners.length) rule.owner = fact.owners;
        entry.extensions = { ...mhaOnly(entry.extensions), mha_router: rule };
        strip(entry);
        stats.managed++;
    }
    write(source, book, stats);
}

if (opt('story')) {
    const source = opt('story');
    const book = JSON.parse(fs.readFileSync(source, 'utf8'));
    const stats = { managed: 0, kept: 0, keptKeyChars: 0, unknown: 0 };
    for (const entry of Object.values(book.entries)) {
        const meta = entry.extensions?.mha_story;
        if (!meta) {
            stats.unknown++;
            continue;
        }
        entry.extensions = mhaOnly(entry.extensions);
        // Reference pages answer explicit player commands and are not tied to an era: they keep their keys.
        const reference = !meta.era && !meta.branch && meta.kind !== 'routing' && meta.kind !== 'continuity';
        if (reference || entry.constant) {
            stats.kept++;
            stats.keptKeyChars += keyChars(entry);
        } else {
            strip(entry);
            stats.managed++;
        }
    }
    write(source, book, stats);
}
