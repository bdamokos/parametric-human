// A lobe stretched round a hole, with what may sit in it. The new lobe is a ring of
// skin that grows out of what is left of the old one. Both surfaces move to the
// level of their smooth union, where they have the same place and the same normal.
// Then each is cut where the other lies outside it, and a strip between the two
// borders makes one skin of them. Lengths are in millimetres in the frame of the
// ear, as in shape.mjs.
import { BufferGeometry, DataTexture, Float32BufferAttribute, LatheGeometry, LinearFilter, LinearMipmapLinearFilter, MathUtils, Matrix4, Mesh, MeshPhysicalMaterial, SRGBColorSpace, Uint32BufferAttribute, Vector2, Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { closestOnTriangle } from '../shared/closest.mjs';
import { namesake } from '../shared/namesake.mjs';
import { LEVEL, earField, lobeTurn } from './shape.mjs';

const { smoothstep, lerp, clamp } = MathUtils, { cos, sin, hypot, max, min, PI } = Math, mm = .001;
// How far the two surfaces reach for each other.
const JOIN = 4;
// How much further inside one surface has to be than the other to be cut away.
const GAP = .35;

export const MATERIALS = Object.freeze({
  steel: { color: '#c9ccd0', look: { metalness: 1, roughness: .16 } },
  wood: { color: '#2e1a10', look: { metalness: 0, roughness: .34, specularIntensity: .1 } },
  silicone: { color: '#1b1b1d', look: { metalness: 0, roughness: .6, specularIntensity: .7 } },
});

// The new lobe: its middle, its axis, which is the way through the hole, and half
// its thickness. The front lies level with the front of the ear above.
function lobeOf({ ear, measures }) {
  const hole = ear.hole / 2, far = smoothstep(ear.hole, 5, 25), slope = LEVEL.slope - lobeTurn(ear), axis = new Vector3(cos(slope), 0, sin(slope)), along = new Vector3(-sin(slope), 0, cos(slope));
  // The front of the ear above, before anything makes room for the new lobe.
  const front = [LEVEL.at[0] + measures.level * cos(LEVEL.slope), LEVEL.at[1], LEVEL.at[2] + measures.level * sin(LEVEL.slope)], [x, , z] = earField({ ...ear, hole: 0, lobe: 0 }, measures)(...front, [0, 0, 0]);
  // Skin with nothing in it sags: the hole closes to a long drop, and its edge gets thinner below.
  const empty = ear.plug === 'open', across = hole * (empty ? lerp(.62, .5, far) : 1), tall = hole * (empty ? lerp(1.22, 1.32, far) : 1);
  const shift = lerp(-.6, .6, far), form = { empty, hole, across, tall, axis, along, up: new Vector3(0, 1, 0), centre: new Vector3(front[0] + x, 0, front[2] + z).addScaledVector(along, shift) };
  form.centre.y = lerp(7, 6, far) - tall;
  // Half the width of the band above, beside and below the hole. It gets thinner
  // the further it is drawn out, and is thinnest below.
  const bands = [3.3, max(lerp(2.7, 1.9, far), (9.6 - hole) / 2), lerp(2.1, 1.25, far) * (empty ? .55 : 1)], low = form.centre.y - tall - 2 * bands[2];
  Object.assign(form, { bands, thick: lerp(2.3, 1.55, far), join: 1.15 * JOIN, reach: max(9.6, tall + 5.4) });
  form.pad = { y: 7.5, shift, front: 7.5, back: 10, above: 7, below: min(14.5, 7.5 - low) };
  return form;
}
// How far the edge of the hole is from its middle at an angle. An oval is a little wider below.
// The skin round an empty one is slack, and its edge a little uneven.
const holeAt = ({ empty, across, tall }, angle) => across * tall / hypot(tall * cos(angle), across * sin(angle)) * (1 - .13 * (tall / across - 1) * sin(angle) * cos(angle) ** 2 + (empty ? slack(angle) : 0));
const slack = a => .03 * sin(2 * a + .7) + .02 * sin(3 * a + 2.1);
// Half the width of the band at an angle, from the table in `form.wide`.
function bandAt({ wide }, angle) {
  const at = (angle / (2 * PI) + 2) % 1 * wide.length, i = Math.floor(at);
  return lerp(wide[i % wide.length], wide[(i + 1) % wide.length], at - i);
}
// The band is as thick as a free lobe where it comes out of the ear.
const thickAt = ({ thick }, angle) => lerp(thick, max(thick, 2.6), smoothstep(sin(angle), 0, .7));
// The outside of a stretched lobe: round the hole, and above it that of a free lobe.
function outline(form) {
  const { centre, pad, bands: [above, beside, below] } = form, steps = 180;
  let far = Array.from({ length: steps }, (_, i) => {
    const angle = 2 * PI * i / steps, rise = sin(angle), root = form.empty ? 1 + .3 * cos(angle) : 1, ring = holeAt(form, angle) + 2 * root * lerp(beside, rise > 0 ? above : below, rise * rise);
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
  form.wide = far.map((r, i) => (r * (form.empty ? 1 + .02 * sin(2 * i * turn + 3) * (1 - smoothstep(sin(i * turn), -.2, .5)) : 1) - holeAt(form, i * turn)) / 2);
}

// The lobe leans the way of the rim: how far its middle lies to the back at a height.
const lean = y => 1.8 * Math.tanh(y / 4);

// The lobe is widest where the rim of this ear comes down as far to the back as it reaches.
function meetRim(form, { near, faces }) {
  const { centre, axis, along, pad } = form, reach = .96 * pad.back + .9 + pad.shift, at = new Vector3();
  let level = 15;
  for (const face of faces) for (let k = 0; k < 3; k++) {
    const a = near.get(face[k]).p, b = near.get(face[(k + 1) % 3]).p, ua = at.copy(a).sub(centre).dot(along), na = at.dot(axis), ub = at.copy(b).sub(centre).dot(along), nb = at.dot(axis);
    if (max(Math.abs(na), Math.abs(nb)) < 3 && ua > -reach !== ub > -reach) level = min(level, lerp(a.y, b.y, (-reach - ua) / (ub - ua)));
  }
  const more = clamp(level - 9.4, -1, 5);
  pad.below += more;
  pad.y += more;
  // Its top stays below the edge of the bowl.
  pad.above -= max(0, more);
  outline(form);
}

// How far a point is from the new lobe and which way is out of it.
function distanceTo(form, p, out) {
  const { centre, axis, along, up } = form, x = p.x - centre.x, y = p.y - centre.y, z = p.z - centre.z;
  const n = x * axis.x + z * axis.z, u = x * along.x + z * along.z, r = hypot(u, y) || 1e-6;
  const angle = Math.atan2(y, u), hole = holeAt(form, angle), inner = (holeAt(form, angle + .01) - holeAt(form, angle - .01)) / .02, wide = bandAt(form, angle), thick = thickAt(form, angle), more = (bandAt(form, angle + .01) - bandAt(form, angle - .01)) / .02, a = r - hole - wide, k0 = hypot(a / wide, n / thick), k1 = hypot(a / wide ** 2, n / thick ** 2) || 1e-6;
  const gr = a / wide ** 2, gn = n / thick ** 2, gt = -a * ((r - hole) * more / wide + inner) / (wide ** 2 * r);
  out.set(0, 0, 0).addScaledVector(along, (gr * u - gt * y) / r).addScaledVector(up, (gr * y + gt * u) / r).addScaledVector(axis, gn).normalize();
  return { d: k0 < 1e-3 ? -min(wide, thick) : k0 * (k0 - 1) / k1, r, y, hole, rear: -gr * u / r / k1 };
}

// The place on the plain new lobe at two angles: round its middle, and round its band.
function placeOn(form, a, b, out) {
  const { centre, axis, along, up } = form;
  out.copy(centre).addScaledVector(axis, thickAt(form, a) * sin(b));
  const wide = bandAt(form, a), r = holeAt(form, a) + wide - wide * cos(b);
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
  const faces = [], corners = [], starts = [];
  for (let k = 0; k < ids.length; k += 3) {
    const face = [ids[k], ids[k + 1], ids[k + 2]];
    if (!face.every(i => near.has(i))) continue;
    faces.push(face);
    starts.push(k);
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
    return { face: faces[face], share, at, n: out, d: (p.x - at[0]) * out.x + (p.y - at[1]) * out.y + (p.z - at[2]) * out.z < 0 ? -best : best };
  }
  return { near, faces, starts, nearest };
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
const joining = ({ join, reach, bands }, { r, y, rear, hole }) => max(.05, join * (1 + .8 * smoothstep(rear, .3, .9)) * smoothstep(r, hole + .05 * bands[1], hole + .8 * bands[1]) * smoothstep(y / reach, -.45, .1));

function bandOf(ring, skin, [around, across], dense) {
  const points = [], normals = [], from = [], kept = [], p = new Vector3(), nr = new Vector3(), g = new Vector3();
  // Skin further down the band is that of the lobe's edge.
  const floor = ring.centre.y + ring.tall + .8, bottom = ring.centre.y - ring.tall - 2 * ring.bands[2], lookup = new Vector3();
  for (let i = 0; i < around; i++) for (let j = 0; j < across; j++) {
    const a = 2 * PI * i / around, b = 2 * PI * j / across;
    placeOn(ring, a, b, p);
    let { d, n } = skin.nearest(p);
    // The edge of the hole stays as it is: the old skin makes way for it.
    const start = p.clone(), wide = ring.bands[1], { r, hole } = distanceTo(ring, p, nr), edge = smoothstep(r, hole + .3 * wide, hole + .75 * wide);
    const share = edge * smoothstep(d, -1.9, -.6);
    for (let pass = 0; pass < 4 && d < ring.join + 1; pass++) {
      const own = distanceTo(ring, p, nr), level = union(d, n, own.d, nr, joining(ring, own), g);
      p.addScaledVector(g, -clamp(level / max(.25, g.lengthSq()), -1.2, 1.2));
      if (pass < 3) ({ d, n } = skin.nearest(p));
    }
    const own = distanceTo(ring, p, nr);
    union(d, n, own.d, nr, joining(ring, own), g);
    // Where the old skin lies outside, that is what shows.
    kept.push(!dense || edge < .5 || share > .5 && d - own.d > GAP);
    p.lerpVectors(start, p, share);
    distanceTo(ring, p, nr);
    points.push(p.clone());
    normals.push(nr.clone().lerp(g.normalize(), share).normalize());
    lookup.copy(p);
    if (lookup.y < floor) {
      const s = (floor - lookup.y) / (floor - bottom);
      lookup.set(lerp(lookup.x, ring.centre.x + 2 * sin(b), .6 * s), floor + 4 * s, ring.centre.z + (lookup.z - ring.centre.z) * lerp(1, .35, s));
    }
    from.push(skin.nearest(lookup));
  }
  const faces = [];
  for (let i = 0; i < around; i++) for (let j = 0; j < across; j++) {
    const a = i * across + j, b = i * across + (j + 1) % across, c = (i + 1) % around * across + j, d = (i + 1) % around * across + (j + 1) % across;
    for (const face of [[a, c, b], [b, c, d]]) if (face.every(k => kept[k])) faces.push(face);
  }
  return { points, normals, from, faces };
}

// The largest patch of faces that hang together by their edges.
function largest(faces) {
  const sides = new Map(), patch = new Int32Array(faces.length).fill(-1);
  const key = (a, b) => a < b ? a + ',' + b : b + ',' + a;
  faces.forEach((face, f) => face.forEach((a, k) => {
    const side = key(a, face[(k + 1) % 3]);
    if (sides.has(side)) sides.get(side).push(f);
    else sides.set(side, [f]);
  }));
  let best = [];
  faces.forEach((_, start) => {
    if (patch[start] >= 0) return;
    const found = [start];
    patch[start] = start;
    for (const f of found) faces[f].forEach((a, k) => {
      for (const next of sides.get(key(a, faces[f][(k + 1) % 3]))) if (patch[next] < 0) {
        patch[next] = start;
        found.push(next);
      }
    });
    if (found.length > best.length) best = found;
  });
  return best.map(f => faces[f]);
}

// The borders of a patch as rings of points, in the order of its faces. `within`
// leaves out the edges that border on other skin.
function borders(faces, within = () => true) {
  const ways = new Set(faces.flatMap(face => face.map((a, k) => a + ',' + face[(k + 1) % 3]))), next = new Map(), rings = [];
  for (const way of ways) {
    const [a, b] = way.split(',').map(Number);
    if (!ways.has(b + ',' + a) && within(a, b)) next.set(a, [...next.get(a) ?? [], b]);
  }
  for (const first of next.keys()) while (next.get(first)?.length) {
    const ring = [first];
    for (let at = next.get(first).pop(); at !== undefined && at !== first; at = next.get(at)?.pop()) ring.push(at);
    rings.push(ring);
  }
  return rings;
}

// A strip of faces between two borders that run the same way round, from the
// closest pair on, over the shorter crossing each time.
function strip(p, q) {
  let first = [0, 0], least = Infinity;
  p.forEach((a, i) => q.forEach((b, j) => {
    const d = a.distanceTo(b);
    if (d < least) [least, first] = [d, [i, j]];
  }));
  const P = p.length, Q = q.length, a = i => (first[0] + i) % P, b = j => (first[1] + j) % Q, faces = [];
  // The cheapest way through all pairs, by the length of its crossings.
  const cost = new Float64Array((P + 1) * (Q + 1)).fill(Infinity), came = new Uint8Array(cost.length);
  cost[0] = 0;
  for (let i = 0; i <= P; i++) for (let j = 0; j <= Q; j++) {
    const k = i * (Q + 1) + j, d = p[a(i)].distanceTo(q[b(j)]);
    if (i && cost[k - Q - 1] + d < cost[k]) [cost[k], came[k]] = [cost[k - Q - 1] + d, 1];
    if (j && cost[k - 1] + d < cost[k]) [cost[k], came[k]] = [cost[k - 1] + d, 2];
  }
  for (let i = P, j = Q; i || j;) {
    if (came[i * (Q + 1) + j] === 1) {
      faces.push([[0, a(i)], [0, a(i - 1)], [1, b(j)]]);
      i--;
    } else {
      faces.push([[1, b(j - 1)], [1, b(j)], [0, a(i)]]);
      j--;
    }
  }
  return faces;
}

// Everything the skin's material reads, from the skin of the lobe. The corners of a
// triangle that would span two islands of the picture all read the same place.
// Returns what brings the band up to date after somebody added to the skin.
function dress(geometry, band, mesh, { mirror, origin, shift }) {
  const { uv } = mesh.geometry.attributes, place = band.from.map(({ face, share }) => [face, share]), use = [], index = [];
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
  const beside = band.points.map(() => new Set());
  for (let f = 0; f < band.index.length; f += 3) for (let k = 0; k < 3; k++) {
    beside[band.index[f + k]].add(band.index[f + (k + 1) % 3]);
    beside[band.index[f + (k + 1) % 3]].add(band.index[f + k]);
  }
  // Neighbours on the band may take after skin that lies far apart. Colour and pores
  // even out between them, and stay as they are along the border of the skin.
  const even = (size, read, limit = Infinity, start = band.points.map((_, k) => Array.from({ length: size }, (_, c) => read(k, c)))) => {
    let values = start;
    for (let pass = 0; pass < 24; pass++) values = values.map((own, k) => {
      if (band.skin?.has(k) || !beside[k].size) return own;
      const sum = own.slice();
      let count = 1;
      for (const j of beside[k]) if (limit === Infinity || hypot(...own.map((v, c) => v - values[j][c])) < limit) {
        for (let c = 0; c < size; c++) sum[c] += values[j][c];
        count++;
      }
      return sum.map(v => v / count);
    });
    return pack(size, ([k, other], i, to) => values[limit === Infinity ? k : other].forEach((v, c) => to.setComponent(i, c, v)));
  };
  // The old lobe lies inside the band now, in the dark. So the sun reaches the band as it
  // reaches the skin at its border that faces the same way, and the nearest of it most.
  // The folds of the ear shade some of that. The band hangs free of them.
  const lit = (size, read) => {
    const edge = [...band.skin ?? []].map(k => ({ at: band.points[k], n: band.normals[k], value: Array.from({ length: size }, (_, c) => read(k, c)) }));
    return band.points.map((p, k) => {
      if (!edge.length || band.skin.has(k)) return Array.from({ length: size }, (_, c) => read(k, c));
      const sum = new Array(size).fill(0);
      let all = 0;
      for (const { at, n, value } of edge) {
        const share = (value[0] + value[1] + 1e-3) ** 2 * Math.exp(6 * band.normals[k].dot(n)) / (1 + p.distanceToSquared(at));
        for (let c = 0; c < size; c++) sum[c] += share * value[c];
        all += share;
      }
      return sum.map(v => v / all);
    });
  };
  const take = (name, attribute) => {
    const mixed = ([face, share], c) => face.reduce((sum, v, j) => sum + share[j] * attribute.getComponent(v, c), 0);
    // Pores keep their size on the new skin.
    if (name === 'skinPlace') {
      const away = even(3, (k, c) => mixed(place[k], c) - (c ? 1 : mirror) * band.from[k].at[c] * mm);
      geometry.setAttribute(name, pack(3, ([k], i, to) => band.points[k].toArray().forEach((v, c) => to.setComponent(i, c, away.getComponent(i, c) + (c ? 1 : mirror) * v * mm))));
    } else if (name === 'skinZones') {
      // Shares of eight bits, four in each number.
      const byte = (v, c) => attribute.getComponent(v, c >> 2) >>> 8 * (c & 3) & 255, shares = even(4 * attribute.itemSize, (k, c) => place[k][0].reduce((sum, v, j) => sum + place[k][1][j] * byte(v, c), 0));
      const packed = new Uint32Array(attribute.itemSize * use.length);
      for (let i = 0; i < use.length; i++) for (let c = 0; c < shares.itemSize; c++) packed[attribute.itemSize * i + (c >> 2)] |= Math.round(clamp(shares.getComponent(i, c), 0, 255)) << 8 * (c & 3);
      geometry.setAttribute(name, new Uint32BufferAttribute(packed, attribute.itemSize));
    } else if (name === 'skinSun') {
      const read = (k, c) => mixed(place[k], c);
      geometry.setAttribute(name, even(attribute.itemSize, read, Infinity, lit(attribute.itemSize, read)));
    } else if (['color', 'skinZone', 'skinFlow', 'skinMark', 'skinBack'].includes(name)) geometry.setAttribute(name, even(attribute.itemSize, (k, c) => mixed(place[k], c)));
    // Pictures are read across one island of them only.
    else if (name.startsWith('uv')) geometry.setAttribute(name, even(attribute.itemSize, (k, c) => mixed(place[k], c), .012));
    else geometry.setAttribute(name, pack(attribute.itemSize, ([, k], i, to) => {
      for (let c = 0; c < attribute.itemSize; c++) to.setComponent(i, c, name === 'handSkin' ? attribute.getComponent(place[k][0][0], c) : name === 'skinFold' && c > 1 ? -1 : mixed(place[k], c));
    }));
  };
  const taken = new Map(), own = ['position', 'normal', 'skinIndex', 'skinWeight'];
  const match = () => {
    const { attributes } = mesh.geometry;
    for (const [name, attribute] of Object.entries(attributes)) {
      const last = taken.get(name);
      if (own.includes(name) || last?.attribute === attribute && last.version === attribute.version) continue;
      take(name, attribute);
      taken.set(name, { attribute, version: attribute.version });
    }
    for (const name of taken.keys()) if (!attributes[name]) {
      geometry.deleteAttribute(name);
      taken.delete(name);
    }
  };
  match();
  geometry.setIndex(index);
  return match;
}

// The end of a branch, polished: rings of growth round a middle that lies off the
// centre, rays, and pores along the rings. It multiplies the colour.
function grain(size = 256) {
  const data = new Uint8Array(4 * size * size), wave = (a, b, c) => sin(3 * a + 1.3) * b + sin(5 * a + 4.1) * c;
  const spot = (x, y) => (v => v - Math.floor(v))(sin(x * 127.1 + y * 311.7) * 43758.5453);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const x = 2 * i / size - 1.42, y = 2 * j / size - .74, angle = Math.atan2(y, x), r = hypot(x, 1.12 * y) * (1 + wave(angle, .03, .018));
    const year = 7.4 * r + .5 * sin(4.7 * r + .6) + .22 * sin(12.3 * r), part = year - Math.floor(year), late = smoothstep(part, .35, .92) * (1 - smoothstep(part, .94, 1));
    const ray = .06 * smoothstep(sin(74 * angle + 2 * sin(9 * angle)), .75, 1), pore = spot(i >> 1, j >> 1) > .93 && part < .4 ? .2 : 0;
    const light = 1 - .42 * late * (.75 + .25 * sin(2.3 * Math.floor(year))) + ray - pore - .05 * spot(i, j);
    [1, .94, .86].forEach((tint, c) => { data[4 * (j * size + i) + c] = 255 * clamp(light * lerp(tint, 1, light), 0, 1); });
    data[4 * (j * size + i) + 3] = 255;
  }
  const map = new DataTexture(data, size, size);
  Object.assign(map, { name: 'Ear_grain', colorSpace: SRGBColorSpace, magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 4, needsUpdate: true });
  return map;
}

// A tube with a flared lip on both sides, or a domed disc. The flesh closes round
// its edge, so that only a narrow lip shows beyond the hole.
function filling({ hole, thick }, { plug, material, color }, fine, own) {
  const half = .8 * thick + .3, wall = min(1.3, .28 * hole + .2), outer = hole + .1, solid = plug === 'plug', side = [];
  if (solid) {
    // The rounded edge, then a shallow dome.
    const lip = outer + .4, dome = .15 * hole + .3, turn = .75;
    side.push([outer, 0], [outer, half - 1.1], [lip - .1, half - .65]);
    for (let k = 0; k <= 5; k++) side.push([lip - turn + turn * cos(.5 * PI * k / 5 * .86), half - .45 + .75 * sin(.5 * PI * k / 5 * .86)]);
    const [r, h] = side.at(-1);
    for (let k = 1; k <= 8; k++) side.push([r * (1 - k / 8), h + dome * (1 - (1 - k / 8) ** 2)]);
  } else side.push([outer, 0], [outer, half - 1.1], [outer + .25, half - .5], [outer + .5, half - .1], [outer + .55, half + .12], [outer + .42, half + .3], [outer + .15, half + .36], [outer - .4 * wall, half + .16], [outer - .85 * wall, half - .5], [outer - wall, half - 1.4], [outer - wall, 0]);
  const ring = [...side.toReversed(), ...side.slice(1).map(([r, h]) => [r, -h])];
  const geometry = own(new LatheGeometry(ring.map(([r, h]) => new Vector2(r * mm, h * mm)).reverse(), fine ? 72 : 24)), { position, uv } = geometry.attributes;
  const look = own(new MeshPhysicalMaterial({ name: 'Ear_' + plug, color, ...MATERIALS[material].look }));
  if (material === 'wood') {
    for (let i = 0; i < uv.count; i++) uv.setXY(i, .5 + position.getX(i) / (2.4 * hole * mm), .5 + position.getZ(i) / (2.4 * hole * mm));
    look.map = own(grain());
  }
  return new Mesh(geometry, look);
}

// Cut the skin and the band where the other shows, and close the gap between their
// borders. `after` has the points of the skin near the band where they came to lie,
// or null for those that do not show.
function sew(mesh, skin, band, after) {
  // Points of the skin that lie in one place, on both sides of a seam of the picture, are one.
  const first = new Map(), one = new Map();
  for (const [i, { p }] of skin.near) {
    const key = p.toArray().map(v => v.toFixed(3)).join();
    if (!first.has(key)) first.set(key, i);
    one.set(i, first.get(key));
  }
  const welded = skin.faces.map(face => Object.assign(face.map(i => one.get(i)), { of: face }));
  const left = new Set(largest(welded.filter(face => face.of.every(i => after.get(i) !== null)))), cut = new Set();
  welded.forEach((face, f) => {
    if (!left.has(face)) face.forEach((a, k) => cut.add(a + ',' + face[(k + 1) % 3]));
  });
  const { userData } = mesh.geometry, gone = new Set(skin.starts.filter((_, f) => !left.has(welded[f]))), { array } = userData.fullIndex ?? mesh.geometry.index;
  mesh.geometry.setIndex(Array.from(array).filter((_, k) => !gone.has(k - k % 3)));
  // One strip closes the gap between the border of the skin and that of the band.
  band.faces = largest(band.faces);
  const count = band.points.length;
  const ends = i => after.get(i) ?? skin.near.get(i), middle = points => points.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(points.length);
  const long = rings => rings.filter(ring => ring.length > 2).sort((a, b) => b.length - a.length), inner = long(borders(band.faces)).map(ring => ring.reverse());
  band.index = band.faces.flat();
  long(borders([...left], (a, b) => cut.has(b + ',' + a))).forEach((outer, k) => {
    const start = band.points.length, points = outer.map(i => ends(i).p), at = middle(points);
    const add = (p, n, i) => {
      band.points.push(p);
      band.normals.push(n);
      band.from.push({ face: [i, i, i], share: [1, 0, 0], at: p.toArray() });
    };
    for (const i of outer) add(ends(i).p, ends(i).n, i);
    // The longest two belong together, and further ones when they are close.
    const near = inner.findIndex((ring, j) => k ? j && ring.length && middle(ring.map(i => band.points[i])).distanceTo(at) < 3 : !j);
    if (near < 0 || !inner[near].length) {
      add(at, middle(outer.map(i => ends(i).n)).normalize(), outer[0]);
      outer.forEach((_, i) => band.index.push(start + (i + 1) % outer.length, start + i, start + outer.length));
      return;
    }
    const ring = inner[near];
    band.index.push(...strip(points, ring.map(i => band.points[i])).flatMap(face => face.map(([which, i]) => which ? ring[i] : start + i)));
    inner[near] = [];
  });
  // What is still open of the band closes over itself.
  for (const ring of inner) if (ring.length) {
    const at = band.points.length;
    band.points.push(middle(ring.map(i => band.points[i])));
    band.normals.push(middle(ring.map(i => band.normals[i])).normalize());
    band.from.push(band.from[ring[0]]);
    ring.forEach((i, k) => band.index.push(i, ring[(k + 1) % ring.length], at));
  }
  band.skin = new Set(band.points.keys().filter(i => i >= count && band.from[i].share[0] === 1));
  settle(band, count);
}

// The light runs on across the join: normals of the band near the strip lean to those
// of the skin, which stay as they are. The band has `count` points of its own.
function settle({ points, normals, index }, count, reach = 7) {
  const beside = points.map(() => new Set()), rank = points.map((_, i) => i < count ? Infinity : 0);
  for (let f = 0; f < index.length; f += 3) for (let k = 0; k < 3; k++) {
    beside[index[f + k]].add(index[f + (k + 1) % 3]);
    beside[index[f + (k + 1) % 3]].add(index[f + k]);
  }
  for (let queue = [...rank.keys()].filter(i => !rank[i]); queue.length;) queue = queue.flatMap(i => rank[i] >= reach ? [] : [...beside[i]].filter(j => rank[j] === Infinity && (rank[j] = rank[i] + 1)));
  const soft = [...rank.keys()].filter(i => rank[i] && rank[i] <= reach);
  for (let pass = 0; pass < 12; pass++) for (const i of soft) {
    const n = new Vector3();
    for (const j of beside[i]) n.add(normals[j]);
    normals[i] = normals[i].clone().lerp(n.normalize(), .6 * (1 - (rank[i] - 1) / reach)).normalize();
  }
}

/**
 * Give one ear its new lobe. It changes `target`, the shape of the skin, and what shows of it, and adds the rest of the lobe.
 * Returns what brings that up to date with the skin of the body.
 */
export function hangLobe({ mesh, side, target, fine, dense, addMesh, own }) {
  const ring = lobeOf(side), skin = skinNear(mesh, side, ring), { mirror, ear } = side, lod = fine ? 0 : 1;
  ring.centre.addScaledVector(ring.axis, .2 - ring.thick);
  meetRim(ring, skin);
  const band = bandOf(ring, skin, fine ? [ring.empty ? 160 : 112, 28] : [32, 10], dense);
  // The skin of the lobe comes to meet the band.
  const { normal } = mesh.geometry.attributes, nr = new Vector3(), g = new Vector3(), n = new Vector3(), after = new Map();
  for (const [i, { p, n: ns }] of skin.near) {
    const start = distanceTo(ring, p, nr), q = p.clone(), share = smoothstep(start.d, -1.9, -.6);
    if (start.d > ring.join + 1) continue;
    // What is left of the old lobe in the hole is not drawn, or keeps out of it, inside the band.
    const n0 = (p.x - ring.centre.x) * ring.axis.x + (p.z - ring.centre.z) * ring.axis.z, least = start.hole + .5 * ring.bands[1];
    const inHole = start.r < least && Math.abs(n0) < 4;
    if (inHole && !dense) {
      q.sub(ring.centre).addScaledVector(ring.axis, -n0).multiplyScalar(least / max(.5, start.r)).add(ring.centre).addScaledVector(ring.axis, .3 * n0).sub(p);
      target.position.setXYZ(i, target.position.getX(i) + mirror * q.x * mm, target.position.getY(i) + q.y * mm, target.position.getZ(i) + q.z * mm);
    }
    if (!share || inHole) {
      after.set(i, null);
      continue;
    }
    for (let pass = 0; pass < 5; pass++) {
      const at = distanceTo(ring, q, nr), flat = (q.x - p.x) * ns.x + (q.y - p.y) * ns.y + (q.z - p.z) * ns.z;
      const level = union(flat, ns, at.d, nr, joining(ring, at), g);
      q.addScaledVector(g, -clamp(level / max(.25, g.lengthSq()), -1.2, 1.2));
    }
    const flat = (q.x - p.x) * ns.x + (q.y - p.y) * ns.y + (q.z - p.z) * ns.z, shown = share > .5 && distanceTo(ring, q, nr).d - flat > GAP;
    q.sub(p).multiplyScalar(share);
    g.normalize().sub(ns).multiplyScalar(share);
    after.set(i, shown ? { p: p.clone().add(q), n: ns.clone().add(g).normalize() } : null);
    if (dense && !shown || q.length() < .01) continue;
    target.position.setXYZ(i, target.position.getX(i) + mirror * q.x * mm, target.position.getY(i) + q.y * mm, target.position.getZ(i) + q.z * mm);
    g.multiplyScalar(n.fromBufferAttribute(normal, i).length());
    target.normal.setXYZ(i, target.normal.getX(i) + mirror * g.x, target.normal.getY(i) + g.y, target.normal.getZ(i) + g.z);
  }
  target.position.needsUpdate = target.normal.needsUpdate = true;

  // Coarse skin has triangles as large as the lobe. There the two overlap.
  if (dense) sew(mesh, skin, band, after);
  else band.index = band.faces.flat();

  // The same skin, with all its layers. Whoever looks for the body goes by the name.
  const geometry = own(new BufferGeometry()), loop = new Mesh(geometry, own(namesake(mesh.material, 'Ear_lobe'))), match = dress(geometry, band, mesh, side);
  loop.name = 'LOD' + lod + '_ear_lobe_' + side.side;
  // Earrings measure it with the rest of the skin.
  loop.userData.flesh = true;
  const parts = [loop];
  if (ear.hole && ear.plug !== 'open') {
    const { origin, shift } = side, jewel = filling(ring, ear, fine, own), { centre, axis } = ring, at = new Vector3(mirror * axis.x, 0, axis.z);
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
  if (ear.hole) loop.userData.hole = { centre: [mirror * (centre.x * mm + origin.x + shift.x), centre.y * mm + origin.y + shift.y, centre.z * mm + origin.z + shift.z], axis: [mirror * axis.x, 0, axis.z], up: [0, 1, 0], width: 2 * ring.across * mm, height: 2 * ring.tall * mm };
  return match;
}
