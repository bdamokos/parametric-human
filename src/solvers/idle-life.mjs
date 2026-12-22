import { breathingRate, sampleBreathing } from './breathing.mjs';
import { channelMask, composeChannels } from './channel-mixer.mjs';
import { cos, sin } from './exact-math.mjs';
import { sampleMotorNoise, samplePosturalSway, sampleStance } from './motor-variability.mjs';
import { createPortraitAttention, sampleEyeLife } from './portrait-attention.mjs';
import { throughHead } from './sightline.mjs';
import { solveStanding } from './standing.mjs';

const degrees = 180 / Math.PI;
function finite(x) {
  if (!Number.isFinite(x)) throw TypeError('Expected a finite number');
  return x;
}
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
function ease(x) {
  const u = Math.min(1, Math.max(0, x));
  return u * u * (3 - 2 * u);
}

const swayed = ['hip_l', 'hip_r', 'knee_l', 'knee_r', 'ankle_l', 'ankle_r', 'pelvis'];
const standing = ({ root = {}, joints, seat, base }) => !(seat || base === 'kneel' || base === 'floor_sit'
  || root.pitch || root.roll || swayed.some(name => joints[name]));

// How far the arms carry the body's centre of mass forward (z) and to the left
// (x), in metres, and how far they reach round to one side (turn, −1 to 1).
// Segment masses and centres as shares of body mass and stature: Winter 2009.
function armLoad({ joints = {}, armShare = {} }, reference) {
  const load = { x: 0, z: 0, turn: 0 };
  for (const [side, name, sign] of [['l', 'left', 1], ['r', 'right', -1]]) {
    const shoulder = joints['shoulder_' + side], elbow = joints['elbow_' + side];
    if (!shoulder && !elbow) continue;
    const share = (armShare[name] ?? 1) * reference;
    const raise = (shoulder?.raise ?? 0) / degrees, open = (shoulder?.abduct ?? 0) / degrees;
    const bent = raise + (elbow?.flex ?? 0) / degrees, out = sin(open);
    load.z += share * (.0127 * sin(raise) + .0046 * sin(bent));
    load.x += share * sign * out * (.0127 * cos(raise) + .0046 * cos(bent));
    load.turn -= share * sign * sin(raise);
  }
  return load;
}

// Convert the intended body-space sight line back through the bridge's
// spine, neck and head rotations.
function eyeAim({ eyes, head, weight }, joints) {
  if (!weight) return eyes;
  const local = throughHead(joints, { yaw: eyes.yaw + head.yaw, pitch: eyes.pitch + head.pitch });
  return { yaw: eyes.yaw + weight * (local.yaw - eyes.yaw), pitch: eyes.pitch + weight * (local.pitch - eyes.pitch) };
}

const QUIET = .45;
// Hips, chest and head answer a moving arm in this order. The hips start
// before the arm does. Seconds.
const EARLY = { hips: .14, chest: .06 };

export function createIdleLife({ seed = 0, legLength = .82, legs = legLength, restlessness = 1.8, fastest = Infinity, seekable = false } = {}) {
  const length = typeof legs === 'object' ? legs.thigh + legs.shank : legs;
  if (finite(length) <= 0) throw RangeError('Expected positive leg length in metres');
  // Weight moves with the feet's distance. A bare length gets a small shift.
  const stride = typeof legs === 'object' ? .23 * (legs.hips.l[0] - legs.hips.r[0]) : .031 * length;
  const attention = createPortraitAttention({ seed, seekable });
  const calm = { interaction: -Infinity, fading: null };
  let past = [calm];

  function reset() {
    past = [calm];
    attention.reset();
  }

  function motion(t) {
    let i = past.length - 1;
    while (i && t < past[i].interaction) i--;
    const { interaction, fading } = past[i];
    if (t < interaction) throw RangeError('Replay interactions before sampling earlier times');
    if (fading && t < fading.end) return fading.from * (1 - ease((t - fading.start) / QUIET));
    return ease((t - interaction - .95) / 1.1);
  }

  function noteInteraction(t) {
    const from = motion(finite(t));
    attention.setViewer(t, null);
    const { fading } = past.at(-1);
    const state = { interaction: t, fading: !fading || t >= fading.end ? { start: t, end: t + QUIET, from } : fading };
    if (seekable) past.push(state);
    else past = [state];
  }

  function sample(t, state = {}) {
    const { pose: base = {}, face = {}, stance = true, mixer, layers } = state;
    const mask = state.owned && channelMask(state.owned);
    const owned = (name, at = t) => Math.max(mask?.(name) ?? 0, mixer?.owned(name, at) ?? 0);
    const gain = motion(finite(t)), view = attention.sample(t);
    const vary = (channel, slowest, quickest) => sampleMotorNoise(t, { seed, channel, slowest,
      fastest: Math.max(slowest, Math.min(fastest, quickest)) }).value;
    const breath = state.breath ?? sampleBreathing(t, { ...state, breathCue: face.breathCue ?? state.breathCue,
      breathPhase: state.breathPhase ?? t * breathingRate(state) + .3 * vary(90, .02, .08),
      breathDepth: (state.breathDepth ?? 1) * (1 + .13 * clamp(vary(91, .03, .12), -2.5, 2.5)) });
    const eye = sampleEyeLife(t, { seed, blinkRateScale: face.blinkRateScale ?? state.blinkRateScale });
    const joints = { ...base.joints }, morphs = { ...base.morphs, ...face.expressions };
    const pose = { ...base, joints, morphs };

    // Raising an arm shifts the whole body, a moment before the arm gets there.
    const arms = ahead => armLoad(mixer ? mixer.mix(t, { joints: base.joints, armShare: base.armShare }, layers, { ahead }) : base, gain);
    const hips = arms(EARLY.hips), chest = arms(EARLY.chest);
    const sway = gain * (.34 * vary(92, .05, 1.6) - 60 * chest.x);
    const turn = 4.5 * chest.turn;
    const lean = { x: 0, z: 0 }, trunk = { lean: 0, side: 0, twist: 0 };
    let shift = 0;
    if (stance && standing(pose)) {
      // The hips only move over legs that nobody else is using.
      const free = gain * (1 - Math.max(...['root', 'pelvis', 'hip_l', 'hip_r'].map(name => owned(name))));
      const { load, moving } = sampleStance(t, { seed, restlessness }), drift = samplePosturalSway(t, { seed, fastest });
      const weight = free * load;
      lean.x = stride * weight + free * (drift.x - 1.3 * hips.x);
      lean.z = free * (drift.z - 1.3 * hips.z - .006 * moving);
      if (free && typeof legs === 'object') {
        // The hip over the free leg drops and comes forward. The chest and
        // shoulders turn back against it.
        const list = -4 * weight - free * 40 * hips.x, round = 2.6 * weight + free * 2 * hips.turn;
        joints.pelvis = { lean: free * (.3 * vary(93, .05, .8) + .5 * moving), side: list, twist: round };
        trunk.side = 1.5 * weight;
        trunk.twist = -1.6 * weight;
      } else trunk.side = -38 * stride * weight;
      const { y, joints: limbs } = solveStanding(legs, { ...lean, pelvis: joints.pelvis, ease: (.0008 + .003 * moving) * free * free });
      if (free) {
        Object.assign(joints, limbs);
        const { root = {} } = base, { yaw = 0 } = root;
        pose.root = { ...root, x: (root.x ?? 0) + lean.x * cos(yaw) + lean.z * sin(yaw),
          z: (root.z ?? 0) - lean.x * sin(yaw) + lean.z * cos(yaw), y: (root.y ?? 0) + y };
        shift = (lean.x < 0 ? -1 : 1) * Math.sqrt(lean.x * lean.x + lean.z * lean.z);
      }
    }
    const spine = joints.spine ?? {};
    joints.spine = { ...spine, side: (spine.side ?? 0) + sway + trunk.side,
      lean: (spine.lean ?? 0) + .3 * gain * vary(94, .05, 1.6) + 60 * lean.z - 75 * chest.z
        - 155 * finite(breath.lift) - 35 * finite(breath.abdomen),
      twist: (spine.twist ?? 0) + .5 * gain * vary(95, .05, .8) + trunk.twist + turn };
    // An explicit world target must retain automatic head aim. Even an
    // empty head entry would disable it in the pose bridge.
    const manual = base.gaze != null || base.eyes != null;
    const spontaneous = gain * (1 - finite(face.headMicroFreeze ?? 0));
    const attending = manual ? 0 : spontaneous;
    const scan = .7 * spontaneous * (1 - view.weight) * vary(96, .05, .4);
    if (base.gaze == null) {
      const head = joints.head ?? {};
      joints.head = { ...head, yaw: (head.yaw ?? 0) + 1.7 * scan - .8 * (trunk.twist + turn) + attending * view.head.yaw,
        pitch: (head.pitch ?? 0) + (face.headNodDeg ?? 0) + .25 * spontaneous * vary(97, .1, 1.6) + attending * view.head.pitch,
        tilt: (head.tilt ?? 0) + (face.headTiltDeg ?? 0) - .55 * (sway + trunk.side) + attending * view.head.tilt };
    }
    if (!manual) {
      const aim = eyeAim(view, joints);
      pose.eyes = {
        yaw: (face.gazeYawDeg ?? 0) + 2.8 * scan + gain * eye.eyes.yaw + attending * aim.yaw,
        pitch: -(face.gazePitchDeg ?? 0) + gain * eye.eyes.pitch + attending * aim.pitch,
      };
      if (!face.expressions && view.smile) morphs.smile = Math.max(morphs.smile ?? 0, attending * view.smile);
    }
    morphs.blink = Math.max(morphs.blink ?? 0, eye.blink, attending * view.blink);
    // Whatever the caller owns goes on last, so nothing above can touch it.
    const own = mask ? composeChannels(pose, [{ frame: base, weight: mask }]) : pose;
    return { pose: mixer ? mixer.mix(t, own, layers) : own, breath, shift, sway, attention: view };
  }
  return { sample, setViewer: attention.setViewer, noteInteraction, reset };
}
