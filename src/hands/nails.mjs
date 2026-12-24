// Fingernails. Ten curved plates lie on the nail beds of the skin and move with
// the last joint of each digit. Each is tucked under the cuticle and the side
// folds, and ends in a free edge with a thickness of its own.
import { BufferAttribute, BufferGeometry, Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshPhysicalMaterial, RGBAFormat, SkinnedMesh, SRGBColorSpace, Vector3 } from 'three';
import { attachMesh } from '../attach.mjs';
import { fittedPositions } from '../garment.mjs';
import { finite } from '../math.mjs';
import { DIGITS } from '../shared/hand-model.mjs';
import { handSurface, nailBeds } from './landmarks.mjs';
import { layPictures, NAILS, plateLengths, readPictures } from './nail-pictures.mjs';

const { max, min, abs, exp, sin, cos } = Math;
const smooth = (a, b, x) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// `length` is the free edge past the fingertip in millimetres, `gloss` runs
// from matt (0) through bare nail (0.4) to polish (1), `color` paints the plate
// and `pictures` lie on the paint, or on the bare nail.
export function nailOptions({ length = 0, gloss, color, pictures } = {}) {
  finite(length, 'nails.length');
  if (length < 0 || length > 12) throw new RangeError('Expected nails.length from 0 to 12 mm');
  const laid = readPictures(pictures);
  gloss ??= color === undefined && !laid ? .4 : 1;
  finite(gloss, 'nails.gloss');
  if (gloss < 0 || gloss > 1) throw new RangeError('Expected nails.gloss from 0 to 1');
  if (color !== undefined && !/^#[\da-f]{6}$/i.test(color)) throw new RangeError('Expected nails.color as #rrggbb');
  return { length, gloss, color, ...(laid && { pictures: laid }) };
}

// The outline of a plate and its height over the bed, in millimetres. `u` runs
// from -1 to 1 across the nail and `y` from the last joint to the fingertip.
function shape(bed, length = 0) {
  const { half, base, edge, tip, centre, height } = bed, end = tip - .5 + length;
  // A shallow arc at the cuticle that turns into straight sides, rounder on a
  // finger than on the thumb. The free edge follows the round of the fingertip.
  const [arc, corner] = bed.digit === 'thumb' ? [.1, .24] : [.17, .3];
  const root = u => base + arc * half * u * u + corner * half * u ** 8;
  const rim = u => end - (.34 + .012 * length) * half * u * u - .3 * half * u ** 6;
  const wide = y => half * (.95 + .05 * smooth(base, base + .6 * (edge - base), y)) * (1 - .012 * max(0, y - tip));
  // Straight from the cuticle to the tip but for a slight curve of its own, and
  // more arched across than the soft bed below.
  const over = (u, y) => {
    const v = (y - base) / (edge - base), a = height(u, 0), b = height(u, .9), t = v / .45 - 1;
    return a + (b - a) * v / .9 + .35 * (t < 1 ? 1 - t * t : 2 - 2 * t) + .15 - .95 * u * u - .012 * max(0, y - tip) ** 1.6;
  };
  return { centre, base, end, root, rim, wide, over };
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
  const { centre, root, wide } = shape(bed), turn = c => (root(c + 1e-3) - root(c - 1e-3)) / (2e-3 * bed.half);
  return (x, y) => {
    const u = (x - centre) / wide(y), c = max(-1, min(1, u)), side = (abs(u) - 1) * wide(y);
    const behind = (root(c) - y) / Math.hypot(1, turn(c));
    return side > 0 && behind > 0 ? Math.hypot(side, behind) : max(side, behind);
  };
}

// The ten beds on a body, each with the way into the frame of its hand.
function nailSeats(body) {
  const fitted = fittedPositions(body);
  return ['left', 'right'].flatMap(side => {
    const surface = handSurface(body, side, fitted), toHand = surface.model.toHand.clone().multiply(body.bindMatrix), back = toHand.clone().invert();
    return nailBeds(surface).map(bed => ({ bed, unit: surface.unit, toHand, back }));
  });
}

// Picks the edges of the skin along the outlines of the nails that are still
// too long to follow them.
export function nailEdges(body) {
  const own = new Map(nailSeats(body).map(nail => [nail.bed.joint.hinge.index, { ...nail, outside: outline(nail.bed) }])), p = [new Vector3(), new Vector3()];
  return ({ position, skinIndex, skinWeight }) => (...ends) => {
    let nail;
    for (const i of ends) for (let k = 0; k < 4 && !nail; k++) if (skinWeight.getComponent(i, k) > .5) nail = own.get(skinIndex.getComponent(i, k));
    if (!nail) return false;
    const { bed, unit, toHand, outside } = nail;
    ends.forEach((i, k) => p[k].fromBufferAttribute(position, i).applyMatrix4(toHand).divideScalar(unit).sub(bed.joint.p));
    if (p[0].distanceTo(p[1]) < .55 || p.some(q => q.dot(bed.z) < bed.height(0, .5) - 6)) return false;
    const [a, b] = p.map(q => outside(q.dot(bed.x), q.dot(bed.y)));
    return min(a, b) < 1.6 && max(a, b) > -.8 && min(p[0].dot(bed.y), p[1].dot(bed.y)) < bed.edge + 1;
  };
}

// Shape the skin as it is drawn to its nails: level under the plate, and a soft
// round lip that lies on the plate, highest at the cuticle and gone at the
// corners of the free edge.
export function seatNails(mesh, nails) {
  if (!nails) return;
  const { index, attributes: { position, normal, skinIndex, skinWeight } } = mesh.geometry, points = fittedPositions(mesh), full = mesh.geometry.userData.fullPosition;
  const moved = new Set(), p = new Vector3(), q = new Vector3(), base = mesh.geometry.userData.sourceVertexCount ?? position.count;
  const place = i => [0, 1, 2].map(k => Math.round(1e6 * points[3 * i + k])).join();
  for (const { bed, unit, toHand, back } of nails) {
    const { centre, end, root, rim, wide, over } = shape(bed), outside = outline(bed), own = bed.joint.hinge.index, near = new Map();
    for (let i = 0; i < position.count; i++) {
      let share = 0;
      for (let k = 0; k < 4; k++) if (skinIndex.getComponent(i, k) === own) share += skinWeight.getComponent(i, k);
      if (share < .5) continue;
      p.fromArray(points, 3 * i).applyMatrix4(toHand).divideScalar(unit).sub(bed.joint.p);
      const x = p.dot(bed.x), y = p.dot(bed.y), z = p.dot(bed.z), out = outside(x, y);
      if (out < 5 && z > over(max(-1, min(1, (x - centre) / wide(y))), y) - 8) near.set(i, { x, y, z, out, up: q.fromBufferAttribute(normal, i).transformDirection(toHand).dot(bed.z), dx: 0, dy: 0 });
    }
    // Lay the vertices nearest to the outline on it, so that the lip ends in
    // one clean line. Vertices along a seam of the texture move together. Those
    // of the base go by their own place, so that they lie the same at every level.
    const snap = new Set();
    for (const [i, { out }] of near) if (i < base && abs(out) < .3) snap.add(place(i));
    for (let k = 0; k < index.count; k += 3) for (let j = 0; j < 3; j++) {
      const a = index.getX(k + j), b = index.getX(k + (j + 1) % 3), s = near.get(a), t = near.get(b);
      if (!s || !t || s.out * t.out >= 0 || snap.has(place(a)) || snap.has(place(b))) continue;
      const [first, other] = abs(s.out) < abs(t.out) ? [a, b] : [b, a], added = first >= base ? first : other;
      if (added >= base) snap.add(place(added));
    }
    // The fold beside the plate ends before the free edge, where the skin dives under it.
    const lip = y => {
      return .5 - .06 * smooth(0, .45, (y - bed.base) / (bed.edge - bed.base)) - .9 * smooth(rim(1) - 1.5, rim(1) + 1.5, y);
    };
    for (const [i, at] of near) if (snap.has(place(i)) && lip(at.y) > .05) {
      const { x, y } = at, e = .05, gx = (outside(x + e, y) - outside(x - e, y)) / (2 * e), gy = (outside(x, y + e) - outside(x, y - e)) / (2 * e), g = max(.5, gx * gx + gy * gy);
      at.dx = max(-.8, min(.8, -at.out * gx / g));
      at.dy = max(-.8, min(.8, -at.out * gy / g));
      at.out = 0;
    }
    for (const at of near.values()) {
      const { x, y, z, out, up, dx, dy } = at;
      at.to = [x, y, z];
      at.soft = 0;
      const X = x + dx, Y = y + dy, u = (X - centre) / wide(Y), c = max(-1, min(1, u)), past = Y - rim(c), beyond = Y - end;
      if (beyond > 1.5) continue;
      const beside = max(0, abs(X - centre) - wide(Y)), side = out > 0 ? min(1, (beside / out) ** 2) : 0;
      // The folds rise in a round roll at the edge of the plate. Beside it the
      // roll turns over into the side of the finger.
      const level = over(c, max(root(c), Y)), rise = lip(Y), round = min(1, max(0, out) / .9);
      let target = level + .03;
      if (out < 0) target -= .4 * smooth(0, .6, -out) + .03;
      else target += max(0, rise) * Math.sqrt(1 - (1 - round) ** 2) - .55 * side * max(0, out - 1.4 * max(0, rise)) ** 2;
      // Past the folds the skin only gives way, and keeps some of its shoulder.
      if (rise < 0 || past > 0) {
        const above = z - target + .1 * max(0, past) ** 2 - (out > 0 ? min(0, rise) : 0);
        target = above > 0 ? z - above * (1 - .4 * smooth(0, .5, out)) : z;
      }
      const deep = target - z, reach = 5 - 1.8 * side;
      const amount = (1 - smooth(.8 + side, reach, out)) * (1 - smooth(0, 1.5, beyond)) * (1 - smooth(1.2, 3, deep)) * (1 - side * smooth(.7, 1.6, out) * (1 - smooth(0, .6, up)));
      at.to = [X, Y, z + max(-1.4, min(1.4, target - z)) * amount];
      const roll = smooth(0, .3, rise);
      at.soft = smooth(rim(1) - 4, rim(1) - 1.5, Y) * smooth(.2 + roll, .8 + 1.6 * roll, Math.hypot(max(0, out), max(0, past))) * (1 - smooth(3.5, 5, out)) * (1 - smooth(5, 7, deep));
    }
    soften(near, index, place);
    for (const [i, { x, y, z, to }] of near) {
      const dx = to[0] - x, dy = to[1] - y, move = to[2] - z;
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
  if (moved.size) smoothNormals(mesh.geometry, moved);
}

// Even out the skin round the corners of the free edge, where it turns over
// into the sides of the fingertip.
function soften(near, index, place) {
  const spots = new Map(), of = new Map();
  for (const [i, at] of near) {
    const key = place(i);
    if (!spots.has(key)) spots.set(key, { to: at.to, soft: at.soft, own: [], round: new Set() });
    const spot = spots.get(key);
    spot.own.push(at);
    of.set(i, spot);
  }
  for (let k = 0; k < index.count; k++) {
    const a = of.get(index.getX(k)), b = of.get(index.getX(k % 3 === 2 ? k - 2 : k + 1));
    if (a && b) a.round.add(b), b.round.add(a);
    else if (a || b) (a ?? b).soft = 0;
  }
  const moving = [...spots.values()].filter(({ soft }) => soft > 0);
  // Near points count more, so that those of a dense part stay where they are.
  for (const spot of moving) {
    const pull = [...spot.round].map(other => [other, 1 / max(.05, Math.hypot(...other.to.map((v, k) => v - spot.to[k])))]), sum = pull.reduce((all, [, w]) => all + w, 0);
    spot.round = pull.map(([other, w]) => [other, w / sum]);
  }
  for (let pass = 0; pass < 16; pass++) {
    // Every second pass swells what the one before has shrunk (Taubin 1995).
    const share = pass % 2 ? -.62 : .6, next = moving.map(({ to, soft, round }) => {
      const mean = [0, 0, 0];
      for (const [{ to }, w] of round) for (let k = 0; k < 3; k++) mean[k] += w * to[k];
      return mean.map((v, k) => to[k] + share * soft * (v - to[k]));
    });
    moving.forEach((spot, k) => { spot.to = next[k]; });
  }
  for (const { to, own } of moving) for (const at of own) at.to = to;
}

// Normals of moved vertices, shared along the seam of the texture.
function smoothNormals({ index, attributes: { position, normal } }, moved) {
  const at = i => [0, 1, 2].map(k => Math.round(1e6 * position.getComponent(i, k))).join();
  const sums = new Map([...moved].map(i => [at(i), new Vector3()])), corner = [new Vector3(), new Vector3(), new Vector3()];
  const faces = [];
  for (let k = 0; k < index.count; k += 3) {
    const f = [0, 1, 2].map(j => index.getX(k + j));
    if (f.some(i => moved.has(i))) faces.push(f);
  }
  for (const f of faces) {
    corner.forEach((v, j) => v.fromBufferAttribute(position, f[j]));
    const face = corner[1].sub(corner[0]).cross(corner[2].sub(corner[0]));
    for (const i of f) sums.get(at(i))?.add(face);
  }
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

// The living nail shows the blood of its bed through a clear plate, so it is a
// cooler pink than the skin round it: pale moon, pink body, a deeper band where
// the plate lets go, and an ivory free edge. A film of dry skin, the cuticle,
// grows out of the fold onto the plate. The moon is a lighter shade of the
// bed under it, so it stays quiet on dark skin.
function tones(skin, paint) {
  const light = min(1, (.3 * skin.r + .6 * skin.g + .1 * skin.b) / .35);
  const bed = skin.clone().multiply(new Color(1.1, .9, 1)).lerp(new Color(.66, .34, .32), .2 + .4 * light);
  const moon = bed.clone().lerp(new Color(.82, .68, .66), .04 + .24 * light), band = bed.clone().multiply(new Color(1.02, .86, .84));
  const free = skin.clone().lerp(new Color(.8, .7, .57), .5), fold = skin.clone().multiply(new Color(.62, .43, .4));
  const cuticle = skin.clone().multiply(new Color(1.12, 1.02, .98)).lerp(new Color(.8, .7, .64), .1 + .12 * light);
  return { bed, moon, band, free, fold, cuticle, paint: paint && new Color(paint) };
}

// One strip per digit, side by side. The moon is large on the thumb and mostly
// hidden on the little finger, and no two free edges are the same.
const MOON = [1, .72, .66, .45, 0], GROWN = [.2, -.1, .15, 0, -.2];
// With pictures every nail of both hands has a strip of its own.
function colourMap(tone, beds, length, laid, fine) {
  const c = new Color(), forms = beds.map(bed => shape(bed, length)), wide = laid ? fine ? 256 : 128 : 64, spot = [0, 0, 0, 0], over = [];
  const lengths = laid && forms.map((form, i) => plateLengths(form, laid.millimetre[i]));
  const lay = laid && layPictures(laid.pictures, Object.fromEntries(lengths.map((one, i) => [NAILS[i], one])), lengths[0].width / wide);
  let row = -1, arcs;
  return picture(wide * beds.length, laid ? wide * 2 : 96, (a, b, out) => {
    const strip = min(beds.length - 1, Math.floor(a * beds.length)), d = strip % 5, { half, base, edge } = beds[strip], { end, rim, root } = forms[strip];
    const u = (2 * (a * beds.length - strip) - 1) / (laid ? .94 : 1), y = b * (end - base), body = edge - base;
    c.copy(tone.bed);
    // Its front is a clear arc.
    const far = Math.hypot(u / .8, y / (MOON[d] * .3 * body + .01));
    c.lerp(tone.moon, min(1, 1.6 * MOON[d]) * (1 - smooth(.8, 1.1, far + .03 * sin(4 * u + d))));
    // The plate lets go of the bed in an uneven line.
    const line = rim(u) - base - .75 - length - GROWN[d] + .12 * sin(5 * u + 2 * d) + .07 * sin(13 * u + d);
    c.lerp(tone.band, .55 * exp(-(((y - line + .9) / .8) ** 2)));
    c.lerp(tone.free, smooth(line - .35, line + .45, y));
    const grown = y + base - root(u), film = .55 + .1 * sin(7 * u + d) + .06 * sin(17 * u + 3 * d);
    c.lerp(tone.cuticle, .75 * (1 - smooth(film - .15, film + .1, grown)));
    if (tone.paint) c.lerp(tone.paint, smooth(film - .15, film, grown));
    if (laid) {
      if (row !== b) { row = b; arcs = forms.map((form, i) => lengths[i].arc(form.base + b * (form.end - form.base))); }
      const paint = over[strip] ??= lay(NAILS[strip]) ?? (() => null);
      if (paint(arcs[strip](max(-1, min(1, u))), lengths[strip].down(base + y), spot)) {
        const share = smooth(film - .15, film, grown), rest = 1 - share * spot[3];
        c.setRGB(rest * c.r + share * spot[0], rest * c.g + share * spot[1], rest * c.b + share * spot[2]);
      }
    }
    c.lerp(tone.fold, (tone.paint ? .35 : .6) * max(1 - smooth(-.05, .3, grown), smooth(.92, 1, abs(u)) * (1 - smooth(line, line + 1, y))));
    c.convertLinearToSRGB().toArray(out);
  }, true);
}

// Fine ridges along the plate, never quite straight or evenly spaced.
function ridges(strength) {
  const slope = (u, v) => {
    let s = 0;
    for (const [f, p, w] of [[31, .4, 1], [53, 1.9, .8], [83, 4.1, .55], [19, 2.6, .7]]) s += w * cos(f * u + p + .5 * sin(3 * v + p));
    return strength * s;
  };
  return picture(320, 16, (a, b, out) => {
    const s = slope(2 * (5 * a % 1) - 1 + 4 * Math.floor(5 * a), b), n = 1 / Math.sqrt(1 + s * s);
    out[0] = .5 - .5 * s * n;
    out[1] = .5;
    out[2] = .5 + .5 * n;
  });
}

// Install on a figure in its fitted bind pose.
export function installNails(figure, options) {
  const { length, gloss, color, pictures } = nailOptions(options), body = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  if (!figure.atLeast('skin', 'mapped') || !body?.geometry.attributes.uv || !figure.bones.thumb_03_l) return {};
  const fine = figure.atLeast('body', 'smooth');
  const across = fine ? 21 : 13, along = fine ? 26 : 15;
  // A pictured nail has a strip of its own, the others share one with the same nail of the other hand.
  const position = [], uv = [], index = [], joint = [], p = new Vector3(), seats = nailSeats(body), strips = pictures ? seats.length : DIGITS.length, sample = seats.slice(0, strips).map(({ bed }) => bed);
  const laid = pictures && { pictures, millimetre: seats.map(({ unit }) => 1e3 * unit) };
  for (const [k, { bed, unit, back }] of seats.entries()) {
    const { points, uv: own, index: faces } = plate(bed, length / (1e3 * unit), across, along), first = position.length / 3;
    for (const [x, y, z] of points) {
      p.copy(bed.joint.p).addScaledVector(bed.x, x).addScaledVector(bed.y, y).addScaledVector(bed.z, z).multiplyScalar(unit).applyMatrix4(back);
      position.push(p.x, p.y, p.z);
      joint.push(bed.joint.hinge.index);
    }
    for (let i = 0; i < own.length; i += 2) uv.push((k % strips + .5 + .47 * (2 * own[i] - 1)) / strips, own[i + 1]);
    for (const i of faces) index.push(first + i);
  }
  const count = joint.length, geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geometry.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(4 * count).map((_, i) => i % 4 ? 0 : joint[i / 4]), 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(new Float32Array(4 * count).map((_, i) => i % 4 ? 0 : 1), 4));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const skin = body.material.color.clone().multiplyScalar(body.material.map ? figure.meta.appearance?.albedoReference ?? 1 : 1);
  const material = new MeshPhysicalMaterial({
    name: 'Human_nails', map: colourMap(tones(skin, color), sample, length / (laid ? 1e3 * seats[0].unit : 1), laid, fine), normalMap: ridges(color ? .02 : .05),
    roughness: .62 - .36 * gloss, ior: 1.5, clearcoat: smooth(.3, 1, gloss), clearcoatRoughness: .3 - .24 * gloss,
  });
  material.userData.nails = { length, gloss, ...(color && { color }), ...(pictures && { pictures: Object.keys(pictures) }) };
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

// The nails of a figure laid flat, for artwork drawn one to one: the size of
// each in millimetres, its outline as [across, along] from the lower left
// corner, and an SVG sheet of all ten with the outlines to draw in.
export function nailTemplate(figure, { length = 0 } = {}) {
  nailOptions({ length });
  const body = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  if (!body || !figure.bones.thumb_03_l) throw new TypeError('Expected a figure with modelled hands');
  const nails = {}, fitted = fittedPositions(body);
  for (const side of ['left', 'right']) {
    const surface = handSurface(body, side, fitted), millimetre = 1e3 * surface.unit;
    nailBeds(surface).forEach((bed, d) => {
      const form = shape(bed, length / millimetre), flat = plateLengths(form, millimetre), at = (u, y) => [flat.arc(y)(u) - flat.left, flat.down(y)].map(x => +x.toFixed(3));
      const us = Array.from({ length: 41 }, (_, i) => sin(Math.PI * (i / 40 - .5)));
      const name = NAILS[(side === 'left' ? 0 : 5) + d];
      nails[name] = { width: +flat.width.toFixed(3), length: +flat.length.toFixed(3), outline: [...us.map(u => at(u, form.root(u))), ...us.toReversed().map(u => at(u, form.rim(u)))] };
    });
  }
  let x = 5;
  const tall = max(...Object.values(nails).map(nail => nail.length)), shapes = Object.entries(nails).map(([name, { width, length, outline }]) => {
    const text = `<g id="${name}" transform="translate(${x.toFixed(2)} 5)"><rect width="${width}" height="${length}" fill="none" stroke="#bbb" stroke-width=".1"/><path d="M${outline.map(([a, b]) => `${a} ${(length - b).toFixed(3)}`).join('L')}Z" fill="none" stroke="#000" stroke-width=".1"/></g>`;
    x += width + 5;
    return text;
  });
  return { nails, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${x.toFixed(2)}mm" height="${(tall + 10).toFixed(2)}mm" viewBox="0 0 ${x.toFixed(2)} ${(tall + 10).toFixed(2)}">${shapes.join('')}</svg>` };
}
