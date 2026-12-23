// Contact queries on the posed LOD0 triangles. Cache topology only, so a
// new pose, identity or trouser fit cannot leave stale world coordinates.
import { Vector3 } from 'three';
import { contactSurfaces } from './cloth.mjs';

const cache = new WeakMap();

function regions(skeleton) {
  if (cache.has(skeleton)) return cache.get(skeleton);
  const patches = [];
  for (const mesh of contactSurfaces.get(skeleton) ?? []) {
    if (mesh.skeleton !== skeleton || mesh.userData.contact === false) continue;
    const { index, attributes: { position, skinIndex, skinWeight } } = mesh.geometry;
    const region = skeleton.bones.map(b => {
      if (/^(pelvis|thigh(_half)?_[lr])$/.test(b.name)) return 'lap';
      if (/^hand_[lr]$/.test(b.name)) return b.name.at(-1);
      if (/^(thumb|index|middle|ring|pinky)_0[123]_[lr]$/.test(b.name)) return b.name;
    });
    const kind = new Array(position.count);
    const patch = { mesh, l: [], r: [], lap: [], faces: [] };
    for (let i = 0; i < (index?.count ?? position.count); i += 3) {
      const face = [];
      for (let j = 0; j < 3; j++) {
        const id = index ? index.getX(i + j) : i + j;
        if (kind[id] === undefined) {
          let major = 0;
          for (let k = 1; k < 4; k++)
            if (skinWeight.getComponent(id, k) > skinWeight.getComponent(id, major)) major = k;
          kind[id] = region[skinIndex.getComponent(id, major)] ?? null;
          if (kind[id]) (patch[kind[id]] ??= []).push(id);
        }
        face.push(id);
      }
      if (face.every(id => kind[id] === 'lap')) patch.faces.push(face);
    }
    if (patch.lap.length || patch.l.length || patch.r.length) patches.push(patch);
  }
  cache.set(skeleton, patches);
  return patches;
}

const at = (mesh, i, p) => mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);

export function seatBottom(skeleton, seat, forward, length) {
  let low = Infinity;
  const p = new Vector3();
  for (const { mesh, lap } of regions(skeleton)) for (const i of lap) {
    at(mesh, i, p);
    if (p.y < low && Math.abs(p.dot(forward) - seat.dot(forward)) <= length * .24) low = p.y;
  }
  return low;
}

// Orthographically project the nearby triangles into a grid in the
// thigh plane. Each fingertip query needs only a 2D barycentric lookup.
export function thighSurface(skeleton, center, normal, length) {
  const grid = new Map(), pitch = .014 * length;
  const x = new Vector3(0, 0, 1).cross(normal);
  if (x.lengthSq() < .01) x.set(1, 0, 0).projectOnPlane(normal);
  x.normalize();
  const y = x.clone().cross(normal);
  const cell = u => Math.floor(u / pitch);
  const cx = center.dot(x), cy = center.dot(y), cz = center.dot(normal);
  const p = new Vector3();
  for (const { mesh, lap, faces } of regions(skeleton)) {
    const near = new Map();
    for (const i of lap) {
      at(mesh, i, p);
      if (p.distanceToSquared(center) > (.285 * length) ** 2 || p.dot(normal) < cz) continue;
      near.set(i, { u: p.dot(x) - cx, v: p.dot(y) - cy, h: p.dot(normal) - cz });
    }
    for (const [ia, ib, ic] of faces) {
      const a = near.get(ia), b = near.get(ib), c = near.get(ic);
      if (!a || !b || !c) continue;
      const du = b.u - a.u, dv = b.v - a.v, eu = c.u - a.u, ev = c.v - a.v;
      const det = du * ev - dv * eu;
      if (Math.abs(det) < 1e-14) continue;
      const tri = { a, du: du / det, dv: dv / det, eu: eu / det, ev: ev / det, dh: b.h - a.h, eh: c.h - a.h };
      const lastU = cell(Math.max(a.u, b.u, c.u)), lastV = cell(Math.max(a.v, b.v, c.v));
      for (let i = cell(Math.min(a.u, b.u, c.u)); i <= lastU; i++) {
        for (let j = cell(Math.min(a.v, b.v, c.v)); j <= lastV; j++) {
          const key = i + 64 * j;
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push(tri);
        }
      }
    }
  }
  return point => {
    const u = point.dot(x) - cx, v = point.dot(y) - cy;
    const faces = grid.get(cell(u) + 64 * cell(v));
    if (!faces) return Infinity;
    let height = -Infinity;
    for (const { a, du, dv, eu, ev, dh, eh } of faces) {
      const s = u - a.u, t = v - a.v;
      const b = s * ev - t * eu, c = t * du - s * dv;
      if (b >= 0 && c >= 0 && b + c <= 1) height = Math.max(height, a.h + b * dh + c * eh);
    }
    return point.dot(normal) - cz - height;
  };
}

export function patchGap(skeleton, key, surface) {
  const p = new Vector3();
  let gap = Infinity;
  for (const patch of regions(skeleton)) for (const i of patch[key] ?? [])
    gap = Math.min(gap, surface(at(patch.mesh, i, p)));
  return gap;
}

// Points spread over the lap, in the space of a joint. They tell whether the
// legs or the clothes on them have moved.
export function lapPoints(skeleton, joint, step = 23) {
  const p = new Vector3(), inverse = joint.matrixWorld.clone().invert(), out = [];
  for (const { mesh, lap } of regions(skeleton)) for (let i = 0; i < lap.length; i += step) {
    at(mesh, lap[i], p).applyMatrix4(inverse);
    out.push(p.x, p.y, p.z);
  }
  return out;
}
