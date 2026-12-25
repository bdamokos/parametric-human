// How much each zone sweats.
//
// Smith and Havenith collected the sweat of runners in pads over the whole body
// (2011, Eur J Appl Physiol 111:1391, men; 2012, Med Sci Sports Exerc 44:2350, women
// and men). At 75 % of their greatest oxygen uptake, in air of 25 °C and 50 % humidity,
// men gave 1710 g/m² an hour on the forehead, 1197 in the middle of the upper back,
// 856 on the lower back and 302 on the chin, women 723 in the middle of the upper back,
// and less on the limbs than on the trunk. Between these the zones follow the regional
// rates of exercise in Taylor and Machado-Moreira 2013 (Extrem Physiol Med 2:4):
// chest .85 and abdomen .64 of the back, armpit .51, upper arm .37, forearm .56,
// thigh .43, lower leg .53.
import { ZONES } from '../skin/zones.mjs';

const men = { forehead: 1710, face: 640, neck: 760, chest: 960, abdomen: 740, upper_back: 1197, lower_back: 856, underarms: 610, arms: 540, legs: 560 };
// Women sweat about three fifths as much. A larger part of it comes from the arms.
const share = zone => zone === 'arms' ? .68 : .604;

/** Grams of sweat on a square metre in an hour at hard work, by zone, at the wettest part of each. */
export const sweatRates = Object.freeze({
  male: Object.freeze({ ...men }), female: Object.freeze(Object.fromEntries(ZONES.map(zone => [zone, Math.round(men[zone] * share(zone))]))),
});

const most = men.upper_back;
/** How wet each zone looks from 0 to 1 at an overall `level`, in the order of `ZONES`. */
export const wetness = level => ZONES.map(zone => (1 - Math.exp(-2.4 * level * men[zone] / most)) / (1 - Math.exp(-2.4 * men.forehead / most)));
