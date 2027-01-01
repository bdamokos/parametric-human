import { baseGeometry, geometriesBelow, ownBelow, releaseShared, shareGeometry } from './shared/own-geometry.mjs';

export { releaseShared, shareGeometry };

// How many targets a mesh has from its base. Those of one figure alone follow them.
const given = new WeakMap();
export const baseTargets = mesh => given.get(mesh) ?? mesh.geometry.morphAttributes.position?.length ?? 0;

// Geometries that all figures of a base share, besides its own.
export const ofBase = new WeakSet();

// Give one figure's mesh an identity target of its own. The template keeps its
// geometry, and `own` takes the function that frees the copy.
export function addIdentity(mesh, name, move, tilt, own) {
  const source = mesh.geometry, geometry = mesh.geometry = shareGeometry(source);
  const { position = [], normal = [] } = source.morphAttributes, k = position.length;
  if (!given.has(mesh)) given.set(mesh, k);
  geometry.morphAttributes = { position: [...position, move] };
  if (normal.length === k) geometry.morphAttributes.normal = [...normal, tilt];
  geometry.morphTargetsRelative = true;
  mesh.morphTargetDictionary = { ...mesh.morphTargetDictionary, [name]: k };
  mesh.morphTargetInfluences = [...mesh.morphTargetInfluences ?? [], 0];
  own(() => releaseShared(geometry, source));
}

// Give one figure's mesh points of its own to move, and leave the template's.
export function ownPoints(mesh, own) {
  const source = mesh.geometry, geometry = mesh.geometry = shareGeometry(source), { position, normal } = source.attributes, { fullPosition } = source.userData;
  Object.assign(geometry.attributes, { position: position.clone(), normal: normal.clone() });
  if (fullPosition) geometry.userData.fullPosition = fullPosition === position ? geometry.attributes.position : fullPosition.clone();
  own(() => releaseShared(geometry, source));
}

// The numbers of an attribute, one after the other, for loops over all of them.
export const plain = attribute => !attribute.normalized && !attribute.isInterleavedBufferAttribute ? attribute.array
  : Float64Array.from({ length: attribute.itemSize * attribute.count }, (_, k) => attribute.getComponent(Math.floor(k / attribute.itemSize), k % attribute.itemSize));

/** Points at the same place have the same key, whatever seam of the texture divides them. */
export const placeKey = (at, i) => Math.round(1e6 * at[3 * i]) + ',' + Math.round(1e6 * at[3 * i + 1]) + ',' + Math.round(1e6 * at[3 * i + 2]);

/** For each point the first one at the same place, to a micrometre or, when `exact`, to the last digit. */
export function samePlace(at, exact) {
  const place = exact ? new Int32Array(Float32Array.from(at, v => v + 0).buffer) : Int32Array.from(at, v => Math.round(1e6 * v)), same = new Uint32Array(at.length / 3), mask = 2 ** (33 - Math.clz32(same.length)) - 1;
  // A point goes into the first free slot from where its numbers send it. A free one holds 0, a taken one its point and 1.
  const slots = new Uint32Array(mask + 1);
  for (let i = 0; i < same.length; i++) {
    const [x, y, z] = [place[3 * i], place[3 * i + 1], place[3 * i + 2]], mix = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
    let k = (mix ^ mix >>> 15) & mask;
    for (let j; (j = 3 * slots[k] - 3) >= 0 && (place[j] !== x || place[j + 1] !== y || place[j + 2] !== z);) k = k + 1 & mask;
    same[i] = (slots[k] ||= i + 1) - 1;
  }
  return same;
}

// A target for one look, without having it keep its numbers. See `lengthenLater` in detail.mjs.
export const glance = target => target.glance?.() ?? target;

// How the normals of a mesh turn when its points move, read from its triangles, for
// each of the `moves`.
export function turnedNormals({ geometry, morphTargetDictionary }, points, moves, identity, wholeSeams = false) {
  const { attributes: { normal }, index } = geometry, count = points.length / 3, corners = index ? plain(index) : null, total = index?.count ?? count;
  // Only the triangles that something moves count.
  const stirred = new Uint8Array(count), faces = [], known = new Map(), own = new Int32Array(count).fill(-1), some = [];
  for (const moved of moves) for (let i = 0; i < count; i++) if (moved[3 * i] || moved[3 * i + 1] || moved[3 * i + 2]) stirred[i] = 1;
  const weld = (i, near) => {
    if (own[i] >= 0) return;
    const key = placeKey(points, i);
    if (near && !known.has(key)) return;
    if (!known.has(key)) known.set(key, known.size);
    own[i] = known.get(key);
    some.push(i);
  };
  for (let f = 0; f < total; f += 3) {
    const a = corners ? corners[f] : f, b = corners ? corners[f + 1] : f + 1, c = corners ? corners[f + 2] : f + 2;
    if (!stirred[a] && !stirred[b] && !stirred[c]) continue;
    faces.push(a, b, c);
    weld(a), weld(b), weld(c);
  }
  // Body targets turn the other side of a seam too, even when only
  // one side has a triangle that moved.
  if (wholeSeams) for (let i = 0; i < count; i++) weld(i, true);
  // The sums of the triangles round each point.
  const around = moved => {
    const sum = new Float64Array(3 * known.size), at = (i, k) => points[3 * i + k] + (moved ? moved[3 * i + k] : 0);
    for (let f = 0; f < faces.length; f += 3) {
      const a = faces[f], b = faces[f + 1], c = faces[f + 2], x = at(a, 0), y = at(a, 1), z = at(a, 2);
      const px = at(b, 0) - x, py = at(b, 1) - y, pz = at(b, 2) - z, qx = at(c, 0) - x, qy = at(c, 1) - y, qz = at(c, 2) - z;
      const nx = py * qz - pz * qy, ny = pz * qx - px * qz, nz = px * qy - py * qx;
      for (let k = 0; k < 3; k++) {
        const o = 3 * own[faces[f + k]];
        sum[o] += nx;
        sum[o + 1] += ny;
        sum[o + 2] += nz;
      }
    }
    for (let o = 0; o < sum.length; o += 3) {
      const long = Math.hypot(sum[o], sum[o + 1], sum[o + 2]);
      for (let k = 0; k < 3; k++) sum[o + k] /= long;
    }
    return sum;
  };
  const targets = Object.entries(morphTargetDictionary ?? {}).filter(([name, k]) => identity[name] && geometry.morphAttributes.normal?.[k]).map(([name, k]) => [plain(geometry.morphAttributes.normal[k]), identity[name]]);
  const had = Float64Array.from(plain(normal)), before = around();
  for (const [tilt, share] of targets) for (const i of some) for (let k = 3 * i; k < 3 * i + 3; k++) had[k] += share * tilt[k];
  return moves.map(moved => {
    const after = around(moved), out = new Float32Array(3 * count);
    for (const i of some) {
      const o = 3 * own[i], at = 3 * i, x = had[at], y = had[at + 1], z = had[at + 2], long = Math.hypot(x, y, z);
      const tx = x + long * (after[o] - before[o]), ty = y + long * (after[o + 1] - before[o + 1]), tz = z + long * (after[o + 2] - before[o + 2]), size = Math.hypot(tx, ty, tz) || 1;
      // A triangle without an area has no way to turn.
      if (Number.isNaN(tx + ty + tz)) continue;
      out[at] = tx * long / size - x;
      out[at + 1] = ty * long / size - y;
      out[at + 2] = tz * long / size - z;
    }
    return out;
  });
}

// Give a mesh more targets while it is in use, without a new geometry for those who
// hold on to this one. The geometry `source` of the base, or one that its figures share,
// is copied first.
export function attachTargets(mesh, targets, source, own) {
  const root = baseGeometry(mesh.geometry);
  if (root === source || ofBase.has(root)) ownBelow(mesh, () => {
    const copy = mesh.geometry = shareGeometry(root);
    own(() => releaseShared(copy, root));
  });
  const { geometry } = mesh, { position = [], normal = [] } = geometry.morphAttributes, names = mesh.morphTargetDictionary ??= {}, last = targets.at(-1);
  if (position[names[last.name]] === last.move) return;
  if (!given.has(mesh)) given.set(mesh, position.length);
  const from = names[targets[0].name] ?? position.length, influences = mesh.morphTargetInfluences ??= [];
  // Several meshes and a later version of this geometry may share the lists.
  const next = { ...geometry.morphAttributes, position: [...position.slice(0, from), ...targets.map(({ move }) => move)] };
  if (normal.length === position.length) next.normal = [...normal.slice(0, from), ...targets.map(({ tilt }) => tilt)];
  targets.forEach(({ name }, k) => {
    names[name] = from + k;
    influences[from + k] ??= 0;
  });
  // The mesh keeps listing these targets when a layer comes off, so the
  // geometry that comes out below needs them too.
  for (const each of [geometry, ...geometriesBelow(geometry)]) {
    each.morphTargetsRelative = true;
    each.morphAttributes = next;
  }
}
