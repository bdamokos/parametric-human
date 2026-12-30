// Contact between the posed skin and its support. World metres throughout.
import { MathUtils, Vector3 } from 'three';
import { contract } from './contract.mjs';
import { DEG, finite, worldPoint, worldRotation } from './math.mjs';
import { liftOf, raiseThigh } from './shared/limb-rig.mjs';
import { visitLowest } from './shared/lowest.mjs';

const sides = ['l', 'r'];
const seatBone = /^(pelvis|thigh(_half)?_[lr])$/;

function insideSeat(p, seatBox, pelvis, scale) {
  if (!seatBox) return p.distanceTo(pelvis) <= .24 * scale;
  const [lo, hi] = seatBox;
  return p.x >= lo[0] && p.x <= hi[0] && p.z >= lo[2] && p.z <= hi[2];
}

// Lowest skin point, or lowest seat skin when seated. Also fills patch.low.
function lowestPoint({ lod, bones, level: { parts } = {} }, { seated, patches, scale, seatBox }) {
  const p = new Vector3(), pelvis = worldPoint(bones.pelvis);
  // Buttocks that rest on a level plane carry the weight through a skirt, which only then drapes over them. With joints
  // alone it stays as it hung on someone who stands, and carries them.
  const level = seated && parts?.motion !== 'joints' && lod[0].some(mesh => mesh.userData.hangs) && lod[0].some(mesh => mesh.morphTargetDictionary?.seat_l !== undefined);
  let bottom = Infinity;
  for (const mesh of lod[0]) {
    // The sitter comes down on the tail of a sewn garment, not the other way round.
    if (!mesh.visible || mesh.userData.contact === false || (seated && mesh.userData.sewn) || (level && mesh.userData.hangs)) continue;
    const { geometry, skeleton } = mesh, { skinIndex, skinWeight } = geometry.attributes;
    const seat = seated && skeleton?.bones.map(bone => seatBone.test(bone.name));
    const seatShare = i => {
      let share = 0;
      for (let j = 0; j < 4; j++) if (seat[skinIndex.getComponent(i, j)]) share += skinWeight.getComponent(i, j);
      return share;
    };
    const limit = () => patches.reduce((most, patch) => Math.max(most, patch.low), bottom);
    visitLowest(mesh, limit, i => {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      for (const patch of patches) {
        if (p.distanceTo(patch.centre) < patch.radius) patch.low = Math.min(patch.low, p.y);
      }
      if (p.y >= bottom) return;
      if (seated && !(seat && insideSeat(p, seatBox, pelvis, scale) && seatShare(i) > .5)) return;
      bottom = p.y;
    }, seat && !patches.length ? seat : undefined, level ? geometry.userData.fullIndex : undefined);
  }
  if (!Number.isFinite(bottom)) throw new Error('Cannot locate the support surface');
  // The skirt between them takes a little room.
  return level ? bottom - .006 : bottom;
}

// Lift the trailing shins just enough for the knees to be the lowest point.
function liftShins(joints, start, gap, bones) {
  for (const s of sides) {
    const knee = 'knee_' + s;
    const shin = worldPoint(bones['calf_' + s]).distanceTo(worldPoint(bones['foot_' + s]));
    const lift = Math.asin(MathUtils.clamp((gap + .0005) / shin, -1, 1)) * MathUtils.RAD2DEG;
    const flex = joints[knee]?.flex ?? 0;
    joints[knee] = { ...joints[knee], flex: Math.min(flex + lift, (start[knee]?.flex ?? 0) + 12) };
  }
}

// Lower raised heels about the hips and keep the angle of the feet. On a
// chair the shins keep their angle as well. gain scales the step, and `turned`
// holds how far each thigh has come since `start`.
function lowerHeels(joints, start, gap, { root, bones }, onChair, gain, turned) {
  const upright = worldRotation(root).invert();
  for (const [s, sign] of [['l', 1], ['r', -1]]) {
    const hip = 'hip_' + s, follower = (onChair ? 'knee_' : 'ankle_') + s;
    const arm = worldPoint(bones[(onChair ? 'calf_' : 'foot_') + s]).sub(worldPoint(bones['thigh_' + s])).applyQuaternion(upright);
    turned[s] = MathUtils.clamp(turned[s] - gain * gap / DEG / Math.max(.15, liftOf(joints[hip], sign, arm)), -24, 24);
    joints[hip] = { ...start[hip], ...raiseThigh(start[hip], sign, turned[s]) };
    joints[follower] = { ...start[follower], flex: (start[follower]?.flex ?? 0) + turned[s] };
  }
}

// Move the figure vertically onto its support. With fitSupports, also refine
// the knees of a kneel and the heels of a seated pose, and return that pose.
export function groundPose(figure, apply, entry, { fitSupports = false, floorY, seatBox } = {}) {
  const { root, bones } = figure, { base, surfaceY, seat } = entry;
  if (surfaceY == null) return { ...apply(entry), pose: entry, offset: 0 };
  finite(surfaceY, 'surfaceY');
  const knees = fitSupports && base === 'kneel';
  const heels = fitSupports && (base === 'floor_sit' || Boolean(seat && Number.isFinite(floorY)));
  const target = heels && seat ? floorY : surfaceY;
  const turned = { l: 0, r: 0 };
  let pose = entry, gain = 1, last = null;
  for (let pass = 0; ; pass++) {
    const state = apply(pose), scale = state.height / contract.pose.referenceHeight;
    const patches = knees || heels ? sides.map(s => ({
      centre: worldPoint(bones[(knees ? 'calf_' : 'foot_') + s]), radius: (knees ? .115 : .2) * scale, low: Infinity,
    })) : [];
    const offset = surfaceY - lowestPoint(figure, { seated: Boolean(seat || heels), patches, scale, seatBox: seat && seatBox });
    root.position.y += offset;
    root.updateMatrixWorld(true);
    if (!patches.length) return { ...state, pose, offset };
    const gap = Math.min(...patches.map(patch => patch.low)) + offset - target;
    if (Math.abs(gap) < 1e-6 || pass === 10) return { ...state, pose, offset, gap };
    // Lowering the thighs also moves the seat contact, so a step closes only
    // part of the gap. Size the next one by what the last one achieved.
    const closed = last === null ? 1 : 1 - gap / last;
    gain = closed > 0 ? MathUtils.clamp(gain / closed, .25, 8) : 1;
    last = gap;
    const joints = { ...pose.joints };
    if (knees) liftShins(joints, entry.joints ?? {}, gap, bones);
    else lowerHeels(joints, entry.joints ?? {}, gap, figure, Boolean(seat), gain, turned);
    pose = { ...entry, joints };
  }
}

// Highest surface point over each [x, z] column. Vertical faces hold nothing up.
export function supportHeights(meshes, columns, ceiling = Infinity) {
  const heights = new Float64Array(columns.length).fill(-Infinity);
  const range = k => [Math.min(...columns.map(c => c[k])), Math.max(...columns.map(c => c[k]))];
  const [x0, x1] = range(0), [z0, z1] = range(1);
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  for (const mesh of meshes) {
    const { index, attributes: { position } } = mesh.geometry;
    const count = (index ?? position).count;
    for (let k = 0; k < count; k += 3) {
      [a, b, c].forEach((p, j) => mesh.getVertexPosition(index ? index.getX(k + j) : k + j, p).applyMatrix4(mesh.matrixWorld));
      if (Math.max(a.x, b.x, c.x) < x0 || Math.min(a.x, b.x, c.x) > x1) continue;
      if (Math.max(a.z, b.z, c.z) < z0 || Math.min(a.z, b.z, c.z) > z1) continue;
      const area = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
      if (Math.abs(area) < 1e-12) continue;
      columns.forEach(([x, z], i) => {
        const u = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / area;
        const v = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / area;
        if (Math.min(u, v, 1 - u - v) < -1e-9) return;
        const y = u * a.y + v * b.y + (1 - u - v) * c.y;
        if (y <= ceiling && y > heights[i]) heights[i] = y;
      });
    }
  }
  return heights;
}

// Height at which a rigid flat base rests. The contacts must surround its
// middle, so a piece hanging over an edge throws instead of floating.
export function restingHeight(meshes, footprint, ceiling, tolerance = .004) {
  const heights = supportHeights(meshes, footprint, ceiling);
  const y = Math.max(...heights);
  if (!Number.isFinite(y)) throw new Error('No supporting surface below');
  const [mx, mz] = [0, 1].map(k => footprint.reduce((sum, p) => sum + p[k], 0) / footprint.length);
  const contacts = footprint.filter((_, i) => heights[i] >= y - tolerance);
  for (let i = 0; i < 16; i++) {
    const dx = Math.cos(i * Math.PI / 8), dz = Math.sin(i * Math.PI / 8);
    if (!contacts.some(([x, z]) => (x - mx) * dx + (z - mz) * dz > 1e-6)) throw new Error('Unbalanced on its support');
  }
  return y;
}
