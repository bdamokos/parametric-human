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
import { LYING_ARMS, describeLying } from './lying-ways.mjs';
import { sampleMotorNoise } from './motor-variability.mjs';
import { checkObjectOptions } from './object-options.mjs';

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
  elbow: { flex: [14, 4, 138] },
  wrist: { flex: [12, -45, 50], abduct: [6, -14, 22], twist: [14, -55, 55] },
  hip: { raise: [7, -10, 112], abduct: [6, -34, 48], twist: [7, -28, 62] },
  knee: { flex: [8, 1, 118] },
  ankle: { flex: [7, -5, 58], invert: [5, -12, 22] },
};
const kindOf = joint => joint.replace(/_[lr]$/, ''), other = s => s === 'l' ? 'r' : 'l';

function read(options) {
  const { way = 'supine', side = 'left', seed = 0, surface = 0, softness = .05, pillow, backrest, arms, knees = false, eyesClosed = true, root = {}, ...unknown } = options;
  checkObjectOptions(unknown, ['way', 'side', 'seed', 'surface', 'softness', 'pillow', 'backrest', 'arms', 'knees', 'eyesClosed', 'root']);
  if (!LYING_ARMS[way]) throw new RangeError(`Unknown way ${way}. Expected ${LYING_WAYS.join(', ')}`);
  if (side !== 'left' && side !== 'right') throw new RangeError('Expected side left or right');
  if (options.side != null && !SIDED.includes(way)) throw new RangeError(`Leave out side for ${way}. Only ${SIDED.join(', ')} have one`);
  if (!Number.isFinite(surface)) throw new TypeError('Expected surface as a height in metres');
  if (!(softness >= 0 && softness <= .12)) throw new RangeError('Expected softness from 0 to 0.12 m');
  if (arms != null && !Object.hasOwn(LYING_ARMS[way], arms)) throw new RangeError(`Unknown arms ${arms} for ${way}. Expected ${Object.keys(LYING_ARMS[way]).join(', ')}`);
  if (knees && way !== 'supine' && way !== 'reclined') throw new RangeError('Only supine and reclined take knees: true');
  if (pillow != null && pillow !== false) {
    checkObjectOptions(pillow, ['height', 'length', 'width']);
    for (const [name, low, high] of [['height', .02, .25], ['length', .2, .9], ['width', .2, 2]]) if (pillow[name] !== undefined && !(pillow[name] >= low && pillow[name] <= high)) throw new RangeError(`Expected a pillow ${name} from ${low} to ${high} m`);
  }
  if (backrest != null) {
    if (way !== 'reclined') throw new RangeError('Only reclined has a backrest');
    checkObjectOptions(backrest, ['angle']);
  }
  const angle = way === 'reclined' ? backrest?.angle ?? 45 : 0;
  if (way === 'reclined' && !(angle >= 15 && angle <= 70)) throw new RangeError('Expected a backrest angle from 15 to 70 degrees');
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
      return Math.abs(u) < 1 && Math.abs(v) < 1 ? p.height * (1 - u ** 4) * (1 - v ** 4) : 0;
    },
    gap(x, y, z) { const m = it.mattress(x, y, z); return m - it.loft(x, z); },
    top: z => angle ? Math.max(0, (it.hinge - z) * t) : 0,
    cos: c, sin: s,
  };
  return it;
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
  const body = lyingDouble(human), size = human.root.scale.x * human.nativeHeight / 1.68, ground = bed({ angle });
  // A pose counts its height from standing hips, the solver from the mattress.
  body.pose({});
  const standing = body.at('thigh_l').lerp(body.at('thigh_r'), .5).y;
  // The recovery position is for a floor, and an open airway wants no pillow.
  const wanted = o.pillow === false || o.pillow === undefined && way === 'recovery' ? false : { ...plan.pillow, ...o.pillow };
  const fits = wanted && plan.pillow.fits && o.pillow?.height === undefined;

  // What may move, with the angle it starts from.
  const names = [], start = [], loose = [], low = [], high = [], steps = [];
  const vary = (joint, control, from, [give, least, most], step = .4) => { names.push([joint, control]); start.push(clamp(from, least, most)); loose.push(give); low.push(least); high.push(most); steps.push(step); };
  vary('root', 'y', .1, [.3, -.3, .6], .002);
  vary('root', 'pitch', plan.root.pitch, [2.5, -110, 10]);
  vary('root', 'roll', plan.root.roll, [3, -200, 200]);
  if (fits) vary('pillow', 'height', plan.pillow.height * size, [.03, .05, .2], .002);
  for (const [joint, controls] of Object.entries(plan.joints)) for (const [control, from] of Object.entries(controls)) {
    const [give, least, most] = LOOSE[kindOf(joint)][control];
    // A pillow that fits keeps the neck in line with the spine.
    vary(joint, control, from, [joint === 'head' && control === 'tilt' && fits ? 2.5 : control === 'flex' || control === 'raise' ? give * (plan.firm ?? 1) : give, least, most]);
  }
  const fingers = fingersOf(plan, { l: clamp(noise(60), -1.5, 1.5), r: clamp(noise(61), -1.5, 1.5) });
  const entryOf = x => {
    const joints = {}, at = {};
    names.forEach(([joint, control], i) => { if (joint === 'root' || joint === 'pillow') at[joint + '.' + control] = x[i]; else (joints[joint] ??= {})[control] = x[i]; });
    if (fits) ground.pillow.height = at['pillow.height'];
    return { root: { y: at['root.y'] - standing, pitch: at['root.pitch'], roll: at['root.roll'] }, joints, fingers };
  };

  // Where the pillow lies: under the head, its near edge at the neck.
  const { clouds } = body;
  const layPillow = () => {
    const [x0, , z0, x1, , z1] = clouds.head.box;
    if (wanted) ground.pillow = { ...ground.pillow ?? { height: wanted.height * (o.pillow?.height ? 1 : size) }, length: wanted.length, width: wanted.width, x: (x0 + x1) / 2, z: (z0 + z1) / 2 - .02 };
    // The hips sit right at the foot of the backrest.
    if (angle) { let far = Infinity; const p = clouds.pelvis.points; for (let i = 0; i < p.length; i += 3) far = Math.min(far, p[i + 2] + p[i + 1] * ground.cos / ground.sin); ground.hinge = far + softness * .5; }
  };
  ground.pillow = wanted ? { x: 0, z: 0, height: plan.pillow.height * size, length: .4, width: .6 } : null;
  body.pose(entryOf(start));
  layPillow();

  const sink = part => softness * SINK[kindOf(part)];
  // Gap to the bed, with what the part presses in. Only head and arms lie on the pillow.
  function restGap(part) {
    const { points: p, count } = clouds[part], pillowed = ground.pillow && /^(head|forearm|hand|fingers)/.test(part), deep = sink(part);
    let least = Infinity;
    for (let i = 0; i < 3 * count; i += 3) {
      const m = ground.mattress(p[i], p[i + 1], p[i + 2]);
      let g = m + deep;
      if (pillowed) { const loft = ground.loft(p[i], p[i + 2]); if (loft) g = Math.min(g, m - loft * (part === 'head' ? 1 - GIVE : .88)); }
      if (g < least) least = g;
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
  for (const s of ['l', 'r']) { for (const part of plan.limbs[s].on) resting.add(part + '_' + s); for (const part of plan.limbs[s].leg) resting.add(part + '_' + s); for (const part of [...plan.limbs[s].loose ?? [], 'thigh']) free.add(part + '_' + s); }
  if (way === 'recovery') free.add('head');
  const parts = Object.keys(clouds), bed_ = .002, skin = .003;

  const trunkFrame = () => {
    const hip = body.at('thigh_l').lerp(body.at('thigh_r'), .5), up = body.at('neck_01').sub(hip), leftward = body.at('upperarm_l').sub(body.at('upperarm_r'));
    const length = up.length(); up.normalize(); leftward.addScaledVector(up, -leftward.dot(up)).normalize();
    return { origin: hip, up, left: leftward, front: leftward.clone().cross(up), length };
  };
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
    // Under the cheek: the lowest side of the face.
    const { box } = clouds.head, eyes = body.at('eye_l').lerp(body.at('eye_r'), .5);
    return [(hand.x - .5 * (eyes.x + body.at('head').x)) / give, (hand.y - box[1] + .016) / give, (hand.z - eyes.z - .035 * size) / give];
  }
  // How much habit counts against contact.
  let habit = 1;
  function residuals(x) {
    body.pose(entryOf(x));
    const out = x.map((value, i) => habit * (value - start[i]) / loose[i]), on = Object.fromEntries(parts.map(part => [part, Infinity]));
    for (const [part, against] of pairs) {
      const gap = gapBetween(clouds[part], ends[part], clouds[against]) + (part[0] === 'u' || part[0] === 't' ? .012 : .002);
      // A hand that rests on the body rests on the trunk or a thigh, not on the other arm.
      if (gap < on[part] && !(/^(hand|fingers)/.test(part) && /^(forearm|hand|fingers|upperarm)/.test(against))) on[part] = gap;
      // Without a pillow the head may lie on the lower arm. The other hand carries nothing.
      if (way === 'recovery' && against === 'head' && part.endsWith('_' + a) && gap < on.head) on.head = gap;
      // A limb that lies on this one carries nothing for it, so only keep apart.
      out.push(Math.min(0, gap) / skin);
    }
    for (const part of parts) {
      const gap = restGap(part), least = Math.min(gap, free.has(part) ? on[part] : Infinity);
      out.push(Math.min(0, gap) / bed_, resting.has(part) ? Math.max(0, least) / bed_ / 1.5 : 0);
    }
    for (const s of ['l', 'r']) {
      const { palm, aim } = plan.limbs[s];
      if (palm) {
        const { normal } = body.palm(s), [[px, py, pz], give, frame] = palm, sign = s === 'l' ? 1 : -1, goal = new Vector3(px * sign, py, pz);
        if (frame === 'trunk') { const f = trunkFrame(); goal.copy(f.front).multiplyScalar(pz); }
        goal.normalize();
        out.push(...normal.sub(goal).toArray().map(d => habit * d / give));
      } else out.push(0, 0, 0);
      out.push(...aim ? aimed(aim, s).map(d => habit * d) : [0, 0, 0]);
    }
    return out;
  }
  let x = start;
  // First the whole posture, and at the end what still floats or presses.
  for (let round = 0; round < 3; round++) {
    habit = [1, .8, .4][round];
    x = settle(residuals, x, { steps, low, high, passes: [10, 8, 24][round] });
    body.pose(entryOf(x));
    if (round < 2) layPillow();
  }
  // Lying on a side, a shin that got caught in the other one tries a little further ahead or back.
  const legs = pairs.filter(([part, against]) => /^(thigh|calf|foot)/.test(part) && /^(thigh|calf|foot)/.test(against));
  const caught = y => { body.pose(entryOf(y)); return Math.min(...legs.map(([part, against]) => gapBetween(clouds[part], ends[part], clouds[against]))); };
  let clear = caught(x);
  if (['lateral', 'curled', 'recovery'].includes(way)) for (const turn of [9, -9, 18]) {
    if (clear > -.012) break;
    const ahead = x.slice();
    names.forEach(([joint, control], i) => { if (joint === 'hip_' + b && control === 'raise' || joint === 'knee_' + b) ahead[i] = clamp(ahead[i] + turn, low[i], high[i]); });
    const next = settle(residuals, ahead, { steps, low, high, passes: 14 }), gap = caught(next);
    if (gap > clear) { x = next; clear = gap; }
  }
  const entry = entryOf(x);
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
  const points = [], support = {}, box = [Infinity, Infinity, -Infinity, -Infinity];
  eachWornPoint(human, (part, X, Y, Z) => {
    const [px, pz] = own(X, Z), y = Y - surface, m = ground.mattress(px, y, pz), pillowed = /^(head|forearm|hand|fingers)/.test(part);
    const gap = m - (pillowed ? ground.loft(px, pz) : 0);
    if (!(gap >= support[part])) support[part] = gap;
    if (m < ground.loft(px, pz) + .01) {
      points.push(px, y, pz);
      box[0] = Math.min(box[0], px); box[1] = Math.min(box[1], pz); box[2] = Math.max(box[2], px); box[3] = Math.max(box[3], pz);
    }
  });
  const every = visit => { for (let i = 0; i < points.length; i += 3) visit(points[i], points[i + 1], points[i + 2]); };
  const under = dentField(add => every((px, y, pz) => { const d = ground.top(pz) - y; if (d > 0) add(px, pz, d); }), box);
  const inPillow = ground.pillow ? dentField(add => every((px, y, pz) => { const l = ground.loft(px, pz) / ground.cos, d = ground.top(pz) + l - y; if (l && d > 0) add(px, pz, Math.min(d, l)); }), box) : () => 0;
  const flat = (px, pz) => ground.top(pz) - under(px, pz);
  const mattress = (X, Z) => surface + flat(...own(X, Z));
  const pressed = (X, Z) => {
    const [px, pz] = own(X, Z), base = flat(px, pz), loft = ground.loft(px, pz) / ground.cos;
    return surface + (loft ? Math.max(base, ground.top(pz) + loft - inPillow(px, pz)) : base);
  };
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
  return { way, side: SIDED.includes(way) ? side : null, arms, pose, evaluate, pressed, mattress, support,
    backrest: angle ? { angle, ...world(0, ground.hinge) } : false,
    pillow: p ? { ...world(p.x, p.z), yaw: root.yaw, angle, height: p.height, length: p.length, width: p.width } : false };
}

// Loose fingers, a little different on each hand and flatter under a palm.
function fingersOf({ limbs }, curl) {
  return Object.fromEntries([['left', 'l'], ['right', 'r']].map(([side, s]) => {
    const c = curl[s], flat = limbs[s].loose ? .6 : limbs[s].palm?.[0][1] === -1 ? .35 : 1.15;
    const finger = (mcp, pip, dip) => ({ mcp: flat * (mcp + 4 * c), pip: flat * (pip + 5 * c), dip: flat * (dip + 2 * c) });
    return [side, { index: finger(20, 24, 9), middle: finger(25, 28, 11), ring: finger(28, 32, 12), pinky: finger(29, 34, 14) }];
  }));
}
