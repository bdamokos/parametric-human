import { sampleBreathing } from './breathing.mjs';
import { createPortraitAttention, sampleEyeLife } from './portrait-attention.mjs';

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
  if (pose.seat || pose.base === 'kneel' || pose.base === 'floor_sit' || root.pitch || root.roll
      || ['hip_l', 'hip_r', 'knee_l', 'knee_r', 'ankle_l', 'ankle_r'].some(k => joints[k])) return 0;
  const angle = .031 * load, lateral = length * Math.sin(angle), yaw = root.yaw ?? 0;
  pose.root = { ...root, x: (root.x ?? 0) + lateral * Math.cos(yaw),
    z: (root.z ?? 0) - lateral * Math.sin(yaw), y: (root.y ?? 0) - length * (1 - Math.cos(angle)) };
  joints.hip_l = { abduct: -degrees * angle };
  joints.hip_r = { abduct: degrees * angle };
  return lateral;
}

// Convert the intended body-space sight line back through the bridge's
// spine, neck and head rotations. Subtracting Euler angles loses the tilt
// and is noticeably off for an elevated viewer to one side.
function eyeAim(view, { spine, neck = {}, head }) {
  const { yaw, pitch } = view.eyes;
  if (!view.weight) return view.eyes;
  const y = (yaw + view.head.yaw) / degrees, p = (pitch + view.head.pitch) / degrees;
  const v = [Math.cos(p) * Math.sin(y), -Math.sin(p), Math.cos(p) * Math.cos(y)];
  function rotate(i, j, angle) {
    const c = Math.cos(angle / degrees), s = Math.sin(angle / degrees);
    const first = c * v[i] - s * v[j];
    v[j] = s * v[i] + c * v[j];
    v[i] = first;
  }
  rotate(1, 2, -spine.lean);
  rotate(2, 0, -spine.twist);
  rotate(0, 1, spine.side);
  rotate(1, 2, -head.pitch - (neck.pitch ?? 0));
  rotate(2, 0, -head.yaw - (neck.yaw ?? 0));
  rotate(0, 1, head.tilt + (neck.tilt ?? 0));
  const localYaw = degrees * Math.atan2(v[0], v[2]);
  const localPitch = -degrees * Math.atan2(v[1], Math.hypot(v[0], v[2]));
  return { yaw: yaw + view.weight * (localYaw - yaw), pitch: pitch + view.weight * (localPitch - pitch) };
}

export function createIdleLife({ seed = 0, legLength = .82 } = {}) {
  if (finite(legLength) <= 0) throw RangeError('Expected positive leg length in metres');
  const attention = createPortraitAttention({ seed });
  let phase = 0;
  for (const c of String(seed)) phase = (31 * phase + c.codePointAt(0)) >>> 0;
  phase = (phase * .61803398875 % 1) * 2 * Math.PI;
  let interaction, fading;

  function reset() {
    interaction = -Infinity;
    fading = null;
    attention.reset();
  }
  reset();

  function motion(t) {
    if (t < interaction) throw RangeError('Replay interactions before sampling earlier times');
    if (fading && t < fading.end) return fading.from * (1 - ease((t - fading.start) / .26));
    return ease((t - interaction - .95) / 1.1);
  }

  function noteInteraction(t) {
    const from = motion(finite(t));
    attention.setViewer(t, null);
    if (!fading || t >= fading.end) fading = { start: t, end: t + .26, from };
    interaction = t;
  }

  function sample(t, state = {}) {
    const { pose: base = {}, face = {}, stance = true } = state;
    const gain = motion(finite(t)), view = attention.sample(t);
    const breath = state.breath ?? sampleBreathing(t, { ...state, breathCue: face.breathCue ?? state.breathCue });
    const eye = sampleEyeLife(t, { seed, blinkRateScale: face.blinkRateScale ?? state.blinkRateScale });
    const joints = { ...base.joints }, morphs = { ...base.morphs, ...face.expressions };
    const pose = { ...base, joints, morphs };
    const wave = (rate, offset = 0) => Math.sin(t * rate + phase + offset);
    const load = Math.tanh(2.4 * wave(.52, .45 * wave(.16))) * gain;
    const shift = stance ? shiftStance(pose, load, legLength) : 0;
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
    return { pose, breath, shift, sway, attention: view };
  }
  return { sample, setViewer: attention.setViewer, noteInteraction, reset };
}
