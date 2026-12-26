/**
 * The picture of the episode the story is in, for the top of the notebook's first page. The extension brings none: they
 * lie in SillyTavern's own picture folder (user/images/MHA-Episodes), and the file name starts with the code that the
 * bot writes for the scene (MHA-05 with Scene=03.04 is episode 3 of MHA-05):
 *   MHA-05.03 - The obstacle course.jpg      the whole episode; what follows the code is for people only
 *   MHA-05.03.09 - Mine field.jpg            from the ninth scene of that episode on
 *   MHA-18.04.01-06, 08-10 - Hawks and Jin.jpg   in these scenes only: the rest of the episode is somewhere else
 * It is shown only while the bot says which scene of the story it is playing. In a scene of the player's own, or in one
 * no picture fits, there is none, and the picture of the place takes its turn (places.js). Nothing here is sent to the bot.
 */
export const EPISODE_FOLDER = 'MHA-Episodes';
const TYPES = /\.(?:png|jpe?g|webp|gif|avif|bmp)$/i;
const CODE = /^\s*(MHA[ _-](?:FILM[ _-]|VIG[ _-](?:FB[ _-])?)?\d{2})[\s._·-]+(\d{1,3})(?:[._](\d{1,3}(?:-\d{1,3})?(?:\s*,\s*\d{1,3}(?:-\d{1,3})?)*))?(?!\d)/i;

/** "MHA-05.03 - The obstacle course.jpg" → its period, episode and scenes; null when the name has no code. */
export function readEpisodeFile(file) {
    const text = String(file ?? ''), [, era, chapter, said] = (TYPES.test(text) && CODE.exec(text)) || [];
    if (!era) return null;
    // One number alone means "from here on"; a range or a list means these scenes only.
    const parts = String(said ?? 0).split(',').map(p => p.trim().split('-').map(Number)), open = parts.length === 1 && parts[0].length === 1;
    const spans = parts.map(([a, b]) => [a, open ? Infinity : b ?? a]);
    return { file: text, era: era.toUpperCase().replace(/[ _]/g, '-'), chapter: Number(chapter), from: spans[0][0], open, spans };
}

/** Sorts the files by episode. `strangers` are pictures whose name has no code. */
export function sortEpisodes(files) {
    const episodes = new Map(), strangers = [];
    for (const file of files) {
        const pic = readEpisodeFile(file);
        if (!pic) { if (TYPES.test(String(file))) strangers.push(file); continue; }
        const key = `${pic.era}.${pic.chapter}`;
        episodes.set(key, [...(episodes.get(key) ?? []), pic].sort((a, b) => a.from - b.from));
    }
    return { episodes, strangers };
}

/** The picture for a scene code such as "03.04": one for just this scene, else the last whose scene has been reached, or null. */
export function chooseEpisode(episodes, era, code) {
    const [, chapter, position] = /^(\d+)\.(\d+)$/.exec(code ?? '') ?? [];
    if (!chapter) return null;
    const at = Number(position), fits = (episodes.get(`${era}.${Number(chapter)}`) ?? []).filter(p => p.spans.some(([a, b]) => at >= a && at <= b));
    return fits.findLast(p => !p.open) ?? fits.at(-1) ?? null;
}
