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
export function breton({ geometry, mesh, own, level, simple, main, trim, figure, shoulder, inset }) {
  const { position, color } = geometry.attributes;
  const sleeves = ['l', 'r'].map(side => sleeveGrain(figure, side));
  const uv = [], p = new Vector3();
  const dye = (d, edge) => edge < .014 || (d > .052 && (d - .052) % .034 < .012) ? trim : main;
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    const arm = MathUtils.smoothstep(Math.abs(p.x) - shoulder.x, -.008, .06);
    const d = MathUtils.lerp(shoulder.y - p.y, sleeves[Number(p.x < 0)](p), arm);
    if (simple) {
      // Wider repeats survive the lower vertex density of untextured cloth.
      const c = dye(d * .5, inset[i]);
      color.setXYZ(i, c.r, c.g, c.b);
    } else {
      uv.push(inset[i] / .032, d / .512);
      const shade = inset[i] < .003 ? .58 : 1;
      color.setXYZ(i, shade, shade, shade);
    }
  }
  if (simple) return;
  geometry.setAttribute('uv1', new Float32BufferAttribute(uv, 2));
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
