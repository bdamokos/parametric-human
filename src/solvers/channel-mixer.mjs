// Who owns which part of the body, and when. Claims are plain records on a
// timeline, so ownership at a given second never depends on the frames before
// it. Values are pose entries as taken by figure.setPose. Seconds throughout.
import { reflexOf } from '../shared/pose-names.mjs';
import { sight, throughHead } from './sightline.mjs';

const finite = (x, name) => {
  if (!Number.isFinite(x)) throw new TypeError('Expected finite ' + name);
  return x;
};
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
// Quintic, so that value, speed and acceleration all start and end at rest.
// Rounding can carry the polynomial past 1, so clamp the result as well.
const ease = x => {
  const u = clamp(x, 0, 1);
  return Math.min(1, u * u * u * (10 + u * (6 * u - 15)));
};

// Default seconds to take a region over. A lid can change hands faster than a
// torso. Letting go takes twice as long, as nothing presses. A face is slower
// still: a smile needs the better part of a second to come back.
export const CHANNEL_REGIONS = Object.freeze({
  mouth: .16, brows: .2, eyelids: .12, nose: .16, throat: .24, blood: 2, gaze: .16, head: .36,
  spine: .6, pelvis: 1, arm_l: .7, arm_r: .7, legs: 1, root: 1, hand_l: .7, hand_r: .7, controls: .3, other: .3,
});
const returning = { mouth: .9, brows: .8, eyelids: .5, nose: .8, throat: .6 };
const letGo = region => returning[region] ?? 2 * CHANNEL_REGIONS[region];
// The muscles that lift the corners of the mouth and the cheeks leave the lips
// and the jaw free, so a person can speak through a smile. Cheeks full of air or
// sucked in belong to the lips that hold them.
const undertones = /smile|laugh|smirk|dimpler|cheek(?!_(?:puff|suck))/;
// What bares the teeth in anger or pushes the chin up before tears shows in a speaking mouth too,
// as far as the lips are free: not where they shut or lie on the teeth, and less where they round.
const strains = /upper_lip_raise|lower_lip_depress|chin_frown/;
const holding = ['expr_lip_seal', 'expr_lip_press', 'expr_lip_tuck'];
// Nobody laughs or cries out with a fifth of the face. Strong feelings keep this power of the share, which makes .2 to .5.
const STRONG = .43;
const squeezes = ['expr_smile_duchenne', 'expr_laugh'], SQUEEZE = .3; // How far the lids close for what speech takes of these.
const SMILE = 1.6; // Seconds until a speaker's smile has gone down to its share.
const slowest = Math.max(...Object.keys(CHANNEL_REGIONS).map(letGo));
const groups = {
  face: ['mouth', 'brows', 'eyelids', 'nose', 'throat', 'blood'],
  shoulders: ['shoulder_l', 'shoulder_r'],
  arms: ['arm_l', 'arm_r'],
  hands: ['hand_l', 'hand_r'],
  torso: ['spine', 'pelvis'],
};
const arm = /^(?:shoulder|elbow|wrist)_([lr])$/, leg = /^(?:hip|knee|ankle)_[lr]$/;
const finger = /^(?:thumb|index|middle|ring|pinky|fingers?)(?:_\w+)?_([lr])$/;
const collar = /^clavicle_[lr]$/;
const isJoint = name => arm.test(name) || collar.test(name) || leg.test(name) || finger.test(name) || /^(?:head|neck|spine|pelvis)$/.test(name);
const plain = new Set(['blink', 'smile', 'pupilSize']);

// Region of a joint control or expression target. Expression targets sort by
// the part of the face in their name, in snake_case or camelCase, so a new one
// needs no entry here. A name that says nothing is `other`: no region claim
// reaches it until the mixer's `regions` says where it belongs.
const face = [
  ['brows', /brow/i], ['eyelids', /blink|lid|squint|eyewide/i], ['gaze', /^(?:eyelook|pupil)/i], ['nose', /nose|nostril/i],
  ['throat', /neck|throat|swallow/i],
  ['mouth', /mouth|lip|jaw|smile|laugh|smirk|dimpler|cheek|chin|tongue|teeth|tooth|viseme/i],
];
export function channelRegion(name) {
  const side = arm.exec(name);
  if (side) return 'arm_' + side[1];
  if (leg.test(name)) return 'legs';
  if (collar.test(name)) return 'spine'; // the ribs lift the shoulders with each breath
  const digit = finger.exec(name);
  if (digit) return 'hand_' + digit[1];
  if (name === 'neck') return 'head';
  if (Object.hasOwn(CHANNEL_REGIONS, name)) return name;
  return face.find(([, words]) => words.test(name))?.[0] ?? 'other';
}

function selector(names, known = {}) {
  const list = typeof names === 'string' ? [names] : [...names];
  if (!list.length) throw new RangeError('Expected at least one channel');
  const regions = new Set(), exact = new Set();
  for (const name of list) {
    if (typeof name !== 'string') throw new TypeError('Expected channel names');
    for (const part of groups[name] ?? [name]) {
      if (Object.hasOwn(CHANNEL_REGIONS, part)) regions.add(part);
      else if (isJoint(part) || plain.has(part) || Object.hasOwn(known, part) || /[_A-Z\d]/.test(part)) exact.add(part);
      else throw new RangeError('Unknown channel ' + name);
    }
  }
  return { list, covers: (name, region) => exact.has(name) || regions.has(region) };
}

// Fixed ownership: channel names, or shares by name. Returns the share of a channel.
export function channelMask(owned) {
  const entries = Array.isArray(owned) || typeof owned === 'string' ? [[owned, 1]] : Object.entries(owned);
  const parts = entries.map(([names, share]) => {
    if (!(finite(share, 'share') >= 0 && share <= 1)) throw new RangeError('Expected a share from 0 to 1');
    return { covers: selector(names).covers, share };
  });
  return (name, region = channelRegion(name)) => parts.reduce((most, { covers, share }) => covers(name, region) ? Math.max(most, share) : most, 0);
}

const mix = (a, b, w) => w === 1 ? b : a + (b - a) * w;
const mixShare = (a, b, w) => clamp(mix(a, b, w), 0, 1);
function mixControls(below = {}, above = {}, w) {
  const out = { ...below };
  for (const key of new Set([...Object.keys(below), ...Object.keys(above)])) out[key] = mix(below[key] ?? 0, above[key] ?? 0, w);
  return out;
}
function addControls(below = {}, above = {}, w) {
  const out = { ...below };
  for (const [key, value] of Object.entries(above)) out[key] = (below[key] ?? 0) + w * value;
  return out;
}

const list = p => p.isVector3 ? [p.x, p.y, p.z] : p.isQuaternion ? [p.x, p.y, p.z, p.w] : [...p];
const mixPoints = (a, b, w) => a.map((x, i) => mix(x, b[i], w));
function mixTurns(a, b, w) {
  const sign = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
  const q = a.map((x, i) => mix(x, sign * b[i], w)), length = Math.sqrt(q.reduce((sum, x) => sum + x * x, 0));
  return q.map(x => x / length);
}

// The eyes and the head each follow a world point, controls of their own, or
// something in between while the owner changes. `weight` is the share of the
// point. An explicit head pose switches head aim off, as in the pose bridge.
function readAims({ gaze, eyes, joints = {} }) {
  if (gaze == null) return { eye: { weight: 0 }, head: { weight: 0 } };
  const { target, headShare = 1, weight = eyes ? 0 : 1, headWeight = joints.head || joints.neck ? 0 : 1, headTarget = target, headOffset, eyeOffset }
    = Array.isArray(gaze) || gaze.isVector3 ? { target: gaze } : gaze;
  return { eye: { target: list(target), weight, offset: eyeOffset }, head: { target: list(headTarget), share: headShare, weight: headWeight, offset: headOffset } };
}
// Returns the new aim and how far the controls beside it have to move.
function mixAim(below, above, w) {
  const weight = mixShare(below.weight, above.weight, w), part = weight > 0 ? Math.min(1, w * above.weight / weight) : 0;
  const pick = (key, blend) => below[key] === undefined || !below.weight ? above[key] ?? below[key]
    : above[key] === undefined || !above.weight ? below[key] : blend(below[key], above[key], part);
  return { aim: { weight, target: pick('target', mixPoints), share: pick('share', mix),
    ...(below.offset || above.offset) && { offset: mixControls(below.offset, above.offset, w) } },
    controls: weight < 1 ? Math.min(1, w * (1 - above.weight) / (1 - weight)) : 0 };
}
function writeAims(pose, { eye, head }, eyes, steady, line) {
  delete pose.gaze;
  delete pose.eyes;
  if (eye.weight > 0 || head.weight > 0) {
    const target = eye.weight > 0 ? eye.target : head.target;
    pose.gaze = { target, weight: eye.weight, headWeight: head.weight, headShare: head.share ?? 1 };
    if (eye.weight > 0 && eye.offset) pose.gaze.eyeOffset = eye.offset;
    if (head.weight > 0) {
      pose.gaze.headTarget = head.target;
      if (head.offset) pose.gaze.headOffset = head.offset;
      if (steady > 0) Object.assign(pose.gaze, { steady }, line && { line });
    }
  }
  if (eyes && eye.weight < 1) pose.eyes = eyes;
}

// What two hand targets ask of a shoulder beyond its rhythm.
const mixShoulders = (a, b, u) => ({ lift: mix(a?.lift ?? 0, b?.lift ?? 0, u), protract: mix(a?.protract ?? 0, b?.protract ?? 0, u) });

// Fingers held at angles go from the one shape to the other with the wrist.
function mixGrasp(a, b, u) {
  if (a?.type !== 'angles' || b?.type !== 'angles') return b;
  return { type: 'angles', angles: Object.fromEntries([...new Set([...Object.keys(a.angles), ...Object.keys(b.angles)])].map(digit =>
    [digit, mixControls(a.angles[digit], b.angles[digit], u)])) };
}

// A wrist target fades in over whatever the arm was doing, so it carries its
// own weight. Two targets blend with each other first.
function mixHand(below, above, w) {
  if (!above) return below && { ...below, weight: below.weight * (1 - w) };
  const top = { ...above, weight: above.weight ?? 1 };
  if (!below) return { ...top, weight: top.weight * w };
  // Touches on different places have no way between them in one frame. The arm
  // goes from one to the other joint by joint.
  const near = (a, b) => Math.hypot(...a.map((x, i) => x - b[i])) < .06;
  if ((below.digits || top.digits) && !(below.digits && top.digits && below.frame === top.frame && near(below.position, top.position))) {
    return { ...top, weight: top.weight * w, under: below };
  }
  const weight = mixShare(below.weight, top.weight, w), u = weight > 0 ? Math.min(1, w * top.weight / weight) : 1;
  // Only the arm solver knows how two joints stand to each other.
  if (below.over || (below.frame ?? null) !== (top.frame ?? null)) return u === 1 ? { ...top, weight } : u ? { ...top, weight, share: u, over: below, ...top.grasp && { grasp: mixGrasp(below.grasp, top.grasp, u) } } : { ...below, weight };
  const out = { ...(u < .5 ? below : top), weight, position: mixPoints(list(below.position), list(top.position), u) };
  if (below.grasp?.type === 'angles' && top.grasp?.type === 'angles') out.grasp = mixGrasp(below.grasp, top.grasp, u);
  if (below.quaternion && top.quaternion) out.quaternion = mixTurns(list(below.quaternion), list(top.quaternion), u);
  if (top.digits) out.digits = mixPoints(below.digits, top.digits, u);
  for (const key of ['palmNormal', 'fingerDir', 'elbowPole']) {
    if (below[key] && top[key]) out[key] = mixPoints(list(below[key]), list(top[key]), u);
  }
  if (below.force || top.force) out.force = mixPoints(list(below.force ?? [0, 0, 0]), list(top.force ?? [0, 0, 0]), u);
  if (below.shoulder || top.shoulder) out.shoulder = mixShoulders(below.shoulder, top.shoulder, u);
  if (below.contact !== undefined || top.contact !== undefined) out.contact = mix(below.contact ?? 0, top.contact ?? 0, u);
  return out;
}

const nearest = turn => turn - 2 * Math.PI * Math.floor(turn / (2 * Math.PI) + .5);
const sides = [['l', 'left'], ['r', 'right']], armJoints = ['shoulder_', 'elbow_', 'wrist_'];

// Stack frames over a pose, first to last. Each step is
// { frame, mode, weight(channel, region), undertone }. `undertone` is the share
// of a smile below that shines through an owned mouth. A channel the owner leaves out is
// at rest, except `root`, `blood`, `pupilSize` and `controls`, which stay as they were.
// `regions` places targets whose names say nothing.
export function composeChannels(pose, steps, { regions = {} } = {}) {
  const regionOf = name => regions[name] ?? channelRegion(name);
  const out = { ...pose, joints: { ...pose.joints }, morphs: { ...pose.morphs } };
  const { joints, morphs } = out, hands = { ...pose.hands }, cover = {}, offset = {};
  for (const [side, name] of sides) {
    cover[side] = armJoints.some(joint => joints[joint + side]) ? pose.armShare?.[name] ?? 1 : 0;
    offset[side] = { ...pose.armOffset?.[name] };
    // An arm without a share hangs, whatever its controls say.
    if (pose.armShare?.[name] === 0) for (const joint of armJoints) delete joints[joint + side];
    if (hands['hand_' + side]) hands['hand_' + side] = { weight: 1, ...hands['hand_' + side] };
  }
  let aims = readAims(pose), eyes = pose.eyes, tongue = pose.tongue, mouth = pose.mouth, looks = 0, aimed = 0, moved = false;
  // How far the head turns to a target is up to the pose bridge.
  const headKnown = !aims.head.weight, mood = { ...morphs };
  const names = kind => new Set([pose, ...steps.map(step => step.frame)].flatMap(entry => Object.keys(entry[kind] ?? {})));
  const targets = names('morphs'), limbs = names('joints');
  // How broadly the mood smiles, and how far the eyelids are still its own above the words.
  let smiles = 0, lids = 1;

  for (const { frame, mode, weight, undertone = 0 } of steps) {
    const adds = mode === 'add', above = frame.joints ?? {};
    // Lips that round draw the corners in, against the smile. A felt smile stays,
    // or the lower lids would twitch with every round vowel.
    const said = name => frame.morphs?.[name] ?? 0, round = .75 * clamp(1.6 * (said('expr_lip_pucker') + said('expr_lip_funnel')), 0, 1);
    const free = 1 - clamp(Math.max(...holding.map(said)), 0, 1), broad = ease((Math.max(mood.expr_smile_duchenne ?? 0, mood.smile ?? 0) - .5) / .45);
    const kept = undertone ** mix(1, STRONG, broad), strained = undertone ** STRONG * free;
    for (const name of targets) {
      const w = weight(name, regionOf(name)), below = morphs[name] ?? 0, value = frame.morphs?.[name] ?? 0;
      // The smile comes from the mood, so sentences in a row do not wear it down.
      const part = !undertone ? 0 : undertones.test(name) ? kept : strains.test(name) ? strained : 0;
      const through = part && part * (mood[name] ?? 0) * (1 - clamp(value, 0, 1)) * (squeezes.includes(name) ? 1 : 1 - round);
      if (!w) continue;
      // Two blinks at once close the lids once.
      morphs[name] = adds ? Math.min(1, below + w * value) : mix(below, value + through, w);
      if (!undertone) mood[name] = adds ? Math.min(1, (mood[name] ?? 0) + w * value) : mix(mood[name] ?? 0, value, w);
    }
    if (!adds) {
      if (undertone && weight('expr_smile_duchenne', 'mouth')) smiles = broad;
      else if (smiles) lids *= 1 - weight('expr_lid_tighten', regionOf('expr_lid_tighten'));
    }
    const spoken = weight('tongue', 'mouth');
    if (spoken && (tongue || frame.tongue)) tongue = (adds ? addControls : mixControls)(tongue, frame.tongue, spoken);
    if (spoken && (mouth || frame.mouth)) mouth = (adds ? addControls : mixControls)(mouth, frame.mouth, spoken);

    // An arm nobody controls hangs freely, and the pose bridge fades it out by
    // its share. So the first controls it gets arrive whole, not faded twice.
    // `armOffset` is what additive layers put on top of the hang itself.
    for (const [side, name] of sides) {
      const own = armJoints.map(joint => weight(joint + side, 'arm_' + side)), most = Math.max(...own);
      if (!most) continue;
      if (adds) {
        armJoints.forEach((joint, i) => {
          const value = above[joint + side];
          if (!value || !own[i]) return;
          offset[side][joint + side] = addControls(offset[side][joint + side], value, own[i]);
          if (cover[side]) joints[joint + side] = addControls(joints[joint + side], value, own[i]);
        });
        continue;
      }
      for (const joint in offset[side]) offset[side][joint] = mixControls(offset[side][joint], {}, most);
      const controlled = armJoints.some(joint => above[joint + side]) ? frame.armShare?.[name] ?? 1 : 0;
      cover[side] = mixShare(cover[side], controlled, most);
      armJoints.forEach((joint, i) => {
        const name = joint + side;
        if (!cover[side]) delete joints[name];
        else if (controlled && (joints[name] || above[name])) {
          joints[name] = mixControls(joints[name], above[name], Math.min(1, own[i] * controlled / cover[side]));
        }
      });
    }

    const given = adds ? null : readAims(frame), h = weight('head', 'head'), g = weight('gaze', 'gaze');
    let turn = h;
    if (h && !adds) {
      const { aim, controls } = mixAim(aims.head, given.head, h);
      aims.head = aim;
      turn = controls;
      aimed = mix(aimed, given.head.weight ? 1 : 0, h);
    }
    for (const name of limbs) {
      if (arm.test(name)) continue;
      const own = weight(name, regionOf(name));
      if (!own) continue;
      // A nod also rides on a head that follows a target.
      if (adds && aims.head.weight && (name === 'head' || name === 'neck')) {
        aims.head = { ...aims.head, offset: addControls(aims.head.offset, above[name], own) };
      }
      const w = !adds && (name === 'head' || name === 'neck') ? turn * own / (h || own) : own;
      if (/^(?:head|neck|spine)$/.test(name)) moved = true;
      if (joints[name] || above[name]) joints[name] = (adds ? addControls : mixControls)(joints[name], above[name], w);
    }

    if (g && adds) {
      eyes = addControls(eyes, frame.eyes, g);
      if (aims.eye.weight && frame.eyes) aims.eye = { ...aims.eye, offset: addControls(aims.eye.offset, frame.eyes, g) };
    }
    else if (g) {
      const { aim, controls } = mixAim(aims.eye, given.eye, g);
      aims.eye = aim;
      if (aim.weight < 1) eyes = mixControls(eyes, frame.eyes, controls);
      looks = mix(looks, 1, g);
    }

    const reflex = reflexOf(frame);
    if (reflex && [...Object.keys(frame.morphs ?? {}), ...Object.keys(above)].some(name => weight(name, regionOf(name)))) out.reflex = reflex;
    const flush = frame.blood && weight('blood', 'blood');
    if (flush) out.blood = (adds ? addControls : mixControls)(out.blood, frame.blood, flush);

    if (frame.pupilSize !== undefined) {
      const w = weight('pupilSize', 'gaze'), below = out.pupilSize ?? .36;
      if (w) out.pupilSize = adds ? below + w * frame.pupilSize : mix(below, frame.pupilSize, w);
    }
    for (const [name, value] of Object.entries(frame.controls ?? {})) {
      const w = weight(name, regions[name] ?? 'controls'), below = out.controls?.[name];
      if (!w) continue;
      // Switches cannot fade, so they flip halfway.
      const next = typeof value !== 'number' ? w < .5 ? below : value : adds ? (below ?? 0) + w * value : mix(below ?? 0, value, w);
      out.controls = { ...out.controls, [name]: next };
    }

    const r = weight('root', 'root');
    if (r && frame.root) {
      const below = out.root ?? {}, { yaw = 0 } = below;
      out.root = adds ? addControls(below, frame.root, r) : mixControls(below, { ...below, ...frame.root }, r);
      if (!adds && frame.root.yaw !== undefined) out.root.yaw = yaw + r * nearest(frame.root.yaw - yaw);
    }
    if (!adds) for (const [side] of sides) {
      const name = 'hand_' + side, w = weight(name, name);
      if (w) hands[name] = mixHand(hands[name], frame.hands?.[name], w);
    }
    // There is no way between two places on the lap, so a hand changes over halfway.
    if (!adds && frame.handRest) for (const [side, name] of sides) {
      if (weight('hand_' + side, 'hand_' + side) >= .5) out.handRest = { ...out.handRest, [name]: frame.handRest[name] };
    }
  }

  // The cheeks of a broad smile and a laugh squeeze the eyes, and words do not open them. Counted
  // once, however many sentences overlap.
  if (smiles) morphs.expr_lid_tighten = (morphs.expr_lid_tighten ?? 0) + SQUEEZE * smiles * lids * squeezes.reduce((sum, name) => sum + Math.max(0, (mood[name] ?? 0) - (morphs[name] ?? 0)), 0);
  for (const name in morphs) morphs[name] = clamp(morphs[name], 0, 1);
  if (mouth) out.mouth = { side: clamp(mouth.side ?? 0, -6, 6), swallow: clamp(mouth.swallow ?? 0, 0, 1) };
  if (tongue) out.tongue = Object.fromEntries(Object.entries(tongue).map(([name, value]) => [name, clamp(value, 0, 1)]));
  if (out.blood) out.blood = Object.fromEntries(Object.entries(out.blood).map(([name, value]) => [name, clamp(value, 0, 1)]));
  // The head can move under the eyes without taking the gaze along. Beyond a
  // glance the eyes give in and travel with it.
  const bridged = headKnown && aims.head.weight > 0 && (moved || aimed > 0);
  const line = (moved || bridged) && looks < 1 && aims.eye.weight < 1 ? sight(pose.joints, eyes ?? {}) : null;
  if (line && !bridged) {
    const { yaw = 0, pitch = 0 } = eyes ?? {}, to = throughHead(joints, line);
    const hold = x => 20 * x / Math.sqrt(400 + x * x);
    eyes = { yaw: yaw + (1 - looks) * hold(to.yaw - yaw), pitch: pitch + (1 - looks) * hold(to.pitch - pitch) };
  }
  writeAims(out, aims, eyes, (bridged ? 1 : aimed) * (1 - looks), bridged && line);
  delete out.armShare;
  delete out.armOffset;
  delete out.hands;
  // An arm that has let go altogether hangs like one that nobody holds.
  for (const [side, name] of sides) if (!cover[side] && pose.armShare?.[name] !== undefined) {
    for (const joint of armJoints) delete joints[joint + side];
    if (out.fingers) delete (out.fingers = { ...out.fingers })[name];
  }
  const shares = sides.filter(([side]) => cover[side] > 0 && cover[side] < 1);
  if (shares.length) out.armShare = Object.fromEntries(shares.map(([side, name]) => [name, cover[side]]));
  const lifted = sides.filter(([side]) => cover[side] < 1 && Object.keys(offset[side]).length);
  if (lifted.length) out.armOffset = Object.fromEntries(lifted.map(([side, name]) => [name, offset[side]]));
  const held = Object.entries(hands).filter(([, hand]) => hand?.weight > 0);
  if (held.length) out.hands = Object.fromEntries(held);
  return out;
}

const share = (x, name) => {
  if (!(finite(x, name) >= 0 && x <= 1)) throw new RangeError('Expected ' + name + ' from 0 to 1');
  return x;
};
const duration = (x, name) => {
  if (x !== undefined && !(finite(x, name) >= 0)) throw new RangeError('Expected a nonnegative ' + name);
  return x;
};
// How the figure stands and how large it is belongs to one pose, not to a mix.
const mixable = new Set(['root', 'joints', 'armShare', 'armOffset', 'hands', 'handRest', 'gaze', 'eyes', 'pupilSize', 'morphs', 'tongue', 'mouth', 'blood', 'controls', 'reflex']);

// Claims by the time they cover, so that a frame only reads the ones around
// it. Longer claims go into wider slots, eight times wider at each level.
function timeline(order) {
  const slots = new Map(), levels = new Map(), spans = new Map();
  let cached = null;
  const place = (level, t) => Math.floor(t / (4 * 8 ** level));
  function keys(from, to) {
    if (!Number.isFinite(to - from)) return ['open'];
    let level = 0;
    while (place(level, to) - place(level, from) > 8) level++;
    const first = place(level, from), out = [];
    for (let slot = first; slot <= place(level, to); slot++) out.push(level + ':' + slot);
    return out;
  }
  return {
    set(claim, from, to) {
      for (const key of spans.get(claim) ?? []) {
        const left = slots.get(key).filter(c => c !== claim), level = key.split(':')[0];
        if (left.length) slots.set(key, left);
        else {
          slots.delete(key);
          levels.set(level, levels.get(level) - 1);
        }
      }
      const now = keys(from, to);
      for (const key of now) {
        if (!slots.has(key)) levels.set(key.split(':')[0], (levels.get(key.split(':')[0]) ?? 0) + 1);
        slots.set(key, [...slots.get(key) ?? [], claim]);
      }
      spans.set(claim, now);
      cached = null;
    },
    // Lowest first.
    at(t) {
      const slot = place(0, t);
      if (cached?.slot !== slot) {
        const near = [...slots.get('open') ?? []];
        for (const [level, count] of levels) if (level !== 'open' && count) near.push(...slots.get(level + ':' + place(+level, t)) ?? []);
        cached = { slot, near: near.sort(order) };
      }
      return cached.near;
    },
  };
}

// layers: { name: { priority, mode: 'replace' | 'add', undertone, wander, frames } }.
// `regions` places expression targets and plugin controls whose names say
// nothing: { my_target: 'mouth' }. `log` restores a session saved from
// mixer.log. With `live`, nothing can change a moment that was already drawn:
// a claim or release that arrives late starts from the last frame.
export function createChannelMixer({ layers = {}, regions = {}, log = [], live = false } = {}) {
  for (const [name, region] of Object.entries(regions)) {
    if (!Object.hasOwn(CHANNEL_REGIONS, region)) throw new RangeError('Unknown region ' + region + ' for ' + name);
  }
  const regionOf = name => regions[name] ?? channelRegion(name);
  const known = new Map(), sources = new Map(), claims = [];
  // Between equals, the claim that starts later goes on top.
  const index = timeline((a, b) => a.priority - b.priority || a.at - b.at || a.id - b.id);
  let drawn = -Infinity;

  // Declare a layer, or change one. Claims already made keep their priority.
  function layer(name, { priority = 0, mode = 'replace', undertone = 0, wander = 0, frames = [] } = {}) {
    finite(priority, 'priority');
    if (mode !== 'replace' && mode !== 'add') throw new RangeError('Unknown mode ' + mode);
    for (const source of [name, ...frames]) {
      if ((sources.get(source) ?? name) !== name) throw new RangeError('Frame ' + source + ' already belongs to ' + sources.get(source));
    }
    for (const source of [name, ...frames]) sources.set(source, name);
    known.set(name, { priority, mode, undertone: share(undertone, 'undertone'), wander: share(wander, 'wander') });
  }
  for (const [name, options] of Object.entries(layers)) layer(name, options);
  function layerOf(name) {
    if (!known.has(name)) throw new RangeError('Undeclared layer ' + name);
    return known.get(name);
  }

  const place = c => index.set(c, c.at, c.until + (c.fadeOut ?? slowest));
  function handle(c) {
    return { id: c.id, layer: c.layer,
      // Letting go halfway through a fade-in brakes and turns back from there.
      // Letting go before the start cancels the claim.
      release(t, { fadeOut } = {}) {
        duration(fadeOut, 'fade');
        const end = Math.max(finite(t, 'release time'), c.at, live ? drawn : -Infinity);
        if (end >= c.until) return;
        c.until = end;
        if (fadeOut !== undefined) c.fadeOut = fadeOut;
        place(c);
      } };
  }

  function claim(name, { channels, at, until = Infinity, fadeIn, fadeOut, weight = 1, priority, undertone, wander, frame, mode } = {}) {
    const chosen = selector(channels ?? [], regions), own = layerOf(name);
    finite(at, 'claim time');
    if (until === null) until = Infinity;
    if (Number.isNaN(until) || until < at) throw new RangeError('A claim cannot end before it starts');
    if (frame !== undefined && sources.get(frame) !== name) throw new RangeError('Undeclared frame ' + frame + ' in layer ' + name);
    if (live) {
      at = Math.max(at, drawn);
      until = Math.max(at, until);
    }
    const record = { id: claims.length, layer: name, at, until, fadeIn: duration(fadeIn, 'fade'), fadeOut: duration(fadeOut, 'fade'),
      weight: share(weight, 'weight'), channels: chosen.list, frame, undertone: share(undertone ?? own.undertone, 'undertone'), wander: share(wander ?? own.wander, 'wander'),
      priority: finite(priority ?? own.priority, 'priority'), mode: mode ?? own.mode, covers: chosen.covers };
    claims.push(record);
    place(record);
    return handle(record);
  }
  for (const { layer: name, ...record } of log) claim(name, record);

  function strength(c, t, region) {
    if (t < c.at || c.until <= c.at) return 0;
    const fadeIn = c.fadeIn ?? CHANNEL_REGIONS[region], fadeOut = c.fadeOut ?? letGo(region), after = t - c.until;
    if (after >= fadeOut) return 0;
    let on = 1;
    if (fadeIn && after <= 0) on = ease((t - c.at) / fadeIn);
    else if (fadeIn) {
      // Still on its way up: brake within a fifth of the fade, never stop dead.
      const brake = .2 * fadeIn, u = Math.min(1, after / brake);
      on = ease((c.until - c.at + brake * u * (1 - u * u * (1 - .5 * u))) / fadeIn);
    }
    return c.weight * on * (after > 0 ? 1 - ease(after / fadeOut) : 1);
  }

  // Share of a channel held by the declared layers together, 0 to 1.
  function owned(name, t) {
    const region = regionOf(name);
    let free = 1;
    for (const c of index.at(t)) if (c.mode === 'replace' && c.covers(name, region)) free *= 1 - strength(c, t, region);
    return 1 - free;
  }

  // How much of its natural unsteadiness a channel keeps, 0 to 1. All of it
  // when nobody owns the channel.
  function wander(name, t) {
    const region = regionOf(name);
    let left = 1;
    for (const c of index.at(t)) if (c.mode === 'replace' && c.covers(name, region)) left = mixShare(left, c.wander, strength(c, t, region));
    return left;
  }

  // Shares of every layer in a channel. What is missing from 1 is ambient.
  function owners(name, t) {
    const region = regionOf(name), shares = {};
    for (const c of index.at(t)) {
      if (c.mode !== 'replace' || !c.covers(name, region)) continue;
      const w = strength(c, t, region);
      if (!w) continue;
      for (const layer in shares) shares[layer] *= 1 - w;
      shares[c.layer] = (shares[c.layer] ?? 0) + w;
    }
    return shares;
  }

  // Nobody drops a smile to speak. It fades to the share of the claim over the
  // first words, from what an earlier sentence has left of it.
  function smileShare(c, t) {
    const gone = ease((t - c.at) / SMILE);
    if (gone === 1) return c.undertone;
    let from = 1;
    for (const p of index.at(c.at)) {
      if (p.at >= c.at || !p.undertone || p.mode !== 'replace' || !p.covers('smile', 'mouth')) continue;
      from = Math.min(from, mixShare(smileShare(p, Math.min(c.at, p.until)), 1, ease((c.at - p.until) / (p.fadeOut ?? letGo('mouth')))));
    }
    return mixShare(from, c.undertone, gone);
  }

  // `frames` holds a pose entry per layer or named frame, or a function of
  // time that is only called while something holds it. `ahead` looks that many
  // seconds past `t` without counting it as drawn. `wait` holds the shares from
  // 0 to 1 that some regions let through, such as { arm_l: .5 }.
  function mix(t, pose = {}, frames = {}, { ahead = 0, wait } = {}) {
    if (!ahead) drawn = finite(t, 'time');
    t = finite(t + ahead, 'time');
    for (const name in frames) if (!sources.has(name)) throw new RangeError('Undeclared layer ' + name);
    const read = new Map(), added = new Map(), steps = [];
    for (const c of index.at(t)) {
      if (t < c.at || t >= c.until + (c.fadeOut ?? slowest) || !c.weight || c.until <= c.at) continue;
      const source = c.frame ?? c.layer;
      if (!read.has(source)) {
        if (c.frame && !frames[source]) throw new RangeError('Missing frame ' + source);
        const entry = (typeof frames[source] === 'function' ? frames[source](t) : frames[source]) ?? {};
        for (const field in entry) {
          if (!mixable.has(field) && entry[field] !== undefined) throw new RangeError('Layer ' + source + ' sets ' + field + ', which only the base pose can');
        }
        read.set(source, entry);
      }
      let weight = (name, region) => c.covers(name, region) ? strength(c, t, region) * (c.mode === 'replace' ? wait?.[region] ?? 1 : 1) : 0;
      if (c.mode === 'add') {
        // Overlapping claims of one additive frame must not add it twice.
        const before = added.get(source) ?? (() => 0), own = weight;
        weight = (name, region) => own(name, region) * (1 - before(name, region));
        added.set(source, (name, region) => 1 - (1 - before(name, region)) * (1 - own(name, region)));
      }
      steps.push({ frame: read.get(source), mode: c.mode, weight, undertone: c.undertone && smileShare(c, t) });
    }
    return composeChannels(pose, steps, { regions });
  }

  return { layer, claim, owned, owners, wander, mix, live,
    // Handles of the claims nobody has released yet, also after a restore.
    open: () => claims.filter(c => c.until === Infinity).map(handle),
    // Plain data in the order the claims were made.
    get log() {
      return claims.map(({ id, covers, until, ...record }) =>
        ({ ...record, until: until === Infinity ? null : until, channels: record.channels.slice() }));
    } };
}
