// Where two folded arms lie on a trunk: elbows at the sides, the forearms
// crossed in front of the lower ribs, the hand of the outer arm round the other
// upper arm above the elbow, and the hand of the inner arm between the ribs and
// the outer arm.
import { Vector3 } from 'three';
import { thickness } from '../shared/body-envelope.mjs';

const v = (...a) => new Vector3(...a), clamp = (x, low, high) => Math.min(high, Math.max(low, x));
const over = x => x > 0 ? x * x : 0;
const along = (a, b, n, radius) => Array.from({ length: n }, (_, i) => ({ p: a.clone().lerp(b, i / (n - 1)), r: radius(i / (n - 1)) }));
// How far a hand bends against its forearm, in degrees: in and out, up and down.
function bend(forearm, hand) {
  const turn = Math.atan2(forearm.x * hand.z - forearm.z * hand.x, forearm.x * hand.x + forearm.z * hand.z), rise = d => Math.asin(d.y / d.length());
  return [turn, rise(hand) - rise(forearm)].map(x => x * 180 / Math.PI);
}
// Directions to begin with, inner arm first: the upper arm out and ahead, then
// up and ahead for the forearm and for the hand.
const starts = [[-.2, .78, .01, -.28, .7, -1.1, -.05, .8, .38, .01, .44, -.06], [-.1, .9, .6, -.2, .2, -.6, -.1, .7, .45, .03, .9, 0],
  [-.05, .7, .33, -.1, -.3, -.95, .02, .65, .3, .2, .25, -1.05], [.1, .7, .6, .05, -.28, -.3, -.1, .85, .1, 0, .55, -1],
  // Below a full chest.
  [-.05, .5, -.12, -.1, .15, -.8, .02, .55, -.02, .2, .25, -.8]];

// `shoulders` holds the inner arm, on the left, and the outer one. `gap(p)`
// gives the distance { gap } of a point from the trunk and `radii` how thick each
// dressed arm is, from createBodyEnvelope. `held` is that of the inner arm where
// the outer hand holds it, and `holds` says whether it does or is tucked in as
// well. `sleeveRise` gives the hands room above a bulky crook. Returns the elbows, the hands
// as goals and how far, in metres, the outer hand is from the arm it holds.
export function foldArms({ shoulders, upper, lower, palm, gap, radii, held, sleeveRise, scale: k, holds = true }) {
  const [inner, outer] = shoulders, bulkyTuck = !holds && sleeveRise > 0;
  const build = x => {
    const limb = (shoulder, side, i) => {
      // Move the hands up the sleeves. Raising the elbows with them would
      // bring the whole fold up into the chest.
      const down = bulkyTuck ? Math.max(.9, Math.hypot(x[i], x[i + 1]) / .94) : .9;
      const elbow = shoulder.clone().addScaledVector(v(side * x[i], -down, x[i + 1]).normalize(), upper), wrist = elbow.clone().addScaledVector(v(-side, x[i + 2], x[i + 3]).normalize(), lower);
      return { shoulder, elbow, wrist, knuckle: wrist.clone().addScaledVector(v(-side, x[i + 4], x[i + 5]).normalize(), palm) };
    };
    return [limb(inner, 1, 0), limb(outer, -1, 6)];
  };
  // The point of an upper arm next to a hand, above the elbow and its forearm.
  const beside = ({ shoulder, elbow }, p, high) => {
    const line = shoulder.clone().sub(elbow);
    return elbow.clone().addScaledVector(line, clamp(p.clone().sub(elbow).dot(line) / line.lengthSq(), .33, high));
  };
  const bar = held + .017 * k, middle = arm => arm.wrist.clone().lerp(arm.knuckle, .8);
  const slack = (arm, other) => middle(arm).distanceTo(beside(other, middle(arm), .5)) - bar;
  // How far the fingertips are from the middle of the arm they go under.
  const under = (arm, other, out) => {
    const tips = arm.wrist.clone().lerp(arm.knuckle, 1.7), q = beside(other, tips, .7);
    return { tips, q, short: out * (q.x - tips.x) - .015 * k };
  };
  function cost(x) {
    const arms = build(x), [a, b] = arms, trunk = (p, r) => r - gap(p).gap;
    let sum = 0;
    const parts = arms.map((arm, i) => {
      const { upper, lower } = radii[i], fore = along(arm.elbow, arm.wrist, 7, t => thickness(lower, t)), hand = along(arm.wrist, arm.wrist.clone().lerp(arm.knuckle, 1.6), 5, t => (.02 - .008 * t) * k), high = along(arm.shoulder, arm.elbow, 7, t => thickness(upper, t));
      for (const { p, r } of fore) {
        const into = trunk(p, r);
        // Touch the trunk, but do not press into it. The outer arm lies on the inner one.
        sum += 3 / 7 * over(into) + .3 / 7 * over(-into - (i ? .045 * k : .005));
      }
      for (const { p, r } of hand) sum += 3 / 5 * over(trunk(p, r));
      for (const { p, r } of high.slice(3)) sum += 3 / 4 * over(trunk(p, r - .02));
      return { fore, hand, high };
    });
    // Two parts that meet need room for both.
    const clear = (list, { from, line, width }) => {
      let depth = 0;
      for (const { p, r } of list) {
        const t = clamp(p.clone().sub(from).dot(line) / line.lengthSq(), 0, 1);
        depth = Math.max(depth, r + width(t) + .004 - p.distanceTo(from.clone().addScaledVector(line, t)));
      }
      sum += 8 * over(depth);
    };
    const [upperIn, , upperOut, lowerOut] = arms.flatMap((arm, i) => [[arm.shoulder, arm.elbow, radii[i].upper], [arm.elbow, arm.wrist, radii[i].lower]])
      .map(([from, to, list]) => ({ from, line: to.clone().sub(from), width: t => thickness(list, t) }));
    clear(parts[0].fore, lowerOut);
    clear(parts[0].hand, lowerOut);
    clear(parts[0].hand, upperOut);
    clear(parts[1].fore, upperIn);
    if (bulkyTuck) clear(parts[1].hand, upperIn);
    let near = Infinity, behind = 0;
    for (const { p } of parts[0].fore) for (const { p: q } of parts[1].fore) {
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      if (d < near) { near = d; behind = p.z + .03 * k - q.z; }
    }
    sum += over(behind);
    // One hand lies on the front of the other arm, above the forearm that starts
    // there. That arm is under the knuckles, and the fingers go round to the outside.
    const hold = (arm, other) => {
      const p = middle(arm), q = beside(other, p, .5), ahead = q.clone().sub(p).dot(arm.knuckle.clone().sub(arm.wrist)) / palm;
      return slack(arm, other) ** 2 + over(q.z + .6 * bar - p.z) + ahead ** 2 + over(other.elbow.y + .33 * upper - p.y);
    };
    // The other one goes on between that arm and the ribs.
    const tuck = (arm, other, out, high, rise) => {
      const { tips, q, short } = under(arm, other, out);
      // The crook of a thick sleeve closes over a low tuck. Move the knuckles
      // up along the upper arm, keeping the fingers in the gap behind it.
      const axis = other.shoulder.clone().sub(other.elbow).normalize();
      const lift = rise ? 8 * over(.42 * upper + rise - arm.knuckle.clone().sub(other.elbow).dot(axis)) : 0;
      return over(tips.z + .02 * k - rise - q.z) + over(short) + over(other.elbow.y + high * upper - arm.knuckle.y) + lift;
    };
    sum += tuck(a, b, -1, .25, holds ? 0 : sleeveRise) + (holds ? hold(b, a) : tuck(b, a, 1, .42, sleeveRise));
    sum *= 2e4;
    for (const [i, arm] of arms.entries()) {
      sum += ((x[6 * i] - .05) / .1) ** 2 + ((x[6 * i + 1] - .15) / .15) ** 2;
      // Up and down a wrist gives little.
      const [turn, rise] = bend(arm.wrist.clone().sub(arm.elbow), arm.knuckle.clone().sub(arm.wrist));
      // Inwards, round what it holds, it gives more.
      sum += .5 * (turn / 25) ** 2 + .5 * (rise / 12) ** 2 + ((x[6 * i + 2] - .2) / .2) ** 2;
      // A forearm that climbs over a full chest would leave its hand in the air.
      sum += 8 * over((x[6 * i + 2] - .4) / .1);
    }
    return sum;
  }
  let x, best = Infinity;
  for (const from of starts) {
    let at = from, now = cost(at);
    for (let step = .16; step > .002;) {
      let better = false;
      for (let i = 0; i < at.length; i++) for (const by of [step, -step]) {
        const next = [...at], c = (next[i] += by, cost(next));
        if (c < now) { at = next; now = c; better = true; break; }
      }
      if (!better) step /= 2;
    }
    if (now < best && at[1] > 0 && at[7] > 0) { x = at; best = now; }
  }
  const arms = build(x), [a, b] = arms;
  const goal = (arm, to) => {
    const fingerDir = arm.knuckle.clone().sub(arm.wrist).normalize();
    return { position: arm.wrist, fingerDir, palmNormal: to.addScaledVector(fingerDir, -to.dot(fingerDir)).normalize(), contact: 1 };
  };
  const round = (arm, other) => goal(arm, beside(other, middle(arm), .5).sub(middle(arm)));
  // This forearm stays as it is between palm up and palm down.
  const tucked = (arm, other) => {
    const hand = goal(arm, gap(arm.knuckle).out.clone().negate().setY(0));
    if (bulkyTuck) {
      const axis = other.shoulder.clone().sub(other.elbow).normalize();
      const height = arm.knuckle.clone().sub(other.elbow).dot(axis);
      hand.position = hand.position.clone().addScaledVector(axis, clamp(.42 * upper + sleeveRise - height, 0, sleeveRise));
    }
    return hand;
  };
  // Over a very full chest they only fit with an elbow up in front. Nobody stands like that.
  const high = arms.some(({ shoulder, elbow }) => shoulder.y - elbow.y < .7 * upper);
  return { elbows: [a.elbow, b.elbow], hands: [tucked(a, b), holds ? round(b, a) : tucked(b, a)], strain: high ? upper : Math.max(under(a, b, -1).short, holds ? slack(b, a) : under(b, a, 1).short) };
}
