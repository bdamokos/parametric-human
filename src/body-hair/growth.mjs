// How dense, thick and long the hair of an adult body grows, and how fast.
// Millimetres, days and square centimetres. Where a comment names no source,
// the number is our estimate between those that have one.
const freeze = table => Object.freeze(Object.fromEntries(Object.entries(table).map(([key, value]) => [key, typeof value === 'object' ? Object.freeze(value) : value])));

/**
 * Terminal hairs per cm² at an amount of 1, where such hair is densest. The
 * beards of bearded East Asian men have 48.4 ± 9.3 follicular units (Zhu et al.
 * 2020, doi 10.1007/s13555-019-00344-z), nearly all of one hair. A torso can
 * have more than 40 (True 2021, doi 10.1055/s-0041-1739242), and surgeons call 8 the least worth
 * harvesting anywhere (Umar 2016, doi 10.1093/asj/sjw089). Women and men have
 * equally many follicles on thigh and upper arm (Seago and Ebling 1985, doi
 * 10.1111/j.1365-2133.1985.tb02038.x), so that sex changes the kind of hair only.
 */
export const terminalDensity = freeze({ face: 48, chest: 40, belly: 32, back: 26, shoulders: 24, arms: 24, hands: 12, underarms: 55, legs: 22, feet: 8 });

/**
 * Fine hairs per cm². 85 on the back and 439 on the forehead at 15 to 30 years
 * (Blume et al. 1991, doi 10.1111/j.1365-2133.1991.tb03277.x). Of seven areas the
 * calf has the fewest follicles (Otberg et al. 2004, doi 10.1046/j.0022-202X.2003.22110.x).
 */
export const vellusDensity = freeze({ face: 300, chest: 80, belly: 70, back: 85, shoulders: 85, arms: 60, hands: 30, underarms: 40, legs: 45, feet: 20 });

/**
 * Width of a terminal hair. In hirsute women 0.085 ± 0.020 on the face and
 * 0.066 ± 0.018 on the lower belly (Hines et al. 2001, doi 10.1067/mjd.2001.117386).
 * On women the underarm has thicker hair than the lower leg, and the lower leg
 * thicker hair than thigh and arm (Schweiger et al. 2016, doi 10.1111/ics.12304).
 * A beard is thicker than the hair of the head.
 */
export const terminalWidth = freeze({ face: .1, chest: .07, belly: .066, back: .06, shoulders: .055, arms: .05, hands: .05, underarms: .08, legs: .07, feet: .055 });
/** Width of a fine hair. */
export const vellusWidth = freeze({ face: .015, chest: .02, belly: .02, back: .02, shoulders: .02, arms: .022, hands: .02, underarms: .025, legs: .022, feet: .02 });

/**
 * Length at which a terminal hair falls out by itself. Thigh hair grows for 54
 * days in men and 22 in women and gets three times as long in men; on the upper
 * arm it is 28 and 22 days and 1.42 times (Seago and Ebling 1985). At the growth
 * below that is 12 and 4 mm on the thigh and 6 and 4 on the upper arm. The
 * lower leg and the forearm have the longer hair people see, so an area takes a
 * value between. A beard grows for years.
 */
export const fullLength = Object.freeze({
  male: freeze({ face: 300, chest: 32, belly: 30, back: 24, shoulders: 20, arms: 17, hands: 8, underarms: 45, legs: 24, feet: 9 }),
  female: freeze({ face: 15, chest: 14, belly: 14, back: 8, shoulders: 7, arms: 11, hands: 4, underarms: 35, legs: 12, feet: 5 }),
});
/** Length of a fine hair. Below 5 mm hair counts as vellus (Yildiz et al. 2010, doi 10.1093/humupd/dmp024). */
export const vellusLength = freeze({ face: 1.5, chest: 3, belly: 3, back: 3, shoulders: 3, arms: 4, hands: 2, underarms: 3, legs: 3, feet: 2 });

/**
 * Growth in mm a day. From 0.18 to 0.485 over cheek, chin, lip, leg and
 * underarm of 4 populations, underarms as fast as the head (Bouabbache et al.
 * 2019, doi 10.1111/ics.12510). The face 0.36 ± 0.18 and the lower belly 0.43
 * ± 0.19 in hirsute women (Hines et al. 2001). In men a beard grows 60 % faster
 * in July than in winter (Randall and Ebling 1991, doi 10.1111/j.1365-2133.1991.tb00423.x).
 */
export const growthRate = freeze({ face: .4, chest: .32, belly: .38, back: .3, shoulders: .28, arms: .2, hands: .18, underarms: .35, legs: .23, feet: .18 });
/** The same for fine hair: 0.03 on the forehead to 0.13 on the back (Blume et al. 1991). */
export const vellusGrowth = freeze({ face: .03, chest: .12, belly: .12, back: .13, shoulders: .13, arms: .12, hands: .1, underarms: .12, legs: .12, feet: .1 });

/**
 * Share of the hairs that are growing; the others rest and stay as short as a
 * razor left them. 70 % in a beard and 30 % on the torso (True 2021); a
 * leg or an underarm rests less in women than in men (Bouabbache et al. 2019).
 */
export const growingShare = freeze({ face: .7, chest: .3, belly: .3, back: .3, shoulders: .3, arms: .3, hands: .3, underarms: .5, legs: .4, feet: .3 });

/** Length of the hairs that grow, `days` after a razor. */
export const lengthAfter = (area, sex, days) => Math.min(days * growthRate[area], fullLength[sex][area]);
