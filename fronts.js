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
 * few steps past the furthest step named: a long talk cannot run the battle to its end.
 * The story's own clock counts as well. When the HUD jumps from 14:26 to 17:45, or the player writes "LATER", the event has
 * gone on by as much of its length (`lasts`, in minutes) as has passed, and is over once all of it has. A scene the bot
 * names after that is better knowledge and puts the event where that scene is; otherwise it never goes back.
 * A story that goes its own way names no scenes ("Scene=none") and moves through the event all the same: the tower falls
 * although nobody has played what comes before. So the scene menu gives the bot the stages of the event, and the bot writes
 * the one its reply has reached into the routing comment ("Scene=none; Stage=18"), or that the event is over.
 * Each reply, the bot is sent the lines of the current step for every front that the player is not on.
 *
 * On the player's own front the book's scenes bring people in one after another. A story that skips those scenes would wait
 * for them in vain, so a battle's timetable also says who is near enough to come, from where and why:
 *
 *   help: [{ who, names: [every name], to: [fronts], from: step, until: step, line }]      steps count from 1
 *
 * Those of them who are not in the scene are sent as well, with the reminder that nobody waits for a cue.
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
/** How long an event lasts when its timetable does not say, and the least that counts as time passing in it: minutes. */
const LASTS = Object.freeze({ battle: 120, days: 4320 }), PASSES = Object.freeze({ battle: 30, days: 240 });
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
            lasts: Number(t.lasts) > 0 ? Number(t.lasts) : LASTS[t.pace === 'days' ? 'days' : 'battle'],
            // Where the event is over: a whole chapter ("10"), or a scene and the rest of its chapter ("09.07").
            ends: (Array.isArray(t.ends) ? t.ends : []).map(x => /^(\d{1,2})(?:\.(\d{1,2}))?$/.exec(String(x).trim())).filter(Boolean)
                .map(m => ({ chapter: Number(m[1]), from: m[2] === undefined ? 0 : Number(m[2]) })),
            fronts,
            steps,
            // Who is near enough to come to which front, and during which steps, likeliest first.
            help: (Array.isArray(t.help) ? t.help : []).filter(h => h && asText(h.who) && asText(h.line)).map(h => ({
                who: asText(h.who), line: asText(h.line), members: membersOf(asText(h.who)), names: new Set([h.who, ...(Array.isArray(h.names) ? h.names : [])].map(normalizeName).filter(Boolean)),
                to: new Set(Array.isArray(h.to) ? h.to : []), from: (Number(h.from) || 1) - 1, until: (Number(h.until) || steps.length) - 1,
            })),
            codeStep,
            // What a what-if changes in these lines (see whatif.js).
            edits: Array.isArray(e.meta.edits) ? e.meta.edits : null,
        };
        if (!byEra.has(era)) byEra.set(era, []);
        byEra.get(era).push(arc);
    }
    // The scenes of the other events of the period: once one of them is named, what the bot says of the stage is about that event.
    for (const arcs of byEra.values()) for (const arc of arcs) arc.rivals = new Set(arcs.filter(x => x !== arc).flatMap(x => [...x.codeStep.keys()]).filter(code => !arc.codeStep.has(code)));
    return byEra;
}

/**
 * Where one event stands, read from every reply of the bot.
 * @param {ReturnType<typeof readTimetables> extends Map<any, (infer A)[]> ? A : any} arc
 * @param {{era: string|null, code: string|null, stage?: number|'over'|null, paused?: boolean}[]} trail Every reply of the bot, oldest first (see sceneTrail in core.js)
 * @param {number} every Replies without movement after which a battle moves one step on by itself; 0 for never
 * @param {number} [ahead] How many steps at most it moves by itself past the furthest step whose scenes were named
 * @returns {{step: number, ended: boolean, over: boolean, said: boolean, told: boolean, code: string|null, passed: number, from: number, front: string|null, frontAt: number, last: number, moved: number, held: boolean}|null} null
 *   while the bot has named none of the event's scenes. `front` is the front of the last of its scenes the bot
 *   named, `last` the reply that named it, `moved` how many steps the event has moved by itself since a scene was
 *   last named, `held` whether it is waiting for the story because it has gone as far ahead as it may, `passed` the minutes
 *   by which the story's clock has moved it on since then, `from` the step it did so from, `over` whether it has ended by that clock
 *   or, with `said`, by the bot's word, `told` whether the bot has said which stage it is at, `code` the scene named last, `frontAt` the reply that named it
 */
export function arcProgress(arc, trail, every, ahead = FRONTS_DEFAULTS.frontsAhead) {
    let step = -1, ticks = 0, started = false, ended = false, front = null, last = -1, moved = 0, named = -1;
    // Where the clock has brought it: from which step, how many minutes on, and the furthest step known one way or the other.
    let from = -1, passed = 0, over = false, known = -1, code = null;
    // What the bot says of the stage, and whether that is about this event.
    let told = -1, back = 0, mine = false, said = false, frontAt = -1;
    const final = arc.steps.length - 1;
    const limit = Math.max(0, Math.round(Number(ahead)) || 0);
    const moves = () => started && !ended && arc.pace === 'battle' && every > 0 && limit > 0;
    // What is said beside the story takes no time in it.
    const tick = paused => {
        if (paused || !moves()) return;
        if (++ticks < every) return;
        ticks = 0;
        if (step < arc.steps.length - 1 && step < known + limit) { step++; moved++; }
    };
    const pass = minutes => {
        if (over && minutes > 0) passed += minutes;
        if (over) return true;
        if (!started || ended || !(minutes >= PASSES[arc.pace])) return false;
        passed += minutes;
        const to = from + Math.round(passed / arc.lasts * arc.steps.length);
        if (to >= arc.steps.length) {
            step = arc.steps.length - 1;
            ended = over = true;
        } else if (to > step) {
            step = known = to;
            ticks = moved = 0;
        }
        return true;
    };
    /** The bot says how far the event has got. @returns {boolean} whether that is news */
    const hear = (stage, i) => {
        if (stage === 'over') {
            if (over) return false;
            ended = over = said = true;
            passed = 0;
            last = i;
            return true;
        }
        const at = Math.min(final, Math.max(0, stage - 1));
        // The same stage once more says nothing new.
        if (at >= known) back = 0;
        if (at === told || (ended && !over)) return false;
        // Back to an earlier stage only when three replies in a row say one (a scene named by mistake lies far ahead), or when
        // it was merely the clock that had gone further. Small models lose their place in a long event now and then.
        if (at < known && !passed && !over && ++back < BACK) return false;
        named = Math.min(named, at);
        if (at !== known) ticks = moved = 0;
        step = at === known ? Math.max(step, at) : at;
        told = known = from = at;
        passed = 0;
        ended = over = said = false;
        back = 0;
        last = i;
        return true;
    };
    (trail ?? []).forEach((r, i) => {
        // A reply in another period (a film, a flashback period) leaves this event's clock alone.
        if (r.era && r.era !== arc.era) return;
        const hit = r.code ? arc.codeStep.get(r.code) : null;
        if (r.code) mine = hit ? true : mine && !arc.rivals?.has(r.code);
        // The scene that was named before, named again: nothing new about where the event stands, so its clock goes on.
        if (hit && r.code === code && (passed || told >= 0 || r.gap >= PASSES[arc.pace])) {
            frontAt = i;
            last = i;
            if (!pass(r.gap)) tick(r.paused);
            return;
        }
        if (hit) {
            code = r.code;
            started = true;
            ended = false;
            front = hit.front;
            last = frontAt = i;
            moved = 0;
            named = Math.max(named, hit.step);
            // The clock's reckoning gives way to a scene that is really played.
            if (passed || told >= 0) step = named;
            passed = 0;
            told = -1;
            back = 0;
            over = said = false;
            from = known = named;
            if (hit.step > step) {
                step = hit.step;
                ticks = 0;
            } else {
                tick(r.paused);
            }
            return;
        }
        // A scene from the event's aftermath: it is over.
        const [chapter, scene] = (r.code ?? '').split('.').map(Number);
        if (started && r.code && arc.ends.some(x => x.chapter === chapter && scene >= x.from)) {
            ended = true;
            over = said = false;
            code = null;
            return;
        }
        if (started && mine && !r.paused && r.stage && hear(r.stage, i)) return;
        if (!pass(r.gap)) tick(r.paused);
    });
    // What the player's newest message lets pass, before the bot has answered it.
    pass(trail?.pending);
    const held = moves() && step < arc.steps.length - 1 && step >= known + limit;
    return started ? { step, ended, over, said, told: told >= 0, code, passed, from, front, frontAt, last, moved, held } : null;
}

/** After how many replies the front of the scene named last is left when nobody of any front is there to tell. */
const FRONT_LEFT = 3;
/** So many replies in a row have to say an earlier stage before the event goes back to it. */
const BACK = 3;
/**
 * The fronts the player is on: those whose people are in the scene, and that of the scene the bot named last until the story has
 * left it. It has when a later reply has people of another front there and none of its own.
 */
function frontsHere(arc, progress, trail, present) {
    const here = new Set(arc.fronts.filter(f => [...f.people].some(n => present?.has(n))).map(f => f.id));
    const since = (trail ?? []).slice(progress.frontAt + 1).filter(r => !r.paused && (!r.era || r.era === arc.era)).length;
    if (progress.front && !(since >= FRONT_LEFT || (since > 0 && here.size))) here.add(progress.front);
    return here;
}
/** Of the events under way, the one whose scenes the bot named last. */
const latest = list => list.reduce((best, x) => (!best || x.progress.last > best.progress.last ? x : best), null);

/**
 * The event under way. When the bot has said of one that it is over in this story, then those whose scenes it named before are
 * past as well, until it names a scene of theirs again.
 */
const underWay = events => {
    const said = latest(events.filter(x => x.progress.said))?.progress.last ?? -1;
    return latest(events.filter(x => !x.progress.ended && x.progress.last >= said));
};

/** So many steps past the one the event is at are near: further on, the menu says that the story has to get there first. */
const NEAR = 3;
/** An event with fewer steps than this needs no asking. */
const ASK_FROM = 3;
/**
 * The event under way for the scene menu: which of its scenes come next where the player is, and what to ask the bot.
 * @returns {{step: number, near: number, all: Map<string, number>, next: string[], ask: string[]}|null} `all` has the step of every scene
 *   of the event, `next` the scenes from the present step on, those of the fronts the player is on; `ask` are lines for the menu
 */
export function battleNow(timetables, trail, era, present, cfg = FRONTS_DEFAULTS, on = new Set()) {
    const best = underWay(eventsNow(timetables, trail, era, cfg, on));
    if (!best) return null;
    const { arc, progress } = best, here = frontsHere(arc, progress, trail, present), codes = [...arc.codeStep], at = codes.findIndex(([code]) => code === progress.code);
    // What is still to come: from the stage that is known, and not from where the event has merely gone by itself. On the front of the
    // scene named last it is what follows that scene, until the bot says that the event is further on.
    const start = progress.passed ? progress.step : progress.from;
    const scenes = codes.filter(([, x], i) => (x.front === progress.front && !progress.told && at >= 0 ? i > at : x.step >= start)), mine = scenes.filter(([, x]) => here.has(x.front));
    return {
        step: progress.step, near: NEAR, all: new Map([...arc.codeStep].map(([code, x]) => [code, x.step])), next: [...mine, ...scenes.filter(([, x]) => !here.has(x.front))].map(([code]) => code),
        ask: arc.steps.length < ASK_FROM ? [] : [
            `"${applyEdits(arc.title, arc.edits, on)}" is under way, on several fronts at once, and it goes on while this story takes its own way through it. Whenever you write Scene=none during it, add the stage it has reached at the end of your reply: Scene=none; Stage={number}. Judge by what is happening in the scene and by what has really happened in this story so far, on every front; stages this story has skipped or changed do not matter. The last stage known for certain is ${start + 1}, ${start + 1 < arc.steps.length ? 'and it only goes forward: it may be well past that by now. Once the event is over in this story, however it ended, write' : 'and none comes after it. If the event is over by now in this story, however it ended, and people are only dealing with what it left behind, write'} Stage=over.`,
            `Its stages: ${arc.steps.map((s, i) => `${i + 1} ${applyEdits(s.label, arc.edits, on)}`).join(' · ')}`,
        ],
    };
}

/** "about 3 hours" */
export function spanOf(minutes) {
    const say = (n, unit) => `about ${n} ${unit}${n === 1 ? '' : 's'}`;
    if (minutes < 55) return say(Math.max(5, Math.round(minutes / 5) * 5), 'minute');
    if (minutes < 1200) return say(Math.round(minutes / 60), 'hour');
    if (minutes < 12960) return say(Math.round(minutes / 1440) || 1, 'day');
    return minutes < 50400 ? say(Math.round(minutes / 10080), 'week') : say(Math.round(minutes / 43200), 'month');
}

/** The settings in numbers, and the events of a period that can take place in this story with where each stands. */
function eventsNow(timetables, trail, era, cfg, on) {
    const every = Math.max(0, Math.round(Number(cfg.frontsEvery ?? FRONTS_DEFAULTS.frontsEvery)) || 0);
    const ahead = Math.max(0, Math.round(Number(cfg.frontsAhead ?? FRONTS_DEFAULTS.frontsAhead)) || 0);
    // With Shigaraki in custody since the U.S.J. nobody leads the Front to Gunga.
    return (era ? timetables?.get(era) ?? [] : []).filter(arc => !arc.unless?.some(id => on.has(id)))
        .map(arc => ({ arc, progress: arcProgress(arc, trail, every, ahead) })).filter(x => x.progress);
}

/**
 * How far the events of a period have got, for the map: still to come, under way or past, in the book's order.
 * An event is past once the bot has named a scene that follows it, also when none of its own was played.
 * @returns {{id: string, state: 'before'|'now'|'past', step: number, lines: Record<string, {label: string, now: string}>}[]}
 */
export function eventStates(timetables, trail, era, cfg = FRONTS_DEFAULTS, on = new Set()) {
    const arcs = (era ? timetables?.get(era) ?? [] : []).filter(arc => !arc.unless?.some(id => on.has(id)));
    const known = eventsNow(timetables, trail, era, cfg, on), now = underWay(known)?.arc.id ?? null;
    const codes = (trail ?? []).filter(r => r.code && (!r.era || r.era === era)).map(r => r.code.split('.').map(Number));
    // Everything before the furthest event that has begun is past as well.
    const reached = Math.max(-1, ...known.map(x => arcs.indexOf(x.arc)));
    return arcs.map((arc, i) => {
        const progress = known.find(x => x.arc === arc)?.progress, follows = codes.some(([chapter, scene]) => arc.ends.some(x => x.chapter === chapter && scene >= x.from));
        const state = arc.id === now ? 'now' : progress || i < reached || follows ? 'past' : 'before';
        const lines = {};
        if (state === 'now') for (const f of arc.fronts) lines[f.id] = { label: applyEdits(f.label, arc.edits, on), now: applyEdits(arc.steps[progress.step].now[f.id] ?? '', arc.edits, on) };
        return { id: arc.id, state, step: progress?.step ?? -1, lines };
    });
}

/**
 * The scenes the story's clock has left behind: those of an event that has gone on, or is over, while the player was
 * somewhere else and the bot named none of them. The scene menu does not offer them any more.
 * On the front the player was on last, the scenes stay on offer until the whole length of the event has passed. So do
 * all scenes of an event that runs over days: those can still be played when the story takes longer about them.
 * @returns {{codes: Set<string>, done: Set<string>, events: {all: Set<string>, over: boolean, text: string}[]}|null}
 */
export function leftBehind(timetables, trail, era, cfg = FRONTS_DEFAULTS, on = new Set()) {
    const codes = new Set(), done = new Set(), events = [];
    for (const { arc, progress: p } of eventsNow(timetables, trail, era, cfg, on)) {
        if (!p.said && (!(p.passed || p.told) || arc.pace !== 'battle')) continue;
        const gone = [...arc.codeStep].filter(([, x]) => (p.over ? p.said || x.front !== p.front || x.step < p.from || p.passed >= arc.lasts : x.step < p.step && (p.told ? x.step < p.from : x.front !== p.front))).map(([code]) => code);
        if (!gone.length) continue;
        for (const code of gone) { codes.add(code); if (p.over) done.add(code); }
        const title = applyEdits(arc.title, arc.edits, on);
        events.push({
            all: new Set(arc.codeStep.keys()), over: p.over,
            text: `${p.passed ? `Since that scene ${spanOf(p.passed)} of story time ${/ 1 /.test(` ${spanOf(p.passed)} `) ? 'has' : 'have'} passed. ` : ''}${p.over ? `The event "${title}" is over by now` : `The event "${title}" has gone on to this point: ${applyEdits(arc.steps[p.step].label, arc.edits, on)}`}. The scenes of it that lie in between are not on offer any more. They have happened elsewhere, as in canon except where this story has gone another way: do not play them as if they were still to come.${!p.over && arc.help.length ? ' Whoever they would have brought in can still turn up of their own accord.' : ''}`,
        });
    }
    return codes.size ? { codes, done, events } : null;
}

/** "Snipe, Present Mic and other teachers": each of them. A name with something after the comma stays whole. */
function membersOf(who) {
    const list = who.split(/,\s+(?:and\s+)?|\s+and\s+/).filter(Boolean);
    return list.every(x => /^(?:\p{Lu}|other |the )/u.test(x)) ? list : [who];
}
const joined = list => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
/** Those of a row's people who are not among the names given. A name that is only a second one of somebody counts for the whole row. */
function without(h, members, known) {
    const names = [...h.names].filter(n => known.has(n));
    if (!names.length) return members;
    const rest = members.filter(m => { const x = normalizeName(m); return !names.some(n => ` ${n} `.includes(` ${x} `)); });
    return rest.length < h.members.length ? rest : [];
}

/** So many of those who could come are named to the bot at a time. */
const HELP_MAX = 8;
/**
 * Who could join the player's front at this moment, and who has been seen in this battle already: those are where this story
 * has left them, and the timetable knows nothing of that.
 * @returns {{near: string[], seen: string[], text: string}}
 */
function helpNow(arc, progress, trail, here, present, on, who) {
    // Somebody who gets about (Dabi) brings no front of 80 kilometres away with him: what counts are the fronts most of the people in
    // the scene belong to, and that of a scene named just now.
    const count = f => [...f.people].filter(n => present?.has(n)).length, mine = arc.fronts.filter(f => here.has(f.id)), most = Math.max(0, ...mine.map(count));
    const fronts = new Set(mine.length ? mine.filter(f => count(f) * 2 >= most || (f.id === progress.front && progress.frontAt === (trail?.length ?? 0) - 1)).map(f => f.id) : [progress.front]);
    const start = (trail ?? []).findIndex(r => r.code && arc.codeStep.has(r.code) && (!r.era || r.era === arc.era));
    const met = new Set((trail ?? []).slice(Math.max(0, start)).filter(r => r.era === arc.era).flatMap(r => r.there ?? []).flatMap(n => [n, ...(who?.alias?.(n) ?? [])]).map(normalizeName));
    const say = text => applyEdits(text, arc.edits, on), taken = new Set([...present ?? [], normalizeName(who?.played ?? '')].filter(Boolean)), near = [], seen = new Set();
    for (const h of arc.help) {
        if (progress.step < h.from || progress.step > h.until || ![...h.to].some(f => fronts.has(f))) continue;
        // Out of a group only those who are not in the scene; and on two fronts at once the same person may be listed for either.
        const away = without(h, h.members, taken), fresh = without(h, away, met);
        for (const m of away) if (!fresh.includes(m)) seen.add(say(m));
        if (!fresh.length || near.length >= HELP_MAX) continue;
        near.push([say(joined(fresh)), say(h.line)]);
        for (const n of h.names) if (!met.has(n)) taken.add(n);
    }
    return { near: near.map(x => x[0]), seen: [...seen], text: near.length || seen.size ? formatHelp(near.map(x => `- ${x[0]}: ${x[1]}`), [...seen]) : '' };
}

/** The note on them. */
export function formatHelp(lines, seen) {
    return [
        "[Who else can come. They are part of this battle and near enough to the current scene, but not in it. Nobody waits for a cue or for the moment canon has for them: as soon as an alarm, a call, the sight or noise of the fight, or a silence where an answer should be reaches them, they act on it for reasons of their own. So when a side is losing, has been left alone or has called for help, let some of its people arrive in this reply or the next, or be heard on the radio saying what holds them up. A few at a time, by a way in that fits where they come from, knowing only what they can know. Coming is not winning: they may be too late, be stopped on the way or lose. What has been played goes before these lines, and whoever is dead, held or out of the fight in this story stays so.]",
        ...lines,
        ...(seen.length ? [`Seen earlier in this battle, now where and how this story left them, and free to come back unless it has put them out of the fight: ${seen.join(', ')}.`] : []),
    ].join('\n');
}

/**
 * What is happening on the other fronts at this moment, and who could come to the player's own.
 * @param {Map<string, any[]>|null} timetables From readTimetables
 * @param {{era: string|null, code: string|null}[]} trail Every reply of the bot, oldest first
 * @param {string|null} era The current period
 * @param {Set<string>} present Every normalised name of everyone in the current scene
 * @param {{frontsEvery?: number, frontsAhead?: number}} cfg
 * @param {Set<string>} [on] The what-ifs that hold in this story (see whatif.js)
 * @param {{played?: string|null, alias?: (name: string) => string[]}|null} [who] `played`: whom of canon the player plays, nobody waits for them to come;
 *   `alias`: every name of somebody
 * @returns {{arc: string, uid: number, title: string, pace: string, step: number, steps: number, label: string, moved: number, held: boolean, over: boolean, said?: boolean, told?: boolean, passed: number,
 *   here: string[], shown: string[], near?: string[], seen?: string[], text: string}|null} null when no event of the period is under way or over by the story's clock. `here` are the
 *   labels of the fronts left out because the player is on them, `shown` those sent, `near` and `seen` who could join the player's front, `text` the note ('' when
 *   every front with a line is one the player is on, and nobody could join it)
 */
export function frontsNow(timetables, trail, era, present, cfg = FRONTS_DEFAULTS, on = new Set(), who = null) {
    const events = eventsNow(timetables, trail, era, cfg, on);
    const best = underWay(events);
    // One that is over by the story's clock has nothing to send; the panel says so.
    const past = best ? null : latest(events.filter(x => x.progress.over));
    if (past) return {
        arc: past.arc.id, uid: past.arc.uid, title: applyEdits(past.arc.title, past.arc.edits, on), pace: past.arc.pace, over: true, said: past.progress.said, passed: past.progress.passed,
        step: past.progress.step, steps: past.arc.steps.length, label: '', moved: 0, held: false, here: [], shown: [], text: '',
    };
    if (!best) return null;
    const { arc, progress } = best;
    const step = arc.steps[progress.step];
    // The player is on the front of the scene the bot last named, and on any front whose people are in the scene.
    const here = frontsHere(arc, progress, trail, present);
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
    const help = helpNow(arc, progress, trail, here, present, on, who);
    const text = [lines.length ? formatFronts(title, lines, far) : '', help.text].filter(Boolean).join('\n');
    return {
        arc: arc.id, uid: arc.uid, title, pace: arc.pace,
        step: progress.step, steps: arc.steps.length, label: step.label, moved: progress.moved, held: progress.held, over: false, told: progress.told, passed: progress.passed,
        here: arc.fronts.filter(f => here.has(f.id)).map(labelOf), shown, near: help.near, seen: help.seen, text,
    };
}

/** The note itself. */
export function formatFronts(title, lines, far) {
    return [
        `[Elsewhere right now: ${title}. What is happening at this moment on the fronts the current scene is not on. Background for the narrator: nobody in the current scene knows any of it unless they can see or hear it from where they are, or word reaches them. Where the story has already changed what happened to these people, where they are or whether they came at all, the story wins. So it does where it is already past this moment, or where this reply lets time go by.]`,
        ...lines,
        ...(far.length ? [`Seen or heard from a distance: ${far.join(' ')}`] : []),
    ].join('\n');
}
