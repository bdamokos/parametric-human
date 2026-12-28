import { BufferGeometry } from 'three';
import { contract } from '../contract.mjs';

// Marks that something leaves on a figure's meshes on top of everything else,
// such as a hand pressing in, by figure and by mesh: { lift, press }. Whoever
// writes to these meshes lifts them first and presses them back afterwards.
export const dents = new WeakMap();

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

// A layer can be taken off while the layer above it still reads its buffers.
// Skip it when restoring the mesh and keep those buffers until their last reader goes.
const layers = new WeakMap();

export function mountGeometry(mesh, geometry, source) {
  let layer = layers.get(geometry);
  if (!layer) {
    const below = layers.get(source);
    if (below) below.readers++;
    layer = { mesh, geometry, source, below, readers: 0, retired: false, on: true };
    layers.set(geometry, layer);
  }
  layer.on = true;
  mesh.geometry = geometry;
}

export function unmountGeometry(geometry) {
  const layer = layers.get(geometry);
  layer.on = false;
  const { mesh } = layer;
  if (mesh.geometry !== geometry) return;
  let { source, below } = layer;
  while (below && !below.on) ({ source, below } = below);
  mesh.geometry = source;
}

function freeLayer(layer) {
  if (!layer.retired || layer.readers) return;
  const { geometry, source, below } = layer;
  freeShared(geometry, source);
  layers.delete(geometry);
  if (below) {
    below.readers--;
    freeLayer(below);
  }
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

// Disposing a geometry frees every buffer it lists. Detach those that the
// template still owns first.
function freeShared(geometry, source) {
  if (geometry.index === source.index) geometry.index = null;
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    if (attribute === source.attributes[name]) delete geometry.attributes[name];
  }
  geometry.morphAttributes = {};
  geometry.dispose();
}
