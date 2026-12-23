import { Quaternion, Vector3 } from 'three';
import { handSkin, poseSkin, relax } from '../shared/hand-contact.mjs';
import { anglesOf } from '../shared/hand-model.mjs';
import { handFrame, surface } from './object-grasp.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { clamp, DEG, finite } from './vectors.mjs';

const up = new Vector3(0, 1, 0);

// Project the posed skin on the normal of a horizontal work surface.
// Keep the finger that actually bears the weight, not just the wrist.
function floor(skin, turn, scale) {
  const local = up.clone().applyQuaternion(turn.clone().invert()).multiplyScalar(scale);
  const p = new Vector3();
  let y = Infinity, palm = Infinity, region;
  for (let i = 0; i < skin.count; i++) {
    const height = p.fromArray(skin.posed, i * 3).dot(local);
    if (skin.region[i] === 5) palm = Math.min(palm, height);
    if (height < y) {
      y = height;
      region = skin.region[i];
    }
  }
  return { y, palm, region };
}

export function restOnTable(human, side, at) {
  const skin = handSkin(human.skeleton, side), { model } = skin;
  const scale = model.hand.getWorldScale(new Vector3()).x;
  const direction = new Vector3(-model.sign * .33, 0, 1).normalize();
  const turn = handFrame(model, direction, new Vector3(0, -1, 0));
  const values = anglesOf(model, {
    thumb: { abduct: -13, flex: 1, mcp: 9, ip: 7 },
    index: { mcp: 11, pip: 20, dip: 8, spread: 2 }, middle: { mcp: 12, pip: 21, dip: 9 },
    ring: { mcp: 14, pip: 24, dip: 10, spread: -2 }, pinky: { mcp: 16, pip: 29, dip: 11, spread: -4 },
  });
  poseSkin(skin, values);
  const wrist = at.clone().addScaledVector(direction, -.8 * scale * skin.size);
  wrist.y -= floor(skin, turn, scale).y;
  return { side, model, values, target: { position: wrist, quaternion: turn } };
}

// The origin is the nib. Roll the hand about the shaft and slide the
// purchase along it until the little-finger edge lies on the paper.
export function fitWriting(human, fit, start, last, paperDeg = 0) {
  const { side, model, values, held, spec } = fit;
  const paper = new Quaternion().setFromAxisAngle(up, finite(paperDeg, 'paperDeg') * DEG);
  const end = last.clone().applyQuaternion(paper).add(start);
  const below = new Vector3(0, 0, -1).applyQuaternion(paper);
  const skin = handSkin(human.skeleton, side), scale = model.hand.getWorldScale(new Vector3()).x;
  poseSkin(skin, values);
  let best;
  const axis = new Vector3();
  for (const elevation of [52, 46, 58]) {
    const y = Math.sin(elevation * DEG);
    for (const bearing of [.72, 1, .42, .12, 1.28]) {
      axis.set(model.sign * Math.sin(bearing), Math.tan(elevation * DEG), -Math.cos(bearing)).normalize();
      const incline = new Quaternion().setFromUnitVectors(up, axis);
      for (let i = -9; i <= 9; i++) {
        const rotation = incline.clone().multiply(new Quaternion().setFromAxisAngle(up, i * .15));
        const quaternion = rotation.clone().multiply(fit.turn);
        const wrist = fit.wrist.clone().applyQuaternion(rotation);
        const edge = floor(skin, quaternion, scale);
        const slide = -(edge.y + wrist.y) / y;
        const height = (spec.part.center?.[1] ?? 0) + (spec.offset ?? 0) + slide;
        if (height < .013 || height > .07) continue;
        wrist.addScaledVector(axis, slide);
        if (side === 'left' && wrist.dot(below) < .035) continue;
        const cost = Math.abs(height - (side === 'left' ? .036 : .029)) + 1.8 * Math.abs(wrist.y - .024)
          + 3 * (edge.palm - edge.y)
          + .35 * Math.abs(wrist.x - model.sign * .083) + .4 * Math.abs(wrist.dot(below) - .068)
          + (edge.region < 3 ? .15 : 0) + .0005 * Math.abs(elevation - 52);
        if (best && cost >= best.cost) continue;
        let strain = 0;
        for (const nib of [start, end]) {
          const arm = solveHandChain(human.skeleton, side, { position: nib.clone().add(wrist), quaternion }, { spine: false });
          if (!arm.reached) { strain = Infinity; break; }
          strain = Math.max(strain, .035 * (arm.wristFlex ** 2 + 5 * arm.wristDeviation ** 2 + .4 * arm.pronation ** 2));
        }
        if (Number.isFinite(strain) && (!best || cost + strain < best.cost)) best = { rotation, slide, cost: cost + strain };
      }
    }
  }
  if (!best) throw RangeError('No writing grip reaches the paper');
  fit.wrist.y += best.slide;
  const { rotation } = best, back = rotation.clone().invert().multiply(paper);
  // The wrist follows the line. The writing fingers flex to reach
  // the top and bottom of the letters while the outer fingers keep still.
  const span = .004;
  const poses = [-span, 0, span].map(dz => {
    const wrist = fit.wrist.clone().add(new Vector3(0, 0, dz).applyQuaternion(back));
    const key = values.slice();
    if (dz) {
      const distance = surface([spec.part], wrist, fit.turn, scale);
      relax(skin, key, values, [], { steps: 14, loose: 2, object: { distance, held } });
      for (const a of model.angles)
        if (a.digit === 'pinky' || a.digit === 'ring' && !held.includes(3)) key[a.index] = values[a.index];
    }
    return { wrist, key };
  });
  return {
    rotation, paper,
    at(offset) {
      const v = clamp((.006 - offset.z) * .54 / span, -1, 1), edge = poses[v < 0 ? 0 : 2];
      const k = Math.abs(v);
      return { wrist: fit.wrist.clone().lerp(edge.wrist, k), values: values.map((x, i) => x + (edge.key[i] - x) * k) };
    },
  };
}
