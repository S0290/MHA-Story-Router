/**
 * The picture pack: one ZIP with the folders MHA-Portraits, MHA-Places and MHA-Episodes, as it is shared beside the
 * extension. It is read here in the browser, a picture at a time, and every picture goes into SillyTavern's own
 * picture folder under the name it has. Pictures that are there already stay, so a pack that broke off can be added again.
 */
const PICTURE = /\.(png|jpe?g|webp|gif)$/i;
/** No picture of a pack comes near this. */
const MOST = 12e6;
export const PACK_FAULTS = Object.freeze({
    zip: 'This is not a ZIP file, or it did not download completely. Download it again and choose it as it is, without unpacking it.',
    empty: 'There are no pictures for this extension in that ZIP. The right one has the folders MHA-Portraits, MHA-Places and MHA-Episodes in it.',
});

const bytes = async (file, from, to) => new DataView(await file.slice(from, to).arrayBuffer());

/** The table at the end of a ZIP: every file with its place in it. */
async function readTable(file) {
    const tail = await bytes(file, Math.max(0, file.size - 65557), file.size);
    let at = tail.byteLength - 22;
    while (at >= 0 && tail.getUint32(at, true) !== 0x06054b50) at--;
    if (at < 0) throw new Error(PACK_FAULTS.zip);
    const size = tail.getUint32(at + 12, true), from = tail.getUint32(at + 16, true);
    if (from + size > file.size) throw new Error(PACK_FAULTS.zip);
    const table = await bytes(file, from, from + size), out = [], utf8 = new TextDecoder();
    for (let i = 0; i + 46 <= table.byteLength && table.getUint32(i, true) === 0x02014b50;) {
        const name = table.getUint16(i + 28, true), more = table.getUint16(i + 30, true) + table.getUint16(i + 32, true);
        out.push({ path: utf8.decode(new Uint8Array(table.buffer, i + 46, name)).replace(/\\/g, '/'), how: table.getUint16(i + 10, true), packed: table.getUint32(i + 20, true), size: table.getUint32(i + 24, true), at: table.getUint32(i + 42, true) });
        i += 46 + name + more;
    }
    return out;
}

/** What the first bytes say a file is, so that nothing but a picture is ever saved. */
function kindOf(b) {
    if (b[0] === 0x89 && b[1] === 0x50) return 'png';
    if (b[0] === 0xff && b[1] === 0xd8) return 'jpg';
    if (b[0] === 0x47 && b[1] === 0x49) return 'gif';
    return b[0] === 0x52 && b[8] === 0x57 ? 'webp' : null;
}

/** The pictures of a pack by folder: [{ folder, name, open() → { data, format } }]. Fails with one of PACK_FAULTS. */
export async function readPack(file, folders) {
    const found = [];
    for (const entry of await readTable(file)) {
        const parts = entry.path.split('/'), name = parts.pop(), folder = parts.pop();
        if (!folders.includes(folder) || !PICTURE.test(name) || name.startsWith('.') || entry.size > MOST || !entry.size) continue;
        found.push({ folder, name, async open() {
            const head = await bytes(file, entry.at, entry.at + 30);
            if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50) throw new Error(PACK_FAULTS.zip);
            const from = entry.at + 30 + head.getUint16(26, true) + head.getUint16(28, true), part = file.slice(from, from + entry.packed);
            const whole = entry.how === 0 ? part : entry.how === 8 ? new Response(part.stream().pipeThrough(new DecompressionStream('deflate-raw'))) : null;
            const data = whole && new Uint8Array(await whole.arrayBuffer()), format = data && kindOf(data);
            if (!format || data.length !== entry.size) throw new Error('not a whole picture');
            return { data, format };
        } });
    }
    if (!found.length) throw new Error(PACK_FAULTS.empty);
    return found;
}

/**
 * Adds a pack. `into` gives the folder (pictures.js) for each name, `step` is told how far it is.
 * → { done, there, wrong: [names] }
 */
export async function addPack(file, into, step = () => {}) {
    const all = await readPack(file, Object.keys(into)), stem = name => name.replace(PICTURE, '').toLowerCase();
    const have = {};
    for (const [name, folder] of Object.entries(into)) have[name] = new Set((await folder.read()).map(stem));
    const list = all.filter(x => !have[x.folder].has(stem(x.name))), wrong = [];
    let done = 0, next = 0, failed = 0;
    // A few side by side: one after another takes minutes on a phone.
    await Promise.all(Array.from({ length: 4 }, async () => {
        while (next < list.length && failed < 12) {
            const pic = list[next++];
            try {
                const { data, format } = await pic.open();
                await into[pic.folder].put(pic.name.replace(PICTURE, ''), data, format);
                done++; failed = 0;
            } catch (error) { console.warn('[MHA - Helper Bot Extension]', pic.name, error); wrong.push(pic.name); failed++; }
            step(done + wrong.length, list.length);
        }
    }));
    return { done, there: all.length - list.length, wrong, left: list.length - done - wrong.length };
}
