// Fingernails. Ten curved plates lie on the nail beds of the skin and move with
// the last joint of each digit. Each is tucked under the cuticle and the side
// folds, and ends in a free edge with a thickness of its own.
import { BufferAttribute, BufferGeometry, Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshPhysicalMaterial, RGBAFormat, SkinnedMesh, SRGBColorSpace, Vector3 } from 'three';
import { attachMesh } from '../attach.mjs';
import { fittedPositions } from '../garment.mjs';
import { plain } from '../geometry.mjs';
import { finite } from '../math.mjs';
import { DIGITS } from '../shared/hand-model.mjs';
import { expectNames } from '../shared/pose-names.mjs';
import { handSurface, nailBeds } from './landmarks.mjs';

const { max, min, abs, exp, sin, cos } = Math;
const smooth = (a, b, x) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// `length` is the free edge past the fingertip in millimetres, `gloss` runs
// from matt (0) through bare nail (0.4) to polish (1), and `color` paints the plate.
export function nailOptions(nails = {}) {
  expectNames(nails, ['length', 'gloss', 'color'], 'nails');
  let { length = 0, gloss, color } = nails;
  finite(length, 'nails.length');
  if (length < 0 || length > 12) throw new RangeError('Expected nails.length from 0 to 12 mm');
  gloss ??= color === undefined ? .4 : 1;
  finite(gloss, 'nails.gloss');
  if (gloss < 0 || gloss > 1) throw new RangeError('Expected nails.gloss from 0 to 1');
  if (color !== undefined && !/^#[\da-f]{6}$/i.test(color)) throw new RangeError('Expected nails.color as #rrggbb');
  return { length, gloss, color };
}

// The outline of a plate and its height over the bed, in millimetres. `u` runs
// from -1 to 1 across the nail and `y` from the last joint to the fingertip.
function shape(bed, length = 0) {
  const { half, base, edge, tip, centre, height } = bed, end = tip - .5 + length;
  // Oval at the cuticle. The free edge follows the round of the fingertip.
  const root = u => base + .26 * half * u * u + .4 * half * u ** 6;
  const rim = u => end - (.34 + .012 * length) * half * u * u - .3 * half * u ** 6;
  const wide = y => half * (.88 + .12 * smooth(base, base + .5 * (edge - base), y)) * (1 - .012 * max(0, y - tip));
  const flat = (u, v) => v <= .9 ? height(u, v) : height(u, .9) + (height(u, .9) - height(u, .8)) * (v - .9) * 2.2;
  // More arched than the soft bed below.
  const over = (u, y) => flat(u, (y - base) / (edge - base)) + .5 - .95 * u * u - .012 * max(0, y - tip) ** 1.6;
  return { centre, end, root, rim, wide, over };
}

// One plate as rows of points from the root to the free edge, in the frame of
// the bed. The root and the sides run on under the skin.
function plate(bed, length, across, along) {
  const { centre, end, root, rim, wide, over } = shape(bed, length), points = [], uv = [], index = [], rows = along + 2;
  for (let r = 0; r < rows; r++) {
    const t = min(1, r / (along - 1)), under = r >= along ? r - along + 1 : 0;
    for (let c = 0; c < across; c++) {
      const u = sin(Math.PI * (c / (across - 1) - .5)), start = root(u) - ROOT, y = start + (rim(u) - start) * t;
      const hidden = SIDE * u ** 8 * (1 - smooth(.55, .75, (y - bed.base) / (bed.edge - bed.base))), sunk = .5 * (1 - smooth(0, ROOT, y - start)) + .7 * hidden;
      points.push([centre + (wide(y) + hidden) * u, y - (under === 2 ? .9 : under ? .1 : 0), over(u, y) - sunk - under * .2]);
      uv.push(.5 + .5 * u, max(0, (y - bed.base) / (end - bed.base)));
    }
  }
  for (let r = 0; r + 1 < rows; r++) for (let c = 0; c + 1 < across; c++) {
    const a = r * across + c, b = a + 1, d = a + across, e = d + 1;
    index.push(a, b, e, a, e, d);
  }
  return { points, uv, index };
}

// How far the plate runs on under the skin, in millimetres.
const ROOT = 1.1, SIDE = .4;

// Distance outside the outline of the plate, negative on the plate.
export function outline(bed) {
  const { centre, root, wide } = shape(bed);
  return (x, y) => {
    const u = (x - centre) / wide(y), c = max(-1, min(1, u)), side = (abs(u) - 1) * wide(y);
    const behind = (root(c) - y) / Math.hypot(1, .52 * c + 2.4 * c ** 5);
    return side > 0 && behind > 0 ? Math.hypot(side, behind) : max(side, behind);
  };
}

// The ten beds on a body, each with the way into the frame of its hand.
function* nailSeats(body) {
  const fitted = fittedPositions(body), seats = [];
  for (const side of ['left', 'right']) {
    yield;
    const surface = handSurface(body, side, fitted), toHand = surface.model.toHand.clone().multiply(body.bindMatrix), back = toHand.clone().invert();
    yield;
    seats.push(...nailBeds(surface).map(bed => ({ bed, unit: surface.unit, toHand, back })));
  }
  yield;
  return seats;
}

// Picks the edges of the skin along the outlines of the nails that are still
// too long to follow them.
export function* nailEdges(body) {
  const own = new Map((yield* nailSeats(body)).map(nail => [nail.bed.joint.hinge.index, { ...nail, outside: outline(nail.bed) }])), p = [new Vector3(), new Vector3()];
  return ({ position, skinIndex, skinWeight }) => (...ends) => {
    let nail;
    for (const i of ends) for (let k = 0; k < 4 && !nail; k++) if (skinWeight.getComponent(i, k) > .5) nail = own.get(skinIndex.getComponent(i, k));
    if (!nail) return false;
    const { bed, unit, toHand, outside } = nail;
    ends.forEach((i, k) => p[k].fromBufferAttribute(position, i).applyMatrix4(toHand).divideScalar(unit).sub(bed.joint.p));
    if (p[0].distanceTo(p[1]) < .55 || p.some(q => q.dot(bed.z) < bed.height(0, .5) - 6)) return false;
    const [a, b] = p.map(q => outside(q.dot(bed.x), q.dot(bed.y)));
    return min(a, b) < 1.4 && max(a, b) > -.8 && min(p[0].dot(bed.y), p[1].dot(bed.y)) < bed.edge + 1;
  };
}

// Shape the skin as it is drawn to its nails: level under the plate, and a soft
// round lip that lies on the plate, highest at the cuticle and gone at the
// corners of the free edge.
export function* seatNails(mesh, nails) {
  if (!nails) return;
  const { index, attributes: { position, skinIndex, skinWeight } } = mesh.geometry, joints = plain(skinIndex), weights = plain(skinWeight), step = skinIndex.itemSize, corners = plain(index), points = fittedPositions(mesh), full = mesh.geometry.userData.fullPosition;
  const moved = new Set(), p = new Vector3(), q = new Vector3(), base = mesh.geometry.userData.sourceVertexCount ?? position.count;
  const place = i => [0, 1, 2].map(k => Math.round(1e6 * points[3 * i + k])).join();
  // The skin of each fingertip and its edges, found in one pass over the body.
  const tips = new Map(nails.map(({ bed }) => [bed.joint.hinge.index, { skin: [], edges: [] }])), tipOf = new Array(position.count).fill(null);
  for (let i = 0; i < position.count; i++) for (let k = step * i; k < step * i + 4; k++) {
    const tip = weights[k] > 0 && tipOf[i] === null ? tips.get(joints[k]) : undefined;
    if (!tip) continue;
    let share = 0;
    for (let l = step * i; l < step * i + 4; l++) if (joints[l] === joints[k]) share += weights[l];
    if (share < .5) continue;
    tip.skin.push(i);
    tipOf[i] = tip;
  }
  for (let k = 0; k < corners.length; k++) {
    const a = corners[k], b = corners[k % 3 < 2 ? k + 1 : k - 2];
    if (tipOf[a] && tipOf[a] === tipOf[b]) tipOf[a].edges.push(a, b);
  }
  for (const { bed, unit, toHand, back } of nails) {
    yield;
    const { centre, end, root, rim, wide, over } = shape(bed), outside = outline(bed), { skin, edges } = tips.get(bed.joint.hinge.index), near = new Map();
    for (const i of skin) {
      p.fromArray(points, 3 * i).applyMatrix4(toHand).divideScalar(unit).sub(bed.joint.p);
      const x = p.dot(bed.x), y = p.dot(bed.y), z = p.dot(bed.z), out = outside(x, y);
      if (out < 5 && z > over(max(-1, min(1, (x - centre) / wide(y))), y) - 4) near.set(i, { x, y, z, out, dx: 0, dy: 0 });
    }
    // Lay the vertices nearest to the outline on it, so that the lip ends in
    // one clean line. Vertices along a seam of the texture move together. Those
    // of the base go by their own place, so that they lie the same at every level.
    const snap = new Set();
    for (const [i, { out }] of near) if (i < base && abs(out) < .3) snap.add(place(i));
    for (let k = 0; k < edges.length; k += 2) {
      const a = edges[k], b = edges[k + 1], s = near.get(a), t = near.get(b);
      if (!s || !t || s.out * t.out >= 0 || snap.has(place(a)) || snap.has(place(b))) continue;
      const [first, other] = abs(s.out) < abs(t.out) ? [a, b] : [b, a], added = first >= base ? first : other;
      if (added >= base) snap.add(place(added));
    }
    // The fold beside the plate ends before the free edge, where the skin dives under it.
    const lip = y => {
      const v = (y - bed.base) / (bed.edge - bed.base);
      return .32 - .04 * smooth(0, .45, v) - .9 * smooth(.68, 1, v);
    };
    for (const [i, at] of near) if (snap.has(place(i)) && lip(at.y) > .05) {
      const { x, y } = at, e = .05, gx = (outside(x + e, y) - outside(x - e, y)) / (2 * e), gy = (outside(x, y + e) - outside(x, y - e)) / (2 * e), g = max(.5, gx * gx + gy * gy);
      at.dx = max(-.8, min(.8, -at.out * gx / g));
      at.dy = max(-.8, min(.8, -at.out * gy / g));
      at.out = 0;
    }
    for (const [i, { x, y, z, out, dx, dy }] of near) {
      const X = x + dx, Y = y + dy, u = (X - centre) / wide(Y), c = max(-1, min(1, u)), past = Y - rim(c), v = (Y - bed.base) / (bed.edge - bed.base), beyond = Y - end;
      if (beyond > 1.5) continue;
      // Beside the root the skin goes on round the finger, further out the folds stand up at the edge of the plate.
      const level = over(c + max(-.6, min(.6, u - c)) * (1 - .8 * smooth(.1, .5, v)), max(root(c), Y)), rise = lip(Y), round = min(1, max(0, out) / 1.1);
      let target = level + .03;
      if (out < 0) target -= .4 * smooth(0, .6, -out) + .03;
      else target += rise * Math.sqrt(1 - (1 - round) ** 2);
      if (rise < 0 || past > 0) target = min(z, out < 0 ? target : level + min(0, rise));
      // The steep side of the finger stays as it is.
      const flank = smooth(.9, 1.2, abs(u)), deep = level - z, reach = rise < 0 ? 2 : 5 - 2.4 * flank;
      const amount = (1 - smooth(.8, reach, out)) * (1 - smooth(0, 1.5, beyond)) * (1 - flank * smooth(.4, 1.8, deep)) * (1 - smooth(1.5, 3.5, deep));
      const move = max(-1.4, min(1.4, target - z)) * amount;
      if (abs(move) + abs(dx) + abs(dy) < 1e-3) continue;
      p.set(0, 0, 0).addScaledVector(bed.x, dx).addScaledVector(bed.y, dy).addScaledVector(bed.z, move);
      const far = p.length() * unit;
      p.transformDirection(back).multiplyScalar(far);
      for (const attribute of full ? [position, full] : [position]) {
        q.fromBufferAttribute(attribute, i).add(p);
        attribute.setXYZ(i, q.x, q.y, q.z);
      }
      moved.add(i);
    }
  }
  yield;
  if (moved.size) yield* smoothNormals(mesh.geometry, moved);
}

// Normals of moved vertices, shared along the seam of the texture.
function* smoothNormals({ index, attributes: { position, normal } }, moved) {
  const at = i => [0, 1, 2].map(k => Math.round(1e6 * position.getComponent(i, k))).join();
  const sums = new Map([...moved].map(i => [at(i), new Vector3()])), corner = [new Vector3(), new Vector3(), new Vector3()];
  const faces = [], corners = plain(index), marked = new Uint8Array(position.count);
  for (const i of moved) marked[i] = 1;
  for (let k = 0; k < corners.length; k += 3) if (marked[corners[k]] || marked[corners[k + 1]] || marked[corners[k + 2]]) faces.push([corners[k], corners[k + 1], corners[k + 2]]);
  yield;
  for (const [n, f] of faces.entries()) {
    if (n % 2048 === 2047) yield;
    corner.forEach((v, j) => v.fromBufferAttribute(position, f[j]));
    const face = corner[1].sub(corner[0]).cross(corner[2].sub(corner[0]));
    for (const i of f) sums.get(at(i))?.add(face);
  }
  yield;
  for (const i of moved) {
    const n = sums.get(at(i)).normalize();
    normal.setXYZ(i, n.x, n.y, n.z);
  }
  position.needsUpdate = normal.needsUpdate = true;
}

function picture(width, height, paint, colour) {
  const data = new Uint8Array(4 * width * height), out = [0, 0, 0];
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    paint((i + .5) / width, (j + .5) / height, out);
    const at = 4 * (j * width + i);
    for (let k = 0; k < 3; k++) data[at + k] = max(0, min(255, Math.round(255 * out[k])));
    data[at + 3] = 255;
  }
  const texture = new DataTexture(data, width, height, RGBAFormat);
  if (colour) texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

// The living nail shows the bed through a clear plate: pale moon, pink body, a
// deeper band where the plate lets go, and an ivory free edge. The moon is a
// lighter shade of the bed under it, so it stays quiet on dark skin.
function tones(skin, paint) {
  const bed = skin.clone().multiply(new Color(1.13, .87, .86)).lerp(new Color(.72, .36, .3), .14);
  const light = min(1, (.3 * bed.r + .6 * bed.g + .1 * bed.b) / .35);
  const moon = bed.clone().lerp(new Color(.86, .72, .66), .04 + .26 * light), band = bed.clone().multiply(new Color(1.02, .86, .84));
  const free = skin.clone().lerp(new Color(.8, .7, .57), .5), fold = skin.clone().multiply(new Color(.62, .43, .4));
  return { bed, moon, band, free, fold, paint: paint && new Color(paint) };
}

const unpigmented = (skin, { melanin, filter }) => new Color(...skin.toArray().map((x, k) => min(.9, x * Math.exp(max(0, melanin - .15) * filter[k]))));

// One strip per digit, side by side. The moon is large on the thumb and mostly
// hidden on the little finger, and no two free edges are the same. Each of
// the `sets` of tones has its own strips.
const MOON = [1, .72, .66, .45, 0], GROWN = [.2, -.1, .15, 0, -.2];
function colourMap(sets, beds, length) {
  const c = new Color(), forms = beds.map(bed => shape(bed, length)), strips = sets.length * beds.length;
  return picture(64 * strips, 96, (a, b, out) => {
    const strip = min(strips - 1, Math.floor(a * strips)), tone = sets[Math.floor(strip / beds.length)], d = strip % beds.length, { half, base, edge } = beds[d], { end, rim } = forms[d];
    const u = 2 * (a * strips - strip) - 1, y = b * (end - base), body = edge - base;
    c.copy(tone.bed);
    c.lerp(tone.moon, MOON[d] * (1 - smooth(.55, 1.25, Math.hypot(u / .62, y / (.25 * body)))));
    // The plate lets go of the bed in an uneven line.
    const line = rim(u) - base - .75 - length - GROWN[d] + .12 * sin(5 * u + 2 * d) + .07 * sin(13 * u + d);
    c.lerp(tone.band, .55 * exp(-(((y - line + .9) / .8) ** 2)));
    c.lerp(tone.free, smooth(line - .35, line + .45, y));
    if (tone.paint) c.lerp(tone.paint, smooth(.01, .025, b));
    c.lerp(tone.fold, (tone.paint ? .35 : .6) * max(1 - smooth(0, .05, b), smooth(.9, 1, abs(u)) * (1 - smooth(line, line + 1, y))));
    c.convertLinearToSRGB().toArray(out);
  }, true);
}

// Fine ridges along the plate, never quite straight or evenly spaced.
function ridges(strength, strips) {
  const slope = (u, v) => {
    let s = 0;
    for (const [f, p, w] of [[31, .4, 1], [53, 1.9, .8], [83, 4.1, .55], [19, 2.6, .7]]) s += w * cos(f * u + p + .5 * sin(3 * v + p));
    return strength * s;
  };
  return picture(64 * strips, 16, (a, b, out) => {
    const s = slope(2 * (strips * a % 1) - 1 + 4 * (Math.floor(strips * a) % DIGITS.length), b), n = 1 / Math.sqrt(1 + s * s);
    out[0] = .5 - .5 * s * n;
    out[1] = .5;
    out[2] = .5 + .5 * n;
  });
}

// Install on a figure in its fitted bind pose.
export function* installNails(figure, options) {
  const { length, gloss, color } = nailOptions(options), body = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  if (!figure.atLeast('skin', 'mapped') || !body?.geometry.attributes.uv || !figure.bones.thumb_03_l) return {};
  const fine = figure.atLeast('body', 'smooth');
  const across = fine ? 21 : 13, along = fine ? 26 : 15;
  const skin = body.material.color.clone().multiplyScalar(body.material.map ? figure.meta.appearance?.albedoReference ?? 1 : 1), sets = [tones(skin, color)];
  const position = [], uv = [], index = [], joint = [], strip = [], p = new Vector3(), seats = yield* nailSeats(body), sample = seats.slice(0, DIGITS.length).map(({ bed }) => bed);
  for (const [k, { bed, unit, back }] of seats.entries()) {
    const { points, uv: own, index: faces } = plate(bed, length / (1e3 * unit), across, along), first = position.length / 3;
    let pale = 0;
    for (const [x, y, z] of points) {
      p.copy(bed.joint.p).addScaledVector(bed.x, x).addScaledVector(bed.y, y).addScaledVector(bed.z, z).multiplyScalar(unit).applyMatrix4(back);
      position.push(p.x, p.y, p.z);
      joint.push(bed.joint.hinge.index);
      if (figure.skin?.white?.(p)) pale++;
    }
    // Where the skin has lost its pigment, so has the bed.
    const set = pale > .5 * points.length ? 1 : 0;
    if (set) sets[1] ??= tones(unpigmented(skin, figure.skin.tone), color);
    strip.push(k % DIGITS.length + set * DIGITS.length);
    for (let i = 0; i < own.length; i += 2) uv.push(strip[k] + .5 + .47 * (2 * own[i] - 1), own[i + 1]);
    for (const i of faces) index.push(first + i);
  }
  const strips = sets.length * DIGITS.length;
  for (let i = 0; i < uv.length; i += 2) uv[i] /= strips;
  yield;
  const count = joint.length, geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geometry.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(4 * count).map((_, i) => i % 4 ? 0 : joint[i / 4]), 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(new Float32Array(4 * count).map((_, i) => i % 4 ? 0 : 1), 4));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  yield;
  const material = new MeshPhysicalMaterial({
    name: 'Human_nails', map: colourMap(sets, sample, length), normalMap: ridges(color ? .02 : .05, strips),
    roughness: .62 - .36 * gloss, ior: 1.5, clearcoat: smooth(.3, 1, gloss), clearcoatRoughness: .3 - .24 * gloss,
  });
  material.userData.nails = { length, gloss, ...(color && { color }) };
  const mesh = new SkinnedMesh(geometry, material);
  mesh.name = 'LOD0_nails';
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.userData.contact = false;
  // Light passes a third of a millimetre of keratin and comes back pink.
  mesh.userData.film = { surface: { subsurface_weight: color ? 0 : .35, subsurface_radius: .0012, specular_ior: 1.54, coat_weight: material.clearcoat, coat_roughness: material.clearcoatRoughness } };
  attachMesh(figure, mesh, { lod: 0 });
  return {
    mesh, seats,
    dispose() {
      mesh.removeFromParent();
      material.map.dispose();
      material.normalMap.dispose();
      material.dispose();
      geometry.dispose();
    },
  };
}
