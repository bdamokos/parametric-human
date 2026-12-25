// Which skin grows hair, how much, and which way it lies. Each area is a
// field from 0 to 1 over the chart of the body: how readily hair of the coarse
// kind grows there. A little of it takes the places that come first, such as the
// lower leg or the breastbone, and more of it spreads out from there. That is
// the order of the charts of Ferriman and Gallwey (1961, J Clin Endocrinol
// Metab 21:1440) and of Setty (1967, Am J Phys Anthropol 26:365).
//
// No area reaches below the waist of the trunk or the top of the inner thigh,
// at any amount.
import { smooth } from './chart.mjs';

const { abs, cos, exp, max, min, sin } = Math;
const bell = (x, size) => exp(-.5 * (x / size) ** 2);
const band = (a, b, c, d, x) => smooth(a, b, x) * smooth(d, c, x);

const FIELDS = {
  chest({ trunk: { h, x }, normal, share }) {
    const front = smooth(-.02, .42, normal.z) * smooth(.25, .75, share.trunk), pec = 1 - ((x - .42) / .52) ** 2 - ((h - .74) / .24) ** 2;
    return front * max(1.12 * bell(x, .24) * band(.44, .66, .84, 1.12, h), .92 * smooth(-.35, .8, pec));
  },
  belly({ trunk: { h, x }, normal, share }) {
    const front = smooth(.05, .4, normal.z) * smooth(.25, .75, share.trunk), up = smooth(.2, .32, h);
    // The line runs on under the waistband, and thinner hair joins the belly to the chest.
    return front * max(1.2 * bell(x, .14) * smooth(.2, .23, h) * smooth(.8, .6, h), up * .64 * bell(x, .5) * smooth(.95, .55, h));
  },
  back({ trunk: { h, x }, normal, share }) {
    const behind = smooth(.05, .4, -normal.z) * smooth(.25, .75, share.trunk) * smooth(.2, .235, h) * smooth(1.16, 1, h);
    return behind * max(.86 * bell(max(0, h - .36), .15) * bell(x, .5), .8 * bell(h - .9, .18) * bell(x - .5, .45), .56);
  },
  shoulders({ trunk: { h, x }, limb: { kind, t, angle }, normal, share }) {
    const top = share.trunk * smooth(.8, 1, h) * smooth(.28, .8, x) * smooth(1.22, 1.08, h) * smooth(-.45, .1, -normal.z + .5 * normal.y);
    const arm = kind === 'arm' ? share.arm * smooth(.5, .1, t) * smooth(-.35, .4, cos(angle - .7)) : 0;
    return .9 * max(top, arm);
  },
  arms({ limb: { kind, t, angle }, share }) {
    if (kind !== 'arm') return 0;
    const c = cos(angle), fore = smooth(.86, 1.12, t) * smooth(2.12, 1.96, t), upper = smooth(.12, .5, t) * (1 - fore);
    // The inner side of the arm stays bare longest, near the elbow and near the wrist.
    const outside = smooth(-.75, .35, c + .25 * sin(angle)), elbow = 1 - .3 * bell(t - 1, .07) * smooth(.2, .8, c);
    return (share.arm + share.hand) * elbow * (fore * (.22 + .76 * outside) * (1 - .5 * smooth(1.75, 1.98, t) * (1 - outside)) + upper * (.62 * smooth(-.55, .5, c) + .1));
  },
  hands({ limb: { kind, t, angle }, share, dorsal, finger }) {
    if (kind !== 'arm' || dorsal < .2) return 0;
    const hand = share.hand * smooth(1.9, 2.05, t) * smooth(2.95, 2.7, t) * (.62 + .26 * smooth(.3, -.9, sin(angle)));
    const s = finger.t, tuft = s < 0 ? 0 : max(1.1 * bell(s - (finger.thumb ? .5 : .48), .2), finger.thumb ? 0 : .6 * bell(s - 1.42, .16));
    return smooth(.2, .65, dorsal) * max(hand, smooth(.4, .9, share.finger) * tuft * smooth(.4, .8, dorsal));
  },
  underarms: ({ pit: [along, , ahead] }) => smooth(1.15, .4, Math.hypot(along / .046, (ahead + .012) / .06)),
  legs({ limb: { kind, t, angle }, share }) {
    if (kind !== 'leg') return 0;
    const c = cos(angle), inner = smooth(.1, .8, sin(angle)), calf = smooth(.95, 1.16, t) * smooth(2.02, 1.88, t), thigh = 1 - smooth(.95, 1.16, t);
    const knee = 1 - .6 * bell(t - 1.0, .05) * smooth(.45, .9, c) - .55 * bell(t - 1.02, .05) * smooth(-.4, -.9, c);
    // The thigh begins a hand below the hip, and on the inner side near the knee.
    const start = smooth(.24 + .36 * inner, .5 + .36 * inner, t);
    return (share.leg + share.foot) * knee * (calf * (.9 + .08 * c) + thigh * start * (.74 + .14 * c - .22 * inner + .12 * smooth(.55, .9, t)));
  },
  feet({ limb: { kind, t }, share, normal, toe }) {
    if (kind !== 'leg' || normal.y < .25) return 0;
    const instep = smooth(1.98, 2.1, t) * smooth(2.62, 2.35, t) * .62, toes = band(.012, .02, .03, .042, toe) * .95;
    return share.foot * smooth(.25, .6, normal.y) * max(instep, toes);
  },
};

// Which way the hair lies: down the limb and round it to the little finger or
// to the calf, on the trunk down and to the midline or away from it.
const FLOWS = {
  chest: ({ side, trunk: { h, x } }, out) => out.set(-side * .95 * smooth(.05, .5, x) * smooth(.98, .8, h), -.55 - .5 * smooth(.45, .1, x), -.1),
  belly: ({ side, trunk: { x } }, out) => out.set(-side * smooth(.03, .3, x), -.8, 0),
  back: ({ side, trunk: { h, x } }, out) => out.set(side * smooth(0, .3, x) * (.75 * smooth(.5, .85, h) - .8 * smooth(.55, .35, h)), -.8, 0),
  shoulders: ({ side }, out) => out.set(side * .5, -.6, -.7),
  arms: ({ limb: { along, around, angle, t } }, out) => out.copy(along).multiplyScalar(.85).addScaledVector(around, -(.25 + .4 * smooth(.9, 1.2, t)) * cos(angle)),
  hands: ({ limb: { along, around }, finger }, out) => finger.t >= 0 ? out.copy(finger.along).addScaledVector(around, -.35) : out.copy(along).multiplyScalar(.7).addScaledVector(around, -.75),
  // Out of the hollow to the front and to the back.
  underarms: ({ side, pit: [, , ahead] }, out) => out.set(-.25 * side, -.75, max(-.9, min(.9, ahead / .04))),
  legs: ({ limb: { along, around, angle } }, out) => out.copy(along).multiplyScalar(.9).addScaledVector(around, .4 * sin(angle)),
  feet: ({ side }, out) => out.set(side * .35, 0, 1),
};

/** How readily coarse hair grows at a spot of one area, from 0 to 1. */
export const readiness = (area, spot) => max(0, FIELDS[area](spot));
/** Writes the way that the hair of an area lies there. */
export const flowOf = (area, spot, out) => FLOWS[area](spot, out);
/**
 * The share of an area that hair covers at a spot, for an `amount` from 0 to 1.
 * `own` about 0 is how the outline of one person wanders there.
 */
export const coverAt = (ready, amount, own = 0) => amount > .005 && ready > .02 ? smooth(0, .72, ready * (1 + .13 * own) + .09 * own * smooth(1, .4, ready) * smooth(.02, .3, ready) - .86 * (1 - amount)) * (.3 + .7 * amount) : 0;

// How far each area rises from the skin, from lying flat to upright, and how it curls by itself.
export const habit = Object.freeze({
  chest: [.34, .42], belly: [.28, .35], back: [.24, .25], shoulders: [.26, .2], arms: [.28, .24], hands: [.24, .2], underarms: [.62, .62], legs: [.28, .28], feet: [.3, .15],
});

/** Where a razor skips: over bone and in hollows, from 0 to 1. */
export function awkward({ limb: { kind, t, angle }, pit, share, trunk: { x } }, area) {
  if (area === 'legs') return kind === 'leg' ? max(.9 * bell(t - 1, .09), smooth(1.72, 1.92, t), .55 * bell(t - 1.5, .3) * bell(angle, .22), .5 * smooth(.6, .3, t)) : 0;
  if (area === 'underarms') return smooth(.25, 1, Math.hypot(pit[0] / .034, pit[1] / .046));
  if (area === 'arms') return max(bell(t - 1, .1), smooth(1.8, 1.95, t));
  return min(1, .3 + .5 * smooth(.6, 1, x) + share.arm);
}
