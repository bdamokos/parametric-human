// Fingernails. Ten curved plates lie on the nail beds of the skin and move with
// the last joint of each digit. Each is tucked under the cuticle and the side
// folds, and ends in a free edge with a thickness of its own.
import { BufferAttribute, BufferGeometry, Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshPhysicalMaterial, RGBAFormat, SkinnedMesh, SRGBColorSpace, Vector3 } from 'three';
import { attachMesh } from '../attach.mjs';
import { fittedPositions } from '../garment.mjs';
import { finite } from '../math.mjs';
import { handSurface, nailBeds } from './landmarks.mjs';

const { max, min, abs, exp, sin, cos } = Math;
const smooth = (a, b, x) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// `length` is the free edge past the fingertip in millimetres, `gloss` runs
// from matt (0) through bare nail (0.4) to polish (1), and `color` paints the plate.
export function nailOptions({ length = .3, gloss, color } = {}) {
  finite(length, 'nails.length');
  if (length < 0 || length > 12) throw new RangeError('Expected nails.length from 0 to 12 mm');
  gloss ??= color === undefined ? .4 : 1;
  finite(gloss, 'nails.gloss');
  if (gloss < 0 || gloss > 1) throw new RangeError('Expected nails.gloss from 0 to 1');
  if (color !== undefined && !/^#[\da-f]{6}$/i.test(color)) throw new RangeError('Expected nails.color as #rrggbb');
  return { length, gloss, color };
}

// One plate as rows of points from the root to the free edge, in the frame of
// the bed. The outline is a rounded rectangle, narrower at the cuticle.
function plate(bed, length, across, along) {
  const { half, base, edge, tip, centre, height, proud } = bed;
  const thick = .42, end = tip + length, points = [], uv = [], index = [];
  const flat = (u, v) => v <= .9 ? height(u, v) : height(u, .9) + (height(u, .9) - height(u, .8)) * (v - .9) * 2.2;
  // The skin is refined later, and then rises half as far again at such points.
  const rows = along + 2, lift = max(0, 1.5 * proud - .4);
  for (let r = 0; r < rows; r++) {
    const t = min(1, r / (along - 1)), under = r >= along ? r - along + 1 : 0;
    for (let c = 0; c < across; c++) {
      const u = 2 * c / (across - 1) - 1;
      // The cuticle and the free edge both bow towards their own side.
      const root = base + .30 * half * u * u + .32 * half * u ** 6, rim = end - (.16 + .02 * length) * half * u * u - .14 * half * u ** 6;
      const y = root + (rim - root) * t, v = (y - base) / (edge - base);
      const width = half * (.9 + .1 * smooth(-.05, .5, v)) * (1 - .012 * max(0, y - tip));
      const free = smooth(edge - .4, edge + 1.2, y);
      // An arch over the bed. The sides and the root sink below the skin.
      const arch = .38 + (.16 + lift * smooth(0, .25, t)) * (1 - u * u) - (.8 - .45 * free) * u ** 4 - .85 * (1 - smooth(0, .09, t));
      const z = flat(u, v) + arch - under * thick * .5 - .012 * max(0, y - tip) ** 1.6;
      points.push([centre + width * u, y - (under === 2 ? .9 : under ? .1 : 0), z]);
      uv.push(.5 + .5 * u, (y - base) / (end - base));
    }
  }
  for (let r = 0; r + 1 < rows; r++) for (let c = 0; c + 1 < across; c++) {
    const a = r * across + c, b = a + 1, d = a + across, e = d + 1;
    index.push(a, b, e, a, e, d);
  }
  return { points, uv, index };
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
// deeper band where the plate lets go, and an ivory free edge.
function tones(skin, paint) {
  const bed = skin.clone().multiply(new Color(1.13, .87, .86)).lerp(new Color(.72, .36, .3), .14);
  const moon = bed.clone().lerp(new Color(.86, .72, .66), .27), band = bed.clone().multiply(new Color(1.02, .82, .8));
  const free = skin.clone().lerp(new Color(.78, .7, .56), .6), fold = skin.clone().multiply(new Color(.62, .43, .4));
  return { bed, moon, band, free, fold, paint: paint && new Color(paint) };
}

function colourMap(tone, bed, length) {
  const { half, base, edge, tip } = bed, span = tip + length - base, c = new Color();
  return picture(48, 96, (a, b, out) => {
    const u = 2 * a - 1, y = b * span, body = edge - base;
    c.copy(tone.bed);
    c.lerp(tone.moon, 1 - smooth(.62, 1.2, Math.hypot(u * half / (.62 * half), y / (.27 * body))));
    const line = body - .1 * half * u * u * 1.6;
    c.lerp(tone.band, .7 * exp(-(((y - line + 1) / .8) ** 2)));
    c.lerp(tone.free, smooth(line - .4, line + .5, y));
    if (tone.paint) c.lerp(tone.paint, smooth(.035, .06, b) * (1 - smooth(.93, .98, abs(u))));
    c.lerp(tone.fold, .75 * max(1 - smooth(0, .06, b), smooth(.86, 1, abs(u)) * (1 - smooth(line, line + 1, y))));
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
  return picture(128, 16, (a, b, out) => {
    const s = slope(2 * a - 1, b), n = 1 / Math.sqrt(1 + s * s);
    out[0] = .5 - .5 * s * n;
    out[1] = .5;
    out[2] = .5 + .5 * n;
  });
}

// Install on a figure in its fitted bind pose.
export function installNails(figure, options) {
  const { length, gloss, color } = nailOptions(options), body = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  if (!figure.detail.textures || !body?.geometry.attributes.uv || !figure.bones.thumb_03_l) return {};
  const fine = figure.detail.subdivision;
  const across = fine ? 17 : 9, along = fine ? 22 : 11;
  const position = [], uv = [], index = [], joint = [], p = new Vector3(), fitted = fittedPositions(body);
  let sample;
  for (const side of ['left', 'right']) {
    const surface = handSurface(body, side, fitted), back = surface.model.toHand.clone().invert();
    for (const bed of nailBeds(surface)) {
      const { points, uv: own, index: faces } = plate(bed, length / (1e3 * surface.unit), across, along), first = position.length / 3;
      if (bed.digit === 'index') sample ??= bed;
      for (const [x, y, z] of points) {
        p.copy(bed.joint.p).addScaledVector(bed.x, x).addScaledVector(bed.y, y).addScaledVector(bed.z, z).multiplyScalar(surface.unit).applyMatrix4(back);
        position.push(p.x, p.y, p.z);
        joint.push(bed.joint.hinge.index);
      }
      uv.push(...own);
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
    name: 'Human_nails', map: colourMap(tones(skin, color), sample, length), normalMap: ridges(color ? .02 : .05),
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
    mesh,
    dispose() {
      mesh.removeFromParent();
      material.map.dispose();
      material.normalMap.dispose();
      material.dispose();
      geometry.dispose();
    },
  };
}
