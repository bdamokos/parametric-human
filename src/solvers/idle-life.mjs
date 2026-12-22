import { sampleBreathing } from './breathing.mjs';
import { channelMask, composeChannels } from './channel-mixer.mjs';
import { cos, sin } from './exact-math.mjs';
import { createPortraitAttention, sampleEyeLife } from './portrait-attention.mjs';
import { throughHead } from './sightline.mjs';

const degrees = 180 / Math.PI;
function finite(x) {
  if (!Number.isFinite(x)) throw TypeError('Expected a finite number');
  return x;
}
function ease(x) {
  const u = Math.min(1, Math.max(0, x));
  return u * u * (3 - 2 * u);
}

// Shift the hips over one leg. Both legs swing back by the same angle in
// body space. The pose bridge uses opposite abduction signs on the two sides.
function shiftStance(pose, load, length) {
  const { root = {}, joints } = pose;
  if (!load || pose.seat || pose.base === 'kneel' || pose.base === 'floor_sit' || root.pitch || root.roll
      || ['hip_l', 'hip_r', 'knee_l', 'knee_r', 'ankle_l', 'ankle_r'].some(k => joints[k])) return 0;
  const angle = .031 * load, lateral = length * sin(angle), yaw = root.yaw ?? 0;
  pose.root = { ...root, x: (root.x ?? 0) + lateral * cos(yaw),
    z: (root.z ?? 0) - lateral * sin(yaw), y: (root.y ?? 0) - length * (1 - cos(angle)) };
  joints.hip_l = { abduct: -degrees * angle };
  joints.hip_r = { abduct: degrees * angle };
  return lateral;
}

// Convert the intended body-space sight line back through the bridge's
// spine, neck and head rotations.
function eyeAim({ eyes, head, weight }, joints) {
  if (!weight) return eyes;
  const local = throughHead(joints, { yaw: eyes.yaw + head.yaw, pitch: eyes.pitch + head.pitch });
  return { yaw: eyes.yaw + weight * (local.yaw - eyes.yaw), pitch: eyes.pitch + weight * (local.pitch - eyes.pitch) };
}

export function createIdleLife({ seed = 0, legLength = .82, seekable = false } = {}) {
  if (finite(legLength) <= 0) throw RangeError('Expected positive leg length in metres');
  const attention = createPortraitAttention({ seed, seekable });
  let phase = 0;
  for (const c of String(seed)) phase = (31 * phase + c.codePointAt(0)) >>> 0;
  phase = (phase * .61803398875 % 1) * 2 * Math.PI;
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
    if (fading && t < fading.end) return fading.from * (1 - ease((t - fading.start) / .26));
    return ease((t - interaction - .95) / 1.1);
  }

  function noteInteraction(t) {
    const from = motion(finite(t));
    attention.setViewer(t, null);
    const { fading } = past.at(-1);
    const state = { interaction: t, fading: !fading || t >= fading.end ? { start: t, end: t + .26, from } : fading };
    if (seekable) past.push(state);
    else past = [state];
  }

  function sample(t, state = {}) {
    const { pose: base = {}, face = {}, stance = true, mixer, layers } = state;
    const mask = state.owned && channelMask(state.owned);
    // The hips only shift over legs that nobody else is using.
    const held = ['root', 'pelvis', 'hip_l', 'hip_r'].map(name => Math.max(mask?.(name) ?? 0, mixer?.owned(name, t) ?? 0));
    const gain = motion(finite(t)), view = attention.sample(t);
    const breath = state.breath ?? sampleBreathing(t, { ...state, breathCue: face.breathCue ?? state.breathCue });
    const eye = sampleEyeLife(t, { seed, blinkRateScale: face.blinkRateScale ?? state.blinkRateScale });
    const joints = { ...base.joints }, morphs = { ...base.morphs, ...face.expressions };
    const pose = { ...base, joints, morphs };
    const wave = (rate, offset = 0) => sin(t * rate + phase + offset);
    const push = 2.4 * wave(.52, .45 * wave(.16)), load = push / Math.sqrt(1 + push * push) * gain;
    const shift = stance ? shiftStance(pose, load * (1 - Math.max(...held)), legLength) : 0;
    const sway = gain * (.32 * wave(1.13) + .17 * wave(2.27, 1));
    const spine = joints.spine ?? {};
    joints.spine = { ...spine, side: (spine.side ?? 0) + sway - 38 * shift,
      lean: (spine.lean ?? 0) + .23 * gain * wave(.87) - 155 * finite(breath.lift) - 35 * finite(breath.abdomen),
      twist: (spine.twist ?? 0) + .5 * gain * wave(.73) + 32 * shift };
    // An explicit world target must retain automatic head aim. Even an
    // empty head entry would disable it in the pose bridge.
    const manual = base.gaze != null || base.eyes != null;
    const spontaneous = gain * (1 - finite(face.headMicroFreeze ?? 0));
    const attending = manual ? 0 : spontaneous;
    const scan = spontaneous * (1 - view.weight) * wave(.64, wave(.31));
    if (base.gaze == null) {
      const head = joints.head ?? {};
      joints.head = { ...head, yaw: (head.yaw ?? 0) + 1.7 * scan + attending * view.head.yaw,
        pitch: (head.pitch ?? 0) + (face.headNodDeg ?? 0) + .36 * spontaneous * wave(1.4) + attending * view.head.pitch,
        tilt: (head.tilt ?? 0) + (face.headTiltDeg ?? 0) - .55 * sway + attending * view.head.tilt };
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
