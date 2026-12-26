// People who lie down: on the back, the front or a side, curled up, in the
// recovery position, or leaning on a raised backrest. The figure starts from
// the joints of that way and then settles until trunk, head, arms and legs
// rest on the mattress, on the pillow or on each other: least squares over the
// joint angles, against the figure's own skin and clothes. Metres, degrees.
// Sources: docs/lying.md.
import { Vector3 } from 'three';
import { sampleBreathing } from './breathing.mjs';
import { eachWornPoint, gapBetween, lyingDouble } from './lying-body.mjs';
import { dentField } from './lying-dent.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { LYING_ARMS, describeLying } from './lying-ways.mjs';
import { sampleMotorNoise } from './motor-variability.mjs';
import { checkObjectOptions } from './object-options.mjs';
import { createArmReader } from './standing-hands.mjs';
import { createTouch } from './touch.mjs';

const DEG = Math.PI / 180, clamp = (x, low, high) => Math.min(high, Math.max(low, x));
export const LYING_WAYS = Object.freeze(Object.keys(LYING_ARMS));
const SIDED = ['lateral', 'curled', 'recovery', 'prone'];
// How deep each part sinks, as a share of what the mattress gives under the pelvis.
const SINK = { pelvis: 1, chest: .75, shoulder: .85, neck: .3, head: .5, upperarm: .4, forearm: .25, hand: .12, fingers: .1, thigh: .6, calf: .35, foot: .28 };
// How much of its height a pillow gives under a head.
const GIVE = .4;
// How readily each control leaves its starting angle, and how far it may go.
const LOOSE = {
  pelvis: { lean: [3, -20, 20], twist: [2, -8, 8], side: [2, -8, 8] },
  spine: { lean: [4, -14, 45], twist: [3, -14, 14], side: [3, -10, 10] },
  head: { pitch: [6, -35, 35], yaw: [5, -80, 80], tilt: [4, -28, 28] },
  clavicle: { lift: [4, -8, 14], protract: [5, -12, 20] },
  shoulder: { raise: [14, -28, 130], abduct: [12, -38, 125], twist: [16, -80, 95] },
  // A sleeping arm never locks its elbow.
  elbow: { flex: [14, 14, 138] },
  // The wrist control also carries forearm pronation.
  wrist: { flex: [15, -58, 64], abduct: [8, -23, 28], twist: [35, -145, 145] },
  hip: { raise: [7, -10, 112], abduct: [6, -34, 48], twist: [7, -28, 62] },
  knee: { flex: [8, 1, 118] },
  ankle: { flex: [7, -5, 58], invert: [5, -12, 22] },
};
const kindOf = joint => joint.replace(/_[lr]$/, ''), other = s => s === 'l' ? 'r' : 'l';

function read(options) {
  checkObjectOptions(options, ['way', 'side', 'seed', 'surface', 'softness', 'pillow', 'backrest', 'arms', 'knees', 'eyesClosed', 'root']);
  const { way = 'supine', side = 'left', seed = 0, surface = 0, softness = .05, pillow, backrest, arms, knees = false, eyesClosed = true, root = {} } = options;
  if (!Object.hasOwn(LYING_ARMS, way)) throw new RangeError(`Unknown way ${way}. Expected ${LYING_WAYS.join(', ')}`);
  if (side !== 'left' && side !== 'right') throw new RangeError('Expected side left or right');
  if (options.side != null && !SIDED.includes(way)) throw new RangeError(`Leave out side for ${way}. Only ${SIDED.join(', ')} have one`);
  if (!Number.isFinite(surface)) throw new TypeError('Expected surface as a height in metres');
  if (typeof softness !== 'number' || !(softness >= 0 && softness <= .12)) throw new RangeError('Expected softness from 0 to 0.12 m');
  if (arms != null && !Object.hasOwn(LYING_ARMS[way], arms)) throw new RangeError(`Unknown arms ${arms} for ${way}. Expected ${Object.keys(LYING_ARMS[way]).join(', ')}`);
  if (typeof knees !== 'boolean' || typeof eyesClosed !== 'boolean') throw new TypeError('Expected knees and eyesClosed to be booleans');
  if (knees && way !== 'supine' && way !== 'reclined') throw new RangeError('Only supine and reclined take knees: true');
  if (pillow != null && pillow !== false) {
    checkObjectOptions(pillow, ['height', 'length', 'width']);
    for (const [name, low, high] of [['height', .02, .25], ['length', .2, .9], ['width', .2, 2]]) if (pillow[name] !== undefined && (typeof pillow[name] !== 'number' || !(pillow[name] >= low && pillow[name] <= high))) throw new RangeError(`Expected a pillow ${name} from ${low} to ${high} m`);
  }
  if (backrest != null) {
    if (way !== 'reclined') throw new RangeError('Only reclined has a backrest');
    checkObjectOptions(backrest, ['angle']);
  }
  const angle = way === 'reclined' ? backrest?.angle ?? 45 : 0;
  if (way === 'reclined' && (typeof angle !== 'number' || !(angle >= 15 && angle <= 70))) throw new RangeError('Expected a backrest angle from 15 to 70 degrees');
  checkObjectOptions(root, ['x', 'z', 'yaw']);
  for (const name in root) if (!Number.isFinite(root[name])) throw new TypeError('Expected a finite root.' + name);
  return { way, side, seed, surface, softness, pillow, angle, arms, knees, eyesClosed, root: { x: 0, z: 0, yaw: 0, ...root } };
}

// Damped least squares over `x`. `residuals(x)` always returns the same length.
function settle(residuals, x, { steps, low, high, passes = 24 }) {
  let r = residuals(x), cost = r.reduce((s, v) => s + v * v, 0), damp = 1e-2;
  const n = x.length, m = r.length;
  for (let pass = 0; pass < passes; pass++) {
    const J = [];
    for (let i = 0; i < n; i++) {
      const y = x.slice(), h = x[i] + steps[i] > high[i] ? -steps[i] : steps[i];
      y[i] += h;
      const q = residuals(y);
      J.push(Float64Array.from(q, (v, k) => (v - r[k]) / h));
    }
    const A = J.map(a => J.map(b => { let s = 0; for (let k = 0; k < m; k++) s += a[k] * b[k]; return s; })), g = J.map(a => { let s = 0; for (let k = 0; k < m; k++) s -= a[k] * r[k]; return s; });
    let better = 0;
    for (let tries = 0; tries < 6 && !better; tries++) {
      const d = solve(A.map((row, i) => row.map((v, j) => v + (i === j ? damp * v + 1e-9 : 0))), g);
      const y = x.map((v, i) => clamp(v + clamp(d[i], -24 * steps[i], 24 * steps[i]), low[i], high[i])), q = residuals(y), c = q.reduce((s, v) => s + v * v, 0);
      if (c < cost) { better = (cost - c) / cost; x = y; r = q; cost = c; damp = Math.max(1e-5, damp / 4); } else damp *= 6;
    }
    if (better < 2e-3) break;
  }
  return x;
}
function solve(A, b) {
  const n = b.length, x = b.slice();
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k;
    [A[i], A[p]] = [A[p], A[i]]; [x[i], x[p]] = [x[p], x[i]];
    for (let k = i + 1; k < n; k++) { const f = A[k][i] / A[i][i]; if (f) { for (let j = i; j < n; j++) A[k][j] -= f * A[i][j]; x[k] -= f * x[i]; } }
  }
  for (let i = n - 1; i >= 0; i--) { for (let j = i + 1; j < n; j++) x[i] -= A[i][j] * x[j]; x[i] /= A[i][i]; }
  return x;
}

// Mattress, backrest and pillow around a figure whose hips are over the origin
// and whose head points to -z. Heights count from the untouched mattress.
function bed({ angle }) {
  const s = Math.sin(angle * DEG), c = Math.cos(angle * DEG), t = s / c;
  const it = {
    // Where the backrest starts to rise, and the pillow { x, z, height, length, width }.
    hinge: 0, pillow: null,
    // Distance to the mattress or the backrest, whichever is nearer.
    mattress: (x, y, z) => angle ? Math.min(y, c * y + s * (z - it.hinge)) : y,
    // How thick the untouched pillow is there.
    loft(x, z) {
      const p = it.pillow;
      if (!p) return 0;
      const u = 2 * (x - p.x) / p.width, v = 2 * (z - p.z) / (p.length * c);
      return p.height * Math.max(0, 1 - u ** 4 - v ** 4) ** 1.5;
    },
    top: z => angle ? Math.max(0, (it.hinge - z) * t) : 0,
    cos: c, sin: s,
  };
  return it;
}

function bedSurface(ground, each, bounds) {
  const under = dentField(add => each((x, y, z) => {
    const depth = ground.top(z) - y;
    if (depth > 0) add(x, z, depth);
  }), bounds);
  const pillow = ground.pillow ? dentField(add => each((x, y, z, pillowed) => {
    if (!pillowed) return;
    const loft = ground.loft(x, z) / ground.cos, depth = ground.top(z) + loft - y;
    if (loft && depth > 0) add(x, z, Math.min(depth + .004, loft));
  }), bounds) : () => 0;
  const mattress = (x, z) => ground.top(z) - under(x, z);
  const pressed = (x, z) => {
    const base = mattress(x, z), loft = ground.loft(x, z) / ground.cos;
    return base + Math.max(.12 * loft, loft - pillow(x, z));
  };
  return { mattress, pressed };
}

// Measure the same worn surface for arm fitting and for the returned bedding.
const onPillow = part => /^(head|forearm|hand|fingers)/.test(part);
function measureBed(human, ground, local) {
  const points = [], support = {}, box = [Infinity, Infinity, -Infinity, -Infinity];
  eachWornPoint(human, (part, X, Y, Z) => {
    const [x, y, z] = local(X, Y, Z), m = ground.mattress(x, y, z), pillowed = onPillow(part);
    const loft = ground.loft(x, z), gap = m - (pillowed ? loft : 0);
    if (!(gap >= support[part])) support[part] = gap;
    if (m < loft + .01) {
      points.push(x, y, z, pillowed);
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], z);
      box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], z);
    }
  });
  const each = visit => { for (let i = 0; i < points.length; i += 4) visit(points[i], points[i + 1], points[i + 2], points[i + 3]); };
  return { ...bedSurface(ground, each, box), support };
}

// `way` is one of LYING_WAYS. `side` is the one someone lies on, or for `prone`
// the one the face looks to. `surface` is the height of the mattress and
// `softness` how far it gives under the pelvis, 0 for a floor. `root` places the
// hips; without a yaw the head points to -z. Poses the figure, and returns
//   pose            the entry for setPose
//   evaluate(t)     { pose, breath }: the same, breathing slowly
//   pressed(x, z)   height of the top of the bed there: mattress, backrest, pillow
//   mattress(x, z)  the same without the pillow
//   pillow          { x, z, yaw, height, length, width, angle } or false
//   support         { part: gap to what the part rests on } in metres
export function planLying(human, options = {}) {
  const o = read(options), { way, side, softness, angle, surface, root } = o;
  const onSide = ['lateral', 'curled', 'recovery'].includes(way);
  const noise = channel => sampleMotorNoise(0, { seed: 'lie ' + o.seed, channel }).value, chance = channel => .5 + .5 * Math.tanh(.83 * noise(channel));
  let channel = 20;
  const v = spread => spread * clamp(noise(channel++), -1.6, 1.6);
  const usual = LYING_ARMS[way];
  let left = chance(1) * Object.values(usual).reduce((p, q) => p + q, 0);
  const arms = o.arms ?? Object.keys(usual).find(name => (left -= usual[name]) < 0) ?? Object.keys(usual)[0];
  // On the back, `side` says which hand does what.
  const lead = SIDED.includes(way) ? side : chance(2) < .5 ? 'left' : 'right', a = lead[0], b = other(a);
  const plan = describeLying(way, { arms, side: lead, angle, knees: o.knees, v, toss: chance(3) });
  human.setPose({ surfaceY: 0 });
  human.root.updateMatrixWorld(true);
  const size = human.root.scale.x * human.nativeHeight / 1.68;
  let cheek, airway;
  if (way === 'recovery') {
    const touch = createTouch(human);
    cheek = touch.resolve(touch.anchor('cheek', a), a);
    airway = [['lips', .018 * size], ['nose', .008 * size]].map(([place, half]) => ({
      point: touch.resolve(touch.anchor(place, a), a).point, half,
    }));
  }
  const body = lyingDouble(human), ground = bed({ angle });
  // A pose counts its height from standing hips, the solver from the mattress.
  body.pose({});
  const standing = body.at('thigh_l').lerp(body.at('thigh_r'), .5).y;
  // The recovery pose uses a bare surface unless a pillow is specified.
  const wanted = o.pillow === false || o.pillow === undefined && way === 'recovery' ? false : { ...plan.pillow, ...o.pillow };
  const fits = wanted && plan.pillow.fits && o.pillow?.height === undefined;

  // What may move, with the angle it starts from.
  const names = [], start = [], loose = [], low = [], high = [], steps = [];
  const vary = (joint, control, from, [give, least, most], step = .4) => { names.push([joint, control]); start.push(clamp(from, least, most)); loose.push(give); low.push(least); high.push(most); steps.push(step); };
  vary('root', 'y', .1, [.3, -.3, .6], .002);
  vary('root', 'pitch', plan.root.pitch, [2.5, -110, 10]);
  vary('root', 'roll', plan.root.roll, [3, -200, 200]);
  if (fits) vary('pillow', 'height', plan.pillow.height * size, [.03, .05, .2], .002);
  const recoveryLimits = {
    head: { pitch: [4, -30, -10], tilt: [5, -29, 29], yaw: a === 'l' ? [4, -27, -12] : [4, 12, 27] },
    ['elbow_' + a]: { flex: [10, 65, 110] },
    pelvis: { lean: [3, -9, 9] },
    spine: { lean: [4, -8, 11] },
  };
  for (const [joint, controls] of Object.entries(plan.joints)) for (const [control, from] of Object.entries(controls)) {
    const limits = way === 'recovery' ? recoveryLimits[joint]?.[control] : null;
    const ankle = onSide && joint.startsWith('ankle_') && control === 'flex'
      ? joint.endsWith('_' + a) ? [5, 39, 51] : [5, 29, 42]
      : null;
    const [give, least, most] = limits ?? ankle ?? LOOSE[kindOf(joint)][control];
    // A pillow that fits keeps the neck in line with the spine.
    vary(joint, control, from, [joint === 'head' && control === 'tilt' && fits ? 2.5 : control === 'flex' || control === 'raise' ? give * (plan.firm ?? 1) : give, least, most]);
  }
  const curl = { l: clamp(noise(60), -1.5, 1.5), r: clamp(noise(61), -1.5, 1.5) };
  const where = (s, part) => plan.limbs[s].on.includes(part) && !plan.limbs[s].loose?.includes(part);
  const bodySupport = s => plan.limbs[s].bodyRest;
  for (const s of ['l', 'r']) vary('fingers', s, 0, [4, -8, 8]);
  let settlingArm = null, pressedUnderArm;
  const entryOf = x => {
    const joints = {}, at = {}, lift = {};
    names.forEach(([joint, control], i) => {
      if (joint === 'root' || joint === 'pillow') at[joint + '.' + control] = x[i];
      else if (joint === 'fingers') lift[control] = x[i];
      else (joints[joint] ??= {})[control] = x[i];
    });
    if (fits) ground.pillow.height = at['pillow.height'];
    return { root: { y: at['root.y'] - standing, pitch: at['root.pitch'], roll: at['root.roll'] }, joints, fingers: fingersOf(curl, lift) };
  };

  // Where the pillow lies: under the head, its near edge at the neck.
  const { clouds } = body;
  const layPillow = () => {
    const [x0, , z0, x1, , z1] = clouds.head.box;
    if (wanted) ground.pillow = { ...ground.pillow, x: (x0 + x1) / 2, z: (z0 + z1) / 2 - (plan.pillow.fits ? .042 : .02) };
    // The hips sit right at the foot of the backrest.
    if (angle) { let far = Infinity; const p = clouds.pelvis.points; for (let i = 0; i < p.length; i += 3) far = Math.min(far, p[i + 2] + p[i + 1] * ground.cos / ground.sin); ground.hinge = far + softness * .5; }
  };
  ground.pillow = wanted ? { x: 0, z: 0, height: wanted.height * (o.pillow?.height === undefined ? size : 1), length: wanted.length, width: wanted.width } : null;
  body.pose(entryOf(start));
  layPillow();

  const sink = part => softness * SINK[kindOf(part)];
  // Gap to the bed, with what the part presses in. Only head and arms lie on the pillow.
  function restGap(part, only) {
    const { points: p, count } = clouds[part], pillowed = ground.pillow && onPillow(part), deep = sink(part);
    let least = Infinity;
    for (let j = 0; j < (only?.length ?? count); j++) {
      const i = 3 * (only ? only[j] : j);
      const m = ground.mattress(p[i], p[i + 1], p[i + 2]);
      let g = m + deep;
      if (pillowed) { const loft = ground.loft(p[i], p[i + 2]); if (loft) g = Math.min(g, m - loft * (part === 'head' ? 1 - GIVE : .88)); }
      if (g < least) least = g;
    }
    return least;
  }
  function armGap(part, only) {
    const { points, count } = clouds[part];
    let least = Infinity;
    for (let j = 0; j < (only?.length ?? count); j++) {
      const i = 3 * (only ? only[j] : j);
      least = Math.min(least, points[i + 1] - pressedUnderArm(points[i], points[i + 2]));
    }
    return least;
  }
  // Which parts could run into which. Upper arm and thigh count from where
  // they leave the trunk.
  const ends = Object.fromEntries(['upperarm_l', 'upperarm_r', 'thigh_l', 'thigh_r'].map(part => [part, body.far(part, part, .15 * size)]));
  const pairs = [];
  for (const s of ['l', 'r']) {
    for (const part of ['forearm_', 'hand_', 'fingers_']) for (const on of ['pelvis', 'chest', 'head', 'neck', 'thigh_l', 'thigh_r', ...s === 'l' ? ['forearm_r', 'hand_r', 'fingers_r', 'upperarm_r'] : ['upperarm_l']]) pairs.push([part + s, on]);
    pairs.push(['upperarm_' + s, 'chest'], ['upperarm_' + s, 'head'], ['thigh_' + s, 'chest']);
  }
  for (const [p, q] of [['thigh', 'thigh'], ['calf', 'calf'], ['foot', 'foot'], ['calf', 'foot'], ['foot', 'calf'], ['calf', 'thigh'], ['thigh', 'calf'], ['foot', 'thigh'], ['thigh', 'foot']]) pairs.push([p + '_' + b, q + '_' + a]);
  const resting = new Set(plan.trunk), free = new Set();
  if (way === 'supine' || way === 'reclined') { resting.add('shoulder_l'); resting.add('shoulder_r'); }
  resting.add('head');
  for (const s of ['l', 'r']) {
    for (const part of plan.limbs[s].on) if (part !== 'fingers') resting.add(part + '_' + s);
    for (const part of plan.limbs[s].leg) resting.add(part + '_' + s);
    for (const part of [...plan.limbs[s].loose ?? [], 'thigh']) free.add(part + '_' + s);
  }
  if (way === 'recovery') free.add('head');
  const parts = Object.keys(clouds), bed_ = .002, skin = .003;
  const armContacts = Object.fromEntries(['l', 'r'].map(s => {
    const { heel, palm, ulnarHeel, ulnarPalm, elbow, forearm, cuff } = body.armBands(s), contacts = [];
    const frame = plan.limbs[s].aim?.frame;
    if (where(s, 'hand')) contacts.push(['hand_' + s, [...heel, ...ulnarHeel], 0], ['hand_' + s, [...palm, ...ulnarPalm], .004]);
    if (bodySupport(s)) contacts.push(['hand_' + s, [...heel, ...ulnarHeel, ...palm, ...ulnarPalm], 0]);
    if (where(s, 'forearm')) contacts.push(['forearm_' + s, forearm, .003]);
    if (plan.limbs[s].elbowRest) contacts.push(['forearm_' + s, elbow, .004]);
    if (frame === 'before') contacts.push(['forearm_' + s, cuff, .022]);
    if (frame === 'aidArm') contacts.push(['forearm_' + s, cuff, .003]);
    return [s, contacts.filter(([, indices]) => indices.length)];
  }));
  const upperThigh = 'thigh_' + b;
  const thighLength = body.at(upperThigh).distanceTo(body.at('calf_' + b));
  const knee = onSide ? body.far(upperThigh, upperThigh, .78 * thighLength) : null;

  const trunkFrame = () => {
    const hip = body.at('thigh_l').lerp(body.at('thigh_r'), .5), up = body.at('neck_01').sub(hip), leftward = body.at('upperarm_l').sub(body.at('upperarm_r'));
    const length = up.length(); up.normalize(); leftward.addScaledVector(up, -leftward.dot(up)).normalize();
    return { origin: hip, up, left: leftward, front: leftward.clone().cross(up), length };
  };
  // The heel rests on the belly while the fingers curve back towards it.
  function bellyAxes(s) {
    const { front, left, up } = trunkFrame();
    const across = left.multiplyScalar(s === 'l' ? -1 : 1).addScaledVector(up, .13).normalize();
    return {
      along: across.clone().addScaledVector(front, .32).normalize(),
      normal: front.negate().addScaledVector(across, .32).normalize(),
    };
  }
  // The head carries a measured patch of the lower cheek as it turns.
  const cheekCentre = () => cheek.point.clone().applyMatrix4(body.bones.head.matrixWorld);
  const cheekOut = () => cheek.normal.clone().transformDirection(body.bones.head.matrixWorld);
  const cheekPlace = () => {
    const behind = new Vector3(0, 0, -1).projectOnPlane(cheek.normal).normalize().transformDirection(body.bones.head.matrixWorld);
    return cheekCentre().addScaledVector(behind, .009 * size).addScaledVector(cheekOut(), .003 * size);
  };
  const backOf = s => body.at('hand_' + s).lerp(body.at('middle_01_' + s), .62).addScaledVector(body.palm(s).normal, -.011 * size);
  const cheekPalm = cheek && body.armBands(b).palm;
  function cheekReach() {
    const { points, normals } = clouds['hand_' + b], normal = body.palm(b).normal;
    const p = new Vector3(), anchor = cheekCentre();
    let nearest = Infinity;
    for (const i of cheekPalm) {
      if (p.fromArray(normals, 3 * i).dot(normal) < -.1) nearest = Math.min(nearest, p.fromArray(points, 3 * i).distanceToSquared(anchor));
    }
    return Number.isFinite(nearest) ? Math.sqrt(nearest) : backOf(b).distanceTo(anchor);
  }
  // Keep the full width of the mouth and nose clear of the supporting arm.
  function airwayGap() {
    const head = body.bones.head.matrixWorld;
    const across = new Vector3(1, 0, 0).transformDirection(head), delta = new Vector3();
    let least = Infinity;
    for (const { point, half } of airway) {
      const centre = point.clone().applyMatrix4(head);
      for (const part of ['hand_', 'fingers_', 'forearm_']) {
        const { points } = clouds[part + b];
        for (let i = 0; i < points.length; i += 3) {
          delta.fromArray(points, i).sub(centre);
          const x = clamp(delta.dot(across), -half, half);
          least = Math.min(least, delta.addScaledVector(across, -x).lengthSq());
        }
      }
    }
    return Math.sqrt(least);
  }
  const againstBody = (s, part, indices) => Math.min(...bodySupport(s).map(on => gapBetween(clouds[part], indices, clouds[on])));
  const contactGap = (s, part, indices) => bodySupport(s) && part.startsWith('hand') ? againstBody(s, part, indices) : armGap(part, indices);
  const pillowEdge = () => {
    const p = ground.pillow;
    const curled = way === 'curled';
    return new Vector3(p.x + (a === 'l' ? 1 : -1) * p.width * (curled ? .29 : .36), 0, p.z + (curled ? .18 : .30) * p.length);
  };
  const nearElbow = () => {
    const shoulder = body.at('upperarm_' + a);
    const length = shoulder.distanceTo(body.at('lowerarm_' + a));
    return shoulder.add(new Vector3((a === 'l' ? 1 : -1) * .97 * length, 0, .052 * size));
  };
  const lowerForearm = () => new Vector3(a === 'l' ? .32 : -.32, 0, -.95).normalize();
  function palmGoal(s) {
    const { palm: [[px, py, pz], give, frame], edge } = plan.limbs[s];
    const goal = frame === 'trunk' ? bellyAxes(s).normal : new Vector3(px * (s === 'l' ? 1 : -1), py, pz);
    if (ground.pillow && plan.limbs[s].aim?.frame === 'pillowEdge') {
      const centre = body.at('hand_' + s).lerp(body.at('middle_01_' + s), .55);
      const { x, z } = centre, d = .015;
      const height = settlingArm === s && pressedUnderArm || ((x, z) => ground.loft(x, z));
      const dx = (height(x + d, z) - height(x - d, z)) / (2 * d);
      const dz = (height(x, z + d) - height(x, z - d)) / (2 * d);
      const slope = settlingArm === s ? .22 : .4;
      goal.set(clamp(dx, -slope, slope), -1, clamp(dz, -slope, slope)).multiplyScalar(-py);
    }
    goal.normalize();
    if (plan.limbs[s].aim?.frame === 'cheek') goal.addScaledVector(cheekOut(), .45).normalize();
    if (edge) goal.addScaledVector(body.palm(s).radial.projectOnPlane(goal).normalize(), edge).normalize();
    const direct = way === 'supine' && plan.limbs[s].bodyRest || ['pillowEdge', 'aidArm'].includes(plan.limbs[s].aim?.frame);
    const reach = plan.limbs[s].aim?.frame;
    const soft = ['before', 'aidArm'].includes(reach) ? .045 : .08;
    return { goal, give: settlingArm === s && where(s, 'hand') ? soft : give * (direct ? .24 : .55) };
  }
  function aimed({ frame, at, loose: give }, s) {
    const hand = body.at('middle_01_' + s);
    if (frame === 'trunk') {
      const f = trunkFrame(), d = hand.sub(f.origin);
      return [(d.dot(f.left) - at[0] * size) / give, (d.dot(f.up) - at[1] * f.length) / give, 0];
    }
    if (frame === 'thigh') {
      const hip = body.at('thigh_' + s), along = body.at('calf_' + s).sub(hip).normalize(), d = hand.sub(hip);
      return [(d.dot(along) + at[1] * size) / give, 0, 0];
    }
    // On the mattress before the chest, this far above the shoulder.
    if (frame === 'before') return [(hand.sub(body.at('upperarm_' + s)).dot(trunkFrame().up) - at[1] * size) / give, 0, 0];
    if (frame === 'aidArm') {
      const expected = nearElbow(), elbow = body.at('lowerarm_' + s), forearm = body.at('hand_' + s).sub(elbow);
      const direction = lowerForearm().multiplyScalar(forearm.length());
      return [(elbow.x - expected.x) / (.30 * give), (elbow.z - expected.z) / (.30 * give),
        (forearm.x - direction.x) / (.35 * give), (forearm.z - direction.z) / (.45 * give)];
    }
    if (frame === 'pillowEdge') {
      if (!ground.pillow) return [0, 0, 0];
      // The hand rests at the near edge of the pillow.
      const centre = body.at('hand_' + s).lerp(hand, .6);
      const target = pillowEdge();
      return [(centre.x - target.x) / give, 0, (centre.z - target.z) / give];
    }
    // Place the middle of the back of the hand below the near cheek. The eye and jaw
    // locate the cheek even when the head turns or tilts.
    const offset = backOf(s).sub(cheekPlace());
    return [offset.x / (.50 * give), offset.y / (.35 * give), offset.z / (.50 * give)];
  }
  // How much habit counts against contact.
  let habit = 1;
  function residuals(x) {
    const entry = entryOf(x);
    body.pose(entry);
    const out = x.map((value, i) => habit * (value - start[i]) / loose[i]), on = Object.fromEntries(parts.map(part => [part, Infinity]));
    for (const [part, against] of pairs) {
      const forearm = part.startsWith('forearm'), hand = /^(hand|fingers)/.test(part), recoverySleeve = way === 'recovery' && forearm;
      const bodyRest = hand && plan.limbs[part.at(-1)].bodyRest;
      // Leave space for sleeve fabric along the other arm and over the belly.
      const sleeves = onSide && forearm && against.startsWith('forearm');
      const belly = way === 'supine' && forearm && plan.limbs[part.at(-1)].bodyRest?.includes(against);
      const handOnBody = bodyRest && bodyRest.includes(against);
      const chest = against === 'chest' && (recoverySleeve || forearm && settlingArm === part.at(-1) && plan.limbs[settlingArm].aim?.frame === 'before');
      const head = recoverySleeve && against === 'head';
      const sleeveOnBody = forearm && settlingArm === part.at(-1) && /^(pelvis|chest|head|neck|thigh)/.test(against);
      const allowance = sleeves ? -.008 : chest || head || belly || sleeveOnBody ? -.004 : handOnBody ? 0 : part[0] === 'u' || part[0] === 't' ? .012 : .002;
      const gap = gapBetween(clouds[part], ends[part], clouds[against]) + allowance;
      // The belly and lap support different parts of the hand.
      const carries = bodyRest ? bodyRest.includes(against) : !hand || !/^(forearm|hand|fingers|upperarm)/.test(against);
      if (carries && gap < on[part]) on[part] = gap;
      const cheekContact = way === 'recovery' && against === 'head' && part === 'hand_' + b;
      if (cheekContact) on.head = gap;
      // Keep bare fingers out of the cloth and the two sleeves apart.
      const close = hand || (way === 'recovery' && part.startsWith('forearm')) ||
        (way === 'reclined' && /^calf/.test(part) && /^calf/.test(against));
      const byCheek = way === 'recovery' && against === 'head' && (forearm || part.at(-1) === b && hand);
      const clearance = handOnBody ? (settlingArm === part.at(-1) ? .00035 : .0009)
        : byCheek ? (settlingArm === b && hand ? .00035 : .0006)
          : sleeveOnBody ? .0009 : sleeves || chest || belly ? .0012 : against === 'head' && close ? .001 : close ? .0015 : skin;
      out.push(Math.min(0, gap) / clearance);
      if (cheekContact) out.push(Math.max(0, gap - .002) / .0018);
    }
    for (const part of parts) {
      const gap = restGap(part), least = Math.min(gap, free.has(part) ? on[part] : Infinity);
      const recoveryArm = way === 'recovery' && /^(hand|forearm)/.test(part);
      const bodyRest = /^(hand|fingers)/.test(part) && plan.limbs[part.at(-1)].bodyRest;
      const contact = way === 'recovery' && part === 'hand_' + a ? .00085
        : recoveryArm || bodyRest ? .0015 : 1.5 * bed_;
      const arm = pressedUnderArm && part.at(-1) === settlingArm && /^(forearm|hand|fingers)/.test(part);
      const clearance = arm ? Math.max(gap, armGap(part)) : gap;
      out.push(Math.min(0, clearance) / (recoveryArm ? .001 : bed_), resting.has(part) ? Math.max(0, least) / contact : 0);
    }
    // The wrist, palm and middle of the sleeve settle onto the support. A
    // fingertip meeting the bed cannot carry the whole hand.
    if (way === 'recovery' && (!settlingArm || settlingArm === b)) out.push(Math.max(0, .020 - airwayGap()) / .00045);
    if (settlingArm) {
      const s = settlingArm, frame = plan.limbs[s].aim?.frame, flesh = bodySupport(s);
      for (const [part, indices, room] of armContacts[s]) {
        const gap = contactGap(s, part, indices), forearm = part.startsWith('forearm');
        const give = forearm && !plan.limbs[s].elbowRest ? .0013 : .00065;
        out.push(Math.max(0, gap - room) / give);
        if (flesh) out.push(Math.min(0, gap + .002) / .0005);
      }
      if (frame === 'cheek') out.push(Math.max(0, cheekReach() - .006) / .00055);
      const direction = body.palm(s).along;
      const sleeve = body.at('hand_' + s).sub(body.at('lowerarm_' + s)).normalize();
      if (frame === 'trunk') {
        out.push(...direction.clone().sub(bellyAxes(s).along).toArray().map(error => error / .13));
      }
      if (frame === 'before' || frame === 'pillowEdge') {
        sleeve.y = 0;
        sleeve.normalize();
        out.push(direction.y / .11, (direction.x - sleeve.x) / .20, (direction.z - sleeve.z) / .20);
      }
      if (frame === 'aidArm') {
        out.push((direction.y - sleeve.y) / .08, Math.max(0, direction.y - .04) / .06);
      }
      out.push(Math.max(0, Math.abs(entry.joints['wrist_' + s].flex) - 36) / (frame === 'before' ? 2 : 5));
    }
    if (plan.limbs.l.footFall) {
      for (const [s, sign] of [['l', 1], ['r', -1]]) {
        const toe = body.at('ball_' + s).sub(body.at('foot_' + s)).setZ(0).normalize();
        const angle = plan.limbs[s].footFall * DEG;
        out.push((toe.x * sign - Math.sin(angle)) / .085, (toe.y - Math.cos(angle)) / .085);
      }
      if (way === 'supine') {
        const apart = body.at('foot_l').x - body.at('foot_r').x;
        out.push((apart - clamp(apart, .15, .25)) / .018);
      }
    }
    if (knee?.length) {
      let gap = restGap(upperThigh, knee);
      if (way !== 'recovery') {
        for (const part of ['thigh', 'calf']) gap = Math.min(gap, gapBetween(clouds[upperThigh], knee, clouds[part + '_' + a]));
      }
      out.push(Math.max(0, gap) / .004);
    }
    for (const s of ['l', 'r']) {
      const { palm, aim } = plan.limbs[s];
      if (palm) {
        const { normal, along } = body.palm(s), { goal, give } = palmGoal(s);
        // A resting palm stays against its support at the heel and knuckles.
        out.push(...normal.sub(goal).toArray().map(d => d / give), along.dot(goal) / give);
      } else out.push(0, 0, 0, 0);
      out.push(...aim ? aimed(aim, s).map(d => (['cheek', 'aidArm', 'pillowEdge'].includes(aim.frame) ? 1 : habit) * d) : [0, 0, 0]);
    }
    return out;
  }
  const cost = v => residuals(v).reduce((sum, r) => sum + r * r, 0);
  let x = start;
  // First the whole posture, and at the end what still floats or presses.
  for (let round = 0; round < 3; round++) {
    habit = [1, .8, .4][round];
    x = settle(residuals, x, { steps, low, high, passes: [10, 8, 24][round] });
    body.pose(entryOf(x));
    if (round < 2) layPillow();
  }
  // Reseed a hand approaching on edge with a reachable flat orientation.
  // Leave the trunk and legs at their settled angles while choosing the arm branch.
  const readArm = createArmReader(body.skeleton);
  for (const s of ['l', 'r']) {
    body.pose(entryOf(x));
    const { aim } = plan.limbs[s], { goal } = palmGoal(s);
    if (body.palm(s).normal.dot(goal) > .92 && !['cheek', 'aidArm', 'pillowEdge'].includes(aim?.frame)) continue;
    const wrist = body.at('hand_' + s), fingers = body.at('middle_01_' + s), elbow = body.at('lowerarm_' + s);
    const reach = wrist.distanceTo(fingers) * .62, centre = wrist.clone().lerp(fingers, .62);
    let direction = centre.clone().sub(elbow).projectOnPlane(goal).normalize(), pole = elbow;
    if (aim?.frame === 'trunk') {
      const { front, left, up, origin, length } = trunkFrame(), across = s === 'l' ? -1 : 1;
      direction = left.clone().multiplyScalar(across).addScaledVector(up, .12).normalize();
      // The centre comes down towards the cloth, then contact settles its height.
      const d = new Vector3();
      let nearest = Infinity, above;
      if (way === 'supine') {
        centre.copy(origin).addScaledVector(left, aim.at[0] * size).addScaledVector(up, aim.at[1] * length)
          .addScaledVector(direction, reach - wrist.distanceTo(fingers));
      }
      const supports = way === 'supine' ? plan.limbs[s].bodyRest : ['chest', 'pelvis'];
      for (const part of supports) {
        const { points, normals } = clouds[part];
        for (let i = 0; i < points.length; i += 3) {
          if (way === 'supine' && d.fromArray(normals, i).dot(front) < .45) continue;
          const h = d.fromArray(points, i).sub(centre).dot(front);
          const aside = d.addScaledVector(front, -h).lengthSq();
          if ((way === 'supine' || h < 0 && h > -.14 * size) && aside < nearest) { nearest = aside; above = h; }
        }
      }
      if (above !== undefined) centre.addScaledVector(front, above + .016 * size);
    } else if (aim?.frame === 'cheek') {
      centre.copy(cheekPlace()).addScaledVector(goal, .014 * size);
      const { up, front } = trunkFrame();
      const shoulder = body.at('upperarm_' + s);
      pole = shoulder.clone().addScaledVector(front, .18 * size).addScaledVector(up, -.09 * size).setY(.065 * size);
      direction = up.addScaledVector(front, .32).projectOnPlane(goal).normalize();
    } else if (aim?.frame === 'aidArm') {
      pole = nearElbow().setY(.035 * size);
      direction = lowerForearm();
      centre.copy(pole).setY(.017 * size).addScaledVector(direction, elbow.distanceTo(wrist) + reach);
    } else if (aim?.frame === 'pillowEdge' && ground.pillow) {
      centre.copy(pillowEdge());
      centre.y = Math.max(.017 * size - sink('hand_' + s), ground.loft(centre.x, centre.z) + .015 * size);
      direction.set(a === 'l' ? .86 : -.86, 0, -.52);
    } else if (!plan.limbs[s].loose) {
      const gap = restGap('hand_' + s);
      centre.y -= gap / ground.cos;
    }
    if (direction.lengthSq() < 1e-8) direction = trunkFrame().up.projectOnPlane(goal).normalize();
    const position = centre.addScaledVector(direction, -reach);
    solveHandChain(body.skeleton, s, { position, palmNormal: goal, fingerDir: direction, elbowPole: pole }, { spine: false });
    const placed = readArm(s), seed = x.map((value, i) => {
      const [joint, control] = names[i];
      return clamp(placed[joint]?.[control] ?? value, low[i], high[i]);
    });
    const candidate = settle(residuals, seed, { steps, low, high, passes: 16 });
    if (cost(candidate) < cost(x)) x = candidate;
  }
  // Lying on a side, a shin that got caught in the other one tries a little further ahead or back.
  // Thighs may press on each other. A shin is measured from both sides, because
  // the points of one can miss the other.
  const legs = pairs.filter(([part, against]) => /^(thigh|calf|foot)/.test(part) && /^(calf|foot)/.test(against) || /^(calf|foot)/.test(part) && against.startsWith('thigh'));
  const caught = y => {
    body.pose(entryOf(y));
    return Math.min(...legs.map(([part, against]) => Math.min(gapBetween(clouds[part], ends[part], clouds[against]), ends[against] ? Infinity : gapBetween(clouds[against], null, clouds[part]))));
  };
  let clear = caught(x);
  if (onSide) for (const turn of [9, 9, -9, 18]) {
    if (clear > -.01) break;
    const ahead = x.slice();
    names.forEach(([joint, control], i) => { if (joint === 'hip_' + b && control === 'raise' || joint === 'knee_' + b) ahead[i] = clamp(ahead[i] + turn, low[i], high[i]); });
    const next = settle(residuals, ahead, { steps, low, high, passes: 14 }), gap = caught(next);
    if (gap > clear && cost(next) <= cost(x) * 1.05) { x = next; clear = gap; }
  }
  if (way === 'recovery') {
    body.pose(entryOf(x));
    x[0] -= clamp(restGap('pelvis') - .004, 0, .002);
  }
  // Alternate a local arm fit with measuring the bedding under the new pose.
  // The head can turn slightly to meet its supporting hand in recovery.
  for (const s of [a, b]) {
    const frame = plan.limbs[s].aim?.frame, cheekHand = frame === 'cheek', flesh = bodySupport(s);
    const across = frame === 'before', pillowSide = frame === 'pillowEdge';
    if (!cheekHand && !armContacts[s].length) continue;
    settlingArm = s;
    const move = names.flatMap(([joint, control], i) => {
      const arm = /^(clavicle|shoulder|elbow|wrist)_/.test(joint) && joint.endsWith('_' + s);
      return arm || cheekHand && joint === 'head' || joint === 'fingers' && control === s ? [i] : [];
    });
    const controls = from => move.map(i => from[i]);
    const armLow = move.map(i => across && names[i][0] === 'shoulder_' + s && names[i][1] === 'abduct' ? -75 : low[i]);
    const armHigh = controls(high), armSteps = controls(steps);
    const withArm = values => {
      const placed = x.slice();
      move.forEach((i, j) => { placed[i] = values[j]; });
      return placed;
    };
    const settleArm = seed => withArm(settle(values => residuals(withArm(values)), seed, {
      steps: armSteps, low: armLow, high: armHigh, passes: 20,
    }));
    const measure = () => {
      const entry = entryOf(x);
      body.pose(entry);
      pressedUnderArm = null;
      if ((!flesh && !cheekHand) || armContacts[s].some(([part]) => part.startsWith('forearm'))) {
        human.setPose(entry);
        const offset = body.at('pelvis').sub(human.bones.pelvis.getWorldPosition(new Vector3()));
        pressedUnderArm = measureBed(human, ground, (x, y, z) => [x + offset.x, y + offset.y, z + offset.z]).pressed;
      }
    };
    const miss = () => {
      if (cheekHand) {
        const clearance = Math.min(...['hand_' + s, 'fingers_' + s, 'forearm_' + s, 'forearm_' + a].map(part => gapBetween(clouds[part], null, clouds.head)));
        return Math.max(0, cheekReach() - .012, -.008 - clearance, .015 - airwayGap());
      }
      let error = 0;
      for (const [part, indices, room] of armContacts[s]) {
        const gap = contactGap(s, part, indices);
        const limit = part.startsWith('forearm') && softness ? Math.max(.015, room) : softness || flesh ? .012 : .008;
        error = Math.max(error, gap - limit);
      }
      if (flesh) for (const part of ['hand_', 'fingers_']) error = Math.max(error, -.008 - againstBody(s, part + s));
      for (const [part, against] of pairs) if (part === 'forearm_' + s || against === 'forearm_' + s) {
        error = Math.max(error, -.012 - gapBetween(clouds[part], ends[part], clouds[against]));
      }
      // A hand that touches with its edge or its back has not come to rest on its palm.
      if (across) error = Math.max(error, .05 * (.8 - body.palm(s).normal.dot(palmGoal(s).goal)));
      if (frame === 'trunk') error = Math.max(error, .05 * (.94 - body.palm(s).normal.dot(bellyAxes(s).normal)));
      return error;
    };

    measure();
    for (let pass = 0; pass < 3; pass++) {
      const before = x, error = miss(), { palm: former, edge: formerEdge } = plan.limbs[s];
      x = settleArm(controls(x));
      // Try a reachable flat orientation if fitting the current reach stalls.
      body.pose(entryOf(x));
      if (miss() > 0) for (const again of pillowSide ? ['here', 'palmUp'] : across ? ['here', 'start'] : frame === 'trunk' ? ['here', 'flat'] : ['here']) {
        body.pose(entryOf(x));
        if (miss() <= 0) break;
        const { palm: previousPalm, edge: previousEdge } = plan.limbs[s];
        const placedMiss = miss();
        if (again === 'palmUp') plan.limbs[s].palm = [[0, 1, 0], previousPalm[1]];
        if (again === 'flat') Object.assign(plan.limbs[s], { palm: [previousPalm[0], .5 * previousPalm[1], previousPalm[2]], edge: 0 });
        const placedCost = cost(x);
        body.pose(entryOf(x));
        const wrist = body.at('hand_' + s), elbow = body.at('lowerarm_' + s), goal = palmGoal(s).goal;
        let fingerDir = body.palm(s).along.projectOnPlane(goal).normalize(), elbowPole = elbow;
        let position = wrist.clone();
        if (across) {
          const { front, up } = trunkFrame(), ahead = front.setY(0).normalize();
          const shoulder = body.at('upperarm_' + s), upperLength = shoulder.distanceTo(elbow);
          fingerDir = ahead.clone().addScaledVector(up.setY(0).normalize(), -.95).normalize();
          elbowPole = shoulder.clone().addScaledVector(ahead, .55 * upperLength);
          elbowPole.y = Math.max(.035 * size, shoulder.y - .83 * upperLength);
          position = elbowPole.clone().addScaledVector(fingerDir, .9 * elbow.distanceTo(wrist));
        }
        if (cheekHand) position.add(cheekPlace().sub(backOf(s)));
        else if (flesh) {
          const palm = againstBody(s, 'hand_' + s), fingers = againstBody(s, 'fingers_' + s);
          position.addScaledVector(goal, clamp(Math.min(palm, fingers + .003), -.025, .02));
        } else {
          position.addScaledVector(fingerDir, .025 * size);
          position.y = pressedUnderArm(position.x, position.z) + .014 * size;
        }
        if (fingerDir.lengthSq() < 1e-8) fingerDir.set(0, 0, -1);
        solveHandChain(body.skeleton, s, { position, elbowPole, fingerDir, palmNormal: goal }, { spine: false });
        const placed = readArm(s), alternate = settleArm(move.map((i, j) => {
          const [joint, control] = names[i];
          return clamp(again === 'start' ? start[i] : placed[joint]?.[control] ?? x[i], armLow[j], armHigh[j]);
        }));
        const alternateCost = cost(alternate), improvement = placedMiss - miss();
        const fitsBetter = improvement > .0005 && alternateCost < placedCost * 1.15;
        const costsLess = improvement >= -.0005 && alternateCost < placedCost;
        if (fitsBetter || costsLess) x = alternate;
        else Object.assign(plan.limbs[s], { palm: previousPalm, edge: previousEdge });
      }
      measure();
      const remaining = miss();
      if (remaining > error + .0005) {
        x = before;
        Object.assign(plan.limbs[s], { palm: former, edge: formerEdge });
        break;
      }
      if (remaining <= 0 || error - remaining < .0005) break;
    }
  }
  settlingArm = null;
  const entry = entryOf(x);
  body.pose(entry);
  // How a hand on the belly goes along when the belly rises by a millimetre.
  const rides = {};
  for (const s of ['l', 'r']) if (plan.limbs[s].rides || plan.limbs[s].aim?.frame === 'trunk') {
    const { front } = trunkFrame(), from = body.at('hand_' + s).dot(front), turned = structuredClone(entry);
    turned.joints['shoulder_' + s].raise += 1;
    body.pose(turned);
    const rise = body.at('hand_' + s).dot(front) - from;
    if (Math.abs(rise) > .0005) rides[s] = clamp(1 / rise, -400, 400);
  }
  body.pose(entry);

  const pose = { ...entry, root: { x: root.x, y: 0, z: root.z, yaw: root.yaw, pitch: entry.root.pitch, roll: entry.root.roll }, morphs: o.eyesClosed ? { blink: 1 } : {} };
  human.setPose(pose);
  human.root.updateMatrixWorld(true);
  // The figure counts its height from its own hips. The real one lies as the
  // double does.
  const hips = new Vector3(), one = new Vector3();
  human.bones.thigh_l.getWorldPosition(hips).add(human.bones.thigh_r.getWorldPosition(one)).multiplyScalar(.5);
  pose.root.y = surface + body.at('thigh_l').lerp(body.at('thigh_r'), .5).y - hips.y;
  human.setPose(pose);

  const sin = Math.sin(root.yaw), cos = Math.cos(root.yaw);
  const own = (x, z) => [(x - root.x) * cos - (z - root.z) * sin, (x - root.x) * sin + (z - root.z) * cos];
  const bedHeight = measureBed(human, ground, (X, Y, Z) => {
    const [x, z] = own(X, Z);
    return [x, Y - surface, z];
  });
  const mattress = (X, Z) => surface + bedHeight.mattress(...own(X, Z));
  const pressed = (X, Z) => surface + bedHeight.pressed(...own(X, Z));
  const p = ground.pillow, world = (px, pz) => ({ x: root.x + px * cos + pz * sin, z: root.z - px * sin + pz * cos });

  // Asleep people breathe slowly, and most of it goes to the belly.
  const rate = .22 + .02 * clamp(noise(70), -1.5, 1.5), phase = chance(71);
  function evaluate(t) {
    if (!Number.isFinite(t)) throw new TypeError('Expected finite seconds');
    const breath = sampleBreathing(t, { breathPhase: t * rate + phase, breathDepth: .9 }), joints = { ...pose.joints };
    for (const s of ['l', 'r']) {
      const collar = joints['clavicle_' + s];
      joints['clavicle_' + s] = { ...collar, lift: (collar?.lift ?? 0) + 200 * breath.lift };
      if (rides[s]) joints['shoulder_' + s] = { ...joints['shoulder_' + s], raise: joints['shoulder_' + s].raise + rides[s] * breath.abdomen };
    }
    return { pose: { ...pose, joints }, breath };
  }
  return { way, side: SIDED.includes(way) ? side : null, arms, pose, evaluate, pressed, mattress, support: bedHeight.support,
    backrest: angle ? { angle, ...world(0, ground.hinge) } : false,
    pillow: p ? { ...world(p.x, p.z), yaw: root.yaw, angle, height: p.height, length: p.length, width: p.width } : false };
}

// Loose fingers, a little different on each hand and flatter under a palm.
function fingersOf(curl, lift) {
  return Object.fromEntries([['left', 'l'], ['right', 'r']].map(([side, s]) => {
    const c = curl[s], bend = clamp(1.4 * c + .55 * (lift[s] ?? 0), -5.5, 5.5);
    const finger = (mcp, pip, dip) => ({ mcp: mcp + bend, pip: pip + bend, dip: dip + .4 * bend, spread: 0 });
    return [side, {
      thumb: { abduct: -14 + c, flex: 3, roll: 6, mcp: 3, ip: 14 },
      index: finger(15, 26, 11),
      middle: finger(18, 31, 13),
      ring: finger(21, 36, 16),
      pinky: finger(24, 42, 19),
    }];
  }));
}
