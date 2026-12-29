// What a body does by itself in daily life: yawn, cough, sneeze, stretch on
// waking and rub the eyes. planGesture lays one of them over any pose, standing
// or seated, and returns a pure function of time. Seconds, metres and degrees,
// positive left and down. Sources: docs/gestures-physio.md.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { adultsOnly } from '../shared/grown.mjs';
import { nameReflex } from '../shared/pose-names.mjs';
import { draw, keyOf } from '../shared/seeded.mjs';
import { armOutline } from '../shared/seat-contact.mjs';
import { limitRoll } from '../shared/shoulder-girdle.mjs';
import { checkObjectOptions } from './object-options.mjs';
import { createTouch } from './touch.mjs';

export const PHYSIO_GESTURES = Object.freeze(['yawn', 'cough', 'sneeze', 'stretch', 'rub_eyes']);
// What covers the mouth when the caller does not say.
const COVERS = { yawn: 'hand', cough: 'hand', sneeze: 'elbow', stretch: false, rub_eyes: false };

const DEG = Math.PI / 180, clamp = (x, low, high) => Math.min(high, Math.max(low, x));
const sum = (a = {}, b = {}) => ({ ...a, ...Object.fromEntries(Object.entries(b).map(([key, x]) => [key, (a[key] ?? 0) + x])) });

// A smooth line through [second, value] keys. It rests at its turning points
// and flows through the keys in between, so nothing moves in steps.
function curve(...keys) {
  const n = keys.length, slope = keys.map(() => 0), rise = i => (keys[i + 1][1] - keys[i][1]) / (keys[i + 1][0] - keys[i][0]);
  for (let i = 1; i < n - 1; i++) {
    const a = rise(i - 1), b = rise(i);
    if (a * b > 0) slope[i] = 2 * a * b / (a + b);
  }
  return t => {
    if (t <= keys[0][0]) return keys[0][1];
    if (t >= keys[n - 1][0]) return keys[n - 1][1];
    const i = keys.findIndex(([at]) => at > t) - 1, h = keys[i + 1][0] - keys[i][0], u = (t - keys[i][0]) / h, w = 1 - u;
    return keys[i][1] * (1 + 2 * u) * w * w + slope[i] * h * u * w * w + keys[i + 1][1] * u * u * (3 - 2 * u) - slope[i + 1] * h * u * u * w;
  };
}
const shifted = (keys, by) => keys.map(([t, x]) => [t + by, x]);
// A quick shut and a slower opening of the lids.
const blinkAt = t => [[t - .09, 0], [t, 1], [t + .06, 1], [t + .28, 0]];

// How a hand comes before the mouth. A bowed open hand for a yawn, its fingers
// across the lips and the palm hollow, and a loose fist for a cough, its thumb
// side to the lips.
const digit = (mcp, pip, dip, spread) => ({ mcp, pip, dip, spread });
const HOLLOW = { patch: 'middle.proximal.pad', axis: model => model.palm.along, along: [-.88, .48, 0], room: .012, press: .001, face: 1,
  angles: { index: digit(18, 20, 11, -2), middle: digit(20, 22, 12, 0), ring: digit(23, 25, 14, 1), pinky: digit(26, 28, 16, 1), thumb: { abduct: 4, flex: 4, roll: 6, mcp: 8, ip: 14 } } };
const YAWN_COVER = { ...HOLLOW, patch: 'palm@.82,0', along: [-1, .12, 0], turn: 28 };
const FIST = { patch: 'index.proximal.radial', axis: model => model.palm.along, along: [-.85, .5, -.1], room: .012, press: .001, face: .7, from: 'fist',
  angles: { index: digit(62, 78, 38, 0), middle: digit(68, 82, 42, 0), ring: digit(72, 85, 44, 0), pinky: digit(74, 85, 42, 0), thumb: { abduct: 12, flex: 20, roll: 18, mcp: 28, ip: 30 } } };

// The same fist on a shut eye: the end of the bent index finger rubs with its side.
const RUB = { ...FIST, patch: 'index.distal.radial', along: [-.6, .75, 0] };

// The face turns to the arm that is to take the cough.
const turned = (cover, sign) => cover === 'elbow' ? { yaw: sign * 36, tilt: sign * 6 } : { yaw: 0, tilt: 0 };

// Each kind gives its named moments, the length and what the body does at a
// second. `vary(channel, from, to)` is what the seed decides. The trunk values
// add to the pose underneath, the morphs join its expression.
const KINDS = {
  // A long breath in while the jaw goes down and the head back, a hold at the
  // widest and a quicker breath out.
  yawn({ vary, much, sign, cover }) {
    const peak = vary(0, 2.6, 3.1), hold = vary(1, .85, 1.2), out = peak + hold, shut = out + vary(2, .75, .95), end = shut + vary(3, 1.1, 1.5), settle = shut + .42;
    const contact = .58 * peak, release = shut + .08;
    // The hand settles over closed lips and stays until the jaw has closed.
    const opening = cover === 'hand' ? [[contact + .06, 0], [.8 * peak, .46]] : [[0, 0], [.22 * peak, .07], [.6 * peak, .4]];
    const jaw = curve(...opening, [peak, 1], [out, .97], [out + .3, .66], [shut, 0]);
    const drop = curve([cover === 'hand' ? contact + .06 : .3 * peak, 0], [(cover === 'hand' ? .8 : .7) * peak, .4], [peak + .12, 1], [out, .96], [shut - .15, 0]);
    const back = curve([0, 0], [.16 * peak, 1.2], [peak + .1, -12.5], [out, -13], [shut + .1, 3], [end, 0]);
    const lids = curve([.12 * peak, 0], [.6 * peak, .34], [peak - .3, .86], [peak, 1], [out + .15, 1], [out + .55, .62], [shut + .1, .2], [shut + .4, 0]), blinks = curve(...blinkAt(settle + .2));
    const brows = curve([.1 * peak, 0], [peak, .75], [out, .7], [shut + .2, 0]), knit = curve([.6 * peak, 0], [peak, .3], [out + .2, .25], [shut, 0]);
    const chest = curve([0, 0], [.5 * peak, .42], [peak + .15, 1], [out - .1, 1], [shut - .05, -.22], [end, 0]);
    // Swallow and press the lips together once it is over.
    const lips = curve([shut - .1, 0], [shut + .2, .4], [settle + .3, 0]), twist = vary(4, -2.5, 2.5), tilt = -sign * vary(5, 1.5, 4);
    return { events: { inhale: 0, peak, exhale: out, closed: shut }, end, hand: { using: YAWN_COVER, distance: .018, at: [0, -.01], contact, reach: 1.05, release, leave: .95, show: peak },
      body: t => ({ lean: -5.5 * much * chest(t), twist: twist * chest(t - .1), lift: 8 * much * chest(t - .06), pitch: much * back(t), tilt: tilt * much * jaw(t - .1), eyes: { pitch: 5 * lids(t) },
        morphs: { jaw_open: much * jaw(t), expr_jaw_drop: much * drop(t), expr_brow_raise: .6 * much * brows(t), expr_brow_furrow: knit(t), blink: Math.max(lids(t), blinks(t)), expr_lid_tighten: .5 * knit(t) / .3, expr_nostril_flare: .5 * chest(t), expr_neck_strain: .35 * Math.max(0, chest(t)) * drop(t), expr_lip_press: lips(t) } }) };
  },
  // A short breath in, the throat shut for a moment, then one to three jerks.
  cough({ vary, much, sign, cover }) {
    const count = clamp(Math.round(vary(0, .6, 2.4) + much), 1, 3), first = cover ? 1.12 : .62, gap = vary(1, .4, .47), hits = Array.from({ length: count }, (_, k) => first + k * gap * (1 + .06 * k)), last = hits.at(-1), end = last + (cover ? 1.35 : 1.05);
    const aside = turned(cover, sign), force = hits.map((_, k) => much * (1 - .2 * k) * vary(2 + k, .85, 1));
    const jolts = hits.map((at, k) => curve([at - .03, 0], [at + .08, force[k]], [at + .17, .66 * force[k]], [at + .42, 0])), jerk = t => jolts.reduce((x, f) => x + f(t), 0);
    const breath = curve([first - .55, 0], [first - .14, 1], [first - .02, .95], [first + .12, .1], [last, 0], [end - .7, -.15], [end, 0]), tight = curve([first - .16, 0], [first - .06, 1], [first, 0]);
    const bow = curve([first - .1, 0], [first + .2, 1], [last + .15, 1], [end, 0]), lids = curve([first - .3, 0], [first - .05, .4], [first + .06, .62], [last + .2, .5], [last + .65, 0]), blinks = curve(...blinkAt(end - .3));
    return { events: { inhale: first - .55, burst: hits[0], last }, end, hand: { using: FIST, distance: .012, at: [-.011, .005], contact: first - .12, reach: .82, release: last + .38, leave: .85, show: first },
      body: t => ({ lean: 2 * bow(t) + 8 * jerk(t - .015) - 3 * much * breath(t), twist: 0, lift: 5 * much * breath(t) + 6 * jerk(t), protract: 6 * jerk(t), pitch: 5 * bow(t) + 8 * jerk(t) - 3.5 * much * breath(t), yaw: aside.yaw * bow(t), tilt: aside.tilt * bow(t), eyes: { pitch: 8 * bow(t) },
        morphs: { jaw_open: .24 * Math.max(0, breath(t)) * (1 - tight(t)) + .38 * jerk(t), expr_lip_press: .6 * tight(t), expr_lip_funnel: .3 * jerk(t), expr_brow_furrow: .5 * lids(t), blink: Math.min(1, Math.max(blinks(t), lids(t) + .3 * jerk(t))), expr_lid_tighten: .5 * lids(t), expr_neck_strain: .45 * jerk(t), expr_nostril_flare: .4 * Math.max(0, breath(t)) } }),
      full: { at: first + .08, lean: 2 + 8 * force[0], pitch: 5 + 8 * force[0], ...aside } };
  },
  // Two breaths that take the head back and the nose up, a moment when nothing
  // moves, and all of it out at once.
  sneeze({ vary, much, sign, cover }) {
    const one = vary(0, .5, .62), two = one + vary(1, .62, .78), burst = two + vary(2, .16, .24), hit = burst + .17, end = hit + vary(3, 1.9, 2.3), aside = turned(cover, sign), full = { lean: 20 * much, pitch: 25 * much, ...aside };
    const breath = curve([0, 0], [one - .08, .42], [one + .18, .33], [two, 1], [burst, 1], [hit, -.3], [hit + .8, .25], [end, 0]);
    const tickle = curve([0, 0], [one, .38], [one + .2, .32], [two, .85], [burst, .92], [burst + .1, 1], [hit + .25, .3], [hit + .7, 0]);
    const lean = curve([0, 0], [one, -1.5], [one + .18, -1.2], [two, -5], [burst, -5.4], [hit + .02, full.lean], [hit + .2, .82 * full.lean], [hit + .75, .24 * full.lean], [end - .2, 0]);
    const nod = curve([0, 0], [one, -4], [one + .18, -3.2], [two, -11], [burst - .01, -11.6], [hit, full.pitch], [hit + .16, .85 * full.pitch], [hit + .6, .2 * full.pitch], [end - .4, 0]);
    const lids = curve([.1, 0], [one, .3], [one + .2, .26], [two, .68], [burst, .85], [burst + .07, 1], [hit + .32, 1], [hit + .7, .25], [hit + .95, 0]), blinks = curve(...blinkAt(hit + 1.3));
    const squeeze = curve([burst - .04, 0], [burst + .09, 1], [hit + .3, .9], [hit + .75, 0]);
    const jaw = curve([0, 0], [one, .2], [one + .2, .14], [two, .5], [burst, .42], [burst + .09, .3], [hit + .1, .2], [hit + .5, 0]), turn = curve([one, 0], [burst, .5], [hit, 1], [hit + .3, 1], [end - .3, 0]);
    return { events: { inhale: 0, second: one + .2, burst, relief: hit + .4 }, end, full: { at: hit, ...full }, hand: { using: HOLLOW, distance: .017, at: [.004, -.008], contact: burst - .02, reach: .75, release: hit + .5, leave: .9, show: two },
      body: t => ({ lean: lean(t), twist: cover === 'elbow' ? -sign * 5 * turn(t) : 0, lift: much * (7 * breath(t - .05)) + 4 * turn(t), pitch: nod(t), yaw: aside.yaw * turn(t), tilt: aside.tilt * turn(t), eyes: { pitch: 6 * lids(t) },
        morphs: { jaw_open: much * jaw(t), expr_lip_part: .4 * jaw(t), expr_nose_wrinkle: .9 * tickle(t), expr_upper_lip_raise_l: .4 * tickle(t), expr_upper_lip_raise_r: .34 * tickle(t), expr_inner_brow_raise: .5 * clamp(breath(t), 0, 1), expr_brow_furrow: Math.max(.6 * tickle(t), squeeze(t)), blink: Math.max(lids(t), blinks(t)), expr_lid_tighten: Math.max(.6 * tickle(t), squeeze(t)), expr_nostril_flare: .5 * clamp(breath(t), 0, 1) } }) };
  },
  // Both arms go up beside the head with loose fists, elbows opening, while the
  // trunk bends back and to one side.
  stretch({ vary, much, sign }) {
    const top = vary(0, 1.9, 2.3), hold = vary(1, 1.1, 1.8), out = top + hold, end = out + vary(2, 1.9, 2.3), side = sign * vary(3, 6, 9);
    const up = curve([.05, 0], [.55 * top, .5], [top, 1], [out, 1.03], [out + .4, .86], [out + 1.05, .12], [end - .3, -.08], [end, 0]), lids = curve([.3, 0], [.8 * top, .75], [top, 1], [out, 1], [out + .7, .2], [out + .95, 0]);
    // A shiver of effort at the widest, smaller than a degree.
    const strain = curve([top - .3, 0], [top + .3, 1], [out - .1, 1], [out + .3, 0]), tremble = t => strain(t) * .35 * Math.sin(2 * Math.PI * 6.3 * t);
    const arm = (late, high, open) => {
      const go = keys => curve(...shifted(keys, late)), up = t => out + t;
      return { share: go([[0, 0], [.42 * top, 1], [up(.95), 1], [end - .1 - late, 0]]),
        abduct: go([[0, 22], [.45 * top, 52], [top, high], [out, high + 3], [up(.45), high - 28], [up(1.05), 38], [end - .1 - late, 16]]), raise: go([[0, 12], [.45 * top, 34], [top, 12], [out, 8], [up(.6), 26], [end - .1 - late, 8]]),
        twist: go([[0, 0], [.45 * top, 48], [top, 62], [out, 60], [up(.8), 30], [end - .1 - late, 0]]), flex: go([[0, 30], [.42 * top, 122], [.75 * top, 104], [top, open], [out, open - 7], [up(.5), open + 30], [up(1), 46], [end - .1 - late, 22]]),
        wrist: go([[0, 0], [.6 * top, 24], [top, -14], [out, -20], [up(.6), 6], [end - .1 - late, 0]]) };
    };
    const near = arm(.04, vary(4, 134, 142), vary(5, 24, 34)), far = arm(.16, vary(6, 120, 129), vary(7, 48, 62)), arms = sign > 0 ? { l: near, r: far } : { l: far, r: near };
    return { events: { rise: 0, peak: top, release: out, dropped: out + 1.05 }, end,
      body: t => ({ lean: -7 * much * up(t), twist: -.4 * side * up(t - .1), side: -side * much * up(t - .12), lift: 3 * much * up(t - .05) + 4 * tremble(t), pitch: -13 * much * up(t + .06), tilt: -.4 * side * up(t), eyes: { pitch: 0 },
        morphs: { blink: lids(t), expr_brow_furrow: .4 * strain(t), expr_lid_tighten: .5 * strain(t), jaw_open: .16 * clamp(up(t), 0, 1), expr_lip_stretch: .25 * strain(t), expr_neck_strain: .3 * strain(t) } }),
      arms: t => Object.fromEntries(Object.entries(arms).map(([s, a]) => [s, { share: clamp(a.share(t), 0, 1), joints: { shoulder: { raise: a.raise(t), abduct: 20 + (a.abduct(t) - 20) * (.75 + .25 * much) + tremble(t), twist: a.twist(t) }, elbow: { flex: a.flex(t) + tremble(t + .05) }, wrist: { flex: a.wrist(t) } } }])), fist: t => clamp(curve([.1, 0], [.5 * top, 1], [out + .3, 1], [end - .4, 0])(t), 0, 1) };
  },
  // Knuckles go round on the shut lids with the head bowed.
  rub_eyes({ vary, much, sign }) {
    const reach = .95, cycles = Math.round(vary(0, 3, 5)), period = vary(1, .4, .5), from = .12 + reach, off = from + cycles * period + .15, end = off + 1.15;
    const bow = curve([.05, 0], [from - .1, 1], [off, 1], [end, 0]), lids = curve([.3, 0], [from - .28, 1], [off + .32, 1], [off + .7, 0]), blinks = curve([off + .72, 0], ...shifted(blinkAt(off + .9), 0), [off + 1.19, 0]);
    const squeeze = curve([from - .3, 0], [from + .2, 1], [off, 1], [off + .45, 0]);
    return { events: { contact: from, release: off, open: off + .7 }, end, rub: { start: .12, reach, cycles, period, leave: .9, size: .0045 * (.6 + .4 * much) },
      body: t => ({ lean: 3 * bow(t), twist: 0, lift: 2 * bow(t), pitch: 10 * bow(t), tilt: sign * 5 * bow(t), eyes: { pitch: 0 },
        morphs: { blink: Math.max(lids(t), blinks(t)), expr_brow_furrow: .55 * squeeze(t), expr_lid_tighten: .4 * squeeze(t), expr_nose_wrinkle: .18 * squeeze(t) } }) };
  },
};

// Lay what the body does over the pose underneath.
function overlay(entry, { lean = 0, twist = 0, side = 0, lift = 0, protract = 0, pitch = 0, yaw = 0, tilt = 0, eyes = {}, morphs = {} }) {
  const joints = { ...entry.joints }, out = { ...entry, joints, morphs: { ...entry.morphs } }, { gaze } = entry, look = { pitch, yaw, tilt };
  joints.spine = sum(joints.spine, { lean, twist, side });
  for (const s of ['l', 'r']) joints['clavicle_' + s] = sum(joints['clavicle_' + s], { lift, protract });
  if (gaze && (gaze.headWeight ?? (joints.head || joints.neck ? 0 : 1)) > 0) {
    const aim = Array.isArray(gaze) || gaze.isVector3 ? { target: gaze } : gaze;
    out.gaze = { ...aim, headOffset: sum(aim.headOffset, look) };
  } else joints.head = sum(joints.head, look);
  if (!gaze) out.eyes = sum(entry.eyes, eyes);
  for (const [name, x] of Object.entries(morphs)) out.morphs[name] = clamp((out.morphs[name] ?? 0) + Math.max(0, x), 0, 1);
  return out;
}
// The same for one arm: joints of its own and how much of the arm they have.
function overArm(entry, s, { share, joints }, fingers, closed = 1) {
  if (!(share > 0)) return entry;
  const side = s === 'l' ? 'left' : 'right', own = entry.joints ?? {}, out = { ...entry, joints: { ...own }, armShare: { ...entry.armShare }, fingers: { ...entry.fingers } };
  const given = ['shoulder_', 'elbow_', 'wrist_'].some(name => own[name + s]), had = given ? entry.armShare?.[side] ?? 1 : 0;
  for (const [name, angles] of Object.entries(joints)) {
    // The collar moves on top of what it does already.
    if (name === 'clavicle') { out.joints['clavicle_' + s] = sum(own['clavicle_' + s], Object.fromEntries(Object.entries(angles).map(([key, x]) => [key, share * x]))); continue; }
    const before = own[name + '_' + s] ?? {}, now = out.joints[name + '_' + s] = {};
    // An arm that has joints underneath goes over from those.
    for (const key of new Set([...Object.keys(before), ...Object.keys(angles)])) now[key] = given ? (before[key] ?? 0) + share * ((angles[key] ?? 0) - (before[key] ?? 0)) : angles[key] ?? 0;
  }
  out.armShare[side] = had + (1 - had) * share;
  if (fingers && !entry.fingers?.[side]) out.fingers[side] = Object.fromEntries(Object.entries(fingers).map(([name, angles]) => [name, Object.fromEntries(Object.entries(angles).map(([key, x]) => [key, closed * x + (1 - closed) * (LOOSE[name]?.[key] ?? 0)]))]));
  return out;
}
const LOOSE = { index: { mcp: 24, pip: 26, dip: 12 }, middle: { mcp: 28, pip: 32, dip: 14 }, ring: { mcp: 30, pip: 34, dip: 16 }, pinky: { mcp: 30, pip: 34, dip: 16 }, thumb: { mcp: 8, ip: 12 } };
const LOOSE_FIST = { index: { mcp: 52, pip: 72, dip: 34 }, middle: { mcp: 58, pip: 78, dip: 38 }, ring: { mcp: 62, pip: 80, dip: 40 }, pinky: { mcp: 64, pip: 78, dip: 38 }, thumb: { mcp: 24, ip: 26 } };

// The bend of the elbow before the mouth: joint angles of an arm whose forearm
// or upper arm stands a few millimetres before the lips, close to the elbow, and
// that goes on past the cheek without touching the face. `entry` is the pose at the
// moment when the head has come down furthest.
const FACE = ['lips', 'nose', 'chin', 'cheek_l', 'cheek_r', 'jaw_l', 'jaw_r', 'brow_l', 'brow_r', 'temple_l', 'temple_r'];
// An arm by four angles: how far the upper arm points across the chest from
// straight ahead and how far up, how far the forearm rises on its way across, and the
// elbow. Returns the ways of both and the controls of the pose bridge.
function armOf([across, up, rise, flex], sign) {
  const [a, b, c, d] = [across, up, rise, flex].map(x => x * DEG), upper = new Vector3(-sign * Math.cos(b) * Math.sin(a), Math.sin(b), Math.cos(b) * Math.cos(a));
  const inward = new Vector3(-sign * Math.cos(a), 0, -Math.sin(a)), over = new Vector3(sign * Math.sin(b) * Math.sin(a), Math.cos(b), -Math.sin(b) * Math.cos(a));
  const fore = upper.clone().multiplyScalar(Math.cos(d)).addScaledVector(inward, Math.sin(d) * Math.cos(c)).addScaledVector(over, Math.sin(d) * Math.sin(c)), x = fore.clone().cross(upper).normalize(), y = upper.clone().negate();
  const e = new Euler().setFromRotationMatrix(new Matrix4().makeBasis(x, y, x.clone().cross(y)), 'ZXY');
  return { upper, fore, shoulder: { raise: -e.x / DEG, abduct: sign * e.z / DEG, twist: sign * e.y / DEG } };
}
const LEAST = [-25, -45, -50, 55], MOST = [58, 45, 60, 130];
function crook(human, s, entry, air) {
  const touch = createTouch(human), sign = s === 'l' ? 1 : -1, { bones } = human, at = name => bones[name].getWorldPosition(new Vector3());
  let x = [12, 5, 8, 100], radii;
  const joints = () => ({ shoulder: armOf(x, sign).shoulder, elbow: { flex: x[3] }, wrist: { flex: 6 }, clavicle: { lift: 9, protract: 5 } }), show = () => { human.setPose(overArm(entry, s, { share: 1, joints: joints() }, LOOSE)); human.root.updateMatrixWorld(true); };
  // How thick the dressed arm is near the elbow, measured on a straight arm, where
  // the forearm is not beside the upper arm.
  const width = (a, b) => { const line = b.clone().sub(a), long = line.length(), q = new Vector3(), far = []; line.normalize(); for (const { p } of armOutline(human.skeleton, s, false)()) { const h = q.copy(p).sub(a).dot(line) / long; if (h > .08 && h < .45) far.push(q.addScaledVector(line, -h * long).length()); } far.sort((a, b) => a - b); return far.length ? far[Math.floor(.8 * far.length)] : .05; };
  const bent = x[3];
  x[3] = 8;
  show();
  radii = { upper: width(at('lowerarm_' + s), at('upperarm_' + s)), fore: width(at('lowerarm_' + s), at('hand_' + s)) };
  x[3] = bent;
  for (let round = 0; round < 4; round++) {
    show();
    const { yaw = 0, pitch = 0, roll = 0 } = entry.root ?? {}, { lean = 0, twist = 0, side = 0 } = entry.joints.spine, turn = (axis, angle) => new Quaternion().setFromAxisAngle(axis, angle);
    const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1), chest = [turn(Y, yaw), turn(X, pitch), turn(Y, roll), turn(X, lean * DEG), turn(Y, twist * DEG), turn(Z, -side * DEG)].reduce((a, b) => a.multiply(b)), back = chest.clone().invert();
    const shoulder = at('upperarm_' + s), elbow = at('lowerarm_' + s), wrist = at('hand_' + s), knuckle = at('middle_01_' + s), upper = shoulder.distanceTo(elbow), fore = elbow.distanceTo(wrist), palm = wrist.distanceTo(knuckle);
    const face = FACE.map(name => { const spot = touch.resolve(touch.anchor(name, s), s), m = bones[spot.bone].matrixWorld; return { name, p: spot.point.clone().applyMatrix4(m).sub(shoulder).applyQuaternion(back), out: spot.normal.clone().transformDirection(m).applyQuaternion(back) }; }), mouth = face[0].p, nose = face[1].p, ahead = face[0].out.clone().addScaledVector(Y.clone().applyQuaternion(back), .55).normalize();
    const near = (p, a, b) => { const line = b.clone().sub(a), u = clamp(p.clone().sub(a).dot(line) / line.lengthSq(), 0, 1); return { u, far: p.distanceTo(a.clone().addScaledVector(line, u)) }; };
    const cost = x => {
      const arm = armOf(x, sign), e = arm.upper.clone().multiplyScalar(upper), f = arm.fore, w = e.clone().addScaledVector(f, fore), k = w.clone().addScaledVector(f, 1.8 * palm), { raise, abduct, twist } = arm.shoulder;
      let bad = 0;
      // The tip of the nose goes into the sleeve on either side of the elbow and
      // the lips come close behind it. The arm stays a little high,
      // so that it hides the mouth of a bowed face.
      const sleeve = mouth => [[e.clone().multiplyScalar(.45), e, radii.upper], [e, e.clone().addScaledVector(f, .35 * fore), radii.fore]].map(([a, b, r]) => { const line = b.clone().sub(a), u = clamp(mouth.clone().sub(a).dot(line) / line.lengthSq(), 0, 1), to = a.clone().addScaledVector(line, u).sub(mouth); return { gap: to.length() - r - air, front: to.normalize().dot(ahead) }; });
      const nearest = point => { const [a, b] = sleeve(point); return a.gap < b.gap ? a : b; }, tip = nearest(nose), lips = nearest(mouth);
      bad += 6e4 * tip.gap ** 2 + 3e4 * Math.max(0, lips.gap - .012) ** 2 + 60 * (1 - tip.front) ** 2;
      for (const { p, name } of face) {
        const rest = name === 'lips' || name === 'nose' ? 0 : .004;
        bad += 6e4 * Math.max(0, radii.fore + rest - near(p, e, w).far) ** 2 + 6e4 * Math.max(0, radii.upper + rest - near(p, e.clone().multiplyScalar(.3), e).far) ** 2 + 4e4 * Math.max(0, .045 - near(p, w, k).far) ** 2;
      }
const over = twist - limitRoll(s, turn(Z, sign * abduct * DEG).multiply(turn(X, -raise * DEG)), twist);
      return bad + (over / 8) ** 2 + .12 * (((x[0] - 12) / 15) ** 2 + ((x[1] - 5) / 12) ** 2 + ((x[2] - 8) / 15) ** 2 + ((x[3] - 100) / 14) ** 2);
    };
    let found = Infinity;
    for (const from of [[12, 5, 8, 100], [35, 5, 20, 85], [0, 15, 0, 110]]) {
      let now = from, best = cost(now);
      for (let step = 16; step > .1; step /= 2) for (let again = true; again;) {
        again = false;
        for (let k = 0; k < 4; k++) for (const way of [-1, 1]) {
          const tried = now.slice();
          tried[k] += way * step;
          if (tried.some((y, i) => y < LEAST[i] || y > MOST[i])) continue;
          const bad = cost(tried);
          if (bad < best - 1e-7) { [now, best, again] = [tried, bad, true]; }
        }
      }
      if (best < found) [x, found] = [now, best];
    }
  }
  return joints();
}

// `kind` is one of PHYSIO_GESTURES. `hand` is the one that covers the mouth or rubs, or
// 'both' for the eyes, and the side to which a stretch leans away. `cover` says
// what comes before the mouth: 'hand', 'elbow' or false. `intensity` from .3 to 1.2
// scales how far the body goes. `pose` is the entry underneath or a
// function of time; by default the one on show. Returns `duration`, `events`
// in seconds and `pose(t)`, which is the pose underneath before and after.
export function planGesture(human, options = {}) {
  checkObjectOptions(options, ['kind', 'hand', 'cover', 'start', 'intensity', 'seed', 'pose']);
  const { kind, hand = 'right', start = 0, intensity = 1, seed = 0, pose: given } = options, cover = options.cover ?? COVERS[kind];
  if (!PHYSIO_GESTURES.includes(kind)) throw new RangeError(`Unknown gesture ${kind}. Expected ${PHYSIO_GESTURES.join(', ')}`);
  if (!['left', 'right', ...kind === 'rub_eyes' ? ['both'] : []].includes(hand)) throw new RangeError('Expected hand as left or right' + (kind === 'rub_eyes' ? ' or both' : ''));
  if (![false, 'hand', 'elbow'].includes(cover)) throw new RangeError('Expected cover as hand, elbow or false');
  if (cover && !COVERS[kind]) throw new RangeError(`Nothing to cover in ${kind}. Leave cover out`);
  if (!Number.isFinite(start)) throw new RangeError('Expected `start` in seconds');
  if (!(intensity >= .3 && intensity <= 1.2)) throw new RangeError('Expected intensity from 0.3 to 1.2');
  if (given !== undefined && typeof given !== 'function' && (!given || typeof given !== 'object')) throw new TypeError('Expected pose as an entry or a function of seconds');
  adultsOnly(human, 'Physiological gestures');
  const pose = given ?? human.state?.pose ?? { surfaceY: 0 };
  const under = typeof pose === 'function' ? pose : () => pose, s = hand === 'left' ? 'l' : 'r', sign = s === 'l' ? 1 : -1, key = keyOf('physio ' + kind + ' ' + seed);
  const vary = (channel, from, to) => from + (to - from) * draw(key, channel), plan = KINDS[kind]({ vary, much: intensity, sign: hand === 'both' ? 0 : sign, cover });
  // Parts that lead or lag still begin and end with the gesture.
  const gate = curve([0, 0], [.12, 1], [plan.end - .35, 1], [plan.end, 0]), scaled = (x, by) => typeof x === 'number' ? x * by : Object.fromEntries(Object.entries(x).map(([key, y]) => [key, scaled(y, by)]));
  const over = t => overlay(under(start + t), scaled(plan.body(t), gate(t))), saved = human.state?.pose;
  let end = plan.end, covered = null, arms = plan.arms;
  if (cover === 'hand') {
    // Measured with the mouth at its widest, so that the jaw has room behind the
    // hand from the first moment to the last.
    const { using, distance, at, contact, reach, release, leave, show } = plan.hand;
    const target = at.slice();
    if (kind === 'yawn') {
      human.setPose(over(show));
      const opening = human.mouth?.opening * human.meta.mouth?.scale;
      // The lip anchor can stay near the upper rim while the jaw drops.
      target[1] -= .55 * (Number.isFinite(opening) ? opening : .035 * intensity);
    }
    covered = createTouch(human).plan({ hand, place: { before: 'lips', distance, at: target }, using, start: Math.max(0, contact - reach), reach: Math.min(reach, contact), hold: release - contact, leave, nod: false }, { pose: () => over(show) });
  } else if (kind === 'rub_eyes') {
    const { start, reach, cycles, period, leave, size } = plan.rub, round = Array.from({ length: 8 }, (_, k) => [size * Math.cos(k * Math.PI / 4), size * .8 * Math.sin(k * Math.PI / 4)]);
    const eye = name => new Vector3().setFromMatrixPosition(human.skeleton.boneInverses[human.skeleton.bones.indexOf(human.bones[name])].clone().invert());
    const half = .5 * eye('eye_l').distanceTo(eye('eye_r'));
    const offset = [-.75 * half, -.003];
    covered = createTouch(human).plan((hand === 'both' ? ['left', 'right'] : [hand]).map((hand, i) => ({ hand, place: 'eye', offset, using: RUB, path: round, loop: true, cycles, period: period * (1 + .05 * i), start: start + .06 * i, reach, leave, nod: false })), { pose: () => over(start + reach + .3) });
  } else if (cover === 'elbow') {
    const { at, ...most } = plan.full, body = plan.body(at), joints = crook(human, s, overlay(under(start + at), { ...body, ...most }), .004), from = Math.max(0, at - 1.05);
    const share = curve([from, 0], [at - .12, 1], [plan.end - 1.05, 1], [plan.end - .1, 0]), bend = curve([from, 0], [at - .3, 1], [plan.end - .9, 1], [plan.end - .1, 0]);
    // The elbow bends a little ahead of the shoulder, so the forearm comes up
    // before the chest and not through the chin.
    arms = t => ({ [s]: { share: clamp(share(t), 0, 1), joints: { ...joints, shoulder: { ...joints.shoulder, raise: joints.shoulder.raise * (.8 + .2 * bend(t)) } } } });
  }
  if (covered) end = Math.max(end, covered.duration);
  if (saved) human.setPose(saved);
  return {
    duration: start + end,
    events: { start, ...Object.fromEntries(Object.entries(plan.events).map(([name, t]) => [name, start + t])), ...(covered && { contact: start + covered.tracks[0].contact, release: start + covered.tracks[0].release }), end: start + end },
    ...(covered && { reached: covered.tracks.every(track => track.reached) }),
    pose(t) {
      if (!Number.isFinite(t)) throw new TypeError('Expected seconds');
      const now = t - start;
      if (now <= 0 || t >= start + end) return under(t);
      let entry = over(now);
      if (arms) for (const [s, arm] of Object.entries(arms(now))) entry = overArm(entry, s, arm, LOOSE_FIST, plan.fist ? plan.fist(now) : .7);
      return nameReflex(covered ? covered.pose(now, entry) : entry, kind);
    },
  };
}
