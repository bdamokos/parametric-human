// Quasi-static reach from a grounded stance. World metres, +Y up, radians.
// Compose a shared torso correction, analytical legs and the wrist solver.
// See docs/solvers.md for the contact and segment mass model.
import { Matrix4, Quaternion, Vector3, MathUtils } from 'three';
import { turnFolds } from '../shared/hinge-fold.mjs';
import { shoulderGirdle } from '../shared/shoulder-girdle.mjs';
import { solveHandChain, solveTwoHandTargets } from './hand-ik.mjs';

const { clamp, smoothstep } = MathUtils;
const v = () => new Vector3();
const q = () => new Quaternion();
const up = new Vector3(0, 1, 0);
const turn = (axis, angle) => q().setFromAxisAngle(axis, angle);
const point = b => v().setFromMatrixPosition(b.matrixWorld);
const rot = b => q().setFromRotationMatrix(new Matrix4().extractRotation(b.matrixWorld)).normalize();
const diff = (a, b) => v().subVectors(a, b);
const flat = a => a.setY(0);
const sides = ['left', 'right'];
const cache = new WeakMap();

function orient(b, world) {
  b.quaternion.copy(rot(b.parent).invert().multiply(world).normalize());
  b.updateWorldMatrix(false, false);
}

function rig(skeleton) {
  if (cache.has(skeleton)) return cache.get(skeleton);
  const bones = Object.fromEntries(skeleton.bones.map(b => [b.name, b]));
  const need = name => {
    if (!bones[name]) throw new Error('Missing whole-body IK bone ' + name);
    return bones[name];
  };
  const pelvis = need('pelvis');
  const spine = ['spine_01', 'spine_02', 'spine_03'].map(need);
  const neck = need('neck_01'), head = need('head');
  const helpers = [];
  const bind = b => q().setFromRotationMatrix(new Matrix4().extractRotation(
    skeleton.boneInverses[skeleton.bones.indexOf(b)].clone().invert())).normalize();
  const legs = sides.map(side => {
    const suffix = '_' + side[0];
    const [thigh, calf, foot, ball, upper, lower, hand] =
      ['thigh', 'calf', 'foot', 'ball', 'upperarm', 'lowerarm', 'hand'].map(name => need(name + suffix));
    if (thigh.parent !== pelvis || calf.parent !== thigh || foot.parent !== calf || ball.parent !== foot)
      throw new Error('Expected direct pelvis → thigh → calf → foot → ball chain');
    for (const full of [thigh, calf]) {
      const half = bones[full.name.replace(suffix, '_half' + suffix)];
      if (!half) continue;
      helpers.push({ half, full, rest: bind(half.parent).invert().multiply(bind(half)) });
    }
    return { side, thigh, calf, foot, ball, upper, lower, hand };
  });
  const layers = skeleton.bones.map(b => ({ b, initial: b.quaternion.clone(), last: q() }));
  const r = { skeleton, girdle: shoulderGirdle(skeleton), pelvis, spine, neck, head, legs, helpers, layers, initial: pelvis.position.clone(), last: v() };
  cache.set(skeleton, r);
  return r;
}

function turnKnees(r) {
  for (const { thigh, calf } of r.legs) {
    turnFolds(r.skeleton, calf);
    thigh.updateWorldMatrix(false, true);
  }
}

// Restore just the additive corrections still present from our last call.
// A changed channel belongs to the upstream animation, even between solves.
function restore(r) {
  if (r.saved && r.last.equals(r.pelvis.position)) r.pelvis.position.copy(r.initial);
  else r.initial.copy(r.pelvis.position);
  for (const l of r.layers) {
    if (r.saved && l.last.equals(l.b.quaternion)) l.b.quaternion.copy(l.initial);
    else l.initial.copy(l.b.quaternion);
  }
  // The joints of a bent knee or elbow also move.
  if (r.folded) turnKnees(r);
  for (const { side, lower } of r.legs) if (r.reached?.[side]) turnFolds(r.skeleton, lower);
  r.pelvis.updateWorldMatrix(true, true);
}

function save(r, targets, engaged) {
  for (const side of sides) if (targets[side]) r.girdle.drive(side);
  for (const { half, full, rest } of engaged ? r.helpers : []) {
    const swing = q().setFromUnitVectors(up.clone().applyQuaternion(rest), up.clone().applyQuaternion(full.quaternion));
    half.quaternion.identity().slerp(swing, .5).multiply(rest);
    half.updateWorldMatrix(false, false);
  }
  if (engaged) turnKnees(r);
  r.folded = engaged;
  r.reached = Object.fromEntries(sides.map(side => [side, Boolean(targets[side])]));
  r.last.copy(r.pelvis.position);
  for (const l of r.layers) l.last.copy(l.b.quaternion);
  r.saved = true;
}

// Convex hull of the planted soles in XZ. The ankle is above the floor,
// not a contact point. Scale the heel, toe pad and width from the metatarsal.
function support(legs, planted) {
  const vertices = [];
  for (const leg of legs) {
    if (!planted.includes(leg.side)) continue;
    const axis = flat(diff(point(leg.ball), leg.anchor));
    const across = v().crossVectors(up, axis);
    if (axis.lengthSq() < 1e-10) throw new RangeError('Degenerate planted foot');
    for (const end of [-.46, 1.48]) for (const width of [-.34, .34])
      vertices.push(flat(leg.anchor.clone()).addScaledVector(axis, end).addScaledVector(across, width));
  }
  vertices.sort((a, b) => a.x - b.x || a.z - b.z);
  function chain() {
    const points = [];
    for (const c of vertices) {
      while (points.length > 1) {
        const a = points.at(-2), b = points.at(-1);
        if ((b.x-a.x)*(c.z-a.z) > (b.z-a.z)*(c.x-a.x)) break;
        points.pop();
      }
      points.push(c);
    }
    points.pop();
    return points;
  }
  const lower = chain();
  vertices.reverse();
  return lower.concat(chain());
}

// Lumped segment fractions sum to one. Use the actual solved arms (including
// the unused arm), not the target positions or a pelvis-only proxy.
function centerOfMass(r) {
  const com = v();
  function segment(a, b, fraction, mass) {
    com.addScaledVector(point(a).lerp(point(b), fraction), mass);
  }
  segment(r.pelvis, r.spine[0], .25, .142);
  segment(r.spine[0], r.spine[2], .56, .138);
  segment(r.spine[2], r.neck, .50, .217);
  segment(r.neck, r.head, 1, .081);
  for (const l of r.legs) {
    segment(l.thigh, l.calf, .433, .1);
    segment(l.calf, l.foot, .433, .0465);
    segment(l.foot, l.ball, .5, .0145);
    segment(l.upper, l.lower, .436, .028);
    segment(l.lower, l.hand, .43, .016);
    segment(l.hand, l.hand, 0, .006);
  }
  return com;
}

function balance(r, polygon, inset) {
  const com = centerOfMass(r), correction = v();
  let margin = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i+1) % polygon.length];
    const normal = diff(b, a).cross(up).normalize();
    const distance = diff(com, a).dot(normal);
    margin = Math.min(margin, distance);
    correction.addScaledVector(normal, Math.max(0, inset - distance - correction.dot(normal)));
  }
  return { com, margin, correction };
}

function capture(r) {
  const legs = r.legs.map(l => {
    const hip = point(l.thigh), knee = point(l.calf), anchor = point(l.foot);
    const a = hip.distanceTo(knee), b = knee.distanceTo(anchor);
    if (Math.min(a, b) < 1e-6) throw new RangeError('Zero length leg segment');
    return { ...l, hip, knee, anchor, a, b, footQ: rot(l.foot), thighQ: rot(l.thigh), calfQ: rot(l.calf),
      shoulder: point(l.upper), arm: point(l.upper).distanceTo(point(l.lower)) + point(l.lower).distanceTo(point(l.hand)) };
  });
  const x = flat(diff(legs[0].hip, legs[1].hip)).normalize(), z = v().crossVectors(x, up);
  const length = (legs[0].a + legs[0].b + legs[1].a + legs[1].b) / 2;
  const joints = [r.pelvis, ...r.spine, r.neck].map(b => ({ b, initial: rot(b) }));
  return { x, z, legs, length, joints, origin: point(r.pelvis), local: r.pelvis.parent.matrixWorld.clone().invert() };
}

// Seed the shared posture from the most demanding wrist. Opposing lateral
// pulls cancel, while an unequal height pair turns the lower shoulder down.
function posture(frame, targets) {
  const { x, z, origin, legs, length } = frame;
  let demand = 0, low = 0, lateral = 0, front = 0, count = 0;
  for (const l of legs) {
    const goal = targets[l.side];
    if (!goal) continue;
    const d = diff(goal.position, l.shoulder);
    demand = Math.max(demand, (d.length() - .9*l.arm) / length);
    low = Math.max(low, (origin.y - goal.position.y) / length);
    lateral += d.dot(x) / length;
    front += d.dot(z) / length;
    count++;
  }
  const load = smoothstep(demand, 0, .35);
  const deep = smoothstep(low, 0, .8);
  const side = clamp(lateral / count, -.9, .9) * load;
  const pitch = Math.min(1.22, 1.75*demand) * clamp(.5 + front / count + deep, 0, 1)
    * smoothstep(demand, 0, .08);
  const drop = Math.min(.48, .56*low + .085*demand) * load;
  const asymmetry = count === 2 ? diff(targets.left.position, targets.right.position) : v();
  const twist = clamp((asymmetry.y - asymmetry.dot(z)) * .39 / length, -.38, .38) * load;
  const lean = clamp(-.72 * side + .48 * twist, -.56, .56);
  const shift = x.clone().multiplyScalar(.16 * side * length)
    .addScaledVector(z, -length * Math.sin(pitch) * (.10 + .15*deep));
  return { demand, pitch, drop, twist, lean, shift, load };
}

// All rotations are relative to the captured world frame, including on
// repeated balance passes. Tilt about the hips and share the remaining curve.
function torso(frame, pose) {
  const { x, z, length, origin, joints, local, legs } = frame;
  const { pitch, twist, lean, shift } = pose;
  const pelvis = joints[0].b;
  const hipPitch = .62*pitch;
  const hinge = turn(x, hipPitch);
  const position = origin.clone().add(shift);
  position.y -= length * pose.drop;
  // Limit pelvis height by BOTH ankle spheres before solving either knee.
  for (const l of legs) {
    const offset = diff(l.hip, origin).applyQuaternion(hinge);
    const d = flat(diff(position, l.anchor).add(offset));
    const rise = Math.sqrt(Math.max(0, (l.a+l.b)**2 - d.lengthSq()));
    position.y = Math.min(position.y, l.anchor.y + rise - offset.y);
  }
  pelvis.position.copy(position.clone().applyMatrix4(local));
  orient(pelvis, hinge.multiply(joints[0].initial));
  const weights = [0, .24, .58, 1, 1];
  for (let i = 1; i < joints.length; i++) {
    const t = weights[i], { b, initial } = joints[i];
    const delta = turn(x, hipPitch + (pitch-hipPitch)*t).multiply(turn(z, lean*t)).multiply(turn(up, twist*t));
    if (i === 4) delta.premultiply(turn(x, -.35*pitch));
    orient(b, delta.multiply(initial));
  }
  return { hipPitch, spineFlexion: pitch - hipPitch, spineTwist: twist, sideLean: lean,
    pelvisShift: diff(position, origin) };
}

function legAngles(upper, lower, forward, slip) {
  return { kneeFlexion: upper.angleTo(lower), ankleDorsiflexion: Math.atan2(-lower.dot(forward), -lower.y), slip };
}

function legIK(l, forward, load) {
  l.thigh.updateWorldMatrix(false, false);
  const hip = point(l.thigh), axis = diff(l.anchor, hip), distance = axis.length();
  if (distance > l.a+l.b+1e-7 || distance <= Math.abs(l.a-l.b))
    throw new RangeError('Leg cannot reach planted foot');
  axis.normalize();
  const along = (l.a*l.a - l.b*l.b + distance*distance) / (2*distance);
  const radius = Math.sqrt(Math.max(0, l.a*l.a - along*along));
  const pole = forward.clone().projectOnPlane(axis).normalize();
  if (load < 1) {
    const rest = diff(l.knee, l.hip).projectOnPlane(diff(l.anchor, l.hip).normalize());
    if (rest.lengthSq() > 1e-10) pole.lerp(rest.projectOnPlane(axis).normalize(), 1-load).normalize();
  }
  const knee = hip.clone().addScaledVector(axis, along).addScaledVector(pole, radius);
  const upper = diff(knee, hip).normalize(), lower = diff(l.anchor, knee).normalize();
  const swing = (from, to, start) => q().setFromUnitVectors(from.normalize(), to).multiply(start);
  orient(l.thigh, swing(diff(l.knee, l.hip), upper, l.thighQ));
  orient(l.calf, swing(diff(l.anchor, l.knee), lower, l.calfQ));
  orient(l.foot, l.footQ);
  return legAngles(upper, lower, forward, point(l.foot).distanceTo(l.anchor));
}

function wrists(s, targets, opts) {
  if (targets.left && targets.right) return solveTwoHandTargets(s, targets.left, targets.right, opts);
  const side = targets.left ? 'left' : 'right';
  return { [side]: solveHandChain(s, side, targets[side], opts) };
}

// Project outstanding extension onto the common pitch, depth and horizontal
// translation. Use the actual post-glide shoulders. A wrist already within
// its reach sphere may have hit a capsule, so don't chase that residual.
function extend(frame, pose, arms, targets) {
  const { legs, x, length, origin } = frame;
  const translation = v();
  let pitch = 0, drop = 0, count = 0;
  for (const l of legs) {
    const arm = arms[l.side];
    if (!arm) continue;
    const direction = diff(targets[l.side].position, arm.shoulder);
    const error = direction.length() / length - .98 * l.arm / length;
    if (error <= 0) continue;
    direction.normalize();
    const pivot = diff(arm.shoulder, origin).sub(pose.shift);
    pivot.y += length * pose.drop;
    const bend = v().crossVectors(x, pivot).dot(direction) / length;
    const gain = Math.min(.10, error) / (.30 + .70*direction.y**2 + bend*bend);
    pitch += gain * bend;
    drop -= gain * direction.y;
    translation.addScaledVector(flat(direction), .3 * length * gain);
    count++;
  }
  if (!count) return false;
  pose.pitch = clamp(pose.pitch + pitch / count, 0, 1.32);
  pose.drop = clamp(pose.drop + drop / count, 0, .54);
  pose.shift.addScaledVector(translation, 1 / count);
  return true;
}

function reach(r, skeleton, targets, opts, plantedFeet) {
  const frame = capture(r), pose = posture(frame, targets);
  const polygon = support(frame.legs, plantedFeet);
  const inset = frame.length * .025;
  let arms, stance, legs, state;
  if (!pose.demand) {
    arms = wrists(skeleton, targets, opts);
    state = balance(r, polygon, inset);
    if (state.margin >= 0) {
      legs = {};
      for (const l of frame.legs)
        legs[l.side] = legAngles(diff(l.knee, l.hip), diff(l.anchor, l.knee), frame.z, 0);
      return { ...arms, legs, engaged: false, hipPitch: 0, spineFlexion: 0, spineTwist: 0, sideLean: 0, pelvisShift: v(),
        centerOfMass: state.com, supportPolygon: polygon, balanceMargin: state.margin, balanced: true };
    }
  }
  // Fade out the hand solver's own spine adjustment as the hips take
  // over, avoiding a discontinuity at the edge of comfortable reach.
  const spineWeight = 1 - pose.load;
  const options = { ...opts, spine: opts.spine !== false && spineWeight > 0, spineWeight };
  for (let i = 0; i < 6; i++) {
    stance = torso(frame, pose);
    legs = {};
    for (const l of frame.legs) legs[l.side] = legIK(l, frame.z, pose.load);
    arms = wrists(skeleton, targets, options);
    state = balance(r, polygon, inset);
    // Reserve the last passes for balance. A distant target must never
    // pull the character off the planted support.
    if (state.correction.lengthSq() > 1e-10) pose.shift.addScaledVector(state.correction, 1.28);
    else if (i >= 3 || !extend(frame, pose, arms, targets)) break;
  }
  if (state.margin < 0) throw new RangeError('Cannot balance over planted feet');
  return { ...arms, ...stance, legs, engaged: true, centerOfMass: state.com,
    supportPolygon: polygon, balanceMargin: state.margin, balanced: true };
}

export function solveWholeBodyReach(skeleton, targets, opts = {}) {
  const { plantedFeet = sides } = opts;
  if (!Array.isArray(plantedFeet) || !plantedFeet.length || !plantedFeet.every(side => sides.includes(side)))
    throw new RangeError('Expected plantedFeet containing left and/or right');
  if (!targets?.left && !targets?.right) throw new TypeError('Expected left or right target');
  for (const side of sides) {
    const goal = targets[side];
    if (goal && (!goal.position?.isVector3 || !Number.isFinite(goal.position.lengthSq())))
      throw new TypeError('Expected finite Vector3 target.position');
  }
  const r = rig(skeleton);
  restore(r);
  try {
    const result = reach(r, skeleton, targets, opts, plantedFeet);
    save(r, targets, result.engaged);
    return result;
  } catch (error) {
    // Never leave a partial squat behind after an invalid wrist request,
    // blocked fallback, or infeasible support.
    r.pelvis.position.copy(r.initial);
    for (const l of r.layers) l.b.quaternion.copy(l.initial);
    r.pelvis.updateWorldMatrix(true, true);
    r.saved = false;
    throw error;
  }
}
