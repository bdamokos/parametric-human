import { DataTexture, Float32BufferAttribute, LinearFilter, LinearMipmapLinearFilter, MathUtils, Vector3 } from 'three';
import { worldPoint } from '../math.mjs';

// Measure the sleeve along the two bones so the stripes run around the
// forearm, independent of the angle at which the arm was modelled.
function sleeveGrain(figure, side) {
  const joint = name => worldPoint(figure.bones[name + '_' + side]);
  const start = joint('upperarm'), elbow = joint('lowerarm');
  const upper = elbow.clone().sub(start), lower = joint('hand').sub(elbow).normalize();
  const length = upper.length(), p = new Vector3();
  upper.normalize();
  return point => {
    p.subVectors(point, elbow);
    const a = p.dot(upper), b = p.dot(lower);
    return length + MathUtils.lerp(a, b, MathUtils.smoothstep(a + b, -.14, .14));
  };
}

// A second set of UVs keeps the stripe edges sharp across large triangles
// while the knitted relief keeps its own scale. Leave a plain upper yoke.
function striper({ simple, main, trim, figure, shoulder }) {
  const sleeves = ['l', 'r'].map(side => sleeveGrain(figure, side));
  const p = new Vector3();
  const dye = (d, edge) => edge < .014 || (d > .052 && (d - .052) % .034 < .012) ? trim : main;
  return { dye, stripes({ geometry }, edge, sleeve = () => 0, along) {
    const { position, color } = geometry.attributes, uv = [];
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i);
      const arm = sleeve(p), from = edge(i);
      const d = along?.(i) ?? MathUtils.lerp(shoulder.y - p.y, arm && sleeves[Number(p.x < 0)](p), arm);
      if (simple) {
        // Wider repeats survive the lower vertex density of untextured cloth.
        const c = dye(d * .5, from);
        color.setXYZ(i, c.r, c.g, c.b);
      } else {
        uv.push(from / .032, d / .512);
        const shade = from < .003 ? .58 : 1;
        color.setXYZ(i, shade, shade, shade);
      }
    }
    if (!simple) geometry.setAttribute('uv1', new Float32BufferAttribute(uv, 2));
  } };
}

// The folds of a sleeve pushed up are striped along the cloth. `inset` is how
// far each stitch lies from its end that way.
export function bretonFolds(details, ctx, inset) {
  striper(ctx).stripes(details, i => inset[i] - .014, undefined, i => .4 - inset[i]);
}

export function breton(ctx) {
  const { geometry, mesh, tail, own, level, simple, shoulder, inset, belt } = ctx, { dye, stripes } = striper(ctx);
  // The stripes run on across the waist down to the hem.
  const { position } = geometry.attributes, hip = (x, y) => Math.abs(x) < 1.4 * shoulder.x && y < belt + .13;
  stripes(mesh, i => hip(position.getX(i), position.getY(i)) ? Math.max(.03, inset[i]) : inset[i],
    ({ x, y }) => hip(x, y) ? 0 : MathUtils.smoothstep(Math.abs(x) - shoulder.x, -.008, .06));
  if (tail) {
    const { array } = tail.geometry.attributes.position;
    let low = Infinity;
    for (let i = 1; i < array.length; i += 3) low = Math.min(low, array[i]);
    stripes(tail, i => Math.min(.03, array[3 * i + 1] - low));
  }
  if (simple) return;
  if (level) return; // Both levels share the material.
  const pixels = new Uint8Array(16 * 1024 * 4);
  for (let j = 0; j < 1024; j++) for (let i = 0; i < 16; i++) {
    const c = dye((j + .5) * .0005, (i + .5) * .002);
    pixels.set([Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255), 255], 4 * (j * 16 + i));
  }
  const map = own(new DataTexture(pixels, 16, 1024));
  map.name = 'Breton';
  map.channel = 1;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = map.needsUpdate = true;
  mesh.material.map = map;
}
