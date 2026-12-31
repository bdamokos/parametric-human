import { BufferGeometry, Float32BufferAttribute, MathUtils, Uint16BufferAttribute, Vector3 } from 'three';
import { cutting, fittedPositions, nearestSkin, skinBlender } from '../garment.mjs';
import { isFitted, letOut, shaping } from './cut.mjs';
import { foundation, jersey } from './foundation.mjs';
import { ruche } from './maternity.mjs';
import { relaxingJersey } from './cloth-settle.mjs';
import { armTest } from './patterns.mjs';
import { sleevePattern } from './sleeve-pattern.mjs';

const { abs, sin, cos, atan2, min, max, PI, hypot } = Math;
const { lerp, smoothstep } = MathUtils;
const tau = PI * 2;

// Only the two sewn edges come from the fitted figure. Keep all waist
// corners and their exact weights for compatibility with the foundation
// trousers. The upper, back, shoulder and sleeves have their own topology.
function* seams({ figure, options, spec, body, neck, belt, shoulder, dip }, cover) {
  const { geometry, inset, depth } = yield* cutting(body, cover, { thickness: .008 });
  const { position } = geometry.attributes, blend = skinBlender(geometry.attributes);
  const waist = [], collar = [];
  for (const [i, d] of inset.entries()) {
    if (d > 1e-6) continue;
    const p = new Vector3().fromBufferAttribute(position, i);
    if (abs(p.y - belt + (dip ? dip(p) : 0)) < .011 && abs(p.x) < shoulder.x * 1.28) {
      waist.push({ p, a: atan2(p.x, p.z), skin: blend([[i, 1]]) });
    } else if (p.y > neck.y - .19 && abs(p.x) < .133) {
      // Leave space for the seam allowance and the chord spanning two
      // samples of a deep V when the shoulders turn forwards.
      p.x += .0032 * Math.sign(p.x) * smoothstep(abs(p.x), .001, .045);
      p.z += .004 * Math.sign(p.z - neck.z) * smoothstep(abs(p.z - neck.z), .001, .043);
      collar.push({ p, a: atan2(p.x, p.z - neck.z), skin: blend([[i, 1]]) });
    }
  }
  geometry.dispose();
  for (const edge of [waist, collar]) {
    if (!edge.length) throw new RangeError('Missing bodice seam');
    edge.sort((a, b) => a.a - b.a);
  }
  if (spec.loose && shaping({ options }) < 0) letOut(waist, fittedPositions(body), armTest(figure, body), belt - (spec.raise ?? 0), -(spec.raise ?? 0));
  return { waist, collar, depth };
}

function mix(a, b, t) {
  const weights = new Map(a.map(([i, w]) => [i, w * (1 - t)]));
  for (const [i, w] of b) weights.set(i, (weights.get(i) ?? 0) + w * t);
  const top = [...weights].sort((a, b) => b[1] - a[1]).slice(0, 4);
  const sum = top.reduce((total, [, w]) => total + w, 0);
  return top.map(([i, w]) => [i, w / sum]);
}

function sample(ring, a) {
  if (a > PI) a -= tau;
  let j = ring.findIndex(v => v.a > a);
  if (j === -1) j = 0;
  const b = ring[j], c = ring.at(j - 1);
  const t = (a - c.a + (a < c.a ? tau : 0)) / (b.a - c.a + (j ? 0 : tau));
  return { p: c.p.clone().lerp(b.p, t), skin: mix(c.skin, b.skin, t) };
}

// Where two courses share their stations, lean the diagonals towards the
// back on both sides. One direction all round would pucker the left flank.
function join(bottom, top, indices) {
  let i = 0, j = 0;
  while (i < bottom.length || j < top.length) {
    const a = bottom[i]?.a ?? Infinity, b = top[j]?.a ?? Infinity;
    const next = a < b || (a === b && a <= 0);
    const low = bottom.at(i - 1).id, high = top.at(j - 1).id;
    indices.push(low, next ? bottom[i++].id : top[j++].id, high);
  }
}

function patternMesh() {
  const points = [], joints = [], weights = [], inset = [], indices = [];
  function vertex(p, skin, d) {
    points.push(p.x, p.y, p.z);
    for (let k = 0; k < 4; k++) {
      joints.push(skin[k]?.[0] ?? 0);
      weights.push(skin[k]?.[1] ?? 0);
    }
    return inset.push(d) - 1;
  }
  function finish(yoke, level, wrap, full, rings) {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
    geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
    geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
    geometry.setIndex(indices);
    easeShoulder(geometry, inset, yoke, level, wrap, full, rings);
    geometry.computeVertexNormals();
    return { geometry, inset };
  }
  return { vertex, indices, finish, inset };
}

// Ease the sleeve head into its shorter armhole. Relax over several
// rows on either side of the seam while keeping the neckline pinned. At the bottom of
// an armhole, where front, back, side and sleeve meet, the seam eases mostly along
// itself: what lies round it there is not even, and would draw the curve to a point.
function easeShoulder(geometry, inset, pit, level, wrap, full, rings = []) {
  const pos = geometry.attributes.position, tri = geometry.index.array;
  const points = inset.map((_, i) => new Vector3().fromBufferAttribute(pos, i));
  const patch = new Map(), round = wrap ? full : 0, steps = level ? 3 : 10;
  const tip = points.reduce((low, p, i) => inset[i] || abs(p.x) > .03 || p.y < pit - .1 || p.z < 0 || low?.y < p.y ? low : p, null);
  for (const [i, p] of points.entries()) {
    // Keep the crossing of a wrap anchored between the two foreparts.
    const sewn = smoothstep(inset[i], .011, .062), across = abs(p.x);
    const sleeve = smoothstep(p.y - pit, -.04, .016) * (wrap ? smoothstep(across, .056, .114) : 1);
    // The fronts of a wrap turn over a full chest in a curve, without a ridge.
    // The point of the V stays as it is cut.
    const chest = round && tip && round * sewn * lerp(smoothstep(tip.y - p.y, 0, .035), 1, smoothstep(across, .04, .09))
      * smoothstep(p.y - pit, -.09, -.03) * (1 - smoothstep(p.y - pit, 0, .05));
    const strength = max(sleeve * sewn, chest);
    if (strength) patch.set(i, { p, strength, chest, neighbours: [], next: new Vector3() });
  }
  for (let k = 0; k < tri.length; k += 3) for (let j = 0; j < 3; j++) {
    patch.get(tri[k + j])?.neighbours.push(points[tri[k + (j + 1) % 3]]);
  }
  for (const ring of rings) {
    const foot = ring.reduce((low, i) => min(low, points[i].y), Infinity);
    ring.forEach((i, k) => {
      const stitch = patch.get(i), low = .6 * (1 - smoothstep(points[i].y - foot, .02, .06));
      if (stitch && low) stitch.seam = { low, beside: [points[ring.at(k - 1)], points[ring[(k + 1) % ring.length]]] };
    });
  }
  for (let pass = 0; pass < (round ? 2 * steps : steps); pass++) {
    for (const { p, next, strength: first, chest, neighbours, seam } of patch.values()) {
      const strength = pass < steps ? first : chest;
      next.setScalar(0);
      for (const q of neighbours) next.add(q);
      next.divideScalar(neighbours.length);
      if (seam) next.multiplyScalar(1 - seam.low).addScaledVector(seam.beside[0], seam.low / 2).addScaledVector(seam.beside[1], seam.low / 2);
      next.lerp(p, 1 - strength * .43);
    }
    for (const { p, next } of patch.values()) p.copy(next);
  }
  for (const [i, { p }] of patch) pos.setXYZ(i, p.x, p.y, p.z);
}

export function* bodice(ctx, cover) {
  const { figure, simple, level, shoulder, belt, neck } = ctx;
  const { vertex, indices, finish, inset } = patternMesh();
  const { waist: hem, collar, depth } = yield* seams(ctx, cover);
  yield;
  const { panel, section, pit, heavy, span, mid, full } = foundation(ctx);
  // From a full chest the cloth goes straight down to a raised belt, too.
  // A robe falls on into its skirt without a turn at the waist.
  const loose = ctx.spec.whole && !ctx.spec.extend ? .15 : .062 + (ctx.spec.waistRise ? .055 * full : 0);
  const fine = !simple && !level, up = fine ? 24 : 12;
  const across = (ctx.spec.waistRise ? 3 : 2) * (fine ? 16 : 8);
  const joint = name => figure.skeleton.bones.indexOf(figure.bones[name]);
  const spine = [1, 2, 3].map(i => [[joint('spine_0' + i), 1]]);
  // Over a raised belt the front starts higher up the ribs, and bends with them as the skin
  // does. Above a seam lifted to the bust it goes with the chest.
  const { lifted = 0, waistRise = 0 } = ctx.spec, reach = (own, raised) => waistRise ? own.map((v, i) => lerp(raised[i], v, lifted)) : own;
  const ribs = reach([.069, .214], [-.04, .2]), loins = reach([.014, .146], [-.06, .1]);
  function rib(above) {
    const h = above + lifted * waistRise, high = smoothstep(h, ...ribs), low = smoothstep(h, ...loins);
    return mix(mix(spine[0], spine[1], low), spine[2], high);
  }
  function stitch(p, skin, d) {
    // The stiff leather at the foot of the armhole travels with the
    // sleeve. Leaving it on the ribs makes a shelf when the arm reaches.
    if (ctx.spec.weave === 'leather') {
      const r = hypot((abs(p.x) - shoulder.x + .014) / .070, (p.y - belt - pit) / .074, (p.z - shoulder.z) / .086);
      const pull = .35 * (1 - smoothstep(r, .2, 1.3));
      if (pull) skin = mix(skin, [[joint(p.x > 0 ? 'upperarm_l' : 'upperarm_r'), 1]], pull);
    }
    return { id: vertex(p, skin, d), p, skin };
  }
  // Cloth that hangs below the waist has its own seam there. Space its
  // stitches evenly; only a tucked top has to meet the trousers' corners.
  const waist = ctx.spec.extend ? Array.from({ length: 2 * across }, (_, i) => {
    const a = PI * (i / across - 1), v = sample(hem, a);
    v.p.y = belt;
    return { a, ...v };
  }) : hem;
  if (ctx.rise) for (const v of waist) {
    v.p.y = belt + ctx.rise(v.p.z);
    v.skin = spine[0];
  }
  for (const v of waist) v.id = vertex(v.p, v.skin, 0);
  let row = waist;
  const lower = 24;
  const stretch = jersey(ctx.spec);
  const close = stretch && isFitted(ctx);
  const rows = Array.from({ length: lower + 1 }, (_, j) => {
    const d = lerp(0, pit - .009, j / lower);
    return Array.from({ length: 2 * across }, (_, i) => {
      const a = PI * (i / across - 1);
      return { a, d, ...panel(a, pit - d) };
    });
  });
  if (stretch) yield* relaxingJersey(rows, ctx.spec.weave);
  // The armhole of a soft top is cut round at the bottom. Draw the cloth up where the
  // edges of the front and the back would meet in a point above the side seam.
  const { setIn, raglan, weave } = ctx.spec, tailored = weave === 'hopsack', round = setIn || tailored ? 0 : .009;
  const curve = (amount, h) => (hypot(h, round) - h) * smoothstep(amount, .78, 1);
  for (const course of rows.reverse()) {
    const next = [];
    for (const { a, d, x, z } of course) {
      const h = pit - d, free = smoothstep(h, .001, loose);
      // The arm presses the side of the chest flat below the armhole.
      const press = .005 * (1 - smoothstep(d, .01, .10)) * sin(a) ** 4;
      const p = new Vector3(x - Math.sign(x) * press, h + belt, z);
      p.y += curve(1 - abs(2 * abs(a) / PI - 1), 0) * (1 - smoothstep(d, 0, .09));
      let skin = rib(h);
      if (free < 1) {
        const seam = sample(waist, a);
        p.lerp(seam.p.setY(h + belt), 1 - free);
        skin = mix(seam.skin, skin, free);
      }
      if (ctx.rise) p.y += ctx.rise(p.z) * (1 - smoothstep(h, 0, .18));
      if (ctx.belly) {
        if (ctx.dip) p.y -= ctx.dip(p) * (1 - smoothstep(h, 0, .2));
        ctx.belly.clear(p, ctx.worn === 'ruched' ? ruche(a, p.y) * free : 0, ctx.spec.extend ? 1 : max(.1, free));
      }
      next.push({ a, ...stitch(p, skin, h) });
    }
    join(row, next, indices);
    row = next;
  }

  // Sew the front and back across each shoulder. Each outside edge is
  // half of an armhole. Its lowest point coincides with the side seam.
  const sides = ['r', 'l'], armholes = [[], []], shoulderSeam = new Map();
  // Carry the canvas as far as the sleeve head. With a soft shoulder
  // the cloth begins to roll onto the deltoid slightly before the seam.
  const fitted = tailored && isFitted(ctx);
  yield;
  const skinBelow = nearestSkin(ctx.body, .06);
  const radius = shoulder.x + (fitted ? .046 : setIn ? .040 : tailored ? .031 : close ? .008 : .014 + .010 * heavy);
  const top = span + (fitted ? .071 : tailored ? .062 : .050 + .006 * heavy);
  const last = section(pit);
  const split = .375;
  function edge(u, face) {
    const side = u < 0 ? -1 : 1, t = abs(u);
    const a = side * min(t / split, 1) * PI / 2;
    const q = sample(collar, face > 0 ? a : PI - a);
    if (t <= split) return q.p;
    const v = (t - split) / (1 - split);
    const p = q.p.lerp(new Vector3(side * radius, belt + top, shoulder.z), v);
    p.y += (tailored ? .0008 : .004) * sin(v * PI);
    return p;
  }
  const rowAt = (face, i) => row[(face > 0 ? across / 2 + i : across * 2.5 - i) % (2 * across)];
  for (const face of [1, -1]) {
    let prev = Array.from({ length: across + 1 }, (_, i) => rowAt(face, i));
    for (let j = 1; j <= up; j++) {
      if (!(j % 4)) yield;
      const v = j / up, t = .7 * v + .15 * (1 - cos(v * PI)), arch = sin(v * PI);
      const next = prev.map((_, i) => {
        const u = 2 * i / across - 1, amount = abs(u), s = u < 0 ? 0 : 1;
        const sign = s ? 1 : -1;
        if (j === up && amount >= split && face < 0) return shoulderSeam.get(i);
        const base = rowAt(face, i), seam = edge(u, face);
        const p = base.p.clone().lerp(seam, t);
        // Each section sweeps smoothly from the side seam into the
        // armscye. Preserve the full circumference of the first row
        // rather than flattening every transverse line at the chest.
        // A coat carries the yoke out to the point of the shoulder. Keep
        // the armhole shallow at the front and leave room for the blade.
        const hollow = fitted ? .021 : .023 + .006 * heavy;
        const scoop = setIn ? .009 : hollow;
        const sideX = lerp(last.width, radius, t) - scoop * arch;
        const crown = tailored ? .082 : close ? .073 : (ctx.spec.long ? .080 : .082) + .010 * heavy;
        const edgeShare = setIn ? smoothstep(amount, .58, 1) : 0;
        const progression = sin(amount * PI / 2);
        const turn = 1 - cos(amount * PI / 2) * (1 + (.25 + .135 * heavy) * progression ** 2);
        const sideZ = lerp(mid, shoulder.z, t) + face * lerp(crown, face > 0 ? .062 : .074, edgeShare) * arch;
        p.x -= sign * arch * lerp(hollow, scoop, edgeShare) * progression;
        p.x = lerp(p.x, sign * sideX * amount, .35 * arch);
        const centre = lerp(base.p.z, seam.z, t ** 1.65);
        p.z = centre + turn * (sideZ - lerp(mid, shoulder.z, t ** 1.65));
        // The shoulder seam rides over the trapezius, with slightly
        // more room at the back where the collar stand turns into it.
        const stand = smoothstep(v, .48, .94) * smoothstep(amount, .14, .38) *
          (1 - smoothstep(amount, .55, .91));
        p.y += .014 * stand;
        if (face < 0) p.z -= .016 * stand * (1 - smoothstep(v, .83, 1));
        if (i === 0 || i === across) { p.x = sign * sideX; p.z = sideZ; }
        p.y += curve(amount, max(0, t * (seam.y - belt - pit))) - (1 - t) * curve(amount, 0);
        const side = sides[s], blade = [[joint('scapula_' + side), 1]];
        const sleeve = [[joint('upperarm_twist_01_' + side), 1]];
        const shoulderTurn = tailored ? .17 - .098 * smoothstep(t, .53, 1) : .17;
        const edgeSkin = mix(blade, sleeve, shoulderTurn + .29 * (1 - t));
        let skin = mix(spine[2], edgeSkin, smoothstep(amount, .42, 1) * smoothstep(v, 0, .36));
        // On top of the shoulder the cloth lies on the body and moves with it.
        const lying = smoothstep(v, .45, .85) * (1 - smoothstep(amount, .8, 1)), under = lying && skinBelow(p);
        if (under) skin = mix(skin, under, lying);
        const distance = hypot((1 - v) * .19, max(0, amount - split) * .224);
        if (amount <= split && v > .68) {
          const a = u / split * PI / 2;
          const anchor = sample(collar, face > 0 ? a : PI - a);
          skin = mix(skin, anchor.skin, smoothstep(v, .68, 1));
        }
        const item = stitch(p, skin, distance);
        if (j === up && amount >= split) shoulderSeam.set(i, item);
        return item;
      });
      for (let i = 1; i <= across; i++) {
        const a = prev[i - 1].id, b = prev[i].id, c = next[i].id, d = next[i - 1].id;
        if (face > 0) indices.push(a, b, c, a, c, d);
        else indices.push(a, d, b, b, d, c);
      }
      for (const [s, i] of [0, across].entries()) {
        const ring = armholes[s];
        ring[up] = rowAt(face, i);
        ring[(up - face * j) % (2 * up)] = next[i];
      }
      prev = next;
    }
  }
  const sleeveStart = inset.length;
  for (const [i, side] of sides.entries()) {
    yield;
    sleevePattern({ ...ctx, side, rim: armholes[i], vertex, indices });
  }
  yield;
  const rings = raglan || !round ? undefined : armholes.map(ring => ring.map(({ id }) => id));
  const shell = finish(belt + pit, level, ctx.spec.waistRise, full, rings);
  // `dropped`: the body is cut straight over the shoulder, and the sleeve is sewn on lower down.
  if (!raglan && !ctx.spec.dropped) shell.seam = setInSeam(shell.geometry, armholes, sleeveStart);
  return { ...shell, rings, depth, full };
}

// The armhole is shared by the sleeve and yoke. Cut the seam into the
// two adjacent strips along this edge, following the actual sleeve head.
function setInSeam(geometry, armholes, start) {
  const { position, normal } = geometry.attributes;
  const seam = Array.from({ length: position.count }, (_, i) => i < start ? -.08 : .08);
  const p = new Vector3(), q = new Vector3();
  for (const ring of armholes) for (const { id } of ring) seam[id] = 0;
  const ids = geometry.index.array;
  for (let k = 0; k < ids.length; k += 3) for (let j = 0; j < 3; j++) {
    const a = ids[k + j], b = ids[k + (j + 1) % 3];
    if (seam[a] || !seam[b]) continue;
    const d = p.fromBufferAttribute(position, a).distanceTo(q.fromBufferAttribute(position, b));
    seam[b] = Math.sign(seam[b]) * min(abs(seam[b]), d);
  }
  for (const ring of armholes) for (const { id } of ring) {
    p.fromBufferAttribute(position, id).addScaledVector(q.fromBufferAttribute(normal, id), -.0016);
    position.setXYZ(id, p.x, p.y, p.z);
  }
  geometry.computeVertexNormals();
  return seam;
}
