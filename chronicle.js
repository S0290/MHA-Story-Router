/**
 * What the diary (diary.js) is good for besides reading it from front to back: stars on moments, a search, the history of
 * a person, a period in short, the numbers, and the whole story as a file to keep. Everything comes from what the diary
 * has read in the chat. What the HUD does not say (whose fault it was, what somebody felt) is not guessed at.
 */
import { plainKey as key } from './diary.js';

const clean = text => String(text ?? '').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------------------------------------------------------
// Stars
// ---------------------------------------------------------------------------------------------------------------

const hash = text => { let x = 2166136261; for (const c of text) { x ^= c.codePointAt(0); x = Math.imul(x, 16777619) >>> 0; } return x.toString(36); };
const marks = new WeakMap();
const markOf = m => { if (!marks.has(m)) marks.set(m, hash([m.era, key(m.title), key(m.beat)].join('|'))); return marks.get(m); };

/** The most stars a chat can hold. */
export const STARS_MAX = 500;
/** What a star is saved as: what the moment says, and where it stood. Written anew by a swipe, the moment is another one and has no star. */
export const starOf = m => `${markOf(m)}@${m.at}`;
export const cleanStars = saved => (Array.isArray(saved) ? saved.map(String).filter(s => /^[0-9a-z]+@\d+$/.test(s)).slice(-STARS_MAX) : []);

/** Which moment each star is on. After messages were deleted it is the nearest one that says the same. */
function placed(moments, stars) {
    const by = new Map(), on = new Map();
    for (const m of moments) { const id = markOf(m); by.set(id, [...(by.get(id) ?? []), m]); }
    const taken = new Set();
    for (const star of stars) {
        const [id, at] = star.split('@'), hit = (by.get(id) ?? []).filter(m => !taken.has(m)).sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))[0];
        if (hit) { taken.add(hit); on.set(star, hit); }
    }
    return on;
}
export const starred = (moments, stars) => new Set(stars?.length ? placed(moments, stars).values() : []);
/** The stars after one was put on this moment or taken off it. */
export function toggleStar(moments, stars, moment) {
    const held = [...placed(moments, stars)].find(([, m]) => m === moment)?.[0];
    return held ? stars.filter(s => s !== held) : [...stars, starOf(moment)].slice(-STARS_MAX);
}

// ---------------------------------------------------------------------------------------------------------------
// Turns and search
// ---------------------------------------------------------------------------------------------------------------

/** What a change is remembered by when the player strikes it out (see index.js). */
const struckKey = x => `${x.name}|${x.text}`;

/** What went another way or has changed for good, as the bot noted it: [{at, era, name, text}], every note once; `over` where somebody is as before again. */
export function turnsOf(moments, struck = new Set()) {
    const out = [], told = new Set();
    // An answer without words stands in the player's list as "it did not happen that …" (see characters.js).
    const mute = new Set([...struck].filter(s => s.includes('|it did not happen that')).map(s => s.split('|')[0]));
    for (const m of moments) {
        // "(back to normal)": what was noted of somebody before is over.
        for (const x of m.changed.filter(x => !x.text)) {
            const name = key(x.name), of = out.filter(o => key(o.name) === name);
            if (!of.length || of.at(-1).over) continue;
            for (const o of of) told.delete(key(`${o.name} ${o.text}`));
            out.push({ at: m.at, era: m.era, name: clean(x.name), text: 'back to normal', over: true });
        }
        const notes = [...m.changed.filter(x => x.text && !struck.has(struckKey(x))), ...m.happened.filter(x => !x.yes && (x.text ? !struck.has(struckKey(x)) : !mute.has(x.name))).map(x => ({ name: x.name, text: x.text || 'it went another way than in canon' }))];
        for (const { name, text } of notes) {
            const id = key(`${name} ${text}`);
            if (told.has(id)) continue;
            told.add(id);
            out.push({ at: m.at, era: m.era, name: clean(name), text: clean(text) });
        }
    }
    return out;
}

/** "U.A.", "U.S.J." and "1-A" the way they are typed into a search: "UA", "USJ", "1A". */
const typed = text => String(text ?? '').replace(/(?<![\p{L}.])(?:\p{L}\.\s?){2,}/gu, m => `${m.replace(/[.\s]/g, '')} `).replace(/(?<!\d)([1-3])[- ]([A-K])(?!\p{L})/giu, '$1$2');
const RE_UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
/**
 * The moments in which every word is found: in what happened, the place, who was there, what changed, the period.
 * "Two words" in quotation marks belong together.
 * @param {(m: object) => string} [more] Further words for a moment, such as the period's name and other names of the people
 */
export function findMoments(moments, query, more = () => '') {
    const terms = [...String(query ?? '').matchAll(/["“]([^"”]+)["”]|(\S+)/g)].map(m => [...new Set([key(m[1] ?? m[2]), key(typed(m[1] ?? m[2]))])].filter(Boolean)).filter(x => x.length);
    if (!terms.length) return [];
    return moments.filter(m => {
        const notes = [...m.changed, ...m.happened].flatMap(x => [x.name, x.text]);
        const raw = [m.era, m.title, m.beat, m.place, m.region, m.spot, m.condition, m.time, ...m.cast, ...notes, more(m)].filter(Boolean).join(' / '), text = ` ${key(raw)} ${key(typed(raw))} `;
        // Words are found by their beginning; in a script that sets no spaces, anywhere.
        return terms.every(ways => ways.some(t => text.includes(RE_UNSPACED.test(t) ? t : ` ${t}`)));
    });
}

// ---------------------------------------------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------------------------------------------

/**
 * Everybody who was in a scene, whoever was there most first.
 * @param {object[]} moments
 * @param {(name: string) => {id: string, label: string}|null} who The person of the books by any of their names
 * @param {(name: string) => boolean} me Whether this is the player
 * @returns {{id: string, label: string, known: boolean, moments: object[], eras: {era: string, moments: object[]}[], notes: object[]}[]}
 */
export function peopleMet(moments, who = () => null, me = () => false, struck = new Set()) {
    const found = new Map(), ids = new Map();
    const personOf = name => {
        const k = key(name);
        if (!ids.has(k)) { const p = me(name) ? null : who(name); ids.set(k, !k || me(name) || (p && me(p.label)) ? null : { id: p?.id ?? `own:${k}`, label: p?.label ?? clean(name), known: !!p }); }
        return ids.get(k);
    };
    for (const m of moments) {
        const here = new Set();
        for (const name of m.cast) {
            const p = personOf(name);
            if (!p || here.has(p.id)) continue;
            here.add(p.id);
            if (!found.has(p.id)) found.set(p.id, { ...p, called: new Map(), moments: [], eras: [], notes: [] });
            const one = found.get(p.id);
            one.called.set(name, (one.called.get(name) ?? 0) + 1);
            one.moments.push(m);
            const stay = one.eras.find(e => e.era === m.era);
            if (stay) stay.moments.push(m); else one.eras.push({ era: m.era, moments: [m] });
        }
    }
    for (const note of turnsOf(moments, struck)) { const p = personOf(note.name); if (p) found.get(p.id)?.notes.push(note); }
    // By the name this chat gives them, not by the one in the books: that may be one nobody here knows yet.
    for (const p of found.values()) { p.label = clean([...p.called].sort((a, b) => b[1] - a[1])[0][0]); delete p.called; }
    return [...found.values()].sort((a, b) => b.known - a.known || b.moments.length - a.moments.length);
}

// ---------------------------------------------------------------------------------------------------------------
// A period in short, and the numbers
// ---------------------------------------------------------------------------------------------------------------

const often = names => { const n = new Map(); for (const [id, label] of names) n.set(id, { label: n.get(id)?.label ?? label, times: (n.get(id)?.times ?? 0) + 1 }); return [...n.values()].sort((a, b) => b.times - a.times); };
const placesOf = moments => often(moments.filter(m => m.place).map(m => [key(m.place), m.place]));

/** What one period came to: its places, its people, what changed, and the moments with a star. */
export function glanceOf(moments, { who, me, struck, stars = new Set() } = {}) {
    return { moments: moments.length, places: placesOf(moments), people: peopleMet(moments, who, me, struck), turns: turnsOf(moments, struck), stars: moments.filter(m => stars.has(m)) };
}

/** Counts of what the diary knows for certain. `canon` is null in a chat whose bot does not name its scenes. */
export function numbersOf(moments, { who, me, struck, stars = new Set() } = {}) {
    const people = peopleMet(moments, who, me, struck), marks = moments.some(m => m.code), eras = [];
    for (const m of moments) { const last = eras.find(e => e.era === m.era); if (last) last.times++; else eras.push({ era: m.era, times: 1 }); }
    return {
        moments: moments.length, eras, places: placesOf(moments), people: people.filter(p => p.known), others: people.filter(p => !p.known).length,
        turns: turnsOf(moments, struck).length, stars: moments.filter(m => stars.has(m)).length, canon: marks ? moments.filter(m => m.code).length : null,
    };
}

// ---------------------------------------------------------------------------------------------------------------
// The story as a file
// ---------------------------------------------------------------------------------------------------------------

const html = text => clean(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[c]);
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

const BOOK_STYLE = `*{box-sizing:border-box}body{margin:0;background:#e9e2d2;color:#1d1a16;font:17px/1.6 Georgia,'Times New Roman',serif}main{max-width:860px;margin:0 auto;padding:28px 20px 60px}
h1,h2,h3{font-family:'MHA Bangers',Impact,'Arial Narrow',sans-serif;font-weight:400;letter-spacing:.04em;line-height:1.15;margin:0}h1{font-size:3.2em;text-align:center}h2{font-size:2em}h3{font-size:1.45em}
.top{text-align:center;padding:30px 0 26px;border-bottom:5px double #1d1a16}.dim{color:#5b5348;font-size:.92em}.top p{margin:6px 0 0}nav{margin:22px 0;padding:14px 18px;background:#f8f3e7;border:3px solid #1d1a16;border-radius:10px}nav ol{margin:6px 0 0;padding-left:24px}a{color:#8a1c1c}
.period{margin-top:44px}.period>header{padding:12px 18px;background:#1d1a16;color:#f8f3e7;border-radius:10px 10px 0 0}.period>header .dim{color:#d9cfba}.short{padding:14px 18px;background:#f8f3e7;border:3px solid #1d1a16;border-top:0;border-radius:0 0 10px 10px}.short p{margin:4px 0}
.stay{margin-top:26px}.pic{display:block;width:100%;aspect-ratio:16/9;background-size:cover;background-position:50% 30%;border:3px solid #1d1a16;border-radius:10px;margin:0 0 12px}.faces{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0;padding:0;list-style:none;font-size:.85em}
.faces li{display:flex;align-items:center;gap:6px}.face{width:44px;height:44px;border:2px solid #1d1a16;border-radius:50%;background-size:cover;background-position:50% 12%}.stay ol{margin:10px 0 0;padding:0;list-style:none}.stay ol>li{padding:7px 0 7px 14px;border-left:3px solid #cfc4ab}
.stay ol>li.star{border-left-color:#c8912a;background:#fbf0d4}.star b{color:#8a5f0f}.turn{margin:8px 0;padding:6px 12px;border-left:5px solid #a32626;background:#f8f3e7}
@media print{body{background:#fff}main{max-width:none;padding:0}.period{break-before:page}.stay ol>li,.pic,.turn{break-inside:avoid}nav a{color:inherit;text-decoration:none}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}}
@media(max-width:560px){body{font-size:16px}h1{font-size:2.3em}main{padding:16px 12px 40px}}`;

/**
 * One HTML file with nothing outside it.
 * @param {{title: string, about: string, periods: {era: string, name: string, glance: object, chapters: {place: string, region: string, times: string[], pic: string|null,
 *   people: {label: string, pic: string|null}[], moments: object[], turns: object[]}[]}[], stars: Set<object>, whole: boolean, pictures: Map<string, string>, font?: string}} book
 *   `pictures`: what each picture's name stands for, as data; `whole`: every moment, or only the first, the last and those with a star
 */
export function bookHtml({ title, about, periods, stars = new Set(), whole = true, pictures = new Map(), font = '' }) {
    // Every picture is in the file once, however often it is shown.
    const used = new Map(), classOf = pic => { if (!pic || !pictures.has(pic)) return ''; if (!used.has(pic)) used.set(pic, `p${used.size}`); return used.get(pic); };
    const body = [];
    for (const [i, p] of periods.entries()) {
        const g = p.glance, line = (name, list) => (list.length ? `<p><b>${name}:</b> ${list.map(html).join(', ')}</p>` : '');
        body.push(`<section class="period" id="t${i}"><header><h2>${html(p.name)}</h2><span class="dim">${html(p.era)} · ${plural(g.moments, 'moment')}</span></header><div class="short">`,
            line('Places', g.places.slice(0, 8).map(x => x.label)), line('With', g.people.filter(x => x.known).slice(0, 12).map(x => x.label)), '</div>');
        for (const c of p.chapters) {
            const beats = c.moments.filter(m => m.beat), shown = whole ? beats : beats.filter((m, n) => n === 0 || n === beats.length - 1 || stars.has(m)), pic = classOf(c.pic);
            if (!shown.length && !c.turns.length) continue;
            body.push('<article class="stay">', pic ? `<span class="pic ${pic}"></span>` : '', `<h3>${html(c.place || 'Somewhere')}</h3>`, c.region || c.times.length ? `<span class="dim">${html([c.region, c.times.join(' to ')].filter(Boolean).join(' · '))}</span>` : '',
                c.people.length ? `<ul class="faces">${c.people.slice(0, 10).map(x => { const f = classOf(x.pic); return `<li>${f ? `<span class="face ${f}"></span>` : ''}${html(x.label)}</li>`; }).join('')}</ul>` : '',
                shown.length ? `<ol>${shown.map(m => `<li${stars.has(m) ? ' class="star"' : ''}>${stars.has(m) ? '<b>★</b> ' : ''}${html(m.beat)}${m.condition ? ` <span class="dim">(${html(m.condition)})</span>` : ''}</li>`).join('')}</ol>` : '',
                ...c.turns.map(t => `<p class="turn"><b>${html(t.name)}:</b> ${html(t.text)}</p>`), '</article>');
        }
        body.push('</section>');
    }
    const images = [...used].map(([pic, name]) => `.${name}{background-image:url("${pictures.get(pic)}")}`).join('\n');
    return `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${html(title)}</title><style>${font ? `@font-face{font-family:'MHA Bangers';src:url("${font}")}` : ''}${BOOK_STYLE}\n${images}</style></head><body><main>`
        + `<header class="top"><h1>${html(title)}</h1><p class="dim">${html(about)}</p></header>`
        + (periods.length > 1 ? `<nav><b>Contents</b><ol>${periods.map((p, i) => `<li><a href="#t${i}">${html(p.name)}</a> <span class="dim">${plural(p.glance.moments, 'moment')}</span></li>`).join('')}</ol></nav>` : '')
        + `${body.filter(Boolean).join('\n')}</main></body></html>`;
}
