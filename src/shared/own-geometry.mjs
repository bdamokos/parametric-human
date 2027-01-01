import { BufferGeometry, Vector3 } from 'three';
import { contract } from '../contract.mjs';

// Marks that something leaves on a figure's meshes on top of everything else,
// such as a hand pressing in, by figure and by mesh: { lift, press }. Whoever
// writes to these meshes lifts them first and presses them back afterwards.
export const dents = new WeakMap();

// Draws the eyes and the mouth of a figure once more. They shape only the geometry
// on top, so whoever takes that off calls this for the one that comes out below.
export const faces = new WeakMap();

const roots = new WeakMap(), members = new WeakMap();
const { userDataKey } = contract.asset;

export function rememberFigure(figure) {
  roots.set(figure.root, figure);
  figure.root.traverse(object => rememberFigureMember(figure, object));
}

export function rememberFigureMember(figure, object) {
  if (!members.has(object)) members.set(object, figure);
}

export const knownFigure = figure => figure?.root && roots.get(figure.root) === figure;

// Detached figure meshes keep their owner. A scene or an ordinary prop group
// does not make an otherwise unowned rigid mesh part of a figure.
export function acceptsFigureObject(figure, object) {
  const member = members.get(object);
  if (member && member !== figure) return false;
  let needsOwner = object.isSkinnedMesh || !!object.geometry?.attributes.skinIndex;
  for (let node = object; node; node = node.parent) {
    const owner = roots.get(node);
    if (owner) return owner === figure;
    if (node.userData?.[userDataKey]) return false;
    needsOwner ||= node.isBone || node.isSkinnedMesh;
  }
  return member === figure || !needsOwner;
}

// A per-figure geometry that shares its buffers with a template.
export function shareGeometry(source) {
  const geometry = new BufferGeometry();
  geometry.name = source.name;
  geometry.index = source.index;
  geometry.attributes = { ...source.attributes };
  geometry.morphAttributes = source.morphAttributes;
  geometry.morphTargetsRelative = source.morphTargetsRelative;
  geometry.userData = { ...source.userData };
  return geometry;
}

// Skin can move with another joint than the one whose flesh it covers: the root
// of the ball of the thumb stays with the wrist. By the shares that move it, what
// each point has `lent` and for each joint that borrowed the one that lent.
const covering = new WeakMap(), covers = new WeakMap();
export const keepCover = ({ skinWeight }, lent, lenders) => { covering.set(skinWeight, { lent, lenders }); };

// The same for a finer mesh, with a new point in the middle of each of the `edges`.
export function passCover(from, to, edges = []) {
  const known = covering.get(from.skinWeight);
  if (!known) return;
  const start = known.lent.length, lent = new Float32Array(start + edges.length / 2);
  lent.set(known.lent);
  for (let k = 0; k < edges.length; k += 2) lent[start + k / 2] = .5 * (lent[edges[k]] + lent[edges[k + 1]]);
  keepCover(to, lent, known.lenders);
}

/** The joints and shares that say what the skin covers, which are not always those that move it. Read them with `getComponent`. */
export function coverOf({ attributes: { skinIndex, skinWeight } }) {
  const known = covering.get(skinWeight);
  if (!known) return { skinIndex, skinWeight };
  if (covers.has(skinWeight)) return covers.get(skinWeight);
  const { lent, lenders } = known, { itemSize, count } = skinIndex, joints = new Map(), shares = new Map();
  lent.forEach((share, i) => {
    if (!share) return;
    const joint = Array.from({ length: itemSize }, (_, k) => skinIndex.getComponent(i, k)), part = joint.map((_, k) => skinWeight.getComponent(i, k));
    const from = joint.findIndex((id, k) => part[k] && lenders.has(id));
    if (from < 0) return;
    const lender = lenders.get(joint[from]), back = Math.min(share, part[from]);
    part[from] -= back;
    let to = joint.findIndex((id, k) => part[k] && id === lender);
    if (to < 0) part[to = part.indexOf(Math.min(...part))] = 0;
    joint[to] = lender;
    part[to] += back;
    joints.set(i, joint);
    shares.set(i, part);
  });
  // Shares away from the ball of the thumb may still change, so those are read as they are.
  const over = (own, attribute) => ({ itemSize, count, getComponent: (i, k) => lent[i] && own.has(i) ? own.get(i)[k] : attribute.getComponent(i, k) });
  const cover = { skinIndex: over(joints, skinIndex), skinWeight: over(shares, skinWeight) };
  covers.set(skinWeight, cover);
  return cover;
}

// A layer can be taken off while the layer above it still reads its buffers.
// Skip it when restoring the mesh and keep those buffers until their last reader goes.
const layers = new WeakMap();
// The layers right above a skin that is no layer itself. Only for skin of one figure:
// on a shared template the list would keep every figure that was ever made from it.
const above = new WeakMap();
const readersOf = geometry => layers.get(geometry)?.readers ?? above.get(geometry);

export function baseGeometry(geometry) {
  while (layers.has(geometry)) geometry = layers.get(geometry).source;
  return geometry;
}

// What a mesh falls back on as the layers above come off, from the top down.
export function* geometriesBelow(geometry) {
  while (layers.has(geometry)) yield geometry = layers.get(geometry).source;
}

// Do `work` with the clothes among `meshes` in their own geometry, without the
// copies that solvers show on top. What folds cloth writes to it, and a solver
// presses the new folds when it is applied again.
export function onOwnCloth(meshes, work) {
  const off = [];
  for (const mesh of meshes) if (layers.has(mesh.geometry) && (/^Garment_(?!feet)/.test(mesh.material.name) || mesh.userData.sewn)) {
    const top = mesh.geometry, own = mesh.geometry = baseGeometry(top);
    off.push([mesh, top, own]);
  }
  try { return work(); } finally {
    for (const [mesh, top, own] of off) if (mesh.geometry === own) {
      let layer = layers.get(top);
      while (layer && !layer.on) layer = layer.below;
      if (layer) mesh.geometry = layer.geometry;
    }
  }
}

// Give a mesh points of its own by way of `take`, below the layers that lie on it
// already, and return them. A layer reads what it lies on from its `source`.
export function ownBelow(mesh, take) {
  const top = mesh.geometry, base = mesh.geometry = baseGeometry(top);
  take(mesh);
  const own = mesh.geometry, over = new Set();
  if (base !== top) mesh.geometry = top;
  for (let layer = layers.get(top); layer; layer = layer.below) {
    const { userData } = layer.geometry;
    if (userData.fullPosition && userData.fullPosition === base.userData.fullPosition) userData.fullPosition = own.userData.fullPosition;
    if (layer.source !== base) continue;
    layer.source = own;
    over.add(layer);
  }
  above.set(own, over);
  return own;
}

export function mountGeometry(mesh, geometry, source, refresh) {
  let layer = layers.get(geometry);
  if (!layer) {
    const below = layers.get(source);
    layer = { mesh, geometry, source, below, readers: new Set(), retired: false, on: true };
    readersOf(source)?.add(layer);
    layers.set(geometry, layer);
  }
  layer.on = true;
  layer.refresh = refresh;
  mesh.geometry = geometry;
  return layer;
}

// `ranges` lists what changed as [start, count] in array elements. What the face and
// the hands wrote to a layer above stays there. `refresh` may return a longer list.
export function shapeChanged(geometry, ranges = [[0, 3 * geometry.attributes.position.count]]) {
  for (const layer of readersOf(geometry) ?? []) {
    if (!layer.on && !layer.readers.size) continue;
    shapeChanged(layer.geometry, layer.refresh?.(layer.on, ranges) ?? ranges);
  }
}

export function unmountGeometry(geometry) {
  const layer = layers.get(geometry);
  if (!layer.on) return;
  layer.on = false;
  const { mesh } = layer;
  if (mesh.geometry !== geometry) {
    // Readers keep this geometry until they go away. It now stands for its source.
    if (layer.readers.size) {
      shapeChanged(geometry, layer.refresh?.(false, []));
    }
    return;
  }
  let { source, below } = layer;
  while (below && !below.on) ({ source, below } = below);
  mesh.geometry = source;
}

function freeLayer(layer) {
  if (!layer.retired || layer.readers.size) return;
  const { geometry, source, below } = layer;
  freeShared(geometry, source);
  layers.delete(geometry);
  readersOf(source)?.delete(layer);
  if (below) freeLayer(below);
}

export function releaseShared(geometry, source) {
  const layer = layers.get(geometry);
  if (!layer) {
    freeShared(geometry, source);
    return;
  }
  unmountGeometry(geometry);
  layer.retired = true;
  freeLayer(layer);
}

// A copy can be freed under one that was made from it. The upper one puts the
// mesh back on what is left.
const freed = new WeakMap();
export function whatIsLeft(geometry) {
  while (freed.has(geometry)) geometry = freed.get(geometry);
  return geometry;
}

// Disposing a geometry frees every buffer it lists. Detach those that the
// template still owns first.
function freeShared(geometry, source) {
  freed.set(geometry, source);
  if (geometry.index === source.index) geometry.index = null;
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    if (attribute === source.attributes[name]) delete geometry.attributes[name];
  }
  geometry.morphAttributes = {};
  geometry.dispose();
}

// Copy the `ranges` of a shape without replacing any of a mounted layer's buffers.
export function copyShape(geometry, source, ranges) {
  for (const channel of ['position', 'normal']) for (const [start, count] of ranges) {
    const to = geometry.attributes[channel], from = source.attributes[channel], end = start + count;
    if (!from.isInterleavedBufferAttribute && to.array.constructor === from.array.constructor && to.normalized === from.normalized) {
      to.array.set(from.array.subarray(start, end), start);
    } else {
      for (let i = start / 3; i < end / 3; i++) for (let k = 0; k < from.itemSize; k++) to.setComponent(i, k, from.getComponent(i, k));
    }
  }
}

const move = new Vector3(), moved = new Vector3();

/** The corner `i` of a mesh with its shapes, before the skeleton moves it. `Mesh.prototype.getVertexPosition` gives
 * a skinned mesh that point in three.js 187, and the posed one since 188. */
export function unposed(mesh, i, target) {
  const { geometry: { attributes, morphAttributes, morphTargetsRelative }, morphTargetInfluences: shares } = mesh, shapes = morphAttributes.position;
  target.fromBufferAttribute(attributes.position, i);
  if (!shapes || !shares) return target;
  moved.set(0, 0, 0);
  for (let k = 0; k < shapes.length; k++) if (shares[k] !== 0) {
    move.fromBufferAttribute(shapes[k], i);
    moved.addScaledVector(morphTargetsRelative ? move : move.sub(target), shares[k]);
  }
  return target.add(moved);
}
