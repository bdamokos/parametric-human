// Room for a walking aid beside its user: past the hips and the clothes, within
// reach of the arm and clear of the shoes. Metres.
// Method: docs/walking-aids.md.
import { Matrix4, Vector3 } from 'three';
import { contactSurfaces } from '../shared/cloth.mjs';
import { clamp } from './footstep-plan.mjs';
import { unposed } from '../shared/own-geometry.mjs';

const ARM = /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/;
const ROW = .02;

// How far a dressed person comes out to the sides without the arms, by height
// above the hip joints, for feet that stand `half` from the middle, and the
// radius of the sleeve a given way below the elbow.
export function measureRoom(skeleton, scale, half) {
  const { bones, boneInverses } = skeleton, at = name => new Vector3().setFromMatrixPosition(new Matrix4().copy(boneInverses[bones.findIndex(b => b.name === name)]).invert()).multiplyScalar(scale);
  const hip = at('thigh_l'), foot = at('foot_l'), elbow = at('lowerarm_l'), fore = at('hand_l').sub(elbow), long = fore.length(), arm = bones.map(b => ARM.test(b.name));
  const rows = new Map(), sleeve = new Float64Array(12), p = new Vector3();
  fore.divideScalar(long);
  for (const mesh of contactSurfaces.get(skeleton) ?? []) {
    if (mesh.skeleton !== skeleton || mesh.userData.overArms || (mesh.userData.contact === false && !mesh.material.name?.startsWith('Garment_'))) continue;
    const { index, userData, attributes: { position, skinIndex, skinWeight } } = mesh.geometry, count = userData.sourceVertexCount ?? position.count, used = index && new Uint8Array(position.count);
    if (used) for (const i of index.array) used[i] = 1;
    for (let i = 0; i < count; i++) if (!used || used[i]) {
      let held = 0;
      for (let j = 0; j < 4; j++) if (arm[skinIndex.getComponent(i, j)]) held += skinWeight.getComponent(i, j);
      unposed(mesh, i, p).applyMatrix4(mesh.bindMatrix).multiplyScalar(scale);
      if (held > .6 && p.x > 0) {
        p.sub(elbow);
        const along = p.dot(fore), k = Math.floor(along / long * sleeve.length);
        if (k >= 0 && k < sleeve.length) sleeve[k] = Math.max(sleeve[k], p.addScaledVector(fore, -along).length());
      } else if (held < .2) {
        const y = p.y - hip.y, row = Math.round(y / ROW);
        // The legs come together from the pose that they are modelled in.
        rows.set(row, Math.max(rows.get(row) ?? 0, Math.abs(p.x) - (foot.x - half) * clamp(-y / (hip.y - foot.y))));
      }
    }
  }
  const width = y => { const row = Math.round(y / ROW); return Math.max(...[-1, 0, 1].map(i => rows.get(row + i) ?? 0)); };
  return { width, sleeve: below => sleeve[clamp(Math.floor(below / long * sleeve.length), 0, sleeve.length - 1)] };
}

// How far a point is beside a shoe, outwards on its side, or before or behind
// it. A shoe is { x, z, yaw, heel, toe, room } on the floor.
function besideShoe({ x, z, yaw, heel, toe }, k, px, pz) {
  const c = Math.cos(yaw), n = Math.sin(yaw), dx = px - x, dz = pz - z, out = k * (dx * c + dz * n), on = -dx * n + dz * c, past = Math.max(heel - on, on - toe, 0);
  return { out, past, turn: [k * c, k * n] };
}

// How far outwards a tip has to go so that a shoe has its room.
export function outOf(shoe, k, x, z) {
  const { room } = shoe, { out, past, turn } = besideShoe(shoe, k, x, z);
  return { by: past < room ? Math.max(0, Math.sqrt(room * room - past * past) - out) : 0, turn };
}

// Moves the place of a tip, { x, z }, as little as it takes until every shoulder
// of `reach`, { at, yaw }, gets to it and it is out of every shoe.
// `short(shoulder, tip)` is what a straight arm lacks. Steps that get smaller end
// in the middle between shoulders that cannot all reach it.
export function settleTip(from, k, { reach, shoes, height, short }) {
  const tip = new Vector3(from.x, height(from.x, from.z), from.z);
  const put = (x, z) => tip.set(x, height(x, z), z);
  for (let i = 0; i < 60; i++) {
    let worst = 0, far = null;
    for (const shoulder of reach) { const lacks = short(shoulder, tip); if (lacks > worst) [worst, far] = [lacks, shoulder]; }
    if (far && worst > 5e-4) {
      const dx = far.at.x - tip.x, dz = far.at.z - tip.z, flat = Math.hypot(dx, dz), by = Math.min(.5, worst * far.at.distanceTo(tip) / Math.max(flat, .02) / Math.max(flat, .02)) * Math.min(1, 6 / i);
      put(tip.x + dx * by, tip.z + dz * by);
    }
    let push = null;
    for (const shoe of shoes) { const o = outOf(shoe, k, tip.x, tip.z); if (o.by > (push?.by ?? 5e-4)) push = o; }
    if (push) put(tip.x + push.turn[0] * push.by, tip.z + push.turn[1] * push.by);
    else if (worst <= 5e-4) break;
  }
  return { x: tip.x, z: tip.z };
}

// The room that a shoe takes on the floor, and the hips, which keep the forearm
// from the thigh.
export const shoeOf = (rig, side, aid, { ankle, yaw }) => ({ x: ankle.x, z: ankle.z, yaw, heel: 1.5 * rig[side].heel.z, toe: 1.55 * rig[side].ball.z, room: .055 * rig.legLength / .85 + aid.feet.r + .014 });
export const hipsOf = (arms, aid, { x, z }, yaw) => ({ x, z, yaw, heel: -.12, toe: .12, room: arms.half + aid.support.beside.out - .015 });

// Where on the tread of a foot, { position, yaw, rest }, a tip may stand that is
// at `tip` beside it: clear of the edge, of the riser behind, and further from the
// riser ahead, over which the shaft leans. The tip moves along the foot only.
export function onTread(tip, { position, yaw, rest }, height) {
  const n = -Math.sin(yaw), c = Math.cos(yaw), on = (tip.x - position.x) * n + (tip.z - position.z) * c, x = tip.x - on * n, z = tip.z - on * c, up = d => height(x + d * n, z + d * c) - rest.height;
  const end = way => { for (let d = 0; Math.abs(d) < .6; d += .01 * way) if (Math.abs(up(d)) > .02) return d - way * (up(d) < 0 ? .045 : way > 0 ? .11 : .07); return way * .6; };
  const back = end(-1), front = end(1), to = back > front ? (back + front) / 2 : clamp(on, back, front);
  return new Vector3(x + to * n, rest.height, z + to * c);
}
