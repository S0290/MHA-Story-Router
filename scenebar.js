/**
 * The scene bar: one line above the chat with the place, the time and the faces of those who are there. Pressing it opens
 * the notebook. It is drawn from what the extension knows anyway and costs no tokens.
 */

const el = (tag, name, ...children) => { const x = document.createElement(tag); if (name) x.className = name; x.append(...children.filter(Boolean)); return x; };
/** The most faces side by side, and on a narrow screen (see the style sheet). */
const FACES = 7, FEW = 3;

/** A picture that asks for its file a second time before it gives up. */
function picture(pic, gone) {
    const image = el('img');
    image.alt = '';
    image.decoding = 'async';
    image.onerror = () => { const url = pic.again?.(); if (url) setTimeout(() => { image.src = url; }, 400); else gone?.(image); };
    image.src = pic.url;
    return image;
}

/** "Musutafu → U.A. High School → Classroom 1-A" → the last two steps: the bar is one line. */
export const shortPlace = location => String(location ?? '').replace(/\*+/g, '').split(/\s*(?:→|->|>|»)\s*/).map(x => x.trim()).filter(Boolean).slice(-2).join(' → ');
export const initialsOf = name => String(name ?? '').replace(/\([^)]*\)/g, '').split(/[\s-]+/).filter(w => /^\p{L}/u.test(w)).map(w => w[0].toUpperCase()).slice(0, 2).join('') || '?';

/**
 * @param {{now: () => {title: string, place: string, time: string, pic: object|null, people: {name: string, pic: object|null}[]}|null, open: () => void, off: () => void}} api
 *   `now` gives null when there is nothing to show
 */
export function createSceneBar(api) {
    let drawn = '';
    /** The chat keeps its end in sight when the bar takes a line from it. */
    const change = act => { const chat = document.getElementById('chat'), end = chat && chat.scrollHeight - chat.scrollTop - chat.clientHeight < 40; act(); if (end) chat.scrollTop = chat.scrollHeight; };
    const gone = () => { drawn = ''; const old = document.getElementById('mha_scene_bar'); if (old) change(() => old.remove()); };

    function draw(x) {
        const go = el('button', 'mha-bar-go'), off = el('button', 'mha-bar-off', el('i', 'fa-solid fa-xmark')), words = el('span', 'mha-bar-words'), faces = el('span', 'mha-bar-faces');
        go.type = off.type = 'button';
        off.title = 'Hide this bar';
        off.setAttribute('aria-label', 'Hide the scene bar');
        go.title = 'Open the Hero notebook';
        go.setAttribute('aria-label', `${[x.title, x.place, x.time].filter(Boolean).join(', ')}${x.people.length ? `. Here: ${x.people.map(p => p.name).join(', ')}` : ''}. Open the Hero notebook`);
        const [first, second] = x.place ? [x.place, [x.title, x.time].filter(Boolean).join(' · ')] : [x.title, x.time];
        const line = (tag, text) => { const s = el(tag); s.textContent = text; return s; };
        const top = line('b', first), cut = first.lastIndexOf(' → ');
        // On a narrow screen only the innermost place is shown.
        if (cut > 0) { const outer = line('span', first.slice(0, cut + 3)); outer.className = 'mha-bar-outer'; top.replaceChildren(outer, first.slice(cut + 3)); }
        words.append(top, line('span', second));
        for (const p of x.people.slice(0, FACES)) {
            const face = el('span', 'mha-bar-face'), blank = () => line('span', initialsOf(p.name));
            face.title = p.name;
            face.append(p.pic ? picture(p.pic, image => image.replaceWith(blank())) : blank());
            faces.append(face);
        }
        for (const [most, name] of [[FACES, 'mha-bar-more'], [FEW, 'mha-bar-few']]) if (x.people.length > most) { const more = line('span', `+${x.people.length - most}`); more.className = name; more.title = x.people.slice(most).map(p => p.name).join(', '); faces.append(more); }
        const back = x.pic && el('span', 'mha-bar-pic', picture(x.pic, image => image.remove()));
        go.append(...[back, words, faces].filter(Boolean));
        go.addEventListener('click', api.open);
        off.addEventListener('click', api.off);
        const bar = el('div', 'mha-scene-bar', go, off);
        bar.id = 'mha_scene_bar';
        return bar;
    }

    function refresh() {
        const chat = document.getElementById('chat'), x = chat && api.now();
        if (!x) return gone();
        const mark = JSON.stringify([x.title, x.place, x.time, x.pic?.url, x.people.map(p => [p.name, p.pic?.url])]), old = document.getElementById('mha_scene_bar');
        if (old && mark === drawn) return;
        drawn = mark;
        const bar = draw(x);
        if (old) old.replaceWith(bar); else change(() => chat.before(bar));
    }
    return { refresh };
}
