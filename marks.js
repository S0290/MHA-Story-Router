/**
 * MHA - Helper Bot Extension — how far a front has got, read from the state codes of its people.
 *
 * For each battle of the story book (by the id of its timetable): state code and the scene that must have happened before
 * anybody can be in that state. "BK12I:07.17": Bakugo is in the state "The hit to the chest" once Shigaraki has landed the blow.
 * Only states that tell an event of the battle itself are in here: not that somebody is back on their feet, which says nothing of
 * how far the others on that front are, and no state that belongs to another battle. See `ownFront` in fronts.js.
 */
export const MARKS = Object.freeze({
    // The League of Villains attacks the U.S.J.
    'usj': 'AZ04:07.02',
    // The night of the Hero Killer and the Nomu in Hosu
    'hosu-night': 'SN07:07.12 SN08:08.02 SN09:09.04 SN10:09.09',
    // The Vanguard Action Squad attacks the forest camp
    'forest-camp-attack': 'BK03:11.01 FK08R:10.01 MO08W:11.07',
    // The Kamino raid and All Might's last battle
    'kamino': 'KG04:04.06',
    // The raid on the Shie Hassaikai estate
    'hassaikai-raid': 'ER04:15.10 ER05:16.31 FG11T:13.12 MR06:15.21 OH06:16.05 OH07:16.31 OH08:16.35 OH09:16.47',
    // Joint Training, fifth match: the lanes and the outburst
    'joint-match-5': 'S09:06.19',
    // The battle for Deika City
    'deika': 'T06:04.02 T07:08.20',
    // Ending takes Natsuo on the night of the dinner
    'ending-attack': 'QE17R:06.11',
    // The Paranormal Liberation War at Gunga and Jaku
    'war-gunga-jaku': 'AZ08H:07.27 AZ08S:07.11 AZ09:07.28 AZ10:07.29 DB09:04.10 EB18D:04.12 EN07J:11.05 GT18C:05.06 GT18W:07.22 HK08:04.10 HK09E:04.17 MA18V:08.16 MY18C:08.04 OC05H:10.06 OC05R:12.42 OC05T:10.09 PM18G:02.26 RD18C:05.04 RU18C:02.18 RU18L:02.12 SK18G:04.28 SP04:12.30 T09A:02.29 T09C:07.31 T09E:07.12 T09I:07.37 T09R:07.03 T09V:09.09 TG08:04.12 TW08:04.10',
    // Lady Nagant hunts Izuku in the rain
    'nagant-in-the-rain': 'HK10N:07.24 NG07D:07.14 NG07K:07.16 NG08:07.22 NG09:07.23 S14N:07.03 S15:07.12 S15F:07.20',
    // Star and Stripe's flight meets Shigaraki over the sea
    'star-over-the-sea': 'AF09N:03.01 CS20I:04.01 CS20N:04.09 QP20L:05.10 SP20A:03.02',
    // The final war: the trap at Troy and the split fronts
    'final-war-opening': 'AF11A:05.12 AF11B:05.14 AF11C:05.20 AF12:05.21 AF12R:05.21 AF12T:05.21 BJ22E:07.21 BJ22H:07.18 BK11A:02.17 BK11B:02.21 BK11P:02.15 BK12:07.14 BK12C:07.14 BK12I:07.17 BK12R:07.08 BK13:07.18 BK13H:07.18 DB11A:04.08 DB11B:04.13 DB11C:04.23 DB11F:04.14 DB11L:04.26 DB12:04.27 DB12G:04.29 DB12P:04.27 DB22G:04.31 DB22T:04.05 EN09A:05.03 EN09B:05.07 EN09C:05.16 EN09D:05.17 EN09E:05.18 EN10:05.16 EN11:05.27 EN22T:05.27 ES22I:07.22 ES22O:07.21 HK10B:05.13 HW22J:05.28 JR22A:05.08 JR22B:05.10 JR22C:05.11 KD22H:09.23 KG09:10.07 KG22A:10.07 MK22R:02.09 MR12:07.17 MR12S:07.28 MR12T:08.10 NH22T:07.09 NM22L:02.26 OC22G:03.22 PM22R:10.07 S22D:03.05 S22I:03.02 S22Q:03.03 S22S:03.13 SJ22P:09.12 SJ22W:09.29 SP06A:09.03 SP22A:10.06 SP22L:10.02 SP22R:10.04 SP22S:09.14 ST08A:04.19 ST08B:04.22 ST08L:04.21 ST09:04.27 ST22K:04.04 T22D:07.25 T22F:07.06 T22G:02.08 T22K:02.22 TA22P:07.11 TG11:03.20 TG22C:03.06 TG22J:03.20 TK22A:05.08 TS22G:03.22 TS22O:03.11',
    // The final war: the fronts merge
    'final-war-merging': 'A18:21.04 A19:21.15 A20:21.47 AF22AS:21.43 AF22BC:21.37 AF22BL:21.42 AF22CH:21.11 AF22GL:21.35 AF22SC:21.45 AF22SH:08.35 AM22AR:21.04 AM22BC:21.54 AM22CG:21.33 AM22CR:21.49 AM22CT:21.29 AM22EJ:21.30 AM22FS:21.47 AM22LB:21.52 AM22MC:21.17 AM22PK:21.18 AM22R:21.02 AM22RR:21.08 AM22RW:21.22 AM22SG:21.14 AM22TF:21.25 AM22TM:21.26 AM22UI:21.23 BK22FL:08.45 BK22HD:08.43 CU22I:13.05 CU22N:13.18 DA22R:17.06 DB13:19.08 DB14:19.18 DB22H:19.18 DB22IC:19.08 EN22AP:19.20 EN22T:19.03 EN22UP:19.09 FG22RT:15.04 FT22I:19.12 GC22ST:21.55 GM22G:13.22 GM22J:14.05 GM22V:13.28 GM22W:13.27 GN22F:12.13 GN22U:12.06 HK22W:13.33 HS22B:13.26 HS22C:14.10 HS22G:13.22 IY22A:13.07 IZ22AM:21.24 IZ22BK:08.41 IZ22FR:08.37 IZ22G:08.32 IZ22KB:08.44 KN22RS:15.10 KR22G:13.22 LB22B:12.12 LB22S:11.03 ML22G:13.22 MM22P:13.34 NG22R:08.29 NG22S:12.07 NM22L:02.27 NT22I:19.12 OC09:20.26 OC10:20.38 OC22CL:20.37 OC22F:20.08 OC22K:20.18 OC22LD:20.36 OC22T:20.03 OC22V:20.27 OC22Z:20.26 RT22I:19.11 S22G:08.24 SK22F:11.06 SN15:21.37 SN16:21.44 SN22BC:21.37 SN22CT:21.42 SN22END:21.46 SS22M:13.06 ST22AX:19.18 ST22KX:19.05 T14:08.30 T22H:08.28 TG12:20.31 TG13:20.39 TG22B:20.16 TG22EX:20.31 TG22L:20.02 TG22MW:08.34 TG22OC:20.39 TG22SA:20.30 TG22SL:20.22 TG22SM:20.33 TG22TR:20.40 TH22RA:15.13 TH22RF:15.09 TH22VG:15.11 TI22H:19.15 TI22K:19.06 TI22S:19.14 TK22B:13.14 TS22I:08.30 TS22OI:20.10 TS22P:20.17 YA22BL:15.08 YA22LD:15.14 YA22RR:15.13',
    // The final war: the last fights and Mount Fuji
    'final-war-end': 'AM22NM:22.10 AZ14:26.07 AZ22CO:26.08 BK22FB:22.13 BK22FL:22.01 BK22GR:22.02 BK22HI:22.23 BK22KN:22.18 BK22LD:22.03 BK22LS:22.27 BK22OV:22.16 BK22PT:22.15 BK22VP:22.30 ER12:27.02 ER22HO:27.02 ES22KN:22.07 ES22OUT:22.06 IZ22AR:26.02 IZ22DS:24.03 IZ22EB:27.11 IZ22EN:24.31 IZ22GE:24.28 IZ22GR:24.34 IZ22LC:08.46 IZ22ME:24.30 IZ22OV:24.22 IZ22RA:27.05 IZ22RE:24.13 IZ22RW:27.04 IZ22SM:24.11 KG12:26.07 KG22CH:26.07 MB22TV:06.24 NT22RS:06.17 OC10:20.41 S18:24.03 S19:24.28 T15:24.03 T16:24.28 T17:26.01 TG13:20.41 TG22AP:20.42 TG22OC:20.41 TG22TR:20.41 TS22DS:24.03 TS22DU:24.05 TS22EN:28.11 TS22RJ:24.32 TS22TK:26.01',
    // The takeover of I-Island's central tower
    'iisland-takeover': 'WF07G:25.03',
    // The defence of the castle ruins on Nabu
    'nabu-castle': 'BK07:25.02 S24:25.02',
    // A jewel theft, two cases and a chase across Otheon
    'otheon-chase': 'RZ17G:08.01',
    // Humarise's two-hour deadline
    'two-hour-deadline': 'FX17G:18.03',
    // The jailbreaker, the rider and the ship at West Harbor
    'west-harbor': 'GD21G:10.02 GG05:07.03 VG21G:10.02',
    // Captives scattered through the fortress landscapes
    'fortress-landscapes': 'GD21G:15.01 GG07:16.07 GG08:16.09 GG09:18.02',
    // The assault on Dark Might's palace and the hull
    'palace-assault': 'GG11:23.05 GG12:26.04 GG13:26.05',
});
