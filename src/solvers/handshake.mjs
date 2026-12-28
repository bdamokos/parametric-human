// Two people shake hands. World metres, +Y up, seconds.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { expectOptions } from '../shared/options.mjs';
import { claspToShake } from './clasp.mjs';
import { basis, checkPair, createStander, during, facing, glide, lengthOfArm, settle, watch } from './encounter-body.mjs';
import { handSide } from './vectors.mjs';

const { lerp } = MathUtils, DEG = Math.PI / 180, Y = new Vector3(0, 1, 0);
const ones = new Vector3(1, 1, 1), at = bone => new Vector3().setFromMatrixPosition(bone.matrixWorld);

// Seconds of a usual handshake: .92 to reach out, 1.96 in touch and .75 to take
// the hand back, with 2.8 shakes a second (Frontiers in Robotics and AI 2022, 758519).
const REACH = .92, TOUCH = 1.96, BACK = .8;
// The one who answers sees the hand come first, and is quicker.
const LATE = .2;

export function planHandshake(a, b, { at: spot, distance, hand = 'right', start = .6, shakes = 3, seed = 0, warmth = 1, standing = {}, ...more } = {}) {
  expectOptions(more, ['at', 'distance', 'hand', 'start', 'shakes', 'seed', 'warmth', 'standing'], 'option');
  expectOptions(standing, ['a', 'b'], 'person in standing');
  handSide(hand);
  checkPair(a, b, 'Shaking hands');
  const arms = [a, b].map(human => (human.setPose({ surfaceY: 0 }), human.root.updateMatrixWorld(true), lengthOfArm(human, hand)));
  distance ??= .86 * (arms[0] + arms[1]);
  if (!(distance > .3 && distance < 1.5 * (arms[0] + arms[1]))) throw new RangeError('These hands cannot meet across ' + distance + ' m');
  const where = facing(spot, distance), clasp = claspToShake(a, b, hand), sign = hand === 'right' ? 1 : -1;
  const people = { a: createStander(a, where.a, { seed: seed + ' a', standing: standing.a }), b: createStander(b, where.b, { seed: seed + ' b', standing: standing.b }) };
  const meet = start + REACH, apart = meet + TOUCH, plan = { hand, sign, people, clasp, where, distance, shakes, warmth, times: { start, meet, apart, end: apart + BACK + LATE }, duration: apart + BACK + .8 };
  // Lean as much as it is worth, and stand.
  const middle = meet + TOUCH / 2, faces = {}, elbows = {};
  for (const who in people) {
    const { human, stand, eyes } = people[who];
    stand(middle, trunk(plan, 1));
    faces[who] = eyes();
    elbows[who] = { shoulder: at(human.bones['upperarm_' + hand[0]]), elbow: at(human.bones['lowerarm_' + hand[0]]) };
  }
  plan.faces = faces;
  // Where the hands meet: height, along the line between the two and to the
  // side, and how the clasp turns, tips and rolls there.
  const height = .5 * (elbows.a.elbow.y + elbows.b.elbow.y);
  const cost = x => {
    const goals = goalsAt(plan, x), [one, two] = ['a', 'b'].map(who => people[who].effort(hand, goals[who]).cost);
    return one + two + .5 * Math.max(one, two) + 2 * (x[4] / .3) ** 2 + 2 * (x[5] / .3) ** 2 + (x[2] / .1) ** 2;
  };
  const ways = [[height, 0, 0, .4 * sign, 0, 0], [height + .06, 0, 0, .2 * sign, .15, 0]].map(x => settle(x, [.06, .05, .03, .2, .12, .12], cost));
  const best = ways.sort((a, b) => a.cost - b.cost)[0];
  plan.spot = best.x;
  plan.cost = best.cost;
  const goals = goalsAt(plan, best.x);
  plan.elbows = Object.fromEntries(['a', 'b'].map(who => [who, people[who].effort(hand, goals[who]).elbow]));
  plan.point = goals.point;
  return plan;
}

const trunk = ({ sign }, share) => ({ lean: 4 * share, twist: 7 * sign * share });

// The wrists of both for a place of the clasp.
function goalsAt({ clasp, where, sign }, [height, along, aside, yaw, pitch, roll], rise = 0) {
  const [A] = clasp.hands, point = where.middle.clone().addScaledVector(where.ahead, along).addScaledVector(where.left, aside).setY(height + rise);
  // Hand a points at b, palm to the side of its other hand and thumb up.
  const ahead = where.ahead.clone().applyAxisAngle(Y, yaw), palm = where.left.clone().multiplyScalar(sign).applyAxisAngle(Y, yaw);
  const tip = new Quaternion().setFromAxisAngle(palm, -sign * pitch).multiply(new Quaternion().setFromAxisAngle(ahead, roll));
  const turn = basis(ahead, palm).premultiply(tip).multiply(basis(A.along, A.normal).invert());
  const wrist = point.clone().sub(A.along.clone().multiplyScalar(clasp.share * A.size).addScaledVector(A.normal, A.front).applyQuaternion(turn));
  const first = new Matrix4().compose(wrist, turn, ones), second = first.clone().multiply(clasp.place), b = { position: new Vector3(), quaternion: new Quaternion() };
  second.decompose(b.position, b.quaternion, new Vector3());
  return { a: { position: wrist, quaternion: turn }, b, point };
}

// Up and down, a few times, less and less.
function shaking({ times: { meet }, shakes, warmth }, t) {
  if (!shakes) return 0;
  const from = meet + .28, rate = 2.8, u = t - from, long = shakes / rate;
  if (u <= 0 || u >= long) return 0;
  return .022 * warmth * Math.sin(2 * Math.PI * rate * u) * glide(u / .12) * (1 - glide((u - .35 * long) / (.65 * long)) * .75) * glide((long - u) / .15);
}

export function evaluateHandshake(plan, t, { a: ofA = {}, b: ofB = {} } = {}) {
  const { people, clasp, times: { start, meet, apart }, spot, sign, hand, warmth, faces, point } = plan, given = { a: ofA, b: ofB }, result = {};
  const goals = goalsAt(plan, spot, shaking(plan, t));
  for (const [i, who] of ['a', 'b'].entries()) {
    const { stand, reach, finish } = people[who], late = who === 'b' ? LATE : 0, away = who === 'a' ? 'b' : 'a';
    const share = glide((t - start - late) / (meet - start - late)) * (1 - glide((t - apart - .5 * late) / BACK));
    const body = during(t, start - .15 + late, 1, apart - .1, 1.1), look = during(t, start - .55 + .5 * late, .5, apart + BACK, .8);
    const down = during(t, start + .1 + late, .35, meet - .05, .4), smile = during(t, start - .3 + late, .7, apart + .5, 1.6);
    const frame = stand(t, { ...trunk(plan, body), pose: given[who].pose, gaze: watch(faces[away], point, down, look),
      morphs: { expr_smile_duchenne: .5 * warmth * smile, expr_brow_raise: .35 * warmth * during(t, start - .35 + late, .2, start + late, .35) } });
    // Open palms come in from beside each other, then close.
    const near = glide((t - meet + .32) / .32) * (1 - glide((t - apart) / .3)), goal = goals[who], solid = clasp.hands[i];
    const clear = solid.normal.clone().multiplyScalar(-.045).addScaledVector(solid.along, -.05).applyQuaternion(goal.quaternion).multiplyScalar(1 - near);
    const shut = glide((t - meet + .1) / .32) * (1 - glide((t - apart + .3) / .3)), values = clasp.open[i].map((from, k) => lerp(from, clasp.angles[i][k], shut));
    const solved = reach(hand, { position: goal.position.clone().add(clear), quaternion: goal.quaternion, elbow: plan.elbows[who] }, share, values, Math.min(1, 1.6 * share));
    finish();
    result[who] = { ...frame, error: { position: solved.positionError, turn: solved.orientationError } };
  }
  return { ...result, touching: t >= meet && t <= apart, point: goals.point, sign };
}
