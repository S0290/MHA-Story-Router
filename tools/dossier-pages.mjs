// A dossier ("X — complete historical dossier") is sent in place of X's standalone page, because it repeats that
// page word for word and adds the rest of the person's history. For a few people the page is a different, shorter
// text: there the page has to stay beside the dossier. This lists those dossiers in characters.facts.json
// ("dossierKeepsPage"), for a characters lorebook that is matched against that file. A slim lorebook, which
// carries its rules on its entries, does not need it: the extension reads the same thing from the text on loading.
// Usage: node dossier-pages.mjs <characters lorebook.json> [../characters.facts.json]
// Run it again after build-character-facts.mjs has rewritten the facts file.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dossierPagesToKeep } from '../characters.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const [bookPath, factsPath = path.join(here, '..', 'characters.facts.json')] = process.argv.slice(2);
if (!bookPath) {
    console.error('Usage: node dossier-pages.mjs <characters lorebook.json> [characters.facts.json]');
    process.exit(1);
}
const entries = Object.values(JSON.parse(fs.readFileSync(bookPath, 'utf8')).entries);
const facts = JSON.parse(fs.readFileSync(factsPath, 'utf8'));
const keep = dossierPagesToKeep(entries);
const title = new Map(entries.map(e => [e.uid, e.comment]));
for (const uid of keep) console.log(`sent beside its page: ${title.get(uid)}`);
facts.dossierKeepsPage = keep;
fs.writeFileSync(factsPath, JSON.stringify(facts));
console.log(`${keep.length} dossiers do not repeat their person's standalone page → ${factsPath}`);
