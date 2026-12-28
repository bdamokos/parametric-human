import { Matrix4, Quaternion, Vector3 } from 'three';
import { chewing } from './chewing.mjs';
import { meetHand } from './hand-bite.mjs';
import { draw, keyOf } from '../shared/seeded.mjs';
import { shifting, wandering } from './table-gaze.mjs';
import { clamp, positive } from './vectors.mjs';

const down = new Vector3(0, -1, 0);
const shaftAxis = new Vector3(0, 1, 0);
// Seconds from the arrival of a mouthful until the lips have shut behind it.
const SHUT = .30;
// Seconds from the plate to the lips, at the lips, and after the last swallow.
const LIFT = 1.17, BITE = .50, REST = 1.5;
// Seconds to take the utensil up from its place beside the dish and load it.
const LOAD = .96, KNIFE = .55;

// Turn an implement about its working end. At the dish the handle can
// point back towards the elbow. Near the mouth keep the approach frontal.
export function mealBearings(style, side, tripod) {
  const sign = side === 'right' ? -1 : 1;
  const choices = [];
  // The pinning fork must stay aligned with the knife at the plate.
  // A hand near its flexion limit can turn it a little farther on the lift.
  const pin = style === 'cutting';
  if (pin) {
    // Keep the purchase from the cut. Lift with the forearm and let
    // the thumb come round as the fork approaches from the side.
    for (const yaw of [.22, .45, .68])
      for (const roll of [-.85, -.45, 0, .45, .85])
        choices.push({ dish: 0, lips: sign * yaw, roll: sign * roll });
    return choices;
  }
  const atDish = [0, .38, .76];
  // With the shaft on three pads the handle may have to point straight
  // back at the chest to avoid bending the wrist sideways.
  if (tripod) atDish.push(1.33);
  for (const dish of atDish)
    for (const lips of [0, .15, .29])
      choices.push({ dish: sign * dish, lips: sign * lips });
  return choices;
}

// The mouthful keeps the pose in which the points went into it, in the
// frame of the fork. A bearing turns the fork at the dish.
export function pinned({ start, offset }, bearing) {
  const inverse = mealRotation(start.clone(), 0, bearing).invert();
  return { start, offset, rotation: inverse.toArray(), position: offset.clone().applyQuaternion(inverse).toArray() };
}

export function mealRotation(rotation, approach, bearing) {
  if (!bearing) return rotation;
  const yaw = bearing.dish + (bearing.lips - bearing.dish) * approach;
  const q = new Quaternion().setFromAxisAngle(shaftAxis, yaw).multiply(rotation);
  if (bearing.roll) q.multiply(new Quaternion().setFromAxisAngle(shaftAxis, bearing.roll * approach));
  return q;
}

// Y points back along the handle from the working end. Keep the bowl
// facing up as the hand moves in from the side.
function utensil(x, y, z) {
  const shaft = new Vector3(x, y, z).normalize();
  const across = shaft.clone().cross(down).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(across, shaft, across.clone().cross(shaft)));
}

// Level the handle early in the lift. Turning in the horizontal plane
// while the handle still points up would pull the elbow above the wrist.
function pinningFork(side, travel) {
  const yaw = 2.34 - 2.03 * travel;
  const pitch = .357 - .868 * (travel + .83 * travel * (1 - travel));
  return utensil(side * Math.sin(yaw), Math.tan(pitch), Math.cos(yaw));
}

function slice(t, duration, side, x, ease) {
  const u = clamp(t / duration, 0, 1);
  const load = ease(u / .21) * ease((1 - u) / .16);
  const stroke = Math.sin(6 * Math.PI * u) * load;
  const clear = ease((u - .87) / .13);
  const rotation = utensil(side * .52, .17, -.83);
  // Saw along the blade. Keep its intersection with the centre line
  // of the food at the cut even while the point moves back and forth.
  const z = .048 + .028 * stroke;
  // Start with a shallow score and work down to the plate over three
  // strokes. Compensate for the slope of the blade as it moves.
  const depth = ease((u - .14) / .68);
  const edge = .029 - .009 * depth - (z - .048) * .06;
  const offset = new Vector3(x + side * (.071 * clear - z * .52 / .83), .043 + (edge - .043) * load, z);
  return { rotation, offset, effort: .65 * load, stroke };
}

export function mealPath(motion, hand, ease) {
  const { course } = motion;
  const cut = motion.type === 'cut', spoon = course?.bowl === true;
  const count = course?.servings ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > 32) throw RangeError('Expected 1 to 32 servings');
  const width = course ? positive(course.width, 'portion width') : 0;
  const s = hand === 'right' ? -1 : 1, serving = cut ? -s : s, loading = cut ? KNIFE : LOAD;
  const sawing = cut ? positive(motion.seconds ?? 2.4, 'seconds') : 0;
  // Everyone eats at an uneven pace. Each round has its own lift, bow and
  // chewing. The arm loads the next piece while the jaw finishes this one.
  const key = keyOf(motion.type + count, 7), vary = (i, slot, size) => 1 + size * (2 * draw(key, 16 * i + slot) - 1);
  const rounds = [];
  for (let i = 0, start = 0; i < count; i++) {
    // The last piece is loose. Take it straight to the mouth.
    const tail = cut && course && i === count - 1 ? sawing : 0;
    const lead = course ? sawing + loading - tail : 0, lift = LIFT * vary(i, 0, .07), arrival = start + lead + lift;
    const chew = chewing(motion.type, i, ease), swallowed = arrival + BITE + chew.duration;
    rounds.push({ start, lead, lift, arrival, chew, tail, swallowed, arc: vary(i, 1, .22), bow: vary(i, 2, .13), roll: .12 * (vary(i, 3, 1) - 1), look: vary(i, 4, .4) });
    // The lips have to be free again before they open for the next piece.
    start = Math.max(arrival + BITE + 1.75, swallowed + .30 + .52 - LIFT * .93 - (course ? sawing + loading - (cut && i === count - 2 ? sawing : 0) : 0));
  }
  const last = rounds.at(-1), duration = cut && !course ? sawing : last.swallowed + (course ? REST : .4);
  // Look up while chewing, down again for the next piece.
  const spans = rounds.map((r, i) => [r.arrival + BITE + .45 * r.look, i + 1 < count ? rounds[i + 1].start - .75 : duration]);
  const look = wandering(motion.type, spans, ease);
  // A steep fork goes into the food from above and keeps the hand over the
  // rim. Between mouthfuls the hand lies beside the dish, its edge on the
  // table, and holds the utensil almost level over the rim.
  const start = cut ? pinningFork(serving, 0) : utensil(s * .75, spoon ? .84 : .90, -.18);
  // Its working end dips and rises a little while the hand stays put.
  const aside = t => {
    const level = spoon ? .17 : .33, dip = .045 * Math.sin(.93 * t) + .03 * Math.sin(1.61 * t + 2);
    return { rotation: utensil(s * .75, level + dip, -.18),
      offset: new Vector3(s * (spoon ? .060 : .075), (spoon ? .076 : .037) - .16 * dip, spoon ? -.045 : -.055) };
  };
  const end = utensil(serving * .29, -.50, .90);
  // The portion stays flat against the plate until it separates. Record
  // its transform on the embedded tines at that instant, before lifting.
  // The pointed end curves about 2.5 mm below the origin. Embed it
  // 7–8 mm into the 18 mm portion, leaving the plate well clear.
  // A tender piece takes the points as far as its middle.
  const middle = course && !spoon ? .007 + course.piece[1] : 0;
  // The slanting points go in at the middle of the top.
  const pierce = new Vector3(serving * .001, cut ? .0198 : middle - .003, cut ? 0 : .0025);
  const pin = course && !spoon && { start, offset: new Vector3(0, middle, 0).sub(pierce) };
  const depth = pin ? Math.hypot(...course.piece) + .003 : spoon ? .030 : 0;
  // As the handle swings round, the working end gives way inwards. The
  // hand comes up on a short line instead of a detour to the side.
  const arc = cut ? new Vector3(serving * .016, .023, -.078) : new Vector3(-serving * .035, .048, -.020);
  const checks = cut ? [0, ...[1, 3, 5, 6, 7, 9, 11].map(i => sawing * i / 12), sawing] : [0];
  const bites = cut && !course ? [] : rounds.map(r => r.arrival);
  // The first and last piece bracket the lateral travel across the plate.
  if (bites.length) for (const { start, lead, lift, arrival } of new Set([rounds[0], last])) {
    if (start) checks.push(...cut ? [] : [start], start + lead);
    checks.push(...[0, .35, .68, .94].map(t => start + lead + t), ...[0, BITE, BITE + .35, BITE + .7].map(t => arrival + t));
  }
  return {
    duration, bites, checkpoints: [...checks, duration],
    at(seconds) {
      const elapsed = clamp(seconds, 0, duration), index = rounds.findLastIndex(r => elapsed >= r.start);
      const round = rounds[index], { lead, lift, tail } = round;
      const last = index === count - 1, t = elapsed - round.start, time = t - lead;
      if (cut && !course) return { ...slice(t, sawing, s, 0, ease),
        support: { rotation: start, offset: new Vector3(-s * .022, .027 - .019 * ease(t / .31), -.004) } };
      const travel = ease(time / lift) * ease((lift + BITE + 1.09 - time) / 1.09);
      const ready = ease(time / (lift - .12)) * ease((lift + BITE + .69 - time) / .69);
      const close = time - lift;
      const openJaw = ease((time - lift + .52) / .38) * (1 - ease((close + .05) / .46));
      // The lips seal round the fork while the food still holds the teeth
      // apart. The jaw follows once the empty tines are out.
      const strip = ease((close - .02) / .30) * (1 - ease((close - .60) / .26));
      const eaten = Number(close >= SHUT);
      // The jaw works on the piece that went in last.
      const mouthful = elapsed > round.arrival + BITE ? round : rounds[index - 1];
      const since = mouthful ? elapsed - mouthful.arrival - BITE : 0;
      const { jaw, sway, clench, cheek, full, swallow } = (mouthful ?? round).chew.at(since);
      const shut = piece => 1 - ease((elapsed - piece.swallowed) / .3);
      const seal = Math.max(ease((close - .03) / .29) * shut(round), index ? shut(rounds[index - 1]) : 0);
      const [away, back] = spans[index];
      const glance = ease((elapsed - away) / .6) * (last ? 1 : 1 - ease((elapsed - back) / .6));
      const rotation = cut ? pinningFork(serving, travel) : start.clone().slerp(end, travel);
      // Pick up with the bowl level, then roll towards the near corner
      // of the mouth instead of asking the forearm for a full half turn.
      if (course && !cut) rotation.multiply(new Quaternion().setFromAxisAngle(shaftAxis,
        -s * (.37 * travel + (.25 + round.roll) * 4 * travel * (1 - travel))));
      // The utensil settles into the food before loading, and comes back
      // empty above the next portion. No events have to fire between seeks.
      const reset = ease((close - BITE - .55) / 1.1);
      const x = spoon ? 0 : serving * ((count - 1) / 2 - index) * width;
      const load = ease((t - (cut ? .02 : .44)) / (cut ? .32 : .40)) * (1 - ease(time / .3));
      const split = cut && !last ? ease((t - .87 * sawing) / (.13 * sawing + .31)) : 0;
      const take = ease((time + .16) / (pin ? .16 : .26));
      // Draw the cut piece towards the diner as well as sideways.
      // Keep that displacement on the fork until it leaves the plate.
      const shift = serving * .016 * split, draw = -.018 * split;
      const place = course && !spoon ? x + shift * (1 - reset) - serving * (last ? 0 : width * reset) : 0;
      const height = spoon ? .082 - (.04 + .036 * index / count) * load : .054 - .042 * load;
      const offset = new Vector3(course ? place : s * .035, height, spoon ? -.024 + .047 * load : 0);
      if (pin) {
        offset.x += pierce.x;
        offset.z += pierce.z + draw * (1 - reset);
        const over = cut ? .054 : .042;
        offset.y = over + (pierce.y - over) * load;
      }
      // With the plate empty the pinning fork comes to rest on it, handle low.
      if (cut && last) offset.lerp(new Vector3(-s * .02, .0102, .004), ease((close - BITE - .7) / 1.25));
      if (course && !cut) {
        const idle = Math.max(ease((close - BITE - .40) / 1.25), 1 - ease(t / .68));
        const rest = aside(elapsed);
        // The wrist comes back first, then eases down and rolls inward
        // once the empty utensil clears the dish.
        const settle = Math.max(1 - ease(t / .48), ease((close - BITE - 1.20) / .76));
        rest.offset.y += .008 * (1 - settle);
        rest.offset.z -= .016 * settle;
        rest.rotation.multiply(new Quaternion().setFromAxisAngle(shaftAxis, s * .13 * settle));
        offset.lerp(rest.offset, idle);
        rotation.slerp(rest.rotation, idle);
      }
      offset.multiplyScalar(1 - travel).addScaledVector(arc, 4 * round.arc * travel * (1 - travel));
      const meal = course && { index, x, step: -serving * width, shift, draw, take, remaining: count - index - take, swallow, depth,
        pin: pin && pinned(pin) };
      if (meal) {
        // Bring the bite in front of the lips before moving it in along
        // the handle. Draw the fork out the same way once they have shut.
        const entering = ease((time - .35) / .48) * ease((lift - time) / .31);
        meal.withdrawal = .046 * ease((close - .23) / .43) * ease((lift + BITE + .78 - time) / .54);
        offset.addScaledVector(shaftAxis.clone().applyQuaternion(rotation), .046 * entering + meal.withdrawal);
      }
      const gripped = meal ? ease((close + .02) / .24) : 0;
      const face = { approach: travel, gripped, ready, bow: round.bow, gape: .66 * openJaw + .24 * strip * (1 - full), wide: openJaw, strip: strip * (1 - full), jaw, sway, clench, cheek, full, swallow, seal, glance, eaten, meal,
        regard: look(elapsed), shift: shifting(elapsed),
        // Between mouthfuls stay a little over the plate. Sit back at the end.
        poise: course ? .3 * ease(elapsed / .9) * (last ? 1 - ease((elapsed - round.swallowed + .2) / 1.3) : 1) : 0 };
      if (!cut) return { ...face, rotation, offset };
      // The fork stays with the portion. Park the blade clear of the
      // fingers during the bite and return over the next cut on the exhale.
      const knife = slice(last ? sawing : t, sawing, s, x + s * width / 2, ease);
      if (!last) knife.offset.x += s * (width - (index + 2 < count ? .071 : 0)) * reset;
      // The portion yields under the working edge before it comes free.
      meal.compression = last ? 0 : .18 * knife.effort * (1 + .26 * knife.stroke);
      const rest = ease((time + .52) / 1.20) * (last ? 1 : 1 - reset);
      // Rest the blade just inside the rim, independent of which slice
      // came off. The hand can still pivot about it as the diner leans in.
      const settle = ease((time - .50) / 1.55);
      // The tip rises slightly as the handle lowers, pivoting on the edge.
      knife.offset.lerp(new Vector3(s * .102, .0225 + .0005 * settle, .020 - .004 * settle), rest);
      knife.rotation.slerp(utensil(s * (.36 + .06 * settle), .23 - .06 * settle, -.92), rest);
      return { ...face, ...knife, support: { rotation, offset } };
    },
  };
}

export function eating(entry, move) {
  const { gape, wide, strip, ready, bow, brace = 0, jaw, sway, clench, cheek, full, swallow, glance, handheld, regard: { head, eyes }, shift, poise = 0 } = move;
  const tracking = (1 - ready) * (1 - glance);
  entry.gaze.headWeight *= tracking;
  entry.gaze.weight *= tracking;
  entry.eyes = { yaw: glance * eyes.yaw, pitch: 19 * ready + glance * eyes.pitch };
  const { spine } = entry.joints, free = 1 - ready;
  spine.lean += (handheld ? 8 : 14) * (bow * ready + poise * free) - 2.5 * brace + shift.lean * free;
  spine.twist += (shift.twist + .2 * glance * head.yaw) * free;
  spine.side = (spine.side ?? 0) + shift.side * free;
  // The head tips back as the jaw opens, by a tenth of its way in small strokes
  // and more in wide ones, and stays back a little over a mouthful.
  const open = gape + jaw, back = (1.6 + .8 * open) * open + 2 * full;
  entry.joints.head = { ...entry.joints.head, yaw: glance * head.yaw, pitch: ready * bow * 8 + glance * head.pitch - 6 * brace - back - swallow * 4, tilt: (entry.joints.head?.tilt ?? 0) + .8 * sway };
  // The food fills one cheek. It bulges as the teeth come together on it.
  const bolus = side => cheek * side > 0 ? full * (.46 + .30 * clench) : 0;
  entry.tongue = { ...entry.tongue, low: .72 * wide, velar: .85 * swallow };
  entry.mouth = { ...entry.mouth, side: 3.2 * sway, swallow };
  entry.morphs = { ...entry.morphs, jaw_open: gape + jaw,
    expr_lip_seal: move.seal, expr_lip_part: .25 * wide, expr_lip_press: .14 * strip + .10 * swallow,
    expr_jaw_clench: .16 * clench, expr_cheek_puff_l: bolus(1), expr_cheek_puff_r: bolus(-1),
    expr_lip_pucker: .22 * swallow + .20 * strip };
}

export function meetBite(p, move, lips) {
  const mouth = lips(), { lower, upper, inward } = mouth;
  if (move.handheld) {
    meetHand(p, move, mouth);
    return;
  }
  // The whole mouthful passes both lips before they close behind it.
  const tool = move.support ?? move, { depth, pin } = move.meal ?? { depth: .015 };
  const edge = Math.abs(upper.clone().sub(lower).dot(inward)) / 2;
  const point = lower.clone().lerp(upper, .5);
  const line = shaftAxis.clone().applyQuaternion(tool.rotation).multiplyScalar(-edge - depth).add(point);
  point.addScaledVector(inward, edge + depth);
  if (pin) point.sub(new Vector3().fromArray(pin.position).applyQuaternion(tool.rotation));
  // An open mouth takes the food in its middle. Closed lips take hold of
  // the fork itself, so it comes to lie in the line between them.
  line.x += .55 * (point.x - line.x);
  point.lerp(line, move.gripped ?? 0);
  p.sub(tool.offset).lerp(point, move.approach).add(tool.offset);
}
