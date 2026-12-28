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

// Disposing a geometry frees every buffer it lists. Detach those that the
// template still owns first.
export function releaseShared(geometry, source) {
  if (geometry.index === source.index) geometry.index = null;
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    if (attribute === source.attributes[name]) delete geometry.attributes[name];
  }
  geometry.morphAttributes = {};
  geometry.dispose();
}
