/**
 * Pictures for the notebook's cards. The extension brings none: they lie in SillyTavern's own picture folder
 * (user/images/MHA-Portraits), and the file name says whom a picture shows and when:
 *   Himiko Toga.png             whenever nothing better fits
 *   Himiko Toga [MHA-16].png    from that period on, until the next dated picture
 *   Himiko Toga [MHA-16 to MHA-18].png    in these periods only
 *   Himiko Toga [TG05].png      in that one state
 *   Himiko Toga [MHA-18.04.30 to 04.34].png    while one of these scenes of the story plays (one code: that scene; MHA-18.04: the episode)
 *   Himiko Toga - Costume.png   when that is what she wears (see LOOKS; a period can follow in brackets)
 * Nothing here is sent to the bot.
 */
import { periodNumber } from './world.js';

export const FOLDER = 'MHA-Portraits';
const TYPES = /\.(png|jpe?g|jfif|webp|gif|bmp|avif)$/i;
const PERIOD = /^MHA-(?:FILM-|VIG-(?:FB-)?)?\d\d$/;
const SPAN = /^(MHA-[A-Z0-9-]*?\d\d)-?(?:TO|UNTIL|[–—-]|\.\.)-?(MHA-[A-Z0-9-]*?\d\d)$/;
const STATE = /^[A-Z]{1,4}\d{1,3}[A-Z]{0,5}$/;
const SCENES = /^(MHA-(?:FILM-|VIG-(?:FB-)?)?\d\d)\.(\d{1,3})(?:\.(\d{1,3}))?(?:-?(?:TO|UNTIL|[–—-]|\.\.)-?(?:\1\.)?(?:(\d{1,3})\.)?(\d{1,3}))?$/;
/** "MHA-18.04.30-TO-04.34" → the scenes from 4.30 to 4.34 of MHA-18; null when it is no scene code. */
function readScenes(said) {
    const [, era, chapter, first, toChapter, last] = SCENES.exec(said) ?? [];
    if (!era) return null;
    // Without a scene the numbers are episodes: "MHA-18.04" is all of it, "MHA-18.04 to 05" both.
    const whole = !first && !toChapter, from = [Number(chapter), Number(first ?? 0)];
    const to = last === undefined ? [from[0], first ? from[1] : 999] : whole ? [Number(last), 999] : [Number(toChapter ?? chapter), Number(last)];
    const two = n => String(n).padStart(2, '0'), name = ([c, s]) => two(c) + (s && s < 999 ? `.${two(s)}` : '');
    return { era, from, to, mark: `${era}.${name(from)}${name(to) === name(from) ? '' : ` to ${name(to)}`}` };
}
const later = (a, b) => a[0] - b[0] || a[1] - b[1];
/** Whether a scene code such as "04.31" lies in a picture's scenes. */
function playsIn(scenes, era, code) {
    const at = /^(\d+)\.(\d+)$/.exec(code ?? '')?.slice(1).map(Number);
    return !!at && scenes.era === era && later(at, scenes.from) >= 0 && later(at, scenes.to) <= 0;
}
export const plainName = text => String(text ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** "Himiko_Toga [mha-16].png" → { name: 'Himiko Toga', era: 'MHA-16', until: null, code: null, mark: 'MHA-16' }; null when it is no picture. */
export function readFileName(file) {
    const text = String(file ?? '');
    if (!TYPES.test(text)) return null;
    let name = text.replace(TYPES, '').replace(/_/g, ' ').trim(), era = null, until = null, code = null, scenes = null;
    const mark = /^(.*?)\s*[[(]\s*([^\])]+?)\s*[\])]$/.exec(name);
    if (mark) {
        const said = mark[2].toUpperCase().replace(/\s+/g, '-');
        const span = SPAN.exec(said);
        if (PERIOD.test(said)) era = said;
        else if (span && PERIOD.test(span[1]) && PERIOD.test(span[2])) [, era, until] = span;
        else if (STATE.test(said)) code = said;
        else scenes = readScenes(said);
        if (era || code || scenes) name = mark[1];
    }
    name = name.replace(/\s+/g, ' ').trim();
    return name ? { file: text, name, era, until, code, ...(scenes ? { scenes } : {}), mark: until ? `${era} to ${until}` : era ?? code ?? scenes?.mark ?? null } : null;
}

/** What a picture can show somebody in: what the file name calls it, what a text calls it, and what comes closest without one. */
const LOOKS = {
    costume: { title: 'Costume', file: /^(?:hero )?costume$/, text: /\bcostumes?\b|\bhero (?:gear|suit|outfit)\b|\bcombat (?:gear|suit)\b/i, else: ['gym', 'uniform'] },
    uniform: { title: 'Uniform', file: /^(?:school )?uniform$/, text: /(?<!\b(?:gym|P\.?E\.?|training|police|prison|white|nurse'?s?) )\buniforms?\b|\bblazers?\b/i, else: ['casual', 'costume', 'gym'] },
    gym: { title: 'Gym clothes', file: /^gym(?: clothes| uniform)?$|^tracksuit$/, text: /\b(?:gym|P\.?E\.?|training) (?:clothes|uniforms?|kit)|\btrack ?suits?\b/i, else: ['uniform', 'costume'] },
    casual: { title: 'Everyday clothes', file: /^(?:everyday|casual)(?: clothes)?$/, text: /\b(?:everyday|ordinary|casual|street|plain|dark|own|home|holiday|summer|winter|warm|civilian|off-duty|comfortable) clothes\b|\bpyjamas\b|\bpajamas\b|\bhoodies?\b|\bsweatpants\b/i, else: ['uniform', 'gym', 'costume'] },
    hospital: { title: 'Hospital', file: /^hospital(?: clothes| gown)?$/, text: /\bhospital (?:clothes|gowns?|bed|pyjamas)\b|\binfirmary gown\b/i, else: ['casual', 'uniform', 'gym', 'costume'] },
    armor: { title: 'Armor', file: /^armou?r$/, text: /\barmou?r\b/i, else: [] },
    thin: { title: 'Thin', file: /^(?:thin|lean|true)(?: form)?$/, text: /\b(?:gaunt|emaciated|skeletal|skinny|deflated)\b|\b(?:true|thin|lean|small) form\b|\blean and muscular\b|\bLean for as long\b/i, else: [] },
    bare: { title: 'No mask', file: /^(?:no|without(?: a| the)?) (?:mask|hand)$|^unmasked$/, text: /\bbare[- ]faced?\b|\bface (?:is )?bare\b|\bunmasked\b|\b(?:no|without (?:a|his|her|the|their)) mask\b|\bmask (?:is )?(?:off|gone)\b|\bhand[^.]{0,30} is gone\b/i, else: [] },
};
export const LOOK_TITLES = Object.fromEntries(Object.entries(LOOKS).map(([id, l]) => [id, l.title]));
const CLOTHES = ['costume', 'uniform', 'gym', 'casual', 'hospital'];

/** "Himiko Toga - Costume" → { name: 'Himiko Toga', look: 'costume' }; without a look it knows, the name as it is. */
export function readLook(name) {
    const cut = String(name).lastIndexOf(' - '), said = cut > 0 ? plainName(name.slice(cut + 3)) : '';
    const look = said ? Object.keys(LOOKS).find(id => LOOKS[id].file.test(said)) : null;
    return look ? { name: name.slice(0, cut).trim(), look } : { name, look: null };
}

/** The looks a text names, in its order. "He has no hero costume yet", "costumes are not worn at the festival" name none. */
export function looksIn(text) {
    const found = [];
    for (let part of String(text ?? '').split(/(?<=[.;,!?])\s+|\n+/)) {
        const bare = LOOKS.bare.text.test(part);
        if (/\b(?:costumes?|uniforms?|clothes)\b[^.;]{0,20}\b(?:is|are|was|were) (?:not|never|put away|left)\b/i.test(part)) continue;
        part = part.replace(/\b(?:no|not|never|without|none|nor|neither|instead of|out of)\b[^.;]*/gi, ' ');
        for (const [id, look] of Object.entries(LOOKS).map(([id, look]) => [id, look, look.text.exec(part)?.index ?? (id === 'bare' && bare ? 0 : -1)]).filter(x => x[2] >= 0).sort((a, b) => a[2] - b[2])) if (look && !found.includes(id)) found.push(id);
    }
    return found;
}

/** The section of a state that says what somebody wears. */
export const wornIn = text => /\[APPEARANCE & EQUIPMENT\]\s*(?:-{3,})?\s*([\s\S]*?)(?=\n\s*(?:-{3,}\s*)?\[[A-Z]|$)/.exec(String(text ?? ''))?.[1].trim() ?? '';

/** What people usually wear in a place; null where that is anybody's guess. */
export function lookOfPlace(location) {
    const place = String(location ?? '');
    if (/hospital|infirmary|medical/i.test(place)) return null;
    if (/dorm|Heights Alliance|\bcommon room\b|\bbedroom\b|\bapartment\b|\bresidence\b|\bhouse(?:hold)?\b|\bhome\b|\bmall\b|\bcafe\b/i.test(place)) return 'casual';
    if (/Sports Festival|training camp|Beast's Forest|running track|\bathletics\b/i.test(place)) return 'gym';
    if (/\bGym\b|\bGround (?:Alpha|Beta|Gamma|Omega)\b|training (?:ground|hall)|U\.?S\.?J\b|Unforeseen Simulation|\bagency\b|\bpatrol\b|\bvilla\b|hideout|battlefield|\bruins\b/i.test(place)) return 'costume';
    if (/\bClass [1-3]-[A-Z]\b(?! (?:bus|stands?|waiting))|classroom|homeroom|cafeteria|lunch|library|staff ?room|teachers|faculty|principal|lockers?\b|courtyard|school gate|main gate|U\.A\.(?: High School)?[^→]*→[^→]*(?:hallway|corridor|rooftop|stair|entrance)/i.test(place)) return 'uniform';
    return null;
}

/**
 * What somebody wears now: what the last reply says of them, a special look of their state, what fits both the reply and
 * the state, the place, and last the state alone. Null when nothing says so.
 * @param {{wears?: string, said?: string, names?: string[], others?: string[], location?: string, has?: string[]|null}} now
 *   `has` are the looks there are pictures of: an armor or a missing mask counts only when it can be shown.
 */
export function lookNow({ wears = '', said = '', names = [], others = [], location = '', has = null } = {}) {
    // "U.A. gym clothes" is one phrase, not the end of a sentence, and a costume in its case is not worn.
    said = String(said).replace(/\bU\.\s?A\./g, 'UA').replace(/\bcostume(?: support)? (?:cases?|racks?|lockers?)\b/gi, ' ');
    const holds = (text, list) => { const words = ` ${plainName(text)} `; return list.some(n => n && words.includes(` ${plainName(n)} `)); };
    // Some HUDs have a line of their own for it: "Tenya Iida.Outfit: …".
    for (const line of said.split(/\n+/)) {
        const [, who, worn] = /^\s*([^.:\n]{2,40})\.\s*(?:Outfit|Clothes|Clothing|Wearing)\s*:\s*(.+)$/i.exec(line) ?? [], own = who && holds(who, names) ? looksIn(worn) : [];
        const shown = own.filter(l => CLOTHES.includes(l) || !has || has.includes(l));
        if (shown.length) return shown[0];
    }
    const parts = said.split(/(?<=[.!?…"”*])\s+|\n+/).filter(part => !holds(part, others));
    for (const part of [...parts].reverse()) {
        if (!holds(part, names)) continue;
        const own = looksIn(part.replace(/["“][^"”]*["”]/g, ' '));
        if (own.length === 1) return own[0];
    }
    // "In public they see his heroic form. His thinner body …": both, so the state does not decide.
    const listed = looksIn(wears).filter((l, i, all) => l !== 'thin' || !(all.includes('armor') || /heroic form|muscle form|imposing form/i.test(wears)));
    const special = listed.find(l => (!CLOTHES.includes(l) || l === 'hospital') && (!has || has.includes(l)));
    if (special) return special;
    // What is said aloud, and what a HUD line says of somebody else ("Name.Carrying: …"), is not what they wear.
    const told = parts.filter(part => !/^\s*[^.:\n]{2,40}\.\s*[A-Z][\w ]{2,20}:/.test(part) || holds(part, names)).join('\n').replace(/["“][^"”]*["”]/g, ' ');
    const spoken = looksIn(told).filter(l => CLOTHES.includes(l) && (!listed.length || listed.includes(l))), place = lookOfPlace(location);
    if (spoken.length === 1) return spoken[0];
    // A state tells of its own moment, so the place comes first: nobody sits in class in a hero costume. Training is also done in gym clothes.
    if (place === 'costume' && !listed.includes('costume') && listed.includes('gym')) return 'gym';
    // "Uniform at school, on patrol the hero costume": away from school, where the place says nothing, that is the costume.
    const usual = listed.filter(l => CLOTHES.includes(l));
    return place ?? (usual.includes('costume') ? 'costume' : usual[0]) ?? null;
}

/** The file name (without its type) for a picture of somebody, from a period on or in one state. */
export const fileNameFor = (name, mark) => `${String(name).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()}${mark ? ` [${mark}]` : ''}`;

/** The code in a state's title: "Toga — TG05 - A place in the League" → "TG05". */
export const stateCode = title => /\s[—–-]\s([A-Z]{1,4}\d{1,3}[A-Za-z]{0,5})(?=\s|$)/.exec(String(title ?? ''))?.[1].toUpperCase() ?? null;

/**
 * Sorts the files by whom they show.
 * @param {string[]} files
 * @param {(name: string) => {id: string}|null} whoIs finds a person of the books by any of their names
 */
export function sortPictures(files, whoIs) {
    const people = new Map(), others = new Map(), strangers = [];
    for (const file of files) {
        const pic = readFileName(file);
        if (!pic) continue;
        let id = whoIs(pic.name)?.id;
        if (!id) { Object.assign(pic, readLook(pic.name)); if (pic.look) id = whoIs(pic.name)?.id; }
        const into = id ? people : others, key = id ?? plainName(pic.name);
        if (!id) strangers.push(file);
        into.set(key, [...(into.get(key) ?? []), pic]);
    }
    return { people, others, strangers };
}

/**
 * The picture that fits now: the one of the scene that plays, of the state, of this period, the latest from before it, the
 * plain one. One that is only for later is never shown early.
 */
export function choosePicture(pics, { era, code, scene = null, look = null, lasting = false } = {}) {
    if (!pics?.length) return null;
    if (pics.some(p => p.scenes)) {
        // A great moment has its own face. Of two that fit, the one for fewer scenes is meant.
        const long = s => (s.to[0] - s.from[0]) * 1000 + s.to[1] - s.from[1];
        const moment = pics.filter(p => p.scenes && playsIn(p.scenes, era, scene)).sort((a, b) => long(a.scenes) - long(b.scenes))[0];
        return moment ?? choosePicture(pics.filter(p => !p.scenes), { era, code, look, lasting });
    }
    if (pics.some(p => p.look)) {
        // Pictures with a look give way to one without that is dated later: that one shows a change of the person, not of clothes.
        const own = pics.find(p => code && p.code === code);
        if (own) return own;
        const now = periodNumber(era), years = p => (p?.era ? periodNumber(p.era) : null), of = l => choosePicture(pics.filter(p => p.look === l).map(p => ({ ...p, look: null })), { era });
        let base = choosePicture(pics.filter(p => !p.look), { era });
        if (base?.era && !base.until && now !== null && now >= 0 && years(base) < 0) base = null;
        const fits = p => p && (!base?.era || (p.era && years(p) >= years(base)));
        const order = look ? [look] : [];
        if (!base) order.push(...(LOOKS[look]?.else ?? []), 'costume', 'uniform', 'gym', 'casual');
        for (const l of order) { const pic = of(l); if (fits(pic)) return { ...pic, look: l }; }
        return base;
    }
    const ofState = code && pics.find(p => p.code === code), ofPeriod = era && pics.find(p => p.era === era);
    if (ofState || ofPeriod) return ofState || ofPeriod;
    const now = periodNumber(era), always = pics.find(p => !p.era && !p.code);
    if (now === null) return always ?? null;
    const before = pics.filter(p => p.era && periodNumber(p.era) !== null && periodNumber(p.era) <= now && !/FILM/.test(p.era) && !(p.until && periodNumber(p.until) < now)).sort((a, b) => periodNumber(b.era) - periodNumber(a.era))[0];
    // A look from the years before the story gives way to the plain picture once the story has begun.
    // One that names its last period counts until then, and what happened to a place lasts.
    return before && (now < 0 || periodNumber(before.era) >= 0 || before.until || lasting) ? before : always ?? before ?? null;
}

/** Reads a chosen file and makes it small enough for a card (at most 720 pixels a side); returns base64 and its type. */
async function shrink(file, most = 720) {
    const url = URL.createObjectURL(file);
    try {
        const image = new Image();
        image.src = url;
        // (HEIC from an iPhone, a damaged file: nothing is wrong with SillyTavern then.)
        await image.decode().catch(() => { throw Object.assign(new Error('the browser cannot read this file'), { unread: true }); });
        const scale = Math.min(1, most / Math.max(image.naturalWidth, image.naturalHeight)), canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        const data = canvas.toDataURL('image/webp', 0.88), [, type, base64] = /^data:image\/(\w+);base64,(.*)$/.exec(data);
        return { base64, format: type === 'jpeg' ? 'jpg' : type };
    } finally {
        URL.revokeObjectURL(url);
    }
}

/** The extension Character Library cuts every list of pictures to 500 to spare SillyTavern's gallery; this is how it lets a request have all of them. */
const WHOLE_LIST = { 'X-CL-Bypass-Limit': '1' };

/** The folder itself. `headers` are SillyTavern's for its own server, `most` is the longest side of an added picture. */
export function createPictureFolder({ headers, folder: FOLDER_NAME = FOLDER, most = 720 }) {
    let files = null, reading = null;
    const stamps = new Map(), retried = new Set();
    const post = (path, body, more) => fetch(path, { method: 'POST', headers: { ...headers(), ...more }, body: JSON.stringify(body) });
    async function read() {
        const ask = async path => {
            const response = await post(path, { folder: FOLDER_NAME, sortField: 'name', type: 1 }, WHOLE_LIST);
            if (!response.ok) throw new Error(`the picture folder answered ${response.status}`);
            return response.json();
        };
        let list = await ask('/api/images/list');
        // A round number is most likely a limit somebody else has set: ask once more past it.
        if (Array.isArray(list) && list.length >= 100 && list.length % 100 === 0) {
            const whole = await ask('/api/images/list?whole=1').catch(() => null);
            if (Array.isArray(whole) && whole.length > list.length) list = whole;
        }
        files = Array.isArray(list) ? list.filter(x => typeof x === 'string') : [];
        retried.clear();
        return files;
    }
    return {
        /** The files as last read, or null before the first time. */
        files: () => files,
        read: () => (reading ??= read().finally(() => { reading = null; })),
        urlOf: file => `user/images/${encodeURIComponent(FOLDER_NAME)}/${encodeURIComponent(file)}${stamps.has(file) ? `?v=${stamps.get(file)}` : ''}`,
        /** For a picture that did not load: an address the browser has not tried yet, once; then null. */
        again(file) {
            if (retried.has(file)) return null;
            retried.add(file);
            stamps.set(file, Date.now());
            return this.urlOf(file);
        },
        /** Saves one picture under a name (no type). One of the same name and another type goes, or two would compete. */
        async save(name, file) {
            const { base64, format } = await shrink(file, most), full = `${name}.${format}`;
            const response = await post('/api/images/upload', { image: base64, format, ch_name: FOLDER_NAME, filename: full });
            if (!response.ok) throw new Error(`the picture was not saved (${response.status})`);
            stamps.set(full, Date.now());
            for (const old of files ?? []) if (old !== full && old.replace(TYPES, '').toLowerCase() === name.toLowerCase()) await this.remove(old);
            return full;
        },
        /** Saves a picture as it is, under a name without its type. */
        async put(name, data, format) {
            let text = '';
            for (let i = 0; i < data.length; i += 8192) text += String.fromCharCode(...data.subarray(i, i + 8192));
            const response = await post('/api/images/upload', { image: btoa(text), format, ch_name: FOLDER_NAME, filename: `${name}.${format}` });
            if (!response.ok) throw new Error(`the picture was not saved (${response.status})`);
        },
        async remove(file) {
            const response = await post('/api/images/delete', { path: `user/images/${FOLDER_NAME}/${file}` });
            if (!response.ok && response.status !== 404) throw new Error(`the picture was not removed (${response.status})`);
        },
    };
}
