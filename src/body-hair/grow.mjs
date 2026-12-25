// The hair that a recipe asks for, as functions of a spot on the skin.
import { Vector3 } from 'three';
import { awkward, coverAt, flowOf, habit, readiness } from './areas.mjs';
import { smooth } from './chart.mjs';
import { fullLength, growingShare, growthRate, terminalDensity, terminalWidth, vellusDensity, vellusGrowth, vellusLength, vellusWidth } from './growth.mjs';
import { hairAreas } from './recipe.mjs';
import { noise, random } from './scatter.mjs';

const { max, min } = Math;
// The razor leaves this much of a hair standing, in millimetres.
const LEFT = .12;
/** The entry of a shaving recipe that covers an area of hair. */
export const razorFor = (shaving, area) => shaving?.[area === 'shoulders' ? 'back' : area];

/** The length in millimetres of a hair after a razor, or as it was where the razor missed it. */
export function afterRazor({ days, missed }, area, full, hard, next, patch, rate = growthRate[area], share = growingShare[area]) {
  // Razors skip whole patches rather than single hairs.
  if (missed && patch < missed * (.1 + .9 * hard) - .02) return { length: min(full, 3.2 + rate * (days + 6) * (.7 + .6 * next())), cut: 0 };
  const grown = next() < share ? days * rate * (.75 + .5 * next()) : .25 * days * rate * next();
  return { length: min(full, LEFT + grown), cut: 1 };
}

/**
 * Both kinds of hair of a figure: coarse ones by area and the down between
 * them. `grey` is the share of white hair of an area.
 */
export function bodyGrowth({ hair, shaving, family, grey = () => 0 }) {
  const next = random((hair.seed ^ 0x7a11) >>> 0), flow = new Vector3(), thick = noise(next, .045), spots = noise(next, .02), outline = noise(next, .06), out = {};
  const areas = hairAreas.filter(area => hair[area] > .005), patchOf = point => .5 + .5 * spots(point);
  const curlOf = area => min(1, hair.curl === null ? habit[area][1] : .45 * habit[area][1] + .8 * hair.curl);
  function coarse(spot) {
    if (spot.share.head > .35) return null;
    let area, cover = 0, dense = 0;
    const own = max(-1, min(1, outline(spot.point) + .5 * spots(spot.point)));
    for (const name of areas) {
      const here = coverAt(readiness(name, spot), hair[name], own);
      dense = max(dense, here * terminalDensity[name]);
      if (here > cover) [area, cover] = [name, here];
    }
    if (cover < .012) return null;
    const strength = cover * (.8 + .2 * thick(spot.point)), razor = razorFor(shaving, area);
    out.density = dense * (.82 + .3 * thick(spot.point));
    // Hair of all lengths grows side by side, since each falls out in its own time.
    out.length = fullLength[family][area] * (.42 + .5 * strength) * (.5 + .75 * next() ** .7);
    out.width = terminalWidth[area] * (.55 + .5 * strength) * (.72 + .5 * next());
    [out.lift] = habit[area];
    out.curl = curlOf(area) * (.7 + .6 * next());
    out.tone = 1.25 - .3 * strength;
    out.taper = 1;
    out.stray = area === 'underarms' ? 1.7 : 1;
    if (razor) {
      const { length, cut } = afterRazor(razor, area, out.length, awkward(spot, area), next, patchOf(spot.point));
      out.length = length;
      // Short hair stands up and has a blunt end.
      out.taper = cut ? .15 : .7;
      out.lift += (.5 - out.lift) * smooth(8, 1, length);
      out.curl *= smooth(1.5, 9, length);
    }
    out.white = next() < grey(area) ? 1 : 0;
    out.flow = flowOf(area, spot, flow);
    return out;
  }
  // Down has no hair on palms and soles, and none below the waist of the trunk.
  function down(spot) {
    const { share, limb: { kind, t, angle }, trunk: { h }, finger, dorsal, normal } = spot;
    if (share.head > .35) return null;
    const hand = share.hand + share.finger, foot = share.foot;
    let area = 'chest', room = smooth(.27, .36, h) * (1 - share.leg) * smooth(1.35, 1.15, h);
    if (kind === 'leg' && share.leg + foot > .5) {
      area = foot > .5 ? 'feet' : 'legs';
      const inner = smooth(.1, .8, Math.sin(angle));
      room = smooth(.24 + .36 * inner, .5 + .36 * inner, t) * (foot > .5 ? smooth(.2, .6, normal.y) * smooth(.045, .03, spot.toe) : 1);
    } else if (kind === 'arm' && share.arm + hand > .5) {
      area = hand > .5 ? 'hands' : 'arms';
      if (hand > .3) room = smooth(.1, .5, dorsal) * (finger.t >= 0 ? smooth(1.75, 1.55, finger.t) : 1);
      else room = 1;
    } else if (normal.z < -.1) area = 'back';
    if (room < .02) return null;
    const razor = razorFor(shaving, area), length = vellusLength[area] * (area === 'arms' ? 1.7 : 1.2) * (.45 + .85 * next());
    // The arms and hands are seen from close by, the trunk hardly ever.
    out.density = 1.1 * hair.down * room * (.8 + .2 * thick(spot.point)) * { arms: .3, hands: .55, legs: .22, feet: .3 }[area] * vellusDensity[area] || .1 * hair.down * room * vellusDensity[area];
    out.length = razor ? min(length, .1 + razor.days * vellusGrowth[area]) : length;
    if (razor && out.length < .6) return null;
    out.width = vellusWidth[area] * (.7 + .5 * next());
    out.lift = .3;
    out.curl = .12;
    out.tone = 1;
    out.taper = 1;
    out.stray = 1.2;
    // Down has little pigment on anybody.
    out.white = .55;
    out.flow = flowOf(area, spot, flow);
    return out;
  }
  return [...areas.length ? [{ grow: coarse, coarse: true }] : [], ...hair.down > .02 ? [{ grow: down, coarse: false }] : []];
}
