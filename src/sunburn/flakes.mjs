// The loose edge of dead skin round each hole: a thin strip that is fast on the skin
// outside, rises and curls back over it, in places as a wide, crumpled sheet. It hangs on
// the joints and expressions of the triangle below it.
import { BufferAttribute, BufferGeometry, DoubleSide, MeshStandardMaterial, SkinnedMesh, Vector3 } from 'three';
import { SIDES } from '../body-fat/hips.mjs';
import { chestLoads } from '../chest-loads.mjs';
import { skinBlender } from '../garment.mjs';
import { smooth } from '../skin/chart.mjs';
import { noise } from '../skin/noise.mjs';
import { inside, looseAt, radiusAt } from './peeling.mjs';
import { plainFill } from '../shared/fill-light.mjs';
import { edit } from '../shared/shader-edit.mjs';

const { abs, ceil, cos, exp, floor, max, min, PI, round, sin } = Math, TURN = 2 * PI;

// A sheet is a few cells thick: skin shows through it, folds in it are whiter, and it ends in a torn line.
const crumpled = `
varying vec3 vSheet;
float sheetHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float sheetNoise(vec2 p) {
  vec2 i = floor(p), t = fract(p); t *= t * (3.0 - 2.0 * t);
  return mix(mix(sheetHash(i), sheetHash(i + vec2(1.0, 0.0)), t.x), mix(sheetHash(i + vec2(0.0, 1.0)), sheetHash(i + 1.0), t.x), t.y);
}
`;
const crumple = `
{
  // Millimetres along the hole and out from its edge.
  float sharp = 1.0 - smoothstep(0.15, 0.7, max(fwidth(vSheet.x), fwidth(vSheet.y)));
  float bend = sheetNoise(vSheet.xy * vec2(1.1, 0.8)), fold = 1.0 - abs(2.0 * sheetNoise(mat2(0.8, 0.6, -0.6, 0.8) * vSheet.xy * vec2(1.7, 1.0) + 3.4 * bend) - 1.0), tear = sheetNoise(vSheet.xy * vec2(0.9, 0.5) + 3.0) * 0.65 + sheetNoise(vSheet.xy * vec2(3.1, 2.7) + 9.0) * 0.35;
  fold = mix(0.5, fold * fold, sharp);
  diffuseColor.rgb *= 0.89 + 0.15 * fold;
  diffuseColor.a *= (0.46 + 0.34 * fold + 0.2 * smoothstep(0.7, 1.0, vSheet.z)) * (1.0 - smoothstep(-0.06, 0.06, vSheet.z - 0.5 - 0.7 * mix(0.75, tear, sharp)));
}
`;

// The triangles near each place, in cells of two centimetres.
function cells({ points, index }) {
  const grid = new Map(), size = .02, id = (x, y, z) => x + 1000 * y + 1e6 * z;
  for (let f = 0; f < index.count; f += 3) {
    const c = [0, 1, 2].map(k => [0, 1, 2].map(j => points[3 * index.getX(f + j) + k])), low = c.map(q => floor(min(...q) / size)), high = c.map(q => floor(max(...q) / size));
    for (let x = low[0]; x <= high[0]; x++) for (let y = low[1]; y <= high[1]; y++) for (let z = low[2]; z <= high[2]; z++) {
      const key = id(x, y, z);
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(f);
    }
  }
  return (at, reach) => {
    const found = new Set(), low = [at.x, at.y, at.z].map(q => floor((q - reach) / size)), high = [at.x, at.y, at.z].map(q => floor((q + reach) / size));
    for (let x = low[0]; x <= high[0]; x++) for (let y = low[1]; y <= high[1]; y++) for (let z = low[2]; z <= high[2]; z++) for (const f of grid.get(id(x, y, z)) ?? []) found.add(f);
    return found;
  };
}

/** The shapes that a pose gives the skin below the head: the chest as it gives way, and the seat as the hips bend. */
export const bodyShapes = [...chestLoads, ...Object.values(SIDES)];

/** The holes that are large and loose enough for strips, each with its number. */
export const rimsOf = holes => holes.filter(({ radius, loose }) => radius > .7 && loose > .05).map((hole, number) => ({ ...hole, number }));

// What keeps strips on the skin besides the joints. It holds only numbers, so that nothing
// else of the making of the strips stays in memory.
function bond(mesh, body, used, anchors) {
  // The strip is made of columns, each fast on one place of a triangle.
  const starts = [], corners = [], shares = [], total = anchors.length;
  anchors.forEach((from, i) => {
    if (from === anchors[i - 1]) return;
    starts.push(i);
    for (let k = 0; k < 3; k++) {
      corners.push(from[k][0]);
      shares.push(from[k][1]);
    }
  });
  const first = Int32Array.from([...starts, total]), at = Int32Array.from(corners), part = Float32Array.from(shares), loads = new Map();
  // The chest gets its shapes when it first gives way, maybe after these strips. All of them move few of the places.
  function shaped(name) {
    const goal = body.geometry.morphAttributes.position[body.morphTargetDictionary[name]];
    if (loads.get(name)?.goal !== goal) {
      const columns = [], moves = [];
      for (let c = 0; c + 1 < first.length; c++) {
        const d = [0, 1, 2].map(x => [0, 1, 2].reduce((sum, k) => sum + part[3 * c + k] * goal.getComponent(at[3 * c + k], x), 0));
        if (d.every(x => abs(x) < 2e-5)) continue;
        columns.push(c);
        moves.push(...d);
      }
      loads.set(name, { goal, columns: Int32Array.from(columns), moves: Float32Array.from(moves) });
    }
    return loads.get(name);
  }
  let hung = '', still;
  return {
    /** Take the expression of the body. */
    follow() { used.forEach((m, i) => { mesh.morphTargetInfluences[i] = body.morphTargetInfluences[m]; }); },
    /** Go where the weight of the chest and a seat take the skin. */
    hang() {
      const now = bodyShapes.map(name => [name, body.morphTargetInfluences[body.morphTargetDictionary?.[name]] || 0]).filter(([, share]) => share), state = now.join();
      if (state === hung) return;
      hung = state;
      const { position } = mesh.geometry.attributes, { array } = position;
      still ??= array.slice();
      array.set(still);
      for (const [name, share] of now) {
        const { columns, moves } = shaped(name);
        columns.forEach((c, n) => {
          for (let i = 3 * first[c]; i < 3 * first[c + 1]; i++) array[i] += share * moves[3 * n + i % 3];
        });
      }
      position.needsUpdate = true;
    },
  };
}

/**
 * The strips of these rims as one mesh, or null without any.
 * `step` is the width of a column in millimetres, `moving` lists the morph targets that
 * may change with a pose, and `open(i)` is below zero where clothes lay on vertex i.
 */
export function flakes(body, surface, rims, { step = .7, rows = 6, color, open, moving, seed }) {
  const { points, normals, index } = surface, find = cells(surface);
  const near = new Map(), key = v => floor(v / .04);
  for (const hole of rims) {
    const id = [hole.at.x, hole.at.y, hole.at.z].map(key).join();
    near.set(id, [...near.get(id) ?? [], hole]);
  }
  const beside = ({ at }) => {
    const [x, y, z] = [at.x, at.y, at.z].map(key), out = [];
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) out.push(...near.get([x + i, y + j, z + k].join()) ?? []);
    return out;
  };
  const position = [], normal = [], tint = [], sheets = [], anchors = [], faces = [], p = new Vector3(), n = new Vector3(), way = new Vector3(), q = new Vector3(), corner = [new Vector3(), new Vector3(), new Vector3()];
  rims.forEach(hole => {
    const { number } = hole;
    const others = beside(hole).filter(other => other !== hole), list = [...find(hole.at, .0016 * hole.radius + .004)].map(f => {
      const t = [0, 1, 2].map(k => index.getX(f + k)), flat = t.map(i => {
        p.fromArray(points, 3 * i).sub(hole.at).multiplyScalar(1000);
        return [p.dot(hole.x), p.dot(hole.y), p.dot(hole.n)];
      });
      const [a, b, c] = flat, area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      return { t, flat, area };
    }).filter(({ area }) => area > 1e-6);
    const under = (u, v) => {
      let best = null, off = 5 + .5 * hole.radius;
      for (const { t, flat: [a, b, c], area } of list) {
        const s = ((u - a[0]) * (c[1] - a[1]) - (v - a[1]) * (c[0] - a[0])) / area, w = ((b[0] - a[0]) * (v - a[1]) - (b[1] - a[1]) * (u - a[0])) / area;
        if (s < 0 || w < 0 || s + w > 1) continue;
        const h = abs(a[2] + s * (b[2] - a[2]) + w * (c[2] - a[2]));
        if (h < off) [off, best] = [h, [[t[0], 1 - s - w], [t[1], s], [t[2], w]]];
      }
      return best;
    };
    const deep = hole.radius > 3.5 ? rows : 3, count = max(18, ceil(TURN * hole.radius / step)), sheet = hole.kind === 'large' ? min(1, hole.radius / 8) : .25 * hole.radius / 4;
    let last = null;
    for (let i = 0; i <= count; i++) {
      const angle = TURN * (i % count) / count, along = angle * hole.radius, loose = looseAt(hole, angle), u0 = cos(angle), v0 = sin(angle);
      let from = null;
      if (loose > .04) {
        const r = hole.radius * radiusAt(hole.table, angle) + .25;
        from = under(r * u0, r * v0);
        if (from && from.reduce((sum, [k, share]) => sum + share * open(k), 0) < 1) from = null;
        if (from) {
          p.set(0, 0, 0);
          n.set(0, 0, 0);
          for (const [k, share] of from) {
            p.addScaledVector(q.fromArray(points, 3 * k), share);
            n.addScaledVector(q.fromArray(normals, 3 * k), share);
          }
          n.normalize();
          const at = p.toArray();
          // Where two holes have met there is no skin left to stand up.
          if (others.some(other => inside(other, at) > .15)) from = null;
        }
      }
      if (!from) {
        last = null;
        continue;
      }
      // The way to the middle of the hole, along the skin.
      way.copy(hole.x).multiplyScalar(-u0).addScaledVector(hole.y, -v0);
      way.addScaledVector(n, -way.dot(n)).normalize();
      const own = seed + 17 * number, wide = smooth(.12, .62, noise(along / 5.5, 0, own) + .35 * hole.lip), torn = 1 + .3 * noise(along / 1.3, 3, own) + .4 * noise(along / 3.1, 5, own);
      const long = loose * max(.3, torn) * (.42 + .35 * sheet + 5 * sheet * wide), curl = min(174, 84 + 50 * noise(along / 4, 9, own) + 90 * wide) * PI / 180, bend = .28 + .16 * long;
      const start = position.length / 3;
      let x = 0, h = .02, before = 0;
      for (let row = 0; row < deep; row++) {
        const s = long * (row / (deep - 1)) ** 1.25;
        const turn = max(.15, curl * (1 - exp(-s / bend)) + .3 * wide * noise(along / 2.1, s / 1.7, own + 5)), d = s - before;
        before = s;
        x += d * cos(turn);
        h = min(.45 + .1 * long, max(.03, h + d * sin(turn)));
        const lift = h + .04 + .12 * wide * row / deep * (1 + noise(along / 1.4, s / 1.2, own + 8));
        q.copy(p).addScaledVector(way, .001 * x).addScaledVector(n, .001 * lift);
        position.push(q.x, q.y, q.z);
        normal.push(n.x, n.y, n.z);
        const end = row / (deep - 1);
        tint.push(1, 1 - .02 * end, 1 - .05 * end, min(1, loose * 1.6) * (row ? 1 : .45) * smooth(.2, 3.2, hole.radius) ** .5);
        sheets.push(along + 40 * (number % 97), s, end);
        anchors.push(from);
      }
      if (last !== null) for (let row = 0; row + 1 < deep; row++) {
        const a = last + row, b = start + row;
        faces.push(a, b, a + 1, b, b + 1, a + 1);
      }
      last = start;
    }
  });
  if (!faces.length) return null;
  const { attributes, morphAttributes, morphTargetsRelative } = body.geometry, bound = attributes.position, blend = skinBlender(attributes), total = anchors.length;
  const geometry = new BufferGeometry(), joints = new Uint16Array(4 * total), weights = new Float32Array(4 * total);
  let held;
  anchors.forEach((from, i) => {
    if (from !== anchors[i - 1]) held = blend(from);
    held.forEach(([joint, weight], j) => {
      joints[4 * i + j] = joint;
      weights[4 * i + j] = weight;
    });
  });
  geometry.setIndex(faces);
  geometry.setAttribute('position', new BufferAttribute(Float32Array.from(position), 3));
  geometry.setAttribute('color', new BufferAttribute(Uint8Array.from(tint, x => round(255 * max(0, min(1, x)))), 4, true));
  geometry.setAttribute('sheet', new BufferAttribute(Float32Array.from(sheets), 3));
  geometry.setAttribute('skinIndex', new BufferAttribute(joints, 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(weights, 4));
  // Light enters a sheet a few cells thick from both sides, so it is lit much like the skin below.
  geometry.computeVertexNormals();
  const own = geometry.attributes.normal;
  for (let i = 0; i < total; i++) {
    n.fromArray(normal, 3 * i);
    p.fromBufferAttribute(own, i);
    p.multiplyScalar(p.dot(n) < 0 ? -.3 : .3).addScaledVector(n, .7).normalize();
    own.setXYZ(i, p.x, p.y, p.z);
  }
  // Only the expressions that move one of these places.
  const used = [], targets = [];
  for (const [name, m] of Object.entries(body.morphTargetDictionary ?? {})) {
    if (!moving.has(name) || !morphAttributes.position?.[m]) continue;
    const goal = morphAttributes.position[m], move = new Float32Array(3 * total);
    let most = 0, from, d = [0, 0, 0];
    for (let i = 0; i < total; i++) {
      if (anchors[i] !== from) {
        from = anchors[i];
        d = [0, 1, 2].map(c => from.reduce((sum, [k, share]) => sum + share * (goal.getComponent(k, c) - (morphTargetsRelative ? 0 : bound.getComponent(k, c))), 0));
        most = max(most, abs(d[0]), abs(d[1]), abs(d[2]));
      }
      move.set(d, 3 * i);
    }
    if (most < 5e-5) continue;
    used.push(m);
    targets.push(new BufferAttribute(move, 3));
  }
  if (used.length) geometry.morphAttributes.position = targets;
  geometry.morphTargetsRelative = true;
  const material = new MeshStandardMaterial({ name: 'Skin_flakes', color, vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true, roughness: .55 });
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute vec3 sheet; varying vec3 vSheet;\n' + edit('peeling skin', shader.vertexShader).replace('#include <begin_vertex>', 'vSheet = sheet;\n#include <begin_vertex>');
    shader.fragmentShader = crumpled + edit('peeling skin', plainFill(shader.fragmentShader)).replace('#include <color_fragment>', '#include <color_fragment>\n' + crumple).replace('#include <normal_fragment_maps>', 'normal = normalize(vNormal);\n#include <normal_fragment_maps>');
  };
  material.customProgramCacheKey = () => 'flakes';
  const mesh = new SkinnedMesh(geometry, material);
  mesh.name = body.name.slice(0, 4) + '_flakes';
  mesh.morphTargetInfluences = used.map(() => 0);
  mesh.morphTargetDictionary = {};
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.position.copy(body.position);
  mesh.quaternion.copy(body.quaternion);
  mesh.scale.copy(body.scale);
  mesh.bind(body.skeleton, body.bindMatrix);
  return { mesh, ...bond(mesh, body, used, anchors) };
}
