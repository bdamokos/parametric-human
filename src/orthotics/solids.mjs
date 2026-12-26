// Small solid parts, in metres.
import { BufferGeometry, ExtrudeGeometry, Float32BufferAttribute, Matrix4, Shape, TorusGeometry } from 'three';
import { vec } from './field.mjs';

const { abs, hypot } = Math;

/** One geometry out of several. */
export function mergeParts(parts) {
  const position = [], normal = [], uv = [], index = [];
  for (const part of parts) {
    const base = position.length / 3, { attributes } = part;
    for (const v of attributes.position.array) position.push(v);
    for (const v of attributes.normal.array) normal.push(v);
    if (attributes.uv) for (const v of attributes.uv.array) uv.push(v); else for (let i = 0; i < 2 * attributes.position.count; i++) uv.push(0);
    if (part.index) for (const i of part.index.array) index.push(base + i); else for (let i = 0; i < attributes.position.count; i++) index.push(base + i);
  }
  const geometry = new BufferGeometry().setIndex(index);
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  return geometry;
}

/** A bar with round corners and a bevelled edge, its back at z = 0. */
export function roundedBar(width, height, depth, radius, bevel = .0008) {
  const w = width / 2 - bevel, h = height / 2 - bevel, r = Math.min(radius, w, h), shape = new Shape();
  shape.moveTo(-w + r, -h).lineTo(w - r, -h).absarc(w - r, -h + r, r, -Math.PI / 2, 0).lineTo(w, h - r).absarc(w - r, h - r, r, 0, Math.PI / 2)
    .lineTo(-w + r, h).absarc(-w + r, h - r, r, Math.PI / 2, Math.PI).lineTo(-w, -h + r).absarc(-w + r, -h + r, r, Math.PI, 1.5 * Math.PI);
  return new ExtrudeGeometry(shape, { depth: depth - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 8 }).translate(0, 0, bevel);
}

/** A flat wire loop, `half` tall and `reach` wide from its middle. */
export function loop(half, reach, wire) {
  const ring = new TorusGeometry(1, .16, 10, 48), { position } = ring.attributes, p = vec();
  // A circle pressed into a rounded rectangle.
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    const r = hypot(p.x, p.y), c = p.x / r, s = p.y / r, out = (r - 1) / .16 * wire, q = (abs(c) ** 5 + abs(s) ** 5) ** (-1 / 5);
    position.setXYZ(i, c * (q * reach + out), s * (q * half + out), p.z / .16 * wire);
  }
  ring.computeVertexNormals();
  return ring;
}

/** A frame that looks along `out` with y along `up`. */
export function frameOf(out, up) {
  const y = up.clone().addScaledVector(out, -up.dot(out)).normalize();
  return new Matrix4().makeBasis(y.clone().cross(out), y, out);
}
