// MIT code · CC0 1.0 procedural geometry. Tyres under load: flat where they
// touch the floor of the model, with walls that bulge beside the contact.
import { Matrix4, Quaternion, Vector3 } from 'three';

// How far each rubber gives way, as a part of the width of its tyre. Air gives
// more than the solid rubber of a caster.
const give = { tyre: .075, tread: .075, reflective_band: .075, caster_tyre: .02, Thing_tyre: .05 };
export const isWheel = name => /^(fixed|caster|rear|steered)(_left|_right)?$/.test(name);
const SLICES = 120, slice = a => Math.floor((a / (2 * Math.PI) + 1) * SLICES) % SLICES;
const loaded = new WeakMap(), below = new Vector3(), way = new Quaternion(), place = new Matrix4(), hub = new Vector3();

function prepare(part, meshes) {
  let radius = 0, wide = 0, rim = Infinity;
  for (const { geometry: { attributes: { position: p } } } of meshes) for (let i = 0; i < p.count; i++) {
    const r = Math.hypot(p.getY(i), p.getZ(i));
    radius = Math.max(radius, r); rim = Math.min(rim, r); wide = Math.max(wide, Math.abs(p.getX(i)));
  }
  const sink = 2 * wide * Math.max(...meshes.map(m => give[m.material.name]));
  const rubber = meshes.map(mesh => {
    const source = mesh.geometry, geometry = mesh.geometry = source.clone(), { position, normal } = geometry.attributes, slices = Array.from({ length: SLICES }, () => []);
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i), z = position.getZ(i), r = Math.hypot(y, z), k = 1 + sink * height(r, rim, radius) / r;
      position.setXYZ(i, position.getX(i), y * k, z * k);
      slices[slice(Math.atan2(z, y))].push(i);
    }
    position.needsUpdate = true;
    return { mesh, geometry, slices, p: position.array.slice(), n: normal.array.slice(), pressed: [] };
  });
  return { rubber, radius: radius + sink, rim, wide, last: { down: new Vector3() } };
}
// From 0 at the rim to 1 on the running surface.
const height = (r, rim, radius) => Math.min(1, Math.max(0, (r - rim) / (radius - rim)));

function press(tyre, down, floor) {
  const { rubber, radius, rim, wide, last } = tyre;
  if (floor >= radius || last.floor === floor && last.down.distanceToSquared(down) < 1e-12) return;
  tyre.last = { floor, down: down.clone() };
  const reach = Math.acos(floor / radius), angle = Math.atan2(down.z, down.y), first = Math.floor(-reach / (2 * Math.PI) * SLICES) - 1;
  const at = new Vector3(), moved = new Vector3(), a = new Vector3(), b = new Vector3(), n = new Vector3();
  const move = (from, to) => {
    const r = Math.hypot(from.y, from.z), c = (from.y * down.y + from.z * down.z) / r, dent = Math.max(0, radius - floor / Math.max(c, .1)), s = height(r, rim, radius);
    const side = Math.max(-1, Math.min(1, from.x / wide * 1.6)), k = 1 - s * dent / r;
    return to.set(from.x + side * 2.4 * s * (1 - s) * dent, from.y * k, from.z * k);
  };
  for (const { geometry, slices, p, n: rest, pressed } of rubber) {
    const { position, normal } = geometry.attributes;
    for (const i of pressed) { position.setXYZ(i, p[3 * i], p[3 * i + 1], p[3 * i + 2]); normal.setXYZ(i, rest[3 * i], rest[3 * i + 1], rest[3 * i + 2]); }
    pressed.length = 0;
    for (let k = first; k <= -first; k++) for (const i of slices[(slice(angle) + k + SLICES) % SLICES]) {
      pressed.push(i);
      move(at.fromArray(p, 3 * i), moved);
      position.setXYZ(i, moved.x, moved.y, moved.z);
      // The normal of the bent surface, from two short steps along it.
      n.fromArray(rest, 3 * i);
      a.set(Math.abs(n.x) < .8 ? 1 : 0, Math.abs(n.x) < .8 ? 0 : 1, 0).cross(n).normalize();
      b.crossVectors(n, a);
      move(a.multiplyScalar(1e-4).add(at), a).sub(moved);
      move(b.multiplyScalar(1e-4).add(at), b).sub(moved);
      n.crossVectors(a, b).normalize();
      normal.setXYZ(i, n.x, n.y, n.z);
    }
    position.needsUpdate = normal.needsUpdate = true;
  }
}

// Flattens every tyre of a model that stands on its own floor, or where that
// wheel's `lift` in `wheels` says the ground is.
export function loadTyres(root, wheels = {}) {
  root.traverse(part => {
    if (!isWheel(part.name)) return;
    const meshes = [];
    part.traverse(o => { if (o.isMesh && o.material.name in give) meshes.push(o); });
    if (!meshes.length) return;
    let tyre = loaded.get(part);
    if (tyre?.rubber.length !== meshes.length || tyre.rubber.some(({ mesh, geometry }) => mesh.geometry !== geometry)) loaded.set(part, tyre = prepare(part, meshes));
    place.identity(); way.identity();
    for (let o = part; o !== root; o = o.parent) { o.updateMatrix(); place.premultiply(o.matrix); way.premultiply(o.quaternion); }
    press(tyre, below.set(0, -1, 0).applyQuaternion(way.invert()).setX(0).normalize(), hub.setFromMatrixPosition(place).y - (wheels[part.name]?.lift ?? 0));
  });
}
