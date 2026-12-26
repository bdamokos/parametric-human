// What hangs loose on a figure: earrings, charms, tags. A part registers its
// moving meshes here while it is installed. After every pose they come to rest
// under gravity, against the skin and clothes near them.
import { Matrix4, Triangle, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { fittedPositions } from '../garment.mjs';
import { hangingFor } from '../shared/hung.mjs';
import { skinner } from '../shared/posed-points.mjs';
import { wearsChain } from './chains.mjs';
import { trunkContact } from './trunk.mjs';

const { skin } = contract.asset.materials;

// The skin and clothes around `at`, a point of the socket in metres, on the
// light level. A piece reaches `reach` metres. `near` leaves out what the piece
// goes through, and `skip(point)` what it hangs from, both in socket metres. `frame`
// is any other Object3D that moves with the skin there, instead of the socket. With
// `bind`, the matrix from the unposed skin to it, the figure may stand in any pose.
// Small parts close to the skin give the detailed one in `on`, a list from skinOf.
export function figureContact(figure, { socket, frame = figure.socket(socket), at = [0, 0, 0], reach, near = 0, skip = () => false, on, bind }) {
  const into = bind?.clone() ?? frame.matrixWorld.clone().invert(), centre = new Vector3().fromArray(at);
  const patches = [], p = new Vector3();
  const worn = mesh => mesh.isSkinnedMesh && (mesh.material.name === skin || mesh.material.name.startsWith('Garment_'));
  const shapes = on ?? figure.lod[1].filter(worn).map(mesh => ({ mesh, points: fittedPositions(mesh), index: (mesh.geometry.userData.fullIndex ?? mesh.geometry.index).array }));
  for (const { mesh, points, index } of shapes) {
    const inside = new Map(), corners = [], ids = [];
    const has = i => {
      if (!inside.has(i)) {
        p.fromArray(points, 3 * i).applyMatrix4(into);
        const d = p.distanceTo(centre);
        inside.set(i, d < reach && d > near && !skip(p) ? ids.push(i) - 1 : -1);
      }
      return inside.get(i);
    };
    for (let k = 0; k < index.length; k += 3) {
      const face = [has(index[k]), has(index[k + 1]), has(index[k + 2])];
      if (face.every(i => i >= 0)) corners.push(...face);
    }
    // The surface goes on beyond an edge with one face, so that edge says nothing
    // about inside and outside. A bit for each corner that faces such an edge.
    const edges = new Map(), edge = (k, i) => { const a = same(corners[k + (i + 1) % 3]), b = same(corners[k + (i + 2) % 3]); return a < b ? a + '/' + b : b + '/' + a; };
    // Seams of the texture have two vertices in one place.
    const places = new Map(), same = i => { const key = [0, 1, 2].map(a => Math.round(points[3 * ids[i] + a] * 1e6)).join(); if (!places.has(key)) places.set(key, i); return places.get(key); };
    for (let k = 0; k < corners.length; k += 3) for (let i = 0; i < 3; i++) edges.set(edge(k, i), (edges.get(edge(k, i)) ?? 0) + 1);
    const open = Uint8Array.from({ length: corners.length / 3 }, (_, f) => [0, 1, 2].reduce((bits, i) => bits | (edges.get(edge(3 * f, i)) === 1) << i, 0));
    if (corners.length) patches.push({ mesh, ids, corners, open, planes: new Float64Array(7 * corners.length / 3), points: null });
  }
  const triangle = new Triangle(), close = new Vector3(), normal = new Vector3(), shares = new Vector3();
  let stale = true;
  // The bones that carry these points, against the socket. A skinned point goes
  // no further than the most moved of them takes it, so a part that is well clear
  // needs no skin at all.
  const now = new Matrix4(), carriers = patches.flatMap(({ mesh, ids }) => {
    const { skinIndex, skinWeight } = mesh.geometry.attributes, used = new Set();
    for (const i of ids) for (let k = 0; k < 4; k++) if (skinWeight.getComponent(i, k)) used.add(skinIndex.getComponent(i, k));
    return [...used].map(i => mesh.skeleton.bones[i]);
  });
  const bones = [...new Set(carriers)].map(bone => ({ bone, last: null, centre: new Vector3() })), seen = new Vector3(), back = new Matrix4();
  function moved() {
    into.copy(frame.matrixWorld).invert();
    let most = 0;
    for (const one of bones) {
      now.multiplyMatrices(into, one.bone.matrixWorld);
      if (!one.last) { one.last = now.clone(); most = Infinity; continue; }
      const e = now.elements, l = one.last.elements;
      // The middle of the patch in the space of the bone.
      one.centre.copy(centre).applyMatrix4(back.copy(now).invert());
      seen.copy(one.centre).applyMatrix4(one.last).sub(centre);
      let turn = 0;
      for (let k = 0; k < 11; k++) if (k % 4 < 3) turn += (e[k] - l[k]) ** 2;
      most = Math.max(most, seen.length() + Math.sqrt(turn) * reach);
      one.last.copy(now);
    }
    return most;
  }
  // Whether faces, muscles or cloth have changed the points themselves.
  function reshaped() {
    let changed = false;
    for (const patch of patches) {
      const { mesh, ids } = patch, { attributes: { position }, morphAttributes } = mesh.geometry;
      // A chest gets targets of its own when the figure first leans or lies down.
      const targets = morphAttributes.position ?? [];
      if (patch.targets !== targets.length) {
        patch.targets = targets.length;
        patch.morphs = targets.flatMap((target, k) => ids.some(i => target.getX(i) || target.getY(i) || target.getZ(i)) ? [k] : []);
      }
      if (patch.version !== position.version || patch.position !== position) { patch.position = position; patch.version = position.version; changed = true; }
      patch.morphs.forEach((k, n) => {
        const value = mesh.morphTargetInfluences[k];
        if ((patch.values ??= [])[n] !== value) { patch.values[n] = value; changed = true; }
      });
    }
    return changed;
  }
  return {
    gap: 0, travel: 0, follows: true,
    get points() { return patches.reduce((sum, { ids }) => sum + ids.length, 0); },
    update() {
      const most = moved(), changed = reshaped();
      this.travel += changed || most === Infinity ? 1 : most * frame.matrixWorld.getMaxScaleOnAxis();
      stale = true;
    },
    take() {
      for (const patch of patches) {
        // Take the vertices up late: the skin is still being finished while parts install.
        const points = patch.points = (patch.reader ??= skinner(patch.mesh, patch.ids)).pose(), { corners, planes } = patch;
        for (let k = 0, o = 0; k < corners.length; k += 3, o += 7) {
          const a = 3 * corners[k], b = 3 * corners[k + 1], c = 3 * corners[k + 2];
          const ux = points[b] - points[a], uy = points[b + 1] - points[a + 1], uz = points[b + 2] - points[a + 2];
          const vx = points[c] - points[a], vy = points[c + 1] - points[a + 1], vz = points[c + 2] - points[a + 2];
          const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.sqrt(x * x + y * y + z * z) || 1;
          planes[o] = x / l; planes[o + 1] = y / l; planes[o + 2] = z / l;
          const mx = planes[o + 3] = (points[a] + points[b] + points[c]) / 3, my = planes[o + 4] = (points[a + 1] + points[b + 1] + points[c + 1]) / 3, mz = planes[o + 5] = (points[a + 2] + points[b + 2] + points[c + 2]) / 3;
          let r = 0;
          for (const i of [a, b, c]) r = Math.max(r, (points[i] - mx) ** 2 + (points[i + 1] - my) ** 2 + (points[i + 2] - mz) ** 2);
          planes[o + 6] = Math.sqrt(r);
        }
      }
      stale = false;
    },
    // The way out for a ball of `radius` at `point`, if it is under the surface.
    push(point, radius, out) {
      if (stale) this.take();
      // Deeper than this is the other side of the body.
      const deep = .015;
      let best = deep + radius, sign = 0, beyond = false;
      for (const { points, corners, planes, open } of patches) for (let k = 0, o = 0; k < corners.length; k += 3, o += 7) {
        const x = point.x - planes[o + 3], y = point.y - planes[o + 4], z = point.z - planes[o + 5], far = best + planes[o + 6];
        if (x * x + y * y + z * z > far * far) continue;
        triangle.a.fromArray(points, 3 * corners[k]);
        triangle.b.fromArray(points, 3 * corners[k + 1]);
        triangle.c.fromArray(points, 3 * corners[k + 2]);
        triangle.closestPointToPoint(point, close);
        const d = close.distanceTo(point), side = x * planes[o] + y * planes[o + 1] + z * planes[o + 2];
        // At an edge the face that is seen more squarely tells the side.
        if (d > best + 1e-7 || (d > best - 1e-7 && Math.abs(side) <= Math.abs(sign))) continue;
        best = Math.min(best, d);
        sign = side;
        beyond = false;
        if (open[k / 3] && side < 0) {
          triangle.getBarycoord(close, shares);
          for (let i = 0; i < 3; i++) if (open[k / 3] >> i & 1 && shares.getComponent(i) < 1e-3) beyond = true;
        }
        normal.set(planes[o], planes[o + 1], planes[o + 2]);
      }
      const depth = !sign ? -deep : beyond ? -best : radius - Math.sign(sign) * best;
      this.gap = -depth;
      if (depth <= 0) return false;
      out.copy(normal).multiplyScalar(depth);
      return true;
    },
  };
}

// The one way for a part to hang loose. In metres of the socket or the `anchor`:
//   { meshes, pivot, length, ... }   a pendulum of shared/hanging.mjs
//   { kind: 'chain', meshes, rest, ... }   a chain of rigid links, one mesh for
//                                    each node (shared/hanging-chain.mjs)
//   { strands, pieces, ... }         skinned chains that a figure wears (chains.mjs)
// `contact` is { reach, near, skip } for `figureContact`, or 'trunk' for the neck,
// shoulders and chest. `contacts` are more surfaces of any kind. The result is the
// `parent` for a next piece and has remove().
export function hangs(figure, { socket, anchor = figure.socket(socket), meshes, contact, contacts = [], ...spec }) {
  if (figure.meta.stage !== 'adult') throw new RangeError('Hanging accessories are for adult figures');
  const { solver } = hangingFor(figure), near = contact === 'trunk' ? trunkContact(figure) :
    contact ? [figureContact(figure, { socket, at: [...spec.pivot ?? [0, 0, 0]], ...contact })] : [];
  const all = [...near, ...contacts];
  if (spec.strands) return wearsChain(figure, { anchor, contacts: all, ...spec });
  return solver.add({ anchor, target: meshes, contacts: all, ...spec });
}
