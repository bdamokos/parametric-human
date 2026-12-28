// Both soles stay planted. Drop the hips before the leg solve, then hinge
// around the line through the solved hips without disturbing either ankle.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { X, Y, Z, rigFor, rotation, setWorld, sides } from '../shared/limb-rig.mjs';
import { shoulderGirdle } from '../shared/shoulder-girdle.mjs';
import { armChain, carryShoulder, freeHand, freeWrist, reach as reachArm } from '../shared/lap-hands.mjs';
import { handSkin, patch, patchPoint, poseSkin } from '../shared/hand-contact.mjs';
import { preparedHandshape } from '../shared/hand-library.mjs';

const { smoothstep, lerp } = MathUtils;
const at = link => link.b.getWorldPosition(new Vector3());
const frame = link => link.b.getWorldQuaternion(new Quaternion()).multiply(link.q.clone().invert());
const sign = side => side === 'left' ? 1 : -1;
const level = v => v.clone().setY(0).normalize();

function lowerBody(rig, { base, targets, shift, foot, weight, lift = 1 }) {
  const { left, right } = base.legs, length = rig.legLength;
  const across = level(left.hip.clone().sub(right.hip)), forward = across.clone().cross(Y);
  const mid = left.hip.clone().lerp(right.hip, .5);
  const planted = targets[foot === 'left' ? 'right' : 'left'].ankle;
  const stagger = targets[foot].ankle.clone().sub(planted).dot(forward);
  // Follow a step forward with the centre of support. The hips go back
  // against the weight of the trunk, then rise with the loose ends.
  const back = planted.clone().sub(mid).dot(forward) + .46 * stagger - lerp(.32, .30, lift) * length;
  const down = lerp(.545, .61, lift) * length - (mid.y - .5 * (left.ankle.y + right.ankle.y));
  shift.addScaledVector(forward, weight * back).addScaledVector(across, weight * sign(foot) * .04 * length);
  shift.y += weight * weight * down;
  const room = (1 - lift) * weight * weight;
  for (const side of sides) {
    const turn = side === foot ? lerp(.20, .585, weight * weight) + .025 * room : .59 + .10 * room;
    targets[side].heading = targets[side].heading.clone().multiply(rotation(Y, weight * turn * sign(side)));
  }
}

function bow(rig, foot, weight) {
  const { pelvis, spine, neck, head } = rig;
  const left = at(rig.left.hip), right = at(rig.right.hip), axis = left.clone().sub(right).normalize();
  const pivot = left.lerp(right, .5), bend = rotation(axis, weight * .81);
  const across = level(axis), forward = across.clone().cross(Y);
  const facing = rotation(Y, Math.atan2(forward.x, forward.z));
  const legs = sides.map(side => frame(rig[side].hip));
  const upright = [...spine, neck, head].map(frame);
  const center = at(pelvis).sub(pivot).applyQuaternion(bend).add(pivot);
  pelvis.b.position.copy(pelvis.b.parent.worldToLocal(center));
  setWorld(pelvis, bend.multiply(frame(pelvis)));
  sides.forEach((side, i) => setWorld(rig[side].hip, legs[i]));
  const turn = (i, pitch, yaw) => upright[i].slerp(facing.clone().multiply(rotation(Y, sign(foot) * yaw))
    .multiply(rotation(X, pitch)), weight);
  spine.forEach((link, i) => setWorld(link, turn(i, [1.07, 1.51, 2.12][i], .012 * (i + 1))));
  setWorld(neck, turn(3, 2.08, .20));
  setWorld(head, turn(4, 2.03, .20));
  pelvis.b.updateWorldMatrix(true, true);
  return { facing, forward, across };
}

// A pair of directions defines a pose even with arbitrary roll in the bind.
function basis(first, second) {
  const x = first.clone().normalize(), z = x.clone().cross(second).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, z.clone().cross(x), z));
}

function measureGrip(skeleton, side) {
  const skin = handSkin(skeleton, side), { model } = skin;
  const thumb = patch(skin, 'thumb.pad'), index = patch(skin, 'index.pad');
  const ready = preparedHandshape(model, 'edge_open').values;
  const closed = preparedHandshape(model, 'edge_pinch').values;
  const { along, normal, radial } = model.palm;
  const palm = basis(along, normal).invert();
  // The thumb and index meet forward of the palm and towards its radial
  // edge. Present their tips to a strap lying just above the ground.
  const bearing = along.clone().multiplyScalar(.49).addScaledVector(normal, .62).addScaledVector(radial, .63);
  const pickup = basis(bearing, along).invert();
  // Reach around the sling from the instep side with the palm higher.
  const reach = along.clone().multiplyScalar(.49).addScaledVector(normal, .78).addScaledVector(radial, .36);
  const instep = basis(reach, along).invert();
  const relaxed = preparedHandshape(model, 'relaxed').values;
  const tips = preparedHandshape(model, 'tip_pinch').values;
  const thumbTip = patch(skin, 'thumb.tip'), indexTip = patch(skin, 'index.tip');
  return { skin, model, thumb, index, ready, closed, relaxed, palm, pickup, instep, tips, thumbTip, indexTip };
}

// Keep the grasp fixed and roll the unused fingers clear of the shin,
// the instep and the ground. Each constraint turns the wrist about the
// point of contact, so clearing a little finger never pulls the tab away.
function clearFingers(rig, leg, support, hand, centre, pad, turn, floorY) {
  const { model, skin } = hand, scale = rig.scale;
  const ankle = at(leg.foot), heel = ankle.clone().addScaledVector(Y, -.006 * scale);
  const ball = at(leg.toe).addScaledVector(Y, .009 * scale);
  const otherAnkle = at(support.foot);
  const spans = [
    [ankle, at(leg.knee).sub(ankle), .042], [heel, ball.sub(heel), .050],
    [otherAnkle, at(support.knee).sub(otherAnkle), .043],
  ];
  const marks = [[pad.clone().negate(), .054]];
  for (const [digit, joints] of Object.entries(model.digits)) {
    const radius = digit === 'thumb' ? .011 : .009;
    for (const { p } of joints.slice(-3)) marks.push([p.clone().sub(pad), radius]);
    marks.push([patchPoint(skin, patch(skin, digit + '.tip')).sub(pad), .003]);
  }
  const r = new Vector3(), p = new Vector3(), n = new Vector3(), axis = new Vector3(), sum = new Vector3();
  // At ground level only swivel about the vertical. Pitch and roll can
  // open up once the fingertips clear the floor.
  const lifting = smoothstep((centre.y - floorY) / scale, .014, .047);
  for (let pass = 0; pass < 6; pass++) {
    let count = 0;
    sum.setScalar(0);
    const push = (depth, normal) => {
      if (depth <= 0) return;
      axis.crossVectors(r, normal);
      sum.addScaledVector(axis, depth / (.0006 + axis.lengthSq()));
      count += smoothstep(depth, 0, .003);
    };
    for (const [local, radius] of marks) {
      r.copy(local).applyQuaternion(turn).multiplyScalar(scale);
      p.copy(r).add(centre);
      push(floorY + radius * scale - p.y, Y);
      for (const [start, line, width] of spans) {
        n.copy(p).sub(start);
        n.addScaledVector(line, -MathUtils.clamp(n.dot(line) / line.lengthSq(), 0, 1));
        push((width + radius) * scale - n.length(), n.normalize());
      }
    }
    sum.x *= lifting;
    sum.z *= lifting;
    const angle = sum.length() / (1 + count);
    if (angle < .0001) break;
    turn.premultiply(rotation(sum.normalize(), Math.min(.11, angle)));
  }
}

function legShells(rig) {
  return sides.flatMap(side => {
    const leg = rig[side], knee = at(leg.knee);
    return [[knee, at(leg.foot).sub(knee), .082], [knee, at(leg.hip).sub(knee), .078]];
  });
}

// The shoulder and wrist fix a circle on which the elbow can swivel.
// Compare the whole arm with both legs so the wrist can remain steady.
function clearElbow(rig, chain, spans, wrist, release) {
  const { shoulder, arm, dir } = chain;
  const axis = wrist.clone().sub(shoulder).normalize();
  const radius = at(arm.forearm).sub(shoulder);
  const elbow = new Vector3(), p = new Vector3(), v = new Vector3();
  function depth(turn) {
    elbow.copy(radius).applyAxisAngle(axis, dir * turn).add(shoulder);
    let intrusion = 0;
    for (const end of [shoulder, wrist]) {
      for (let i = 0; i < 7; i++) {
        const t = i / 7;
        p.lerpVectors(elbow, end, t);
        const width = end === wrist ? lerp(.041, .030, t) : .049;
        for (const [knee, line, thickness] of spans) {
          v.copy(p).sub(knee);
          const along = MathUtils.clamp(v.dot(line) / line.lengthSq(), 0, 1);
          const gap = v.addScaledVector(line, -along).length() / rig.scale;
          intrusion = Math.max(intrusion, width + thickness - gap);
        }
      }
    }
    return intrusion;
  }
  const initial = depth(0);
  if (!initial) return 0;
  let sum = 0, weight = 0;
  for (let i = -10; i <= 9; i++) {
    const turn = i * .16, cost = depth(turn);
    const share = Math.exp(-cost / .008 - 1.22 * turn * turn);
    sum += turn * share;
    weight += share;
  }
  return sum / weight * smoothstep(initial, 0, .020) * (1 - release);
}

// An open hand need not stay on the contact line while it approaches
// or withdraws. Steer the lower arm around either leg on that path.
function freeWristClearance(rig, arm, spans, wrist, forward) {
  const elbow = at(arm.forearm);
  const push = new Vector3(), point = new Vector3(), away = new Vector3();
  let total = 0;
  for (let i = 1; i <= 6; i++) {
    const u = i / 6;
    point.lerpVectors(elbow, wrist, u);
    for (const [knee, line, thickness] of spans) {
      away.copy(point).sub(knee);
      away.addScaledVector(line, -MathUtils.clamp(away.dot(line) / line.lengthSq(), 0, 1));
      const gap = away.length(), depth = (thickness + lerp(.041, .035, u)) * rig.scale - gap;
      if (depth <= 0) continue;
      away.addScaledVector(forward, .014 * rig.scale).normalize();
      const influence = smoothstep(depth, 0, .010 * rig.scale);
      push.addScaledVector(away, influence * depth * (1.7 + .45 * (1 - u)));
      total += influence;
    }
  }
  return push.multiplyScalar(1 / Math.max(1, total)).clampLength(0, .085 * rig.scale);
}

// Pinch with the tips near the ground, then roll onto the finger pads
// as the buckle comes up. Both hands follow the live surfaces. The three
// free fingers uncurl as soon as the floor allows.
function pinchShape(hand, brace, hold, grip, pick, width, tip) {
  const { model, skin, ready, closed, thumb, index } = hand, start = model.measure();
  const values = start.map((v, i) => lerp(v, lerp(ready[i], lerp(closed[i], hand.tips[i], tip), grip), hold));
  for (const { digit, index } of model.angles) if (digit !== 'thumb' && digit !== 'index') {
    const loose = lerp(hand.relaxed[index], ready[index], .97);
    const curl = lerp(ready[index], hand.tips[index], .24 * grip);
    values[index] = lerp(start[index], lerp(loose, curl, pick), hold);
  }
  // The pin is thinner than the folded leather. Close another degree at
  // the index knuckle as the two pads move onto its exposed end.
  if (!brace) values[model.find['index.mcp'].index] += .019 * grip * hold * (1 - smoothstep(width, .002, .010));
  model.apply(values);
  poseSkin(skin, values);
  const a = patchPoint(skin, thumb).lerp(patchPoint(skin, hand.thumbTip), tip);
  const b = patchPoint(skin, index).lerp(patchPoint(skin, hand.indexTip), tip);
  const pad = b.clone().lerp(a, .5);
  return { a, b, pad };
}

function alignWrist(chain, wrist, palm, amount) {
  const lower = wrist.clone().sub(at(chain.arm.forearm)).normalize();
  const along = Y.clone().negate().applyQuaternion(palm);
  return new Quaternion().slerp(new Quaternion().setFromUnitVectors(along, lower), amount);
}

// Swing the forearm frame onto the upper arm axis to isolate the roll.
// Share that roll above the elbow without moving the wrist or the grip.
function shareRoll({ arm, forearm, hand }, hold) {
  const high = frame(arm), low = frame(forearm), palm = frame(hand);
  const align = new Quaternion().setFromUnitVectors(Y.clone().applyQuaternion(low), Y.clone().applyQuaternion(high));
  setWorld(arm, high.slerp(low.clone().premultiply(align), .38 * hold));
  setWorld(forearm, low);
  setWorld(hand, palm);
}

function placeHand(rig, hand, side, axes, spans, contact, { foot, style, weight, grip, stabilize, pinch, floorY = 0 }) {
  const { model } = hand;
  const outer = side === foot, brace = side === 'left';
  const sling = style === 'slingback', heel = sling && outer;
  const { forward, across } = axes;
  const hold = smoothstep(weight, .22, .93);
  const height = (contact.point.y - floorY) / rig.scale;
  const pick = 1 - smoothstep(height, .013, .087);
  // Shift from the pads towards the fingertips to seat the pin. The
  // outside brace needs room for its thumb alongside the ankle.
  const gap = stabilize.point.distanceTo(pinch.point) / rig.scale;
  const close = 1 - smoothstep(gap, .032, .048);
  const tip = brace ? (outer && !heel ? .56 : 0) : .65 * close;
  const { a, b, pad } = pinchShape(hand, brace, hold, grip, pick, contact.width, Math.max(pick, tip));
  const out = across.clone().multiplyScalar(sign(side));
  const nearFloor = 1 - smoothstep(height, .016, .104);
  const medial = smoothstep(contact.point.clone().sub(at(rig[foot].foot)).dot(out) / rig.scale, -.057, .065);
  const away = outer ? out.clone().addScaledVector(forward, heel ? -1.33 : .24)
    : forward.clone().multiplyScalar(1 - .32 * medial).addScaledVector(out, lerp(-.48, .72, medial));
  const down = Y.clone().negate().addScaledVector(contact.normal, -.22)
    .addScaledVector(out, outer ? -.04 : -.75 * (1 - medial))
    .addScaledVector(forward, heel ? .2 : outer ? -.15 : -.28);
  down.addScaledVector(contact.along, -.22 * down.dot(contact.along));
  down.lerp(Y.clone().negate().addScaledVector(away, .06), nearFloor);
  // Roll the brace behind the buckle as the pin approaches it. Between
  // the feet the little finger instead has to clear the supporting ankle.
  if (brace && outer && !heel) {
    away.applyAxisAngle(Y, .14 * (1 - smoothstep(gap, .032, .075)));
  } else if (!outer) {
    const support = at(rig[side].foot).sub(contact.point).setY(0).length() / rig.scale;
    const tucked = 1 - smoothstep(support, .11, .18);
    away.applyAxisAngle(Y, nearFloor * (brace ? -.55 * tucked : .20));
  }
  const oriented = basis(down, away.clone().negate()).multiply(hand.palm);
  if (brace && outer && !heel) oriented.premultiply(rotation(Y, .28 * (1 - nearFloor)));
  const other = rig[foot === 'left' ? 'right' : 'left'];
  // Once the wrist has left the shoe, steer it by its actual position.
  // A clearance correction around the abandoned grip can twist it back.
  const active = smoothstep(weight, .6, .9);
  const clear = q => {
    if (!active) return;
    const candidate = q.clone();
    clearFingers(rig, rig[foot], other, hand, contact.point, pad, candidate, floorY);
    q.slerp(candidate, active);
  };
  // The heel strap starts on the far side of the foot. Preserve that
  // fingertip approach while the tab swings around the heel.
  if (sling) clear(oriented);
  const behind = contact.point.clone().sub(at(rig[side].foot)).dot(forward) / rig.scale;
  const rear = nearFloor * (1 - smoothstep(behind, -.040, .015));
  const cross = heel ? 1 - smoothstep(height, .045, .086) : 0;
  if (pick) {
    const yaw = sling ? (outer ? .83 : -1.37) : (outer ? -.93 : -1.12);
    const aim = out.clone().negate().applyAxisAngle(Y, sign(side) * yaw);
    const gripFrame = basis(Y.clone().negate(), aim).multiply(sling && !outer ? hand.instep : hand.pickup);
    oriented.slerp(gripFrame, pick);
  }
  if (!sling) clear(oriented);

  const chain = armChain(model.skeleton, side, axes);
  const girdle = shoulderGirdle(model.skeleton);
  const { clavicle, scapula, upper, lower } = girdle.sides[side[0]];
  const startArm = weight < .28 && [clavicle, scapula, upper, lower, model.hand].map(b => [b, b.quaternion.clone()]);
  chain.free.multiply(rotation(Z, .11 * sign(side)));
  chain.forearm.premultiply(rotation(forward, .11 * sign(side)));
  const release = 1 - smoothstep(weight, .08, 1);
  // Interpolate the wrist in the same rotating frame as the forearm.
  // Otherwise the two shortest arcs can take opposite sides of a half
  // turn while the sling is still on the ground.
  const roll = sling ? sign(foot) * 1.75 * nearFloor : 0;
  const goal = oriented.clone().multiply(chain.arm.hand.q.clone().invert());
  const palm = freeHand(chain);
  if (sling) {
    const reference = palm.clone().multiply(rotation(Y, roll));
    const local = reference.invert().multiply(goal);
    palm.multiply(rotation(Y, roll * hold)).multiply(new Quaternion().slerp(local, hold));
  } else palm.slerp(goal, hold);
  const wrist = contact.point.clone().addScaledVector(pad.clone().applyQuaternion(oriented), -rig.scale);
  // Hold opposite edges of the hardware when the hands meet.
  const apart = contact.point.clone().sub((brace ? pinch : stabilize).point).normalize();
  wrist.addScaledVector(apart, .0011 * rig.scale * grip * close);
  // Open the grasp away from the instep before the strap lies flush.
  // For a loose end the approach is from above the floor instead.
  const leave = away.clone().addScaledVector(Y, .58).addScaledVector(contact.normal, .6)
    .normalize().lerp(Y, nearFloor);
  wrist.addScaledVector(leave, (.043 + contact.width) * (1 - grip));
  // Separate the two hands before bringing the elbows back up.
  const part = (1 - grip) * (1 - nearFloor);
  wrist.addScaledVector(forward, (heel ? -.075 : outer ? -.03 : .05) * part * rig.scale)
    .addScaledVector(out, (heel ? -.15 : .029) * part * rig.scale)
    .addScaledVector(Y, (heel ? .105 : 0) * part * rig.scale);
  // Keep the retreat behind the heel until the knee begins to straighten.
  if (heel) wrist.addScaledVector(out, -.08 * part * smoothstep(release, .015, .18) * rig.scale);
  const path = freeWrist(chain).lerp(wrist, 1 - release);
  // Come round the leg on the way down. Pick up a fallen end behind
  // the ankle from the rear and reach the raised pin from in front.
  const pass = rig.legLength * smoothstep(weight, .28, .67) * (1 - smoothstep(weight, .73, .98));
  const arc = rig.legLength * 4 * release * (1 - release);
  // On the way up, clear the shin before swinging out beside the knee.
  if (heel && part) {
    const retreat = part * arc * (1 - smoothstep(release, .36, .86));
    path.addScaledVector(forward, -.12 * retreat)
      .addScaledVector(out, -.22 * retreat)
      .addScaledVector(Y, .13 * retreat);
  }
  path.addScaledVector(forward, .17 * arc + pass * lerp(.19, -.12, rear))
    .addScaledVector(out, .15 * arc + .18 * pass * rear - .37 * pass * cross)
    .addScaledVector(Y, .14 * arc);
  // Keep the elbow behind the heel for the sling. Reaching over the
  // instep instead would send the forearm across the shin mid-lift.
  const swing = heel ? lerp(-.8, -.89, cross) - 1.46 * part
    : outer ? lerp(1.30, 1.23, nearFloor) : lerp(1.15, 1.80, nearFloor);
  chain.swing = swing * (1 - release);
  carryShoulder(chain, path, release);
  // Keep the elbow soft during descent. Aim above the strap until the
  // advancing shoulder can carry the wrist the rest of the way down.
  const soften = smoothstep(weight, .36, .72) * (1 - smoothstep(weight, .87, 1));
  const radius = (chain.a + chain.b) * (1 - .12 * release - .085 * soften);
  const span = path.clone().sub(chain.shoulder).setY(0).lengthSq();
  const low = chain.shoulder.y - Math.sqrt(Math.max(0, radius * radius - span));
  path.y += Math.max(0, low - path.y) * smoothstep(weight, 0, .35) * (1 - smoothstep(weight, .90, 1));
  // On a long step the grip can come just beyond a straight arm. Turn
  // the wrist a little about the pad, keeping the fingers on the strap.
  const spare = chain.a + chain.b - .003 * rig.scale;
  const line = path.clone().sub(chain.shoulder);
  if (line.length() > spare && grip > 0) {
    const lever = pad.clone().applyQuaternion(oriented).multiplyScalar(rig.scale);
    const axis = lever.clone().cross(line);
    const turn = grip * Math.min(.20, (line.lengthSq() - spare * spare) / (2 * axis.length() + .00001));
    const q = rotation(axis.normalize(), turn).normalize();
    path.add(lever).sub(lever.applyQuaternion(q));
    palm.premultiply(q);
  }
  if (sling) {
    const turn = rotation(Y, roll * hold);
    chain.free.multiply(turn);
    chain.forearm.multiply(turn);
  }
  let placed = reachArm(chain, path, palm, release);
  const turn = clearElbow(rig, chain, spans, placed, release);
  if (Math.abs(turn) > .001) {
    chain.swing += turn;
    placed = reachArm(chain, path, palm, release);
  }
  // With the elbow clear, turn the hand towards the forearm about the
  // pinch. Keep the fingertip approach near the ground and leave a
  // fully extended arm alone.
  if (hold && pick < 1 && path.distanceTo(chain.shoulder) < spare) {
    const proposed = oriented.clone().premultiply(alignWrist(chain, placed, palm, .60 * hold));
    clear(proposed);
    const turn = proposed.multiply(oriented.clone().invert());
    const lever = pad.clone().applyQuaternion(oriented).multiplyScalar(rig.scale);
    const target = path.clone().add(lever).sub(lever.clone().applyQuaternion(turn));
    const span = Math.max(path.distanceTo(chain.shoulder), target.distanceTo(chain.shoulder));
    const room = smoothstep((spare - span) / rig.scale, .001, .026);
    const allow = heel ? (brace ? .81 : .21) : outer ? 1 - .58 * smoothstep(medial, .52, .9) : 1;
    turn.slerp(new Quaternion(), 1 - (1 - pick) * room * allow);
    path.add(lever).sub(lever.applyQuaternion(turn));
    palm.premultiply(turn);
    placed = reachArm(chain, path, palm, release);
  }
  const free = (1 - grip) ** 2 * smoothstep(weight, .25, .6);
  for (let pass = 0; free && pass < 3; pass++) {
    const push = freeWristClearance(rig, chain.arm, spans, placed, forward);
    if (push.lengthSq() < 1e-7) break;
    path.addScaledVector(push, free);
    placed = reachArm(chain, path, palm, release);
  }
  if (free) {
    palm.premultiply(alignWrist(chain, placed, palm, .72 * free));
    reachArm(chain, path, palm, release);
  }
  if (hold) shareRoll(chain.arm, hold);
  if (startArm) {
    for (const [b, q] of startArm) b.quaternion.slerp(q, 1 - smoothstep(weight, 0, .28));
  }
  if (startArm || hold) {
    girdle.drive(side);
    clavicle.updateWorldMatrix(true, true);
  }
  const miss = local => local.applyMatrix4(model.hand.matrixWorld).distanceTo(contact.point);
  return brace ? { stabilizeError: Math.max(miss(a), miss(b)) } : { thumbError: miss(a), indexError: miss(b) };
}

export function createBucklePose(figure) {
  const { skeleton } = figure, rig = rigFor(skeleton);
  const joints = skeleton.bones.filter(b => /^(pelvis$|thigh_|spine_|neck_|head$|clavicle_|scapula_|upperarm_|lowerarm_|hand_|thumb_|index_|middle_|ring_|pinky_)/.test(b.name));
  const left = measureGrip(skeleton, 'left'), right = measureGrip(skeleton, 'right');
  function reach(options) {
    const { foot, weight, stabilize, pinch } = options;
    const axes = bow(rig, foot, weight);
    const spans = legShells(rig);
    const { stabilizeError } = placeHand(rig, left, 'left', axes, spans, stabilize, options);
    const { thumbError, indexError } = placeHand(rig, right, 'right', axes, spans, pinch, options);
    const pinchError = Math.max(thumbError, indexError);
    return { stabilizeError, thumbError, indexError, pinchError, reached: Math.max(stabilizeError, pinchError) < .004 };
  }
  return { joints, lower: options => lowerBody(rig, options), reach };
}
