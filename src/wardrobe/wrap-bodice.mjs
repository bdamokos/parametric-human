import { Float32BufferAttribute, MathUtils, Uint16BufferAttribute, Vector3 } from 'three';
import { skinBlender } from '../garment.mjs';
import { opening } from './shirt-collars.mjs';
import { knotAngle } from './wrap-skirt.mjs';

const { abs, exp, max, min, atan2 } = Math;
const { lerp, smoothstep } = MathUtils;
const bell = d => exp(-d * d);

// Finish the bias edge on the fastening of the fitted sash.
function fastening({ geometry, inset, belt, shoulder }) {
  const pos = geometry.attributes.position, rim = [];
  for (let i = 0; i < pos.count; i++) {
    if (!inset[i] && abs(pos.getY(i) - belt) < .011 && abs(pos.getX(i)) < 1.28 * shoulder.x) {
      rim.push(new Vector3().fromBufferAttribute(pos, i));
    }
  }
  const width = max(...rim.map(p => abs(p.x)));
  const front = max(...rim.map(p => p.z)), back = min(...rim.map(p => p.z));
  const angle = p => atan2(p.x / width, (2 * p.z - front - back) / (front - back));
  rim.sort((a, b) => angle(a) - angle(b));
  const j = rim.findIndex(p => angle(p) > knotAngle), a = rim[j - 1], b = rim[j];
  return lerp(a.x, b.x, (knotAngle - angle(a)) / (angle(b) - angle(a)));
}

// Millimetres across the flat cloth, across the finished panel, stand-off
// and dye. The underside turns back beneath the face before unrolling into
// the other front. Keep the two layers joined even in a deep spine bend.
const turn = [
  [0, 0, 12, 1], [1.8, 1.6, 11, 1], [3.4, 2.5, 9, .98],
  [5.2, 2.2, 7, .91], [7, .3, 5.9, .79], [9, -1.9, 5.1, .71],
  [11, -2.7, 3.3, .67], [13, -1.2, 1.9, .72], [16, 2.4, 1.1, .86],
  [23, 10.1, .4, .99], [42, 34, 0, 1], [81, 81, 0, 1],
];

// Cut through the finished pattern at each turn of the cloth. Both sides
// of a triangle edge get exactly the same new vertex and skin influences.
function crease({ geometry, inset, belt }, distance) {
  const { position, color, uv } = geometry.attributes, skin = skinBlender(geometry.attributes);
  const points = [...position.array], dyes = [...color.array], grain = [...uv.array];
  const weights = [...geometry.attributes.skinWeight.array], joints = [...geometry.attributes.skinIndex.array];
  const indices = [], starts = [], shared = new Map(), index = geometry.index.array;
  const cuts = turn.slice(0, -2).map(([d]) => d * .001), tolerance = 1e-7;
  // Avoid a sliver where the cut already falls on a vertex, notably at
  // the bottom of the V where centre front is only nominally x = 0.
  for (const [i, x] of distance.entries()) {
    if (x < -tolerance || x > cuts.at(-1) + tolerance) continue;
    distance[i] = cuts.find(d => abs(d - x) < tolerance) ?? x;
  }
  function vertex(a, b, d) {
    // The cuts advance in order. Trace a shortened edge back to its
    // original endpoints so each blend rounds to four joints only once.
    if (distance[a] > distance[b]) [a, b] = [b, a];
    a = starts[a] ?? a;
    const key = a + '/' + b + '/' + d;
    if (shared.has(key)) return shared.get(key);
    const t = (d - distance[a]) / (distance[b] - distance[a]);
    for (const data of [points, dyes, grain]) {
      const n = data === grain ? 2 : 3;
      for (let i = 0; i < n; i++) data.push(lerp(data[n * a + i], data[n * b + i], t));
    }
    const parts = skin([[a, 1 - t], [b, t]]);
    for (let i = 0; i < 4; i++) {
      joints.push(parts[i]?.[0] ?? 0);
      weights.push(parts[i]?.[1] ?? 0);
    }
    inset.push(lerp(inset[a], inset[b], t));
    const id = distance.push(d) - 1;
    starts[id] = a;
    shared.set(key, id);
    return id;
  }
  function face(p) {
    for (let j = 2; j < p.length; j++) indices.push(p[0], p[j - 1], p[j]);
  }
  for (let k = 0; k < index.length; k += 3) {
    let ring = [index[k], index[k + 1], index[k + 2]];
    if (ring.every(i => position.getZ(i) > .012)) {
      // Fan the cuts into the existing waist corner. An extra midpoint
      // here could pull away from the unsplit skirt edge under skinning.
      const pin = ring.findIndex(i => !inset[i] && position.getY(i) < belt + .011);
      if (pin >= 0) {
        const a = ring[(pin + 1) % 3], b = ring[(pin + 2) % 3];
        const edge = inset[a] && inset[b] ? cuts.filter(d => (distance[a] - d) * (distance[b] - d) < 0) : [];
        if (distance[b] < distance[a]) edge.reverse();
        face([ring[pin], a, ...edge.map(d => vertex(a, b, d)), b]);
        continue;
      }
      const [a, b, c] = ring.map(i => distance[i]);
      const low = min(a, b, c), high = max(a, b, c);
      for (const d of cuts) {
        if (d <= low || d >= high) continue;
        const left = [], right = [];
        for (let j = 0; j < ring.length; j++) {
          const i = ring[j], next = ring[(j + 1) % ring.length];
          if (distance[i] <= d) left.push(i);
          if (distance[i] >= d) right.push(i);
          if ((distance[i] - d) * (distance[next] - d) < 0) {
            const v = vertex(i, next, d);
            left.push(v);
            right.push(v);
          }
        }
        face(left);
        ring = right;
      }
    }
    face(ring);
  }
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(grain, 2));
  geometry.setAttribute('color', new Float32BufferAttribute(dyes, 3));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
  geometry.setIndex(indices);
  geometry.deleteAttribute('normal');
}

// Measure across the cloth from the actual cut, including where the
// front turns up onto the shoulder. The V uses much shorter courses at
// its point than at the shoulder, so course count is a poor width guide.
function collarLine({ geometry, inset, neck }) {
  const pos = geometry.attributes.position, rim = [];
  for (const [i, depth] of inset.entries()) {
    if (depth || pos.getY(i) < neck.y - .19 || abs(pos.getX(i)) > .15) continue;
    const p = new Vector3().fromBufferAttribute(pos, i);
    rim.push({ p, a: atan2(p.x, p.z - neck.z) });
  }
  rim.sort((a, b) => a.a - b.a);
  const runs = rim.map(({ p }, i) => {
    const delta = rim.at(i - 1).p.clone().sub(p);
    return { p, delta, length: delta.lengthSq() };
  });
  const point = new Vector3(), diff = new Vector3();
  return (x, y, z) => {
    point.set(x, y, z);
    let distance = .09 ** 2;
    for (const { p, delta, length } of runs) {
      if (!length) continue;
      diff.subVectors(point, p);
      const t = MathUtils.clamp(diff.dot(delta) / length, 0, 1);
      distance = min(distance, diff.addScaledVector(delta, -t).lengthSq());
    }
    return Math.sqrt(distance);
  };
}

// A rolled facing, full at the gorge, flattening into the shoulder.
// The return continues down the bias edge of the outer front.
function roll(d) {
  return .015 * bell((d - .014) / .026) - .0014 * bell((d - .049) / .014);
}

function surplice(d) {
  if (d <= 0) return { shift: 0, lift: roll(-.84 * d), dye: 1 };
  const mm = 1000 * d;
  if (mm >= turn.at(-1)[0]) return { shift: 0, lift: 0, dye: 1 };
  const j = turn.findIndex(row => row[0] >= mm);
  const a = turn[j - 1], b = turn[j], t = (mm - a[0]) / (b[0] - a[0]);
  return { shift: .001 * lerp(a[1], b[1], t) - d, lift: .001 * lerp(a[2], b[2], t), dye: lerp(a[3], b[3], t) };
}

// Folds fan out on the bias from three separate tucks at the tie. Keep
// their shadows on the slack side. The short counterfold belongs to the
// inside front and disappears under the turned edge of the outer one.
function gathers(x, h, knot, d) {
  const run = knot - x, width = max(0, run);
  const fold = u => bell(u) - .53 * bell((u + 1.53) / .86);
  const high = h - .016 - .82 * run - .82 * run ** 2;
  const mid = h - .012 - .44 * run - .71 * run ** 2;
  const low = h - .018 - .13 * run - .40 * run ** 2;
  const outer = .013 * fold(high / (.010 + .091 * width)) * bell((run - .137) / .111)
    + .011 * fold(mid / (.009 + .065 * width)) * bell((run - .123) / .113)
    + .007 * fold(low / (.012 + .037 * width)) * bell((run - .089) / .091);
  const inside = .010 * fold((h - .081 - .98 * (x - .057)) / .017) * bell((x - .093) / .051)
    + .008 * fold((x - .051 - .12 * h + .013 * bell((h - .14) / .06)) / .019) * bell((h - .16) / .09);
  return lerp(outer, inside, smoothstep(d, -.037, .017));
}

// Ease over the clavicle and pull the two lips onto the bias before
// refinement. The finer rows follow the same line to the point of the V.
export function necklineFit(ctx) {
  const { geometry, neck, inset } = ctx;
  const pos = geometry.attributes.position;
  const tip = opening(ctx), gorge = ctx.figure.meta.family === 'male' ? .087 : .077;
  for (const [i, depth] of inset.entries()) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    if (y < tip - .065 || abs(x) > .16 || depth > .095) continue;
    const edge = 1 - smoothstep(depth, 0, .092);
    const nape = smoothstep(y - neck.y, -.141, -.012) * (1 - smoothstep(z - neck.z, .034, .109));
    const front = smoothstep(z - neck.z, .035, .088);
    const pull = .21 * (1 - smoothstep(y - tip, .052, .123)) * front;
    // Give the clavicle room to turn up under the facing when the arm
    // rises. Keep that ease off the high points at the sides of the neck.
    const shoulder = bell((abs(x) - .081) / .037) * bell((z - neck.z - .061) / .042)
      * smoothstep(y - neck.y, -.093, -.036);
    const height = y + edge * (.003 * nape + .007 * shoulder);
    // Fair the course through the turn onto the shoulder. Keep each
    // succeeding course outside the opening even where the shoulder
    // narrows faster than the neckline. The point itself stays pinned.
    const u = MathUtils.clamp((height - tip) / (neck.y + .009 - tip), 0, 1);
    const lip = lerp(.086, gorge, smoothstep(u, .52, .78)) * Math.sin(.5 * Math.PI * u);
    const amount = smoothstep(abs(x), .011, .036) * (1 - smoothstep(abs(x), .094, .130))
      * smoothstep(z - neck.z, .008, .053) * (1 - smoothstep(depth, .018, .078));
    const across = lerp(abs(x) * (1 - edge * pull), lip + (.27 - .14 * smoothstep(u, .52, .87)) * depth, amount);
    pos.setXYZ(i, Math.sign(x) * across, height, z + edge * (.006 * front + .005 * shoulder));
  }
  // Ease the seam allowance along the bias. Near the clavicle the
  // courses converge rapidly, and the next course can turn back under
  // the lip. Keep the cut itself pinned, especially the tip of the V.
  const index = geometry.index.array, neighbours = new Map();
  for (const [i, depth] of inset.entries()) {
    if (depth && depth < .062 && pos.getZ(i) > neck.z + .040 &&
        pos.getY(i) > tip + .016 && abs(pos.getX(i)) < .116) neighbours.set(i, []);
  }
  for (let j = 0; j < index.length; j += 3) for (let k = 0; k < 3; k++) {
    neighbours.get(index[j + k])?.push(index[j + (k + 1) % 3]);
  }
  const p = new Vector3(), q = new Vector3(), next = new Map();
  for (let pass = 0; pass < 5; pass++) {
    for (const [i, ring] of neighbours) {
      if (!ring.length) continue;
      p.setScalar(0);
      for (const j of ring) p.add(q.fromBufferAttribute(pos, j));
      q.fromBufferAttribute(pos, i);
      const weight = .62 * (1 - smoothstep(inset[i], .028, .062));
      next.set(i, q.lerp(p.divideScalar(ring.length), weight).clone());
    }
    for (const [i, v] of next) pos.setXYZ(i, v.x, v.y, v.z);
  }
}

export function crossover(ctx) {
  const { geometry, inset, belt, neck, shoulder, main, trim } = ctx;
  const tip = opening(ctx), knot = fastening(ctx), length = tip - belt;
  const pos = geometry.attributes.position, fromCut = collarLine(ctx), full = min(1, ctx.full / .75);
  const distance = inset.map((_, i) => {
    const x = pos.getX(i), y = pos.getY(i), t = (tip - y) / length;
    // Carry the sweep of the neckline right through the point of the V,
    // curving onto the side fastening in the last third of the front.
    const line = t < 0 ? -.66 * min(y - tip, .096) : knot * t * (1.13 - .13 * t);
    return x - line * smoothstep(pos.getZ(i), .016, .072);
  });
  crease(ctx, distance);
  const { position, color } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const h = y - belt, d = distance[i], side = abs(x) / shoulder.x;
    // Self-fabric cuffs with just the shadow of a blind-stitched turn.
    // Suppress the generic ribbed bands at the neck and waist.
    if (inset[i] < .031) {
      const cuff = side > 1.26;
      const shade = cuff ? 1 - .11 * bell((inset[i] - .027) / .0017) : 1;
      const dye = cuff ? trim : main;
      color.setXYZ(i, dye.r * shade, dye.g * shade, dye.b * shade);
    }
    if (side >= 1.06) continue;
    const free = h < .05 ? smoothstep(inset[i], 0, .020) : 1;
    const front = smoothstep(z, .019, .089) * (1 - smoothstep(side, .71, 1.02));
    // The inside facing continues behind the top one. Let it unwind
    // over a longer distance towards the side, without a ledge across
    // the chest where the two lips meet.
    const facing = smoothstep(tip - y, -.002, .032 + .010 * smoothstep(abs(d), 0, .036) + .05 * full * smoothstep(d, -.004, .03));
    const returnFold = smoothstep(tip - y, -.002, .027);
    const turn = surplice(d), relief = front * free;
    // A full chest draws the tucks flat. They keep their depth near the tie.
    const gather = gathers(x, h, knot, d) * smoothstep(inset[i], .005, .045) * (1 - full * lerp(.3, 1, smoothstep(h, .05, .13)));
    const stand = 1 - smoothstep(z - neck.z, .024, .142);
    // It also draws the roll flat where the fronts meet, or that would stand up as a knob.
    const taut = 1 - full * (.4 + .4 * bell((y - tip) / .06)) * (1 - smoothstep(y - tip, .05, .12));
    const rim = facing < 1 ? roll(fromCut(x, y, z)) * (1 - facing) * taut : 0;
    const bias = 1 - .26 * smoothstep(x, -.012, .031);
    const shade = lerp(1, turn.dye, relief * returnFold);
    color.setXYZ(i, color.getX(i) * shade, color.getY(i) * shade, color.getZ(i) * shade);
    // Take up the side darts just above the cinch. The actual waist
    // corners and all their skin influences remain pinned to the skirt.
    const dart = .048 * bell((h - .067) / .066) * free;
    position.setXYZ(i, x * (1 - dart) + relief * turn.shift * returnFold,
      y + .12 * rim * stand, z + rim * (1 - stand) * bias + relief * (gather + turn.lift * facing * taut));
  }
  geometry.computeVertexNormals();
}
