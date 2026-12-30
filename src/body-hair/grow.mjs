// The hair that a recipe asks for, as functions of a spot on the skin.
import { Vector3 } from 'three';
import { beardGrowth, beardHair, beardSilver } from '../facial-hair.mjs';
import { awkward, coverAt, flowOf, habit, readiness } from './areas.mjs';
import { smooth } from './chart.mjs';
import { fullLength, growingShare, growthRate, terminalDensity, terminalWidth, vellusDensity, vellusGrowth, vellusLength, vellusWidth } from './growth.mjs';
import { soreness } from './razor.mjs';
import { hairAreas } from './recipe.mjs';
import { noise, random } from './scatter.mjs';

const { max, min, sqrt } = Math;
// The razor leaves this much of a hair standing, in millimetres.
const LEFT = .12;
/** The entry of a shaving recipe that covers an area of hair. */
export const razorFor = (shaving, area) => shaving?.[area === 'shoulders' ? 'back' : area];

/** The length in millimetres of a hair after a razor, or as it was where the razor missed it. */
export function afterRazor({ days, missed }, area, full, hard, next, patch, rate = growthRate[area], share = growingShare[area]) {
  // A razor skips small patches rather than single hairs, and those are there since the last time or the one before.
  const deep = missed ? smooth(.02, -.3, patch - missed * (.05 + .95 * hard)) : 0;
  if (deep && next() < .75 * sqrt(deep)) return { length: min(full, .5 + rate * (days + 2.5 * deep) * (.35 + .8 * next())), cut: 0 };
  const grown = next() < share ? days * rate * (.75 + .5 * next()) : .25 * days * rate * next();
  return { length: min(full, LEFT + grown), cut: 1 };
}

/**
 * Both kinds of hair of a figure: coarse ones by area and the down between
 * them. `grey` is the share of white hair of an area, `pale` how fair the skin is and
 * `lost` the share of hair that an illness has taken.
 */
export function bodyGrowth({ hair, shaving, family, grey = () => 0, pale = 1, lost = 0 }) {
  const next = random((hair.seed ^ 0x7a11) >>> 0), flow = new Vector3(), way = new Vector3(), thick = noise(next, .045), spots = noise(next, .02), skips = noise(next, .012), outline = noise(next, .09), out = {};
  const areas = hairAreas.filter(area => hair[area] > .005), patchOf = point => .5 + .5 * skips(point);
  const curlOf = area => min(1, hair.curl === null ? habit[area][1] : .45 * habit[area][1] + .8 * hair.curl);
  function coarse(spot) {
    if (spot.share.head > .35) return null;
    let area, razed, cover = 0, dense = 0, near = .1, all = 0, long = 0, wide = 0, lift = 0;
    flow.set(0, 0, 0);
    const own = max(-1, min(1, outline(spot.point) + .3 * spots(spot.point)));
    for (const name of areas) {
      const here = coverAt(readiness(name, spot), hair[name], own);
      dense = max(dense, here * terminalDensity[name]);
      if (here > cover) [area, cover] = [name, here];
      // Where areas meet, their hair passes from one kind and direction to the other.
      const part = here * here;
      if (part) flow.addScaledVector(flowOf(name, spot, way).normalize(), part);
      all += part;
      long += part * fullLength[family][name];
      wide += part * terminalWidth[name];
      lift += part * habit[name][0];
      // Whoever shaves the chest goes on to where its hair ends.
      if (here > near && razorFor(shaving, name)) [razed, near] = [name, here];
    }
    if (cover < .012) return null;
    const strength = cover * (.8 + .2 * thick(spot.point)), razor = razorFor(shaving, razed ?? area);
    out.density = dense * (.85 + .2 * thick(spot.point)) * (1 - lost);
    // Hair of all lengths grows side by side, since each falls out in its own time,
    // and a few strong dark hairs stand among many that are finer and paler.
    const strong = next() ** (2.2 - strength);
    out.length = long / all * (.5 + .55 * strength) * (.28 + .5 * next() + .65 * strong);
    out.width = wide / all * (.6 + .5 * strength) * (.45 + 1.05 * strong);
    out.lift = lift / all;
    out.curl = curlOf(area) * (.6 + .8 * next());
    out.tone = 1.5 - .3 * strength - .6 * strong;
    out.taper = 1;
    out.stray = area === 'underarms' ? 2.3 : 1;
    if (razor) {
      const { length, cut } = afterRazor(razor, area, out.length, awkward(spot, area), next, patchOf(spot.point));
      out.length = length;
      // Short hair stands up and has a blunt end.
      out.taper = cut ? .15 : .7;
      out.lift += (.5 - out.lift) * smooth(8, 1, length);
      out.curl *= smooth(1.5, 9, length);
    }
    out.white = next() < grey(area) ? 1 : 0;
    out.flow = flow;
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
    out.density = 1.1 * hair.down * room * (.8 + .2 * thick(spot.point)) * { arms: .5, hands: .6, legs: .35, feet: .3 }[area] * vellusDensity[area] || .1 * hair.down * room * vellusDensity[area];
    out.density *= 1 - lost;
    out.length = razor ? min(length, .1 + razor.days * vellusGrowth[area]) : length;
    if (razor && out.length < .6) return null;
    out.width = vellusWidth[area] * (.7 + (area === 'arms' || area === 'legs' ? .9 : .5) * next() ** 2);
    out.lift = .3;
    out.curl = .12;
    out.tone = 1;
    out.taper = 1;
    out.stray = 1.2;
    // Down has little pigment, and more of it on dark skin.
    out.white = .1 + .45 * pale * next() ** .5;
    out.flow = flowOf(area, spot, flow);
    return out;
  }
  return [...areas.length ? [{ grow: coarse, coarse: true }] : [], ...hair.down > .02 ? [{ grow: down, coarse: false }] : []];
}

/** How sore the skin of the body is at a spot, from 0 to 1, after the razor of `shaving`. */
export function soreBody({ shaving, seed }) {
  const next = random((seed ^ 0x50e) >>> 0), wide = noise(next, .04), small = noise(next, .013), areas = hairAreas.filter(area => razorFor(shaving, area) && soreness(razorFor(shaving, area)) > .02);
  if (!areas.length) return null;
  return spot => {
    if (spot.share.head > .35) return 0;
    let most = 0;
    for (const area of areas) most = max(most, soreness(razorFor(shaving, area)) * coverAt(readiness(area, spot), .8) * (.45 + .55 * awkward(spot, area)));
    return most && most * patches(wide, small, spot.point);
  };
}
const patches = (wide, small, point) => .25 + .75 * smooth(-.35, .7, wide(point) + .6 * small(point));
/** The same for a face, where `beard` is the hair that the razor left on it. */
export function soreFace({ razor, beard, eyes, seed }) {
  const sore = soreness(razor), next = random((seed ^ 0x50f) >>> 0), wide = noise(next, .035), small = noise(next, .011);
  if (sore < .02) return null;
  // The neck suffers more than the cheeks.
  return spot => {
    const hair = beard(spot);
    return hair ? sore * min(1, hair.density / terminalDensity.face) * (.4 + .6 * smooth(-70, -98, 1000 * (spot.base.y - eyes.y))) * patches(wide, small, spot.point) : 0;
  };
}

/**
 * The hair that a razor left on a face. `eyes` is the middle of the eyes on the base, and
 * `density` and `patchy` say how full the beard would be.
 */
export function beardAfter({ razor, eyes, female, seed = 0, curl = .2, grey = 0 }) {
  const next = random((seed ^ 0x3be4) >>> 0), spots = noise(next, .009), point = new Vector3(), out = {}, { density = 1, patchy = 0 } = razor;
  return spot => {
    if (spot.share.head < .05 && spot.share.trunk > .6 && spot.trunk.h > 1.4) return null;
    if (spot.trunk.h < .95) return null;
    const hair = beardGrowth(point.subVectors(spot.base, eyes).multiplyScalar(1000), spot.normal, female, { density, patchy });
    if (!hair) return null;
    const { x, y } = point, full = 300, lip = y > -72 && Math.abs(x) < 30;
    // Under the jaw, along its edge, round the chin and beside the nose a blade does not lie flat.
    const hard = max(smooth(-92, -108, y), .8 * smooth(38, 52, Math.abs(x)) * smooth(-60, -80, y), lip ? .4 : 0);
    const { length, cut } = afterRazor(razor, 'face', full, hard, next, .5 + .5 * spots(spot.point), growthRate.face, .85);
    out.density = terminalDensity.face * hair.growth * hair.cover * (1.3 + 1.2 * max(lip ? 1 : 0, smooth(-76, -88, y) * smooth(36, 20, Math.abs(x))));
    out.length = length * (cut ? .55 + .6 * next() : 1);
    out.width = terminalWidth.face * (.3 + 1.2 * next() ** 1.8) * (.6 + .4 * hair.growth);
    // Beard hair leaves the skin steeply.
    out.lift = .62 - .3 * smooth(1, 7, length);
    out.curl = curl * smooth(1.5, 9, length);
    out.tone = .8 + .5 * next();
    out.taper = cut ? .05 : .5;
    out.stray = .8;
    out.white = beardSilver(grey, next());
    out.flow = hair.flow;
    return out;
  };
}

/** A beard so thin that its hairs show one by one. `style` is the `facialHair` of a recipe. */
export function thinBeard({ style, eyes, female, curl = .2, grey = 0, lost = 0 }) {
  const next = random(0x6be1), point = new Vector3(), out = {}, whole = style.id === 'trim' || style.id === 'full_beard', down = style.id === 'wisps';
  return spot => {
    if (spot.trunk.h < .95) return null;
    const hair = beardHair(point.subVectors(spot.base, eyes).multiplyScalar(1000), spot.normal, female, style), short = whole && beardGrowth(point, spot.normal, female, style);
    // Between the hairs of a beard, and on the neck below it, others have just come through.
    const most = terminalDensity.face * (1 - lost), young = short ? .8 * most * short.growth * short.cover * (1 - (hair ? hair.growth * hair.cover : 0)) : down ? 1.6 * most * (hair?.growth ?? 0) : 0;
    let grown = 0;
    if (hair) {
      const { growth, cover, sparse, filled } = hair, middle = point.y > -72 && Math.abs(point.x) < 30 || point.y < -80 && Math.abs(point.x) < 28;
      grown = most * growth * cover * (sparse ? .34 : (middle ? 1.7 : 1.15) * (1 + 1.3 * smooth(.75, 1, filled)));
    }
    out.density = young + grown;
    if (!(out.density > .05)) return null;
    out.white = beardSilver(grey, next());
    // Wisps stand in a fine short down.
    if (down && next() * out.density < young) return Object.assign(out, { length: 1.5 + 2.5 * next(), width: .02 + .025 * next() ** 2, lift: .3, curl: .1, tone: 1.3, taper: 1, stray: 1.1, flow: hair.flow });
    if (!down && next() * out.density < young) return Object.assign(out, { length: .6 + 3.6 * next() ** 1.8, width: terminalWidth.face * (.35 + .6 * next()), lift: .5, curl: 0, tone: .85 + .4 * next(), taper: .3, stray: 1, flow: short.flow });
    const { growth, sparse } = hair, strong = next() ** (sparse ? 2.4 : 1.2);
    out.length = hair.length * (sparse ? .22 + .3 * next() + .55 * strong : .35 + .5 * next() + .35 * strong) * (.4 + .6 * growth);
    out.width = terminalWidth.face * (sparse ? .3 + .75 * strong : .45 + .75 * strong) * (.55 + .45 * growth);
    out.lift = hair.lift;
    out.curl = min(1, curl + (sparse ? .2 : 0)) * smooth(2, 12, out.length) * (.6 + .8 * next());
    out.tone = hair.shade * (1.25 - .45 * strong);
    out.taper = .8;
    out.stray = (sparse ? 1.3 : .9) * hair.stray;
    out.flow = hair.flow;
    return out;
  };
}
