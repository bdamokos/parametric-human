// The roots of the hair in the skin. A layer on the scalp carries follicles
// and very short hair as a density: how much of the skin they cover. It makes
// a fade a gradient, softens the hairline and darkens the skin a parting shows.
// It lies on the triangles of the body, so it follows every pose and expression.
import {
  BufferAttribute, BufferGeometry, Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, MathUtils, MeshStandardMaterial,
  RedFormat, RepeatWrapping, RGBAFormat, SkinnedMesh, Vector2, Vector3,
} from 'three';
import { contract } from '../contract.mjs';
import { fittedPositions } from '../garment.mjs';
import { glance } from '../geometry.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { generator } from '../strands.mjs';
import { WHITE } from './ageing.mjs';
import { lightness } from './shading.mjs';
import { meshStrands } from './strands.mjs';
import { edit } from '../shared/shader-edit.mjs';

const { sin, cos, sqrt, max, min, floor, ceil, abs, atan2, PI } = Math, { clamp, smoothstep } = MathUtils;

// The layer lies a hair's breadth off the skin, in metres. Renderers without a
// depth offset would otherwise find two surfaces in one place.
const CLEAR = .00015;

// An equal-area chart of directions around a pole behind the crown. Its rim
// lies on the face, far from any hair.
const pole = new Vector3(0, .8, -.6), forward = new Vector3(0, .6, .8);
export const rim = .94;
function chart(d) {
  const along = d.dot(pole), r = sqrt(max(0, 1 - along) / 2), x = d.x, z = d.dot(forward), flat = Math.hypot(x, z) || 1;
  return [r * x / flat, r * z / flat];
}
export function unchart(x, z, target) {
  const r = min(1, Math.hypot(x, z)), along = 1 - 2 * r * r, flat = sqrt(max(0, 1 - along * along)) / (r || 1);
  return target.copy(pole).multiplyScalar(along).addScaledVector(forward, z * flat).setX(x * flat).normalize();
}

// Short hairs seen from above: the share of the skin that has to be covered
// before a point is. Every value is equally common, so that a threshold covers
// just that share. Repeats every 14 mm.
let grain;
function* follicles() {
  if (grain) return grain;
  const n = 256, random = generator(733), height = new Float32Array(n * n);
  for (let i = 0; i < 5200; i++) {
    if (i % 1300 === 0) yield;
    const x = n * random(), y = n * random(), a = .5 * (random() - .5) + PI / 2, long = 4 + 5 * random(), wide = 1.1 + .5 * random(), peak = .5 + .5 * random();
    for (let v = -long; v <= long; v++) for (let u = -3; u <= 3; u++) {
      const px = floor(x + u * sin(a) + v * cos(a) + n) % n, py = floor(y - u * cos(a) + v * sin(a) + n) % n;
      height[py * n + px] = max(height[py * n + px], peak * Math.exp(-u * u / (wide * wide)) * (1 - (v / long) ** 2));
    }
  }
  yield;
  const order = Array.from(height.keys()).sort((a, b) => height[b] - height[a] || a % 97 - b % 97);
  const ranks = new Uint8Array(n * n);
  order.forEach((k, rank) => { ranks[k] = 255 * rank / order.length; });
  return grain = ranks;
}

function texture(name, data, size, repeat) {
  const map = new DataTexture(data, size, size, repeat ? RedFormat : RGBAFormat);
  map.name = name;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 4;
  if (repeat) map.wrapS = map.wrapT = RepeatWrapping;
  map.needsUpdate = true;
  return map;
}

// Each hair is a stroke that runs out of the whorl in a slight spiral. `way` is
// one of 16 directions round it, `dx` and `dy` the derivatives of the chart.
// `far`: From further off the hairs run together, first into small tufts. A hair is a tenth of a millimetre wide, so wider pixels blur its edge as
// well.
// `return`: Where they hide the skin, they still differ in how much light they get.
const strokes = `
uniform sampler2D follicles;
uniform vec2 patches;
vec2 strokesOf( float way, float share, vec2 chart, vec2 dx, vec2 dy ) {
  float angle = .3927 * way + .25;
  mat2 turn = mat2( cos( angle ), sin( angle ), - sin( angle ), cos( angle ) );
  vec2 place = turn * chart * patches + .37 * mod( way, 16.0 );
  dx = turn * dx * patches;
  dy = turn * dy * patches;
  float rank = textureGrad( follicles, place, .5 * dx, .5 * dy ).r;
  float step = 14.0 * max( length( vec2( dx.x, dy.x ) ), .4 * length( vec2( dx.y, dy.y ) ) );
  float far = smoothstep( .08, .30, step ), soft = mix( .07, .6, far );
  float hairs = smoothstep( rank - soft - .05, rank + soft - .05, share ) * smoothstep( .0, .05, share );
  float tufts = ( .5 - textureGrad( follicles, .25 * place, .125 * dx, .125 * dy ).r ) * ( 1.0 - smoothstep( .8, 2.4, step ) );
  return vec2( mix( hairs, share + 1.5 * tufts * share * ( 1.0 - share ), far ), mix( .5 - rank, tufts, .3 + .7 * far ) );
}
`;

function compile(shader) {
  const { grain: detail, span, stroke } = this.userData.follicles;
  Object.assign(shader.uniforms, { follicles: { value: detail }, patches: { value: new Vector2(span / 14, span / 14 / stroke) } });
  // `ways`: Between two directions some tufts run one way and some the other.
  shader.fragmentShader = strokes + edit('the scalp', shader.fragmentShader)
    .replace('#include <color_fragment>', '')
    .replace('#include <map_fragment>', `
      vec4 roots = texture2D( map, vMapUv );
      float share = roots.a * vColor.a;
      diffuseColor.rgb *= roots.rgb;
      vec2 chart = ( vMapUv * 2.0 - 1.0 ) * ${rim.toFixed(2)}, dx = dFdx( chart ), dy = dFdy( chart );
      float ways = atan( chart.x, chart.y ) / .3927, way = floor( ways );
      float tuft = textureGrad( follicles, .31 * chart * patches, .31 * dx * patches, .31 * dy * patches ).r;
      float next = smoothstep( tuft - .06, tuft + .06, smoothstep( .05, .95, ways - way ) );
      vec2 drawn = mix( strokesOf( way, share, chart, dx, dy ), strokesOf( way + 1.0, share, chart, dx, dy ), next );
      diffuseColor.a = .94 * drawn.x;
      diffuseColor.rgb *= 1.0 + .9 * drawn.y * share;
      if ( diffuseColor.a < .004 ) discard;`);
}

// The share of the skin that is covered at vertex `i` of a layer. Or give the
// three corners of a face and their weights for a point between them.
export function coverAt({ geometry: { attributes: { uv, color } }, material }, ...corners) {
  const { data, width } = material.userData.follicles.cover.image, shares = corners.length > 1 ? corners.splice(corners.length / 2) : [1];
  const blend = get => corners.reduce((sum, i, k) => sum + shares[k] * get(i), 0), texel = value => clamp(floor(value * width), 0, width - 1);
  return data[4 * (texel(blend(i => uv.getY(i))) * width + texel(blend(i => uv.getX(i)))) + 3] / 255 * blend(i => color.getW(i));
}

// The part of the colour of the hairs that the picture holds, at vertex `i` of a layer.
function toneAt({ geometry: { attributes: { uv } }, material }, i) {
  const { data, width } = material.userData.follicles.cover.image, texel = value => clamp(floor(value * width), 0, width - 1), at = 4 * (texel(uv.getY(i)) * width + texel(uv.getX(i)));
  return new Color(data[at] / 255, data[at + 1] / 255, data[at + 2] / 255);
}

// `cover(d)` is the share of the skin hidden by follicles in direction `d`, a
// unit vector in the frame of the fit. `cover.stroke` is how long the hairs
// look, 1 for a millimetre at most, and `cover.warm` how much of the skin they
// take on. `pale(d)` is the share of them that are white. Returns the hook that
// keeps the layer on the final body.
export function* follicleLayer({ figure, own }, fit, { color, cover, pale }) {
  const { origin, centre, radii, offset } = fit, { stroke = 2.4, warm = .4 } = cover, d = new Vector3(), out = new Vector3();
  const size = figure.detail.hair === 'solid' ? 128 : 512, data = new Uint8Array(4 * size * size).fill(255);
  let any = false;
  for (let j = 0; j < size; j++) {
    if (j % 16 === 0) yield;
    for (let i = 0; i < size; i++) {
    const x = (2 * (i + .5) / size - 1) * rim, z = (2 * (j + .5) / size - 1) * rim, at = 4 * (j * size + i) + 3;
    data[at] = x * x + z * z > rim * rim ? 0 : 255 * clamp(cover(unchart(x, z, d)), 0, 1);
    any ||= data[at] > 0;
    }
  }
  if (!any) return;
  // Seen through skin, even black hair is a little warm. Fair roots stay fair.
  const hair = new Color(color), fair = lightness(hair);
  const tint = hair.multiplyScalar((cover.alone ? .5 : .7) + .6 * fair).lerp(new Color(.045, .024, .014), warm * (1 - fair));
  // The picture can only darken. Where some hairs are white, the others take their colour from it.
  if (pale) {
    const light = ['r', 'g', 'b'].map(c => max(tint[c], .8 * WHITE[c])), dark = ['r', 'g', 'b'].map((c, k) => tint[c] / light[k]);
    for (let k = 0; k < size * size; k++) {
      if (k % (16 * size) === 0) yield;
      if (!data[4 * k + 3]) continue;
      const share = pale(unchart((2 * (k % size + .5) / size - 1) * rim, (2 * (floor(k / size) + .5) / size - 1) * rim, d));
      for (let c = 0; c < 3; c++) data[4 * k + c] = 255 * MathUtils.lerp(dark[c], 1, share);
    }
    tint.setRGB(...light);
  }
  // Any renderer can draw the layer from this map. The shader above only breaks
  // it up into hairs.
  const map = own(texture('Scalp_cover', data, size));
  const material = own(new MeshStandardMaterial({
    name: 'Human_scalp', color: tint, map, vertexColors: true, roughness: 1, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
  }));
  yield;
  material.userData.follicles = {
    cover: map, grain: own(texture('Scalp_follicles', yield* follicles(), 256, true)),
    span: 2 * (radii.x + radii.y + radii.z) / 3,
    // How much longer the hairs are than stubble, drawn as strands.
    reach: cover.reach ?? 1,
    // Whether they show below the strands of the cut.
    alone: cover.alone,
    stroke,
  };
  material.onBeforeCompile = compile;
  material.customProgramCacheKey = () => 'follicles';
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
      const share = .94 * coverAt(mesh, i);
      return new Color().copy(body.userData.colorAt?.(mesh.geometry.userData.under[i]) ?? body.material.color).lerp(material.color.clone().multiply(toneAt(mesh, i)), share);
    };
    mesh.userData.film = { strands: human => meshStrands(mesh, { human }) };
    body.parent.add(mesh);
    mesh.bind(body.skeleton, body.bindMatrix);
    level.push(mesh);
    return { body, mesh };
  });
  // Lips, lids and hands move points of the same skin in every frame, hardly
  // ever one under hair.
  function lift({ mesh }, { array }, normal) {
    const { attributes: { position }, userData: { under } } = mesh.geometry, own = position.array;
    let moved = false;
    for (let k = 0; k < own.length; k++) {
      const i = 3 * under[floor(k / 3)] + k % 3, before = own[k];
      own[k] = array[i] + CLEAR * normal.array[i];
      if (own[k] !== before) moved = true;
    }
    if (moved) position.needsUpdate = true;
  }
  // The body may still be subdivided or tucked after this style is on.
  function* follow() {
    for (const layer of layers) {
      const { body, mesh } = layer, source = body.geometry, { version } = source.attributes.position;
      if (layer.source === source && layer.index === source.index) {
        if (layer.version !== version) lift(layer, source.attributes.position, source.attributes.normal);
        layer.version = version;
        continue;
      }
      Object.assign(layer, { source, index: source.index, version });
      const { position, normal, skinIndex, skinWeight } = source.attributes, points = fittedPositions(body);
      const at = new Float32Array(2 * position.count), grows = new Uint8Array(4 * position.count).fill(255), p = new Vector3(), index = [];
      for (let i = 0; i < position.count; i++) {
        p.fromArray(points, 3 * i).sub(origin).multiplyScalar(1000).sub(centre).divide(radii);
        const reach = p.length();
        grows[4 * i + 3] = 0;
        if (!(reach < 1.6)) continue;
        const [x, z] = chart(p.divideScalar(reach)), envelope = offset(out.copy(p).multiply(radii), 0).sub(centre).divide(radii).length();
        at.set([(x / rim + 1) / 2, (z / rim + 1) / 2], 2 * i);
        // An ear stands off the head, and its rim faces up where it leaves it.
        // Nothing grows on it.
        const beside = smoothstep(abs(p.x), .7, .85) * (1 - smoothstep(p.y, .25, .4)), facing = out.fromBufferAttribute(normal, i).dot(p);
        grows[4 * i + 3] = 255 * (1 - smoothstep(reach / envelope, 1.04 - .03 * beside, 1.1 - .05 * beside) * (1 - smoothstep(p.y, .25, .4))) * (1 - beside * (1 - smoothstep(facing, .8, .95)));
      }
      yield;
      const raised = new Float32Array(3 * position.count);
      for (let i = 0; i < raised.length; i++) raised[i] = position.array[i] + CLEAR * normal.array[i];
      const { array } = source.index;
      const covered = i => grows[4 * i + 3] > 0;
      const shown = i => {
        const a = clamp(floor(at[2 * i] * size), 1, size - 2), b = clamp(floor(at[2 * i + 1] * size), 1, size - 2);
        const near = ceil(size / 40);
        for (let u = -near; u <= near; u += near) for (let v = -near; v <= near; v += near) {
          if (data[4 * (clamp(b + v, 0, size - 1) * size + clamp(a + u, 0, size - 1)) + 3]) return true;
        }
        return false;
      };
      for (let k = 0; k < array.length; k += 3) {
        const face = [array[k], array[k + 1], array[k + 2]];
        if (face.some(covered) && face.some(shown)) index.push(...face);
      }
      yield;
      // Its own copy of the skin under the hair, a tenth of the body, and the
      // body's vertex under each of its own. Targets that move none of it share
      // one row of zeros.
      const from = Uint32Array.from(new Set(index)).sort(), id = new Map(Array.from(from, (v, i) => [v, i]));
      const pick = ({ array, itemSize, normalized }) => {
        const values = new array.constructor(itemSize * from.length);
        for (let i = 0; i < values.length; i++) values[i] = array[itemSize * from[floor(i / itemSize)] + i % itemSize];
        return new BufferAttribute(values, itemSize, normalized);
      };
      const g = mesh.geometry, still = new BufferAttribute(new Float32Array(3 * from.length), 3);
      g.dispose();
      const all = { position: new BufferAttribute(raised, 3), normal, skinIndex, skinWeight, uv: new BufferAttribute(at, 2), color: new BufferAttribute(grows, 4, true) };
      for (const [name, attribute] of Object.entries(all)) g.setAttribute(name, pick(attribute));
      g.setIndex(index.map(v => id.get(v)));
      g.userData.under = from;
      g.morphAttributes = {};
      if (source.morphAttributes.position) g.morphAttributes.position = source.morphAttributes.position.map(target => {
        const moved = pick(glance(target));
        return moved.array.some(Boolean) ? moved : still;
      });
      g.morphTargetsRelative = source.morphTargetsRelative;
      mesh.morphTargetInfluences = body.morphTargetInfluences;
      mesh.morphTargetDictionary = body.morphTargetDictionary;
    }
  }
  yield* follow();
  return {
    ready: follow,
    afterPose: follow,
    dispose() {
      for (const { mesh } of layers) mesh.removeFromParent();
    },
  };
}

// How far a direction lies inside a hairline, in units of the head's radius,
// measured to the nearest point of the line: beside a sideburn that is
// sideways. Negative outside. A line that is a single height at every angle
// cannot run back under itself. What juts out over it, such as the point of the
// temple, comes as `outline.beyond`, a distance of its own, and runs into the
// line over `outline.blend`.
const lines = new WeakMap();
export function insideDistance(line) {
  const outline = line.current?.() ?? line;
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
  const across = d => {
    const x = (atan2(d.x, d.z) + PI) / step, y = (clamp(d.y, -1, 1) + 1) * rows / 2, i = min(n - 1, floor(x)), j = min(rows - 1, floor(y)), u = x - i, v = y - j;
    return (1 - v) * ((1 - u) * node(i, j) + u * node(i + 1, j)) + v * ((1 - u) * node(i, j + 1) + u * node(i + 1, j + 1));
  };
  const { beyond, blend = .1 } = outline, inside = beyond ? d => {
    const a = across(d), b = beyond(d);
    return max(a, b) + max(0, blend - abs(a - b)) ** 2 / (4 * blend);
  } : across;
  lines.set(outline, inside);
  return inside;
}

// The usual hairline: `outline(angle)` is its elevation around the head. The
// skin darkens over the first centimetre, or over `soft` at each direction, and
// stays a little open under hair.
export const hairlineCover = (outline, { depth = .8, soft = .085, seed = 5 } = {}) => {
  const random = generator(seed), phase = [0, 0, 0].map(() => 2 * PI * random()), inside = insideDistance(outline);
  return Object.assign(d => {
    const a = atan2(d.x, d.z), inset = inside(d);
    if (inset < -.1) return 0;
    const ragged = .012 * sin(23 * a + phase[0]) + .009 * sin(47 * a + phase[1]) + .006 * sin(101 * a + phase[2]);
    return depth * smoothstep(inset + ragged, -.03, soft.call ? soft(d) : soft) ** 1.3 * (1 - .15 * abs(ragged) / .027);
  }, { inside });
};
