// Who owns which part of the body, and when. Claims are plain records on a
// timeline, so ownership at a given second never depends on the frames before
// it. Values are pose entries as taken by figure.setPose. Seconds throughout.
import { sight, throughHead } from './sightline.mjs';

const finite = (x, name) => {
  if (!Number.isFinite(x)) throw new TypeError('Expected finite ' + name);
  return x;
};
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
// Quintic, so that value, speed and acceleration all start and end at rest.
const ease = x => {
  const u = clamp(x, 0, 1);
  return u * u * u * (10 + u * (6 * u - 15));
};

// Default seconds to take a region over. A lid can change hands faster than a
// torso. Letting go takes twice as long, as nothing presses.
export const CHANNEL_REGIONS = Object.freeze({
  mouth: .16, brows: .2, eyelids: .12, nose: .16, throat: .24, gaze: .16, head: .36,
  spine: .6, pelvis: .6, arm_l: .7, arm_r: .7, legs: .6, root: .6, hand_l: .7, hand_r: .7,
});
const letGo = region => 2 * CHANNEL_REGIONS[region];
const slowest = Math.max(...Object.keys(CHANNEL_REGIONS).map(letGo));
const groups = {
  face: ['mouth', 'brows', 'eyelids', 'nose', 'throat'],
  shoulders: ['shoulder_l', 'shoulder_r'],
  arms: ['arm_l', 'arm_r'],
  hands: ['hand_l', 'hand_r'],
  torso: ['spine', 'pelvis'],
};
const arm = /^(?:shoulder|elbow|wrist)_([lr])$/, leg = /^(?:hip|knee|ankle)_[lr]$/;
const isJoint = name => arm.test(name) || leg.test(name) || /^(?:head|neck|spine|pelvis)$/.test(name);
const plain = new Set(['blink', 'smile', 'gaze', 'root', 'hand_l', 'hand_r']);

// Region of a joint control or expression target. Expression targets sort by
// the part of the face in their name, so a new one needs no entry here.
// Whatever names no upper-face part belongs to the mouth.
export function channelRegion(name) {
  const side = arm.exec(name);
  if (side) return 'arm_' + side[1];
  if (leg.test(name)) return 'legs';
  if (name === 'neck') return 'head';
  if (Object.hasOwn(CHANNEL_REGIONS, name)) return name;
  if (/brow/.test(name)) return 'brows';
  if (/blink|lid|squint/.test(name)) return 'eyelids';
  if (/nose|nostril/.test(name)) return 'nose';
  return /neck|throat/.test(name) ? 'throat' : 'mouth';
}

function selector(names) {
  const list = typeof names === 'string' ? [names] : [...names];
  if (!list.length) throw new RangeError('Expected at least one channel');
  const regions = new Set(), exact = new Set();
  for (const name of list) {
    if (typeof name !== 'string') throw new TypeError('Expected channel names');
    for (const part of groups[name] ?? [name]) {
      if (Object.hasOwn(CHANNEL_REGIONS, part)) regions.add(part);
      else if (isJoint(part) || plain.has(part) || part.includes('_')) exact.add(part);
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
  const { target, headShare = 1, weight = eyes ? 0 : 1, headWeight = joints.head || joints.neck ? 0 : 1, headTarget = target }
    = Array.isArray(gaze) || gaze.isVector3 ? { target: gaze } : gaze;
  return { eye: { target: list(target), weight }, head: { target: list(headTarget), share: headShare, weight: headWeight } };
}
// Returns the new aim and how far the controls beside it have to move.
function mixAim(below, above, w) {
  const weight = mix(below.weight, above.weight, w), part = weight > 0 ? w * above.weight / weight : 0;
  const pick = (key, blend) => below[key] === undefined || !below.weight ? above[key] ?? below[key]
    : above[key] === undefined || !above.weight ? below[key] : blend(below[key], above[key], part);
  return { aim: { weight, target: pick('target', mixPoints), share: pick('share', mix) },
    controls: weight < 1 ? w * (1 - above.weight) / (1 - weight) : 0 };
}
function writeAims(pose, { eye, head }, eyes) {
  delete pose.gaze;
  delete pose.eyes;
  if (eye.weight > 0 || head.weight > 0) {
    const target = eye.weight > 0 ? eye.target : head.target;
    pose.gaze = { target, weight: eye.weight, headWeight: head.weight, headShare: head.share ?? 1 };
    if (head.weight > 0) pose.gaze.headTarget = head.target;
  }
  if (eyes && eye.weight < 1) pose.eyes = eyes;
}

// A wrist target fades in over whatever the arm was doing, so it carries its
// own weight. Two targets blend with each other first.
function mixHand(below, above, w) {
  if (!above) return below && { ...below, weight: below.weight * (1 - w) };
  const top = { ...above, weight: above.weight ?? 1 };
  if (!below) return { ...top, weight: top.weight * w };
  const weight = mix(below.weight, top.weight, w), u = weight > 0 ? w * top.weight / weight : 1;
  const out = { ...(u < .5 ? below : top), weight, position: mixPoints(list(below.position), list(top.position), u) };
  if (below.quaternion && top.quaternion) out.quaternion = mixTurns(list(below.quaternion), list(top.quaternion), u);
  for (const key of ['palmNormal', 'fingerDir', 'elbowPole']) {
    if (below[key] && top[key]) out[key] = mixPoints(list(below[key]), list(top[key]), u);
  }
  return out;
}

const nearest = turn => turn - 2 * Math.PI * Math.floor(turn / (2 * Math.PI) + .5);
const sides = [['l', 'left'], ['r', 'right']], armJoints = ['shoulder_', 'elbow_', 'wrist_'];

// Stack frames over a pose, first to last. Each step is
// { frame, mode, weight(channel, region) }. A channel the owner leaves out is
// at rest, except `root`, which stays where it was.
export function composeChannels(pose, steps) {
  const out = { ...pose, joints: { ...pose.joints }, morphs: { ...pose.morphs } };
  const { joints, morphs } = out, hands = { ...pose.hands }, cover = {};
  for (const [side, name] of sides) {
    cover[side] = armJoints.some(joint => joints[joint + side]) ? pose.armShare?.[name] ?? 1 : 0;
    if (hands['hand_' + side]) hands['hand_' + side] = { weight: 1, ...hands['hand_' + side] };
  }
  let aims = readAims(pose), eyes = pose.eyes, looks = 0, moved = false;
  const names = kind => new Set([pose, ...steps.map(step => step.frame)].flatMap(entry => Object.keys(entry[kind] ?? {})));
  const targets = names('morphs'), limbs = names('joints');

  for (const { frame, mode, weight } of steps) {
    const adds = mode === 'add', above = frame.joints ?? {};
    for (const name of targets) {
      const w = weight(name, channelRegion(name)), below = morphs[name] ?? 0, value = frame.morphs?.[name] ?? 0;
      if (w) morphs[name] = adds ? below + w * value : mix(below, value, w);
    }

    // An arm nobody controls hangs freely, and the pose bridge fades it out by
    // its share. So the first controls it gets arrive whole, not faded twice.
    for (const [side] of sides) {
      const own = armJoints.map(joint => weight(joint + side, 'arm_' + side)), most = Math.max(...own);
      if (!most) continue;
      const controlled = armJoints.some(joint => above[joint + side]);
      if (adds) {
        if (cover[side]) armJoints.forEach((joint, i) => {
          if (above[joint + side]) joints[joint + side] = addControls(joints[joint + side], above[joint + side], own[i]);
        });
        continue;
      }
      cover[side] = mix(cover[side], controlled ? 1 : 0, most);
      armJoints.forEach((joint, i) => {
        const name = joint + side;
        if (!cover[side]) delete joints[name];
        else if (controlled && (joints[name] || above[name])) joints[name] = mixControls(joints[name], above[name], own[i] / cover[side]);
      });
    }

    const given = adds ? null : readAims(frame), h = weight('head', 'head'), g = weight('gaze', 'gaze');
    let turn = h;
    if (h && !adds) {
      const { aim, controls } = mixAim(aims.head, given.head, h);
      aims.head = aim;
      turn = controls;
    }
    for (const name of limbs) {
      if (arm.test(name)) continue;
      const own = weight(name, channelRegion(name));
      if (!own) continue;
      const w = !adds && (name === 'head' || name === 'neck') ? turn * own / (h || own) : own;
      if (/^(?:head|neck|spine)$/.test(name)) moved = true;
      if (joints[name] || above[name]) joints[name] = (adds ? addControls : mixControls)(joints[name], above[name], w);
    }

    if (g && adds) eyes = addControls(eyes, frame.eyes, g);
    else if (g) {
      const { aim, controls } = mixAim(aims.eye, given.eye, g);
      aims.eye = aim;
      if (aim.weight < 1) eyes = mixControls(eyes, frame.eyes, controls);
      looks = mix(looks, 1, g);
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
  }

  for (const name in morphs) morphs[name] = clamp(morphs[name], 0, 1);
  // The head can move under the eyes without taking the gaze along. Beyond a
  // glance the eyes give in and travel with it.
  if (moved && eyes && looks < 1 && aims.eye.weight < 1) {
    const { yaw = 0, pitch = 0 } = eyes, to = throughHead(joints, sight(pose.joints, eyes));
    const hold = x => 20 * x / Math.sqrt(400 + x * x);
    eyes = { yaw: yaw + (1 - looks) * hold(to.yaw - yaw), pitch: pitch + (1 - looks) * hold(to.pitch - pitch) };
  }
  writeAims(out, aims, eyes);
  delete out.armShare;
  delete out.hands;
  const shares = sides.filter(([side]) => cover[side] > 0 && cover[side] < 1);
  if (shares.length) out.armShare = Object.fromEntries(shares.map(([side, name]) => [name, cover[side]]));
  const held = Object.entries(hands).filter(([, hand]) => hand?.weight > 0);
  if (held.length) out.hands = Object.fromEntries(held);
  return out;
}

// layers: { name: { priority, mode: 'replace' | 'add' } }. `log` restores a
// session saved from mixer.log.
export function createChannelMixer({ layers = {}, log = [] } = {}) {
  const known = new Map(Object.entries(layers).map(([name, { priority = 0, mode = 'replace' } = {}]) => {
    finite(priority, 'priority');
    if (mode !== 'replace' && mode !== 'add') throw new RangeError('Unknown mode ' + mode);
    return [name, { priority, mode }];
  }));
  const claims = [];
  function layerOf(name) {
    if (!known.has(name)) throw new RangeError('Undeclared layer ' + name);
    return known.get(name);
  }
  // Lowest first. Between equals, the claim that starts later goes on top.
  const sort = () => claims.sort((a, b) => a.priority - b.priority || a.at - b.at || a.id - b.id);

  function claim(layer, { channels, at, until = Infinity, fadeIn, fadeOut, weight = 1, priority } = {}) {
    const chosen = selector(channels ?? []);
    finite(at, 'claim time');
    if (until === null) until = Infinity;
    if (Number.isNaN(until) || until < at) throw new RangeError('A claim cannot end before it starts');
    for (const fade of [fadeIn, fadeOut]) if (fade !== undefined && !(finite(fade, 'fade') >= 0)) throw new RangeError('Expected a nonnegative fade');
    if (!(finite(weight, 'weight') >= 0 && weight <= 1)) throw new RangeError('Expected weight from 0 to 1');
    const record = { id: claims.length, layer, at, until, fadeIn, fadeOut, weight, channels: chosen.list,
      priority: finite(priority ?? layerOf(layer).priority, 'priority'), covers: chosen.covers };
    claims.push(record);
    sort();
    return {
      // Letting go halfway through a fade-in continues from the weight reached.
      release(t, { fadeOut: fade } = {}) {
        if (fade !== undefined && !(finite(fade, 'fade') >= 0)) throw new RangeError('Expected a nonnegative fade');
        if (finite(t, 'release time') >= record.until) return;
        record.until = Math.max(t, record.at);
        if (fade !== undefined) record.fadeOut = fade;
      },
    };
  }
  for (const { layer, ...record } of log) claim(layer, record);

  function strength(c, t, region) {
    if (t < c.at) return 0;
    const fadeIn = c.fadeIn ?? CHANNEL_REGIONS[region], fadeOut = c.fadeOut ?? letGo(region);
    const on = fadeIn ? ease((t - c.at) / fadeIn) : 1;
    return c.weight * on * (t < c.until ? 1 : fadeOut ? 1 - ease((t - c.until) / fadeOut) : 0);
  }

  // Share of a channel held by the declared layers together, 0 to 1.
  function owned(name, t) {
    const region = channelRegion(name);
    let free = 1;
    for (const c of claims) if (known.get(c.layer).mode === 'replace' && c.covers(name, region)) free *= 1 - strength(c, t, region);
    return 1 - free;
  }

  // Shares of every layer in a channel. What is missing from 1 is ambient.
  function owners(name, t) {
    const region = channelRegion(name), shares = {};
    for (const c of claims) {
      if (known.get(c.layer).mode !== 'replace' || !c.covers(name, region)) continue;
      const w = strength(c, t, region);
      if (!w) continue;
      for (const layer in shares) shares[layer] *= 1 - w;
      shares[c.layer] = (shares[c.layer] ?? 0) + w;
    }
    return shares;
  }

  // `frames` holds a pose entry per layer, or a function of time that is only
  // called while the layer holds something.
  function mix(t, pose = {}, frames = {}) {
    finite(t, 'time');
    for (const name in frames) layerOf(name);
    const read = new Map(), added = new Map(), steps = [];
    for (const c of claims) {
      if (t < c.at || t >= c.until + (c.fadeOut ?? slowest) || !c.weight) continue;
      if (!read.has(c.layer)) {
        const source = frames[c.layer];
        read.set(c.layer, (typeof source === 'function' ? source(t) : source) ?? {});
      }
      const { mode } = known.get(c.layer);
      let weight = (name, region) => c.covers(name, region) ? strength(c, t, region) : 0;
      if (mode === 'add') {
        // Overlapping claims of one additive layer must not add it twice.
        const before = added.get(c.layer) ?? (() => 0), own = weight;
        weight = (name, region) => own(name, region) * (1 - before(name, region));
        added.set(c.layer, (name, region) => 1 - (1 - before(name, region)) * (1 - own(name, region)));
      }
      steps.push({ frame: read.get(c.layer), mode, weight });
    }
    return composeChannels(pose, steps);
  }

  return { claim, owned, owners, mix,
    // Plain data in the order the claims were made.
    get log() {
      return claims.toSorted((a, b) => a.id - b.id).map(({ id, covers, until, ...record }) =>
        ({ ...record, until: until === Infinity ? null : until, channels: record.channels.slice() }));
    } };
}
