// A lobe stretched round a hole, and what may sit in it. The band of skin is a flat
// ring below what is left of the lobe. Both surfaces move to the level of their
// smooth union, where they have the same place and the same normal, so nothing
// shows where one goes over into the other. Lengths are in millimetres in the
// frame of the ear, as in shape.mjs.
import { BufferGeometry, Float32BufferAttribute, LatheGeometry, MathUtils, Matrix4, Mesh, MeshPhysicalMaterial, Vector2, Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { closestOnTriangle } from '../shared/closest.mjs';
import { lobeTurn } from './shape.mjs';

const { smoothstep, lerp, clamp } = MathUtils, { cos, sin, hypot, max, min, sqrt, PI } = Math, mm = .001;
// How far the two surfaces reach for each other.
const JOIN = 4;

export const MATERIALS = Object.freeze({
  steel: { color: '#c9ccd0', look: { metalness: 1, roughness: .16 } },
  wood: { color: '#6b4024', look: { metalness: 0, roughness: .55, clearcoat: .25, clearcoatRoughness: .4 } },
  silicone: { color: '#1b1b1d', look: { metalness: 0, roughness: .48, sheen: .3, sheenRoughness: .6 } },
});

// The ring of a hole this wide: its middle, its axis, and half the width and the
// thickness of its band, which gets thinner the further it is drawn out.
function ringOf({ ear, field }) {
  const hole = ear.hole / 2, far = smoothstep(ear.hole, 4, 25), turn = lobeTurn(ear), [x, y, z] = field(1, 6, -2, [0, 0, 0]);
  const slope = .42 - turn, axis = new Vector3(cos(slope), 0, sin(slope)), along = new Vector3(-sin(slope), 0, cos(slope));
  return {
    hole, axis, along, up: new Vector3(0, 1, 0), wide: lerp(2.7, 1.75, far), thick: lerp(2.1, 1.5, far),
    centre: new Vector3(.6 + .1 * hole + x, 4.4 - hole + (y - 6.2 * ear.tuck * .3) * .25, -2 + z),
  };
}

// Where a point lies on the ring, how far it is from the band and which way is out.
function distanceTo(ring, p, out) {
  const { centre, axis, along, up } = ring, x = p.x - centre.x, y = p.y - centre.y, z = p.z - centre.z;
  const n = x * axis.x + z * axis.z, u = x * along.x + z * along.z, r = hypot(u, y) || 1e-6;
  // The band is fuller above, where it leaves the ear.
  const wide = ring.wide * bandAt(y / r), a = r - ring.hole - wide, k0 = hypot(a / wide, n / ring.thick), k1 = hypot(a / wide ** 2, n / ring.thick ** 2) || 1e-6;
  const gr = a / wide ** 2 / k1, gn = n / ring.thick ** 2 / k1;
  out.set(0, 0, 0).addScaledVector(along, gr * u / r).addScaledVector(up, gr * y / r).addScaledVector(axis, gn).normalize();
  return { d: k0 < 1e-3 ? -min(wide, ring.thick) : k0 * (k0 - 1) / k1, r, y };
}
const bandAt = rise => 1 + .3 * max(0, rise) ** 2;

// The skin near the ring, to be asked for its nearest point.
function skinNear(mesh, { mirror, origin, shift }, ring) {
  const { index, attributes: { normal }, morphAttributes, userData } = mesh.geometry, points = fittedPositions(mesh), ids = (userData.fullIndex ?? index).array, count = normal.count;
  const place = i => new Vector3((mirror * points[3 * i] - origin.x - shift.x) / mm, (points[3 * i + 1] - origin.y - shift.y) / mm, (points[3 * i + 2] - origin.z - shift.z) / mm);
  const n = new Vector3(), facing = i => {
    n.fromBufferAttribute(normal, i);
    mesh.morphTargetInfluences.forEach((w, k) => {
      const t = w && morphAttributes.normal?.[k];
      if (t) n.set(n.x + w * t.getX(i), n.y + w * t.getY(i), n.z + w * t.getZ(i));
    });
    return new Vector3(mirror * n.x, n.y, n.z).normalize();
  };
  const near = new Map(), reach = ring.hole + 2 * ring.wide + 12;
  for (let i = 0; i < count; i++) {
    const p = place(i);
    if (p.distanceTo(ring.centre) < reach && p.x > -14) near.set(i, { p, n: facing(i) });
  }
  const faces = [], corners = [];
  for (let k = 0; k < ids.length; k += 3) {
    const face = [ids[k], ids[k + 1], ids[k + 2]];
    if (!face.every(i => near.has(i))) continue;
    faces.push(face);
    for (const i of face) corners.push(...near.get(i).p.toArray());
  }
  const middles = faces.map((_, f) => {
    const [a, b, c] = [0, 3, 6].map(o => new Vector3().fromArray(corners, 9 * f + o)), m = a.clone().add(b).add(c).divideScalar(3);
    return [m.x, m.y, m.z, max(m.distanceTo(a), m.distanceTo(b), m.distanceTo(c))];
  });
  const hit = [0, 0, 0], a = new Vector3(), b = new Vector3(), c = new Vector3(), q = new Vector3();
  function nearest(p) {
    let best = Infinity, face = -1;
    const at = [0, 0, 0];
    for (let f = 0; f < faces.length; f++) {
      const [x, y, z, r] = middles[f];
      if (hypot(p.x - x, p.y - y, p.z - z) - r > best) continue;
      closestOnTriangle(corners, 9 * f, p.x, p.y, p.z, hit);
      const d = hypot(p.x - hit[0], p.y - hit[1], p.z - hit[2]);
      if (d < best) [best, face, at[0], at[1], at[2]] = [d, f, ...hit];
    }
    [a, b, c].forEach((v, k) => v.fromArray(corners, 9 * face + 3 * k));
    // The share of each corner in the point.
    const v0 = b.clone().sub(a), v1 = c.clone().sub(a), v2 = q.fromArray(at).sub(a), d00 = v0.dot(v0), d01 = v0.dot(v1), d11 = v1.dot(v1), d20 = v2.dot(v0), d21 = v2.dot(v1), det = d00 * d11 - d01 * d01 || 1;
    const v = clamp((d11 * d20 - d01 * d21) / det, 0, 1), w = clamp((d00 * d21 - d01 * d20) / det, 0, 1 - v), share = [1 - v - w, v, w];
    const out = new Vector3();
    faces[face].forEach((i, k) => out.addScaledVector(near.get(i).n, share[k]));
    out.normalize();
    return { face: faces[face], share, n: out, d: (p.x - at[0]) * out.x + (p.y - at[1]) * out.y + (p.z - at[2]) * out.z < 0 ? -best : best };
  }
  return { near, nearest };
}

// The level and the way out of the union of two surfaces, by their distances.
function union(ds, ns, dr, nr, k, out) {
  const h = clamp(.5 + .5 * (dr - ds) / k, 0, 1);
  out.copy(nr).lerp(ns, h);
  return lerp(dr, ds, h) - k * h * (1 - h);
}
// The join is soft on the outside of the ring alone, so that the hole stays round,
// and above its middle, where the cheek is not in the way.
const joining = (ring, { r, y }) => max(.05, JOIN * smoothstep(r, ring.hole + .2 * ring.wide, ring.hole + 1.6 * ring.wide) * smoothstep(y / (ring.hole + ring.wide), -.1, .5));

function bandOf(ring, skin, [around, across]) {
  const points = [], normals = [], from = [], deep = [], p = new Vector3(), nr = new Vector3(), g = new Vector3();
  // Skin further down the band is that of the lobe's edge.
  const floor = ring.centre.y + ring.hole - .5, lookup = new Vector3();
  for (let i = 0; i < around; i++) for (let j = 0; j < across; j++) {
    const a = 2 * PI * i / around, b = 2 * PI * j / across, wide = ring.wide * bandAt(sin(a)), r = ring.hole + wide - wide * cos(b);
    p.copy(ring.centre).addScaledVector(ring.along, r * cos(a)).addScaledVector(ring.up, r * sin(a)).addScaledVector(ring.axis, ring.thick * sin(b));
    let { d, n } = skin.nearest(p);
    deep.push(d);
    const share = smoothstep(d, -2.2, -.7);
    const start = p.clone();
    for (let pass = 0; pass < 4 && d < JOIN + 1; pass++) {
      const own = distanceTo(ring, p, nr), level = union(d, n, own.d, nr, joining(ring, own), g);
      p.addScaledVector(g, -clamp(level / max(.25, g.lengthSq()), -1.2, 1.2));
      if (pass < 3) ({ d, n } = skin.nearest(p));
    }
    const own = distanceTo(ring, p, nr);
    union(d, n, own.d, nr, joining(ring, own), g);
    p.lerpVectors(start, p, share);
    points.push(p.clone());
    normals.push(g.clone().normalize());
    lookup.copy(p);
    if (lookup.y < floor) {
      const s = (floor - lookup.y) / (floor - ring.centre.y + ring.hole + 2 * ring.wide);
      lookup.set(lerp(lookup.x, ring.centre.x + (sin(b) > 0 ? 2 : -2), .6 * s), floor + 4 * s, ring.centre.z + (lookup.z - ring.centre.z) * lerp(1, .35, s));
    }
    from.push(skin.nearest(lookup));
  }
  const index = [];
  for (let i = 0; i < around; i++) for (let j = 0; j < across; j++) {
    const a = i * across + j, b = i * across + (j + 1) % across, c = (i + 1) % around * across + j, d = (i + 1) % around * across + (j + 1) % across;
    for (const face of [[a, c, b], [b, c, d]]) if (!face.every(k => deep[k] < -.8)) index.push(...face);
  }
  return { points, normals, from, index };
}

// Everything the skin's material reads, from the skin of the lobe. The corners of a
// triangle that would span two islands of the picture all read the same place.
function dress(geometry, band, source, { mirror, origin, shift }) {
  const { uv } = source.attributes, place = band.from.map(({ face, share }) => [face, share]), use = [], index = [];
  const at = k => {
    const [face, share] = place[k];
    return [0, 1].map(c => face.reduce((sum, i, j) => sum + share[j] * uv.getComponent(i, c), 0));
  };
  const spots = uv ? place.map((_, k) => at(k)) : null, first = band.points.map((_, k) => use.push([k, k]) - 1);
  for (let f = 0; f < band.index.length; f += 3) {
    const face = band.index.slice(f, f + 3);
    if (spots && face.some(k => hypot(spots[k][0] - spots[face[0]][0], spots[k][1] - spots[face[0]][1]) > .012)) index.push(...face.map(k => use.push([k, face[0]]) - 1));
    else index.push(...face.map(k => first[k]));
  }
  if (mirror < 0) for (let f = 0; f < index.length; f += 3) [index[f + 1], index[f + 2]] = [index[f + 2], index[f + 1]];
  const pack = (size, write) => {
    const attribute = new Float32BufferAttribute(new Float32Array(size * use.length), size);
    use.forEach((ids, i) => write(ids, i, attribute));
    return attribute;
  };
  geometry.setAttribute('position', pack(3, ([k], i, to) => {
    const { x, y, z } = band.points[k];
    to.setXYZ(i, mirror * (x * mm + origin.x + shift.x), y * mm + origin.y + shift.y, z * mm + origin.z + shift.z);
  }));
  geometry.setAttribute('normal', pack(3, ([k], i, to) => to.setXYZ(i, mirror * band.normals[k].x, band.normals[k].y, band.normals[k].z)));
  for (const [name, attribute] of Object.entries(source.attributes)) {
    if (['position', 'normal', 'skinIndex', 'skinWeight'].includes(name)) continue;
    // Pores keep their size on the new skin.
    if (name === 'skinPlace') geometry.setAttribute(name, geometry.attributes.position.clone());
    else geometry.setAttribute(name, pack(attribute.itemSize, ([, k], i, to) => {
      const [face, share] = place[k];
      for (let c = 0; c < attribute.itemSize; c++) to.setComponent(i, c, name === 'handSkin' ? attribute.getComponent(face[0], c) : name === 'skinFold' && c > 1 ? -1 : face.reduce((sum, v, j) => sum + share[j] * attribute.getComponent(v, c), 0));
    }));
  }
  geometry.setIndex(index);
}

// A tube with a flared lip on both sides, or a disc that is held the same way.
function filling({ hole, thick, wide }, { plug, material, color }, fine) {
  const half = thick + .7, lip = min(1.5, .45 * wide + .35), wall = min(1.3, .28 * hole + .2), solid = plug === 'plug', outer = hole - .02;
  const right = [[outer, 0], [outer, half - 1.1], [outer + .35 * lip, half - .45], [outer + .85 * lip, half - .1], [outer + lip, half + .12], [outer + .9 * lip, half + .36], [outer + .5 * lip, half + .42]];
  const inside = solid ? [[outer - .5, half + .34], [outer - 1.1, half + .1], [.6 * outer, half + .02], [0, half]] : [[outer - .4 * wall, half + .2], [outer - .85 * wall, half - .5], [outer - wall, half - 1.4], [outer - wall, 0]];
  const side = [...right, ...inside], other = side.slice(1).map(([r, h]) => [r, -h]);
  const ring = solid ? [...side.toReversed(), ...other] : [...side.toReversed(), ...other];
  const geometry = new LatheGeometry(ring.map(([r, h]) => new Vector2(r * mm, h * mm)).reverse(), fine ? 72 : 24);
  const look = new MeshPhysicalMaterial({ name: 'Ear_' + plug, color, ...MATERIALS[material].look });
  return new Mesh(geometry, look);
}

/** Draw one lobe out into a ring. It changes `target`, the shape of the skin, and adds the band. */
export function stretchLobe({ figure, mesh, side, target, fine, addMesh, own }) {
  const ring = ringOf(side), skin = skinNear(mesh, side, ring), { mirror, ear } = side, lod = fine ? 0 : 1;
  const band = bandOf(ring, skin, fine ? [112, 28] : [32, 10]);
  // The skin of the lobe comes to meet the band.
  const { normal } = mesh.geometry.attributes, nr = new Vector3(), g = new Vector3(), n = new Vector3();
  for (const [i, { p, n: ns }] of skin.near) {
    const start = distanceTo(ring, p, nr), q = p.clone(), share = smoothstep(start.d, -2.2, -.7);
    if (start.d > JOIN + 1 || !share) continue;
    for (let pass = 0; pass < 5; pass++) {
      const at = distanceTo(ring, q, nr), flat = (q.x - p.x) * ns.x + (q.y - p.y) * ns.y + (q.z - p.z) * ns.z;
      const level = union(flat, ns, at.d, nr, joining(ring, at), g);
      q.addScaledVector(g, -clamp(level / max(.25, g.lengthSq()), -1.2, 1.2));
    }
    q.sub(p).multiplyScalar(share);
    if (q.length() < .01) continue;
    target.position.setXYZ(i, target.position.getX(i) + mirror * q.x * mm, target.position.getY(i) + q.y * mm, target.position.getZ(i) + q.z * mm);
    g.normalize().sub(ns).multiplyScalar(share * n.fromBufferAttribute(normal, i).length());
    target.normal.setXYZ(i, target.normal.getX(i) + mirror * g.x, target.normal.getY(i) + g.y, target.normal.getZ(i) + g.z);
  }
  target.position.needsUpdate = target.normal.needsUpdate = true;

  const geometry = own(new BufferGeometry()), base = mesh.material, material = own(base.clone());
  dress(geometry, band, mesh.geometry, side);
  // The same skin, with all its layers. Whoever looks for the body goes by the name.
  material.name = 'Ear_band';
  material.onBeforeCompile = base.onBeforeCompile;
  material.customProgramCacheKey = base.customProgramCacheKey;
  const loop = new Mesh(geometry, material);
  loop.name = 'LOD' + lod + '_ear_band_' + side.side;
  const parts = [loop];
  if (ear.plug !== 'open') {
    const { origin, shift } = side, jewel = filling(ring, ear, fine), { centre, axis } = ring, at = new Vector3(mirror * axis.x, 0, axis.z);
    own(jewel.geometry);
    own(jewel.material);
    jewel.name = 'LOD' + lod + '_ear_' + ear.plug + '_' + side.side;
    jewel.applyMatrix4(new Matrix4().makeBasis(new Vector3(0, 1, 0).cross(at), at, new Vector3(0, 1, 0)).setPosition(mirror * (centre.x * mm + origin.x + shift.x), centre.y * mm + origin.y + shift.y, centre.z * mm + origin.z + shift.z));
    parts.push(jewel);
  }
  for (const part of parts) {
    part.castShadow = part.receiveShadow = true;
    part.frustumCulled = false;
    addMesh(part, { lod, bone: 'head', space: 'fitted' });
  }
  // Where the hole is, for whatever else should sit in it: in the frame of the band.
  const { origin, shift } = side, { centre, axis } = ring;
  loop.userData.hole = { centre: [mirror * (centre.x * mm + origin.x + shift.x), centre.y * mm + origin.y + shift.y, centre.z * mm + origin.z + shift.z], axis: [mirror * axis.x, 0, axis.z], up: [0, 1, 0], width: ear.hole * mm };
}
