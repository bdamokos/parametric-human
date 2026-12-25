// The loose edge of dead skin round each hole: a thin strip that is fast on the skin
// outside, rises and curls back over it, in places as a wide, crumpled sheet. It hangs on
// the joints and expressions of the triangle below it.
import { BufferAttribute, BufferGeometry, DoubleSide, MeshStandardMaterial, SkinnedMesh, Vector3 } from 'three';
import { skinBlender } from '../garment.mjs';
import { smooth } from '../skin/chart.mjs';
import { noise } from '../skin/noise.mjs';
import { inside, looseAt, radiusAt } from './peeling.mjs';

const { abs, ceil, cos, exp, floor, max, min, PI, round, sin } = Math, TURN = 2 * PI;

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

/**
 * The strips as one mesh, or null when none is large enough. `holes` are those of the day,
 * `step` is the width of a column in millimetres, `moving` lists the morph targets that
 * may change with a pose, and `open(p, n)` is false where clothes lay.
 */
export function flakes(body, surface, holes, { step = .7, rows = 6, color, moving, seed }) {
  const { points, normals, index } = surface, find = cells(surface), rims = holes.filter(({ radius, loose }) => radius > 1.1 && loose > .05);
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
  const position = [], normal = [], tint = [], anchors = [], faces = [], p = new Vector3(), n = new Vector3(), way = new Vector3(), q = new Vector3(), corner = [new Vector3(), new Vector3(), new Vector3()];
  rims.forEach((hole, number) => {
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
    const count = max(9, ceil(TURN * hole.radius / step)), sheet = hole.kind === 'large' ? min(1, hole.radius / 8) : .25 * hole.radius / 4;
    let last = null;
    for (let i = 0; i <= count; i++) {
      const angle = TURN * (i % count) / count, along = angle * hole.radius, loose = looseAt(hole, angle), u0 = cos(angle), v0 = sin(angle);
      let from = null;
      if (loose > .04) {
        const r = hole.radius * radiusAt(hole.table, angle) + .25;
        from = under(r * u0, r * v0);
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
      const own = seed + 17 * number, wide = smooth(.12, .62, noise(along / 5.5, 0, own) + .35 * hole.lip), torn = 1 + .5 * noise(along / .9, 3, own) + .35 * noise(along / 2.4, 5, own);
      const long = loose * max(.3, torn) * (.55 + .3 * sheet + 5.2 * sheet * wide), curl = (62 + 60 * noise(along / 4, 9, own) + 78 * wide) * PI / 180, bend = .28 + .16 * long;
      const start = position.length / 3;
      let x = 0, h = .02, before = 0;
      for (let row = 0; row < rows; row++) {
        const s = long * (row / (rows - 1)) ** 1.25;
        const turn = max(.15, curl * (1 - exp(-s / bend)) + .55 * wide * noise(along / 1.3, s / 1.1, own + 5)), d = s - before;
        before = s;
        x += d * cos(turn);
        h = max(.03, h + d * sin(turn));
        const lift = h + .05 + .16 * wide * row / rows * (1 + noise(along / .8, s / .7, own + 8));
        q.copy(p).addScaledVector(way, .001 * x).addScaledVector(n, .001 * lift);
        position.push(q.x, q.y, q.z);
        const nx = -sin(turn), nh = cos(turn);
        q.copy(way).multiplyScalar(nx).addScaledVector(n, nh).normalize();
        normal.push(q.x, q.y, q.z);
        const end = row / (rows - 1), light = .93 + .1 * noise(along / .7, s / .8, own + 2);
        tint.push(light, light * (1 - .02 * end), light * (1 - .05 * end), min(1, loose * 1.6) * (row ? .62 + .25 * end : .12));
        anchors.push(from);
      }
      if (last !== null) for (let row = 0; row + 1 < rows; row++) {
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
  geometry.setAttribute('normal', new BufferAttribute(Float32Array.from(normal), 3));
  geometry.setAttribute('color', new BufferAttribute(Uint8Array.from(tint, x => round(255 * max(0, min(1, x)))), 4, true));
  geometry.setAttribute('skinIndex', new BufferAttribute(joints, 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(weights, 4));
  geometry.computeVertexNormals();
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
  const material = new MeshStandardMaterial({ name: 'Skin_flakes', color, vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide, roughness: .62 });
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
  return { mesh, follow() { used.forEach((m, i) => { mesh.morphTargetInfluences[i] = body.morphTargetInfluences[m]; }); } };
}
