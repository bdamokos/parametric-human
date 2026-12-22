// The posed body as a smooth outline an arm can feel its way around. Trunk
// and head are one table of radii around the spine, measured from the worn
// surfaces. A query gives the distance to it and the way out.
import { Mesh, Quaternion, Vector3 } from 'three';
import { contactSurfaces } from '../shared/cloth.mjs';

const nodes = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head'];
const sectors = 36, spacing = .02;
const segments = { upper: ['upperarm_'], lower: ['lowerarm_'], hand: ['hand_', 'thumb_', 'index_', 'middle_', 'ring_', 'pinky_'] };
const X = new Vector3(1, 0, 0), Z = new Vector3(0, 0, 1);
const profiles = new WeakMap();

// Radii of a bare arm as shares of its length, from the shoulder to the elbow
// and from the elbow to the wrist, for skeletons without a surface.
const bare = { upper: [.10, .09, .084, .076, .07], lower: [.068, .067, .056, .047, .039] };

// Position along the axis, direction around it and distance from it.
function locate(axis, p, out) {
  const { points, frames, starts } = axis;
  let near = Infinity;
  const { d, foot, q, x, z } = out;
  for (let i = 0; i + 1 < points.length; i++) {
    d.subVectors(points[i + 1], points[i]);
    const t = Math.min(1, Math.max(0, foot.subVectors(p, points[i]).dot(d) / d.lengthSq()));
    foot.copy(points[i]).addScaledVector(d, t);
    const r = foot.distanceTo(p);
    if (r >= near) continue;
    near = r;
    out.index = i;
    out.t = t;
  }
  const { index: i, t } = out;
  out.along.subVectors(points[i + 1], points[i]).normalize();
  foot.lerpVectors(points[i], points[i + 1], t);
  q.slerpQuaternions(frames[i], frames[i + 1], t);
  x.copy(X).applyQuaternion(q);
  z.copy(Z).applyQuaternion(q);
  d.subVectors(p, foot);
  out.angle = Math.atan2(d.dot(x), d.dot(z));
  out.r = near;
  out.row = (starts[i] + t * (starts[i + 1] - starts[i])) / spacing;
  return out;
}
const scratch = () => ({ d: new Vector3(), foot: new Vector3(), q: new Quaternion(), x: new Vector3(), z: new Vector3(), along: new Vector3() });

function spline(t, w) {
  const u = 1 - t;
  w[0] = u * u * u / 6; w[1] = (4 - 6 * t * t + 3 * t * t * t) / 6; w[2] = (4 - 6 * u * u + 3 * u * u * u) / 6; w[3] = t * t * t / 6;
  w[4] = -u * u / 2; w[5] = (3 * t * t - 4 * t) / 2; w[6] = (4 * u - 3 * u * u) / 2; w[7] = t * t / 2;
}

// Fill and round a table of radii, or null if it holds nothing.
function smooth(table, rows) {
  // Close the gaps between vertices from their neighbours.
  for (let pass = 0; pass < 60 && table.includes(0); pass++) {
    const old = table.slice();
    for (let i = 0; i < rows; i++) for (let j = 0; j < sectors; j++) {
      if (old[i * sectors + j]) continue;
      let sum = 0, n = 0;
      for (const [a, b] of [[i, j + 1], [i, j + sectors - 1], [i - 1, j], [i + 1, j]]) {
        const v = a >= 0 && a < rows ? old[a * sectors + b % sectors] : 0;
        if (v) { sum += v; n++; }
      }
      if (n) table[i * sectors + j] = sum / n;
    }
  }
  // The smooth surface through the table would cut the tops off the chest and
  // the nose. Raise what lies below them.
  const measured = table.slice(), near = [1 / 6, 2 / 3, 1 / 6];
  for (let pass = 0; pass < 3; pass++) {
    const old = table.slice();
    for (let i = 0; i < rows; i++) for (let j = 0; j < sectors; j++) {
      let level = 0;
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
        level += near[a] * near[b] * old[Math.min(rows - 1, Math.max(0, i + a - 1)) * sectors + (j + b + sectors - 1) % sectors];
      }
      table[i * sectors + j] += Math.max(0, measured[i * sectors + j] - level);
    }
  }
  return table.includes(0) ? null : table;
}

function measure(skeleton, surfaces) {
  const { bones, boneInverses } = skeleton, names = bones.map(b => b.name);
  const bind = name => new Vector3().setFromMatrixPosition(boneInverses[names.indexOf(name)].clone().invert());
  // The spine from the crotch to the crown, in the pose the skin was bound in.
  const at = nodes.map(bind), last = at.length - 1;
  const rest = [at[0].clone().addScaledVector(at[1].clone().sub(at[0]), -1), ...at, at[last].clone().add(at[last].clone().sub(at[last - 1]).multiplyScalar(1.1))];
  const owner = [0, ...nodes.keys(), last].map(i => names.indexOf(nodes[i]));
  const starts = [0];
  for (let i = 1; i < rest.length; i++) starts.push(starts[i - 1] + rest[i].distanceTo(rest[i - 1]));
  const axis = { points: rest, frames: rest.map(() => new Quaternion()), starts };
  const rows = Math.ceil(starts.at(-1) / spacing) + 1;
  const worn = new Float64Array(rows * sectors), bareTrunk = new Float64Array(rows * sectors), limbs = {}, p = new Vector3(), found = scratch();
  const part = names.map(n => /_[lr]$/.test(n) ? /^(thigh|calf|foot|ball)/.test(n) ? 'leg' : Object.keys(segments).find(k => segments[k].some(s => n.startsWith(s))) ?? null : null);
  for (const s of ['l', 'r']) {
    const [upper, lower, hand, knuckle] = ['upperarm_', 'lowerarm_', 'hand_', 'middle_01_'].map(n => names.includes(n + s) ? bind(n + s) : null);
    limbs[s] = { length: upper.distanceTo(lower) + lower.distanceTo(hand), ends: { upper: [upper, lower], lower: [lower, hand] }, reach: knuckle ? knuckle.distanceTo(hand) : 0,
      sleeve: { upper: [[], [], [], [], []], lower: [[], [], [], [], []] }, skin: { upper: [[], [], [], [], []], lower: [[], [], [], [], []] } };
  }
  for (const mesh of surfaces ?? []) {
    if (mesh.skeleton !== skeleton || !/^(Human_skin|Garment_)/.test(mesh.material.name)) continue;
    const { index, attributes: { position, skinIndex, skinWeight } } = mesh.geometry, body = mesh.material.name.startsWith('Human_skin'), used = new Uint8Array(position.count);
    if (index) for (const i of index.array) used[i] = 1;
    // Film detail adds vertices after the original ones. Without them the arms
    // move the same at every level of detail.
    const count = mesh.geometry.userData.sourceVertexCount ?? position.count;
    for (let i = 0; i < count; i++) {
      // The skin counts below clothes too, where it tells how much they give.
      if (index && !used[i] && !body) continue;
      let arm = 0, leg = 0, most = 0, main = null, side = null;
      for (let j = 0; j < 4; j++) {
        const b = skinIndex.getComponent(i, j), w = skinWeight.getComponent(i, j), k = part[b];
        if (k === 'leg') leg += w; else if (k) arm += w;
        if (w > most) [most, main, side] = [w, k, names[b].at(-1)];
      }
      Mesh.prototype.getVertexPosition.call(mesh, i, p).applyMatrix4(mesh.bindMatrix);
      if (arm > .6 && limbs[side]?.ends[main]) {
        const [a, b] = limbs[side].ends[main], d = b.clone().sub(a), t = p.clone().sub(a).dot(d) / d.lengthSq();
        if (t >= 0 && t < 1) {
          limbs[side][body ? 'skin' : 'sleeve'][main][Math.floor(5 * t)].push(p.distanceTo(d.multiplyScalar(t).add(a)));
        }
      }
      if (arm > .3 || leg > .5) continue;
      const { row, angle, r } = locate(axis, p, found), k = Math.min(rows - 1, Math.round(row)) * sectors
        + ((Math.round(angle * sectors / (2 * Math.PI)) % sectors) + sectors) % sectors;
      worn[k] = Math.max(worn[k], r);
      if (body) bareTrunk[k] = Math.max(bareTrunk[k], r);
    }
  }
  const table = smooth(worn, rows), flesh = table && (smooth(bareTrunk, rows)?.map((r, i) => Math.min(r, table[i])) ?? table);
  const radii = {};
  for (const s of ['l', 'r']) {
    const { length, sleeve, skin } = limbs[s];
    const each = (all, value) => Object.fromEntries(Object.entries(all).map(([k, list]) => [k, list.map((r, i) => value(r.length > 4 ? r.sort((a, b) => a - b)[r.length >> 1] : 0, k, i))]));
    const flesh = each(skin, (r, k, i) => r || bare[k][i] * length);
    radii[s] = { ...each(sleeve, (r, k, i) => Math.max(r, flesh[k][i])), hand: .026 * length, skin: flesh };
  }
  return { rest, owner, starts, rows, table, flesh, radii, inverses: owner.map(i => boneInverses[i]), bones: owner.map(i => bones[i]), scale: 1 };
}

// Radii of an arm whose sleeve is pressed to a share of its depth. Flesh stays.
export function pressed({ skin, hand, ...worn }, share) {
  const squeeze = part => worn[part].map((r, i) => Math.min(r, skin[part][i] + share * Math.max(0, r - skin[part][i])));
  return { upper: squeeze('upper'), lower: squeeze('lower'), hand };
}

// Share of the arm's thickness at t from 0 to 1 along one of its two bones.
export function thickness(list, t) {
  const u = Math.min(4, Math.max(0, 5 * t - .5)), i = Math.min(3, Math.floor(u));
  return list[i] + (u - i) * (list[i + 1] - list[i]);
}

// Fit once per figure. Build again after its proportions or clothes change.
export function createBodyEnvelope(skeleton) {
  const surfaces = contactSurfaces.get(skeleton);
  let profile = profiles.get(skeleton);
  if (profile?.surfaces !== surfaces) profiles.set(skeleton, profile = Object.assign(measure(skeleton, surfaces), { surfaces }));
  const { rest, starts, rows, table, flesh, inverses, bones } = profile, tables = new Map();
  const found = scratch(), wy = new Float64Array(8), wx = new Float64Array(8), around = new Vector3(), offset = new Vector3();
  const m = bones[0].matrixWorld.clone(), size = new Vector3(), shift = new Vector3();

  // The trunk with its clothes pressed to a share of their depth.
  function dressed(share) {
    if (!table || share === 1) return table;
    return tables.get(share) ?? tables.set(share, table.map((r, i) => flesh[i] + share * (r - flesh[i]))).get(share);
  }

  // The outline as the skeleton stands now, with any solid capsules added.
  function read(solids = [], share = 1) {
    const axis = { points: rest.map(() => new Vector3()), frames: rest.map(() => new Quaternion()), starts };
    for (let i = 0; i < rest.length; i++) {
      m.multiplyMatrices(bones[i].matrixWorld, inverses[i]).decompose(shift, axis.frames[i], size);
      axis.points[i].copy(rest[i]).applyMatrix4(m);
    }
    return { axis, solids, scale: size.x, table: dressed(share) };
  }

  // Signed distance of p from an outline. Writes the unit direction outwards.
  function distance({ axis, solids, scale, table: own }, p, normal, table = own) {
    let gap = Infinity;
    if (table) {
      const { row, angle, r, d, along } = locate(axis, p, found);
      const v = Math.min(rows - 1.001, Math.max(0, row)), u = ((angle / (2 * Math.PI)) + 1) * sectors;
      const i = Math.floor(v), j = Math.floor(u);
      spline(v - i, wy); spline(u - j, wx);
      let radius = 0, rise = 0, bend = 0;
      for (let a = 0; a < 4; a++) {
        const line = Math.min(rows - 1, Math.max(0, i + a - 1)) * sectors;
        let sum = 0, slope = 0;
        for (let b = 0; b < 4; b++) {
          const x = table[line + (j + b - 1) % sectors];
          sum += wx[b] * x; slope += wx[4 + b] * x;
        }
        radius += wy[a] * sum; rise += wy[4 + a] * sum; bend += wy[a] * slope;
      }
      radius *= scale;
      const far = Math.max(r, .02 * scale), up = rise / spacing, turn = bend * scale * sectors / (2 * Math.PI) / far;
      const c = 1 / Math.sqrt(1 + up * up + turn * turn);
      gap = (r - radius) * c;
      d.addScaledVector(along, -d.dot(along));
      if (d.lengthSq() < 1e-12) d.copy(found.z);
      d.normalize();
      around.crossVectors(along, d);
      normal.copy(d).addScaledVector(around, -turn).addScaledVector(along, -up).normalize();
    }
    for (const c of solids) {
      const dx = offset.subVectors(c.end, c.a), dd = dx.lengthSq();
      const t = dd ? Math.min(1, Math.max(0, (dx.x * (p.x - c.a.x) + dx.y * (p.y - c.a.y) + dx.z * (p.z - c.a.z)) / dd)) : 0;
      offset.multiplyScalar(-t).add(p).sub(c.a);
      const r = offset.length();
      if (r - c.radius >= gap) continue;
      gap = r - c.radius;
      if (r > 1e-9) normal.copy(offset).divideScalar(r);
    }
    return gap;
  }

  return { measured: Boolean(table), radii: profile.radii, read, dressed, distance };
}
