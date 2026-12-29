// One person passes something to another. World metres, +Y up, seconds.
import { MathUtils, Quaternion, Vector3 } from 'three';
import { checkObjectFields } from '../shared/object-fields.mjs';
import { expectOptions } from '../shared/options.mjs';
import { checkPair, createStander, during, facing, glide, lengthOfArm, settle, watch } from './encounter-body.mjs';
import { GripError, fitHandle, withdrawal } from './object-grasp.mjs';
import { DEG, handSide } from './vectors.mjs';

const { lerp } = MathUtils, Y = new Vector3(0, 1, 0), X = new Vector3(1, 0, 0);
const at = bone => new Vector3().setFromMatrixPosition(bone.matrixWorld);
const turned = (yaw, pitch) => new Quaternion().setFromAxisAngle(Y, yaw).multiply(new Quaternion().setFromAxisAngle(X, pitch));

// Seconds. The giver takes as long as anybody who reaches out. The taker sets
// off while the thing is on its way and gets there just after it. Both hold it
// for a moment, longer when it is heavy.
const GIVE = 1, NOTICE = .3, TAKE = .95, LET_GO = .28, HOME = .95;

// Everything that `x` says about the thing where it changes hands.
const readings = ['height', 'along', 'aside', 'yaw', 'pitch', 'giver', 'taker'];

export function planHandover(giver, taker, object, { at: spot, distance, giverHand = 'right', takerHand = 'right', start = .6, seed = 0, warmth = 1, standing = {}, ...more } = {}) {
  expectOptions(more, ['at', 'distance', 'giverHand', 'takerHand', 'start', 'seed', 'warmth', 'standing'], 'option');
  expectOptions(standing, ['a', 'b'], 'person in standing');
  checkPair(giver, taker);
  [giverHand, takerHand].forEach(handSide);
  checkObjectFields({ ...object, motion: undefined }, { meshOnly: true });
  const { parts, handles, massKg = .3 } = object;
  if (handles?.length !== 2) throw new RangeError('Expected two handles, first the one of the giver');
  if (!(massKg > 0)) throw new RangeError('Expected a positive massKg');
  const solids = parts.map(part => part.yaw === undefined ? part : { ...part, yaw: part.yaw * DEG }), sides = { a: giverHand, b: takerHand };
  // On an edge the thumb goes on top and the fingers below, unless the arms like the other way much better.
  const ways = {};
  for (const [i, [who, human]] of [['a', giver], ['b', taker]].entries()) {
    const { part: id, yawDeg, ...spec } = handles[i], part = solids.find(part => part.id === id);
    human.setPose({ surfaceY: 0 });
    human.root.updateMatrixWorld(true);
    ways[who] = [];
    let trouble;
    for (const reverse of spec.style === 'grip' || spec.style === 'pinch' ? [true, false] : [undefined]) try {
      ways[who].push(fitHandle(human, sides[who], { ...spec, reverse, part, yaw: (yawDeg ?? 0) * DEG }, solids));
    } catch (error) {
      if (!(error instanceof GripError)) throw error;
      trouble = error;
    }
    if (!ways[who].length) throw trouble;
  }
  let fits = { a: ways.a[0], b: ways.b[0] };
  const arms = lengthOfArm(giver, giverHand) + lengthOfArm(taker, takerHand);
  distance ??= .92 * arms + .5 * fits.a.wrist.distanceTo(fits.b.wrist);
  if (!(distance > .3 && distance < 1.6 * arms)) throw new RangeError('These hands cannot meet across ' + distance + ' m');
  const where = facing(spot, distance), people = { a: createStander(giver, where.a, { seed: seed + ' a', standing: standing.a }), b: createStander(taker, where.b, { seed: seed + ' b', standing: standing.b }) };
  const there = start + GIVE, taken = start + NOTICE + TAKE, released = taken + .22 + Math.min(.5, .25 * massKg), end = released + LET_GO + HOME;
  const plan = { sides, people, where, distance, warmth, times: { start, there, taken, released, end }, duration: end + .8, elbows: {}, faces: {} };
  // The hand may go round a cylinder that stands upright. A bottle stays upright too.
  const round = who => { const { part, style } = fits[who].spec; return (style === 'wrap' || style === 'cap') && !part.horizontal; }, upright = round('a') || round('b');
  const spin = (who, angle) => {
    const { wrist, turn, retreat, spec: { part } } = fits[who], q = new Quaternion().setFromAxisAngle(Y, angle), centre = new Vector3(...part.center ?? [0, 0, 0]);
    return { wrist: wrist.clone().sub(centre).applyQuaternion(q).add(centre), turn: q.clone().multiply(turn), retreat: retreat.clone().applyQuaternion(q) };
  };
  const goalOf = ({ position, quaternion }, { wrist, turn }) => ({ position: wrist.clone().applyQuaternion(quaternion).add(position), quaternion: quaternion.clone().multiply(turn) });
  // The upright line in the middle of the thing, seen from its origin.
  const heights = {};
  for (const who in people) {
    const { human, stand, eyes } = people[who];
    stand(taken, trunk(sides[who], 1));
    plan.faces[who] = eyes();
    heights[who] = { elbow: at(human.bones['lowerarm_' + sides[who][0]]).y, shoulder: at(human.bones['upperarm_' + sides[who][0]]) };
  }
  const middle = () => fits.a.wrist.clone().lerp(fits.b.wrist, .5), ahead = where.a.yaw;
  // Where it changes hands: about midway (Kopnarski et al. 2023), at a height that both like.
  const height = .5 * (heights.a.elbow + heights.b.elbow) + .06;
  const passing = ([y, along, aside, yaw, pitch]) => {
    const quaternion = turned(ahead + yaw, pitch), point = where.middle.clone().addScaledVector(where.ahead, along).addScaledVector(where.left, aside).setY(y);
    return { quaternion, position: point.sub(middle().applyQuaternion(quaternion)) };
  };
  const cost = x => {
    const place = passing(x), [one, two] = ['a', 'b'].map((who, i) => people[who].effort(sides[who], goalOf(place, spin(who, x[5 + i]))).cost);
    const below = ['a', 'b'].filter(who => fits[who].spec.reverse === false).length;
    return one + two + .5 * Math.max(one, two) + 8 * below + 6 * (x[1] / .1) ** 2 + 2 * (x[2] / .1) ** 2 + 4 * (x[4] / .5) ** 2;
  };
  // Which way round it goes is open, so begin from all sides.
  const steps = [.06, .03, .04, .3, upright ? 0 : .2, round('a') ? .3 : 0, round('b') ? .3 : 0], starts = [];
  for (const a of ways.a) for (const b of ways.b) for (let k = 0; k < 8; k++) for (const [one, two] of round('a') || round('b') ? [[0, 0], [round('a') ? 1.6 : 0, round('b') ? 1.6 : 0], [0, round('b') ? 3.1 : 0], [round('a') ? 1.6 : 0, round('b') ? -1.6 : 0]] : [[0, 0]]) {
    const x = [height, 0, 0, k * Math.PI / 4, 0, one, two];
    fits = { a, b };
    starts.push({ x, fits, cost: cost(x) });
  }
  const best = starts.sort((a, b) => a.cost - b.cost).slice(0, 4).map(from => {
    fits = from.fits;
    return { ...settle(from.x, steps, cost), fits };
  }).sort((a, b) => a.cost - b.cost)[0];
  plan.fits = fits = best.fits;
  plan.spot = Object.fromEntries(readings.map((name, i) => [name, best.x[i]]));
  plan.cost = best.cost;
  plan.holds = { a: spin('a', best.x[5]), b: spin('b', best.x[6]) };
  // Before and after, each has it in front of the waist, on the side of the hand.
  const carrying = who => {
    const { x, z, yaw } = where[who], { wrist } = plan.holds[who], sign = sides[who] === 'right' ? -1 : 1, front = new Vector3(Math.sin(yaw), 0, Math.cos(yaw)), left = new Vector3(front.z, 0, -front.x);
    const arm = lengthOfArm(people[who].human, sides[who]), low = heights[who].elbow - .03;
    const place = ([y, far, aside, turn, pitch]) => {
      const quaternion = turned(yaw + turn, pitch), hand = new Vector3(x, y, z).addScaledVector(front, far).addScaledVector(left, aside);
      return { quaternion, position: hand.sub(wrist.clone().applyQuaternion(quaternion)) };
    };
    const cost = x => people[who].effort(sides[who], goalOf(place(x), plan.holds[who])).cost + ((x[0] - low) / .08) ** 2 + ((x[1] - .47 * arm) / .06) ** 2 + ((x[2] - sign * .3 * arm) / .06) ** 2 + 4 * (x[4] / .5) ** 2;
    const from = best.x[3] + ahead - yaw;
    return place([0, .5, -.5, 1, -1].map(more => settle([low, .47 * arm, sign * .3 * arm, from + more, upright ? 0 : best.x[4]], [.05, .04, .04, .3, upright ? 0 : .2], cost)).sort((a, b) => a.cost - b.cost)[0].x);
  };
  plan.places = { a: carrying('a'), b: carrying('b'), between: passing(best.x) };
  for (const who in people) {
    const elbow = place => people[who].effort(sides[who], goalOf(place, plan.holds[who])).elbow;
    plan.elbows[who] = { own: elbow(plan.places[who]), between: elbow(plan.places.between) };
  }
  plan.goalOf = goalOf;
  plan.point = middle().applyQuaternion(plan.places.between.quaternion).add(plan.places.between.position);
  return plan;
}

const trunk = (side, share) => ({ lean: 3.5 * share, twist: (side === 'right' ? 7 : -7) * share });

// Where the thing is.
function objectAt({ places: { a, b, between }, times: { start, there, released } }, t) {
  const [from, to, share] = t < released + .1 ? [a, between, glide((t - start) / (there - start))] : [between, b, glide((t - released - .1) / HOME)];
  return { position: from.position.clone().lerp(to.position, share), quaternion: from.quaternion.clone().slerp(to.quaternion, share) };
}

export function evaluateHandover(plan, t, { a: ofA = {}, b: ofB = {} } = {}) {
  const { people, sides, fits, holds, places, faces, elbows, warmth, goalOf, times: { start, there, taken, released, end } } = plan, given = { a: ofA, b: ofB }, result = {};
  const object = objectAt(plan, t), going = glide((t - start) / (there - start)), coming = glide((t - released - .1) / HOME), middle = holds.a.wrist.clone().lerp(holds.b.wrist, .5).applyQuaternion(object.quaternion).add(object.position);
  for (const who of ['a', 'b']) {
    const { stand, reach, finish } = people[who], side = sides[who], fit = fits[who], hold = holds[who], away = who === 'a' ? 'b' : 'a', gives = who === 'a';
    const body = gives ? during(t, start - .15, 1, released, 1.1) : during(t, start + NOTICE - .15, 1, released, 1.1);
    const down = gives ? during(t, start - .35, .35, released - .1, .4) : during(t, start + .1, .35, released + .15, .5);
    const smile = gives ? during(t, start - .2, .7, end - .3, 1.4) : during(t, taken - .1, .6, end + .1, 1.4), nod = gives ? 0 : during(t, released + .35, .3, released + .7, .45);
    const gaze = watch(faces[away], middle, down, during(t, start - .5 - (gives ? .3 : 0), .5, end - .1, .9));
    const frame = stand(t, { ...trunk(side, body), pose: given[who].pose, gaze: { ...gaze, headOffset: { pitch: 9 * warmth * nod } }, morphs: { expr_smile_duchenne: .42 * warmth * smile } });
    // A hand that is not on the thing yet is open and stands off a little.
    const open = gives ? glide((t - released) / LET_GO) : 1 - glide((t - taken + .42) / .42);
    const share = gives ? 1 - glide((t - released - .12) / HOME) : glide((t - start - NOTICE) / TAKE);
    // Nobody reaches after a thing that moves: the taker goes to where it will be, and the giver comes back from there.
    const goal = goalOf(gives ? t < released ? object : places.between : t < taken ? places.between : object, { wrist: hold.wrist.clone().addScaledVector(hold.retreat, withdrawal(open)), turn: hold.turn });
    const elbow = gives ? elbows.a.own.clone().lerp(elbows.a.between, going) : elbows.b.between.clone().lerp(elbows.b.own, coming);
    const solved = reach(side, { ...goal, elbow }, share, fit.fingers(open), gives ? 1 - glide((t - released - .3) / .7) : glide((t - start - NOTICE) / (.6 * TAKE)));
    finish();
    result[who] = { ...frame, holds: open === 0, error: { position: solved.positionError, turn: solved.orientationError } };
  }
  return { ...result, object: { position: object.position.toArray(), rotation: object.quaternion.toArray() }, holder: t < taken ? 'a' : t < released ? 'both' : 'b' };
}
