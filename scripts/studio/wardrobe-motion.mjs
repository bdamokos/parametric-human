// Studio film. World units are metres, joint angles degrees and root yaw radians.
// The camera follows the track, not the pelvis, so the viewer sees the weight shift.
import { MathUtils, Quaternion, Vector3 } from 'three';
import { createHelperDriver } from 'parametric-human';
import { createGarmentMotion, solveFingerGrasp, solveTwoHandTargets } from 'parametric-human/solvers';

const { sin, cos, PI, hypot, atan2, acos, min, max } = Math;
const { DEG2RAD: rad, lerp, smoothstep: ease, clamp } = MathUtils;
const sides = [['l', 1], ['r', -1]];
const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0);
const turn = (axis, degrees) => new Quaternion().setFromAxisAngle(axis, degrees * rad);
const at = joint => joint.getWorldPosition(new Vector3());
const around = (x, z, yaw) => new Vector3(x, 0, z).applyAxisAngle(Y, yaw * rad);
const bell = (t, peak, width) => Math.exp(-(((t - peak) / width) ** 2));

export const fps = 30;
export const takes = [
  { id: 'K', outfit: 'a_line_skirt', family: 'female', frames: 120, samples: [5, 28, 44, 58, 76, 84, 89, 92, 102, 119] },
  { id: 'C', family: 'female', frames: 156, samples: [14, 63, 96, 129, 151] },
  { id: 'B', family: 'male', frames: 114, samples: [18, 54, 89] },
  { id: 'S', outfit: 'B', family: 'male', frames: 162, samples: [0, 39, 68, 87, 108, 132, 161] },
];

// Fit the arc of each shoe from its actual sole. Rock around the rear patch
// on landing and the ball on departure, then interpolate *between* patches.
function measure(figure) {
  const b = figure.bones, hips = at(b.thigh_l).lerp(at(b.thigh_r), .5);
  const a = at(b.thigh_l).distanceTo(at(b.calf_l)), c = at(b.calf_l).distanceTo(at(b.foot_l));
  const shoe = figure.lod[0].find(m => m.material.name === 'Garment_feet');
  const sole = [], p = new Vector3(), ankle = at(b.foot_l);
  for (const i of new Set(shoe.geometry.index.array)) {
    shoe.getVertexPosition(i, p).applyMatrix4(shoe.matrixWorld);
    if (p.x > 0 && p.y < ankle.y - .04) sole.push(p.clone().sub(ankle));
  }
  const height = -Math.min(...sole.map(v => v.y));
  function roll(pitch) {
    const s = sin(rad * pitch), c = cos(rad * pitch);
    let y = 0;
    for (const v of sole) y = max(y, s * v.z - c * v.y);
    return { y, z: (pitch < 0 ? -.055 : .17) * (1 - c) + height * s };
  }
  return { a, c, length: a + c, width: at(b.thigh_l).x, hips, height, roll,
    rotation: sides.map(([s]) => b['foot_' + s].getWorldQuaternion(new Quaternion())) };
}

// A footprint remains in the same world location through the entire support
// interval. The pelvis turns under the counter-rotating shoulders. Gaze leads.
function walk(rig, t, id) {
  const skirt = id === 'K', wrap = id === 'C';
  const step = skirt ? .47 : wrap ? .58 : .535, stride = skirt ? .48 : wrap ? .442 : .508;
  // The last step closes beside the planted boot. Let the body settle
  // over both feet while the free hem continues under its own inertia.
  const phase = skirt ? min(t / step, 6.4) : t / step, cycle = PI * phase;
  const pace = skirt ? 1 - ease(phase, 4.65, 6.36) : 1;
  const heading = u => skirt ? 63 - 86 * ease(u, .52, 2.71)
    : wrap ? 51 - 79 * ease(u, 1.05, 3.74) + 35 * ease(u, 3.97, 5.34)
    : -34 + 47 * ease(u, -.2, 2.95);
  // Integrate the centre line in small steps. Shorten the stride through
  // the sharpest part of the second turn before accelerating out again.
  function path(u) {
    const p = new Vector3();
    const n = Math.ceil(Math.abs(u) * 50);
    for (let i = 0; i < n; i++) {
      const time = u * (i + .5) / n * step;
      const length = skirt ? stride * (1 - ease(time / step, 4.8, 6.28))
        : wrap ? stride - .040 * bell(time, 4, .72) : stride;
      p.add(around(0, u / n * length, heading(time)));
    }
    return p;
  }
  const wave = pace * cos(cycle), yaw = heading(t + .06) - wave * 4.7;
  const track = path(phase);
  const root = track.clone().add(around(.033 * pace * sin(cycle), .016, heading(t)));
  const feet = sides.map(([, sign]) => {
    // At phase zero the left foot lands in front. Support lasts 60% of a stride.
    const u = phase + (sign < 0 ? 1 : 0) + .10;
    const age = u - 2 * Math.floor(u / 2), contact = phase - age + .1;
    function plant(q) {
      const yaw = heading((q + .5) * step);
      return { position: path(q + .5).add(around(.083 * sign, 0, yaw)), yaw: yaw + 6 * sign };
    }
    const start = plant(contact), end = plant(contact + 2);
    const last = skirt && contact > 4.5;
    const v = last ? 0 : clamp((age - 1.20) / .80, 0, 1);
    const pitch = -10 * (1 - ease(age, 0, .23)) + (last ? 0 : 19) * ease(age, .78, 1.2)
      - 7 * ease(v, .1, .49) - 22 * ease(v, .49, .91);
    const { y, z } = rig.roll(pitch);
    const f = ease(v, 0, 1);
    const footYaw = lerp(start.yaw, end.yaw, f);
    const position = start.position.lerp(end.position, f).add(around(sign * .022 * sin(v * PI) ** 2, z, footYaw));
    position.y = y + (.048 + .022 * (1 - v)) * sin(v * PI) ** 2;
    return { position, pitch, yaw: footYaw };
  });
  const chest = heading(t + .13) + 4.4 * wave;
  const joints = {
    spine: { twist: chest - yaw, lean: 3 + .8 * pace * cos(2 * cycle), side: 1.7 * pace * sin(cycle) },
    head: { yaw: heading(t + .47) - chest + (wrap ? -4 : 4), pitch: -2 - .55 * sin(2 * cycle), tilt: -1.6 },
  };
  for (const [s, sign] of sides) {
    const swing = -sign * pace * cos(cycle - .25);
    // The hand clears the hip at mid-swing and returns towards the
    // body as the arm swings past it. Keep the wrist nearly straight.
    const clearance = skirt ? 12 + 2.5 * pace : wrap ? 14.8 : 11.5;
    const abduct = clearance + 1.25 * swing - (wrap || skirt ? 4.9 : 3.2) * swing ** 2;
    joints['shoulder_' + s] = { abduct, raise: -7 + 15 * swing };
    joints['elbow_' + s] = { flex: 19 + 8 * swing + sign * 2.5 };
    joints['wrist_' + s] = { abduct: -5, flex: -5 + 2 * swing, twist: 37 };
  }
  root.y = rig.height + rig.length * (.993 - .038 * wave ** 2);
  return { root, yaw, joints, feet, track, eyes: { pitch: 2, yaw: heading(t + .65) - heading(t + .47) } };
}

function sit(rig, t) {
  // Move the chest forward over the feet before lifting the hips. Reverse
  // the timing on descent, taking the load on the seat before leaning back.
  const down = ease(t, .42, 2.03) - ease(t, 3.18, 4.91);
  const reach = bell(t, 1.27, .61) + bell(t, 3.7, .64);
  const lean = 2 + 6 * down + 28 * reach;
  const root = new Vector3(.009 * sin(2.4 * t), rig.height + lerp(.993 * rig.length, rig.c + .035, down),
    .012 - .363 * down + .064 * reach);
  const joints = {
    spine: { lean, side: 1.2 * sin(2.1 * t), twist: 3.2 * cos(1.7 * t) },
    head: { yaw: -8 - 7 * ease(t, .35, 1.4) + 22 * ease(t, 1.75, 2.93) - 13 * ease(t, 3.15, 4.85), pitch: -lean * .66 + 5 * bell(t, .61, .46), tilt: 1.2 },
  };
  const feet = sides.map(([s, sign]) => {
    const abduct = 8.5 + 6 * down + 2 * reach + sign * joints.spine.side;
    joints['shoulder_' + s] = { abduct, raise: -7 + 38 * reach + 9 * down + sign * 2 };
    joints['elbow_' + s] = { flex: 13 + 45 * down + 21 * reach - sign * 3 };
    joints['wrist_' + s] = { abduct: -10, flex: -6, twist: 32 - 11 * reach };
    return { position: new Vector3(sign * .119, rig.height, sign * .025), yaw: sign * 9, pitch: 0 };
  });
  return { root, yaw: 0, joints, feet, eyes: { yaw: 2, pitch: reach * 4 }, down };
}

// Solve both two-link legs backwards from their world-space ankle targets.
// In the pose bridge the frontal-plane rotation precedes the hip flexion.
function legs(rig, { root, joints, feet, yaw }) {
  const { a, c, width } = rig;
  const offsets = feet.map(({ position }, i) => position.clone().sub(root)
    .applyAxisAngle(Y, -yaw * rad).sub(new Vector3(sides[i][1] * width, 0, 0)));
  for (const [i, p] of offsets.entries()) {
    const limit = feet[i].position.y + Math.sqrt((a + c - .0015) ** 2 - p.x ** 2 - p.z ** 2);
    const h = max(0, .012 - Math.abs(root.y - limit));
    root.y = min(root.y, limit) - h * h / .048;
  }
  for (const [i, [s, sign]] of sides.entries()) {
    const { x, z } = offsets[i], y = root.y - feet[i].position.y, d = hypot(x, y, z);
    const raise = (atan2(z, hypot(x, y)) + acos(clamp((d * d + a * a - c * c) / (2 * a * d), -1, 1))) / rad;
    const flex = acos(clamp((d * d - a * a - c * c) / (2 * a * c), -1, 1)) / rad;
    joints['hip_' + s] = { raise, abduct: sign * atan2(x, y) / rad };
    joints['knee_' + s] = { flex };
    joints['ankle_' + s] = { flex: raise - flex + feet[i].pitch };
  }
}

function camera(id, t, state) {
  const { track, down } = state;
  // Aim in track coordinates. Keep the floor, sweep and key centred on the
  // translating track; the actor's travel in world space drives the simulation.
  if (id === 'K') return { shot: 7, az: -3, el: 4, height: 1.42, centre: [.25 - .32 * ease(t, 0, 2.8), .59, 0], track };
  if (id === 'C') return t < 3
    ? { shot: 0, az: -8, el: 4, height: 2.06, centre: [.40 - .51 * ease(t, 0, 3), .90, 0], track }
    : { shot: 1, az: 11, el: 6, height: .90, centre: [0, .75, .065], track };
  if (id === 'B') return t < 1.8
    ? { shot: 2, az: 24, el: 4, height: 2.02, centre: [.15, .90, 0], track }
    : { shot: 3, az: 18, el: 4, height: .54, centre: [.025, 1.307, .125], track };
  return t >= 2.4 && t < 3.9
    ? { shot: 5, az: -61, el: 8, height: 1.17, centre: [0, .489 + .016 * (1 - down), -.042] }
    : { shot: t < 2.4 ? 4 : 6, az: -53, el: 5, height: 2.03 - .25 * down, centre: [0, .89 - .185 * down, -.116] };
}

// Ease both hands onto the sloping lap, then release them before standing.
// Interpolate arm rotations rather than wrist positions, preserving bone lengths.
function lap({ skeleton, bones }, t) {
  const rest = ease(t, 1.26, 2.19) - ease(t, 3.08, 4.03);
  if (!rest) return 0;
  const joints = sides.flatMap(([s]) =>
    ['clavicle', 'scapula', 'upperarm', 'lowerarm', 'hand'].map(name => bones[name + '_' + s]));
  const before = joints.map(b => b.quaternion.clone());
  const targets = sides.map(([s, sign]) => {
    const knee = at(bones['calf_' + s]);
    return {
      position: knee.add(new Vector3(sign * .048, .146 - sign * .001 + .093 * sin(PI * rest), -.122)),
      fingerDir: new Vector3(-sign * .24, -.09, 1),
      palmNormal: new Vector3(-sign * .2, -1, 0),
      elbowPole: new Vector3(sign * .38, .77, -.36),
    };
  });
  solveTwoHandTargets(skeleton, ...targets, { spine: false });
  joints.forEach((b, i) => b.quaternion.slerp(before[i], 1 - rest));
  return rest;
}

export function choreography(figure, id) {
  const motion = createGarmentMotion(figure);
  const driveHelpers = createHelperDriver(figure);
  figure.setPose({});
  motion.step(1 / 60);
  const rig = measure(figure);
  motion.reset();
  return tick => {
    const t = tick / 60, state = id === 'S' ? sit(rig, t) : walk(rig, t, id);
    legs(rig, state);
    const { root, yaw, joints, eyes, feet } = state;
    const blink = [.88, 2.71, 4.63].reduce((v, u) => v + bell(t, u, .052), 0);
    figure.setPose({ root: { x: root.x, y: root.y - rig.hips.y, z: root.z, yaw: yaw * rad }, joints, eyes,
      morphs: { blink, expr_smile_duchenne: .36 + .11 * sin(t * 2) } });
    // The ankle control exposes flexion only. Lock the other axes to the
    // support frame on the actual rig, including when pivoting on a heel.
    for (const [i, [s]] of sides.entries()) {
      const bone = figure.bones['foot_' + s], foot = feet[i];
      bone.quaternion.copy(bone.parent.getWorldQuaternion(new Quaternion()).invert())
        .multiply(turn(Y, foot.yaw)).multiply(turn(X, foot.pitch)).multiply(rig.rotation[i]);
    }
    const rest = id === 'S' ? lap(figure, t) : 0;
    // The lap solve blends the upper arms after the pose bridge has
    // driven their helper bones. Match the sleeves to the blended pose.
    if (rest) driveHelpers();
    for (const [s, sign] of sides) {
      const amount = .965 + sign * .034 * sin(t * 3.3);
      solveFingerGrasp(figure.skeleton, s, { type: 'relaxed', amount: lerp(amount, .83, rest) });
    }
    figure.root.updateMatrixWorld(true);
    motion.step(1 / 60);
    return camera(id, t, state);
  };
}
