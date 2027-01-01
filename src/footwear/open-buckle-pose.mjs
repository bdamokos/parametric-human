// The hands work from above the planted shoe. Hinge around the solved hips
// so the trunk can lean without changing where either leg is supported.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { X, Y, Z, rigFor, rotation, setWorld, sides } from '../shared/limb-rig.mjs';
import { shoulderGirdle } from '../shared/shoulder-girdle.mjs';
import { armChain, carryShoulder, freeHand, freeWrist, nearThigh, reach as reachArm } from '../shared/lap-hands.mjs';
import { handSkin, patch, patchPoint, poseSkin } from '../shared/hand-contact.mjs';
import { preparedHandshape } from '../shared/hand-library.mjs';
import { knees } from './open-transfer-posture.mjs';

const { smoothstep, lerp } = MathUtils;
const at = link => link.b.getWorldPosition(new Vector3());
const frame = link => link.b.getWorldQuaternion(new Quaternion()).multiply(link.q.clone().invert());
const sign = side => side === 'left' ? 1 : -1;
const level = v => v.clone().setY(0).normalize();

// How much further the trunk goes down to a shoe from a chair than from a low
// stool, in radians: as far as the hands need. `bow` tries it.
function deeper(rig, pivot, points, room, bow) {
  let dip = 0;
  for (let pass = 0; pass < 5; pass++) {
    bow(dip);
    let short = 0;
    for (const side of sides) for (const point of points) {
      const { arm, forearm, hand } = rig[side], shoulder = at(arm), span = rig.scale * (forearm.b.position.length() + hand.b.position.length() - .02);
      // The wrist stays about a hand above what the fingers hold.
      const wrist = point.clone().addScaledVector(Y, .08 * rig.scale), across = wrist.clone().sub(shoulder).setY(0).length();
      const drop = shoulder.y - wrist.y - Math.sqrt(Math.max(0, span * span - across * across));
      short = Math.max(short, drop / shoulder.sub(pivot).setY(0).length());
    }
    // The bow sets in without a jerk.
    dip = Math.min(room, dip + (pass ? short : short * short / (short + .03)));
  }
  return dip;
}

function lean(rig, { foot, style, weight, seated, chair = 0, stabilize, pinch, floorY, depart, pin }) {
  const { pelvis, spine, neck, head } = rig;
  const left = at(rig.left.hip), right = at(rig.right.hip), axis = left.clone().sub(right).normalize();
  const pivot = left.lerp(right, .5), bend = rotation(axis, seated ? 0 : weight * .25);
  const across = level(axis), forward = across.clone().cross(Y);
  const facing = rotation(Y, Math.atan2(forward.x, forward.z));
  const legs = sides.map(side => frame(rig[side].hip));
  const upright = [...spine, neck, head].map(frame);
  const middle = at(pelvis), stood = frame(pelvis);
  const tip = turn => {
    pelvis.b.position.copy(pelvis.b.parent.worldToLocal(middle.clone().sub(pivot).applyQuaternion(turn).add(pivot)));
    setWorld(pelvis, turn.multiply(stood));
    sides.forEach((side, i) => setWorld(rig[side].hip, legs[i]));
  };
  if (!seated) tip(bend);
  // The higher the seat, the further the thighs slope down out of the way.
  const open = knees(chair), room = .15 + .35 * open + .35 * smoothstep(chair, .48, .66);
  const turn = (i, pitch, yaw, sideBend, amount = weight) => upright[i].clone().slerp(facing.clone()
    .multiply(rotation(Y, sign(foot) * yaw)).multiply(rotation(Z, -sign(foot) * sideBend))
    .multiply(rotation(X, pitch)), amount);
  const graspHeight = (Math.min(stabilize.point.y, pinch.point.y) - floorY) / rig.scale;
  const reachDown = (1 - smoothstep(graspHeight, .012, .090)) * (1 - depart);
  const instep = style === 'mary_jane', sling = style === 'slingback';
  const twist = sling || instep ? .14 : lerp(.07, .12, reachDown);
  const clearance = sling ? .055 : instep ? (seated ? .038 * pin : .015) : .015 * reachDown;
  // On a chair the hips carry most of a deep bow, and the back stays long.
  const bow = (dip, amount) => {
    if (seated) tip(rotation(axis, amount * (.45 * open + .8 * dip)));
    spine.forEach((link, i) => {
    const pitch = [.99, 1.06, 1.10][i] + [.13, .11, .08][i] * reachDown + clearance + dip;
    const yaw = seated && instep ? [.08, .19, lerp(.56, .44, reachDown)][i] : twist * (i + 1);
    setWorld(link, turn(i, pitch, yaw, [.07, .03, -.025][i], amount));
    });
  };
  const dip = seated ? deeper(rig, pivot, [stabilize.point, pinch.point], room, dip => bow(dip, 1)) : 0;
  bow(dip, weight);
  setWorld(neck, turn(3, .90 + .8 * dip, .22, .17));
  setWorld(head, turn(4, 1.03 + .5 * dip, .22, .12));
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
  const bearing = along.clone().multiplyScalar(.73).addScaledVector(normal, .49).addScaledVector(radial, .47);
  const pickup = basis(bearing, along).invert();
  // Reach around the sling from the instep side with the palm higher.
  const reach = along.clone().multiplyScalar(.65).addScaledVector(normal, .68).addScaledVector(radial, .33);
  const instep = basis(reach, along).invert();
  const relaxed = preparedHandshape(model, 'relaxed').values;
  const tips = preparedHandshape(model, 'tip_pinch').values;
  const tucked = preparedHandshape(model, 'fist').values;
  const thumbTip = patch(skin, 'thumb.tip'), indexTip = patch(skin, 'index.tip');
  return { skin, model, thumb, index, ready, closed, relaxed, palm, pickup, instep, tips, tucked, thumbTip, indexTip };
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
    [ankle, at(leg.knee).sub(ankle), .047], [heel, ball.sub(heel), .054],
    [otherAnkle, at(support.knee).sub(otherAnkle), .053],
  ];
  const marks = [[pad.clone().negate(), .033]];
  for (const [digit, joints] of Object.entries(model.digits)) {
    const radius = digit === 'thumb' ? .011 : .009;
    for (const { p } of joints.slice(-3)) marks.push([p.clone().sub(pad), radius]);
    marks.push([patchPoint(skin, patch(skin, digit + '.tip')).sub(pad), .003]);
  }
  const r = new Vector3(), p = new Vector3(), n = new Vector3(), axis = new Vector3(), sum = new Vector3();
  // Prefer a swivel near the ground while still allowing the knuckles to
  // roll up over the sole. The floor constraint keeps the fingertips clear.
  const lifting = lerp(.48, 1, smoothstep((centre.y - floorY) / scale, .014, .047));
  for (let pass = 0; pass < 10; pass++) {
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
function clearElbow(rig, chain, spans, wrist, release, first, last) {
  const { shoulder, arm, dir } = chain;
  const axis = wrist.clone().sub(shoulder).normalize();
  const radius = at(arm.forearm).sub(shoulder);
  const elbow = new Vector3(), p = new Vector3(), v = new Vector3();
  function depth(turn) {
    elbow.copy(radius).applyAxisAngle(axis, dir * turn).add(shoulder);
    let intrusion = -Infinity;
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
  const avoidance = smoothstep(initial, -.027, .035);
  if (!avoidance) return 0;
  const softness = lerp(.0035, .012, Math.sqrt(release));
  let sum = 0, weight = 0;
  for (let i = first; i <= last; i++) {
    const turn = i * .16, cost = Math.max(0, depth(turn) + .018);
    const share = Math.exp(-cost / softness - .86 * turn * turn);
    sum += turn * share;
    weight += share;
  }
  return sum / weight * avoidance * (1 - release);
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
function pinchShape(hand, brace, hold, grip, pick, width, tip, gathering) {
  const { model, skin, ready, closed, thumb, index } = hand, start = model.measure();
  const values = start.map((v, i) => lerp(v, lerp(ready[i], lerp(closed[i], hand.tips[i], tip), grip), hold));
  for (const { digit, index } of model.angles) if (digit !== 'thumb' && digit !== 'index') {
    const loose = lerp(hand.relaxed[index], ready[index], .97);
    const tuck = lerp(.40 * pick, .39 + .25 * pick, gathering) * grip;
    values[index] = lerp(start[index], lerp(loose, hand.tucked[index], tuck), hold);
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

function besideLap(rig, chain, side) {
  const { hip, knee } = rig[side], length = rig.legLength;
  return nearThigh(chain, { hip: at(hip), knee: at(knee) }, length, .52)
    .addScaledVector(chain.across, .135 * length).addScaledVector(Y, .036 * length);
}

// Convert a direction around the wrist line to the arm solver's swivel.
// The approach to a resting elbow then stays on one continuous orbit.
function swivelTo(chain, wrist, pole, release) {
  const axis = wrist.clone().sub(chain.shoulder).normalize();
  const back = chain.across.clone().multiplyScalar(chain.dir)
    .lerp(X.clone().applyQuaternion(chain.free), release).cross(axis).normalize();
  const direction = pole.clone().projectOnPlane(axis).normalize();
  const target = chain.dir * Math.atan2(axis.dot(back.clone().cross(direction)), back.dot(direction));
  const change = target - Math.atan(.55 * (1 - release)) - chain.swing;
  return Math.atan2(Math.sin(change), Math.cos(change));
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

function placeHand(rig, hand, side, axes, spans, contact, options) {
  const { foot, style, weight, grip, depart, lift, stabilize, pinch, brace, seated, floorY = 0 } = options;
  const { model } = hand;
  const outer = side === foot;
  const sling = style === 'slingback', heel = sling && outer, aroundHeel = sling && !outer;
  const { forward, across } = axes;
  const armWeight = weight * (1 - depart);
  const hold = smoothstep(armWeight, .22, .93);
  const height = (contact.point.y - floorY) / rig.scale;
  const pickGuide = 1 - smoothstep(lift, .09, .87);
  const floorPick = 1 - smoothstep(height, .013, .087);
  // Follow the progress of the lift as the strap curves off the floor.
  // Its height alone would turn the wrist too quickly at the ankle.
  const pick = sling ? floorPick : lerp(floorPick, pickGuide, .74);
  // Shift from the pads towards the fingertips to seat the pin. The
  // outside brace needs room for its thumb alongside the ankle.
  const gap = stabilize.point.distanceTo(pinch.point) / rig.scale;
  const close = 1 - smoothstep(gap, .032, .048);
  const tip = brace ? (outer && !heel ? .56 : 0) : Math.max(outer ? .84 : 0, .65 * close);
  const { a, b, pad } = pinchShape(hand, brace, hold, grip, pick, contact.width,
    Math.max(pick, tip), Number(sling));
  const out = across.clone().multiplyScalar(sign(side));
  const floorBlend = 1 - smoothstep(height, .016, .104);
  const nearFloor = sling ? floorBlend : lerp(floorBlend, pickGuide, .62);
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
  const active = smoothstep(weight, .6, .9) * smoothstep(grip, .22, .93);
  const clear = q => {
    if (!active) return;
    const candidate = q.clone();
    clearFingers(rig, rig[foot], other, hand, contact.point, pad, candidate, floorY);
    q.slerp(candidate, active * (style === 'sandal' ? .64 : 1));
  };
  const behind = contact.point.clone().sub(at(rig[side].foot)).dot(forward) / rig.scale;
  const rear = nearFloor * (1 - smoothstep(behind, -.040, .015));
  const cross = heel ? 1 - smoothstep(height, .045, .086) : 0;
  if (pick || aroundHeel) {
    const yaw = sling ? (outer ? .83 : -.55) : (outer ? -.93 : -1.12);
    const aim = out.clone().negate().applyAxisAngle(Y, sign(side) * yaw);
    const gripFrame = basis(Y.clone().negate(), aim).multiply(sling && !outer ? hand.instep : hand.pickup);
    oriented.slerp(gripFrame, aroundHeel ? 1 : pick);
  }
  clear(oriented);
  if (aroundHeel) {
    // Let the inside wrist follow its end of leather behind the heel.
    // Approaching it over the instep would send the forearm across the shin.
    const lift = smoothstep(height, .026, .057);
    const lever = pad.clone().applyQuaternion(oriented).negate().normalize();
    const aim = Y.clone().multiplyScalar(.60).sub(forward).normalize();
    const turn = new Quaternion().setFromUnitVectors(lever, aim);
    oriented.premultiply(new Quaternion().slerp(turn, lift));
  }

  const chain = armChain(model.skeleton, side, axes);
  const girdle = shoulderGirdle(model.skeleton);
  const { clavicle, scapula, upper, lower } = girdle.sides[side[0]];
  const startArm = weight < .28 && [clavicle, scapula, upper, lower, model.hand].map(b => [b, b.quaternion.clone()]);
  chain.free.multiply(rotation(Z, .11 * sign(side)));
  chain.forearm.premultiply(rotation(forward, .11 * sign(side)));
  const release = 1 - smoothstep(armWeight, .08, 1);
  // Interpolate the wrist in the same rotating frame as the forearm.
  // Otherwise the two shortest arcs can take opposite sides of a half
  // turn while the sling is still on the ground.
  const roll = sling ? sign(foot) * 1.75 * (aroundHeel ? 1 : nearFloor) : 0;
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
  // Withdraw the hand as soon as the grip opens. It must leave the
  // leather to drape while the person is still rising.
  const home = seated ? besideLap(rig, chain, side) : freeWrist(chain);
  if (!seated && depart) home.lerp(besideLap(rig, chain, side), depart * weight);
  const path = home.lerp(wrist, 1 - release);
  // Come round the leg on the way down. Pick up a fallen end behind
  // the ankle from the rear and reach the raised pin from in front.
  const pass = rig.legLength * smoothstep(weight, .28, .67) * (1 - smoothstep(weight, .73, .98));
  const arc = rig.legLength * 4 * release * (1 - release);
  if (heel) {
    path.addScaledVector(out, .18 * arc + .18 * part * rig.scale)
      .addScaledVector(forward, -.03 * arc)
      .addScaledVector(Y, .12 * arc);
  } else if (aroundHeel && seated) {
    path.addScaledVector(out, .08 * arc - .085 * pass)
      .addScaledVector(Y, .40 * arc)
      .addScaledVector(forward, .53 * arc * smoothstep(release, 0, .2) * (1 - .65 * depart));
  } else if (seated && !outer) {
    // Take the hand over and around its own thigh before it crosses the lap.
    path.addScaledVector(out, .20 * arc).addScaledVector(Y, .36 * arc)
      .addScaledVector(forward, .24 * arc);
  } else {
    path.addScaledVector(forward, .17 * arc + pass * lerp(.19, -.12, rear))
      .addScaledVector(out, .15 * arc + .18 * pass * rear)
      .addScaledVector(Y, .14 * arc);
  }
  // Keep the outside elbow beside the knee while the sling travels
  // from the floor to the heel.
  const slingSwing = seated ? lerp(1.70, -.80, smoothstep(weight, .38, .68)) + .70 * smoothstep(weight, .94, 1) : -.10;
  const swing = aroundHeel ? slingSwing : heel ? lerp(1.20, .74, cross) - .31 * part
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
  const elbowEase = seated ? smoothstep(depart, .002, .68) : 0;
  const elbowPole = elbowEase ? forward.clone().negate().addScaledVector(out, .60) : null;
  function reachPath() {
    const swing = chain.swing;
    if (elbowEase) chain.swing += swivelTo(chain, path, elbowPole, release) * elbowEase;
    const result = reachArm(chain, path, palm, release);
    chain.swing = swing;
    return result;
  }
  let placed = reachPath();
  // Keep the slingback elbow on the same side of the knee throughout
  // the reach. Averaging the two routes around it would drive through it.
  const first = heel ? -4 : aroundHeel ? -5 : -15, last = aroundHeel ? 5 : 15;
  const turn = clearElbow(rig, chain, spans, placed, release, first, last);
  if (Math.abs(turn) > .001) {
    chain.swing += turn;
    placed = reachPath();
  }
  // With the elbow clear, turn the hand towards the forearm about the
  // pinch. Keep the fingertip approach near the ground and leave a
  // fully extended arm alone.
  if (!aroundHeel && hold && pick < 1 && path.distanceTo(chain.shoulder) < spare) {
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
    placed = reachPath();
  }
  const free = (1 - grip) ** 2 * smoothstep(weight, .25, .6);
  for (let pass = 0; free && pass < 3; pass++) {
    const push = freeWristClearance(rig, chain.arm, spans, placed, forward);
    if (push.lengthSq() < 1e-7) break;
    path.addScaledVector(push, free);
    placed = reachPath();
  }
  if (free) {
    palm.premultiply(alignWrist(chain, placed, palm, .72 * free));
    if (aroundHeel && seated) {
      const mid = at(rig.left.hip).lerp(at(rig.right.hip), .5);
      const gap = mid.sub(at(chain.arm.forearm)).dot(out) / rig.scale;
      chain.swing += MathUtils.clamp(gap * 5, -.5, .5) * smoothstep(weight, .6, .77) * free * (1 - depart);
    }
    reachPath();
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
  const hands = Object.fromEntries(sides.map(side => [side, measureGrip(skeleton, side)]));
  function sit() {
    const across = level(at(rig.left.hip).sub(at(rig.right.hip)));
    const forward = across.cross(Y), facing = rotation(Y, Math.atan2(forward.x, forward.z));
    for (const side of sides) {
      const chain = armChain(skeleton, side, { forward, facing });
      chain.swing = .55;
      const target = besideLap(rig, chain, side), palm = freeHand(chain);
      carryShoulder(chain, target);
      const wrist = reachArm(chain, target, palm, 0);
      palm.premultiply(alignWrist(chain, wrist, palm, .85));
      reachArm(chain, target, palm, 0);
      hands[side].model.apply(hands[side].relaxed);
    }
  }
  function reach(options) {
    const { style, stabilize, pinch } = options;
    const axes = lean(rig, options);
    const spans = legShells(rig);
    // At rest the two loose ends lie on opposite sides. The slingback's
    // ends are reversed because they swing round the back of the heel.
    const [brace, thread] = style === 'slingback' ? ['right', 'left'] : ['left', 'right'];
    const { stabilizeError } = placeHand(rig, hands[brace], brace, axes, spans, stabilize, { ...options, brace: true });
    const { thumbError, indexError } = placeHand(rig, hands[thread], thread, axes, spans, pinch, options);
    const pinchError = Math.max(thumbError, indexError);
    return { stabilizeError, thumbError, indexError, pinchError, reached: Math.max(stabilizeError, pinchError) < .004 };
  }
  return { joints, reach, sit };
}
