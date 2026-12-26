/**
 * The picture of the place the scene is in, for the top of the notebook's first page. The extension brings none: they
 * lie in SillyTavern's own picture folder (user/images/MHA-Places), and the file name says where and when:
 *   Heights Alliance.png                  the place, whenever nothing better fits
 *   U.A. High School [MHA-19].png         from that period on, until the next dated picture
 *   Jaku City [MHA-18 to MHA-22].png      in these periods only
 *   Heights Alliance - Common room.png    a spot inside the place
 *   Any - Rooftop.png                     such a spot wherever the books and the pictures know nothing closer
 *   My own agency.png                     a place of the player's own, by the words of the location line
 * A picture of another place is never shown for this one; the bigger place around it is, under its own name.
 * Nothing here is sent to the bot.
 */
import { choosePicture, plainName, readFileName } from './pictures.js';
import { periodNumber, placeNamed, placesOfLocation } from './world.js';

export const PLACE_FOLDER = 'MHA-Places';
const ANY = 'any';
/** U.A.'s grounds are written with Greek letters too: "Ground β". */
const GREEK = { α: 'alpha', β: 'beta', γ: 'gamma', ω: 'omega' };
const latin = text => String(text ?? '').replace(/[αβγω]/gi, x => GREEK[x.toLowerCase()]);
const plain = text => plainName(latin(text)).replace(/\bu a\b/g, 'ua');
const holds = (text, words) => ` ${text} `.includes(` ${words} `);

/** Words for one kind of spot: a picture of a "Hallway" is right where the location line says "corridor". */
const ALIKE = [
    /\b(?:hall ?ways?|corridors?|passage ?ways?)\b/, /\b(?:stairs?|stair ?(?:wells?|cases?|ways?))\b/, /\broof ?(?:tops?)?\b/, /\b(?:gates?|gateway)\b/, /\b(?:court ?yards?|gardens?|yard)\b/, /\b(?:cafeteria|canteen|dining (?:room|hall|area))\b/, /\b(?:arena|ring)\b/, /\b(?:alleys?|alley ?ways?|back ?streets?)\b/,
    /\b(?:baths?|bath ?(?:room|house)s?|showers?|hot springs?|onsen)\b/, /\b(?:(?:locker|changing|dressing) rooms?)\b/, /\bkitchens?\b/, /\b(?:living rooms?|sitting rooms?)\b/, /\b(?:common (?:room|area|space)s?|lounges?)\b/,
    /\b(?:bed ?rooms?|dorm rooms?)\b/, /\b(?:hospitals?|clinics?|infirmary|medical (?:bay|ward|wing)|(?:patient|recovery|hospital) rooms?)\b/, /\b(?:waiting|prep|preparation|ready) rooms?\b/, /\b(?:streets?|roads?|avenue|crosswalk|intersection|sidewalk)\b/, /\b(?:crossings?|crosswalk|intersection)\b/,
    /\b(?:shops?|stores?|konbini|supermarket)\b/, /\b(?:cafes?|coffee ?(?:shop|house)s?|diners?|restaurants?)\b/, /\b(?:trains?\b(?! stations?\b)|shinkansen\b|carriage\b)/, /\b(?:(?<!\b(?:police|fire|gas|power) )stations?|platforms?)\b/, /\b(?:warehouses?|depots?|storage (?:hall|facility|units?|rooms?|bay))\b/,
    /\b(?:woods?|woodlands?|forests?|tree line|treeline)\b/, /\b(?:tunnels?|sewers?|storm (?:drains?|mains?)|drainage|culverts?)\b/, /\b(?:police stations?|precincts?)\b/, /\b(?:interrogation|interview) rooms?\b/, /\b(?:meeting|briefing|conference|council|board) (?:rooms?|chambers?)\b/, /\b(?:apartments?|flat)\b/,
    /\b(?:vans?|cars?|taxis?|limousines?|back seat)\b/, /\b(?:beach|shore|shoreline|waterfront)\b/, /\b(?:harbou?rs?|docks?|piers?|ports?)\b/, /\b(?:ruin(?:s|ed)?|rubble|wreckage|debris|craters?|destroyed|devastated|shattered|collapsed|level(?:l)?ed|flattened)\b/, /\b(?:outside|exterior|front (?:door|steps)|street ?front|store ?front|facade)\b/, /\b(?:entrance(?: hall)?(?! (?:plaza|gates?|exams?|path))|entry(?: ?way)?|lobby|foyer|genkan|shoe lockers?)\b/, /\b(?:labs?|laborator(?:y|ies))\b/, /\b(?:cells?|holding cells?)\b/, /(?<!\b(?:car|theme|water|amusement) )\bparks?\b/, /\boffices?\b/,
    /\bhelicopters?\b/, /\b(?:bus|buses|coach)\b(?! stops?\b)/, /\bclass ?rooms?\b/, /\b(?:gyms?|gymnasiums?|training (?:room|hall)s?)\b/, /\bbasements?\b/, /\b(?:bars?|pubs?|izakaya)\b/, /\b(?:bridges?|viaducts?)\b/, /\b(?:high ?ways?|express ?ways?|free ?ways?|overpass(?:es)?|interchange)\b/, /\b(?:mountains?|mountain ?side|ridges?|cliffs?|slopes?|peaks?)\b/,
    /\b(?:hide ?outs?|safe ?houses?|lairs?|(?:abandoned|derelict|ruined) (?:buildings?|houses?|factory|office))\b/, /\b(?:vestige (?:world|realm|space|void|plane)|inside one for all|mindscape)\b/, /\b(?:shrines?|temples?)\b/,
];
/** General pictures of open ground. A known place outdoors looks like itself: Hosu's streets like Hosu, a ridge in the Beast's Forest like the forest. */
const OPEN_GROUND = /\b(?:streets?|roads?|mountains?|forests?|woods?|beach|parks?|bridges?|highways?|ruins?|harbou?rs?)\b/;
/** Places with a look of their own all the way through: a general rooftop or corridor would be a wrong picture there. */
const OWN_LOOK = ['U.A. High School', 'flying U.A.', 'Troy', 'I-Island', 'Tartarus', 'Symbol of Paradise', 'Gunga Mountain Villa', 'Gigantomachia\'s Back'].map(plain);

/** Whose home it is: "Gran Torino's Flat", "Shoto's House", "Bakugo Household". The second list lives in a flat. */
const HOMES = [
    ['Todoroki estate', 'todoroki|shoto|fuyumi|natsuo|endeavor|enji'], ['Yaoyorozu estate', 'yaoyorozu|momo'], ['Bakugo house', 'bakugo|katsuki|mitsuki'], ['Jiro family home', 'jiro|kyoka'], ['Shimura family home', 'shimura|tenko'],
    ['Midoriya apartment', 'midoriya|izuku|inko', true], ['Uraraka apartment', 'uraraka|ochaco', true], ['Gran Torino residence', '(?:gran )?torino', true],
].map(([place, who, flat]) => [place, new RegExp(`\\b(?:${who})(?:['’]s?)?\\s+(?:family\\s+)?(?:house(?:hold)?|home|residence|mansion|estate|place${flat ? '|flat|apartment' : ''})\\b(?!\\s+agency)`, 'gi')]);
const homes = text => HOMES.reduce((line, [place, home]) => line.replace(home, place), text);

/** The line without where somebody is only going: "Expressway (en route to Central Hospital)" is the expressway, "Bus to the U.S.J." the bus. */
const hereOnly = location => homes(latin(location)).replace(/\b(trains?|shinkansen|bus|van|car|taxi|limousine|helicopter)\s+(?:back\s+)?(?:to|towards?|for)\b[^→>»›|)]*/gi, '$1 ').replace(/\bcar(?:riage)?\s*(?:no\.?\s*)?#?\d+\b/gi, 'carriage').replace(/\b(?:en route|on (?:the|their|his|her) way|heading|headed|bound for)\b[^→>»›|)]*/gi, ' ')
    // A bare "UA" is the school.
    .replace(/(^|[→>»›|,(])\s*U\.?\s?A\.?(?=\s*(?:$|[→>»›|,)]|campus|grounds))/gi, '$1 U.A. High School');

/**
 * Places canon destroys, and from when on: a picture without a date shows them as they were, so from then on only a dated
 * one is right. The player's story comes first, though: whoever names a room of a building that is a ruin in canon, and
 * says nothing of ruins, plays in one that still stands.
 */
const BUILDINGS = { 'Kamino Nomu warehouse': 'MHA-10', 'Central Tower': 'MHA-17', 'Gunga Mountain Villa': 'MHA-19', 'Upper East Wing': 'MHA-19', 'great hall': 'MHA-19', 'underground sanctuary': 'MHA-19', 'Jaku General Hospital': 'MHA-19', 'Garaki\'s laboratory': 'MHA-19', 'Tartarus': 'MHA-19', 'Tartarus cell blocks': 'MHA-19', 'Tartarus visiting room': 'MHA-19', 'SS Mall': 'MHA-VIG-05', 'Onomura Pharma': 'MHA-VIG-07' };
const GROUNDS = { 'Deika City': 'MHA-17', 'Shopping District': 'MHA-17', 'front lawn': 'MHA-19', 'Jaku City': 'MHA-19', 'All Might statue': 'MHA-19', 'Haibori Woods': 'MHA-21', 'Tokyo Sky Egg': 'MHA-VIG-07' };
const GONE = new Map([[BUILDINGS, true], [GROUNDS, false]].flatMap(([list, building]) => Object.entries(list).map(([name, from]) => [plain(name), { from: periodNumber(from), building }])));
const RUINED = /\b(?:ruin(?:s|ed)?|rubble|wreck(?:s|ed|age)?|debris|craters?|destroyed|devastated|shattered|collapsed|level(?:l)?ed|flattened|burned|burnt|scorched|breached|abandoned|remains|former)\b/;
const INDOORS = /\b(?:rooms?|halls?|hall ?ways?|corridors?|stairs?|stair ?(?:wells?|cases?)|lobby|offices?|kitchen|suites?|quarters|chambers?|wards?|floors?|basement|cells?|labs?|laboratory|lounge|library|wing|sanctuary|tunnels?|level|cafeteria|elevator|balcony)\b/;

/** The right one of a place's pictures, or of one spot in it. */
function pick(key, spot, pics, steps, era) {
    const pic = choosePicture(pics, { era, lasting: true }), gone = GONE.get(key);
    if (!pic || !gone || !(periodNumber(era) >= gone.from) || RUINED.test(spot)) return pic;
    const line = steps.join(' ');
    if (gone.building && INDOORS.test(line) && !RUINED.test(line)) return pics.find(p => !p.era && !p.code) ?? null;
    return pic.era ? pic : null;
}

/** "Musutafu → U.A. High School → Hallway" → its steps, the biggest first. */
export function stepsOf(location) {
    const text = String(location ?? ''), big = text.split(/\s*(?:→|->|>|»|›|\|)\s*/).filter(x => x.trim());
    return (big.length > 1 ? big : text.split(/\s*[,;/]\s*|\s+[-–—]\s+/)).map(plain).filter(Boolean);
}

/** "Heights Alliance - Common room [MHA-10].png" → the file as pictures.js reads it, with its place and spot apart. */
export function readPlaceFile(file) {
    const pic = readFileName(file);
    if (!pic) return null;
    const [, place, spot] = /^(.+?)\s+[-–—]\s+(.+)$/.exec(pic.name) ?? [null, pic.name, ''];
    return { ...pic, place, spot, label: !spot ? place : plain(place) === ANY ? spot : `${place} · ${spot}` };
}

/**
 * Sorts the files by the place they show.
 * @returns {{places: Map<string, {own: boolean, name: string, pics: object[], spots: Map<string, object[]>}>, own: string[]}} `own`: files whose place the books do not know
 */
export function sortPlaces(files, index) {
    const places = new Map(), own = [];
    for (const file of files) {
        const pic = readPlaceFile(file);
        if (!pic) continue;
        const name = plain(pic.place), known = name === ANY ? ANY : placeNamed(index, pic.place), key = known ? plain(known) : name;
        if (!key) continue;
        if (!known) own.push(file);
        const place = places.get(key) ?? places.set(key, { own: !known, name: key, pics: [], spots: new Map() }).get(key);
        if (!pic.spot) place.pics.push(pic);
        else place.spots.set(plain(pic.spot), [...(place.spots.get(plain(pic.spot)) ?? []), pic]);
    }
    return { places, own };
}

/** What follows one of these says where the spot is, not what it is: "roof of the warehouse", "hallway outside the kitchen". */
const ASIDE = / (?:of|outside|near|behind|above|below|under|beneath|overlooking|beside|by|next to|leading|facing|atop|along|off|between|across|in front) /;

/**
 * How well a spot's name fits a step of the location line; null when it does not. What a phrase is about stands at its
 * end ("warehouse roof" is a roof). The place's own name is no word for a spot: "Jaku General Hospital" is not its ward.
 */
function fits(spot, step, own) {
    const words = spot.split(' ');
    // "Izuku's bedroom" is "Izuku's room".
    if (/ s room$/.test(spot)) step = step.replace(/ s (?:bed|dorm) ?room\b/g, ' s room');
    const parts = step.split(ASIDE);
    for (let i = 0; i < parts.length; i++) {
        const text = ` ${parts[i]} `, at = text.lastIndexOf(` ${spot} `);
        if (at >= 0) return { part: i, end: at + spot.length, exact: 1, spot };
        // "Kirishima's room" in "Eijiro Kirishima's dorm room": the same words in the same order.
        let next = 0;
        for (const word of parts[i].split(' ')) if (word === words[next]) next++;
        if (words.length > 1 && next === words.length) return { part: i, end: text.lastIndexOf(` ${words.at(-1)} `) + words.at(-1).length, exact: 0.5, spot };
        const rest = own ? text.replace(` ${own} `, ' '.repeat(own.length + 2)) : text;
        const alike = ALIKE.filter(kind => new RegExp(`(?:${kind.source})$`).test(spot)).map(kind => [...rest.matchAll(new RegExp(kind, 'g'))].at(-1)).filter(Boolean).map(m => m.index + m[0].length - 1);
        if (alike.length) return { part: i, end: Math.max(...alike), exact: 0, spot };
    }
    return null;
}
const better = (a, b) => a.fit.part - b.fit.part || b.fit.end - a.fit.end || b.fit.exact - a.fit.exact || b.fit.spot.length - a.fit.spot.length;

/** The picture of a spot of this place: the last step that names one counts. Steps before `from` are the way there. */
function spotPicture(place, steps, from, era, names = [], wanted = () => true) {
    if (!place?.spots.size) return null;
    for (let i = steps.length - 1; i >= Math.max(0, from); i--) {
        const own = i === from ? names.filter(n => n && holds(steps[i], n)).sort((a, b) => b.length - a.length)[0] : '';
        const found = [...place.spots].map(([spot, pics]) => ({ fit: fits(spot, steps[i], own), spot, pics })).filter(x => x.fit && wanted(x.fit, i)).sort(better);
        for (const x of found) { const pic = pick(place.name, x.spot, x.pics, steps, era); if (pic) return pic; }
    }
    return null;
}

/**
 * The picture for a location line, or null.
 * @param {ReturnType<typeof sortPlaces>['places']} pictures
 * @param {{location: string, era: string|null, index?: object, wording?: object}} at `index` and `wording`: the world book's places
 */
export function choosePlace(pictures, { location: line, era, index, wording }) {
    const location = hereOnly(line), steps = stepsOf(location);
    if (!steps.length || !pictures.size) return null;
    const nameIn = (names, i) => names.filter(n => n && holds(steps[i], n)).sort((a, b) => b.length - a.length)[0] ?? '';
    const lastStep = names => steps.findLastIndex((_, i) => nameIn(names, i));
    const said = (index ? placesOfLocation(index, location, era, wording) : []).map(p => ({ key: plain(p.name), names: p.names.map(plain), tier: p.tier, around: p.around.map(plain) }));
    // "Takoba National Stadium" does not name the "stadium" of U.A.: a name inside a longer one of another place is none.
    const inside = (p, i) => said.some(q => q !== p && nameIn(q.names, i).length > nameIn(p.names, i).length && holds(nameIn(q.names, i), nameIn(p.names, i)));
    const met = said.map(p => ({ ...p, step: steps.findLastIndex((_, i) => nameIn(p.names, i) && !inside(p, i)) })).filter(p => p.step >= 0 || lastStep(p.names) < 0);
    // "Todoroki estate → Shoto's room" is not his dorm room: a room met by a lesser name must not lie in another known place.
    const found = met.filter(p => {
        if (p.tier < 4 || lastStep([p.key]) >= 0) return true;
        const [last] = met.filter(q => q !== p && q.step >= 0 && q.step < p.step).sort((a, b) => b.step - a.step || b.tier - a.tier);
        return !last || p.around.includes(last.key) || last.around.includes(p.key);
    });
    // The more exact page wins; of two equally exact ones, the one the line ends with.
    found.sort((a, b) => b.tier - a.tier || b.step - a.step);
    // A place of the player's own, unless the line goes on to one the books know.
    const mine = [...pictures.values()].filter(p => p.own && p.name.length > 2).map(p => ({ key: p.name, names: [p.name], tier: 5, step: lastStep([p.name]), around: found.flatMap(f => [f.key, ...f.around]) }))
        .filter(p => p.step >= 0 && p.step >= (found[0]?.step ?? -1)).sort((a, b) => b.step - a.step || b.key.length - a.key.length);
    const all = [...mine, ...found], at = all[0], picture = key => pick(key, '', pictures.get(key)?.pics, steps, era);
    // "Jaku General Hospital → Morgue": the book files the word under the laboratory below, or only guesses at a place. A picture made for just that spot is right.
    if (at && at.tier >= 4 && lastStep([at.key]) < 0) for (const q of all.slice(1)) {
        const spot = q.step >= 0 && spotPicture(pictures.get(q.key), steps, q.step, era, q.names, (fit, i) => fit.exact === 1 && (at.step < 0 || (i === at.step && holds(fit.spot, nameIn(at.names, i)))));
        if (spot) return spot;
    }
    // "Second-floor hallway", "hallway outside Kirishima's room": a hallway of the building, not the room the line names it by.
    if (at && at.step >= 0 && at.around.length && /(?:room|alley)$/.test(at.key)) {
        const [first] = steps[at.step].split(ASIDE), name = nameIn(at.names, at.step), end = holds(first, name) ? ` ${first} `.lastIndexOf(` ${name} `) + name.length : -1;
        const spot = (end < 0 || !holds(first, at.key)) && !spotPicture(pictures.get(at.key), steps, at.step, era, at.names, (fit, i) => i > at.step || fit.part === 0) && spotPicture(pictures.get(at.around[0]), steps, at.step, era, [], (fit, i) => i > at.step || (fit.part === 0 && fit.end > end));
        if (spot) return spot;
    }
    if (at) {
        const spot = spotPicture(pictures.get(at.key), steps, at.step, era, at.names)
            // A corridor outside a classroom belongs to the school. A building with spots of its own keeps to those.
            ?? (at.tier === 4 && at.around.length && !pictures.get(at.key)?.spots.size ? spotPicture(pictures.get(at.around[0]), steps, at.step + (picture(at.key) ? 1 : 0), era) : null);
        if (spot) return spot;
        if (at.tier >= 4 && picture(at.key)) return picture(at.key);
    }
    const strict = at && [at.key, ...at.around].some(key => OWN_LOOK.includes(key));
    const any = strict ? null : spotPicture(pictures.get(ANY), steps, at && at.tier > 2 ? at.step + 1 : 0, era);
    if (any && !(at && picture(at.key) && OPEN_GROUND.test(plain(any.spot)))) return any;
    for (const p of all) if (picture(p.key)) return picture(p.key);
    for (const key of all.flatMap(p => p.around)) if (picture(key)) return picture(key);
    return any;
}
