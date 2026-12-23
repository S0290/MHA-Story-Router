/**
 * MHA - Helper Bot Extension — the other fronts of a battle.
 *
 * Pure logic with no SillyTavern, DOM or network dependencies, so it can be unit-tested in Node.
 *
 * When an event splits into fronts that run at the same time (U.S.J., Deika, the war at Gunga and Jaku), the story
 * book plays the front the player is on, and the others would wait for the player. The story book holds a
 * timetable for each such event: entries with `extensions.mha_story.kind === 'timetable'`, switched off so that
 * SillyTavern never loads them, whose `extensions.mha_story.timetable` lines the fronts up step by step:
 *
 *   { id, era, title, pace: 'battle'|'days', ends: ['10', '09.07'],
 *     fronts: [{ id, label, people: [names] }],
 *     steps: [{ label, at: { front: ['03.01'] }, now: { front: 'line' }, far: { front: 'line' } }] }
 *
 * The step the event is at comes from the scene codes the bot names in its routing comments: the furthest step
 * whose scenes it has named. A battle also moves one step on by itself every few replies in which it did not move,
 * so that the world goes on while the player stays in one place or leaves the book's scenes, but never more than a
 * few steps past the furthest step named: a long talk cannot run the battle to its end. It never goes back.
 * Each reply, the bot is sent the lines of the current step for every front that the player is not on.
 */
import { normalizeEra } from './core.js';
import { normalizeName } from './characters.js';
import { applyEdits } from './whatif.js';

export const FRONTS_DEFAULTS = Object.freeze({
    // Send the bot what is happening on the other fronts of a battle at this moment.
    otherFronts: true,
    // In a battle, how many replies in a row without the event moving before it moves one step on by itself.
    frontsEvery: 3,
    // How many steps at most a battle moves on by itself past the furthest step whose scenes the bot has named. There
    // it waits for the story. 0: it never moves by itself.
    frontsAhead: 2,
});

const RE_CODE = /^\d\d\.\d\d$/;
const asText = v => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');

/**
 * Reads the timetables of a story book.
 * @param {{uid: number, meta: any}[]} entries The book's entries whose `extensions.mha_story.kind` is 'timetable'
 * @returns {Map<string, any[]>} The timetables of each period, in book order
 */
export function readTimetables(entries) {
    const byEra = new Map();
    for (const e of entries ?? []) {
        const t = e?.meta?.timetable;
        if (!t || typeof t !== 'object') continue;
        const era = normalizeEra(t.era);
        if (!era || !Array.isArray(t.fronts) || !Array.isArray(t.steps)) continue;
        const fronts = t.fronts
            .filter(f => f && asText(f.id) && asText(f.label))
            .map(f => ({ id: asText(f.id), label: asText(f.label), people: new Set((Array.isArray(f.people) ? f.people : []).map(normalizeName).filter(Boolean)) }));
        const known = new Set(fronts.map(f => f.id));
        const codeStep = new Map();
        const steps = t.steps.filter(s => s && typeof s === 'object').map((s, i) => {
            for (const [front, codes] of Object.entries(s.at ?? {})) {
                if (!known.has(front) || !Array.isArray(codes)) continue;
                for (const code of codes) if (RE_CODE.test(code) && !codeStep.has(code)) codeStep.set(code, { step: i, front });
            }
            const lines = field => Object.fromEntries(Object.entries(s[field] ?? {}).map(([k, v]) => [k, asText(v)]).filter(([k, v]) => known.has(k) && v));
            return { label: asText(s.label), now: lines('now'), far: lines('far') };
        });
        if (fronts.length < 2 || steps.length < 1 || !codeStep.size) continue;
        const arc = {
            uid: e.uid,
            id: asText(t.id) || String(e.uid),
            era,
            title: asText(t.title) || 'An event on several fronts',
            pace: t.pace === 'days' ? 'days' : 'battle',
            // Where the event is over: a whole chapter ("10"), or a scene and the rest of its chapter ("09.07").
            ends: (Array.isArray(t.ends) ? t.ends : []).map(x => /^(\d{1,2})(?:\.(\d{1,2}))?$/.exec(String(x).trim())).filter(Boolean)
                .map(m => ({ chapter: Number(m[1]), from: m[2] === undefined ? 0 : Number(m[2]) })),
            fronts,
            steps,
            codeStep,
            // What a what-if changes in these lines (see whatif.js).
            edits: Array.isArray(e.meta.edits) ? e.meta.edits : null,
        };
        if (!byEra.has(era)) byEra.set(era, []);
        byEra.get(era).push(arc);
    }
    return byEra;
}

/**
 * Where one event stands, read from every reply of the bot.
 * @param {ReturnType<typeof readTimetables> extends Map<any, (infer A)[]> ? A : any} arc
 * @param {{era: string|null, code: string|null}[]} trail Every reply of the bot, oldest first (see sceneTrail in core.js)
 * @param {number} every Replies without movement after which a battle moves one step on by itself; 0 for never
 * @param {number} [ahead] How many steps at most it moves by itself past the furthest step whose scenes were named
 * @returns {{step: number, ended: boolean, front: string|null, last: number, moved: number, held: boolean}|null} null
 *   while the bot has named none of the event's scenes. `front` is the front of the last of its scenes the bot
 *   named, `last` the reply that named it, `moved` how many steps the event has moved by itself since a scene was
 *   last named, `held` whether it is waiting for the story because it has gone as far ahead as it may
 */
export function arcProgress(arc, trail, every, ahead = FRONTS_DEFAULTS.frontsAhead) {
    let step = -1, ticks = 0, started = false, ended = false, front = null, last = -1, moved = 0, named = -1;
    const limit = Math.max(0, Math.round(Number(ahead)) || 0);
    const moves = () => started && !ended && arc.pace === 'battle' && every > 0 && limit > 0;
    const tick = () => {
        if (!moves()) return;
        if (++ticks < every) return;
        ticks = 0;
        if (step < arc.steps.length - 1 && step < named + limit) { step++; moved++; }
    };
    (trail ?? []).forEach((r, i) => {
        // A reply in another period (a film, a flashback period) leaves this event's clock alone.
        if (r.era && r.era !== arc.era) return;
        const hit = r.code ? arc.codeStep.get(r.code) : null;
        if (hit) {
            started = true;
            ended = false;
            front = hit.front;
            last = i;
            moved = 0;
            named = Math.max(named, hit.step);
            if (hit.step > step) {
                step = hit.step;
                ticks = 0;
            } else {
                tick();
            }
            return;
        }
        // A scene from the event's aftermath: it is over.
        const [chapter, scene] = (r.code ?? '').split('.').map(Number);
        if (started && r.code && arc.ends.some(x => x.chapter === chapter && scene >= x.from)) {
            ended = true;
            return;
        }
        tick();
    });
    const held = moves() && step < arc.steps.length - 1 && step >= named + limit;
    return started ? { step, ended, front, last, moved, held } : null;
}

/**
 * What is happening on the other fronts at this moment.
 * @param {Map<string, any[]>|null} timetables From readTimetables
 * @param {{era: string|null, code: string|null}[]} trail Every reply of the bot, oldest first
 * @param {string|null} era The current period
 * @param {Set<string>} present Every normalised name of everyone in the current scene
 * @param {{frontsEvery?: number, frontsAhead?: number}} cfg
 * @param {Set<string>} [on] The what-ifs that hold in this story (see whatif.js)
 * @returns {{arc: string, uid: number, title: string, pace: string, step: number, steps: number, label: string, moved: number, held: boolean,
 *   here: string[], shown: string[], text: string}|null} null when no event of the period is under way. `here` are the
 *   labels of the fronts left out because the player is on them, `shown` those sent, `text` the note ('' when
 *   every front with a line is one the player is on)
 */
export function frontsNow(timetables, trail, era, present, cfg = FRONTS_DEFAULTS, on = new Set()) {
    const arcs = era ? timetables?.get(era) : null;
    if (!arcs?.length) return null;
    const every = Math.max(0, Math.round(Number(cfg.frontsEvery ?? FRONTS_DEFAULTS.frontsEvery)) || 0);
    const ahead = Math.max(0, Math.round(Number(cfg.frontsAhead ?? FRONTS_DEFAULTS.frontsAhead)) || 0);
    // Of the events under way, the one whose scenes the bot named last.
    let best = null;
    for (const arc of arcs) {
        const progress = arcProgress(arc, trail, every, ahead);
        if (progress && !progress.ended && (!best || progress.last > best.progress.last)) best = { arc, progress };
    }
    if (!best) return null;
    const { arc, progress } = best;
    const step = arc.steps[progress.step];
    // The player is on the front of the scene the bot last named, and on any front whose people are in the scene.
    const here = new Set(progress.front ? [progress.front] : []);
    for (const f of arc.fronts) if ([...f.people].some(n => present?.has(n))) here.add(f.id);
    const labelOf = f => applyEdits(f.label, arc.edits, on);
    const lines = [];
    const far = [];
    for (const f of arc.fronts) {
        if (here.has(f.id)) continue;
        const now = applyEdits(step.now[f.id] ?? '', arc.edits, on), seen = applyEdits(step.far[f.id] ?? '', arc.edits, on);
        if (now) lines.push(`- ${labelOf(f)}: ${now}`);
        if (seen) far.push(seen);
    }
    const shown = arc.fronts.filter(f => !here.has(f.id) && step.now[f.id]).map(labelOf);
    const title = applyEdits(arc.title, arc.edits, on);
    const text = lines.length ? formatFronts(title, lines, far) : '';
    return {
        arc: arc.id, uid: arc.uid, title, pace: arc.pace,
        step: progress.step, steps: arc.steps.length, label: step.label, moved: progress.moved, held: progress.held,
        here: arc.fronts.filter(f => here.has(f.id)).map(labelOf), shown, text,
    };
}

/** The note itself. */
export function formatFronts(title, lines, far) {
    return [
        `[Elsewhere right now: ${title}. What is happening at this moment on the fronts the current scene is not on. Background for the narrator: nobody in the current scene knows any of it unless they can see or hear it from where they are, or word reaches them. Where the story has already changed what happened to these people, where they are or whether they came at all, the story wins.]`,
        ...lines,
        ...(far.length ? [`Seen or heard from a distance: ${far.join(' ')}`] : []),
    ].join('\n');
}
