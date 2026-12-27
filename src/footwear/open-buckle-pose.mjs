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
  const back = planted.clone().sub(mid).dot(forward) + .46 * stagger - lerp(.34, .27, lift) * length;
  const down = lerp(.545, .66, lift) * length - (mid.y - .5 * (left.ankle.y + right.ankle.y));
  shift.addScaledVector(forward, weight * back).addScaledVector(across, weight * sign(foot) * .015 * length);
  shift.y += weight * weight * down;
  for (const side of sides) {
    const turn = side === foot ? .20 : .46;
    targets[side].heading = targets[side].heading.clone().multiply(rotation(Y, weight * turn * sign(side)));
  }
}

function bow(rig, foot, weight) {
  const { pelvis, spine, neck, head } = rig;
  const left = at(rig.left.hip), right = at(rig.right.hip), axis = left.clone().sub(right).normalize();
  const pivot = left.lerp(right, .5), bend = rotation(axis, weight * .83);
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
  spine.forEach((link, i) => setWorld(link, turn(i, [1.13, 1.52, 2.10][i], .042 * (i + 1))));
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
  const thumb = patch(skin, 'thumb.pad'), index = patch(skin, side === 'left' ? 'index.tip' : 'index.pad');
  const ready = preparedHandshape(model, 'edge_open').values;
  const closed = preparedHandshape(model, 'edge_pinch').values;
  const palm = basis(model.palm.along, model.palm.normal).invert();
  const relaxed = preparedHandshape(model, 'relaxed').values;
  return { skin, model, thumb, index, ready, closed, relaxed, palm };
}

// Keep the grasp fixed and roll the unused fingers clear of the shin,
// the instep and the ground. Each constraint turns the wrist about the
// point of contact, so clearing a little finger never pulls the tab away.
function clearFingers(rig, leg, hand, centre, pad, turn, floorY) {
  const { model, skin } = hand, scale = rig.scale;
  const ankle = at(leg.foot), heel = ankle.clone().addScaledVector(Y, -.026 * scale);
  const ball = at(leg.toe).addScaledVector(Y, .009 * scale);
  const spans = [[ankle, at(leg.knee).sub(ankle), .040], [heel, ball.sub(heel), .042]];
  const marks = [];
  for (const [digit, joints] of Object.entries(model.digits)) {
    const radius = digit === 'thumb' ? .011 : .009;
    for (const { p } of joints.slice(-3)) marks.push([p.clone().sub(pad), radius]);
    marks.push([patchPoint(skin, patch(skin, digit + '.tip')).sub(pad), .003]);
  }
  const r = new Vector3(), p = new Vector3(), n = new Vector3(), axis = new Vector3(), sum = new Vector3();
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
    const angle = sum.length() / (1 + count);
    if (angle < .0001) break;
    turn.premultiply(rotation(sum.normalize(), Math.min(.09, angle)));
  }
}

function placeHand(rig, hand, side, axes, contact, { foot, weight, grip, pinch, floorY = 0 }) {
  const { model, skin, ready, closed, thumb, index } = hand;
  const outer = side === foot, brace = side === 'left';
  const { forward, across } = axes, start = model.measure();
  const hold = smoothstep(weight, .22, .93);
  const values = start.map((v, i) => lerp(v, lerp(ready[i], closed[i], grip * (brace ? .25 : 1)), hold));
  // When the tongue passes directly above the bracing finger, give it
  // room by drawing the left thumb back beside the palm.
  if (brace) {
    const above = smoothstep((pinch.point.y - contact.point.y) / rig.scale, .008, .030);
    for (const { digit, index } of model.angles) if (digit === 'thumb') {
      values[index] = lerp(values[index], hand.relaxed[index], .8 * hold * above);
    }
  }
  // The pin is thinner than the folded leather. Close another degree at
  // the index knuckle as the two pads move onto its exposed end.
  if (!brace) values[model.find['index.mcp'].index] += .019 * grip * hold * (1 - smoothstep(contact.width, .002, .010));
  model.apply(values);
  poseSkin(skin, values);
  const a = patchPoint(skin, thumb), b = patchPoint(skin, index);
  const pad = brace ? b : b.clone().lerp(a, .5);
  const out = across.clone().multiplyScalar(sign(side));
  const height = (contact.point.y - floorY) / rig.scale;
  const nearFloor = 1 - smoothstep(height, .016, .104);
  const medial = smoothstep(contact.point.clone().sub(at(rig[foot].foot)).dot(out) / rig.scale, -.057, .065);
  const away = outer ? out.clone().addScaledVector(forward, .10)
    : forward.clone().multiplyScalar(1 - .32 * medial).addScaledVector(out, lerp(-.48, .72, medial));
  const down = Y.clone().negate().addScaledVector(contact.normal, -.22)
    .addScaledVector(out, outer ? -.04 : -.75 * (1 - medial)).addScaledVector(forward, outer ? -.15 : -.28);
  down.addScaledVector(contact.along, -.22 * down.dot(contact.along));
  down.lerp(Y.clone().negate().addScaledVector(away, .06), nearFloor);
  // Roll the brace behind the buckle as the pin approaches it. Between
  // the feet the little finger instead has to clear the supporting ankle.
  if (brace && outer) {
    const gap = contact.point.distanceTo(pinch.point) / rig.scale;
    away.applyAxisAngle(Y, .95 * (1 - smoothstep(gap, .032, .075)));
  } else if (!outer) {
    const support = at(rig[side].foot).sub(contact.point).setY(0).length() / rig.scale;
    const close = 1 - smoothstep(support, .11, .18);
    away.applyAxisAngle(Y, nearFloor * (brace ? -.55 * close : .20));
  }
  const oriented = basis(down, away.clone().negate()).multiply(hand.palm);
  clearFingers(rig, rig[foot], hand, contact.point, pad, oriented, floorY);
  const chain = armChain(model.skeleton, side, axes);
  const girdle = shoulderGirdle(model.skeleton);
  const { clavicle, scapula, upper, lower } = girdle.sides[side[0]];
  const startArm = weight < .28 && [clavicle, scapula, upper, lower, model.hand].map(b => [b, b.quaternion.clone()]);
  chain.free.multiply(rotation(Z, .11 * sign(side)));
  chain.forearm.premultiply(rotation(forward, .11 * sign(side)));
  const release = 1 - smoothstep(weight, .08, 1);
  const palm = freeHand(chain).slerp(oriented.clone().multiply(chain.arm.hand.q.clone().invert()), hold);
  const wrist = contact.point.clone().addScaledVector(pad.clone().applyQuaternion(oriented), -rig.scale);
  // Open the grasp away from the instep before the strap lies flush.
  // For a loose end the approach is from above the floor instead.
  const leave = away.clone().addScaledVector(Y, .58).addScaledVector(contact.normal, .6)
    .normalize().lerp(Y, nearFloor);
  wrist.addScaledVector(leave, (.043 + contact.width) * (1 - grip));
  const path = freeWrist(chain).lerp(wrist, 1 - release);
  const arc = rig.legLength * 4 * release * (1 - release);
  path.addScaledVector(forward, .11 * arc).addScaledVector(across, sign(side) * .10 * arc).addScaledVector(Y, .07 * arc);
  // Bring the crossing elbow between the knees while lifting the loose
  // end. It can swing forwards again once the hand clears the instep.
  const inside = medial * (1 - smoothstep(height, .075, .15));
  const swing = outer ? lerp(.90, .58, nearFloor) : lerp(1.15, -.78, inside);
  chain.swing = swing * (1 - release);
  carryShoulder(chain, path, release);
  // Keep the elbow soft during descent. Aim above the strap until the
  // advancing shoulder can carry the wrist the rest of the way down.
  const radius = (chain.a + chain.b) * (1 - .06 * release);
  const span = path.clone().sub(chain.shoulder).setY(0).lengthSq();
  const low = chain.shoulder.y - Math.sqrt(Math.max(0, radius * radius - span));
  path.y += Math.max(0, low - path.y) * smoothstep(weight, 0, .35) * (1 - smoothstep(weight, .90, 1));
  reachArm(chain, path, palm, release);
  if (startArm) {
    for (const [b, q] of startArm) b.quaternion.slerp(q, 1 - smoothstep(weight, 0, .28));
    girdle.drive(side);
    clavicle.updateWorldMatrix(true, true);
  }
  const miss = local => local.applyMatrix4(model.hand.matrixWorld).distanceTo(contact.point);
  return brace ? { stabilizeError: miss(b) } : { thumbError: miss(a), indexError: miss(b) };
}

export function createBucklePose(figure) {
  const { skeleton } = figure, rig = rigFor(skeleton);
  const joints = skeleton.bones.filter(b => /^(pelvis$|thigh_|spine_|neck_|head$|clavicle_|scapula_|upperarm_|lowerarm_|hand_|thumb_|index_|middle_|ring_|pinky_)/.test(b.name));
  const left = measureGrip(skeleton, 'left'), right = measureGrip(skeleton, 'right');
  function reach(options) {
    const { foot, weight, stabilize, pinch } = options;
    const axes = bow(rig, foot, weight);
    const { stabilizeError } = placeHand(rig, left, 'left', axes, stabilize, options);
    const { thumbError, indexError } = placeHand(rig, right, 'right', axes, pinch, options);
    const pinchError = Math.max(thumbError, indexError);
    return { stabilizeError, thumbError, indexError, pinchError, reached: Math.max(stabilizeError, pinchError) < .004 };
  }
  return { joints, lower: options => lowerBody(rig, options), reach };
}
