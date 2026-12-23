// Fingernails. Ten curved plates lie on the nail beds of the skin and move with
// the last joint of each digit. Each is tucked under the cuticle and the side
// folds, and ends in a free edge with a thickness of its own.
import { BufferAttribute, BufferGeometry, Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshPhysicalMaterial, RGBAFormat, SkinnedMesh, SRGBColorSpace, Vector3 } from 'three';
import { attachMesh } from '../attach.mjs';
import { fittedPositions } from '../garment.mjs';
import { finite } from '../math.mjs';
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
  // Oval at the cuticle. The free edge follows the round of the fingertip.
  const root = u => base + .26 * half * u * u + .4 * half * u ** 6;
  const rim = u => end - (.34 + .012 * length) * half * u * u - .3 * half * u ** 6;
  const wide = y => half * (.88 + .12 * smooth(base, base + .5 * (edge - base), y)) * (1 - .012 * max(0, y - tip));
  const flat = (u, v) => v <= .9 ? height(u, v) : height(u, .9) + (height(u, .9) - height(u, .8)) * (v - .9) * 2.2;
  // More arched than the soft bed below.
  const over = (u, y) => flat(u, (y - base) / (edge - base)) + .5 - .95 * u * u - .012 * max(0, y - tip) ** 1.6;
  return { centre, base, end, root, rim, wide, over };
}

// One plate as rows of points from the root to the free edge, in the frame of the bed.
function plate(bed, length, across, along) {
  const { centre, end, root, rim, wide, over } = shape(bed, length), points = [], uv = [], index = [], rows = along + 2;
  for (let r = 0; r < rows; r++) {
    const t = min(1, r / (along - 1)), under = r >= along ? r - along + 1 : 0;
    for (let c = 0; c < across; c++) {
      const u = sin(Math.PI * (c / (across - 1) - .5)), y = root(u) + (rim(u) - root(u)) * t;
      // The root and the sides are tucked into the skin.
      const tucked = .7 * (1 - smooth(0, .08, t)) + .45 * u ** 8 * (1 - smooth(.8, 1, t));
      points.push([centre + wide(y) * u, y - (under === 2 ? .9 : under ? .1 : 0), over(u, y) - tucked - under * .2]);
      uv.push(.5 + .5 * u, (y - bed.base) / (end - bed.base));
    }
  }
  for (let r = 0; r + 1 < rows; r++) for (let c = 0; c + 1 < across; c++) {
    const a = r * across + c, b = a + 1, d = a + across, e = d + 1;
    index.push(a, b, e, a, e, d);
  }
  return { points, uv, index };
}

// Shape the skin as it is drawn to its nails: level under the plate, and
// folded up round the sides and the cuticle.
export function seatNails(mesh, nails) {
  if (!nails) return;
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes, points = fittedPositions(mesh), full = mesh.geometry.userData.fullPosition;
  const moved = new Set(), p = new Vector3(), q = new Vector3();
  for (const { bed, unit, toHand, back } of nails) {
    const { centre, root, rim, wide, over } = shape(bed), own = bed.joint.hinge.index;
    for (let i = 0; i < position.count; i++) {
      let share = 0;
      for (let k = 0; k < 4; k++) if (skinIndex.getComponent(i, k) === own) share += skinWeight.getComponent(i, k);
      if (share < .5) continue;
      p.fromArray(points, 3 * i).applyMatrix4(toHand).divideScalar(unit).sub(bed.joint.p);
      const x = p.dot(bed.x), y = p.dot(bed.y), z = p.dot(bed.z), u = (x - centre) / wide(y), c = max(-1, min(1, u));
      const side = (abs(u) - 1) * wide(y), before = root(c) - y, past = y - rim(c), out = max(side, before);
      const level = over(c, max(root(c), min(rim(c), y)));
      if (z < level - 4 || out > 4.5 || past > 2) continue;
      // Level below the plate, then a wall that rolls over its edge.
      const wall = level + .38 * exp(-(((out - .7) / .9) ** 2)) - .5 * max(0, out - .7) - .3;
      const target = (level - .35) + (wall - level + .35) * smooth(-.6, .5, out);
      const amount = (1 - smooth(1.8, 4.5, out)) * (1 - smooth(-.6, .8, past));
      const move = max(-1.2, min(1.2, (target - z) * amount));
      if (abs(move) < 1e-3) continue;
      p.copy(bed.z).transformDirection(back).multiplyScalar(move * unit);
      for (const attribute of full ? [position, full] : [position]) {
        q.fromBufferAttribute(attribute, i).add(p);
        attribute.setXYZ(i, q.x, q.y, q.z);
      }
      moved.add(i);
    }
  }
  if (moved.size) smoothNormals(mesh.geometry, moved);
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
    const strip = min(beds.length - 1, Math.floor(a * beds.length)), d = strip % 5, { half, base, edge } = beds[strip], { end, rim } = forms[strip];
    const u = (2 * (a * beds.length - strip) - 1) / (laid ? .94 : 1), y = b * (end - base), body = edge - base;
    c.copy(tone.bed);
    c.lerp(tone.moon, MOON[d] * (1 - smooth(.55, 1.25, Math.hypot(u / .62, y / (.25 * body)))));
    // The plate lets go of the bed in an uneven line.
    const line = rim(u) - base - .75 - length - GROWN[d] + .12 * sin(5 * u + 2 * d) + .07 * sin(13 * u + d);
    c.lerp(tone.band, .55 * exp(-(((y - line + .9) / .8) ** 2)));
    c.lerp(tone.free, smooth(line - .35, line + .45, y));
    if (tone.paint) c.lerp(tone.paint, smooth(.02, .05, b));
    if (laid) {
      if (row !== b) { row = b; arcs = forms.map((form, i) => lengths[i].arc(form.base + b * (form.end - form.base))); }
      const paint = over[strip] ??= lay(NAILS[strip]) ?? (() => null);
      if (paint(arcs[strip](max(-1, min(1, u))), lengths[strip].down(base + y), spot)) {
        const share = smooth(.02, .05, b), rest = 1 - share * spot[3];
        c.setRGB(rest * c.r + share * spot[0], rest * c.g + share * spot[1], rest * c.b + share * spot[2]);
      }
    }
    c.lerp(tone.fold, (tone.paint ? .35 : .6) * max(1 - smooth(0, .05, b), smooth(.9, 1, abs(u)) * (1 - smooth(line, line + 1, y))));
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
  const position = [], uv = [], index = [], joint = [], p = new Vector3(), fitted = fittedPositions(body);
  const seats = [], every = [], laid = pictures && { pictures, millimetre: [] }, strips = laid ? 10 : 5;
  for (const side of ['left', 'right']) {
    const surface = handSurface(body, side, fitted), toHand = surface.model.toHand.clone().multiply(body.bindMatrix), back = toHand.clone().invert(), beds = nailBeds(surface);
    for (const [d, bed] of beds.entries()) {
      const strip = laid ? every.length : d;
      every.push(bed);
      laid?.millimetre.push(1e3 * surface.unit);
      seats.push({ bed, unit: surface.unit, toHand, back });
      const { points, uv: own, index: faces } = plate(bed, length / (1e3 * surface.unit), across, along), first = position.length / 3;
      for (const [x, y, z] of points) {
        p.copy(bed.joint.p).addScaledVector(bed.x, x).addScaledVector(bed.y, y).addScaledVector(bed.z, z).multiplyScalar(surface.unit).applyMatrix4(back);
        position.push(p.x, p.y, p.z);
        joint.push(bed.joint.hinge.index);
      }
      for (let i = 0; i < own.length; i += 2) uv.push((strip + .5 + .47 * (2 * own[i] - 1)) / strips, own[i + 1]);
      for (const i of faces) index.push(first + i);
    }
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
    name: 'Human_nails', map: colourMap(tones(skin, color), every.slice(0, strips), length / (laid ? 1e3 * seats[0].unit : 1), laid, fine), normalMap: ridges(color ? .02 : .05),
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
