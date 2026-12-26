/**
 * MHA - Helper Bot Extension — the places on the map of Japan.
 *
 * Where each lies and what has become of it from period to period, in short words of our own from the world lorebook.
 * `lon`, `lat`: where the pin goes. `sure: false`: canon gives a region or a distance and no spot; `guess`: canon says nothing of it at all.
 * `near`: on the close-up of Tokyo and its coast. `names`: what the world book or a location line calls it and what lies in it.
 * `side`: on which side of the pin its name stands: left, right, up or down.
 * `log`: from which period on a place is as the line says. States: quiet, uneasy, fight, ruins, hold (stronghold or shelter), build.
 *   `fight` names what happens there in the events of that very period (see fronts.js): event → its fronts at this place. Before the event
 *   the place is still as the line before said; `after` is how it stands once the event is over. With `hidden` there is no pin: never, 'before' the event, or 'until over'.
 *   `if`: other words where a what-if holds (see whatif.js).
 */
export const PLACES = [
    {
        id: 'musutafu', name: 'Musutafu · U.A.', lon: 138.4, lat: 34.98, sure: false, near: true, side: 'left', at: 'U.A. High School',
        names: ['musutafu', 'u.a. high school', 'u.a.', 'ua high school', 'flying u.a.', 'heights alliance', 'unforeseen simulation joint', 'u.s.j.', 'usj', 'ground beta', 'ground gamma', 'takoba municipal beach park'],
        log: [
            { from: 'MHA-VIG-FB-05', state: 'quiet', text: 'An ordinary city in Shizuoka Prefecture, with U.A. High School on its hill.' },
            { from: 'MHA-04', state: 'fight', text: 'The League of Villains attacks Class 1-A at the Unforeseen Simulation Joint, U.A.\'s rescue ground.', fight: { usj: ['allmight', 'entrance', 'plaza', 'flood', 'mountain', 'landslide', 'ruins', 'outer'] }, after: { state: 'quiet', text: 'Quiet again. But villains got into the U.S.J., and nobody at U.A. has forgotten it.' } },
            { from: 'MHA-05', state: 'quiet', text: 'An ordinary city, and U.A. on its hill. The school has been careful since the attack on the U.S.J.' },
            { from: 'MHA-10', state: 'quiet', text: 'The students live on campus now, in the dormitories of Heights Alliance. Visitors are checked at the gate.' },
            { from: 'MHA-19', state: 'hold', text: 'U.A. is a fortress and a shelter. Families live in temporary housing on the school grounds.' },
            { from: 'MHA-22', state: 'fight', text: 'The school has left the ground. U.A. flies as a fortress, to keep Shigaraki off the earth he could decay.', fight: { 'final-war-opening': ['ua'], 'final-war-merging': ['ua'], 'final-war-end': ['katsuki', 'rooftop'] }, after: { state: 'ruins', text: 'The fight over flying U.A. is over, and rescuers bring its people down.' } },
            { from: 'MHA-23', state: 'build', text: 'U.A. is back on its hill. Lessons, exams and graduations go on between the scaffolds.' },
            { from: 'MHA-24', state: 'quiet', text: 'The school stands as it did, with another generation in its classrooms.' },
        ],
    },
    {
        id: 'kamino', name: 'Kamino Ward', lon: 139.64, lat: 35.45, near: true, side: 'right', at: 'Kamino Ward',
        names: ['kamino ward', 'kamino', 'ground zero', 'league bar', 'league\'s bar'],
        log: [
            { from: 'MHA-VIG-FB-05', state: 'quiet', text: 'An ordinary, busy ward of Yokohama.' },
            { from: 'MHA-08', state: 'quiet', text: 'An ordinary ward of Yokohama, to look at. The League of Villains has its bar here.' },
            { from: 'MHA-09', state: 'fight', text: 'Heroes raid the League\'s bar and its Nomu warehouse. Then All Might meets All For One in the open street.', fight: { kamino: ['bar', 'street', 'factory', 'students'] }, after: { state: 'ruins', text: 'The blocks round the warehouse are flattened. All Might won here, and it was his last fight.', if: { KAMINO_AFO: 'The blocks round the warehouse are flattened. All Might died here.', KAMINO_TOMURA: 'The blocks round the warehouse are flattened. All Might died here.' } } },
            { from: 'MHA-10', state: 'ruins', text: 'Rubble, cordons and the first rebuilding. In time a square is laid out where the duel ended, with a bronze statue of All Might, his fist raised.', if: { KAMINO_AFO: 'Rubble, cordons and the first rebuilding, where All Might died.', KAMINO_TOMURA: 'Rubble, cordons and the first rebuilding, where All Might died.' } },
            { from: 'MHA-19', state: 'ruins', text: 'People have defaced the statue of All Might. A sign round its neck mocks him for not being there.', if: { KAMINO_AFO: 'The square where All Might died. Few people come here now.', KAMINO_TOMURA: 'The square where All Might died. Few people come here now.' } },
            { from: 'MHA-22', state: 'fight', text: 'Shoto and Iida stand against Dabi at the old battlefield, now called Ground Zero.', fight: { 'final-war-opening': ['kamino'], 'final-war-merging': ['todoroki'] }, after: { state: 'ruins', text: 'Burnt a second time. The statue of All Might has melted in Dabi\'s fire.', if: { KAMINO_AFO: 'Burnt a second time, by Dabi\'s fire.', KAMINO_TOMURA: 'Burnt a second time, by Dabi\'s fire.' } } },
            { from: 'MHA-23', state: 'build', text: 'Burnt a second time in the final war, and cleared a second time.' },
            { from: 'MHA-24', state: 'quiet', text: 'All Might\'s statue stands again, among figures of ordinary people who raise their fists as he does.', if: { KAMINO_AFO: 'The ward is whole again.', KAMINO_TOMURA: 'The ward is whole again.' } },
        ],
    },
    {
        id: 'hosu', name: 'Hosu City', lon: 139.2, lat: 35.66, sure: false, near: true, side: 'left', at: 'Hosu City', names: ['hosu city', 'hosu'],
        log: [
            { from: 'MHA-VIG-FB-05', state: 'quiet', text: 'A dense city in Tokyo: bright main streets, and dark alleys right behind them.' },
            { from: 'MHA-05', state: 'quiet', text: 'More heroes than usual are on patrol. The Hero Killer hunts here.' },
            { from: 'MHA-06', state: 'fight', text: 'Nomu tear through the streets, and in an alley three students face the Hero Killer.', fight: { 'hosu-night': ['alley', 'izuku', 'shoto', 'torino', 'endeavor', 'street', 'league'] }, after: { state: 'ruins', text: 'The fires are out and the Nomu are caught. The Hero Killer is under arrest.', if: { STAIN_FREE: 'The fires are out and the Nomu are caught. The Hero Killer got away.' } } },
            { from: 'MHA-07', state: 'quiet', text: 'Back to everyday life. People still talk about the night of the Nomu and the Hero Killer.' },
            { from: 'MHA-19', state: 'uneasy', text: 'Empty main streets and shutters down. Most people have gone to the shelters.' },
            { from: 'MHA-23', state: 'quiet', text: 'People are back in the tight streets of Hosu.' },
        ],
    },
    {
        id: 'hospital', name: 'Central Hospital', lon: 139.56, lat: 35.65, sure: false, near: true, side: 'up', at: 'Central Hospital', names: ['central hospital'],
        log: [
            { from: 'MHA-VIG-FB-05', state: 'quiet', text: 'The great hospital in Tokyo where wounded heroes are brought.' },
            { from: 'MHA-19', state: 'hold', text: 'The wards are full of heroes and students from the raids. In secret, Kurogiri is held here too.', if: { KUROGIRI_FREE: 'The wards are full of heroes and students from the raids.' } },
            { from: 'MHA-22', state: 'fight', text: 'Spinner leads a crowd against the doors. A handful of heroes and police hold them.', fight: { 'final-war-opening': ['hospital'], 'final-war-merging': ['hospital'], 'final-war-end': ['hospital'] }, after: { state: 'hold', text: 'The riot is over. The wounded of both sides lie inside.' } },
            { from: 'MHA-23', state: 'hold', text: 'Full of the wounded of the final war. The riot was put down.' },
            { from: 'MHA-24', state: 'quiet', text: 'An ordinary hospital again, as far as a famous one can be.' },
        ],
    },
    {
        id: 'naruhata', name: 'Naruhata', lon: 139.92, lat: 35.69, sure: false, near: true, side: 'right', at: 'Naruhata', names: ['naruhata'],
        log: [
            { from: 'MHA-VIG-FB-01', state: 'quiet', text: 'A district of Tokyo with more trouble than heroes. Thieves are often gone before one arrives.' },
            { from: 'MHA-VIG-03', state: 'ruins', text: 'The wreckage by the station is fenced off after a kaiju attack. Rebuilding has begun.' },
            { from: 'MHA-VIG-08', state: 'fight', text: 'The lockdown: bombings, then a blackout over several kilometres, with police and Pro Heroes in the streets.' },
            { from: 'MHA-VIG-09', state: 'build', text: 'The lockdown is over. The inquiry has more questions than answers.' },
            { from: 'MHA-00', state: 'quiet', text: 'Locals remember the lockdown of some years ago. To everyone else it is old news.' },
            { from: 'MHA-19', state: 'uneasy', text: 'Few windows are lit. Neighbours who stayed guard their own block.' },
            { from: 'MHA-23', state: 'quiet', text: 'An ordinary district again, with more than one hard time behind it.' },
        ],
    },
    {
        id: 'skyegg', name: 'Tokyo Sky Egg', lon: 139.95, lat: 35.56, sure: false, near: true, side: 'right', at: 'Tokyo Sky Egg', names: ['tokyo sky egg', 'sky egg'],
        log: [
            { from: 'MHA-VIG-FB-01', state: 'quiet', text: 'A great domed arena for concerts and shows.' },
            { from: 'MHA-VIG-06', state: 'fight', text: 'Bombs go off during Captain Celebrity\'s farewell show, with the dome full of people.' },
            { from: 'MHA-VIG-07', state: 'ruins', text: 'All Might set the falling dome down whole, and everyone inside lived.' },
            { from: 'MHA-00', hidden: true },
        ],
    },
    {
        id: 'mall', name: 'Kiyashi Ward mall', lon: 139.36, lat: 35.5, sure: false, near: true, side: 'left', at: 'Kiyashi Ward Shopping Mall', names: ['kiyashi ward shopping mall', 'kiyashi ward', 'kiyashi'],
        log: [
            { from: 'MHA-07', state: 'quiet', text: 'One of the biggest malls around: crowded, loud and easy to get lost in.' },
            { from: 'MHA-08', state: 'quiet', text: 'Class 1-A shops here just before the training camp, and Shigaraki sits down beside Izuku.' },
            { from: 'MHA-09', state: 'quiet', text: 'Open again. People remember who walked through here unnoticed.' },
            { from: 'MHA-19', state: 'uneasy', text: 'Hardly anyone goes shopping since the breakout. The halls are dark.' },
            { from: 'MHA-23', state: 'quiet', text: 'The crowds come back, shop by shop.' },
        ],
    },
    {
        id: 'torino', name: 'Gran Torino', lon: 138.5, lat: 35.66, sure: false, near: true, side: 'up', at: 'Gran Torino\'s residence', names: ['gran torino residence', 'gran torino\'s residence', 'gran torino\'s house', 'gran torino\'s apartment'],
        log: [
            { from: 'MHA-06', state: 'quiet', text: 'One cramped room in Yamanashi, and an old man who only acts senile.' },
            { from: 'MHA-19', state: 'quiet', text: 'Nobody is home. Gran Torino was badly hurt at Jaku.', if: { TORINO_WHOLE: 'One cramped room in Yamanashi. Its owner has more to do than in years.' } },
            { from: 'MHA-23', hidden: true },
        ],
    },
    {
        id: 'fuji', name: 'Mount Fuji', lon: 138.73, lat: 35.36, near: true, side: 'left', at: 'Mount Fuji', names: ['mount fuji', 'mt. fuji', 'mt fuji'],
        log: [
            { from: 'MHA-22', state: 'fight', text: 'The last fight of the war: Izuku against Shigaraki at the foot of the mountain.', fight: { 'final-war-end': ['izuku'] }, after: { state: 'quiet', text: 'The final war ended here.' }, hidden: 'before' },
            { from: 'MHA-23', state: 'quiet', text: 'The final war ended at its foot.' },
        ],
    },
    {
        id: 'troy', name: 'Troy', lon: 138.13, lat: 35.17, sure: false, near: true, side: 'left', at: 'Troy', names: ['troy'],
        log: [
            { from: 'MHA-21', state: 'hold', text: 'A fortress built in haste, some thirty kilometres from U.A. Class 1-A lives and trains here before the war.' },
            { from: 'MHA-22', state: 'fight', text: 'The trap. Cages rise around the villains, gates split them up, and Fat Gum\'s team holds those who stay.', fight: { 'final-war-opening': ['troy'], 'final-war-merging': ['troy'] }, after: { state: 'quiet', text: 'The trap has done its work, and the war has moved on to other places.' } },
            { from: 'MHA-23', state: 'quiet', text: 'Its purpose is served. From the mountain opposite, the cities below already look normal.' },
        ],
    },
    {
        id: 'stadium', name: 'Takoba National Stadium', lon: 138.72, lat: 35.13, sure: false, guess: true, near: true, side: 'right', at: 'Takoba National Stadium', names: ['takoba national stadium', 'takoba stadium'],
        log: [
            { from: 'MHA-10', state: 'quiet', text: 'About fifteen hundred students sit the provisional license exam here.' },
            { from: 'MHA-11', state: 'quiet', text: 'A big, closed arena, far from any houses. The license exams are held here.' },
            { from: 'MHA-22', state: 'fight', text: 'Pros and students, Cellophane, Tailman and Sugarman among them, hold Gashly and other escaped convicts.', fight: { 'final-war-opening': ['troy'], 'final-war-merging': [], 'final-war-end': ['takoba'] }, after: { state: 'ruins', text: 'Gashly and the convicts are beaten.' } },
            { from: 'MHA-23', state: 'quiet', text: 'One of the battlefields of the final war. Canon doesn\'t show it again.' },
        ],
    },
    {
        id: 'tartarus', name: 'Tartarus', lon: 138.5, lat: 34.7, sure: false, near: true, side: 'right', at: 'Tartarus', names: ['tartarus'],
        log: [
            { from: 'MHA-VIG-FB-01', state: 'hold', text: 'The prison for the worst villains: out at sea, reached by a single bridge, and going down far below the water.' },
            { from: 'MHA-10', state: 'hold', text: 'The prison for the worst villains, at the end of a single bridge. All For One sits in its deepest cell.', if: { KAMINO_AFO: 'The prison for the worst villains, at the end of a single bridge.' } },
            { from: 'MHA-19', state: 'ruins', text: 'Broken open in one night. Its prisoners are loose in the country, and nobody guards it any more.' },
            { from: 'MHA-23', state: 'ruins', text: 'Walls torn open, cells empty.' },
        ],
    },
    {
        id: 'hassaikai', name: 'Shie Hassaikai', lon: 139.1, lat: 35.3, sure: false, guess: true, near: true, side: 'right', at: 'The Shie Hassaikai compound', names: ['hassaikai compound', 'shie hassaikai compound', 'hassaikai estate', 'shie hassaikai', 'hassaikai'],
        log: [
            { from: 'MHA-11', state: 'fight', text: 'Police, Pro Heroes and U.A. students raid the yakuza\'s house and the maze below it, to get Eri out.', fight: { 'hassaikai-raid': ['gate', 'house', 'suneater', 'fatgum', 'pursuit', 'eri'] }, before: { state: 'quiet', text: 'An old house behind a heavy gate. The police watch the yakuza who live in it and find nothing to act on.' }, after: { state: 'ruins', text: 'The house is taken, the street beside it has caved in, and Eri is free.', if: { ERI_MISSING: 'The house is taken and the street beside it has caved in. Eri was not found.' } } },
            { from: 'MHA-12', state: 'ruins', text: 'An emptied house beside a caved-in street. The family no longer exists.' },
        ],
    },
    {
        id: 'deika', name: 'Deika City', lon: 137.42, lat: 35.17, sure: false, near: true, side: 'left', at: 'Deika City', names: ['deika city', 'deika'],
        log: [
            { from: 'MHA-VIG-FB-05', state: 'quiet', text: 'A small city in the mountains of Aichi, with few roads in or out.' },
            { from: 'MHA-16', state: 'fight', text: 'The League of Villains against the Meta Liberation Army: a handful of people against a whole city.', fight: { deika: ['tomura', 'spinner', 'toga', 'twice', 'dabi', 'tower', 'machia'] }, after: { state: 'ruins', text: 'The Central Tower and the blocks round it are gone. The news blames a gang of about twenty villains.' } },
            { from: 'MHA-17', state: 'ruins', text: 'New concrete beside cracked concrete. The middle of the city was wiped away, tower and all.' },
        ],
    },
    {
        id: 'fukuoka', name: 'Fukuoka', lon: 130.4, lat: 33.59, side: 'right', at: 'Fukuoka', names: ['fukuoka', 'hakata', 'kyushu'],
        log: [
            { from: 'MHA-VIG-FB-05', state: 'quiet', text: 'The biggest city of Kyushu.' },
            { from: 'MHA-00', state: 'quiet', text: 'Hawks\'s city. He is rarely more than seconds away, and people here are used to being safe.' },
            { from: 'MHA-14', state: 'fight', text: 'Endeavor and Hawks fight Hood, a Nomu that can speak, above the roofs of Hakata.', fight: { 'hood-hakata': ['endeavor', 'hawks'] }, after: { state: 'ruins', text: 'A tower is broken, and Endeavor stood until the end with the whole country watching.', if: { HOOD_END: 'A tower is broken, and the whole country saw Endeavor die.' } } },
            { from: 'MHA-15', state: 'quiet', text: 'Hakata mends its broken tower. Hawks is often gone for days and vague about why.' },
            { from: 'MHA-19', state: 'uneasy', text: 'Hawks no longer patrols the city from the air. His wings were burned at Gunga.', if: { HAWKS_WINGS: 'A city that hardly sees its hero any more: Hawks is needed elsewhere.' } },
            { from: 'MHA-23', state: 'quiet', text: 'The city Hawks used to guard. He leads the Hero Public Safety Commission now.' },
        ],
    },
    {
        id: 'jaku', name: 'Jaku City', lon: 135.48, lat: 35.06, sure: false, side: 'up', at: 'Jaku City', names: ['jaku city', 'jaku', 'jaku general hospital'],
        log: [
            { from: 'MHA-VIG-FB-05', state: 'quiet', text: 'A quiet city in Kyoto Prefecture, proud of its hospital.' },
            { from: 'MHA-18', state: 'fight', text: 'Heroes storm the General Hospital while students empty the streets. Then Shigaraki wakes.', fight: { 'war-gunga-jaku': ['jaku', 'evac', 'nomu'] }, after: { state: 'ruins', text: 'Almost a third of the city has turned to dust, the hospital with it.' } },
            { from: 'MHA-19', state: 'ruins', text: 'A crater where almost a third of the city was, and a fence with photographs and flowers. Beyond the rim, people hold out.' },
            { from: 'MHA-22', state: 'fight', text: 'In the ruins, Mt. Lady\'s hidden guard watches over the prison of the sleeping Gigantomachia.', fight: { 'final-war-opening': ['jaku'], 'final-war-merging': ['gunga'] }, after: { state: 'ruins', text: 'A battlefield for the second time.' }, unless: ['MACHIA_FREE'] },
            { from: 'MHA-23', state: 'build', text: 'The rebuilding moves again, with supplies and hands from other countries.' },
        ],
    },
    {
        id: 'gunga', name: 'Gunga Villa', lon: 135.85, lat: 34.36, sure: false, side: 'right', at: 'Gunga Mountain Villa', names: ['gunga mountain villa', 'gunga villa', 'gunga', 'gunga mountains'],
        log: [
            { from: 'MHA-16', state: 'hold', text: 'A fine villa in the mountains. Hardly anyone knows whose it is: the Paranormal Liberation Front rules from here.', fight: { deika: [] }, hidden: 'until over' },
            { from: 'MHA-17', state: 'hold', text: 'A fine villa in the mountains. Hardly anyone knows whose it is: the Paranormal Liberation Front rules from here.' },
            { from: 'MHA-18', state: 'fight', text: 'Heroes from all over the country attack the headquarters of the Paranormal Liberation Front, above ground and below.', fight: { 'war-gunga-jaku': ['villa', 'hawks', 'league', 'reserve'] }, after: { state: 'ruins', text: 'The villa has fallen. Re-Destro and thousands of the Front are in custody; others got away.', if: { PLF_FREE: 'The villa has fallen, but Re-Destro, Geten and Trumpet got away.' } } },
            { from: 'MHA-19', state: 'ruins', text: 'Broken walls and caved-in tunnels. Nobody commands from here any more.' },
            { from: 'MHA-22', state: 'fight', text: 'Endeavor and Hawks against All For One in the ruins. Later, gates bring half the war here.', fight: { 'final-war-opening': ['gunga'], 'final-war-merging': ['gunga', 'todoroki', 'doubles'], 'final-war-end': ['gunga'] }, after: { state: 'ruins', text: 'The fighting is over. The wounded are flown out.' } },
            { from: 'MHA-23', state: 'ruins', text: 'A scarred mountainside, fought over twice. The Front that owned it is gone.' },
        ],
    },
    {
        id: 'okuto', name: 'Okuto Island', lon: 141.45, lat: 33.6, sure: false, side: 'left', at: 'Okuto Island', names: ['okuto island', 'okuto'],
        log: [
            { from: 'MHA-VIG-FB-05', state: 'quiet', text: 'A resort island some two hundred kilometres out in the Pacific. People come for the aquarium.' },
            { from: 'MHA-22', state: 'fight', text: 'Toga against Ochaco, Tsuyu and Gang Orca in the aquarium, and Izuku stranded far from his own fight.', fight: { 'final-war-opening': ['okuto'] }, after: { state: 'ruins', text: 'Toga has left through a gate, and Ochaco and Tsuyu went after her.' } },
            { from: 'MHA-23', state: 'quiet', text: 'A resort island again, and one of the battlefields of the final war.' },
        ],
    },
    {
        id: 'forest', name: 'Beast\'s Forest', lon: 138.0, lat: 36.6, sure: false, side: 'left', at: 'The Beast\'s Forest', names: ['beast\'s forest', 'forest camp', 'forest training camp', 'forest lodge', 'pussycats\' lodge'],
        log: [
            { from: 'MHA-08', state: 'fight', text: 'The Vanguard Action Squad attacks the training camp with blue fire and poison gas.', fight: { 'forest-camp-attack': ['start', 'ledge', 'lodge', 'gas', 'trail', 'girls', 'momo', 'vanguard'] }, before: { state: 'quiet', text: 'The Pussycats\' lodge in the mountains of Nagano. Where Class 1-A and 1-B train is a secret.' }, after: { state: 'ruins', text: 'The forest has burned. Katsuki Bakugo and Ragdoll are gone, carried off by the League.', if: { RAGDOLL_QUIRK: 'The forest has burned. Katsuki Bakugo is gone, carried off by the League.' } } },
            { from: 'MHA-09', state: 'quiet', text: 'The burned forest in Nagano where the League carried off Katsuki Bakugo.' },
        ],
    },
    {
        id: 'esuha', name: 'Esuha City', lon: 134.2, lat: 34.8, sure: false, side: 'down', at: 'Esuha City', names: ['esuha city', 'esuha'],
        log: [
            { from: 'MHA-VIG-00', state: 'quiet', text: 'A loud, hungry city in Kansai, and Fat Gum\'s beat.' },
            { from: 'MHA-19', state: 'uneasy', text: 'Shutters down where the food stalls used to be. Fat Gum still patrols.' },
            { from: 'MHA-23', state: 'quiet', text: 'Loud and hungry again, and still Fat Gum\'s beat.' },
        ],
    },
    {
        id: 'osaka', name: 'Osaka', lon: 135.5, lat: 34.69, side: 'right', at: 'Osaka', names: ['osaka'],
        log: [
            { from: 'MHA-VIG-FB-02', state: 'quiet', text: 'A young Fat Gum is out on the streets, pointing lost visitors the right way.' },
            { from: 'MHA-VIG-04', state: 'quiet', text: 'The regional idol showcase is on, with sponsors, mascots and machines.' },
            { from: 'MHA-VIG-05', state: 'quiet', text: 'People talk about the villain who disarmed a whole police squad in about a second.' },
            { from: 'MHA-00', hidden: true },
        ],
    },
    {
        id: 'shiketsu', name: 'Shiketsu High', lon: 132.2, lat: 34.55, sure: false, side: 'up', at: 'Shiketsu High School', names: ['shiketsu high school', 'shiketsu'],
        log: [
            { from: 'MHA-VIG-00', state: 'quiet', text: 'The great hero school of the west, and U.A.\'s rival.' },
            { from: 'MHA-19', state: 'hold', text: 'The school is a shelter now. Tunnels under the ground link it with U.A.' },
            { from: 'MHA-23', state: 'quiet', text: 'The great hero school of the west. Its hero course fought at Gunga in the final war.' },
        ],
    },
    {
        id: 'nabu', name: 'Nabu Island', lon: 131.6, lat: 30.9, sure: false, side: 'right', at: 'Nabu Island', names: ['nabu island', 'nabu'],
        log: [
            { from: 'MHA-15', state: 'quiet', text: 'About a thousand people, and next to no crime. It lies far south of the mainland.' },
            { from: 'MHA-FILM-02', state: 'fight', text: 'Nine and his crew attack the island while Class 1-A runs its hero office alone.', fight: { 'nabu-first-attack': ['agency', 'izuku', 'children', 'ferry', 'arcade', 'beach'], 'nabu-night': ['shelter', 'camp'], 'nabu-castle': ['road', 'nine', 'cave', 'falls', 'children', 'shelter'] }, after: { state: 'build', text: 'Nine is beaten. The islanders rebuild, and Class 1-A helps.' }, film: true },
            { from: 'MHA-17', state: 'quiet', text: 'Far south of the mainland. About a thousand people live here.' },
        ],
    },
    {
        id: 'iisland', name: 'I-Island', lon: 144.9, lat: 32.0, sure: false, guess: true, side: 'left', at: 'I-Island', names: ['i-island', 'i island'],
        log: [
            { from: 'MHA-FILM-01', state: 'fight', text: 'Villains take the central tower on the night of the I-Expo party.', fight: { 'iisland-takeover': ['reception', 'hotel', 'party', 'lost', 'izuku', 'ochaco', 'melissa', 'top'] }, before: { state: 'quiet', text: 'The moving island of scientists, somewhere out on the sea. The I-Expo is about to open.' }, after: { state: 'ruins', text: 'The tower is wrecked and the villains are beaten.' }, only: true },
        ],
    },
    {
        id: 'sea', name: 'Over the Pacific', lon: 143.9, lat: 34.9, sure: false, side: 'left', at: 'Pacific Ocean', names: ['over the pacific', 'pacific ocean', 'over the sea'],
        log: [
            { from: 'MHA-20', state: 'fight', text: 'Star and Stripe and her jets meet Shigaraki far out over the sea.', fight: { 'star-over-the-sea': ['sea', 'rider'] }, hidden: 'before', after: { state: 'quiet', text: 'Star and Stripe died here. What she did to Shigaraki has bought Japan a few days.', if: { STAR_ALIVE: 'Star and Stripe came out of the fight alive.' } } },
            { from: 'MHA-22', hidden: true },
        ],
    },
];

/** Real cities, to find one's way by; the name of Tokyo stands a little north of it, where there is room. */
export const CITIES = [['Sapporo', 141.35, 43.06], ['Sendai', 140.87, 38.27], ['Niigata', 139.04, 37.92], ['Tokyo', 139.75, 35.96]];

/** What the country is like: [from this period, map, name, words]. */
export const TIMES = [
    ['MHA-VIG-FB-03', 'calm', 'Generations before the story', 'Quirks are new, and what is known today does not stand yet.'],
    ['MHA-VIG-FB-05', 'calm', 'Years before the story', 'A country with heroes in every street, and All Might above them all.'],
    ['MHA-00', 'calm', 'The peace of All Might', 'Heroes on every corner, and hardly anyone afraid.'],
    ['MHA-10', 'calm', 'After All Might', 'The Symbol of Peace has retired, and crime is on the rise.'],
    ['MHA-19', 'lawless', 'Japan after the breakout', 'The prisons are open. Streets are empty, people live in shelters at the hero schools, and neighbours guard their own blocks.'],
    ['MHA-23', 'rebuilding', 'After the final war', 'The fighting is over, and the whole country rebuilds.'],
    ['MHA-24', 'calm', 'Eight years later', 'A country at peace, with heroes who have less and less to do.'],
];

/** Films and periods that take place elsewhere. */
export const ELSEWHERE = {
    'MHA-FILM-01': 'This film takes place on I-Island, which moves over the sea.',
    'MHA-FILM-03': 'Most of this film takes place in Otheon and Klayd, far from Japan.',
    'MHA-FILM-04': 'Much of this film takes place in a fortress that flies from place to place.',
};
