import {
  DataTexture, DoubleSide, Float32BufferAttribute, LinearFilter, LinearMipmapLinearFilter,
  MeshPhysicalMaterial, MeshStandardMaterial, RepeatWrapping, Vector2, Vector3,
} from 'three';
import { fabrics, swatch, weaving } from './materials.mjs';

// On a closed loop (e.g. the sash knot), the circumference varies from
// a flattened end to the rounded middle. Unwrap along the hidden join.
// Begin at the mean pitch of each row and column, then ease the edges
// and both diagonals towards their physical lengths on the folded cloth.
function loopGrain(positions, uv, start, cols, rows) {
  const u = new Float64Array(cols + 1), v = new Float64Array(rows + 1);
  const p = new Vector3(), q = new Vector3(), stride = cols + 1;
  const edges = [], triangles = [], r = new Vector3();
  function edge(i, j) {
    const length = p.fromArray(positions, 3 * i).distanceTo(q.fromArray(positions, 3 * j)) / .064;
    edges.push(2 * i, 2 * j, length);
    return length;
  }
  function face(i, j, k) {
    p.fromArray(positions, 3 * i);
    q.fromArray(positions, 3 * j).sub(p);
    r.fromArray(positions, 3 * k).sub(p);
    triangles.push(2 * i, 2 * j, 2 * k, q.cross(r).length() / (.064 * .064));
  }
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
    const k = start + j * stride + i;
    if (i) u[i] += edge(k - 1, k) / (rows + 1);
    if (j) v[j] += edge(k - stride, k) / (cols + 1);
    if (i && j) {
      edge(k - stride - 1, k);
      edge(k - stride, k - 1);
      face(k - stride - 1, k, k - 1);
      face(k - stride - 1, k - stride, k);
    }
  }
  for (const axis of [u, v]) for (let i = 1; i < axis.length; i++) axis[i] += axis[i - 1];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
    const k = 2 * (start + j * stride + i);
    uv[k] = u[i];
    uv[k + 1] = v[j];
  }
  for (let pass = 0; pass < 16; pass++) {
    for (let i = 0; i < edges.length; i += 3) {
      const a = edges[i], b = edges[i + 1], x = uv[b] - uv[a], y = uv[b + 1] - uv[a + 1];
      const step = .15 * (1 - edges[i + 2] / Math.max(1e-8, Math.sqrt(x * x + y * y)));
      uv[a] += step * x;
      uv[a + 1] += step * y;
      uv[b] -= step * x;
      uv[b + 1] -= step * y;
    }
    // Length alone can fold the UVs back at the pinch. Correct signed
    // area along the three opposite edge normals as well.
    for (let i = 0; i < triangles.length; i += 4) {
      const a = triangles[i], b = triangles[i + 1], c = triangles[i + 2], area = triangles[i + 3];
      const x = uv[b] - uv[a], y = uv[b + 1] - uv[a + 1], s = uv[c] - uv[a], t = uv[c + 1] - uv[a + 1];
      const norm = x * x + y * y + s * s + t * t + (x - s) ** 2 + (y - t) ** 2;
      const d = .85 * (area - x * t + y * s) / Math.max(.05 * area, norm, 1e-12);
      uv[a] += d * (y - t);
      uv[a + 1] += d * (s - x);
      uv[b] += d * t;
      uv[b + 1] -= d * s;
      uv[c] -= d * y;
      uv[c + 1] += d * x;
    }
  }
}

// Unroll a sewn grid along its centreline. A fixed projection stretches
// one lapel and compresses its mirror as the cloth rolls away from the
// chest. Preserve the length and bias of each edge across the roll.
export function panelGrain(positions, uv, start, cols, rows) {
  if (Math.min(cols, rows) < 2) return;
  const horizontal = cols > rows, along = horizontal ? 0 : 1, across = 1 - along;
  const stride = horizontal ? 1 : cols + 1, step = horizontal ? cols + 1 : 1;
  const wide = Math.min(cols, rows), long = Math.max(cols, rows), mid = Math.floor(wide / 2);
  const first = start + step * mid;
  const origin = uv[2 * first + across];
  let distance = uv[2 * first + along];
  const p = new Vector3(), q = new Vector3(), axis = new Vector3(), edge = new Vector3();
  const seam = start + (cols + 1) * Math.floor(rows / 2);
  if (p.fromArray(positions, 3 * seam).distanceToSquared(q.fromArray(positions, 3 * (seam + cols))) < 1e-12) {
    return loopGrain(positions, uv, start, cols, rows);
  }
  for (let j = 0; j <= long; j++) {
    const centre = first + stride * j;
    p.fromArray(positions, 3 * (j ? centre - stride : centre));
    q.fromArray(positions, 3 * (j < long ? centre + stride : centre));
    axis.subVectors(q, p).normalize();
    distance += p.distanceTo(q.fromArray(positions, 3 * centre)) / .064;
    uv[2 * centre + across] = origin;
    uv[2 * centre + along] = distance;
    for (const sign of [-1, 1]) {
      const limit = sign < 0 ? mid : wide - mid;
      p.fromArray(positions, 3 * centre);
      for (let i = 1; i <= limit; i++) {
        const k = centre + sign * i * step, prev = k - sign * step;
        edge.subVectors(q.fromArray(positions, 3 * k), p);
        const bias = edge.dot(axis), width = Math.sqrt(Math.max(0, edge.lengthSq() - bias * bias));
        uv[2 * k + along] = uv[2 * prev + along] + bias / .064;
        uv[2 * k + across] = uv[2 * prev + across] + sign * width / .064;
        p.copy(q);
      }
    }
  }
}

// Everybody in the same cloth shares its picture, in memory and on the graphics
// card. Shoes bring one of their own, since the sole is painted into it.
function tile(own, name, cloth, kind, paint) {
  const map = own(new DataTexture(paint ? cloth[kind].slice() : cloth[kind], cloth.size, cloth.size));
  map.name = name;
  map.wrapS = map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.anisotropy = 4;
  map.generateMipmaps = true;
  if (!paint) map.source = (cloth.sources ??= {})[kind] ??= map.source;
  map.version = map.source.version = 1;
  return map;
}

// Footwear reserves (0.5, 0.5) for the ungrained sole, welt and sewing
// thread. Give that bilinear sample a flat normal and a matte finish,
// even on a highly polished calfskin upper.
function sole(material, size) {
  for (const y of [size / 2 - 1, size / 2]) for (const x of [size / 2 - 1, size / 2]) {
    const offset = (y * size + x) * 4;
    material.map.image.data.set([231, 231, 231, 255], offset);
    material.normalMap.image.data.set([128, 128, 255, 255], offset);
    material.roughnessMap.image.data.set([128, 179, 0, 255], offset);
  }
}

const variants = new WeakMap();
function releaseVariant({ target }) {
  variants.delete(target);
  target.removeEventListener('dispose', releaseVariant);
}

// A strip with two texels turns an interpolated per-vertex metal fraction
// into the stock metalness (blue) and polished clearcoat (red) maps.
// Keep the original material for the other panels sharing its swatch.
function hardware(material, own) {
  const strip = own(new DataTexture(new Uint8Array([0, 0, 0, 255, 255, 0, 255, 255]), 2, 1));
  strip.name = 'Hardware';
  strip.channel = 2;
  strip.minFilter = strip.magFilter = LinearFilter;
  strip.needsUpdate = true;
  const metal = own(material.clone());
  metal.onBeforeCompile = material.onBeforeCompile;
  metal.metalness = 1;
  metal.metalnessMap = strip;
  metal.clearcoat = .81;
  metal.clearcoatMap = strip;
  metal.clearcoatRoughness = .24;
  return metal;
}

export function withHardware(geometry, material) {
  const amount = geometry.attributes.metalness, variant = variants.get(material);
  if (!amount || !variant) return material;
  const uv = new Float32Array(2 * amount.count);
  let any = false;
  for (let i = 0; i < amount.count; i++) {
    const metal = amount.getX(i);
    if (metal > 0) any = true;
    uv[2 * i] = .25 + .5 * metal;
    uv[2 * i + 1] = .5;
  }
  if (!any) return material;
  geometry.setAttribute('uv2', new Float32BufferAttribute(uv, 2));
  return variant();
}

// Cloth shows both its sides. The shadow test starts a little off the side that
// is seen, whichever way the piece was sewn. Satin shines along its threads. Where
// a raised arm shears the weave the threads have no common direction, so the shine
// evens out there. Otherwise it flares up in single triangles.
function seenSide(shader) {
  shader.vertexShader = shader.vertexShader.replace('#include <shadowmap_vertex>',
    'transformedNormal = faceforward(transformedNormal, mvPosition.xyz, transformedNormal);\n#include <shadowmap_vertex>');
  shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
#ifdef USE_ANISOTROPY
  material.anisotropy *= smoothstep(.7, 1., 2. * length(cross(tbn[0], tbn[1])) / max(dot(tbn[0], tbn[0]) + dot(tbn[1], tbn[1]), 1e-9));
  material.alphaT = mix(pow2(material.roughness), 1., pow2(material.anisotropy));
  material.anisotropyT /= max(length(material.anisotropyT), 1e-6);
  material.anisotropyB = cross(nonPerturbedNormal, material.anisotropyT);
#endif`);
}

// The same for a garment made in short steps, which weaves the swatch in steps too.
export function* textileInSteps(slot, own, simple, weave = 'cotton', ...look) {
  if (!simple) yield* weaving(weave);
  return textile(slot, own, simple, weave, ...look);
}

export function textile(slot, own, simple, weave = 'cotton', color = 0xffffff, vertexColors = true) {
  const { rough, depth, sheen, specular, anisotropy = 0, sheenRoughness } = fabrics[weave];
  const base = { name: 'Garment_' + slot, vertexColors, color, side: DoubleSide };
  if (simple) return own(Object.assign(new MeshStandardMaterial({ ...base, roughness: rough }), { onBeforeCompile: seenSide, userData: { weave } }));
  const cloth = swatch(weave), paint = slot === 'feet', relief = tile(own, weave + ' surface', cloth, 'surface', paint);
  const material = own(new MeshPhysicalMaterial({
    ...base, map: tile(own, weave, cloth, 'albedo', paint),
    // Three shades the tangent normal. The red channel supplies its source
    // height for bump-only readers. Roughness is already absolute in green.
    normalMap: tile(own, weave + ' normal', cloth, 'normal', paint), normalScale: new Vector2(1, -1),
    bumpMap: relief, bumpScale: depth * .001, roughnessMap: relief, roughness: 1,
    sheen, sheenColor: 0xcac6c1, sheenRoughness: sheenRoughness ?? (anisotropy ? .41 : .79),
    specularIntensity: specular, anisotropy,
  }));
  material.onBeforeCompile = seenSide;
  if (paint) sole(material, cloth.size);
  material.userData.textile = weave;
  let metal;
  material.addEventListener('dispose', releaseVariant);
  variants.set(material, () => metal ??= hardware(material, own));
  return material;
}
