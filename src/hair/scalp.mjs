// The roots of the hair in the skin. A layer on the scalp carries follicles
// and very short hair as a density: how much of the skin they cover. It makes
// a fade a gradient, softens the hairline and darkens the skin a parting shows.
// It shares the vertices of the body, so it follows every pose and expression.
import {
  BufferAttribute, BufferGeometry, Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, MathUtils, MeshStandardMaterial,
  RedFormat, RepeatWrapping, SkinnedMesh, Vector3,
} from 'three';
import { contract } from '../contract.mjs';
import { fittedPositions } from '../garment.mjs';
import { generator } from '../strands.mjs';
import { meshStrands } from './strands.mjs';

const { sin, cos, sqrt, max, min, floor, ceil, abs, atan2, PI } = Math, { clamp, smoothstep } = MathUtils;

// An equal-area chart of directions around a pole behind the crown. Its rim
// lies on the face, far from any hair.
const pole = new Vector3(0, .8, -.6), forward = new Vector3(0, .6, .8), rim = .94;
function chart(d) {
  const along = d.dot(pole), r = sqrt(max(0, 1 - along) / 2), x = d.x, z = d.dot(forward), flat = Math.hypot(x, z) || 1;
  return [r * x / flat, r * z / flat];
}
function unchart(x, z, target) {
  const r = min(1, Math.hypot(x, z)), along = 1 - 2 * r * r, flat = sqrt(max(0, 1 - along * along)) / (r || 1);
  return target.copy(pole).multiplyScalar(along).addScaledVector(forward, z * flat).setX(x * flat).normalize();
}

// Short hairs seen from above: the share of the skin that has to be covered
// before a point is. Every value is equally common, so that a threshold covers
// just that share. Repeats every 14 mm.
let grain;
function follicles() {
  if (grain) return grain;
  const n = 256, random = generator(733), height = new Float32Array(n * n);
  for (let i = 0; i < 5200; i++) {
    const x = n * random(), y = n * random(), a = .5 * (random() - .5) + PI / 2, long = 4 + 5 * random(), wide = 1.1 + .5 * random(), peak = .5 + .5 * random();
    for (let v = -long; v <= long; v++) for (let u = -3; u <= 3; u++) {
      const px = floor(x + u * sin(a) + v * cos(a) + n) % n, py = floor(y - u * cos(a) + v * sin(a) + n) % n;
      height[py * n + px] = max(height[py * n + px], peak * Math.exp(-u * u / (wide * wide)) * (1 - (v / long) ** 2));
    }
  }
  const order = Array.from(height.keys()).sort((a, b) => height[b] - height[a] || a % 97 - b % 97);
  grain = new Uint8Array(n * n);
  order.forEach((k, rank) => { grain[k] = 255 * rank / order.length; });
  return grain;
}

function texture(name, data, size, repeat) {
  const map = new DataTexture(data, size, size, RedFormat);
  map.name = name;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 4;
  if (repeat) map.wrapS = map.wrapT = RepeatWrapping;
  map.needsUpdate = true;
  return map;
}

function compile(shader) {
  const { cover, grain: detail, span, stroke } = this.userData.follicles, ring = Math.round(2 * PI * .6 * span / 14);
  Object.assign(shader.uniforms, { cover: { value: cover }, follicles: { value: detail }, chartSpan: { value: span } });
  shader.vertexShader = 'attribute vec3 chart;\nvarying vec3 vChart;\n' +
    shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvChart = chart;');
  shader.fragmentShader = 'varying vec3 vChart;\nuniform sampler2D cover, follicles;\nuniform float chartSpan;\n' + shader.fragmentShader
    .replace('#include <map_fragment>', `
      float share = texture2D( cover, vChart.xy * ${(.5 / rim).toFixed(5)} + .5 ).r * saturate( vChart.z );
      // Each hair is a stroke that runs out of the whorl.
      const float ring = ${ring.toFixed(1)};
      vec2 place = vec2( atan( vChart.x, vChart.y ) * ring / ${(2 * PI).toFixed(5)}, length( vChart.xy ) * chartSpan / ${(14 * stroke).toFixed(1)} );
      vec2 dx = dFdx( place ), dy = dFdy( place );
      dx.x -= ring * floor( dx.x / ring + .5 );
      dy.x -= ring * floor( dy.x / ring + .5 );
      float rank = textureGrad( follicles, place, .5 * dx, .5 * dy ).r;
      float step = 14.0 * max( abs( dx.x ) + abs( dy.x ), .4 * ( abs( dx.y ) + abs( dy.y ) ) );
      float hairs = smoothstep( rank - .12, rank + .02, share ) * smoothstep( .0, .05, share );
      diffuseColor.a = mix( hairs * .94, share * .94, smoothstep( .14, .55, step ) );
      if ( diffuseColor.a < .004 ) discard;`);
}

// `cover(d)` is the share of the skin hidden by follicles in direction `d`, a
// unit vector in the frame of the fit. `cover.stroke` is how long the hairs
// look, 1 for a millimetre at most. Returns the hook that keeps the layer on
// the final body.
export function follicleLayer({ figure, own }, fit, { color, cover }) {
  const { origin, centre, radii } = fit, { stroke = 2.4 } = cover, d = new Vector3();
  const size = figure.quality === 'low' ? 128 : 512, data = new Uint8Array(size * size);
  let any = false;
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const x = (2 * (i + .5) / size - 1) * rim, z = (2 * (j + .5) / size - 1) * rim;
    if (x * x + z * z > rim * rim) continue;
    data[j * size + i] = 255 * clamp(cover(unchart(x, z, d)), 0, 1);
    any ||= data[j * size + i] > 0;
  }
  if (!any) return;
  const material = own(new MeshStandardMaterial({
    name: 'Human_scalp', color: new Color(color).multiplyScalar(.7), roughness: .9, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
  }));
  material.userData.follicles = {
    cover: own(texture('Scalp_cover', data, size)), grain: own(texture('Scalp_follicles', follicles(), 256, true)),
    span: 2 * (radii.x + radii.y + radii.z) / 3,
    // How much longer the hairs are than stubble, drawn as strands.
    reach: cover.reach ?? 1,
    stroke,
  };
  material.onBeforeCompile = compile;
  material.customProgramCacheKey = () => ['follicles', material.userData.follicles.span, stroke].join();
  const layers = figure.lod.map((level, lod) => {
    const body = level.find(mesh => mesh.material.name === contract.asset.materials.skin);
    const mesh = new SkinnedMesh(own(new BufferGeometry()), material);
    mesh.name = 'LOD' + lod + '_scalp';
    mesh.position.copy(body.position);
    mesh.quaternion.copy(body.quaternion);
    mesh.scale.copy(body.scale);
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.userData.contact = false;
    // The blend of hair and skin at a vertex, for tools that can't run the shader.
    mesh.userData.colorAt = i => {
      const { chart } = mesh.geometry.attributes, texel = value => clamp(floor((value / rim + 1) / 2 * size), 0, size - 1);
      const share = .94 / 255 * data[texel(chart.getY(i)) * size + texel(chart.getX(i))] * max(0, chart.getZ(i));
      return new Color().copy(body.userData.colorAt?.(i) ?? body.material.color).lerp(material.color, share);
    };
    mesh.userData.film = { strands: human => meshStrands(mesh, { human }) };
    body.parent.add(mesh);
    mesh.bind(body.skeleton, body.bindMatrix);
    level.push(mesh);
    return { body, mesh };
  });
  // The body may still be subdivided or tucked after this style is on.
  function follow() {
    for (const layer of layers) {
      const { body, mesh } = layer, source = body.geometry;
      if (layer.source === source && layer.index === source.index) continue;
      Object.assign(layer, { source, index: source.index });
      const { position, normal, skinIndex, skinWeight } = source.attributes, points = fittedPositions(body);
      const at = new Float32Array(3 * position.count), p = new Vector3(), index = [];
      for (let i = 0; i < position.count; i++) {
        p.fromArray(points, 3 * i).sub(origin).multiplyScalar(1000).sub(centre).divide(radii);
        const reach = p.length();
        if (!(reach < 1.6)) continue;
        const [x, z] = chart(p.divideScalar(reach));
        // An ear stands off the head. Nothing grows on it.
        at.set([x, z, 1 - smoothstep(reach, 1.04, 1.1) * (1 - smoothstep(p.y, .25, .4))], 3 * i);
      }
      const { array } = source.index;
      const covered = i => at[3 * i + 2] > 0;
      const shown = i => {
        const a = clamp(floor((at[3 * i] / rim + 1) / 2 * size), 1, size - 2), b = clamp(floor((at[3 * i + 1] / rim + 1) / 2 * size), 1, size - 2);
        const near = ceil(size / 40);
        for (let u = -near; u <= near; u += near) for (let v = -near; v <= near; v += near) {
          if (data[clamp(b + v, 0, size - 1) * size + clamp(a + u, 0, size - 1)]) return true;
        }
        return false;
      };
      for (let k = 0; k < array.length; k += 3) {
        const face = [array[k], array[k + 1], array[k + 2]];
        if (face.some(covered) && face.some(shown)) index.push(...face);
      }
      const g = mesh.geometry;
      g.dispose();
      Object.assign(g.attributes, { position, normal, skinIndex, skinWeight, chart: new BufferAttribute(at, 3) });
      g.setIndex(index);
      g.morphAttributes = source.morphAttributes.position ? { position: source.morphAttributes.position } : {};
      g.morphTargetsRelative = source.morphTargetsRelative;
      mesh.morphTargetInfluences = body.morphTargetInfluences;
      mesh.morphTargetDictionary = body.morphTargetDictionary;
    }
  }
  follow();
  return {
    afterPose: follow,
    dispose() {
      // The body owns the buffers this layer shares.
      for (const { mesh } of layers) {
        for (const name of Object.keys(mesh.geometry.attributes)) if (name !== 'chart') delete mesh.geometry.attributes[name];
        mesh.geometry.morphAttributes = {};
        mesh.removeFromParent();
      }
    },
  };
}

// How far a direction lies inside a hairline, in units of the head's radius,
// measured to the nearest point of the line: beside a sideburn that is
// sideways. Negative outside.
const lines = new WeakMap();
export function insideDistance(outline) {
  if (lines.has(outline)) return lines.get(outline);
  const n = 480, rows = 140, step = 2 * PI / n, height = Float32Array.from({ length: n + 1 }, (_, i) => outline(i * step - PI));
  const at = i => height[((i % n) + n) % n], known = new Float32Array((n + 1) * (rows + 1)).fill(NaN);
  function node(i, j) {
    const id = i * (rows + 1) + j;
    if (known[id] === known[id]) return known[id];
    const y = 2 * j / rows - 1, arc = step * sqrt(1 - y * y), inset = y - at(i);
    let near = inset * inset;
    if (inset > 0) for (let k = 1; k < n / 2 && k * k * arc * arc < near; k++) {
      const a = max(0, y - at(i + k)), b = max(0, y - at(i - k)), side = k * k * arc * arc;
      near = min(near, side + a * a, side + b * b);
    }
    return known[id] = inset > 0 ? sqrt(near) : inset;
  }
  const inside = d => {
    const x = (atan2(d.x, d.z) + PI) / step, y = (clamp(d.y, -1, 1) + 1) * rows / 2, i = min(n - 1, floor(x)), j = min(rows - 1, floor(y)), u = x - i, v = y - j;
    return (1 - v) * ((1 - u) * node(i, j) + u * node(i + 1, j)) + v * ((1 - u) * node(i, j + 1) + u * node(i + 1, j + 1));
  };
  lines.set(outline, inside);
  return inside;
}

// The usual hairline: `outline(angle)` is its elevation around the head. The
// skin darkens over the first centimetre and stays a little open under hair.
export const hairlineCover = (outline, { depth = .8, soft = .085, seed = 5 } = {}) => {
  const random = generator(seed), phase = [0, 0, 0].map(() => 2 * PI * random()), inside = insideDistance(outline);
  return d => {
    const a = atan2(d.x, d.z), inset = inside(d);
    if (inset < -.1) return 0;
    const ragged = .012 * sin(23 * a + phase[0]) + .009 * sin(47 * a + phase[1]) + .006 * sin(101 * a + phase[2]);
    return depth * smoothstep(inset + ragged, -.03, soft) ** 1.3 * (1 - .15 * abs(ragged) / .027);
  };
};
