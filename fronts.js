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
 * The player's own front can outrun the event: Bakugo is struck down six minutes into the last war, and nobody else is as far.
 * The states the bot gives the people there tell (see marks.js). The scenes on offer then follow that front, while the others
 * go on at their own pace.
 *
 * Each reply, the bot is sent the lines of the current step for every front that the player is not on.
 *
 * On the player's own front the book's scenes bring people in one after another. A story that skips those scenes would wait
 * for them in vain, so a battle's timetable also says who is near enough to come, from where and why:
 *
 *   help: [{ who, names: [every name], to: [fronts], from: step, until: step, line }]      steps count from 1
 *
 * Those of them who are not in the scene are sent as well, with the reminder that nobody waits for a cue.
 */
import { STAYED, deadBeforeCanon, laterArc, needsDead, normalizeEra } from './core.js';
import { normalizeName } from './characters.js';
import { applyEdits, deathNoted, saysDeath } from './whatif.js';
import { MARKS } from './marks.js';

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
        const order = new Map(fronts.map(f => [f.id, [...codeStep].filter(([, x]) => x.front === f.id).map(([code]) => code)]));
        // State code -> where on which front its person can be in it at the earliest.
        const marks = new Map();
        for (const link of (MARKS[asText(t.id)] ?? '').split(' ').filter(Boolean)) {
            const [state, scene] = link.split(':'), at = codeStep.get(scene);
            if (at) marks.set(state, [...(marks.get(state) ?? []), { front: at.front, step: at.step, scene, place: order.get(at.front).indexOf(scene) }]);
        }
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
            // What-ifs with which it cannot take place.
            unless: [].concat(e.meta.unless ?? []).map(String),
            codeStep, order, marks, told: new Set([...marks.values()].flat().map(m => m.scene)),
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

/** The letters of a code tell whose it is, however the bot writes the name; these are two people's, and the name has to help. */
const SHARED_LETTERS = new Set(['DA', 'EN', 'FT', 'GT', 'HS', 'KD', 'NG', 'NM', 'NT', 'RT', 'SK', 'SN', 'TA', 'TG', 'TS']);
/**
 * How far each front has got by the states of its people. A state that says nothing of the battle leaves standing what the one
 * before it said, unless that one was given only once: then it was a slip. So it was when the person is back, reply after reply,
 * in the very state they had before it. One that says something else replaces it.
 */
function ownFront(arc) {
    const held = new Map();
    const whose = (names, code) => { const letters = /^[A-Z]*/.exec(code)[0]; return SHARED_LETTERS.has(letters) || !letters ? `${letters} ${normalizeName(names[0]).split(' ').pop()}` : letters; };
    return {
        read(codes, i) {
            for (const { names, code } of codes ?? []) {
                const who = whose(names, code), now = held.get(who), marks = arc.marks.get(code);
                if (now?.code === code) {
                    now.times++;
                    if (now.kept && code === now.before) now.marks = null;
                } else held.set(who, { code, times: 1, before: now?.marks ? now.before : now?.code, ...(marks ? { marks, since: i } : now?.marks && (now.kept || now.times > 1) ? { marks: now.marks, since: now.since, kept: true } : {}) });
            }
        },
        /** @returns {{front: string, step: number, scene: string, place: number, since: number}|null} the furthest */
        of(front) {
            let best = null;
            for (const x of held.values()) for (const m of x.marks ?? []) if (m.front === front && (!best || m.place > best.place)) best = { ...m, since: x.since };
            return best;
        },
    };
}

/**
 * Where one event stands, read from every reply of the bot.
 * @param {ReturnType<typeof readTimetables> extends Map<any, (infer A)[]> ? A : any} arc
 * @param {{era: string|null, code: string|null, codes?: {names: string[], code: string}[], stage?: number|'over'|null, paused?: boolean, set?: boolean, anew?: boolean, turned?: boolean}[]} trail Every reply of the bot, oldest first (see sceneTrail in core.js)
 * @param {number} every Replies without movement after which a battle moves one step on by itself; 0 for never
 * @param {number} [ahead] How many steps at most it moves by itself past the furthest step whose scenes were named
 * @returns {{step: number, ended: boolean, over: boolean, said: boolean, told: boolean, code: string|null, passed: number, from: number, front: string|null, frontAt: number, last: number, moved: number, held: boolean, same: boolean}|null} null
 *   while the bot has named none of the event's scenes. `front` is the front of the last of its scenes the bot
 *   named, `last` the reply that named it, `moved` how many steps the event has moved by itself since a scene was
 *   last named, `held` whether it is waiting for the story because it has gone as far ahead as it may, `passed` the minutes
 *   by which the story's clock has moved it on since then, `from` the step it did so from, `over` whether it has ended by that clock
 *   or, with `said`, by the bot's word, `told` whether the bot has said which stage it is at, `same` whether that is no other than the one known when the last scene was named, `code` the scene named last, `frontAt` the reply that named it
 */
export function arcProgress(arc, trail, every, ahead = FRONTS_DEFAULTS.frontsAhead) {
    let step = -1, ticks = 0, started = false, ended = false, front = null, last = -1, moved = 0, named = -1;
    // Where the clock has brought it: from which step, how many minutes on, and the furthest step known one way or the other.
    let from = -1, passed = 0, over = false, known = -1, code = null;
    // What the bot says of the stage, and whether that is about this event.
    let told = -1, back = 0, mine = false, said = false, frontAt = -1, same = false, stood = [];
    const final = arc.steps.length - 1;
    // `again` is what has been read since the story came back from later periods: the player has set the stage back to this battle.
    // `redo` is the reply that set the stage to the period the story is in already: then only that reply and the next one can begin the battle anew.
    // That takes more than a scene a few stages back on another front, where the player may just have gone: one from the very start of the
    // battle, one from further back on the same front, or that the player says so or the HUD's clock has gone back.
    let own = ownFront(arc), again = null, room = 0, later = 0, redo = -1, anew = false;
    const begins = (r, at, front2) => at < known - NEAR && (at <= NEAR || anew || !!r.turned || (front2 !== null && front2 === front));
    const clear = () => {
        step = known = from = named = told = last = frontAt = -1;
        ticks = moved = passed = back = 0;
        started = ended = over = said = mine = same = anew = false;
        front = code = null;
        stood = [];
        own = again;
    };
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
            // (Also when the story's clock has ended it already: only now is it over where the player is as well.)
            if (over) {
                if (!said) last = i;
                said = true;
                return false;
            }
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
        // ("Scene=07.28", and then "Scene=none; Stage=22", which is where that scene stands: it has not gone anywhere.)
        same = stood.includes(at);
        told = known = from = at;
        passed = 0;
        ended = over = said = false;
        back = 0;
        last = i;
        return true;
    };
    const take = (r, i) => {
        const hit = r.code ? arc.codeStep.get(r.code) : null;
        if (hit && again) {
            // Played once more, from here on. A period named by mistake for some replies changes nothing.
            if (redo >= 0 ? begins(r, hit.step, hit.front) : ended || hit.step < step - room) clear();
            again = null;
            redo = -1;
        } else if (again && redo >= 0 && !r.code && started && mine && typeof r.stage === 'number' && begins(r, Math.max(0, r.stage - 1), null)) {
            // ("Scene=none; Stage=1" says it as well, before any scene of it is named.)
            clear();
            again = null;
            redo = -1;
            started = mine = true;
            hear(r.stage, i);
            return;
        }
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
            ended = false;
            front = hit.front;
            last = frontAt = i;
            moved = 0;
            // A front that is known to be ahead by more than a third of the event does not pull the others along: each scene played there is one step for them.
            const lead = started && !said && step >= 0 ? (own.of(hit.front)?.step ?? -1) : -1;
            const at = lead > step + Math.max(NEAR, arc.steps.length / 3) && hit.step <= lead + NEAR ? Math.min(hit.step, step + 1) : hit.step;
            named = Math.max(named, at);
            // The clock's reckoning gives way to a scene that is really played.
            if (passed || told >= 0) step = named;
            passed = 0;
            told = -1;
            back = 0;
            over = said = false;
            from = known = named;
            stood = [known, hit.step];
            started = true;
            if (at > step) {
                step = at;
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
    };
    (trail ?? []).forEach((r, i) => {
        // A reply in another period (a film, a flashback period) leaves this event's clock alone.
        if (r.era && r.era !== arc.era) { if (started && laterArc(r.era, arc.era)) later++; return; }
        // (Or a reply or two, when the player has set the stage back. It may also have been a slip of the bot that they put right: then the battle goes on about where it was.)
        if (later > STAYED || (later && r.set)) { again = ownFront(arc); room = later > STAYED ? 0 : NEAR; redo = -1; }
        // "Set stage" within the period, and a scene from well before the stage that is known: the battle is played again from there. With a
        // scene near it, or none in this reply and the next, it was only to confirm the period.
        else if (r.set && started && (!again || redo >= 0)) { again = ownFront(arc); redo = i; anew = !!r.anew || !!r.turned; }
        else if (redo >= 0 && i > redo + 1) { again = null; redo = -1; }
        later = 0;
        again?.read(r.codes, i);
        take(r, i);
        if (own !== again) own.read(r.codes, i);
    });
    // What the player's newest message lets pass, before the bot has answered it.
    pass(trail?.pending);
    const held = moves() && step < arc.steps.length - 1 && step >= known + limit;
    return started ? { step, ended, over, said, told: told >= 0, code, passed, from, front, frontAt, last, moved, held, own, same: told >= 0 && same } : null;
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

/** For so many replies the scene a state has come from may still be going on. */
const JUST = 2;
/**
 * The fronts the player is on that have outrun the event.
 * @returns {Map<string, {place: number, step: number, fresh: boolean}>} `place` is how far the front has got in the order of its scenes
 */
function outrun(arc, progress, trail, here, start) {
    const out = new Map();
    for (const f of here) {
        const m = progress.own?.of(f);
        if (!m || m.step <= start) continue;
        const named = arc.codeStep.get(progress.code)?.front === f ? arc.order.get(f).indexOf(progress.code) : -1;
        out.set(f, { place: Math.max(m.place, named), step: Math.max(m.step, named > m.place ? arc.codeStep.get(progress.code).step : 0), fresh: named <= m.place && (trail?.length ?? 0) - m.since <= JUST });
    }
    return out;
}

/** So many steps past the one the event is at are near: further on, the menu says that the story has to get there first. */
const NEAR = 3;
/** An event with fewer steps than this needs no asking. */
const ASK_FROM = 3;
/**
 * The event under way for the scene menu: which of its scenes come next where the player is, and what to ask the bot.
 * @returns {{step: number, near: number, all: Map<string, number>, next: string[], ask: string[]}|null} `all` has the step of every scene
 *   of the event, `battle` whether it is one, `next` the scenes from the present step on, those of the fronts the player is on; `ask` are lines for the menu;
 *   `beyond` are, with such a front, the scenes of the battles after this one; `lead` has the step of a front that has outrun the event for each of its scenes, `past` how many scenes back those lie that it has gone past
 */
export function battleNow(timetables, trail, era, present, cfg = FRONTS_DEFAULTS, on = new Set()) {
    const best = underWay(eventsNow(timetables, trail, era, cfg, on));
    if (!best) return null;
    const { arc, progress } = best, here = frontsHere(arc, progress, trail, present), codes = [...arc.codeStep], at = codes.findIndex(([code]) => code === progress.code);
    // What is still to come: from the stage that is known, and not from where the event has merely gone by itself. On the front of the
    // scene named last it is what follows that scene, until the bot says that the event is at another stage than it was then.
    const start = progress.passed ? progress.step : progress.from;
    // On a front that has outrun the event it is what follows there.
    const ahead = outrun(arc, progress, trail, here, start), lead = new Map(), past = new Map();
    for (const [f, x] of ahead) arc.order.get(f).forEach((code, i) => {
        lead.set(code, x.step);
        // (A blow that has landed, by what the people are in after it, is not offered again; a talk beside it may still come.)
        if (i < x.place || (i === x.place && !x.fresh)) past.set(code, i === x.place || arc.told.has(code) ? Infinity : x.place - i);
    });
    const scenes = codes.filter(([code, x], i) => (ahead.has(x.front) ? arc.order.get(x.front).indexOf(code) > ahead.get(x.front).place : x.front === progress.front && (!progress.told || progress.same) && at >= 0 ? i > at : x.step >= start)), mine = scenes.filter(([, x]) => here.has(x.front));
    return {
        battle: arc.pace === 'battle', step: progress.step, near: NEAR, lead, past, beyond: new Set(ahead.size ? [...arc.rivals].filter(code => (timetables.get(era) ?? []).findIndex(x => x.codeStep.has(code)) > timetables.get(era).indexOf(arc)) : []), all: new Map([...arc.codeStep].map(([code, x]) => [code, x.step])), next: [...mine, ...scenes.filter(([, x]) => !here.has(x.front))].map(([code]) => code),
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
export function eventStates(timetables, trail, era, cfg = FRONTS_DEFAULTS, on = new Set(), story = null) {
    const taken = erasureTaken(story);
    const arcs = (era ? timetables?.get(era) ?? [] : []).filter(arc => !arc.unless?.some(id => on.has(id)));
    const known = eventsNow(timetables, trail, era, cfg, on), now = underWay(known)?.arc.id ?? null;
    const codes = (trail ?? []).filter(r => r.code && (!r.era || r.era === era)).map(r => r.code.split('.').map(Number));
    // Everything before the furthest event that has begun is past as well.
    const reached = Math.max(-1, ...known.map(x => arcs.indexOf(x.arc)));
    return arcs.map((arc, i) => {
        const progress = known.find(x => x.arc === arc)?.progress, follows = codes.some(([chapter, scene]) => arc.ends.some(x => x.chapter === chapter && scene >= x.from));
        const state = arc.id === now ? 'now' : progress || i < reached || follows ? 'past' : 'before';
        const lines = {};
        if (state === 'now') for (const f of arc.fronts) lines[f.id] = { label: applyEdits(f.label, arc.edits, on), now: spoken(arc.steps[progress.step].now[f.id] ?? '', arc.edits, on, taken) };
        return { id: arc.id, state, step: progress?.step ?? -1, lines };
    });
}

/** So many steps before the one a named scene stands for, a battle's scenes are over. Nearer ones may still be going on. */
const BEHIND = 3;
/**
 * The scenes the story's clock has left behind: those of an event that has gone on, or is over, while the player was
 * somewhere else and the bot named none of them. The scene menu does not offer them any more.
 * On the front the player was on last, the scenes stay on offer until the whole length of the event has passed. So do
 * all scenes of an event that runs over days: those can still be played when the story takes longer about them. And so does
 * what follows the scene named last on its front, however far the event is: a player who leaves Jaku and reaches Hawks at Gunga
 * (04.17) goes on there with 04.18.
 * @returns {{codes: Set<string>, done: Set<string>, events: {all: Set<string>, over: boolean, text: string}[]}|null}
 */
export function leftBehind(timetables, trail, era, cfg = FRONTS_DEFAULTS, on = new Set(), story = null) {
    // (With them those this story has made impossible.)
    const codes = new Set(erasureTaken(story) ? ERASURE_SCENES[era] ?? [] : []), done = new Set(), events = [];
    for (const { arc, progress: p } of eventsNow(timetables, trail, era, cfg, on)) {
        if (!p.said && arc.pace !== 'battle') continue;
        const line = arc.order.get(p.front) ?? [], at = line.indexOf(p.code), follows = new Set(at >= 0 && (!p.told || p.same) ? line.slice(at + 1) : []);
        // The stage is known from the scene the bot has named: what lies well behind it is no longer to come, on whatever other front.
        if (!p.said && !p.passed && !p.told) {
            for (const [code, x] of arc.codeStep) if (x.step <= p.from - BEHIND && !follows.has(code)) codes.add(code);
            continue;
        }
        const gone = [...arc.codeStep].filter(([code, x]) => (p.over ? p.said || p.passed >= arc.lasts || !(follows.has(code) || (x.front === p.front && x.step >= p.from)) : !follows.has(code) && x.step < p.step && (p.told ? x.step < p.from : x.front !== p.front))).map(([code]) => code);
        if (!gone.length) continue;
        // By the clock it is over, but a fight the player is in may take longer than that: its scenes are still listed, and the bot has to know why.
        const open = p.over && line.some(code => code !== p.code && !gone.includes(code));
        for (const code of gone) { codes.add(code); if (p.over) done.add(code); }
        const title = applyEdits(arc.title, arc.edits, on);
        events.push({
            all: new Set(arc.codeStep.keys()), over: p.over,
            text: `${p.passed ? `Since that scene ${spanOf(p.passed)} of story time ${/ 1 /.test(` ${spanOf(p.passed)} `) ? 'has' : 'have'} passed. ` : ''}${open ? `By the clock the event "${title}" is over by now on its other fronts, and what it had there is not on offer any more. Where this story was last it may still be going on: a scene of it that is listed below fits only then. If it is over there too, write Scene=none; Stage=over` : p.over ? `The event "${title}" is over by now` : `The event "${title}" has gone on to this point: ${applyEdits(arc.steps[p.step].label, arc.edits, on)}`}. ${open ? 'The scenes on the other fronts' : 'The scenes of it that lie in between are not on offer any more. They'} have happened elsewhere, as in canon except where this story has gone another way: do not play them as if they were still to come.${!p.over && arc.help.length ? ' Whoever they would have brought in can still turn up of their own accord.' : ''}`,
        });
    }
    return codes.size ? { codes, done, events } : null;
}

// ---- what this story has ruled out -----------------------------------------------------------------------------------
/** His Quirk by a name that nobody else's goes by; "his Quirk" or "Quirk" alone is his only where he is the one it is said of. */
const HIS = String.raw`(?<quirk>Erasure|(?:his|(?:Aizawa|Eraser ?Head)['’]s)\s+(?:own\s+|eye\s+)?Quirk)`, HIS_TOO = HIS.replace('Erasure|', 'Erasure|Quirk|');
/** Those who take Quirks and keep them. Nobody else who "has Erasure" has it from him: Monoma copies it, and a player's own character may have been born with it. */
const THIEVES = String.raw`(?:Tomura\s+)?Shigaraki|Tomura|Tenko|All[ -]?For[ -]?One|AFO|(?:Kyudai\s+|Daruma\s+)?(?:Garaki|Ujiko)`;
const RE_THIEF = new RegExp(String.raw`\b(?:${THIEVES})\b`, 'i'), RE_COPIES = /\b(?:Monoma|Neito|Phantom Thief)\b/i;
const TAKEN_WAYS = [
    ['lost', String.raw`\b(?:lost|losing)\s+(?:both\s+)?${HIS}\b`],
    // "lost his leg and his Quirk"; not "lost his leg and Erasure dropped", nor "lost consciousness and Erasure".
    ['lost', String.raw`\b(?:lost|losing)\s+(?!(?:his\s+)?(?:consciousness|sight|focus|grip|control|balance|track|contact|temper|concentration|hold|line)\b)[^.;]{1,50}?\s(?:and|&)\s+(?:even\s+|also\s+)?${HIS_TOO}\b(?=\s*(?:$|[,;.)]|(?:to|at|in|during|when|while|after|since|because|from|by|forever|permanently|for|saving|protecting|defending|shielding|fighting|against|thanks)\b))`],
    ['gone', String.raw`(?:\b${HIS}|(?:^|,)\W*(?<bare>Quirk))\b(?:[^.;,]{0,40}?|,\s*)\b(?<how>stolen|taken(?!\s+out\b)|stripped|ripped|removed|extracted|erased|destroyed|gone|lost)\b(?!\s+back\b)`],
    // (Not "took Erasure full in the face", which is to be caught by it.)
    ['took', String.raw`\b(?<verb>stole|stolen|steals|took|taken|takes|robbed of|stripped of|ripped (?:out|away|from him))\s+(?:away\s+|even\s+|also\s+)?${HIS}\b(?!\s+(?:full|right|straight|square\w*|head[ -]?on|unflinching\w*|in\s+the\s+(?:face|eyes?|chest|back)|to\s+the\s+(?:face|eyes?|chest))\b)`],
    ['without', String.raw`\b(?:no longer has|has no|without|lacks|has lost|(?:no longer able to|can no longer) use|(?:not|never)\s+(?:be\s+)?able to use(?=[^.;,]*\b(?:any ?more|again)\b))\s+(?:an?\s+|any\s+)?${HIS_TOO}\b`],
    ['gone', String.raw`\b${HIS}\b[^.;,]{0,20}\bin\s+[\p{L}\s]{2,24}['’]s\s+hands\b`],
    ['gone', String.raw`\b${HIS}\s+(?:now\s+|has\s+|was\s+|is\s+)*(?:belongs?|went|passed|transferred|handed|given)\s+(?:over\s+)?to\s+(?:${THIEVES})\b`],
    ['gave', String.raw`\b(?:gave|gives|given|handed|surrendered|yielded)\s+(?:up\s+|over\s+)?${HIS}\s+(?:over\s+|up\s+)?to\s+(?:${THIEVES})\b`],
    ['has', String.raw`\b(?:${THIEVES})\s+(?:now\s+)?(?:has|holds|owns|carries|wields|uses)\s+(?:now\s+)?${HIS}\b(?!\s+(?:on|upon|against|over|off|to|at\s+bay)\b)`],
    ['took', String.raw`\b(?<verb>robbed|stripped)\s+(?:Aizawa|Eraser ?Head)\s+of\s+(?:his\s+Quirk|Erasure)\b`],
].map(([kind, x]) => ({ kind, re: new RegExp(x, 'iu') }));
// (This one asks for a capital, which the small-letter flag would undo. "Ren now has Erasure": since when, if not from him?)
TAKEN_WAYS.push({ kind: 'has', re: new RegExp(String.raw`(?<![\p{L}])(?!(?:Aizawa|Shota|Eraser|Eraser ?Head|He|Monoma|Neito|Phantom)(?![\p{L}]))\p{Lu}[\p{L}'’-]+\s+(?:now\s+(?:has|holds|owns|carries|wields|uses)|(?:has|holds|owns|carries|wields|uses)\s+now|(?:has|holds|owns|carries|wields|uses)(?=\s+(?:his\s+Quirk|Erasure|(?:Aizawa|Eraser ?Head)['’]s\s+(?:eye\s+)?Quirk)\s+now\b|\s+his\s+Quirk\s*(?:$|[,;.)])))\s+(?<quirk>Erasure|his\s+Quirk|(?:Aizawa|Eraser ?Head)['’]s\s+(?:eye\s+)?Quirk)\b(?!\s+back\b)`, 'u') });
/**
 * A note on one of the thieves: "stole Aizawa's Quirk", "has Decay, Search and Erasure now". Not "has Erasure on him", "took a hit under Erasure",
 * "holds Erasure at bay", and with whoever does it in front of the verb it is not theirs: "Decay sealed while Monoma holds Erasure" (see hasItself).
 */
const THIEF_HAS = new RegExp(String.raw`\b(?<verb>stole|stolen|steals|took|takes|taken|gained|got|acquired|absorbed|obtained|seized|claimed|has|holds|owns|carries|wields|uses|possesses)(?:[\s,&]+(?:now|also|even|both|and|the|all)\b|[\s,&]+(?!Aizawa|Eraser|Shota|Erasure)\p{Lu}[\p{L}'’-]*){0,8}?[\s,&]+(?:Erasure|(?:Aizawa|Eraser ?Head)['’]s\s+(?:eye\s+)?(?:Quirk|Erasure))\b(?=\s*(?:$|[,;:.)(&]|(?:now|since|from\s+(?:him|Aizawa|Shota|Eraser\w*|AFO|All[ -]For|Garaki|Ujiko|the\s+doctor)|too|and|permanently|forever|after|during|as\s+well|for\s+good|at\s+(?:the|Jaku|Gunga))\b))`, 'u');
const STOLE_HIS = /\b(?:stole|stolen|steals)\s+(?:Aizawa|Eraser ?Head)['’]s\s+(?:eye\s+)?(?:Quirk|Erasure)\b|\b(?:robbed|stripped)\s+(?:Aizawa|Eraser ?Head)\s+of\s+(?:his\s+Quirk|Erasure)\b/i;
const QUIRKLESS = String.raw`(?:(?:is|was|became|has been|now|permanently|left|leaves him|rendered|made|effectively|completely|forever)\s+)*Quirkless\b(?!\s+(?:boy|girl|student|child|kid|ward|pupil|son|daughter|teen))`;
const HIS_QUIRKLESS = new RegExp(String.raw`^\W*(?:he\s+)?${QUIRKLESS}`, 'iu'), NAMED_QUIRKLESS = new RegExp(String.raw`(?:Aizawa|Eraser ?Head)\s+(?=\S*(?:is|was|became|has|now|perm|left|rend|made|eff|comp|for|Quirkless))${QUIRKLESS}`, 'iu');
const HIS_BACK = HIS.replace('?<quirk>', '?:');
const RE_RETURNED = new RegExp(String.raw`\b(?:got|has|took|won|given|gets|gave him)\s+(?:${HIS_BACK}|it)\s+back\b|(?:\b${HIS_BACK}|^\W*Quirk)\s+(?:(?:is|was|has been|now)\s+)*(?:back|returned|restored|regained|given back)\b|\b(?:regained|recovered|keeps|kept|still has|retains)\s+(?:${HIS_BACK}|Quirk)\b`, 'i');
// (Said of the one who took it, "still has Erasure" is the opposite.)
const RE_KEEPS = /\b(?:keeps|kept|still has|retains|regained|recovered|(?:got|has|took|won) (?:his|it))\b/i;
// (A blink or a wall in between ends Erasure for the moment and takes nothing away.)
const RE_NOT_SO = /\b(?:not|never|nearly|almost|tried|tries|failed|temporar\w*|for now|briefly|for (?:a|the) (?:moment|second|minute|while|time|day|night)|blink\w*|line of sight|cop(?:y|ies|ied|ying)|borrow\w*|would|could|may|might|wants?|fears?|if|plans?|about to|threat\w*)\b|n[’']t\b/i;
const RE_AIZAWA = /\b(?:Aizawa|Eraser ?Head)\b/i;

/** Words between which and a verb nothing new is said of who it is about: "Aizawa | has now | lost". */
const RE_LEADS = /(?:^|[\s,(:])(?:has|have|had|is|was|been|being|he|now|also|then|since|permanently|finally|even|already|still|just|suddenly)$/i;
const lead = text => { let t = text.trimEnd(); for (let i = 0; i < 6 && RE_LEADS.test(t); i++) t = t.replace(/[\p{L}]+$/u, '').trimEnd(); return t; };
/** Whoever takes it, straight before the verb: "All For One took", "a red bullet took". */
const RE_TAKER = /(?:^|[\s,(:])(?:\p{Lu}[\p{L}'’.-]*(?: \p{Lu}[\p{L}'’.-]*){0,3}|(?:the|an?) [\p{L}-]+(?: [\p{L}-]+)?)$/u;
/** Somebody else of whom the words could be: a name, "who", "a boy". Places and the word a note begins with are none. */
const RE_SOMEBODY = /\b(?:who|whose|boy|girl|child|kid|student|pupil|ward|son|daughter|teen\w*|nephew|niece|brother|sister|someone|somebody|character|I|me|my|we|our)\b/;
const NO_NAMES = /^(?:Aizawa|Shota|Shouta|Eraser|Eraserhead|Head|Mr|Sensei|Erasure|Quirks?|Jaku|Gunga|Kamino|Tartarus|Deika|Musutafu|Japan|UA|War|The|In|At|On|After|Since|When|While|During|By|From|With|Because|As|But|And|So|Now|Both|Still|Also|This|That|His|He|It|Before|Until|Once|Though|Although|Alive|January|February|March|April|May|June|July|August|September|October|November|December)$/;
const others = text => RE_SOMEBODY.test(text) || /^\W*(?:My|Our|Who)\b/.test(text) || [...text.matchAll(/\p{Lu}[\p{L}-]+/gu)].some(m => !NO_NAMES.test(m[0].replace(/-.*/, '')) && !(!text.slice(0, m.index).trim() && /(?:ed|ing|ly)$/.test(m[0])));
/** Whether it is the thief of the note who does it: nobody else stands before the verb, and for what he merely has nobody else in the same part. */
function hasItself(before, verb) {
    const t = lead(before), clause = t.slice(Math.max(t.lastIndexOf(','), t.lastIndexOf(':'), t.lastIndexOf('(')) + 1);
    if (/\b(?:who|whoever|which|that|hero|boy|man|one|student|teacher)$/i.test(t) || RE_COPIES.test(clause)) return false;
    if (!t || /[,:(&]$|\b(?:and|but|then)$/i.test(t)) return /^(?:stole|stolen|steals|took|takes|taken|gained|got|acquired|absorbed|obtained|seized|claimed)$/i.test(verb) || !(RE_AIZAWA.test(clause) || others(clause));
    return new RegExp(String.raw`\b(?:${THIEVES})$`, 'i').test(t) || !/\p{Lu}[\p{L}'’.-]*$/u.test(t) && !/\b(?:he|she|they|it)$/i.test(t) && !others(clause) && !RE_AIZAWA.test(clause);
}
/** "Aizawa, my teacher, | lost", "Aizawa saved Ren and | lost": the sentence is his, and it goes on with him. */
const RE_HIS_SENTENCE = /^\W*(?:(?:Shota|Mr\.?)\s+)?(?:Aizawa|Eraser ?Head)(?!['’]s)(?![\p{L}])(?:\s*,[^,]{1,60},$|(?![^]*\b(?:who|whose|whom|that)\b)[^]*(?:,|\b(?:and|but|then))$)/iu;
/**
 * Whether "his Quirk", or just "a Quirk", is Aizawa's by what stands before the verb: "Aizawa | has no Quirk anymore", and in a note on him
 * "alive but | without his Quirk". Not "Ren | has no Quirk and Aizawa trains him", "trains Ren, who | has no Quirk", "adopted Ren, a boy | without a Quirk".
 */
function isHis(before, about) {
    const t = lead(before);
    if (about) return !t || /[,:(&]$|\b(?:and|but|or)$/i.test(t) || !others(t);
    if (RE_HIS_SENTENCE.test(t)) return true;
    if (/(?:Aizawa|Eraser ?Head)(?:\s*\([^)]*\))?(?:,?\s+who)?$/i.test(t)) return /who$/i.test(t) || !/(?:\b(?:by|with|of|from|for|to|under|like)|\p{Lu}[\p{L}-]+\s+and)\s+(?:(?:Shota|Mr\.?)\s+)?(?:Aizawa|Eraser ?Head)$/u.test(t);
    return RE_AIZAWA.test(t) && !others(t);
}
/**
 * Whether these words say that Erasure is taken for good. Whatever makes it untrue ("tried to", "for now") has to stand with it, not with what comes later.
 * @param {string} part
 * @param {'him'|'fact'|'thief'|'other'} by A note on Aizawa, one of the player's facts, a note on somebody who takes Quirks, or on anybody else
 */
function saysTaken(part, by) {
    const about = by === 'him', note = by === 'thief' || by === 'other';
    const without = note ? null : (about ? HIS_QUIRKLESS : NAMED_QUIRKLESS).exec(part);
    // ("Quirkless Ren" is somebody else.)
    if (without && !/^\s+\p{Lu}/u.test(part.slice(without.index + without[0].length))) return true;
    const clauseOf = m => part.slice(part.lastIndexOf(',', m.index) + 1, m.index + m[0].length) + (/^[^,]{0,24}/.exec(part.slice(m.index + m[0].length))?.[0] ?? '');
    if (note) {
        const own = by === 'thief' ? THIEF_HAS.exec(part.replace(/^\W*\p{Lu}(?=\p{Ll}+\s)/u, x => (/^\W*(?:Aizawa|Eraser|Monoma|Neito|Shota)/.test(part) ? x : x.toLowerCase()))) : null;
        const m = own && hasItself(part.slice(0, own.index), own.groups.verb) ? own : STOLE_HIS.exec(part);
        if (m && !RE_NOT_SO.test(clauseOf(m))) return true;
    }
    return TAKEN_WAYS.some(({ kind, re }) => {
        const m = re.exec(part);
        if (!m) return false;
        const { quirk, bare, verb = '', how = '' } = m.groups, before = part.slice(0, m.index), named = !bare && !/^(?:his\b|Quirk)/i.test(quirk ?? '');
        // In a note on somebody else "his Quirk" is theirs, and "Erasure gone" only means that he no longer looks at them.
        // ("Mourns that Aizawa lost Erasure" and "Erasure gone for good" are meant for good.)
        const his = /(?:Aizawa|Eraser ?Head)$/i.test(lead(before)), good = /^\s+(?:for\s+good|forever|permanently)\b/i.test(part.slice(m.index + m[0].length));
        if (note && (!named || (by === 'thief' && (kind === 'took' || kind === 'has')) || ((kind === 'lost' || kind === 'without') && !his) || (/^(?:gone|lost|erased)$/i.test(how) && !good && !his))) return false;
        if (!note && !RE_AIZAWA.test(part) && !about && kind !== 'took' && kind !== 'has') return false;
        if (kind === 'took' && !/ /.test(verb)) {
            const t = lead(before), taker = RE_TAKER.exec(t)?.[0] ?? '';
            if (RE_COPIES.test(taker)) return false;
            // "took Erasure off Ren", said of Aizawa himself.
            if (about && !/^(?:taken|stolen)$/i.test(verb) && (!taker || RE_AIZAWA.test(taker))) return false;
            if (!named && !/^\s+(?:away\s+)?(?:from|off)\s+(?:Shota\s+)?(?:Aizawa|Eraser ?Head)\b/i.test(part.slice(m.index + m[0].length)) && !isHis(t.slice(0, t.length - taker.length).replace(/,?\s+who$/i, ''), about)) return false;
        } else if (!named && kind !== 'has' && !(bare && about) && !isHis(before, about)) return false;
        else if (!named && kind === 'has' && !about) return false;
        else if (kind === 'took' && /^(?:robbed|stripped)$/i.test(verb) && RE_COPIES.test(before)) return false;
        else if ((kind === 'lost' || kind === 'without') && RE_COPIES.test(before)) return false;
        const clause = clauseOf(m);
        return kind === 'without' ? !/\b(?:if|would|could|might|fears?|for now|briefly|for (?:a|the) (?:moment|second|minute|while|time|day|night)|blink\w*|temporar\w*)\b/i.test(clause) : !RE_NOT_SO.test(clause);
    });
}
/**
 * Whether Aizawa has lost Erasure in this story. In canon Monoma copies it for the last war and holds it on Shigaraki; with
 * nothing left to copy the whole post has no work.
 * @param {{notes?: {name: string, text: string}[], facts?: string[], quirks?: string}|null} [story] What the bot has noted of this story's
 *   changes, oldest first, the player's facts, and the Quirk line of the player's HUD
 */
export function erasureTaken(story) {
    let gone = /\bErasure\b[^;,|\n]{0,12}\b(?:stolen|taken)\b/i.test(story?.quirks ?? '');
    // In the order in which it was said, so the last word counts: on him, and on whoever has it from him. (Monoma only has a copy.)
    const said = [
        ...(story?.facts ?? []).flatMap(x => String(x ?? '').split(/(?<!\b(?:Mr|Mrs|Ms|Dr))[.;]\s*/)).filter(x => RE_AIZAWA.test(x) || (/\bErasure\b/i.test(x) && RE_THIEF.test(x))).map(text => ({ text, by: 'fact' })),
        ...(story?.notes ?? []).map(n => ({ text: n.text, by: RE_AIZAWA.test(n.name) ? 'him' : RE_COPIES.test(n.name) ? '' : RE_THIEF.test(n.name) ? 'thief' : 'other' }))
            .filter(n => n.by === 'him' || (n.by && (/\bErasure\b/i.test(n.text) ? n.by === 'thief' || RE_AIZAWA.test(n.text) : /\bQuirk\b/i.test(n.text) && RE_AIZAWA.test(n.text)))),
    ];
    for (const { text, by } of said) {
        // (A note on him without words: back to canon.)
        if (!String(text ?? '').trim()) { gone = false; continue; }
        for (const part of String(text).split(/(?<!\b(?:Mr|Mrs|Ms|Dr))[.;]/)) {
            if (saysTaken(part, by)) gone = true;
            else if (by === 'him' || by === 'fact' ? RE_RETURNED.test(part) : /\bErasure\b|(?:Aizawa|Eraser ?Head)['’]s\s+Quirk/i.test(part) && !(by === 'thief' && RE_KEEPS.test(part)) && RE_RETURNED.test(part)) gone = false;
        }
    }
    return gone;
}
/** The scenes that are about nothing else than Erasure, or its copy, holding Shigaraki. */
const ERASURE_SCENES = Object.freeze({ 'MHA-18': ['07.11', '07.12', '07.13', '07.28', '07.29'], 'MHA-22': ['02.06', '02.08', '02.25', '02.26', '02.27', '07.19'] });
/** And what the lines of the two wars say without it. */
const ERASURE_LINES = Object.freeze([
    ['Erasure holds Shigaraki; Nomu rise', 'Nomu rise'], [" while Eraser Head's gaze blocks his Decay", ''],
    ["where he can watch Shigaraki. Under Erasure, Shigaraki still moves like All Might on his body's strength alone.", "away from Shigaraki, who has every Quirk of his free and moves like All Might."],
    ['tackles the battered Shigaraki while Erasure holds', 'tackles the battered Shigaraki'],
    ["in his hand. It strikes Eraser Head's injured leg, and Aizawa cuts off his own leg before the drug spreads, keeping Erasure on.", 'in his hand.'],
    [", breaking his gaze; Shoto arrives to help pull them apart. With Erasure gone, Shigaraki's repaired body", "; Shoto arrives to help pull them apart. Shigaraki's repaired body"],
    [" under Monoma's copied Erasure", ''], ["Opening a gate would cost Monoma's Erasure, so the deck team", 'No gate can be spared for him, so the deck team'], [' while Monoma holds Erasure from the observation post', ''],
    ['break the finger armor while Erasure holds', 'break the finger armor'], [", whose open eyes keep Shigaraki's Quirks shut off", ''], ['Doubles knock Monoma down and Erasure ends; a blast', 'Doubles overrun the observation post; a blast'],
    ['Decay is shut off only as long as the copied Erasure holds; wants Izuku', 'Nobody has Erasure to hold on Shigaraki, so Decay is free; wants Izuku'], ['they go for whoever keeps Erasure up', 'they go for the people there'],
    ["Mandalay's voice reaches everyone; the others cannot leave without ending the copied Erasure.", "Mandalay's voice reaches everyone."],
]);
const spoken = (text, edits, on, taken) => (taken ? ERASURE_LINES.reduce((x, [a, b]) => x.replace(a, b), applyEdits(text, edits, on)) : applyEdits(text, edits, on));
/** Of those who could come, the ones who are left when there is no Erasure to copy: the voice of the post, and nobody who only held it. */
const withoutErasure = help => help.map(h => (/ending the copied Erasure/.test(h.line) ? { ...h, members: h.members.filter(m => m === 'Mandalay'), names: new Set(['mandalay']) } : h)).filter(h => h.members.length);
/** "Ren killed Mirko." */
const killedBySomebody = (part, names) => new RegExp(`(?<!\\b(?:never|not|almost|nearly|to|would|could|might) )\\b(?:killed|murdered|executed|beheaded|slew)\\s+(?:${names.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}’'-])`, 'iu').test(part);
/**
 * Every name of those who are dead in this story, by the notes on them (see deathNoted) or by the player's facts.
 */
function deadOf(story, who, candidates = []) {
    const state = new Map(), known = new Map();
    const named = name => known.get(name) ?? (known.set(name, [...new Set([name, ...(who?.alias?.(name) ?? [])])].filter(x => x === name || x.length > 2)), known.get(name));
    for (const { name, text } of story?.notes ?? []) {
        const names = named(name), dead = deathNoted(text, names);
        for (const x of names) state.set(x, dead ?? state.get(x) ?? false);
    }
    const noted = new Set([...state.keys()].map(normalizeName));
    const parts = (story?.facts ?? []).flatMap(x => String(x ?? '').split(/(?<!\b(?:Mr|Mrs|Ms|Dr|Mt))[.;!]\s*/)).filter(Boolean);
    const told = parts.length ? candidates.filter(name => { const names = named(name).filter(x => x.length > 2); return parts.some(p => names.some(n => p.toLowerCase().includes(n.toLowerCase())) && (saysDeath(p, names, true) || killedBySomebody(p, names))) && !noted.has(normalizeName(name)); }) : [];
    return [...[...state].filter(([, dead]) => dead).map(([name]) => name), ...told.flatMap(named)];
}
/** The same as names to compare with. */
export const deadIn = (story, who, candidates = []) => [...new Set(deadOf(story, who, candidates).map(normalizeName))];

/**
 * Every name of those who are dead in this story, as the titles of the scenes write them.
 * @param {{byName: Map<string, object[]>}} people The characters book, and `person` says whom a name stands for ({id}, or null when it is not one person's)
 */
export function deadNames(story, people, person) {
    if (!people?.byName || !(story?.notes?.length || story?.facts?.length)) return [];
    const alias = n => (people.byName.get(normalizeName(n)) ?? []).flatMap(e => e.names ?? []);
    const told = [...new Set((story.facts ?? []).flatMap(f => String(f ?? '').match(/\p{Lu}[\p{L}'’-]+(?:\s\p{Lu}[\p{L}'’-]+)?/gu) ?? []).flatMap(n => [n, ...n.split(/\s/)]))].filter(n => people.byName.has(normalizeName(n)));
    return [...new Set(deadIn(story, { alias }, told).flatMap(n => { const who = person(n); return who ? alias(n).filter(x => x.length > 2 && !/^nomu$/i.test(x) && person(x)?.id === who.id) : []; }))];
}

/** Every name of the character of canon the player plays. */
const playedNames = who => (who?.played ? [who.played, ...(who.alias?.(who.played) ?? [])].map(normalizeName).filter(Boolean) : []);
/** A text without the sentences that tell of the player's own character: where they are and what they do is the player's to say. */
function withoutPlayed(text, who) {
    const names = who?.played ? [...new Set([who.played, ...(who.alias?.(who.played) ?? [])])].filter(x => x.length > 2) : [];
    if (!text || !names.length) return text;
    const named = new RegExp(`(?<![\\p{L}\\p{N}-])(?:${names.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}-])`, 'u');
    return named.test(text) ? text.split(/(?<=[.!?])(?<!\b\p{Lu}\.)\s+/u).filter(s => !named.test(s)).join(' ') : text;
}

/** Names that stand for many: one dead Nomu is not all of them. */
const RE_MANY = /^(?:nomu|creature)$/i;
/**
 * A text without the sentences in which somebody acts who is dead in this story. One that tells of the death itself stays: "Trumpet's
 * amplified voice has announced Curious's death". What follows such a sentence and only makes sense with it ("He ...", "Nezu catches
 * him before he can set off") goes as well.
 * @param {(text: string) => boolean} acts From needsDead
 */
function withoutDead(text, acts) {
    if (!text || !acts(text)) return text;
    let cut = false;
    return text.split(/(?<=[.!?])(?<!\b\p{Lu}\.|\b(?:Mr|Mrs|Ms|Dr|Mt)\.)\s+/u).filter(s => {
        cut = acts(s) || (cut && (RE_HANGS.test(s) || RE_HANGS_EARLY.test(s)));
        return !cut;
    }).join(' ');
}
const RE_HANGS = /^(?:He|She|His|Her|They|Their|It|Its)\b|\bwatch(?:es)? (?:him|her|them)\b|^\p{Lu}[\p{L}'’.-]*(?: (?:and )?\p{Lu}[\p{L}'’.-]*){0,4} \p{Ll}+(?: (?:at|after|to|for|with|from|toward|past))? (?:him|them|her(?=[.,;]| (?:that|to|from|in|on|with|and|for|as|gladly|again|away|back|down|up|out|off|apart|over|aside|through|once|before|until|while|when)\b))(?![\p{L}-])/u;
/** "Before she can strike the tank, Ribby ...": the pronoun stands before anybody is named. */
const RE_HANGS_EARLY = /^(?:\p{Lu}\p{Ll}*(?= \p{Ll})|[^\p{Lu}])(?:[^\p{Lu}]|\p{Lu}[\p{L}-]*['’]s\b)*?\b(?:he|she|him|his|her|they|them|their)\b/u;

/** "Snipe, Present Mic and other teachers": each of them. A name with something after the comma stays whole. */
function membersOf(who) {
    const list = who.split(/,\s+(?:and\s+)?|\s+and\s+/).filter(Boolean);
    return list.every(x => /^(?:\p{Lu}|other |the )/u.test(x)) ? list : [who];
}
/** One person, not "other teachers" or "Endeavor's sidekicks". */
const isOne = list => list.length === 1 && !/(?<![\p{L}'’])\p{Ll}[\p{L}-]*s(?!\p{L})/u.test(list[0]);
/** A line written for two ("have come over, and are near") when only one of them is left. */
const forOne = line => line.replace(/^(have|are|come|run|hold|keep|wait|stand|get|know)\b|(?<=, and |\. )(have|are|come|run|hold|keep|bring|answer)\b/gi, v => ({ have: 'has', are: 'is', Are: 'Is', Have: 'Has' })[v] ?? `${v}s`).replace(/, both of them /g, ', ');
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
function helpNow(arc, progress, trail, here, present, on, who, story, dead) {
    const lost = erasureTaken(story);
    // Somebody who gets about (Dabi) brings no front of 80 kilometres away with him: what counts are the fronts most of the people in
    // the scene belong to, and that of a scene named just now.
    const count = f => [...f.people].filter(n => present?.has(n)).length, mine = arc.fronts.filter(f => here.has(f.id)), most = Math.max(0, ...mine.map(count));
    const fronts = new Set(mine.length ? mine.filter(f => count(f) * 2 >= most || (f.id === progress.front && progress.frontAt === (trail?.length ?? 0) - 1)).map(f => f.id) : [progress.front]);
    const start = (trail ?? []).findIndex(r => r.code && arc.codeStep.has(r.code) && (!r.era || r.era === arc.era));
    const met = new Set((trail ?? []).slice(Math.max(0, start)).filter(r => r.era === arc.era).flatMap(r => r.there ?? []));
    // (Every name once: a long battle has thousands of them.)
    for (const n of [...met]) for (const x of [n, ...(who?.alias?.(n) ?? [])]) met.add(normalizeName(x));
    const say = text => spoken(text, arc.edits, on, lost), taken = new Set([...present ?? [], ...playedNames(who), ...(trail?.at(-1)?.there ?? []).map(normalizeName), ...dead].filter(Boolean)), near = [], seen = new Set();
    for (const h of lost ? withoutErasure(arc.help) : arc.help) {
        if (progress.step < h.from || progress.step > h.until || ![...h.to].some(f => fronts.has(f))) continue;
        // Out of a group only those who are not in the scene; and on two fronts at once the same person may be listed for either.
        const away = without(h, h.members, taken), fresh = without(h, away, met);
        for (const m of away) if (!fresh.includes(m)) seen.add(say(m));
        if (!fresh.length || near.length >= HELP_MAX) continue;
        near.push([say(joined(fresh)), say(h.members.length > 1 && isOne(fresh) ? forOne(h.line) : h.line)]);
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
 * @param {{notes?: {name: string, text: string}[], facts?: string[], quirks?: string}|null} [story] What this story has changed (see erasureTaken)
 * @returns {{arc: string, uid: number, title: string, pace: string, step: number, steps: number, label: string, moved: number, held: boolean, over: boolean, said?: boolean, told?: boolean, passed: number,
 *   here: string[], shown: string[], near?: string[], seen?: string[], text: string}|null} null when no event of the period is under way or over by the story's clock. `here` are the
 *   labels of the fronts left out because the player is on them, `shown` those sent, `near` and `seen` who could join the player's front, `text` the note ('' when
 *   every front with a line is one the player is on, and nobody could join it)
 */
export function frontsNow(timetables, trail, era, present, cfg = FRONTS_DEFAULTS, on = new Set(), who = null, story = null) {
    const lost = erasureTaken(story);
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
    // The front canon has the player's own character on is not told as somewhere else: they are where the player is.
    const own = playedNames(who), theirs = f => own.some(n => f.people.has(n));
    // Nor is anybody told as doing something who is dead in this story. Only those who belong to this battle: with somebody who died before
    // it ("Star's old squadron", "Toga, who thinks of Jin") the lines reckon already.
    const people = [...new Set([...arc.fronts.flatMap(f => [...f.people]), ...arc.help.flatMap(h => h.members).map(normalizeName)])], part = new Set(people.flatMap(n => [n, ...(who?.alias?.(n) ?? []).map(normalizeName)]));
    const dead = deadOf(story, who, people.map(n => n.replace(/(?<!\p{L})\p{Ll}/gu, c => c.toUpperCase())));
    // Where canon has let them die by this stage, the lines say it rightly as they stand: "find her motionless in the woods".
    const acts = needsDead(deadBeforeCanon(dead.filter(n => part.has(normalizeName(n)) && !RE_MANY.test(n)), era, code => { const line = timetables.get(era) ?? [], at = line.findIndex(x => x.codeStep.has(code)), now = line.indexOf(arc); return at >= 0 && (at < now || (at === now && arc.codeStep.get(code).step <= progress.step)); }));
    const told = text => withoutDead(withoutPlayed(spoken(text ?? '', arc.edits, on, lost), who), acts), nowOf = f => (here.has(f.id) || theirs(f) ? '' : told(step.now[f.id]));
    for (const f of arc.fronts) {
        if (here.has(f.id) || theirs(f)) continue;
        // (With nothing left of a front, what is heard of it from afar is the blows of somebody who is dead.)
        const now = nowOf(f), seen = !now && step.now[f.id] && withoutPlayed(step.now[f.id], who) ? '' : told(step.far[f.id]);
        if (now) lines.push(`- ${labelOf(f)}: ${now}`);
        if (seen) far.push(seen);
    }
    const shown = arc.fronts.filter(f => nowOf(f)).map(labelOf);
    const title = applyEdits(arc.title, arc.edits, on);
    const help = helpNow(arc, progress, trail, here, present, on, who, story, dead.map(normalizeName));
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
        `[Elsewhere right now: ${title.replace(/\.$/, '')}. What is happening at this moment on the fronts the current scene is not on. Background for the narrator: nobody in the current scene knows any of it unless they can see or hear it from where they are, or word reaches them. Where the story has already changed what happened to these people, where they are or whether they came at all, the story wins. So it does where it is already past this moment, or where this reply lets time go by.]`,
        ...lines,
        ...(far.length ? [`Seen or heard from a distance: ${far.join(' ')}`] : []),
    ].join('\n');
}
