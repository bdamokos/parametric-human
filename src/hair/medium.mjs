// Medium lengths, from the jaw to the collarbone: bobs, a lob, a shag and
// layered cuts. Each is a parted cap under layers of narrow tapered locks
// that root on the scalp, lift, and fall to a hem measured on the figure.
import { CatmullRomCurve3, MathUtils, Triangle } from 'three';
import { contract } from '../contract.mjs';
import { fittedPositions } from '../garment.mjs';
import { generator } from '../strands.mjs';
import { worldPoint } from '../math.mjs';
import { closestOnTriangle } from '../shared/closest.mjs';
import { cap, defineStyle, fringe, hairlineHeight, lock, meander, openParting, partedCover, stations as spaced, tau, temple, v } from './kit.mjs';
import { brow } from './brow.mjs';
import { measureSkin, scalpOf as skinOf } from './short.mjs';
import { hairlineCover } from './scalp.mjs';
import { cardsOf } from './thin.mjs';

const { sin, cos, abs, sqrt, PI } = Math, { lerp, smoothstep, clamp } = MathUtils;

// The skin around the head, neck and shoulders in the fitted head frame, as
// a grid of triangles. Hair that hangs below the scalp envelope keeps its
// distance from this instead of from assumed body sizes.
const grid = 24, measured = new WeakMap();
function* skin(figure, fit) {
  if (measured.has(fit)) return measured.get(fit);
  const body = figure.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin);
  const points = fittedPositions(body), index = body.geometry.index.array, count = points.length / 3;
  for (let i = 0; i < points.length; i++) points[i] = (points[i] - fit.origin.getComponent(i % 3)) * 1000;
  // The underside of the chin.
  const eye = worldPoint(figure.bones.eye_l).sub(fit.origin).multiplyScalar(1000);
  let chin = Infinity;
  for (let i = 0; i < count; i++) {
    const y = points[3 * i + 1];
    if (y > eye.y - 160 && points[3 * i + 2] > eye.z - 5 && abs(points[3 * i]) < 20) chin = Math.min(chin, y);
  }
  if (!Number.isFinite(chin)) chin = eye.y - 120;
  // The base is bound with its arms held out. Once they hang, the tops of
  // the shoulders stand higher against the neck: measure them there.
  for (let i = 0; i < count; i++) {
    if (points[3 * i + 1] > chin - 25) continue;
    const lifted = smoothstep(abs(points[3 * i]), 45, 105);
    points[3 * i] += 6 * lifted * Math.sign(points[3 * i]);
    points[3 * i + 1] += 14 * lifted;
  }
  yield;
  const at = i => v().fromArray(points, 3 * i), cell = value => Math.floor(value / grid);
  const key = (x, y, z) => ((x + 512) * 1024 + y + 512) * 1024 + z + 512;
  const faces = [], corners = [], boxes = [], normals = Array.from({ length: count }, () => v(0, 0, 0)), cells = new Map();
  for (let k = 0; k < index.length; k += 3) {
    if (!(k % 24576)) yield;
    const ids = [index[k], index[k + 1], index[k + 2]], face = new Triangle(...ids.map(at));
    const low = face.a.clone().min(face.b).min(face.c), high = face.a.clone().max(face.b).max(face.c);
    if (high.y < -380 || low.y > 170 || face.getArea() < 1e-6) continue;
    const normal = face.getNormal(v()).multiplyScalar(face.getArea());
    for (const i of ids) normals[i].add(normal);
    const n = faces.push({ face, ids }) - 1;
    corners.push(...face.a, ...face.b, ...face.c);
    boxes.push(...low, ...high);
    for (let x = cell(low.x); x <= cell(high.x); x++) for (let y = cell(low.y); y <= cell(high.y); y++) for (let z = cell(low.z); z <= cell(high.z); z++) {
      const k = key(x, y, z);
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k).push(n);
    }
  }
  const facets = Float64Array.from(corners), box = Float64Array.from(boxes), asked = new Int32Array(faces.length);
  // Signed distance to the skin, exact within one cell of it, with the way
  // out. Further away it only says so. Smooth normals decide which side a
  // point is on, so the thin rim of an ear has no false inside.
  const q = [0, 0, 0], weights = v(), foot = v();
  let query = 0;
  function probe(p) {
    const { x: px, y: py, z: pz } = p, cx = cell(px), cy = cell(py), cz = cell(pz);
    let best = grid * grid, hit = null;
    query++;
    for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (let z = cz - 1; z <= cz + 1; z++) {
      const list = cells.get(key(x, y, z));
      if (list) for (let i = 0; i < list.length; i++) {
        const n = list[i], o = 6 * n;
        if (asked[n] === query) continue;
        asked[n] = query;
        // No point of a face is nearer than the box around it.
        const aside = Math.max(box[o] - px, 0, px - box[o + 3]), under = Math.max(box[o + 1] - py, 0, py - box[o + 4]), behind = Math.max(box[o + 2] - pz, 0, pz - box[o + 5]);
        if (aside * aside + under * under + behind * behind >= best) continue;
        closestOnTriangle(facets, 9 * n, px, py, pz, q);
        const dx = q[0] - px, dy = q[1] - py, dz = q[2] - pz, d = dx * dx + dy * dy + dz * dz;
        if (d >= best) continue;
        best = d;
        hit = faces[n];
        foot.fromArray(q);
      }
    }
    if (!hit) return { gap: grid, out: null };
    const { face, ids } = hit;
    face.getBarycoord(foot, weights);
    const normal = v(0, 0, 0).addScaledVector(normals[ids[0]], weights.x).addScaledVector(normals[ids[1]], weights.y)
      .addScaledVector(normals[ids[2]], weights.z).normalize();
    const away = p.clone().sub(foot), outside = away.dot(normal) >= 0, distance = sqrt(best);
    return { gap: outside ? distance : -distance, out: distance > .01 && outside ? away.divideScalar(distance) : normal };
  }
  // Move a point out until it is `margin` millimetres off the skin.
  function clear(p, margin) {
    for (let pass = 0; pass < 4; pass++) {
      const { gap, out } = probe(p);
      if (!out || gap >= margin) break;
      p.addScaledVector(out, margin - gap);
    }
    return p;
  }
  // Hair that rests on the neck, shoulders or back lies flat against them:
  // turn `away` into the surface normal as a point comes close to the skin.
  function flat(p, away) {
    const { gap, out } = p.y < chin + 10 ? probe(p) : {};
    return out ? away.normalize().lerp(out, 1 - smoothstep(gap, 9, 22)) : away;
  }
  // The top of the shoulders where hair falling from the sides of the head
  // would land.
  let shoulder = -Infinity;
  for (let i = 0; i < count; i++) {
    const y = points[3 * i + 1];
    if (y < chin - 12 && y > shoulder && abs(abs(points[3 * i]) - fit.radii.x - 22) < 9) shoulder = y;
  }
  if (!Number.isFinite(shoulder)) shoulder = chin - 55;
  // The height of the body under a point, for hair that reaches the
  // shoulders: a coarse map of the skin below the chin, seen from above.
  const tile = 8, heights = new Map(), spot = (x, z) => Math.floor(x / tile) * 1024 + Math.floor(z / tile);
  for (const { face } of faces) {
    if (face.a.y > chin - 8) continue;
    const mid = [face.a, face.b, face.c, face.getMidpoint(v()), face.a.clone().lerp(face.b, .5), face.b.clone().lerp(face.c, .5), face.c.clone().lerp(face.a, .5)];
    for (const p of mid) for (let x = -tile; x <= tile; x += tile) for (let z = -tile; z <= tile; z += tile) {
      const k = spot(p.x + x, p.z + z);
      if (!(heights.get(k) >= p.y)) heights.set(k, p.y);
    }
  }
  const top = (x, z) => heights.get(spot(x, z)) ?? -Infinity;
  // How high a shoulder comes under the lengths in front of the ear when the
  // head turns.
  const rounding = () => {
    let most = -Infinity;
    for (const side of [-1, 1]) for (let turn = 0; turn <= 40; turn += 5) {
      const x = sin(1.2) * (fit.radii.x + 7), z = fit.centre.z + cos(1.2) * (fit.radii.z + 6), a = turn * PI / 180;
      most = Math.max(most, top(side * (cos(a) * x + sin(a) * z), cos(a) * z - sin(a) * x));
    }
    return most;
  };
  const result = { gap: p => probe(p).gap, clear, flat, top, chin, shoulder, rounding: rounding() };
  measured.set(fit, result);
  return result;
}

const dir = (angle, height) => v(sin(angle) * sqrt(1 - height * height), height, cos(angle) * sqrt(1 - height * height));

// Narrow cards laid along a lock that lock() has just built: clumps that lie
// in its surface and stray hairs that lift off it, cut to their own lengths.
// They follow the guide chain of the lock. `reach` and `rise(s)` place them
// across and above the centreline, in millimetres.
function fibres(hair, low, path, radial, key, random, steps, { count, lanes, half, reach, rise, room = s => .3 + .7 * smoothstep(s, 0, .2), calm = () => 1, lift = 0, drift = 0, from = .12, to = .25, over = 0, rows }) {
  if (!hair.cards) return;
  const guide = hair.guide(key, path), n = low ? Math.ceil(steps / 2) : steps, frames = [];
  let previous;
  for (let i = 0; i <= n; i++) {
    const t = rows ? rows.at(i / n) : i / n, p = path(t);
    const tangent = path(Math.min(t + .002, 1)).sub(path(Math.max(t - .002, 0))).normalize();
    const side = tangent.clone().cross(radial(p)).normalize();
    if (previous && previous.dot(side) < 0) side.negate();
    previous = side;
    frames.push({ p, tangent, side, out: side.clone().cross(tangent) });
  }
  for (let i = 0; i < count; i++) {
    const [a, b] = [from * random(), 1 - to * random()].map(rows ? rows.of : t => t), across = reach * (2 * random() - 1);
    const wind = tau * random(), swing = drift * (.4 + .6 * random()), height = lift * (.3 + .7 * random());
    const width = half * (.7 + .6 * random()), lane = lanes[i % lanes.length];
    if (low && i % 2) continue;
    hair.cards.ribbon(Math.max(3, Math.round(n * (b - a))), lane, t => {
      const place = lerp(a, b, t), s = rows ? rows.at(place) : place, k = Math.min(n - 1e-6, place * n), j = Math.floor(k), f = k - j;
      const { p, tangent, side, out } = frames[j], next = frames[j + 1];
      const settle = smoothstep(t, 0, .18), tip = smoothstep(t, .62, 1);
      const centre = p.clone().lerp(next.p, f)
        .addScaledVector(side, across * room(s) + swing * sin(wind + 6 * s) * settle * calm(s))
        .addScaledVector(out, rise(s) + (height * sin(PI * t) + .3 * swing * (1 + cos(wind + 9 * s)) * settle) * (.4 + .6 * calm(s)))
        .addScaledVector(tangent, over * tip * calm(s));
      const w = width * (.4 + .6 * settle) * (1 - .65 * tip);
      return u => centre.clone().addScaledVector(side, u * w);
    }, guide, t => rows ? rows.at(lerp(a, b, t)) : lerp(a, b, t));
  }
}

// The line of a parting, from behind the hairline at 0 to the back of the crown
// at 1. It wanders a little as it goes, and roots from both sides cross it.
function partingOf(spec) {
  const offCentre = spec.part ?? (spec.seed % 2 ? .05 : -.05), drift = meander(spec.seed + 101);
  const across = s => offCentre * (1 - smoothstep(s, .35, .85)) + drift(s) * (1 - smoothstep(s, .8, 1));
  const part = s => {
    const z = lerp(.86, -.66, s), x = across(s);
    return v(x, sqrt(Math.max(.01, 1 - z * z - x * x)), z);
  };
  // How far a direction lies off it. Under a fringe it starts further back.
  const beside = d => {
    const s = (.86 - d.z) / 1.52, from = spec.fringe ? .25 : 0;
    return d.y < .2 ? 1 : abs(d.x - across(clamp(s, 0, 1))) + 2 * Math.max(0, from - s) * (from ? 1 : 0) + .5 * smoothstep(s, .6, .8);
  };
  return { part, offCentre, beside };
}
// Where hair is tucked back, its roots follow the ear itself.
const scalpOf = spec => ({ figure, fit }) => {
  const near = spec.tuck && skinOf(figure, fit).outline;
  const cover = partedCover(hairlineCover(near ? a => lerp(hairlineHeight(a), near(a), sin(a) * spec.tuck > 0 ? smoothstep(abs(a), .95, 1.15) : 0) : hairlineHeight), partingOf(spec).beside);
  if (near) Object.assign(cover.inside, { back: d => d.x * spec.tuck > .5, deep: d => d.x * spec.tuck > .5 ? .22 : .13 });
  return cover;
};

// One cut. `spec` is
//   part      sideways offset of the parting at the front, as a share of the head
//   volume    millimetres the lengths stand off the head at ear level
//   wave      { length, depth } of the bends along the centrelines
//   layers    [{ from, count, hem(angle, m), width, taper, turn, ... }], where
//             `from` is 'part' or the height of a ring of roots under it
//   fringe    locks over the forehead
//   tuck      the side, 1 or -1, that is tucked behind the ear
//   rigid     the lengths ride on the head alone and tip with it
function cut(spec, weigh) {
  const { part, offCentre, beside } = partingOf(spec);
  return function* ({ crown, lengths, fit, low, figure, studio }) {
    const { centre, radii, offset } = fit, m = yield* skin(figure, fit), { chin } = m;
    lengths.weight = weigh?.(m);
    yield;
    const random = generator(spec.seed), cards = !!lengths.cards, blunt = !cards && spec.blunt;
    // At crowd distance highlight the curve of the whole cut. Separate
    // highlights on the broad sections would make them look like rods.
    if (blunt) lengths.round = .28;
    // The kit combs its hairline cards from the hairline up to the crown,
    // across the fall of these cuts, which grow their own hairline instead.
    // Keep the ridges of the cap below the solid locks all the way over
    // the temples. The part and fringe already give these cuts their loft.
    yield* cap({ row: crown.row, cards: crown.cards && { studio, hairline() {} } }, fit, { parted: true, solidLoft: blunt ? .12 : 1 }, low);
    if (cards && !low) openParting(crown, fit, beside);
    // Away from the head above the ears, away from the neck below them.
    const radial = p => v(p.x - centre.x, Math.max(0, p.y - centre.y), p.z - centre.z + 14 * smoothstep(-p.y, 0, 80));
    // Where a lock hanging at `angle` passes height `y`, `w` off the head.
    // Hair that covers the ears swells over them, however close the cut
    // lies elsewhere. Below them the lengths close in on the jaw and neck.
    const hang = (angle, y, w, covers = true) => {
      const ear = covers ? Math.max(0, 22 - spec.volume) * smoothstep(abs(sin(angle)), .7, .95) * smoothstep(centre.y + 15 - y, 0, 25) * (1 - smoothstep(centre.y - y, 65, 100)) : 0;
      // In front the jaw swings under the hair when the head turns: leave it room.
      const inward = (spec.rigid ? 0 : 4) * smoothstep(centre.y - y, 60, 140) - 20 * smoothstep(cos(angle), .1, .6) * smoothstep(centre.y - y, 75, 115);
      return v(sin(angle) * (radii.x + w + ear - inward), y, centre.z + cos(angle) * (radii.z + .82 * w - inward));
    };
    const wave = spec.wave ?? { length: 90, depth: 0 };
    const round = cards && !low && wave.round;
    if (round) lengths.cards.slack = .55;
    // Its own weight draws a lock straight between the places it rests on, the
    // side of the head and the ear, so it never follows the skin into a hollow:
    // from point `a` to `b` its distance from the axis of the head is convex.
    const taut = (points, a, b) => {
      const out = p => Math.hypot(p.x - centre.x, p.z - centre.z), held = [];
      // An end that flicks up stays as it is.
      while (points.slice(a, b).some((p, i) => points[a + i + 1].y >= p.y)) b--;
      for (let i = a; i <= b; i++) {
        const next = { i, y: -points[i].y, r: out(points[i]) };
        while (held.length > 1) {
          const [p, q] = held.slice(-2);
          if ((q.r - p.r) * (next.y - p.y) > (next.r - p.r) * (q.y - p.y)) break;
          held.pop();
        }
        held.push(next);
      }
      for (let k = 1; k < held.length; k++) for (let i = held[k - 1].i + 1; i < held[k].i; i++) {
        const p = points[i], r = lerp(held[k - 1].r, held[k].r, (-p.y - held[k - 1].y) / (held[k].y - held[k - 1].y)), scale = r / out(p);
        p.set(centre.x + (p.x - centre.x) * scale, p.y, centre.z + (p.z - centre.z) * scale);
      }
    };

    let fringeEdge;
    function* strand({ root, lift, facing, angle, w, w: full, hem, falls, width, thickness, taper, turn, key, phase, stretch, bend, onset, feather, steps, sweep, from, tilt, fine, stray, wander, overlap }) {
      // Hair tucked behind an ear leaves the parting like the rest, combs
      // back over the temple above the ear and falls close behind it.
      const side = Math.sign(sin(angle)) || 1, tucked = side === spec.tuck && abs(angle) > .97 && abs(angle) < 1.95;
      const behind = side * lerp(1.93, 2.2, (abs(angle) - .97) / .98);
      const end = dir(angle, .05), curve = [];
      // The coarser level spans the head in longer chords and needs more room.
      const close = low ? 13 : 9, girth = tucked ? close : w;
      if (tucked) width *= .7;
      for (let i = 0; i <= 5; i++) {
        const f = lerp(from, 1, i / 5), back = smoothstep(f, .4, 1);
        const d = root.clone().lerp(tucked ? dir(lerp(angle, behind, back), lerp(.36, .1, back)) : end, f);
        d.y += (.10 - sweep) * sin(PI * f);
        // Lie on the scalp for the first centimetres, just clear of the cap
        // by the thickness of the lock, and gain volume on the way down.
        // Tucked hair comes out of the side of the head in the open.
        const least = lerp(tucked && from && !low ? 6 : low ? 12.5 : 7, low ? 12.5 : 7, smoothstep(f, .2, .6)) + thickness * smoothstep(f, 0, .5);
        const p = offset(d, Math.max(least, lerp(Math.min(5.6, least), tucked ? lerp(full, close, smoothstep(f, .5, 1)) : w, smoothstep(f, .2, 1))) + lift * sin(PI * Math.min(1, f * 1.6)) * (1 - f));
        // Meet the hanging lengths, which sit closer to the back of the head, without a step.
        p.z = centre.z + (p.z - centre.z) * lerp(1, (radii.z + .82 * girth) / (radii.z + girth), smoothstep(f, .3, 1));
        if (i === 5 && !tucked) p.copy(hang(angle, p.y, w));
        curve.push(i < (tucked ? 2 : 4) ? p : m.clear(p, thickness + (i < 5 ? 5 : 9)));
      }
      const start = centre.y - 14, drop = start - hem, rows = Math.max(4, Math.round(drop / 8)), fall = [];
      for (let i = 1; i <= rows; i++) {
        const f = i / rows, y = start - drop * f, loose = tucked ? smoothstep(chin + 62 - y, 0, 70) : 1;
        const p = hang(tucked ? lerp(behind, angle, .25 * loose) : angle + wander * f, y, tucked ? lerp(close, full, loose) : w, !tucked);
        // Ends that turn under towards the neck, or flick out and up.
        const tip = smoothstep(f, .6, 1), out = v(p.x, 0, p.z - centre.z).normalize();
        p.addScaledVector(out, turn > 0 ? turn * 15 * tip * tip : turn * 11 * tip);
        if (turn > 0) p.y += 7 * turn * tip ** 3;
        const along = v(-out.z * side, 0, out.x * side);
        const swell = bend * wave.depth * smoothstep(f, onset - .3, onset + .6);
        const a = tau * (drop * f) / (wave.length * stretch) + phase;
        fall.push(p.addScaledVector(along, swell * sin(a)).addScaledVector(out, .3 * swell * cos(a)));
      }
      // Hair that reaches a shoulder sweeps in front of it or behind, as far
      // as it must to pass. Where it cannot pass, it ends on the shoulder.
      const way = abs(angle) < 1.72 ? 1 : -1, blocked = (p, shift) => p.y < m.top(p.x, p.z + way * shift) + 24 + (spec.rigid ? 30 * smoothstep(-p.z, 20, 70) : 0);
      // At the back even a short cut lies over the slope of the neck.
      const most = falls ? 84 : abs(angle) > 2.2 ? 24 : 0, need = fall.map(p => {
        // The solid lob is cut above the shoulders. Let the closest skin
        // point ease its ends clear below, without snapping the hem to
        // whole rows of the coarse shoulder map.
        if (blunt && falls) return 0;
        for (let shift = 0; shift <= most; shift += 6) if (!blocked(p, shift)) return shift;
        return Infinity;
      });
      const stop = need.indexOf(Infinity);
      if (stop >= 0) fall.length = need.length = Math.max(2, stop);
      fall.forEach((p, i) => {
        p.z += way * need.reduce((most, shift, j) => j < i ? most : Math.max(most, shift - (spec.rigid ? .3 : .8) * (p.y - fall[j].y)), 0);
        // The rim of the ear is thin: keep further off it than off the neck.
        // The back and shoulders shift under the hair as the spine twists.
        // An outer layer passes the ear outside the layers under it. Hair that
        // turns with the head alone sweeps over a broad neck.
        curve.push(m.clear(p, thickness + .45 * Math.max(0, full - 7) * smoothstep(p.y, chin + 30, chin + 70) + (p.y > chin + 55 ? (p.z < 15 ? 13 : 11.5) : p.y > chin - 20 ? (p.z > 20 ? 17 : 11) : p.z < -25 ? 21 : 16) + (spec.rigid ? (low ? 15 : 12) * smoothstep(chin + 40 - p.y, 0, 40) : 0)));
      });
      // On high shoulders a lock can plunge deeper into them than clear()
      // reaches. It ends there, lying on the shoulder.
      const under = curve.findIndex((p, i) => i > 5 && [.5, 1].some(f => m.gap(curve[i - 1].clone().lerp(p, f)) < 0));
      if (under > 0) curve.length = under;
      // It rounds the side of the head in a soft bend, without a corner.
      if (!tucked) {
        for (let pass = 0; pass < 4; pass++) for (let i = 3; i < Math.min(9, curve.length - 1); i++) curve[i].multiplyScalar(.5).addScaledVector(curve[i - 1], .25).addScaledVector(curve[i + 1], .25);
        for (let i = 3; i < Math.min(9, curve.length - 1); i++) m.clear(curve[i], thickness + (i < 5 ? 5 : 13));
        taut(curve, 3, curve.length - 1);
        // Keep the crest of a short wave round where it turns in at
        // the jaw. Wide sections otherwise make a fold across the bob.
        if (round) {
          steps = Math.ceil(1.2 * steps);
          for (let pass = 0; pass < 2; pass++) for (let i = 6; i < curve.length - 1; i++) {
            curve[i].multiplyScalar(.5).addScaledVector(curve[i - 1], .25).addScaledVector(curve[i + 1], .25);
          }
          // All locks leave the head at one height. A corner there would
          // catch the light as a line right across the back.
          // Beside the ears they still have to pass the rim.
          const ease = .25 * smoothstep(abs(angle), 2.15, 2.5);
          if (ease) for (let pass = 0; pass < 8; pass++) for (let i = 4; i < Math.min(11, curve.length - 1); i++) {
            m.clear(curve[i].multiplyScalar(1 - 2 * ease).addScaledVector(curve[i - 1], ease).addScaledVector(curve[i + 1], ease), thickness + 9);
          }
        }
      }
      const curve3 = new CatmullRomCurve3(curve, false, 'centripetal'), path = t => curve3.getPoint(t), spots = spaced(path);
      // Lean each section on its neighbour like a shingle, so their edges
      // don't line up into slats. Against the body they lie flat and narrow.
      const lean = p => {
        const r = radial(p);
        return m.flat(p, r.add(v(-r.z, 0, r.x).multiplyScalar(tilt * smoothstep(centre.y + 20 - p.y, 0, 50))));
      };
      const room = Array.from({ length: 17 }, (_, i) => lerp(.7, 1, smoothstep(m.gap(path(i / 16)), thickness + 8, thickness + 26)));
      const free = s => smoothstep(room[Math.round(16 * s)], .7, 1);
      const root0 = tucked && from ? .3 : .62, fan = t => (root0 + (1 - root0) * smoothstep(t, 0, root0 < .5 ? .3 : .12)) * lerp(room[Math.floor(t * 16)], room[Math.ceil(t * 16)], t * 16 % 1);
      const deep = t => thickness * (.35 + .65 * smoothstep(t, 0, .3));
      // At the lower level lock() keeps a quarter of the rows for the backing.
      // Give it enough to follow the curve of the head.
      const rows4 = low ? Math.max(steps, Math.ceil(curve3.getLength() / (tucked || spec.rigid ? 5 : 9))) : steps;
      if (facing && !tucked && cards && !low) width *= .72;
      // The roots on either side overlap at the part. Give each its full
      // width within a few millimetres, even at the coarsest level.
      const rowsAlong = blunt ? rows4 + (low ? 2 : 1) : rows4;
      const intervals = low ? Math.ceil(rowsAlong / 2) : rowsAlong;
      const station = blunt ? s => s === 0 ? 0 : lerp(.008, 1, spots.at((s * intervals - 1) / (intervals - 1))) : spots.at;
      const guide = lock(lengths, low, path, rowsAlong, lean, t => {
        const tipped = smoothstep(t, cards ? .6 : .7, 1), body = cards || blunt ? 1 : 1 - .75 * smoothstep(t, .82, 1.02);
        const spread = blunt ? 1 + .12 * smoothstep(t, .3, .7) - .2 * taper * tipped : 1 - taper * tipped;
        return [width * fan(t) * spread * body, deep(t) * (1 - .6 * taper * tipped) * body];
      }, 14, feather * free(1), key, cards && from ? 6 : 0, station, { blunt });
      // The first lock narrows at the face. Where it sweeps across the
      // forehead, lay a few smaller bundles between it and the next lock.
      // Match the scalp knots of the two curves, before their waves diverge.
      if (cards && overlap) {
        const along = t => 4 * t / (curve.length - 1);
        if (facing) fringeEdge = t => path(along(t));
        else {
          const weave = generator(spec.seed + 89), count = low ? 3 : 6;
          for (let j = 0; j < count; j++) {
            const across = (j + .5) / count, phase = tau * weave();
            lengths.cards.ribbon(low ? 7 : 14, j % 2, t => {
              const a = fringeEdge(t), b = path(along(t)), span = b.clone().sub(a);
              const p = a.lerp(b, across + .06 * sin(phase + 5 * t));
              const out = radial(p).normalize();
              p.addScaledVector(out, 1 + .6 * sin(phase + 3 * t));
              span.addScaledVector(out, -span.dot(out)).normalize();
              const half = (low ? 7 : 5) * (.4 + .6 * sin(PI * t));
              return u => p.clone().addScaledVector(span, half * u);
            }, guide, along, weave);
          }
        }
      }
      if (facing && !tucked) yield* temple(lengths.cards, fit, path, guide, side, width, spec.seed + side);
      const surface = s => deep(s) + .8;
      if (fine) fibres(lengths, low, path, lean, key, random, steps, { lanes: [0, 1, 2], half: 4.2, reach: 1.15 * width, room: fan, rise: surface, lift: 1.2, drift: 1.6, over: .4 * feather, calm: free, rows: spots, ...fine });
      if (stray) fibres(lengths, low, path, lean, key, random, steps, { lanes: [3, 2, 3], half: 4, reach: 1.4 * width, room: fan, rise: surface, lift: 1.8, drift: 1.2, from: .34, to: .45, over: feather, calm: free, rows: spots, ...stray });
    }

    // The parting runs from behind the hairline to the back of the crown.
    // No head of hair is symmetric: even a centre parting sits a little to
    // one side, and the side it falls away from is fuller.
    const fuller = -Math.sign(offCentre);
    for (const layer of spec.layers) {
      const { from = 'part', first = .84, last = PI - .07, span = [0, 1], groups = 4 } = layer;
      // The short underlayer starts at the same height all the way round.
      // At crowd detail carry a single overlapping layer from part to hem
      // so those roots cannot form a ledge across the outside of the cut.
      if (blunt && from !== 'part') continue;
      const sections = layer.count + (blunt ? 4 : 0);
      for (const side of [-1, 1]) for (let i = 0, count = sections + (side === fuller && from === 'part' ? 1 : 0); i < count; i++) {
        const u = (i + .5) / count, jitter = random() - .5, shift = random() - .5, length = random() - .5;
        const angle = side * lerp(first, blunt ? PI - .01 : last, u + .3 * jitter / count);
        const heavy = side === fuller && spec.part;
        const root = from === 'part'
          ? part(lerp(span[0], span[1], u)).add(blunt ? v(-.035 * side, 0, .008 * jitter) : v(side * (.012 + .03 * (i % 2)) + .02 * shift, 0, .03 * jitter))
          : dir(angle, from + .05 * shift);
        yield;
        yield* strand({
          root, angle, facing: i === 0 && from === 'part', overlap: layer.overlap && heavy && i < 2,
          key: side + ':' + Math.min(groups - 1, Math.floor(u * groups)),
          w: (layer.volume ?? spec.volume) + (blunt ? .8 : 2.5) * (i % 2 ? 1 : -1) + 1.5 * shift + 1.2 * side * fuller, lift: layer.lift ?? (blunt ? 4 : 0),
          // A slightly longer point in front, with an even line around the
          // back. Following the hollow below the nape turns the ends up.
          hem: layer.hem(abs(angle), m) + (layer.ragged ?? 4) * length * (blunt ? .3 : 1) + (blunt && layer.falls ? 31 - 11 * smoothstep(cos(angle), -.15, .65) : 0), falls: layer.falls,
          width: layer.width * (blunt ? 1.13 + .22 * jitter : 1 + .6 * jitter), thickness: layer.thickness ?? 3.6, taper: layer.taper ?? .5,
          turn: typeof layer.turn === 'function' ? layer.turn(i, side) : layer.turn ?? 0,
          phase: 2.4 * sin(2.3 * angle + spec.seed) + 2.6 * shift + (layer.phase ?? 0), stretch: 1 + .3 * length, bend: (layer.bend ?? 1) * (1 + .5 * jitter), onset: .3 * jitter,
          feather: layer.feather ?? 16, steps: layer.steps ?? 30, sweep: heavy ? (layer.sweep ?? 0) * (1 - u) ** 2 : 0,
          from: from === 'part' ? 0 : .12, tilt: .1 * side * (i % 2 ? 1 : -.4), fine: layer.fine, stray: layer.stray, wander: (blunt ? .045 : .18) * (random() - .5),
        });
      }
    }
    spec.fringe?.({ lengths, fit, low, m, random, cards, radial, hang });
    if (!cards) return;
    // The locks are fitted along their centres. Bring the edges of their ends
    // out as well, and the rows above them part of the way, so that no hair kinks.
    yield;
    const { positions, uv } = lengths.cards;
    for (const { start, across, rows } of cardsOf(uv)) for (let j = 0; j < across; j++) {
      const at = r => 3 * (start + r * across + j), move = v();
      for (let r = rows - 1; r > 0; r--) {
        const p = v().fromArray(positions, at(r)), from = p.clone(), wanted = uv[2 * (start + r * across) + 1] >= .7 && p.y <= chin;
        if (wanted) m.clear(p, 8);
        p.sub(from);
        if (p.length() < .75 * move.length()) p.copy(move).multiplyScalar(.75);
        move.copy(p);
        if (move.lengthSq() > .01) m.clear(from.add(move), 5).toArray(positions, at(r));
      }
    }
    crown.parting = Array.from({ length: 25 }, (_, i) => offset(part(i / 24), 0));
    // Baby hairs at the open brow and down the front of the sideburns.
    // The lengths hide the nape.
    yield* fringe(crown, fit, low, { seed: spec.seed + 7, crown: 7, bands: { ...(!spec.fringe && { brow: [0, .98] }), sideburn: [.99, 1.13] } });
    // Comb the roots away from the parting on both sides. The fuller side
    // grows from just beyond the line and lies over it, so that the thin
    // roots of the two falls don't leave a seam of bare cap between them.
    const flat = (p, half) => {
      const n = p.clone().sub(centre).normalize(), along = v(0, 0, 1).addScaledVector(n, -n.z).normalize();
      return u => p.clone().addScaledVector(along, half * u);
    };
    const stations = low ? 16 : 34, begin = spec.fringe === fullFringe ? .06 : 0;
    for (let i = 0; i < stations; i++) for (const side of [-1, 1]) {
      const s = lerp(begin, .97, (i + random()) / stations), reach = .4 + .25 * random(), slant = .14 * (random() - .5);
      const from = part(s), half = 4.5 + 2 * random();
      crown.cards.ribbon(low ? 4 : 8, i % 2, t => {
        const d = from.clone().add(v(side * (reach * t - (side === fuller ? .11 : .012)), -.3 * reach * t * t, slant * t));
        return flat(offset(d, 5.8 + 1.6 * smoothstep(t, 0, .6)), half * (.5 + .5 * smoothstep(t, 0, .3)));
      });
    }
    yield* measureSkin(figure, fit);
    if (!spec.fringe || spec.tuck) yield* brow(crown, figure, fit, low, { part: .55 * offCentre, seed: spec.seed + 31, tuck: spec.fringe && spec.tuck });
    // On the tucked side nothing hangs over the temple, so the hair that
    // grows there shows: it combs back from the hairline over the ear.
    const above = skinOf(figure, fit).ear.upper + .05;
    if (spec.tuck) for (let i = 0, count = low ? 18 : spec.fringe ? 120 : 56; i < count; i++) {
      let a = lerp(.9, 1.62, random()), h = lerp(hairlineHeight(spec.tuck * a) - .01, .74, random() ** 1.8);
      // Under curtain bangs it starts where they cover it, or at the hairline.
      if (spec.fringe && i % 3) {
        h = lerp(.08, .78, (i + random()) / count);
        for (a = lerp(.86, .24, smoothstep(h, .08, .72)) + .34 * random() ** 1.2; a < 1.4 && h < hairlineHeight(spec.tuck * a) + .02;) a += .02;
      }
      // Over the ear they lie on one another down to the shell, not in one line.
      const swept = .75 + .25 * random(), least = above + .11 * random() ** 1.5, half = 4 + 5 * random(), { uv, colors } = crown.cards, start = colors.length / 3;
      crown.cards.ribbon(low ? 4 : 9, i % 6 === 5 ? 3 : i % 6 === 4 ? 2 : i % 2, t => {
        const turn = a + swept * t, p = offset(dir(spec.tuck * turn, Math.max(h - .05 * t, least * smoothstep(turn, 1.25, 1.55))), low ? 5.8 + 2 * smoothstep(t, 0, .4) : 2.5 + 5.3 * smoothstep(t, 0, .3));
        const n = p.clone().sub(centre).normalize(), up = v(0, 1, 0).addScaledVector(n, -n.y).normalize();
        return u => p.clone().addScaledVector(up, half * (.5 + .5 * smoothstep(t, 0, .45)) * u);
      });
      // Their roots show, one behind the other. They are no darker than the rest.
      for (let k = start; k < colors.length / 3; k++) {
        const lit = 1 + .7 * (1 - smoothstep(uv[2 * k + 1], 0, .2));
        for (let c = 0; c < 3; c++) colors[3 * k + c] *= lit;
        uv[2 * k + 1] = lerp(.1, 1, uv[2 * k + 1]);
      }
    }
    // Behind the end of the parting the falls turn about a whorl. Hair from
    // in front of it lies back across the crown and leaves no scalp bare.
    for (let i = 0, count = low ? 10 : 24; i < count; i++) {
      const from = part(lerp(.72, 1, random())), to = dir(PI + lerp(-1.3, 1.3, (i + random()) / count), .25), half = 5 + 3 * random();
      crown.cards.ribbon(low ? 4 : 8, i % 2, t => {
        const p = offset(from.clone().lerp(to, .12 + .5 * t), 6 + 1.2 * sin(PI * t));
        const n = p.clone().sub(centre).normalize(), across = to.clone().cross(n).normalize();
        return u => p.clone().addScaledVector(across, half * (.5 + .5 * smoothstep(t, 0, .3)) * u);
      });
    }
  };
}

// A soft full fringe. It grows from the whole front of the crown, so rows of
// thin locks start at three depths and comb forward to the brows.
function fullFringe({ lengths, fit: { offset }, low, random, cards, radial }) {
  for (const [row, count] of [7, 8, 8].entries()) for (let i = 0; i < count; i++) {
    const u = (i + .5) / count * 2 - 1, jitter = random() - .5, length = random();
    const a = .74 * u + (cards ? .08 : .035) * jitter, tip = .02 + .035 * length + .10 * u * u + .025 * row;
    const z = [.48, .64, .77][row], x = sin(a) * [.5, .6, .62][row];
    const root = v(x, sqrt(1 - x * x - z * z), z), brow = dir(a, .42);
    const curve = new CatmullRomCurve3([
      offset(root, 6),
      offset(root.clone().lerp(brow, .5), 9 - .7 * row),
      offset(brow, 9 - .6 * row),
      offset(dir(a, .2), 8.5 - .3 * row),
      offset(dir(a + .03 * jitter, tip), 8),
    ], false, 'centripetal'), path = t => curve.getPointAt(t), key = 'fringe' + Math.floor((u + 1) * 1.49);
    const width = [9, 8.5, 7.5][row] + 3 * jitter, steps = low ? 20 : 16 - 2 * row;
    lock(lengths, low, path, steps, radial, t => {
      const fan = .3 + .7 * smoothstep(t, 0, .25), tipped = smoothstep(t, .5, 1);
      const spread = cards ? 1 - .2 * tipped : 1 + .22 * tipped;
      return [width * fan * spread, 2.4 * (.5 + .5 * fan) * (1 - .4 * tipped)];
    }, 12, 9, key, 0, undefined, { blunt: true });
    fibres(lengths, low, path, radial, key, random, steps, { count: 3, lanes: [2, 3, 2], half: 3.4, reach: 1.3 * width, rise: () => 2.6, lift: 1.5, drift: 1.5, from: .3, to: .35, over: 7 });
  }
}

// Bangs that part in the middle and sweep out to both sides of the face.
// The ones nearest the parting are the shortest and end over the brows. The
// longest end `reach` millimetres above the chin, turning out by the cheek.
const curtain = ({ reach, count }) => ({ lengths, fit: { centre, offset }, low, m, random, cards, radial, hang }) => {
  for (const side of [-1, 1]) for (let i = 0; i < count; i++) {
    const u = (i + .5 + .5 * (random() - .5)) / count, jitter = random() - .5, length = random();
    const z = lerp(.82, .5, u), x = side * (.03 + .08 * u), start = centre.y - 24;
    const end = m.chin + reach + 26 * length + (centre.y - m.chin - reach) * (1 - u) ** 1.3, out = .78 + .34 * u + .08 * jitter;
    const curve = [
      offset(v(x, sqrt(1 - x * x - z * z), z), 6.5),
      offset(dir(side * (.08 + .12 * u), .66 - .08 * u), 10.5),
      offset(dir(side * (.26 + .2 * u), .36), 10.5),
      offset(dir(side * (.46 + .24 * u + .05 * jitter), .1 + .06 * length), 9.5),
    ];
    const rows = Math.round((start - end) / 9);
    for (let k = 0; k <= rows; k++) {
      const f = rows ? k / rows : 1, p = hang(side * lerp(.62 + .22 * u, out, f ** 1.3), lerp(start, end, f), 8 + 3 * length + 3 * f + 4 * f ** 3);
      curve.push(m.clear(p, 12));
    }
    const curve3 = new CatmullRomCurve3(curve, false, 'centripetal'), path = t => curve3.getPointAt(t), key = 'bang' + side;
    const width = 7 + 3 * jitter, steps = low ? 28 : 22;
    lock(lengths, low, path, steps, radial, t => {
      const fan = .4 + .6 * smoothstep(t, 0, .15), tipped = smoothstep(t, .5, 1);
      const body = cards ? 1 : 1 - .7 * smoothstep(t, .85, 1.02);
      return [width * fan * (1 - .6 * tipped) * body, 2.3 * (.5 + .5 * fan) * (1 - .4 * tipped) * body];
    }, 12, 10, key);
    fibres(lengths, low, path, radial, key, random, steps, { count: 3, lanes: [1, 2, 2], half: 4, reach: 1.3 * width, rise: () => 2.6, lift: 1.5, drift: 2, to: .3, over: 5 });
    fibres(lengths, low, path, radial, key, random, steps, { count: 2, lanes: [3], half: 4, reach: 1.6 * width, rise: () => 3, lift: 5, drift: 4, from: .4, to: .4, over: 9 });
  }
};

const fine = { count: 4, half: 5.5 }, stray = { count: 2 };
// Under each cut lies a curtain of broad flat sections from a ring of roots
// above the ears. It gives the hem its weight and closes the gaps between
// the narrower locks that fall over it from the parting.
const under = { from: .34, count: 8, first: 1.0, width: 21, thickness: 3, steps: 16 };
const specs = {
  french_bob: {
    seed: 11, volume: 13, fringe: fullFringe, blunt: true,
    layers: [
      { ...under, hem: (a, m) => m.chin + 20, taper: .12, turn: -.4, ragged: 3, volume: 7, feather: 7, steps: 14 },
      { count: 19, first: .8, span: [.24, 1], hem: (a, m) => m.chin + 23, width: 12, taper: .1, turn: -.5, ragged: 4, feather: 8, steps: 20,
        fine: { ...fine, to: .05 }, stray },
    ],
  },
  wavy_bob: {
    seed: 37, part: .3, volume: 16, wave: { length: 104, depth: 10, phase: .8, round: true },
    layers: [
      { ...under, hem: (a, m) => m.chin + 8, taper: .4, turn: .15, ragged: 8, volume: 9.5, feather: 12, steps: 18, bend: .8 },
      { count: 18, hem: (a, m) => m.chin + 10, width: 11, taper: .5, turn: .2, ragged: 12, feather: 14, steps: 28, sweep: .16, overlap: true,
        fine: { count: 5, half: 4, drift: 2.5 }, stray: { count: 2 } },
    ],
  },
  lob: {
    seed: 23, volume: 12, blunt: true, wave: { length: 150, depth: 2 },
    layers: [
      { ...under, hem: (a, m) => m.shoulder - 8, taper: .25, turn: -.25, ragged: 5, volume: 6.5 },
      { count: 19, hem: (a, m) => m.shoulder - 3, falls: true, width: 12.5, taper: .35, turn: -.35, ragged: 7, steps: 28, fine, stray },
    ],
  },
  shag: {
    seed: 53, volume: 15, wave: { length: 96, depth: 6 }, fringe: curtain({ reach: 86, count: 7 }),
    layers: [
      { ...under, from: .30, hem: (a, m) => m.shoulder + 10, width: 17, taper: .6, turn: .8, ragged: 16, volume: 8.5 },
      { count: 15, first: .76, span: [.04, 1], hem: (a, m) => lerp(m.chin, m.shoulder, .45), width: 12, taper: .65, turn: i => i % 2 ? .9 : .3,
        ragged: 20, steps: 17, lift: 2, fine: { ...fine, count: 3 }, stray },
      { count: 8, first: 1.0, span: [.3, 1], hem: (a, m) => m.chin + 34, width: 13, taper: .65, turn: .7, ragged: 14, volume: 20, lift: 4, steps: 12,
        fine: { ...fine, count: 3 }, stray },
    ],
  },
  shoulder_layers: {
    seed: 67, part: -.28, volume: 15, wave: { length: 130, depth: 4 },
    layers: [
      { ...under, hem: (a, m) => m.shoulder + 6, taper: .4, turn: i => i % 2 ? .6 : -.5, ragged: 8, volume: 8.5 },
      { count: 16, hem: (a, m) => m.shoulder + 14, falls: true, width: 12.5, taper: .45, turn: i => i % 3 ? -.6 : .7, ragged: 12, steps: 28, sweep: .14, fine, stray },
      { count: 7, first: .9, span: [.05, .9], hem: (a, m) => m.chin - 4, width: 12.5, taper: .55, turn: i => i % 2 ? .8 : -.5, ragged: 14, volume: 20, steps: 20,
        fine: { ...fine, count: 3 }, stray },
    ],
  },
  curtain_bangs: {
    seed: 83, volume: 13, wave: { length: 140, depth: 3 }, fringe: curtain({ reach: 70, count: 8 }), tuck: 1,
    layers: [
      { ...under, hem: (a, m) => m.shoulder - 8, taper: .35, turn: -.3, ragged: 8, volume: 7 },
      { count: 18, first: .78, span: [.05, 1], hem: (a, m) => m.shoulder - 2, falls: true, width: 12.5, taper: .45, turn: -.4, ragged: 10, steps: 28, fine, stray },
    ],
  },
};

const tints = { french_bob: '#231917', wavy_bob: '#a98a5c', lob: '#4f3426', shag: '#3a2d26', shoulder_layers: '#7a5743', curtain_bangs: '#6c5a49' };
// The kit's rule for free lengths, but with all of the weight on the upper
// spine by the time hair reaches the shoulders of this figure. On a short
// neck a turn of the head would otherwise drag the ends through them.
const weigh = ({ shoulder }) => (x, y, z) => {
  const back = smoothstep(-z, 0, 100);
  return smoothstep(-y, 38 - 38 * back + 36 * smoothstep(z, 0, 40), Math.min(169, 22 - shoulder) - 18 * back);
};
function style(id, spec) {
  return defineStyle(id, cut(spec, weigh), { overEars: true, tint: tints[id], tips: { french_bob: 14, wavy_bob: 24, lob: 18 }[id], structure: spec.wave?.depth > 3 ? 'wavy' : 'straight', follicles: scalpOf(spec) });
}
export const styles = Object.fromEntries(Object.entries(specs).map(([id, spec]) => [id, style(id, spec)]));
// The chin bob of the first release, cut the same way: a parting just off
// centre and a blunt line at the chin that curls in. It rides on the head, so
// it ends higher where a shoulder would turn into it.
const clearing = m => 1.2 * Math.max(0, m.rounding - m.chin + 13);
const bob = {
  seed: 29, volume: 14, wave: { length: 150, depth: 1.5 }, rigid: true,
  layers: [
    { ...under, count: 10, hem: (a, m) => m.chin + 4 + clearing(m), taper: .08, turn: -.5, ragged: 3, volume: 7.5, feather: 7, steps: 28 },
    { count: 19, hem: (a, m) => m.chin + 8 + clearing(m), width: 12, taper: .1, turn: -.6, ragged: 4, feather: 9, steps: 32, fine: { ...fine, to: .08 }, stray },
  ],
};
export const classics = { bob: defineStyle('bob', cut(bob), { overEars: true, tint: '#9c4c30', tips: 14, weight: () => 0, follicles: scalpOf(bob) }) };
export const catalog = [
  { id: 'french_bob', label: 'French bob with fringe', group: 'medium', family: 'female', color: tints.french_bob },
  { id: 'wavy_bob', label: 'Wavy bob, side part', group: 'medium', family: 'female', color: tints.wavy_bob },
  { id: 'lob', label: 'Sleek long bob', group: 'medium', family: 'female', color: tints.lob },
  { id: 'shag', label: 'Shag with curtain fringe', group: 'medium', family: 'male', color: tints.shag },
  { id: 'shoulder_layers', label: 'Shoulder-length layers', group: 'medium', family: 'female', color: tints.shoulder_layers },
  { id: 'curtain_bangs', label: 'Mid-length with curtain bangs', group: 'medium', family: 'female', color: tints.curtain_bangs },
];
