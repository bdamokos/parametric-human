import { Matrix4, Quaternion, Vector3 } from 'three';
import { clamp, positive } from './vectors.mjs';

const down = new Vector3(0, -1, 0);
const shaftAxis = new Vector3(0, 1, 0);
// Seconds from the arrival of a mouthful until the lips have shut behind it.
const SHUT = .13;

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
  const { handheld, course } = motion;
  const cut = motion.type === 'cut', spoon = course?.bowl === true;
  const count = course?.servings ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > 32) throw RangeError('Expected 1 to 32 servings');
  const width = course ? positive(course.width, 'portion width') : 0;
  const s = hand === 'right' ? -1 : 1, serving = cut ? -s : s;
  const sawing = cut ? positive(motion.seconds ?? 2.4, 'seconds') : 0;
  const lead = course ? sawing + .55 : 0;
  const lift = 1.17, bite = handheld ? .61 : .30, chew = cut && course ? 4.32 : 3.09;
  const cycle = cut && !course ? sawing : lead + lift + bite + chew;
  // The last piece is loose. Take it straight to the mouth.
  const tail = cut && course ? sawing : 0;
  const duration = cycle * count - tail;
  const start = handheld ? new Quaternion() : cut ? pinningFork(serving, 0) : utensil(s * .75, .51, -.18);
  const end = handheld ? new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -1.02)
    : utensil(serving * .29, -.50, .90);
  // The portion stays flat against the plate until it separates. Record
  // its transform on the embedded tines at that instant, before lifting.
  // The pointed end curves about 2.5 mm below the origin. Embed it
  // 7–8 mm into the 18 mm portion, leaving the plate well clear.
  // A tender piece takes the points as far as its middle.
  const middle = course && !spoon ? .007 + course.piece[1] : 0;
  const pierce = new Vector3(serving * .001, cut ? .0198 : middle - .003, 0);
  const pin = course && !spoon && { start, offset: new Vector3(0, middle, 0).sub(pierce) };
  const depth = pin ? Math.hypot(...course.piece) + .003 : spoon ? .030 : 0;
  const arc = new Vector3(serving * .016, cut ? .023 : .076, cut ? -.078 : -.025);
  const checks = cut ? [0, ...[1, 3, 5, 6, 7, 9, 11].map(i => sawing * i / 12), sawing] : [0];
  if (!cut || course) checks.push(...[0, .35, .68, .94, lift, lift + bite, lift + bite + .35, lift + bite + .7].map(t => t + lead));
  const bites = cut && !course ? [] : Array.from({ length: count }, (_, i) =>
    i * cycle + lead + lift - (i === count - 1 ? tail : 0));
  // The first and last piece bracket the lateral travel across the plate.
  return {
    duration, bites, checkpoints: [...checks, ...(count > 1 ? checks.map(t => duration - cycle + t) : []), duration],
    at(seconds) {
      const elapsed = clamp(seconds, 0, duration), index = Math.min(count - 1, Math.floor(elapsed / cycle));
      const last = index === count - 1, t = elapsed - index * cycle;
      const time = t - lead + (last ? tail : 0);
      if (cut && !course) return { ...slice(t, sawing, s, 0, ease),
        support: { rotation: start, offset: new Vector3(-s * .022, .027 - .019 * ease(t / .31), -.004) } };
      const travel = ease(time / lift) * ease((lift + bite + 1.09 - time) / 1.09);
      const ready = ease(time / (lift - .12)) * ease((lift + bite + .69 - time) / .69);
      const close = time - lift;
      const openJaw = handheld ? ease((time - .39) / .64) * (1 - ease((close - .23) / .32))
        : ease((time - lift + .52) / .38) * (1 - ease((close + .04) / .19));
      // The lips seal round the fork while the food still holds the teeth
      // apart. The jaw follows once the empty tines are out.
      const strip = handheld ? 0 : ease((close + .04) / .16) * (1 - ease((close - .38) / .26));
      const eaten = handheld ? ease((close - .25) / .27) : Number(close >= SHUT);
      const cycles = clamp((time - lift - bite) / chew, 0, 1);
      // The first strokes are stronger. Let the jaw slow down unevenly
      // as it clears the bite, then pause before swallowing.
      const phase = Math.min(1, cycles / .80);
      const beats = !handheld ? 7 * phase + .34 * Math.sin(Math.PI * phase) + .09 * Math.sin(6 * Math.PI * phase) : 4 * phase;
      const pulse = Math.sin(Math.PI * beats) ** 2 * (1 - .40 * cycles);
      const swallow = Math.sin(Math.PI * ease((cycles - .80) / .18)) ** 2;
      const seal = (handheld ? eaten : ease((close + .02) / .15)) * (1 - ease((cycles - .92) / .08));
      const glance = ease((cycles - .18) / .15) * ease((.84 - cycles) / .20);
      const rotation = cut ? pinningFork(serving, travel) : start.clone().slerp(end, travel);
      if (handheld) rotation.premultiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -.55 * s * travel));
      // Pick up with the bowl level, then roll towards the near corner
      // of the mouth instead of asking the forearm for a full half turn.
      if (course && !cut) rotation.multiply(new Quaternion().setFromAxisAngle(shaftAxis,
        -s * (.37 * travel + .25 * 4 * travel * (1 - travel))));
      // The utensil settles into the food before loading, and comes back
      // empty above the next portion. No events have to fire between seeks.
      const reset = ease((cycles - .38) / .56);
      const x = spoon ? 0 : serving * ((count - 1) / 2 - index) * width;
      const load = ease((t - (cut ? .02 : .12)) / .32) * (1 - ease(time / .3));
      const split = cut && !last ? ease((t - .87 * sawing) / (.13 * sawing + .31)) : 0;
      const take = ease((time + .16) / (pin ? .16 : .26));
      // Draw the cut piece towards the diner as well as sideways.
      // Keep that displacement on the fork until it leaves the plate.
      const shift = serving * .016 * split, draw = -.018 * split;
      const place = course && !spoon ? x + shift * (1 - reset) - serving * (last ? 0 : width * reset) : 0;
      const height = handheld ? .176 : spoon ? .082 - (.04 + .036 * index / count) * load : .054 - .042 * load;
      const offset = new Vector3(course ? place : s * .035, height, spoon ? -.024 + .047 * load : 0);
      if (pin) {
        offset.x += pierce.x;
        offset.z += draw * (1 - reset);
        offset.y = .054 + (pierce.y - .054) * load;
      }
      offset.multiplyScalar(1 - travel).addScaledVector(arc, 4 * travel * (1 - travel));
      const meal = course && { index, x, step: -serving * width, shift, draw, take, remaining: count - index - take, swallow, depth,
        pin: pin && pinned(pin) };
      if (meal) {
        // Bring the bite in front of the lips before moving it in along
        // the handle. Draw the fork out the same way once they have shut.
        const entering = ease((time - .35) / .48) * ease((lift - time) / .31);
        meal.withdrawal = .046 * ease((close - .11) / .27) * ease((lift + bite + .78 - time) / .54);
        offset.addScaledVector(shaftAxis.clone().applyQuaternion(rotation), .046 * entering + meal.withdrawal);
      }
      const face = { approach: travel, ready, openJaw, strip, pulse, swallow, seal, glance, eaten, handheld, meal };
      if (!cut) return { ...face, rotation, offset };
      // The fork stays with the portion. Park the blade clear of the
      // fingers during the bite and return over the next cut on the exhale.
      const knife = slice(last ? sawing : t, sawing, s, x + s * width / 2, ease);
      if (!last) knife.offset.x += s * (width - (index + 2 < count ? .071 : 0)) * reset;
      // The portion yields under the working edge before it comes free.
      meal.compression = last ? 0 : .18 * knife.effort * (1 + .26 * knife.stroke);
      const rest = ease((time + .52) / 1.20) * (1 - reset);
      // Rest the blade just inside the rim, independent of which slice
      // came off. The hand can still pivot about it as the diner leans in.
      const settle = ease((time - .50) / 1.55);
      // The tip rises slightly as the handle lowers, pivoting on the edge.
      knife.offset.lerp(new Vector3(s * .102, .0225 + .0005 * settle, .020 - .010 * settle), rest);
      knife.rotation.slerp(utensil(s * (.36 - .10 * settle), .23 - .06 * settle, -.92), rest);
      return { ...face, ...knife, support: { rotation, offset } };
    },
  };
}

export function eating(entry, move) {
  const { openJaw, strip, ready, pulse, swallow, glance, meal } = move;
  const tracking = (1 - ready) * (1 - glance);
  entry.gaze.headWeight *= tracking;
  entry.gaze.weight *= tracking;
  entry.eyes = { yaw: 0, pitch: 19 * ready - 4 * glance };
  entry.joints.spine.lean += (meal ? 14 : 6) * ready;
  entry.joints.head = { ...entry.joints.head, pitch: ready * (meal ? 8 : 9) + pulse * 1.9 - swallow * 4 };
  entry.tongue = { ...entry.tongue, low: .72 * openJaw, velar: .85 * swallow };
  entry.morphs = { ...entry.morphs, jaw_open: (meal ? .66 : .61) * openJaw + .24 * strip + (meal?.pin ? .27 : .20) * pulse,
    expr_lip_seal: move.seal, expr_lip_part: .25 * openJaw, expr_lip_press: .21 * strip,
    expr_cheek_puff_l: .26 * pulse, expr_cheek_puff_r: .12 * pulse,
    expr_lip_pucker: .22 * swallow };
}

export function meetBite(p, move, lips) {
  const { lower, upper, inward } = lips();
  const point = lower.clone().lerp(upper, .5);
  const tool = move.support ?? move;
  if (move.handheld) {
    point.sub(new Vector3(0, .133, 0).applyQuaternion(tool.rotation));
    point.z -= .003;
  } else {
    // The whole mouthful passes both lips before they close behind it.
    const { depth, pin } = move.meal ?? { depth: .015 };
    const edge = Math.abs(upper.sub(lower).dot(inward)) / 2;
    point.addScaledVector(inward, edge + depth);
    if (pin) point.sub(new Vector3().fromArray(pin.position).applyQuaternion(tool.rotation));
  }
  p.sub(tool.offset).lerp(point, move.approach).add(tool.offset);
}
