import { Quaternion, Vector3 } from 'three';
import { handSkin, patch, patchPoint, poseSkin, relax, restingHand } from '../shared/hand-contact.mjs';
import { anglesOf } from '../shared/hand-model.mjs';
import { handFrame, surface } from './object-grasp.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { clamp, DEG, finite } from './vectors.mjs';

const up = new Vector3(0, 1, 0);

// Project the posed skin on the normal of a horizontal work surface.
// Keep the finger that actually bears the weight, not just the wrist.
function floor(skin, turn, scale, held = []) {
  const local = up.clone().applyQuaternion(turn.clone().invert()).multiplyScalar(scale);
  const p = new Vector3();
  let y = Infinity, palm = Infinity, grip = Infinity, region, vertex;
  for (let i = 0; i < skin.count; i++) {
    const height = p.fromArray(skin.posed, i * 3).dot(local);
    if (skin.region[i] === 5) palm = Math.min(palm, height);
    if (held.includes(skin.region[i])) grip = Math.min(grip, height);
    if (height < y) {
      y = height;
      region = skin.region[i];
      vertex = i;
    }
  }
  return { y, palm, grip, region, vertex };
}

export function restOnTable(human, side, at, curl = 0) {
  const skin = handSkin(human.skeleton, side), { model } = skin;
  const scale = model.hand.getWorldScale(new Vector3()).x;
  const direction = new Vector3(-model.sign * .33, 0, 1).normalize();
  const turn = handFrame(model, direction, new Vector3(0, -1, 0));
  const values = anglesOf(model, {
    thumb: { abduct: -13, flex: 1, mcp: 9, ip: 7 },
    index: { mcp: 11, pip: 20, dip: 8, spread: 2 }, middle: { mcp: 12, pip: 21, dip: 9 },
    ring: { mcp: 14, pip: 24, dip: 10, spread: -2 }, pinky: { mcp: 16, pip: 29, dip: 11, spread: -4 },
  });
  if (curl) {
    const rest = restingHand(model);
    for (let i = 0; i < values.length; i++) values[i] += curl * (rest[i] - values[i]);
  }
  poseSkin(skin, values);
  if (curl) {
    // Let the heel settle too. With a horizontal palm, curling the
    // fingertips against the table props the whole wrist in the air.
    const axis = direction.clone().cross(up), flat = turn.clone();
    let low = 0, high = 25 * DEG;
    for (let i = 0; i < 6; i++) {
      const pitch = (low + high) / 2;
      turn.setFromAxisAngle(axis, pitch).multiply(flat);
      const { palm, y } = floor(skin, turn, scale);
      if (palm - y > .002) low = pitch;
      else high = pitch;
    }
  }
  const wrist = at.clone().addScaledVector(direction, -.8 * scale * skin.size);
  wrist.y -= floor(skin, turn, scale).y;
  return { side, model, values, target: { position: wrist, quaternion: turn } };
}

// The origin is the nib. Roll the hand about the shaft and slide the
// purchase along it until the little-finger edge lies on the paper.
export function fitWriting(human, fit, start, path, paperDeg = 0) {
  const { side, model, values, held, spec } = fit;
  const paper = new Quaternion().setFromAxisAngle(up, finite(paperDeg, 'paperDeg') * DEG);
  const strokes = path.checkpoints.map(t => path.at(t).offset);
  const checks = [strokes[0], strokes.at(-1), strokes[Math.floor(strokes.length / 2)],
    strokes.reduce((a, b) => a.z > b.z ? a : b), strokes.reduce((a, b) => a.z < b.z ? a : b)];
  const below = new Vector3(0, 0, -1).applyQuaternion(paper);
  const skin = handSkin(human.skeleton, side), scale = model.hand.getWorldScale(new Vector3()).x;
  poseSkin(skin, values);
  const inPen = v => v.applyQuaternion(fit.turn).multiplyScalar(scale).add(fit.wrist);
  const pad = digit => inPen(patchPoint(skin, patch(skin, digit + '.pad')));
  const index = pad('index'), thumb = pad('thumb');
  const distal = model.digits.index.at(-1).p.clone().sub(patchPoint(skin, patch(skin, 'index.tip')))
    .normalize().applyQuaternion(fit.turn);
  const support = new Vector3(), v = new Vector3();
  for (const id of skin.members[held.at(-1)]) {
    inPen(v.fromArray(skin.posed, 3 * id));
    if (!support.lengthSq() || Math.hypot(v.x, v.z) < support.length()) support.set(v.x, 0, v.z);
  }
  const span = .005;
  function steer(rotation, anchor, offset) {
    const rise = offset.z - .008;
    const flex = -Math.tanh(.57 * rise / span);
    const lever = model.sign * Math.max(.045, model.sign * anchor.x);
    const yaw = clamp(.6 * (rise + flex * span) / lever, -.16, .16);
    const turn = new Quaternion().setFromAxisAngle(up, yaw).multiply(rotation);
    if (offset.y) {
      const pivot = anchor.clone().applyQuaternion(paper).setY(0);
      const pitch = Math.atan2(offset.y, pivot.length());
      turn.premultiply(new Quaternion().setFromAxisAngle(up.clone().cross(pivot).normalize(), pitch));
    }
    return { flex, rotation: turn };
  }
  const candidates = [];
  const axis = new Vector3();
  for (const elevation of [46, 49, 52, 55, 58]) {
    const y = Math.sin(elevation * DEG);
    for (const bearing of [.72, 1, .42, .20, 1.28]) {
      axis.set(model.sign * Math.sin(bearing), Math.tan(elevation * DEG), -Math.cos(bearing)).normalize();
      const incline = new Quaternion().setFromUnitVectors(up, axis);
      for (let i = -20; i <= 20; i++) {
        const rotation = incline.clone().multiply(new Quaternion().setFromAxisAngle(up, i * .085));
        const quaternion = rotation.clone().multiply(fit.turn);
        const wrist = fit.wrist.clone().applyQuaternion(rotation);
        const edge = floor(skin, quaternion, scale, held);
        // The free fingers can tuck underneath. Keep both the palm and
        // the grip clear while sliding nearer the writing tip.
        const ground = -(edge.y + wrist.y) / y;
        const clear = (.001 - Math.min(edge.palm, edge.grip) - wrist.y) / y;
        const slide = Math.max(clear, ground - .028, Math.min(ground, .025 - (index.y + thumb.y) / 2));
        const height = index.y + slide;
        if (height < .015 || height > .04 || edge.region < 3 || edge.region === 5) continue;
        if (support.clone().applyQuaternion(rotation).y >= 0) continue;
        wrist.addScaledVector(axis, slide);
        if (side === 'left' && wrist.dot(below) < .035) continue;
        // The last link follows the barrel towards the nib. Compare the
        // two projections separately, as in overhead and front views.
        const link = distal.clone().applyQuaternion(rotation);
        const angle = k => link.clone().setComponent(k, 0).angleTo(axis.clone().setComponent(k, 0));
        const cost = 32 * (Math.abs(height - .022) + Math.abs(thumb.y + slide - .028))
          + .21 * (Math.abs(angle(1) - 41 * DEG) + Math.abs(angle(2) - 39 * DEG))
          + 3.2 * Math.abs(wrist.y - .024)
          + 1.7 * (edge.palm - edge.y) + 1.8 * (ground - slide) * y
          + .35 * Math.abs(wrist.x - model.sign * .083) + .4 * Math.abs(wrist.dot(below) - .068)
          + .0005 * Math.abs(elevation - 52);
        candidates.push({ rotation, slide, vertex: edge.vertex, cost });
      }
    }
  }
  // Finger placement gives a lower bound. Stop testing arm paths once
  // even a completely relaxed wrist could not improve the chosen hold.
  let best;
  for (const { cost, rotation, slide, vertex } of candidates.sort((a, b) => a.cost - b.cost)) {
    if (best && cost >= best.cost) break;
    const back = rotation.clone().invert().multiply(paper);
    const base = fit.wrist.clone().addScaledVector(up, slide);
    const anchor = inPen(new Vector3().fromArray(skin.posed, vertex * 3))
      .addScaledVector(up, slide).applyQuaternion(back.clone().invert());
    let strain = 0;
    for (const offset of checks) {
      const steerAt = steer(rotation, anchor, offset);
      const position = new Vector3(0, 0, steerAt.flex * span).applyQuaternion(back).add(base)
        .applyQuaternion(steerAt.rotation).add(start).add(offset.clone().applyQuaternion(paper));
      const target = { position, quaternion: steerAt.rotation.multiply(fit.turn) };
      const arm = solveHandChain(human.skeleton, side, target, { spine: false });
      if (!arm.reached) { strain = Infinity; break; }
      strain = Math.max(strain, .055 * (arm.wristFlex ** 2 + 5 * arm.wristDeviation ** 2 + .4 * arm.pronation ** 2));
    }
    if (Number.isFinite(strain) && (!best || cost + strain < best.cost))
      best = { rotation, slide, anchor, back, cost: cost + strain };
  }
  if (!best) throw RangeError(candidates.length
    ? 'No writing grip reaches the paper through the full stroke. Move the sheet nearer the writing shoulder.'
    : 'No writing grip clears the paper beside the nib. Change the grip or turn the sheet.');
  fit.wrist.y += best.slide;
  const { rotation, anchor, back } = best;
  const hand = rotation.clone().multiply(fit.turn);
  const gravity = up.clone().applyQuaternion(hand.clone().invert());
  const barrel = surface([spec.part], fit.wrist, fit.turn, scale);
  const seat = fit.wrist.clone().applyQuaternion(rotation).y;
  const distance = (points, i) => {
    const near = barrel(points, i);
    if (points === skin.posed && held.includes(skin.region[i / 3])) return near;
    const table = v.fromArray(points, i).dot(gravity) + seat / scale;
    return table < near.gap ? { gap: table, normal: gravity.toArray() } : near;
  };
  // Keep the steering pads together near the nib while the outer edge
  // settles. Let each slide around the barrel to meet the other fingers.
  const inverse = fit.turn.clone().invert();
  const spots = ['index', 'thumb'].map(digit => ({
    place: digit + '.pad', normal: up.clone().applyQuaternion(inverse), slide: 1e4,
    point: new Vector3(0, digit === 'index' ? .024 : .027, 0)
      .sub(fit.wrist).applyQuaternion(inverse).divideScalar(scale),
  }));
  relax(skin, values, values.slice(), [], { steps: 22, loose: 1.6, stride: .075, object: { distance, held, spots } });
  // Sliding can leave a pad just off the barrel. Close it where it is.
  relax(skin, values, values.slice(), [], { steps: 8, loose: 2, object: { distance, held } });
  const edge = floor(skin, hand, scale);
  fit.wrist.y -= (edge.y + seat) / up.clone().applyQuaternion(rotation).y;
  // The outer edge slides along the line. Split each upstroke between
  // moving the shaft in the fingers and pivoting about that edge.
  const poses = [-span, span].map(dz => {
    const wrist = fit.wrist.clone(), step = new Vector3(0, 0, dz / 3).applyQuaternion(back);
    const key = values.slice();
    if (dz) {
      // A little at a time, or the shaft ends up beyond the middle of the thumb.
      for (let k = 0; k < 3; k++) {
        const distance = surface([spec.part], wrist.add(step), fit.turn, scale);
        relax(skin, key, values, [], { steps: k < 2 ? 5 : 14, loose: 2, object: { distance, held } });
      }
      for (const a of model.angles)
        if (a.digit === 'pinky' || a.digit === 'ring' && !held.includes(3)) key[a.index] = values[a.index];
    }
    return { wrist, key };
  });
  return {
    rotation, paper,
    at(offset) {
      const { flex, rotation: turn } = steer(rotation, anchor, offset);
      const amount = Math.abs(flex), pose = poses[Number(flex >= 0)];
      const wrist = fit.wrist.clone().lerp(pose.wrist, amount);
      const digits = values.map((x, i) => x + (pose.key[i] - x) * amount);
      // When the nib lifts the bearing point can shift from the pinky
      // to the ring finger. Seat that point on the sheet by sliding
      // along the shaft, preserving every finger's radial contact.
      poseSkin(skin, digits);
      const low = floor(skin, turn.clone().multiply(fit.turn), scale).y;
      const height = low + wrist.clone().applyQuaternion(turn).y + offset.y;
      wrist.y -= height / up.clone().applyQuaternion(turn).y;
      return { rotation: turn, wrist, values: digits };
    },
  };
}
