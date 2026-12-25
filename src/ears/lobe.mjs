// A lobe that hangs free of the cheek, and one stretched round a hole, with what
// may sit in it. The new lobe is a pad or a ring of skin that grows out of what is
// left of the old one. Both surfaces move to the level of their smooth union,
// where they have the same place and the same normal, so nothing shows where one
// goes over into the other. Lengths are in millimetres in the frame of the ear, as
// in shape.mjs.
import { BufferGeometry, Float32BufferAttribute, LatheGeometry, MathUtils, Matrix4, Mesh, MeshPhysicalMaterial, Vector2, Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { closestOnTriangle } from '../shared/closest.mjs';
import { LEVEL, earField, lobeTurn } from './shape.mjs';

const { smoothstep, lerp, clamp } = MathUtils, { cos, sin, hypot, max, min, PI } = Math, mm = .001;
// How far the two surfaces reach for each other.
const JOIN = 4;

export const MATERIALS = Object.freeze({
  steel: { color: '#c9ccd0', look: { metalness: 1, roughness: .16 } },
  wood: { color: '#53301c', look: { metalness: 0, roughness: .78, specularIntensity: .4 } },
  silicone: { color: '#1b1b1d', look: { metalness: 0, roughness: .6, specularIntensity: .7 } },
});

// The new lobe: its middle, its axis, which is the way through the hole, and half
// its thickness. The front lies level with the front of the ear above.
function lobeOf({ ear, measures }) {
  const hole = ear.hole / 2, far = smoothstep(ear.hole, 5, 25), slope = LEVEL.slope - lobeTurn(ear), axis = new Vector3(cos(slope), 0, sin(slope)), along = new Vector3(-sin(slope), 0, cos(slope));
  // The front of the ear above, before anything makes room for the new lobe.
  const front = [LEVEL.at[0] + measures.level * cos(LEVEL.slope), LEVEL.at[1], LEVEL.at[2] + measures.level * sin(LEVEL.slope)], [x, , z] = earField({ ...ear, hole: 0, lobe: 0 }, measures)(...front, [0, 0, 0]);
  const shift = hole ? lerp(-.6, .6, far) : 0, form = { hole, axis, along, up: new Vector3(0, 1, 0), centre: new Vector3(front[0] + x, 0, front[2] + z).addScaledVector(along, shift) };
  if (!hole) {
    // A free lobe is widest at its top, where the rim of the ear runs on into its back edge.
    form.centre.y = 7.5;
    return Object.assign(form, { front: 5.5 + 2 * ear.lobe, back: 7 + 3 * ear.lobe, above: 5 + 2 * ear.lobe, below: 6.5 + 8 * ear.lobe, thick: 2.7, join: JOIN * min(1, 2 * ear.lobe), reach: 10, drop: 5 });
  }
  form.centre.y = lerp(7, 6, far) - hole;
  // Half the width of the band above, beside and below the hole. It gets thinner
  // the further it is drawn out, and is thinnest below.
  const bands = [3.3, max(lerp(2.7, 1.9, far), (9.6 - hole) / 2), lerp(2.1, 1.25, far)], low = form.centre.y - hole - 2 * bands[2];
  Object.assign(form, { bands, thick: lerp(2.3, 1.55, far), join: 1.15 * JOIN, reach: max(9.6, hole + 5.4) });
  form.pad = { y: 7.5, shift, front: 7.5, back: 10, above: 7, below: min(14.5, 7.5 - low) };
  return form;
}
// Half the width of the band at an angle, from the table in `form.wide`.
function bandAt({ wide }, angle) {
  const at = (angle / (2 * PI) + 2) % 1 * wide.length, i = Math.floor(at);
  return lerp(wide[i % wide.length], wide[(i + 1) % wide.length], at - i);
}
// The band is as thick as a free lobe where it comes out of the ear.
const thickAt = ({ thick }, angle) => lerp(thick, max(thick, 2.6), smoothstep(sin(angle), 0, .7));
// The outside of a stretched lobe: round the hole, and above it that of a free lobe.
function outline(form) {
  const { hole, centre, pad, bands: [above, beside, below] } = form, steps = 180;
  let far = Array.from({ length: steps }, (_, i) => {
    const angle = 2 * PI * i / steps, rise = sin(angle), ring = hole + 2 * lerp(beside, rise > 0 ? above : below, rise * rise);
    let near = 0, most = 40;
    for (let k = 0; k < 20; k++) {
      const r = (near + most) / 2, y = r * rise + centre.y - pad.y, v = r * cos(angle) + pad.shift + lean(y);
      if (hypot(v / (v > 0 ? pad.front : pad.back), y / (y > 0 ? pad.above : pad.below)) < 1) near = r;
      else most = r;
    }
    const h = clamp(.5 + .5 * (near - ring) / 2, 0, 1);
    return lerp(ring, near, h) + 2 * h * (1 - h);
  });
  // The back edge has no waist between the two: it goes straight from one to the other.
  const turn = 2 * PI / steps, first = 45, last = 105, plain = far;
  far = plain.map((most, i) => {
    if (i <= first || i >= last) return most;
    for (let a = first; a < i; a++) for (let b = i + 1; b <= last; b++) {
      most = max(most, plain[a] * plain[b] * sin((b - a) * turn) / (plain[a] * sin((i - a) * turn) + plain[b] * sin((b - i) * turn)));
    }
    return most;
  });
  for (let pass = 0; pass < 8; pass++) far = far.map((r, i) => (far.at(i - 1) + 2 * r + far[(i + 1) % steps]) / 4);
  form.wide = far.map(r => (r - hole) / 2);
}

// A free lobe leans the way of the rim: how far its middle lies to the back at a height.
const lean = y => 1.8 * Math.tanh(y / 4), leaning = y => .45 / Math.cosh(y / 4) ** 2;

// The lobe is widest where the rim of this ear comes down as far to the back as it reaches.
function meetRim(form, { near, faces }) {
  const { centre, axis, along, hole } = form, pad = form.pad ?? form, reach = .96 * pad.back + .9 + (pad.shift ?? 0), at = new Vector3();
  let level = 15;
  for (const face of faces) for (let k = 0; k < 3; k++) {
    const a = near.get(face[k]).p, b = near.get(face[(k + 1) % 3]).p, ua = at.copy(a).sub(centre).dot(along), na = at.dot(axis), ub = at.copy(b).sub(centre).dot(along), nb = at.dot(axis);
    if (max(Math.abs(na), Math.abs(nb)) < 3 && ua > -reach !== ub > -reach) level = min(level, lerp(a.y, b.y, (-reach - ua) / (ub - ua)));
  }
  const more = clamp(level - 9.4, -1, 5);
  pad.below += more;
  if (!hole) {
    centre.y += more;
    form.drop += more;
    return;
  }
  pad.y += more;
  outline(form);
}

// Where the front of a free lobe's lower edge is, for what hangs from it.
export function lowerEdge(side) {
  const { centre, below, along } = lobeOf(side);
  return [centre.x + 1.5 * along.x - 1, centre.y - below + 1.3, centre.z + 1.5 * along.z];
}

// How far a point is from the new lobe and which way is out of it.
function distanceTo(form, p, out) {
  const { centre, axis, along, up, hole } = form, x = p.x - centre.x, y = p.y - centre.y, z = p.z - centre.z;
  const n = x * axis.x + z * axis.z, u = x * along.x + z * along.z, r = hypot(u, y) || 1e-6;
  if (!hole) {
    const v = u + lean(y), wide = v > 0 ? form.front : form.back, long = y > 0 ? form.above : form.below, { thick } = form;
    const k0 = hypot(v / wide, y / long, n / thick), gu = v / wide ** 2, gy = y / long ** 2 + gu * leaning(y), gn = n / thick ** 2, k1 = hypot(gu, gy, gn) || 1e-6;
    out.set(0, 0, 0).addScaledVector(along, gu).addScaledVector(up, gy).addScaledVector(axis, gn).normalize();
    return { d: k0 < 1e-3 ? -thick : k0 * (k0 - 1) / k1, r, y, rear: -gu / k1 };
  }
  const angle = Math.atan2(y, u), wide = bandAt(form, angle), thick = thickAt(form, angle), more = (bandAt(form, angle + .01) - bandAt(form, angle - .01)) / .02, a = r - hole - wide, k0 = hypot(a / wide, n / thick), k1 = hypot(a / wide ** 2, n / thick ** 2) || 1e-6;
  const gr = a / wide ** 2, gn = n / thick ** 2, gt = -a * (r - hole) * more / (wide ** 3 * r);
  out.set(0, 0, 0).addScaledVector(along, (gr * u - gt * y) / r).addScaledVector(up, (gr * y + gt * u) / r).addScaledVector(axis, gn).normalize();
  return { d: k0 < 1e-3 ? -min(wide, thick) : k0 * (k0 - 1) / k1, r, y, rear: -gr * u / r / k1 };
}

// The place on the plain new lobe at two angles: round its middle, and round its band.
function placeOn(form, a, b, out) {
  const { centre, axis, along, up, hole } = form, thick = hole ? thickAt(form, a) : form.thick;
  out.copy(centre).addScaledVector(axis, thick * (hole ? sin(b) : cos(b)));
  if (!hole) {
    const ahead = sin(b) * cos(a), rise = sin(b) * sin(a), y = rise * (rise > 0 ? form.above : form.below);
    return out.addScaledVector(along, ahead * (ahead > 0 ? form.front : form.back) - lean(y)).addScaledVector(up, y);
  }
  const wide = bandAt(form, a), r = hole + wide - wide * cos(b);
  return out.addScaledVector(along, r * cos(a)).addScaledVector(up, r * sin(a));
}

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
  const near = new Map(), reach = ring.reach + 13;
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
  let last = 0;
  function nearest(p) {
    let best = Infinity, face = -1;
    const at = [0, 0, 0];
    // The face of the point before is close to this one too.
    for (let k = -1; k < faces.length; k++) {
      const f = k < 0 ? last : k;
      const [x, y, z, r] = middles[f];
      if (hypot(p.x - x, p.y - y, p.z - z) - r > best) continue;
      closestOnTriangle(corners, 9 * f, p.x, p.y, p.z, hit);
      const d = hypot(p.x - hit[0], p.y - hit[1], p.z - hit[2]);
      if (d < best) [best, face, at[0], at[1], at[2]] = [d, f, ...hit];
    }
    last = face;
    [a, b, c].forEach((v, k) => v.fromArray(corners, 9 * face + 3 * k));
    // The share of each corner in the point.
    const v0 = b.clone().sub(a), v1 = c.clone().sub(a), v2 = q.fromArray(at).sub(a), d00 = v0.dot(v0), d01 = v0.dot(v1), d11 = v1.dot(v1), d20 = v2.dot(v0), d21 = v2.dot(v1), det = d00 * d11 - d01 * d01 || 1;
    const v = clamp((d11 * d20 - d01 * d21) / det, 0, 1), w = clamp((d00 * d21 - d01 * d20) / det, 0, 1 - v), share = [1 - v - w, v, w];
    const out = new Vector3();
    faces[face].forEach((i, k) => out.addScaledVector(near.get(i).n, share[k]));
    out.normalize();
    return { face: faces[face], share, n: out, d: (p.x - at[0]) * out.x + (p.y - at[1]) * out.y + (p.z - at[2]) * out.z < 0 ? -best : best };
  }
  return { near, faces, nearest };
}

// The level and the way out of the union of two surfaces, by their distances.
function union(ds, ns, dr, nr, k, out) {
  const h = clamp(.5 + .5 * (dr - ds) / k, 0, 1);
  out.copy(nr).lerp(ns, h);
  return lerp(dr, ds, h) - k * h * (1 - h);
}
// The join is soft on the outside of a ring alone, so that the hole stays round,
// and not below its middle, where the cheek is not in the way. It is softest at the
// back, where the rim of the ear runs on into the edge of the lobe.
const joining = ({ hole, join, reach, bands, drop = 0 }, { r, y, rear }) => max(.05, join * (1 + .8 * smoothstep(rear, .3, .9)) * (hole ? smoothstep(r, hole + .05 * bands[1], hole + .8 * bands[1]) : 1) * smoothstep((y + drop) / reach, -.45, .1));

function bandOf(ring, skin, [around, across]) {
  const { hole } = ring;
  const points = [], normals = [], from = [], p = new Vector3(), nr = new Vector3(), g = new Vector3();
  // Skin further down the band is that of the lobe's edge.
  const floor = hole ? ring.centre.y + hole + .8 : 4, bottom = ring.centre.y - (hole ? hole + 2 * ring.bands[2] : ring.below), lookup = new Vector3();
  for (let i = 0; i < around; i++) for (let j = 0; j < across; j++) {
    const a = 2 * PI * i / around, b = hole ? 2 * PI * j / across : PI * j / (across - 1), front = hole ? sin(b) : cos(b);
    placeOn(ring, a, b, p);
    let { d, n } = skin.nearest(p);
    // The edge of the hole stays as it is: the old skin makes way for it.
    const start = p.clone(), wide = ring.bands?.[1], { r } = distanceTo(ring, p, nr), edge = hole ? smoothstep(r, hole + .3 * wide, hole + .75 * wide) : 1;
    const share = edge * smoothstep(d, -1.9, -.6);
    for (let pass = 0; pass < 4 && d < ring.join + 1; pass++) {
      const own = distanceTo(ring, p, nr), level = union(d, n, own.d, nr, joining(ring, own), g);
      p.addScaledVector(g, -clamp(level / max(.25, g.lengthSq()), -1.2, 1.2));
      if (pass < 3) ({ d, n } = skin.nearest(p));
    }
    const own = distanceTo(ring, p, nr);
    union(d, n, own.d, nr, joining(ring, own), g);
    p.lerpVectors(start, p, share);
    distanceTo(ring, p, nr);
    points.push(p.clone());
    normals.push(nr.clone().lerp(g.normalize(), share).normalize());
    lookup.copy(p);
    if (lookup.y < floor) {
      const s = (floor - lookup.y) / (floor - bottom);
      lookup.set(lerp(lookup.x, ring.centre.x + 2 * front, .6 * s), floor + 4 * s, ring.centre.z + (lookup.z - ring.centre.z) * lerp(1, .35, s));
    }
    from.push(skin.nearest(lookup));
  }
  const index = [];
  for (let i = 0; i < around; i++) for (let j = 0; j < across - (hole ? 0 : 1); j++) {
    const a = i * across + j, b = i * across + (j + 1) % across, c = (i + 1) % around * across + j, d = (i + 1) % around * across + (j + 1) % across;
    index.push(a, c, b, b, c, d);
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
function filling({ hole, thick, bands: [, wide] }, { plug, material, color }, fine) {
  const half = thick + .7, lip = min(1.5, .45 * wide + .35), wall = min(1.3, .28 * hole + .2), solid = plug === 'plug', outer = hole - .02;
  const right = [[outer, 0], [outer, half - 1.1], [outer + .35 * lip, half - .45], [outer + .85 * lip, half - .1], [outer + lip, half + .12], [outer + .9 * lip, half + .36], [outer + .5 * lip, half + .42]];
  const inside = solid ? [[outer - .5, half + .34], [outer - 1.1, half + .1], [.6 * outer, half + .02], [0, half]] : [[outer - .4 * wall, half + .2], [outer - .85 * wall, half - .5], [outer - wall, half - 1.4], [outer - wall, 0]];
  const side = [...right, ...inside], other = side.slice(1).map(([r, h]) => [r, -h]);
  const ring = solid ? [...side.toReversed(), ...other] : [...side.toReversed(), ...other];
  const geometry = new LatheGeometry(ring.map(([r, h]) => new Vector2(r * mm, h * mm)).reverse(), fine ? 72 : 24);
  const look = new MeshPhysicalMaterial({ name: 'Ear_' + plug, color, ...MATERIALS[material].look });
  return new Mesh(geometry, look);
}

/** Give one ear its new lobe. It changes `target`, the shape of the skin, and adds the rest of the lobe. */
export function hangLobe({ figure, mesh, side, target, fine, addMesh, own }) {
  const ring = lobeOf(side), skin = skinNear(mesh, side, ring), { mirror, ear } = side, lod = fine ? 0 : 1;
  ring.centre.addScaledVector(ring.axis, .2 - ring.thick);
  meetRim(ring, skin);
  const band = bandOf(ring, skin, fine ? ear.hole ? [112, 28] : [72, 28] : [32, 10]);
  // The skin of the lobe comes to meet the band.
  const { normal } = mesh.geometry.attributes, nr = new Vector3(), g = new Vector3(), n = new Vector3(), back = new Vector3();
  for (const [i, { p, n: ns }] of skin.near) {
    const start = distanceTo(ring, p, nr), q = p.clone(), facing = nr.clone(), share = smoothstep(start.d, -1.9, -.6);
    if (start.d > ring.join + 1) continue;
    // What is left of the old lobe keeps out of the hole, inside the band.
    const n0 = (p.x - ring.centre.x) * ring.axis.x + (p.z - ring.centre.z) * ring.axis.z, least = ring.hole + .5 * (ring.bands?.[1] ?? 0);
    if (ring.hole && start.r < least && Math.abs(n0) < 4) {
      const grow = least / max(.5, start.r);
      q.sub(ring.centre).addScaledVector(ring.axis, -n0).multiplyScalar(grow).add(ring.centre).addScaledVector(ring.axis, .3 * n0).sub(p);
      target.position.setXYZ(i, target.position.getX(i) + mirror * q.x * mm, target.position.getY(i) + q.y * mm, target.position.getZ(i) + q.z * mm);
      continue;
    }
    if (!share) continue;
    for (let pass = 0; pass < 5; pass++) {
      const at = distanceTo(ring, q, nr), flat = (q.x - p.x) * ns.x + (q.y - p.y) * ns.y + (q.z - p.z) * ns.z;
      const level = union(flat, ns, at.d, nr, joining(ring, at), g);
      q.addScaledVector(g, -clamp(level / max(.25, g.lengthSq()), -1.2, 1.2));
    }
    // Behind the cheek the underside of the old lobe faces the new one: it draws back, and the band closes the corner.
    const under = ring.hole ? 0 : smoothstep(-ns.dot(facing), -.35, .25) * smoothstep(-back.copy(p).sub(ring.centre).dot(ring.along), 2, 5);
    q.lerp(back.copy(p).addScaledVector(ns, -.8), under);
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
  material.name = 'Ear_lobe';
  material.onBeforeCompile = base.onBeforeCompile;
  material.customProgramCacheKey = () => base.customProgramCacheKey();
  const loop = new Mesh(geometry, material);
  loop.name = 'LOD' + lod + '_ear_lobe_' + side.side;
  // Earrings measure it with the rest of the skin.
  loop.userData.flesh = true;
  const parts = [loop];
  if (ear.hole && ear.plug !== 'open') {
    const { origin, shift } = side, jewel = filling(ring, ear, fine), { centre, axis } = ring, at = new Vector3(mirror * axis.x, 0, axis.z);
    own(jewel.geometry);
    own(jewel.material);
    jewel.name = 'LOD' + lod + '_ear_' + ear.plug + '_' + side.side;
    jewel.applyMatrix4(new Matrix4().makeBasis(at.clone().cross(ring.up), at, ring.up).setPosition(mirror * (centre.x * mm + origin.x + shift.x), centre.y * mm + origin.y + shift.y, centre.z * mm + origin.z + shift.z));
    parts.push(jewel);
  }
  for (const part of parts) {
    part.castShadow = part.receiveShadow = true;
    part.frustumCulled = false;
    addMesh(part, { lod, bone: 'head', space: 'fitted' });
  }
  // Where the hole is, for whatever else should sit in it: in the frame of the band.
  const { origin, shift } = side, { centre, axis } = ring;
  if (ear.hole) loop.userData.hole = { centre: [mirror * (centre.x * mm + origin.x + shift.x), centre.y * mm + origin.y + shift.y, centre.z * mm + origin.z + shift.z], axis: [mirror * axis.x, 0, axis.z], up: [0, 1, 0], width: ear.hole * mm };
}
