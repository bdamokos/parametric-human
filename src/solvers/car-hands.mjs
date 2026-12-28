// The hands of a driver: round the rim at any hour, on the knob of the gear lever
// and with a finger on a button. Method: docs/vehicles.md.
import { Quaternion, Vector3 } from 'three';
import { handSkin } from '../shared/hand-contact.mjs';
import { anglesOf, handModel } from '../shared/hand-model.mjs';
import { onRim, rimOf } from '../shared/vehicle.mjs';
import { barTurn, fitBar, inPalm, onBar, ringRod } from './bar-grip.mjs';
import { at, clamp, degree, mix, seated, sides, sign, vec } from './car-seat.mjs';
import { closeHand, handTurn, rod } from './control-grip.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { table } from './rolling.mjs';
import { blur } from './push-plan.mjs';

// The palm can lie round the rim by so much, fingers towards the hub negative.
const TIPS = [-55, -15, 25].map(a => a * degree);
const blend = (a, b, u) => ({ position: a.position.clone().lerp(b.position, u), turn: a.turn.clone().slerp(b.turn, u), values: Float64Array.from(a.values, (v, i) => mix(v, b.values[i], u)) });

// The hours, from the top clockwise as the driver sees them, that a hand is asked for.
const HOURS = { from: -180, to: 180, step: 15 };

export function fitHands(driver) {
  const { human, car, setting } = driver, { skeleton } = human, { radius, grip } = car.wheel;
  human.setPose(seated(driver));
  driver.hands = {};
  for (const side of sides) {
    const fits = TIPS.map(tip => fitBar(skeleton, side, grip, { thumb: 'along', solid: ringRod(radius, grip, tip) })), model = handModel(skeleton, side);
    const pick = tip => { const u = clamp((tip - TIPS[0]) / (TIPS[1] - TIPS[0]), 0, TIPS.length - 1), i = Math.min(TIPS.length - 2, Math.floor(u)); return [fits[i], fits[i + 1], u - i]; };
    const own = driver.hands[side] = { side, k: sign(side), model, scale: fits[0].scale, fits };
    // The hand at an hour of the rim: `loose` slides, `open` has let go.
    own.at = (hour, { tip = own.tip(hour), loose = 0, open = 0, off = new Vector3() } = {}) => {
      const [a, b, u] = pick(tip), held = blend(a.held, b.held, u), { out, up } = rimOf(car, setting), away = vec(out).negate(), radial = vec(up).multiplyScalar(Math.cos(hour)).add(new Vector3(-Math.sin(hour), 0, 0));
      const along = new Vector3(Math.cos(hour), 0, 0).addScaledVector(vec(up), Math.sin(hour)), palm = radial.multiplyScalar(-Math.cos(tip)).addScaledVector(away, Math.sin(tip)), turn = barTurn(along, palm);
      const goal = onBar({ held }, vec(onRim(car, setting, hour)).add(off).addScaledVector(palm, -.002 * loose), turn);
      return { ...goal, values: held.values.map((v, i) => mix(mix(v, mix(a.loose[i], b.loose[i], u), loose), mix(a.open[i], b.open[i], u), open)) };
    };
    Object.assign(own, easiest(driver, own));
  }
  for (const side of sides) driver.hands[side].skin = handSkin(skeleton, side);
  return driver;
}

// Where the elbow is for an arm from shoulder to wrist that has swung out by
// `swing` from hanging straight down, 0. A point for `elbowPole`.
export function elbowAt(shoulder, wrist, swing, k) {
  const axis = wrist.clone().sub(shoulder), middle = axis.clone().multiplyScalar(.5).add(shoulder);
  axis.normalize();
  const down = new Vector3(0, -1, 0).addScaledVector(axis, axis.y).normalize(), out = axis.cross(down).multiplyScalar(k);
  return middle.addScaledVector(down, .3 * Math.cos(swing)).addScaledVector(out, .3 * Math.sin(swing));
}

// How the palm lies on the rim and how far the elbow swings out at every hour, so
// that the wrist has the easiest time and nothing jumps on the way round.
function easiest({ human, car, k }, own) {
  const { skeleton, bones } = human, { side, k: s } = own, n = Math.round((HOURS.to - HOURS.from) / HOURS.step), rows = [];
  const states = [-45, -28, -10, 8, 25].flatMap(tip => [6, 26, 46, 66].map(swing => ({ tip: tip * degree, swing: swing * degree }))), shoulder = at(bones['upperarm_' + side[0]]);
  for (let i = 0; i <= n; i++) {
    const hour = (HOURS.from + i * HOURS.step) * degree, goals = new Map();
    rows.push(states.map(({ tip, swing }) => {
      if (!goals.has(tip)) goals.set(tip, own.at(hour, { tip }));
      const goal = goals.get(tip), arm = solveHandChain(skeleton, side, { position: goal.position, quaternion: goal.quaternion, elbowPole: elbowAt(shoulder, goal.position, swing, s), elbowFixed: true }, { spine: false });
      const wide = Math.max(0, s * k * arm.elbow.x - (car.half - .05)), miss = arm.orientationError;
      return { cost: 30 * miss + 60 * miss ** 2 + 300 * arm.positionError + 2 * arm.wristDeviation ** 2 + .5 * arm.wristFlex ** 2 + (s === k ? 200 * wide ** 2 : 0) + .6 * (swing - .35) ** 2 + .15 * tip * tip, miss };
    }));
  }
  // The cheapest way through the hours, a few degrees at a time.
  const total = rows.map(row => row.map(c => ({ sum: c.cost, from: -1 })));
  for (let i = 1; i <= n; i++) states.forEach((state, j) => {
    let best = Infinity, from = 0;
    states.forEach((before, m) => { const c = total[i - 1][m].sum + 5 * (state.tip - before.tip) ** 2 + 5 * (state.swing - before.swing) ** 2; if (c < best) { best = c; from = m; } });
    total[i][j] = { sum: rows[i][j].cost + best, from };
  });
  let j = 0;
  total[n].forEach((c, m) => { if (c.sum < total[n][j].sum) j = m; });
  const path = [];
  for (let i = n; i >= 0; i--) { path[i] = j; j = total[i][j].from; }
  const read = name => { const f = table(blur(path.map(m => states[m][name]), 2), HOURS.step * degree); return hour => f(clamp(hour, HOURS.from * degree, HOURS.to * degree) - HOURS.from * degree); };
  return { tip: read('tip'), swing: read('swing'), misses: path.map((m, i) => ({ hour: HOURS.from + i * HOURS.step, miss: rows[i][m].miss / degree, tip: states[m].tip / degree, swing: states[m].swing / degree })) };
}

// The hand over the knob of the gear lever, in the frame of the knob: the palm on
// top and behind, the fingers down its front.
const KNOB = { index: { mcp: 46, pip: 58, dip: 30, spread: 3 }, middle: { mcp: 50, pip: 62, dip: 32 }, ring: { mcp: 52, pip: 64, dip: 32, spread: -4 }, pinky: { mcp: 50, pip: 60, dip: 30, spread: -9 }, thumb: { abduct: 18, flex: 4, roll: 16, mcp: 14, ip: 20 } };
export function gripKnob(own, radius) {
  const { model, k, scale } = own, skin = own.skin, ball = rod([0, 0, 0], [0, -.004, 0], radius), stem = rod([0, -.02, 0], [0, -.12, 0], .009, .011);
  const turn = handTurn(model, new Vector3(-.18 * k, -.2, 1), new Vector3(-.12 * k, -1, -.12)), values = anglesOf(model, KNOB), position = inPalm(skin, radius / scale, { back: .03, ball: true }).multiplyScalar(-scale).applyQuaternion(turn);
  const held = closeHand(skin, { position, turn, values, scale, solids: [ball, stem], hold: { shift: .02, turn: .2 },
    touches: [{ patch: 'palm', solid: ball, weight: .5, face: .05 }, ...['index', 'middle', 'ring', 'thumb'].map(d => ({ patch: d + '.pad', solid: ball, weight: .15, face: .05 }))] });
  const open = Float64Array.from(held.values, (v, i) => { const { control, low, high } = model.angles[i]; return clamp(v - ({ mcp: 22, pip: 30, dip: 14, flex: 14 }[control] ?? 0) * degree, low, high); });
  return { held, open };
}

// The hand with its index finger on a spot that faces the driver.
const POINT = { index: { mcp: 12, pip: 14, dip: 8 }, middle: { mcp: 50, pip: 62, dip: 32 }, ring: { mcp: 56, pip: 68, dip: 36 }, pinky: { mcp: 56, pip: 66, dip: 34 }, thumb: { abduct: 6, flex: 8, roll: 14, mcp: 20, ip: 24 } };
export const pointing = own => anglesOf(own.model, POINT);
