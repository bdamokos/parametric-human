// A whole body from a few curves: how pelvis, chest and head are turned, where
// the shoes stand, where the centre of mass is and how each arm is held.
// Lengths are shares of the leg, angles degrees, in the frame of the figure:
// +X its left, +Y up, +Z ahead, yaw positive to the right, lean positive
// forward, tip positive to the left. Method: docs/terrain-athletic.md.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { weightOf } from '../shared/gravity.mjs';
import { handSkin, patch, patchPoint, poseSkin, relax, restingHand } from '../shared/hand-contact.mjs';
import { anglesOf, handModel } from '../shared/hand-model.mjs';
import { clamp, degree, sign, smooth } from './footstep-plan.mjs';
import { solveFingerGrasp, solveHandChain } from './hand-ik.mjs';
import { giveBack } from './loan.mjs';
import { X, Y, Z, sides, carryArm, face, poseLeg, rigFor, rotation, setWorld } from './locomotion-rig.mjs';
import { FLOOR, adult, dress, hipsOver, layFoot, lower, readTerrain, restFoot } from './terrain-feet.mjs';
import { finite, known } from './vectors.mjs';

export const mix = (a, b, t) => a + (b - a) * t;
export const other = side => side === 'left' ? 'right' : 'left';

// A calm curve through [[seconds, value], ...], numbers or lists. It never goes
// beyond its keys, rests where two of them are equal and keeps its speed
// elsewhere (Fritsch and Carlson's monotone cubic).
export function track(keys) {
  const list = Array.isArray(keys[0][1]), n = keys.length, at = keys.map(([t]) => t), rows = keys.map(([, v]) => list ? v : [v]);
  if (n === 1) return () => keys[0][1];
  const slopes = rows[0].map((_, c) => {
    const d = [], m = [];
    for (let i = 0; i < n - 1; i++) d.push((rows[i + 1][c] - rows[i][c]) / (at[i + 1] - at[i]));
    for (let i = 0; i < n; i++) {
      if (!i || i === n - 1 || d[i - 1] * d[i] <= 0) { m.push(0); continue; }
      const h = at[i] - at[i - 1], k = at[i + 1] - at[i], a = 2 * k + h, b = k + 2 * h;
      m.push((a + b) / (a / d[i - 1] + b / d[i]));
    }
    return m;
  });
  return t => {
    let i = 0;
    while (i < n - 2 && at[i + 1] < t) i++;
    const h = at[i + 1] - at[i], u = clamp((t - at[i]) / h), w = u * u * (3 - 2 * u);
    const out = rows[i].map((a, c) => mix(a, rows[i + 1][c], w) + h * u * (1 - u) * ((1 - u) * slopes[c][i] - u * slopes[c][i + 1]));
    return list ? out : out[0];
  };
}

// An arm by where the upper arm and the forearm point, each [out from the body,
// up, ahead] in the frame of the chest. Curves run over the turn and the bend, so
// a nearly straight elbow keeps its hinge.
export function armKeys(keys) {
  let last = null;
  const turns = keys.map(([t, { upper, fore }]) => {
    const u = new Vector3(...upper).normalize(), f = new Vector3(...fore).normalize(), flex = u.angleTo(f);
    // Down the limb is -Y and the crease of the elbow faces +Z.
    const crease = f.clone().projectOnPlane(u).normalize(), up = u.clone().negate();
    const q = basis(up.clone().cross(crease), up, crease);
    if (last && q.dot(last) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
    last = q;
    return [t, [...q.toArray(), flex]];
  });
  const at = track(turns), rest = track(keys.map(([t, { roll = 0, wrist = 0, aside = 0, shrug = 0 }]) => [t, [roll, wrist, aside, shrug]]));
  return t => {
    const [x, y, z, w, flex] = at(t), [roll, wrist, aside, shrug] = rest(t);
    return { turn: new Quaternion(x, y, z, w).normalize(), flex, roll, wrist, aside, shrug };
  };
}
const basis = (x, y, z) => new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
// The same arm on the other side of the body.
const mirrored = q => new Quaternion(q.x, -q.y, -q.z, q.w);

// Shares of the body mass and where along each part its centre lies, from
// Winter, Biomechanics and Motor Control of Human Movement, table 4.1.
const MASS = { trunk: [.497, .5], head: [.081, 0], upper: [.028, .436], fore: [.016, .43], hand: [.006, 1.3], thigh: [.1, .433], shank: [.0465, .433], foot: [.0145, .5] };
export const REST = { upper: [.13, -1, -.05], fore: [.08, -1, .27], roll: 8 };
const point = b => b.getWorldPosition(new Vector3());

// Where the body of `human` stands and how it is posed. `position` is the mark
// on the ground, `yaw` in radians, positive to the right.
export function createBody(human, { position = {}, yaw = 0, terrain = null } = {}) {
  const { skeleton } = adult(human), g = weightOf(human);
  known(position, ['x', 'z'], 'The position');
  finite(yaw, 'yaw');
  const ground = terrain ? readTerrain(terrain) : FLOOR, facing = face(yaw), inverse = facing.clone().invert();
  const origin = new Vector3(finite(position.x ?? 0, 'x'), 0, finite(position.z ?? 0, 'z'));
  origin.y = ground.height(origin.x, origin.z);
  human.setPose({ surfaceY: origin.y });
  // Every pose starts from the same joints, whatever was shown before.
  const start = skeleton.bones.map(bone => ({ bone, position: bone.position.clone(), quaternion: bone.quaternion.clone() }));
  const rig = rigFor(skeleton), L = rig.legLength, pelvis = rig.pelvis.b;
  const local = (x, y, z) => new Vector3(x * L, y * L, z * L).applyQuaternion(facing).add(origin);
  const turned = ([about, lean, tip]) => facing.clone().multiply(rotation(Y, -about * degree)).multiply(rotation(Z, -tip * degree)).multiply(rotation(X, lean * degree));
  const hands = Object.fromEntries(sides.map(side => {
    const model = handModel(skeleton, side), rest = restingHand(model);
    return [side, { model, rest, bone: model.hand, shapes: { rest, open: anglesOf(model, OPEN, rest), flat: anglesOf(model, FLAT, rest), hook: anglesOf(model, HOOK, rest) } }];
  }));
  const plants = new Map();
  // A shoe on the ground at x, z ahead of the mark, turned out by `out` degrees.
  function plant(side, { x, z, out = 7 }) {
    const key = [side, x, z, out].join();
    if (!plants.has(key)) {
      const p = local(x, 0, z), turn = yaw - sign(side) * out * degree;
      plants.set(key, { x: p.x, z: p.z, yaw: turn, rest: restFoot(rig[side].under, ground, p.x, p.z, turn) });
    }
    return plants.get(key);
  }
  // Between two footprints, `s` of the way over the ground and `h` of the way up or down.
  function placeOf(side, { from, to = from, s = 0, h = s }) {
    const a = plant(side, from), b = to === from ? a : plant(side, to);
    if (!(s || h) || a === b) return a;
    if (s === 1 && h === 1) return b;
    const rest = {};
    for (const key of ['height', 'across', 'along', 'sink', 'dip']) rest[key] = mix(a.rest[key] ?? 0, b.rest[key] ?? 0, h);
    return { x: mix(a.x, b.x, s), z: mix(a.z, b.z, s), yaw: mix(a.yaw, b.yaw, s), rest };
  }

  // A leg in the air: `reach` as a share of its length, `ahead` and `out` in degrees from hanging down.
  // `lay` leans the shoe like the ground it left or is about to meet.
  function hanging(side, hip, { reach, ahead, out, heel = 0, turn = 7, toe = 0, lay = null }) {
    const leg = rig[side], k = sign(side), a = ahead * degree, o = out * degree;
    const way = new Vector3(k * Math.sin(o), -Math.cos(o) * Math.cos(a), Math.cos(o) * Math.sin(a)).applyQuaternion(facing);
    return { ankle: hip.clone().addScaledVector(way, reach * (leg.a + leg.b)), yaw: yaw - k * turn * degree, pitch: -heel * degree, toeBend: toe * degree, lay, planted: false, sunk: 0 };
  }
  const measureHanging = (side, foot) => {
    const leg = rig[side], v = foot.ankle.clone().sub(foot.hip).applyQuaternion(inverse), d = v.length();
    return { reach: d / (leg.a + leg.b), ahead: Math.atan2(v.z, -v.y) / degree, out: Math.asin(clamp(sign(side) * v.x / d, -1, 1)) / degree, heel: -foot.pitch / degree,
      toe: foot.toeBend / degree, turn: -sign(side) * (foot.yaw - yaw) / degree };
  };

  const turnPelvis = new Quaternion(), hipOf = {};
  function standFeet(frame, centre) {
    const feet = {};
    for (const side of sides) {
      const hip = hipOf[side].clone().add(centre), spec = frame.feet[side];
      const foot = spec.reach === undefined ? layFoot(rig[side], ground, spec.place.rest, { ...spec.place, pitch: -(spec.heel ?? 0) * degree, lift: (spec.lift ?? 0) * L, load: spec.load ?? 1 })
        : hanging(side, hip, spec);
      feet[side] = Object.assign(foot, { hip, side, free: spec.reach !== undefined });
    }
    return feet;
  }
  // Hips as high as `bend` in the straighter leg allows, at most.
  function reachable(feet, centre, bend = 4) {
    let top = Infinity;
    for (const side of sides) if (!feet[side].free) {
      const high = hipsOver(rig[side], feet[side], feet[side].hip, bend * degree) - feet[side].hip.y + centre.y;
      top = top === Infinity ? high : lower(top, high, .02 * L);
    }
    return top;
  }
  function kneeOf(leg, { hip, ankle }) {
    const axis = ankle.clone().sub(hip), d = Math.min(axis.length(), leg.a + leg.b), along = (d * d + leg.a ** 2 - leg.b ** 2) / (2 * d);
    axis.normalize();
    return hip.clone().addScaledVector(axis, along).addScaledVector(Z.clone().applyQuaternion(facing).projectOnPlane(axis).normalize(), Math.sqrt(Math.max(0, leg.a ** 2 - along ** 2)));
  }
  function legMass(feet, out) {
    for (const side of sides) {
      const leg = rig[side], foot = feet[side], knee = kneeOf(leg, foot), ball = leg.ball.clone().applyQuaternion(face(foot.yaw)).add(foot.ankle);
      for (const [a, b, [share, at]] of [[foot.hip, knee, MASS.thigh], [knee, foot.ankle, MASS.shank], [foot.ankle, ball, MASS.foot]]) out.addScaledVector(a, share * (1 - at)).addScaledVector(b, share * at);
    }
    return out;
  }
  function upperMass(out) {
    const bone = name => point(skeleton.getBoneByName(name));
    const hips = point(rig.left.hip.b).lerp(point(rig.right.hip.b), .5), neck = bone('upperarm_l').lerp(bone('upperarm_r'), .5);
    out.addScaledVector(hips, MASS.trunk[0] * (1 - MASS.trunk[1])).addScaledVector(neck, MASS.trunk[0] * MASS.trunk[1]);
    out.addScaledVector(bone('head').addScaledVector(Y, .06 * L), MASS.head[0]);
    for (const side of sides) {
      const s = side[0], [a, b, c, d] = ['upperarm_', 'lowerarm_', 'hand_', 'middle_01_'].map(name => bone(name + s));
      for (const [from, to, [share, at]] of [[a, b, MASS.upper], [b, c, MASS.fore], [c, d, MASS.hand]]) out.addScaledVector(from, share * (1 - at)).addScaledVector(to, share * at);
    }
    return out;
  }
  const upperShare = MASS.trunk[0] + MASS.head[0] + 2 * (MASS.upper[0] + MASS.fore[0] + MASS.hand[0]);

  function seat(centre, feet) {
    pelvis.position.copy(pelvis.parent.worldToLocal(centre.clone()));
    setWorld(rig.pelvis, turnPelvis);
    pelvis.updateWorldMatrix(false, true);
    for (const side of sides) poseLeg(rig[side], feet[side], yaw);
  }

  // `frame.mass` places the centre of mass: [x, z] over the ground, in leg
  // lengths from the mark. With `frame.high` as well, metres in the world, it also
  // decides the height. Otherwise the hips are as high as the legs allow, less `frame.dip`.
  function pose(frame) {
    giveBack(skeleton);
    for (const { bone, position, quaternion } of start) {
      bone.position.copy(position);
      bone.quaternion.copy(quaternion);
    }
    skeleton.bones[0].updateWorldMatrix(true, true);
    turnPelvis.copy(turned(frame.pelvis));
    const chest = turned(frame.chest);
    for (const side of sides) hipOf[side] = rig[side].offset.clone().applyQuaternion(turnPelvis);
    const middle = hipOf.left.clone().lerp(hipOf.right, .5), aim = local(frame.mass[0], 0, frame.mass[1]);
    // Start with the hips over the feet and a trunk that can be weighed.
    const centre = aim.clone().sub(middle);
    centre.y = origin.y + L;
    const settle = () => {
      let feet = standFeet(frame, centre);
      if (frame.high === undefined) {
        centre.y = reachable(feet, centre) - (frame.dip ?? 0) * L;
        feet = standFeet(frame, centre);
      }
      return feet;
    };
    let feet = settle();
    rig.spine.forEach((link, i) => { link.turn = turnPelvis.clone().slerp(chest, (i + 1) / rig.spine.length); });
    const head = turned(frame.head), upper = new Vector3();
    seat(centre, feet);
    for (const link of rig.spine) setWorld(link, link.turn);
    if (rig.neck && rig.head) {
      setWorld(rig.neck, chest.clone().slerp(head, .5));
      setWorld(rig.head, head);
    }
    pelvis.updateWorldMatrix(false, true);
    for (const side of sides) swingArm(side, chest, frame.arms[side]);
    // Everything above the hips travels with them. Move them until the whole
    // body balances where it should.
    upperMass(upper).addScaledVector(centre, -upperShare);
    for (let round = 0; round < 12; round++) {
      const mass = legMass(feet, upper.clone().addScaledVector(centre, upperShare)), miss = aim.clone().sub(mass);
      miss.y = frame.high === undefined ? 0 : frame.high - mass.y;
      centre.add(miss);
      feet = settle();
      if (frame.high !== undefined && !feet.left.free | !feet.right.free) {
        // Legs that would have to stretch hold the body back.
        const top = reachable(feet, centre, 2);
        if (centre.y > top) { centre.y = top; feet = standFeet(frame, centre); }
      }
      if (miss.lengthSq() < 1e-12) break;
    }
    seat(centre, feet);
    pelvis.updateWorldMatrix(false, true);
    const arms = {};
    for (const side of sides) arms[side] = placeArm(side, chest, frame.arms[side], frame.goals?.[side]?.(feet));
    const mass = legMass(feet, upper.clone().addScaledVector(centre, upperShare));
    for (const side of sides) shapeHand(side, frame.fingers?.[side]);
    return { centre, feet, arms, mass, chest };
  }

  // The arm as its curve holds it, from the shoulder down.
  function swingArm(side, chest, spec) {
    const arm = rig[side], k = sign(side), turn = k > 0 ? spec.turn : mirrored(spec.turn), frame = chest.clone().multiply(turn);
    carryArm(skeleton, side, arm.arm, frame);
    arm.arm.b.updateWorldMatrix(true, false);
    frame.multiply(rotation(X, -spec.flex));
    setWorld(arm.forearm, frame);
    arm.forearm.b.updateWorldMatrix(false, true);
    return frame;
  }
  // Out of the shoulder, clear of the body, with the hand turned as asked. Roll
  // counts from the thumb up in a forearm held forward, positive to the palm up.
  function placeArm(side, chest, spec, goal) {
    const arm = rig[side], k = sign(side), frame = swingArm(side, chest, spec);
    const elbow = point(arm.forearm.b), wrist = point(arm.hand.b), along = new Vector3(0, -1, 0).applyQuaternion(frame);
    const inward = new Vector3(-k, 0, 0).applyQuaternion(frame), normal = inward.applyAxisAngle(along, -k * spec.roll * degree);
    const across = along.clone().cross(normal), fingers = along.clone();
    fingers.applyAxisAngle(across, spec.wrist * degree);
    normal.applyAxisAngle(across, spec.wrist * degree);
    fingers.applyAxisAngle(normal, k * spec.aside * degree);
    const target = { position: wrist, palmNormal: normal, fingerDir: fingers, elbowPole: elbow, elbowFixed: true, shoulder: spec.shrug ? { lift: spec.shrug } : undefined };
    if (goal?.weight > 0) {
      const w = Math.min(1, goal.weight), far = goal.position.clone().sub(wrist);
      target.position = wrist.clone().addScaledVector(far, w);
      if (goal.palm) target.palmNormal = normal.clone().lerp(goal.palm, w).normalize();
      if (goal.fingers) target.fingerDir = fingers.clone().lerp(goal.fingers, w).normalize();
      if (goal.pole) target.elbowPole = elbow.clone().lerp(goal.pole, w);
      else target.elbowPole = elbow.clone().addScaledVector(far, .45 * w);
    }
    const joint = point(arm.arm.b);
    let solved = solveHandChain(skeleton, side, target, { spine: false });
    // A shoulder that comes up takes a free arm along.
    if (spec.shrug && !(goal?.weight > 0)) {
      const up = point(arm.arm.b).sub(joint);
      target.position.add(up);
      target.elbowPole.add(up);
      solved = solveHandChain(skeleton, side, target, { spine: false });
    }
    // A wrist at its limit holds the hand at another angle. What it holds still
    // has to be in the right place.
    if (goal?.spot && goal.weight > .5) for (let round = 0; round < 4; round++) {
      const miss = goal.at.clone().sub(goal.spot.clone().applyMatrix4(arm.hand.b.matrixWorld));
      // An arm at full stretch gets no further, so the correction fades out there.
      const share = (2 * goal.weight - 1) * (1 - smooth(solved.positionError / .008));
      if (miss.lengthSq() < 1e-8 || !share) break;
      target.position.addScaledVector(miss, share);
      solved = solveHandChain(skeleton, side, target, { spine: false });
    }
    return solved;
  }
  // `fingers` mixes shapes of the hand: { rest, open, flat, hold } as shares.
  function shapeHand(side, shares) {
    const { model, shapes } = hands[side];
    let sum = 0;
    const values = new Float64Array(shapes.rest.length);
    for (const [name, share] of Object.entries(shares ?? { rest: 1 })) if (share > 0) {
      sum += share;
      shapes[name].forEach((v, i) => { values[i] += share * v; });
    }
    model.apply(sum ? values.map(v => v / sum) : shapes.rest);
  }
  // Where the wrist goes so that `spot` in the frame of the hand comes to `at`.
  const wristFor = (side, spot, at, palm, fingers) => {
    const { model, bone } = hands[side], { along, normal, radial } = model.palm, f = fingers.clone().normalize(), n = palm.clone().projectOnPlane(f).normalize();
    const turn = basis(f, n, f.clone().cross(n)).multiply(basis(along, normal, along.clone().cross(normal)).invert());
    return { position: at.clone().sub(spot.clone().multiplyScalar(bone.getWorldScale(new Vector3()).x).applyQuaternion(turn)), palm: n, fingers: f, spot, at };
  };
  const finishPose = gaze => {
    dress(human);
    if (gaze) human.updateOptics?.({ gaze: { headWeight: 0, ...gaze } });
  };
  return { human, rig, L, g, ground, origin, facing, yaw, local, plant, placeOf, hands, pose, wristFor, measureHanging, finish: finishPose,
    point: name => point(skeleton.getBoneByName(name)) };
}

// Hands ready to catch: spread and slightly cupped. And laid flat on something.
const OPEN = { thumb: { abduct: 6, flex: -16, roll: 14, mcp: 2, ip: 6 }, index: { mcp: 12, pip: 18, dip: 8, spread: 12 }, middle: { mcp: 14, pip: 20, dip: 9, spread: 2 },
  ring: { mcp: 16, pip: 21, dip: 10, spread: -8, cup: 3 }, pinky: { mcp: 17, pip: 22, dip: 11, spread: -18, cup: 6 } };
const FLAT = { thumb: { abduct: -12, flex: -8, roll: 4, mcp: 0, ip: 6 }, index: { mcp: 6, pip: 8, dip: 4, spread: 4 }, middle: { mcp: 7, pip: 9, dip: 4, spread: 0 },
  ring: { mcp: 8, pip: 10, dip: 5, spread: -4 }, pinky: { mcp: 9, pip: 12, dip: 5, spread: -9 } };

// Fingers laid round something as thick as a foot.
const HOOK = { thumb: { abduct: 2, flex: 0, mcp: 14, ip: 14 }, index: { mcp: 34, pip: 42, dip: 18, spread: 3 }, middle: { mcp: 38, pip: 44, dip: 20, spread: 0 },
  ring: { mcp: 42, pip: 44, dip: 20, spread: -3 }, pinky: { mcp: 46, pip: 42, dip: 18, spread: -6 } };

// Close a hand round a ball and return the middle of the ball in the frame of
// the hand joint. The fingers settle on the skin of this very hand.
export function holdBall(body, side, radius, { far = 1, name = 'hold', loose = 0 } = {}) {
  const { human, hands } = body, { model, shapes, bone } = hands[side], { skeleton } = human;
  const scale = bone.getWorldScale(new Vector3()).x, r = radius / scale, { along, normal, radial } = model.palm, size = model.bind.middle_01.p.length();
  const skin = model.complete && handSkin(skeleton, side);
  const before = model.measure();
  // A ball that one hand can't close round lies along open fingers.
  if (radius > .06) model.apply(shapes.open);
  else solveFingerGrasp(skeleton, side, { type: 'cylinder', radius: radius * 1.12 });
  const wish = model.measure();
  model.apply(before);
  const centre = along.clone().multiplyScalar(size * far).addScaledVector(normal, r + .3 * size * .32);
  if (skin?.members?.every(list => list.length)) {
    // Bring the ball up to the palm: the flesh at the root of the fingers.
    poseSkin(skin, wish);
    const pad = patchPoint(skin, patch(skin, 'middle.proximal.pad'));
    centre.copy(pad).addScaledVector(normal, r - .001).addScaledVector(along, (far - 1) * size).addScaledVector(radial, .04 * size);
    const from = new Vector3(), values = Float64Array.from(anglesOf(model, { index: { spread: 9 }, middle: { spread: 1 }, ring: { spread: -7 }, pinky: { spread: -13 } }, wish));
    for (const i of model.angles.keys()) values[i] = mix(values[i], shapes.open[i], .25);
    const wishes = values.slice(), distance = (P, i) => {
      from.set(P[i], P[i + 1], P[i + 2]).sub(centre);
      const d = from.length() || 1e-9;
      return { gap: d - r, normal: from.divideScalar(d).toArray() };
    };
    relax(skin, values, wishes, [], { steps: 40, stride: .08, loose: 1.5, object: { distance, held: [0, 1, 2, 3, 4], round: true } });
    shapes[name] = values;
  } else shapes[name] = wish;
  if (loose) shapes[name + '_loose'] = shapes[name].map((v, i) => mix(v, shapes.open[i], loose));
  return centre;
}

// The whole frame seen in a mirror, for people who lead with the left.
const flip = ([a, b, c]) => [-a, b, -c], swap = pair => pair && { left: pair.right, right: pair.left };
export function mirrorFrame({ pelvis, chest, head, mass: [x, z], feet, arms, goals, fingers, ...rest }) {
  return { ...rest, pelvis: flip(pelvis), chest: flip(chest), head: flip(head), mass: [-x, z], feet: swap(feet), arms: swap(arms), goals: swap(goals), fingers: swap(fingers) };
}

export const ballAt = (body, side, centre) => centre.clone().applyMatrix4(body.hands[side].bone.matrixWorld);
