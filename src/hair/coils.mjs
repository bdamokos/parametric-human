// Curly and coily hair: an afro, short curls, a curly bob, long ringlets,
// locs and a twist-out. The curl is in the geometry, as bands wound around
// the centreline of each lock, and in the fibres of its own strand atlas.
import { CatmullRomCurve3, Color, MathUtils, Quaternion } from 'three';
import { eyewearIds, frameParts, wearsGlasses } from '../accessories/eyewear-ids.mjs';
import { lift, measure, trace } from './drape.mjs';
import { worldPoint } from '../math.mjs';
import { contract } from '../contract.mjs';
import { fittedPositions } from '../garment.mjs';
import { generator, strandCards } from '../strands.mjs';
import { measureLine, measureSkin, scalpOf, settle } from './short.mjs';
import { made } from '../shared/pose-grid.mjs';
import { cap, defineStyle, fringe, fringeBands, generatedHair, hairlineHeight, tau, v } from './kit.mjs';
import { compress, pressures, sag, under } from './cover.mjs';
import { hairlineCover } from './scalp.mjs';
import { strandMaterial } from './shading.mjs';
import { keep } from './thin.mjs';

// Ringlets that reach the neck hide the ears and the nape.
const open = { brow: fringeBands.brow, sideburn: fringeBands.sideburn };

const { sin, cos, abs, sqrt, min, max, PI } = Math, { lerp, smoothstep } = MathUtils;
// The coily edge brings its own temples and sideburns.
const cropped = { brow: fringeBands.brow, nape: [2.34, PI] };

const strands = kind => (id, color, studio, own) => strandMaterial(id, color, studio, own, { kind, ...(kind === 'matted' && { width: .8 }) });

// A place on the scalp: `turn` around the head from the front, `t` from the
// top of the crown to the hairline, `lift` millimetres above the skin.
function direction(turn, t) {
  const arc = t * Math.acos(hairlineHeight(turn));
  return v(sin(arc) * sin(turn), cos(arc), sin(arc) * cos(turn));
}
const place = (fit, turn, t, lift) => fit.offset(direction(turn, t), lift);

// Frames along a centreline that turn as little as the curve allows.
// `facing` sets the first normal.
function sweep(path, stops, facing) {
  let normal = facing;
  return stops.map(t => {
    const p = path(t), tangent = path(min(t + .004, 1)).sub(path(max(t - .004, 0))).normalize();
    const last = normal ?? (abs(tangent.y) < .8 ? v(0, 1, 0) : v(1, 0, 0));
    normal = last.clone().addScaledVector(tangent, -last.dot(tangent)).normalize();
    return { t, p, tangent, normal, binormal: tangent.clone().cross(normal) };
  });
}

// One card with a single row of quads, toned like the cards of strandCards.
// Each row is { centre, across, t }: V runs from the root to the tip and `t`
// is how far along its guide chain the row sits. `root` is the tone at the root.
function strip(cards, random, lane, rows, guide = -1, root = .48) {
  const { positions, triangles, colors, uv, bind } = cards;
  const flip = random() < .5, warmth = .97 + .06 * random();
  const tone = 1.15 + .55 * random(), light = tau * random();
  rows.forEach(({ centre, across, t }, i) => {
    const start = positions.length / 3, s = i / (rows.length - 1);
    const value = tone * lerp(root, 1, smoothstep(s, 0, .24)) * (1 + .06 * sin(7 * s + light));
    for (const u of [0, 1]) {
      positions.push(...centre.clone().addScaledVector(across, 2 * u - 1).toArray());
      bind.push(guide, guide < 0 ? 0 : t);
      uv.push((lane + (flip ? 1 - u : u)) / 4, s);
      colors.push(value * warmth, value, value / warmth);
    }
    if (i) triangles.push(start - 2, start - 1, start, start - 1, start + 1, start);
  });
}

// Strand cards of a live scene, short of the finest.
const plain = ({ cards }) => !!cards && !cards.studio;

// A ringlet winds around a guide. Hanging locks start side by side on the scalp,
// facing `facing`, and its weight keeps the coil open over the first
// `stretch` of its length. With `trail` the bands are strands of one curl
// instead of separate coils: a second close behind the first and thinner
// strays after it. With a `key` it swings on a guide chain. `core` is the
// inner bundle of a hanging lock, visible through the gaps between turns.
function ringlet(hair, low, random, path, { length, radius, pitch, band, key, facing, bands = 2, trail = false, stretch = 0, core = false, lane = 0, facets = 6 }) {
  // Without the fine detail one broad band stands for all the strands of a curl.
  const broad = bands > 1 && !low && plain(hair) ? 1.25 : 1;
  if (broad > 1) bands = trail ? 1 : bands - 1;
  const guide = key === undefined ? -1 : hair.guide(key, path), solid = !hair.cards;
  const open = t => stretch ? .45 + .55 * smoothstep(t, .02, stretch) : 1;
  // Space the frames evenly around the coil instead of along the lock.
  const samples = 40, wound = [0];
  for (let i = 1; i <= samples; i++) wound.push(wound[i - 1] + open((i - .5) / samples) / samples);
  const turns = length / pitch * wound[samples];
  const spiral = solid ? (low ? 8 : 9) : low ? 9 : plain(hair) ? 20 : 26;
  const steps = trail ? spiral : low ? 5 : plain(hair) ? min(facets, 6) : facets;
  const n = max(4, Math.ceil(turns * steps));
  const stops = [], hand = random() < .5 ? -1 : 1, start = stretch ? 0 : tau * random();
  for (let i = 0; i <= n; i++) {
    const target = wound[samples] * i / n;
    let k = 1;
    while (k < samples && wound[k] < target) k++;
    stops.push(min(1, (k - 1 + (target - wound[k - 1]) / (wound[k] - wound[k - 1])) / samples));
  }
  const frames = sweep(path, stops, facing);
  // No curl is a machined spring. Its girth and its turns wander.
  const wander = trail ? [random(), random(), random()].map(value => tau * value) : null;
  const uneven = t => wander ? .79 + .18 * sin(wander[0] + length * t / 27) + .1 * sin(wander[1] + length * t / 13) : 1;
  const ahead = t => wander ? 1.35 * sin(wander[2] + length * t / 31) * smoothstep(t, 0, .2) : 0;
  const girth = t => (stretch ? open(t) : smoothstep(t, -.08, .14)) * (1 - .3 * smoothstep(t, .8, 1)) * uneven(t);
  const half = t => .5 * band * (low ? 1.45 : 1) * smoothstep(t, -.1, .08) *
    (trail ? 1 - (solid ? .55 : .82) * smoothstep(t, .72, 1) : 1 - .55 * smoothstep(t, .65, 1));
  function wind(k) {
    const count = solid || low ? 1 : bands, stray = trail ? min(k, 2) : 0;
    const behind = trail ? [0, .48, 1.65][stray] : tau * k / count, slim = [broad, .85, .6][stray];
    const centres = frames.map(({ t, p, normal, binormal }, i) => {
      const a = start + hand * (tau * turns * i / n + behind * open(t) + ahead(t));
      const radial = normal.clone().multiplyScalar(cos(a)).addScaledVector(binormal, sin(a));
      const aside = (k - (count - 1) / 2) * 1.3 * band * (1 - open(t));
      return { t, radial, centre: p.clone().addScaledVector(radial, (1 - .1 * stray) * radius * girth(t)).addScaledVector(binormal, aside) };
    });
    // Ease the short, tight bends where the guide crosses the crown or
    // rests on the shoulder. Leave the root and the tip on the guide.
    if (trail && !low && !solid) {
      const points = centres.map(({ centre }) => centre);
      for (let i = 1; i < n; i++) centres[i].centre = points[i].clone().multiplyScalar(.5)
        .addScaledVector(points[i - 1], .25).addScaledVector(points[i + 1], .25);
    }
    // Transport the section along the curl itself. Projecting the broad
    // face from the guide at every row pinches and flips it wherever the
    // hair turns nearly across the guide.
    const rotation = new Quaternion();
    let up = frames[0].normal, last = frames[0].tangent;
    return centres.map(({ t, radial, centre }, i) => {
      const course = centres[min(i + 1, n)].centre.clone().sub(centres[max(i - 1, 0)].centre).normalize();
      if (trail) {
        up = up.clone().applyQuaternion(rotation.setFromUnitVectors(last, course));
        last = course;
        const roll = .95 * k + .65 * sin(wander[0] + t * length / 36) + t * 1.5;
        radial = up.clone().applyAxisAngle(course, roll);
      }
      const across = v().crossVectors(course, radial).normalize().multiplyScalar(slim * half(t));
      return { t, radial, centre, across };
    });
  }
  if (solid) {
    wind(0).forEach(({ t, radial, centre, across }, i) => {
      const end = i === 0 || i === n;
      hair.follow(guide, t);
      hair.row(end ? 1 : 4, angle => end ? centre
        : centre.clone().addScaledVector(across, sin(angle)).addScaledVector(radial, .54 * half(t) * cos(angle)), i === 0);
    });
    hair.follow(-1);
    return;
  }
  const first = wind(0);
  for (let k = 0; k < (low ? 1 : bands); k++) strip(hair.cards, random, trail ? min(lane + k, 3) : (lane + k) % 3, k ? wind(k) : first, guide);
  if (!core) return;
  // The inside of the lock follows the turn too. A straight opaque rod
  // through its centre would show through every loop beside the cheek.
  const inner = first.flatMap(({ t, centre, radial, across }, i) => {
    if (i % 2 && i !== n) return [];
    return [{ t, centre: centre.lerp(frames[i].p, .36), across: radial.multiplyScalar(.82 * across.length()) }];
  });
  // The tint of an inner strand must not change the path or guide of
  // the next lock. Reuse this curl's phase for its colour variation.
  strip(hair.cards, generator(Math.floor(wander[0] * 1e6)), 1, inner, guide);
}

// The dark body of a mass of coils, `depth(turn, t)` millimetres off the
// scalp. It closes the gaps between the clumps and gives them depth.
function mass(hair, fit, low, depth, shade, relief, brow) {
  const count = low ? 40 : 64, rows = low ? 9 : 18;
  const lumps = (turn, t) => sin(9 * turn + 4 * sin(7 * t)) * sin(13 * t + 3 * sin(5 * turn));
  hair.row(1, () => place(fit, 0, 0, depth(0, 0)), true, () => shade);
  // At the temples and behind the ears only the nap and the follicles show.
  // Nor does it reach the measured hairline, where fine tufts take over.
  const { outline } = scalpOf(fit.figure, fit), near = turn => Math.acos(min(.98, outline(turn) + .15)) / Math.acos(hairlineHeight(turn));
  const end = angle => min(near(tau - angle), reach(angle)), reach = angle => { const a = min(angle, tau - angle); return .93 - max(.21 * templeTurn(a), .13 * behindEar(a)) - (low ? .07 * smoothstep(a, 2.4, 2.9) : 0); };
  // The neck slides under the lower edge at the back.
  const least = (angle, k) => 2.5 + (low ? 4 * smoothstep(min(angle, tau - angle), 2.2, 2.7) * smoothstep(k / rows, .5, .8) : 0);
  for (let k = 1; k <= rows; k++) {
    const at = angle => end(angle) * k / rows;
    hair.row(count, angle => {
      const a = tau - angle, t = at(angle), room = least(angle, k);
      if (k < rows) return place(fit, a, t, max(room, depth(a, t) * (1 + relief * lumps(a, t))));
      const p = place(fit, a, t, room);
      if (!brow) return p;
      // Hug the brow under the sparse front curls. Keep the solid edge
      // above the drop into the sideburn, where the nap takes over.
      const y = max(hairlineHeight(0) + .075, outline(a) + .04), r = sqrt(1 - y * y);
      return p.lerp(brow.at(v(r * sin(a), y, r * cos(a)), .6), smoothstep(cos(a), .28, .68));
    }, false, angle => shade * (1 + .22 * lumps(tau - angle, at(angle))));
  }
}

const templeTurn = a => smoothstep(a, .73, .97) * (1 - smoothstep(a, 1.1, 1.28));
const behindEar = a => smoothstep(a, 1.59, 1.96) * (1 - smoothstep(a, 2.33, 2.53));

// Overlapping flat tufts all over that body, so that no bare patch of it shows
// between the coils.
function shingles(hair, fit, low, random, depth) {
  const columns = low ? 30 : 44, rings = low ? 4 : 6;
  const stops = low ? [0, .2, .4, .6, .8, 1] : [0, .33, .67, 1];
  for (let k = 0; k < rings; k++) for (let i = 0; i < columns; i++) {
    const top = .9 * k / rings, from = max(.02, top - .05 * random()), to = min(.9, top + .9 / rings + .05 + .05 * random());
    // Fewer meet at the crown.
    if (i % 3 && k === 0 || i % 2 && k === 1) continue;
    const share = k === 0 ? 3 : k === 1 ? 2 : 1, turn = (i + .5 * (k % 2) + .3 * (random() - .5)) / columns * tau - PI, half = 1.5 * share * PI / columns, lean = 1.3 * (random() - .5);
    const at = (s, side) => {
      const t = lerp(from, to, s), a = turn + (low ? .4 : 1) * lean * s + side * half;
      return place(fit, a, t, max(3, depth(a, t)) + 1 + 2.5 * s);
    };
    strip(hair.cards, random, k % 3 === 2 ? 1 : 0, stops.map(s => {
      if (!low) return { centre: at(s, 0), across: at(s, .5).sub(at(s, -.5)) };
      // The broad cards cross the steep taper above an ear. Both edges
      // follow that surface, or a tangent can stick out past the tufts.
      const left = at(s, -1), right = at(s, 1);
      return { centre: left.clone().lerp(right, .5), across: right.sub(left).multiplyScalar(.5) };
    }));
  }
}

// From a distance show the rounded surface of the tufts on one continuous
// mesh. Its edge turns down onto the measured skin around each ear.
function solidCoils(hair, fit, field, low, depth, rounded) {
  const count = low ? 96 : 128, rows = low ? 28 : 60;
  const wave = (a, t) => sin(18 * a + 3 * sin(13 * t)) * sin(33 * t + 2 * cos(11 * a))
    + .56 * sin(31 * a - 27 * t) * sin(57 * t + 12 * a);
  function point(a, t, edge = false) {
    // Smooth out the deep sideburn notch over the crown. The last rows
    // follow it closely enough to reach the temple.
    // At the back of a rounded cut the curls hang down over the ends of
    // the ears. Roll the volume underneath before returning to the root,
    // keeping the edge on the measured hairline.
    const side = rounded ? smoothstep(1 - cos(a), .35, 1.4) : 0;
    const under = smoothstep(t, .35, .78) * (1 - smoothstep(t, .78, 1));
    const arc = lerp(1.53 - .48 * cos(a), Math.acos(field.outline(a)), smoothstep(t, .62, 1)) * t + .26 * side * under;
    const d = v(sin(a) * sin(arc), cos(arc), cos(a) * sin(arc));
    if (edge) return field.at(d, .5);
    const relief = wave(a, t) * smoothstep(t, .02, .38);
    const height = lerp(depth(0, 0), depth(a, t), smoothstep(t, 0, .18)) * (.96 - .09 * side * under + .09 * relief);
    return fit.offset(d, height).lerp(field.at(d, max(2, height)), smoothstep(t, .78, 1));
  }
  hair.round = .36;
  hair.row(1, () => point(0, 0), true);
  for (let k = 1; k <= rows; k++) {
    const t = k / rows;
    hair.row(count, a => point(tau - a, t), false, a => 1.07 + .24 * wave(tau - a, t));
  }
  hair.row(count, a => point(tau - a, 1, true));
}

// A mass of short coils standing off the scalp, as deep as `depth(turn, t)`.
// Each clump is a small ringlet rooted in the dark body. Flat tufts of coiled
// fibres fill in between them and fray the outline.
function* coils(hair, fit, low, random, { depth, count, radius, pitch, band, splay = .5, droop = 0, core = .6, bands = 1, tufts = 0, tuft = 1, overhang = 1, tuck = false, mixed = 0, shade = .2, bed = 1, rounded = false }) {
  if (!hair.cards) return solidCoils(hair, fit, yield* measureSkin(fit.figure, fit), low, depth, rounded);
  yield* cap(hair, fit, { sideburns: false, edge: { kind: 'coiled', seed: 67, bands: cropped } }, low);
  const field = yield* measureSkin(fit.figure, fit);
  const body = low ? lerp(core, 1, .62) : core;
  // Towards the hairline the body sinks to the scalp, or it would show as a
  // dark band under the coils. `bed` is where it starts to.
  const sink = (turn, t) => {
    // Sparse coils need support in the last row over the brow at LOD1.
    const rim = bed + (low && rounded ? .16 * smoothstep(cos(turn), .3, .85) : 0);
    return bed < 1 ? 1 - .92 * smoothstep(t, rim - .3, rim) : 1;
  };
  mass(hair, fit, low, (turn, t) => body * sink(turn, t) * depth(turn, t), shade, .06, low && rounded && field);
  shingles(hair, fit, low, random, (turn, t) => (body + .06) * (.95 + .1 * sin(23 * turn + 9 * t) * sin(31 * t - 7 * turn)) * depth(turn, t));
  const share = low ? 1 / 6 : plain(hair) ? count > 500 ? .6 : .8 : 1, n = Math.round(count * share), scale = low ? 1.3 : 1 + .55 * (1 - share);
  for (let i = 0; i < n; i++) {
    if (!(i % 64)) yield;
    const turn = i * 2.39996 + random(), t = sqrt((i + .5) / n);
    const reach = depth(turn, t), d = direction(turn, t);
    const lean = splay * sqrt(random()), spin = tau * random(), long = .8 + .45 * random();
    // Where the mass is shallow the coils are finer, down to a tight nap.
    const fine = MathUtils.clamp(reach / (4.5 * radius), .55, 1);
    const varied = lerp(1, .42 + .95 * random() ** 1.6, mixed), size = radius * scale * fine * varied * (.8 + .4 * random()), lift = max(1.1 * size + 2, core * reach - 4);
    if (reach < (low ? 6 : 3.5)) continue;
    // Where the outline drops steeply behind an ear, a sparse coil can
    // sit beyond the dense nap on its own. Comb its root back into the
    // taper by one coil diameter, following the scalp around the ear.
    if (tuck && reach < 4 * radius && d.z < 0) {
      const into = (1 - smoothstep(reach, 2 * radius, 4 * radius)) * smoothstep(abs(d.x), .45, .8);
      const turnBack = Math.sign(d.x) * into * 2 * radius / fit.radii.z;
      d.applyAxisAngle(v(0, 1, 0), turnBack);
    }
    const root = fit.offset(d, lift), normal = fit.offset(d, lift + 10).sub(root).normalize();
    const up = v(0, 1, 0).addScaledVector(normal, -normal.y);
    if (up.lengthSq() < .01) up.set(0, 0, -1).addScaledVector(normal, normal.z);
    up.normalize();
    // Along the hairline the clumps lean back over the crown, away from
    // the brow and the ears. At the temples and the nape they hang over
    // the edge instead.
    const rim = smoothstep(t, .8, 1), around = abs(MathUtils.euclideanModulo(turn + PI, tau) - PI);
    // The nap alone covers the thin edge at the temple.
    if (rim > .2 && templeTurn(around) > .6) continue;
    const over = overhang * (smoothstep(around, .35, .7) * (1 - smoothstep(around, .95, 1.1)) + .5 * smoothstep(around, 2.2, 2.7));
    const axis = normal.clone().addScaledVector(up, lean * cos(spin) * (1 - rim) + (.3 - .65 * over) * rim)
      .addScaledVector(normal.clone().cross(up), lean * sin(spin) * (1 - .6 * rim)).normalize();
    // Let narrow coils reach the outline. The thicker ones end in the
    // mass, so a broad face never stands alone against the background.
    const height = lerp(.95, .77, smoothstep(size / radius, .48, 1.25));
    const length = min(max(5, (height * reach - lift) * long / max(.7, axis.dot(normal))), 9 * size);
    const sag = droop * length * (1 - rim + 2.5 * rim * over) * (1 - .8 * max(0, normal.y));
    const path = s => root.clone().addScaledVector(axis, length * s).add(v(0, -sag * s * s, 0));
    ringlet(hair, low, random, path, { length, radius: size, pitch: pitch * scale * fine * varied * lerp(1, .8 + .7 * random(), mixed), band: band * scale * fine * lerp(varied, 1, .35), bands, facets: 9, lane: i % 3 === 2 ? 1 : 0 });
  }
  const m = low ? Math.round(tufts * .26) : tufts;
  for (let i = 0; i < m; i++) {
    if (!(i % 256)) yield;
    const turn = tau * random(), t = .88 * sqrt(random()), reach = depth(turn, t);
    // Most tufts lie low over the dark body and hide it. The rest stand up
    // through the coils.
    const rise = random() ** (low ? 3 : 1.55), tilt = .12 + (.36 + .42 * rise) * random(), spin = tau * random();
    // Shorten the tuft where the tucked rim turns sharply into the nape.
    const tuckShare = tuck ? behindEar(min(turn, tau - turn)) * smoothstep(t, .73, .88) : 0;
    const size = (low ? 1.1 : 1) * tuft * (13 + 12 * random()) * min(1, reach / 25) * (1 - .63 * tuckShare) * (1 - .39 * rise);
    const height = max(4 + .15 * size, reach * (body + (1 - body) * (.04 + .71 * rise)));
    // Graduated density across the last turns, then a few separate hairs.
    const lane = min(3, Math.floor(3.2 * rise + (i % 5) * .28));
    if (reach < 7) continue;
    const p = place(fit, turn, t, height), normal = p.clone().sub(fit.centre).normalize();
    const side = normal.clone().cross(v(cos(spin), sin(spin) * .7, sin(spin))).normalize();
    const axis = side.clone().cross(normal).multiplyScalar(cos(tilt)).addScaledVector(normal, sin(tilt));
    strip(hair.cards, random, lane, [0, .34, .67, 1].map(s => ({
      centre: p.clone().addScaledVector(axis, size * (s - .42)).addScaledVector(normal, .24 * size * sin(PI * s))
        .addScaledVector(side, .15 * size * sin(spin + tau * s)),
      across: side.clone().multiplyScalar((.54 - .36 * s * s) * size),
    })));
  }
}

// Frizz: thin tufts that stand through the outline of a mass of coils, so that
// it ends in a haze instead of an edge.
function* haze(hair, fit, low, random, depth, count) {
  if (!hair.cards) return;
  for (let i = 0, n = low ? count >> 3 : count; i < n; i++) {
    if (!(i % 512)) yield;
    const turn = i * 2.39996 + random(), t = .9 * sqrt((i + random()) / n), reach = depth(turn, t);
    if (reach < 12) continue;
    const p = place(fit, turn, t, reach * (.65 + .22 * random())), normal = p.clone().sub(fit.centre).normalize(), spin = tau * random(), size = 4 + 8 * random() ** 1.6;
    const side = normal.clone().cross(v(cos(spin), sin(spin) * .7, sin(spin))).normalize();
    const axis = side.clone().cross(normal).multiplyScalar(.9 * random()).add(normal).normalize();
    // A few separate hairs each: a denser one would stand there like a leaf.
    const half = (.22 + .2 * random()) * size;
    strip(hair.cards, random, 3, [0, 1].map(s => ({ centre: p.clone().addScaledVector(axis, size * s), across: side.clone().multiplyScalar(half) })));
  }
}

// Lifts what dips into the scalp clear of it. Near an ear it is by a few millimetres
// at most: a card that lies further in passes behind the ear. A flat card can touch the round scalp
// between its corners.
function* clearScalp({ cards }, figure, fit, gap) {
  if (!cards) return;
  const { at, inside, ear } = yield* measureSkin(figure, fit), { positions, triangles } = cards, p = v(0, 0, 0), d = v(0, 0, 0);
  const short = room => {
    d.copy(p.sub(fit.centre)).divide(fit.radii).normalize();
    // Beside the ears the measured skin is that of the ear. Away from them
    // nothing belongs below the scalp.
    const a = abs(Math.atan2(d.x, d.z)), clear = a < ear.front - .12 || a > ear.back + .12;
    const by = inside(d) < (clear && d.y < .1 ? -.3 : -.1) ? 0 : at(d, room).distanceTo(fit.centre) - p.length();
    return by < (clear ? 10 : 4) + room ? by : 0;
  };
  for (let i = 0; i < positions.length; i += 3) {
    if (!(i % 24576)) yield;
    p.fromArray(positions, i);
    const by = short(gap);
    if (by > 0) p.setLength(p.length() + by).add(fit.centre).toArray(positions, i);
  }
  for (let k = 0; k < triangles.length; k += 3) {
    if (!(k % 6144)) yield;
    const corners = triangles.slice(k, k + 3);
    let by = 0;
    for (const shares of [[1, 1, 1], [1, 1, 0], [1, 0, 1], [0, 1, 1], [2, 1, 1], [1, 2, 1], [1, 1, 2]]) {
      p.set(0, 0, 0);
      corners.forEach((c, j) => p.addScaledVector(d.fromArray(positions, 3 * c), shares[j] / (shares[0] + shares[1] + shares[2])));
      by = max(by, short(.6 * gap));
    }
    if (by > 0) for (const c of corners) p.fromArray(positions, 3 * c).sub(fit.centre).setLength(p.length() + by).add(fit.centre).toArray(positions, 3 * c);
  }
}

// Takes away what no hair holds: pieces past the hairline that stand off the
// skin, and those that hang in the air away from all others.
function* dropLoose(cards, figure, fit, low, pressed = false) {
  const { triangles } = cards;
  // A tuft can lose contact with the rest of the hair as the crown flattens.
  // Check its neighbours in the shape it will have under the hat, keeping
  // the original positions for the groom's common shading and fitting pass.
  let { positions } = cards;
  if (fit.cover && !pressed) {
    const pressure = pressures(cards, fit, fit.cover), point = v();
    positions = positions.slice();
    for (let i = 0; i < pressure.length; i++) {
      compress(point.fromArray(positions, 3 * i), fit, fit.cover, sag(fit.cover, low, 'coily'), pressure[i]).toArray(positions, 3 * i);
    }
  }
  const { at, inside } = yield* measureSkin(figure, fit), cell = 3, cells = new Map(), key = (x, y, z) => ((x + 512) * 1024 + y + 512) * 1024 + z + 512;
  const corner = Array.from({ length: positions.length / 3 }, (_, i) => i), find = (links, i) => {
    while (links[i] !== i) i = links[i] = links[links[i]];
    return i;
  };
  for (let k = 0; k < triangles.length; k++) corner[find(corner, triangles[k])] = find(corner, triangles[k - k % 3]);
  yield;
  // The short hairs of the nape are rooted in skin that moves with the head,
  // wherever the line runs there.
  const { start = 0, strays = 0 } = cards.fine ?? {}, rooted = i => i >= start && i < strays && abs(Math.atan2(d.x, d.z)) > fringeBands.nape[0];
  // Pieces closer than two cells hold each other.
  const pieces = new Map(), p = v(0, 0, 0), q = v(0, 0, 0), d = v(0, 0, 0);
  for (let k = 0; k < triangles.length; k += 3) {
    if (!(k % 3072)) yield;
    const own = find(corner, triangles[k]);
    if (!pieces.has(own)) pieces.set(own, { past: true, near: own });
    const piece = pieces.get(own);
    for (let j = 0; j < 6; j++) {
      p.fromArray(positions, 3 * triangles[k + j % 3]).add(q.fromArray(positions, 3 * triangles[k + (j < 3 ? j : (j + 1) % 3)])).multiplyScalar(.5);
      const [x, y, z] = p.toArray().map(value => Math.round(value / cell));
      for (let n = 0; n < 27; n++) {
        const other = cells.get(key(x + n % 3 - 1, y + Math.floor(n / 3) % 3 - 1, z + Math.floor(n / 9) - 1));
        if (other !== undefined && other !== own) link(other, own);
      }
      cells.set(key(x, y, z), own);
      if (!piece.past || j > 2) continue;
      const far = p.sub(fit.centre).length();
      d.copy(p).divide(fit.radii).normalize();
      piece.past = !rooted(own) && inside(d) < -.02 && far - at(d, 0).distanceTo(fit.centre) > 1;
    }
  }
  function group(own) {
    while (pieces.get(own).near !== own) own = pieces.get(own).near;
    return own;
  }
  function link(a, b) {
    const from = group(a), to = group(b);
    pieces.get(from).near = to;
    pieces.get(a).near = to;
  }
  const sizes = new Map();
  for (const own of pieces.keys()) sizes.set(group(own), (sizes.get(group(own)) ?? 0) + 1);
  const most = max(...sizes.values());
  const loose = i => {
    const own = pieces.get(find(corner, i));
    return !own || own.past || sizes.get(group(find(corner, i))) < .1 * most;
  };
  const kept = [], gone = corner.map((_, i) => loose(i));
  for (let i = 0; i < gone.length; i++) if (!gone[i]) kept.push(i);
  const before = keep(cards, kept);
  cards.triangles = triangles.filter(i => !gone[i]).map(i => before[i]);
}

function* finishCoils(crown, figure, fit, low) {
  yield* clearScalp(crown, figure, fit, low ? 3.4 : 1.2);
  if (!crown.cards) return;
  // A tuft can lose its only neighbour when the hidden cards go.
  // Check connectivity on the pieces the live mesh actually keeps.
  if (!low && plain(crown)) crown.cards.afterTrim = cards => dropLoose(cards, figure, fit, low, true);
  else yield* dropLoose(crown.cards, figure, fit, low);
}

// The edge of coily hair: small tufts on the measured scalp, a bare nap at the
// hairline that deepens over a few centimetres into the mass behind it.
// `depth` is how far that stands off the scalp there.
function* coilyEdge(hair, fit, low, { count, depth, wide = .42, seed = 613 }) {
  if (!hair.cards) return;
  const { figure } = fit, { inside, outline, ear, at } = yield* measureSkin(figure, fit), random = generator(seed);
  const fine = hair.cards.studio, n = Math.round(count * (low ? .18 : fine ? 1.7 : 1)), big = low ? 1.7 : fine ? .85 : 1;
  for (let i = 0; i < n; i++) {
    if (!(i % 256)) yield;
    // One in eight grows along the top of an ear, where a gap would show.
    const above = i % 8 === 7, around = lerp(ear.front - .1, ear.back + .1, random()) * (i % 16 === 7 ? 1 : -1);
    const turn = above ? around : (i * .61803398875 % 1) * tau - PI, y = outline(turn) - .02 + (above ? .12 : wide + .02) * random() ** 1.15, spin = tau * random(), pick = random(), high = random(), roll = random(), long = random();
    if (abs(y) > .97) continue;
    const r = sqrt(1 - y * y), d = v(r * sin(turn), y, r * cos(turn)), rim = inside(d);
    if (rim < -.012 || rim > wide || pick > .3 + .7 * smoothstep(rim, -.01, .05)) continue;
    // Beside an ear it stays close, clear of the shell.
    const a = abs(turn), beside = smoothstep(a, ear.front - .16, ear.front) * (1 - smoothstep(a, ear.back, ear.back + .2)) * (1 - smoothstep(rim, .02, .2));
    const deep = lerp(1.2, depth, smoothstep(rim, 0, wide) ** .85) * (1 - .6 * beside), height = .8 + deep * high ** .8;
    const size = big * (4 + 5 * long) * (.6 + 1.1 * smoothstep(rim, 0, .18)) * (1 - (low ? .6 : .3) * beside);
    const p = at(d, height), normal = d.clone().divide(fit.radii).normalize();
    const side = normal.clone().cross(v(cos(spin), sin(spin), sin(spin + 1))).normalize(), tilt = (.12 + .9 * roll * smoothstep(rim, .02, .2)) * (1 - .6 * beside);
    const axis = side.clone().cross(normal).multiplyScalar(cos(tilt)).addScaledVector(normal, sin(tilt));
    // No tuft reaches over the line by more than a few hairs.
    const over = inside(p.clone().addScaledVector(axis, .7 * size).sub(fit.centre).divide(fit.radii).normalize());
    if (over < -.015) axis.addScaledVector(axis.clone().projectOnPlane(normal), -1.6).normalize();
    const lane = rim < .035 ? 3 : rim < .1 ? 2 + i % 2 : rim < .2 ? i % 3 : i % 5 === 4 ? 2 : i % 2;
    const start = hair.cards.colors.length;
    strip(hair.cards, random, lane, [0, .5, 1].map(s => ({
      centre: p.clone().addScaledVector(axis, size * (s - .3)).addScaledVector(normal, .3 * size * abs(axis.dot(normal)) + .7 + .16 * size * sin(PI * s)), across: side.clone().multiplyScalar(.5 * size),
    })));
    // The mass behind it leans over the edge and takes its light. These stand in
    // the open.
    const open = lerp(1.3, 1, smoothstep(rim, .1, wide));
    for (let c = start; c < hair.cards.colors.length; c++) hair.cards.colors[c] *= open;
  }
}

// Where the body is under hair that hangs below the jaw: the front and the
// back of the torso on a coarse grid in the head frame, the top of the
// shoulders and the underside of the chin.
function torso(figure, fit) {
  const body = figure.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin);
  const points = fittedPositions(body), front = new Map(), back = new Map(), p = v(0, 0, 0);
  const cell = (x, y) => 100 * Math.round(abs(x) / 20) + Math.round(-y / 20);
  let chin = 0, shoulder = -Infinity;
  for (let k = 0; k < points.length; k += 3) {
    p.fromArray(points, k).sub(fit.origin).multiplyScalar(1000);
    if (p.y > -40 || p.y < -420 || abs(p.x) > 190) continue;
    if (abs(p.x) < 25 && p.z > fit.centre.z + 62 && p.y > -150) chin = min(chin, p.y);
    if (abs(p.x) > 95 && abs(p.x) < 125) shoulder = max(shoulder, p.y);
    const key = cell(p.x, p.y);
    front.set(key, max(front.get(key) ?? -Infinity, p.z));
    back.set(key, min(back.get(key) ?? Infinity, p.z));
  }
  // The neighbouring cells widen the margin. Open air has no limit.
  const reach = (map, pick) => (x, y) => {
    let limit;
    for (const dx of [-20, 0, 20]) for (const dy of [-20, 0, 20]) {
      const value = map.get(cell(abs(x) + dx, y + dy));
      if (value !== undefined) limit = limit === undefined ? value : pick(limit, value);
    }
    return limit;
  };
  return { chin, shoulder, front: reach(front, max), back: reach(back, min) };
}

// The torso with the surface that hanging locks lie on.
function* settled(figure, fit) {
  const body = yield* measure(figure, fit);
  yield;
  return { ...body, ...torso(figure, fit) };
}

// The centreline of a lock rooted at `turn` and `t` on the scalp. It lies
// over the head, at least `rest` millimetres off the scalp beyond its root,
// to the hairline at `fall`, where it stands off by `volume`, and falls from
// there to the height `tip`, `clear` of the measured body: over the front of
// the shoulder for a lock from the temple, over the back of it for the rest.
function hang(fit, body, random, { turn, t, fall, volume, tip, rest, flare = 0, short = false, clear = 30, crest = 0, lift = .55 * rest + 2, sprout = false, root = place(fit, turn, t, lift) }) {
  const points = [root];
  // Hair from the front hairline arches back over the crown first.
  const arch = crest + .34 * smoothstep(t, .5, 1) * (1 - smoothstep(abs(turn), .8, 1.3));
  // A lock that crosses much of the head takes more points to stay on it.
  const hops = 2 + Math.round(abs(fall - turn) / .5);
  // One that comes straight out of the scalp rises in its first two centimetres.
  if (sprout) {
    const f = .35 / (hops + 1);
    points.push(place(fit, lerp(turn, fall, f), lerp(t, 1, f) - arch * sin(PI * f), .7 * rest));
  }
  for (let h = 1; h <= hops; h++) {
    const f = h / (hops + 1);
    points.push(place(fit, lerp(turn, fall, f), lerp(t, 1, f) - arch * sin(PI * f), max(rest, volume * (.22 + .78 * f * f))));
  }
  const edge = place(fit, fall, 1, volume), front = abs(fall) < 1.5, side = Math.sign(edge.x);
  points.push(edge);
  const sway = tau * random(), way = front ? 1 : -1;
  const beside = p => {
    if (p.y < body.top - 215) return p;
    const out = v(p.x - fit.centre.x, 0, p.z - fit.centre.z).normalize();
    return p.addScaledVector(out, body.clear(p, out, clear, 64));
  };
  const start = edge.clone().sub(points.at(-2)).normalize().add(v(flare * side, 0, 0));
  // A short lock rounds the ear and drops under its weight. Carrying
  // the tangent of the scalp right to the hem splays out both sides.
  if (short) start.lerp(v(0, -1, 0), .68);
  const path = trace(body, fit, edge, start, { hem: tip, way, gap: clear, beside });
  const n = Math.round((edge.y - tip) / 26);
  for (let i = 1; i <= n; i++) {
    const s = i / n, p = path[Math.round(s * (path.length - 1))].clone();
    points.push(p.add(v(5 * sin(sway + 5 * s), 0, 5 * cos(sway + 4 * s)).multiplyScalar(smoothstep(s, 0, .3))));
  }
  const curve = new CatmullRomCurve3(points);
  curve.arcLengthDivisions = 48;
  return { path: s => curve.getPointAt(min(s, 1)), length: curve.getLength(), facing: root.clone().sub(fit.centre).normalize() };
}

// Rows of roots from the crown to the hairline. Hair from the front of the
// scalp falls to the temples and leaves the face free.
function* roots(random, rings, coarse, parting = 1.04) {
  for (const [t, count] of rings) {
    for (let i = 0; i < count; i++) {
      const turn = (i + .5 * (t * 10 % 2 > 1 ? 1 : 0) + .5 * (random() - .5)) / count * tau - PI;
      const aside = Math.sign(turn || 1) * max(abs(turn), parting + 1.05 * random());
      yield { turn, t, fall: aside, sector: Math.floor((aside + PI) / tau * 13.999) };
    }
  }
  // Chance must not leave an ear bare.
  for (const side of [-1, 1]) for (const over of coarse ? [1.16, 1.34, 1.52, 1.72, 1.95] : [1.5, 1.72, 1.95]) {
    const fall = side * (over + .08 * random());
    yield { turn: fall, t: .78 + .1 * random(), fall, sector: Math.floor((fall + PI) / tau * 13.999), under: true };
  }
}

// A dark layer close over the back of the scalp, from the edge of the cap's
// backing to the nape, under the roots of the hanging locks.
function underlay(hair, fit, low) {
  const count = low ? 12 : 24, rows = low ? 3 : 5;
  for (let k = -1; k <= rows + 1; k++) {
    // Out along the scalp and back underneath: a sleeve. At both ends the
    // two layers meet, so that it has no open edge.
    const end = k < 0 || k > rows, t = lerp(.78, .97, k / rows);
    hair.row(2 * count, angle => {
      const over = angle < PI, s = over ? angle / PI : 2 - angle / PI;
      return place(fit, PI + lerp(1.05, -1.05, s), t, end ? 4.75 : over ? 6 : 3.5);
    }, k < 0, () => .2);
  }
}

// One row of a strip, with its middle and both edges clear of the body.
function laid(body, centre, across, gap) {
  body.settle(centre, gap);
  const a = body.settle(centre.clone().sub(across), .5 * gap), b = body.settle(centre.clone().add(across), .5 * gap);
  return { centre: a.clone().add(b).multiplyScalar(.5), across: b.sub(a).multiplyScalar(.5) };
}

// A dark sheet of hair around the back of the neck, inside the outer locks,
// so that the gaps between them show depth instead of skin. It wraps the
// neck and lies flat against the back below it. Loose strands hang over it.
function curtain(hair, fit, body, low, random, tip, short) {
  const top = place(fit, PI, .9, 30), n = low ? 5 : 10;
  // The bob ends near the nape. Its inner strands must still run down
  // from their roots, even when the neck is short.
  tip = min(tip, top.y - 36);
  const path = s => {
    const y = lerp(top.y, tip, s), limit = body.back(40, y);
    return v(0, y, min(top.z, limit === undefined ? top.z : limit - 30));
  };
  const ring = (s, angle, out) => {
    const p = path(s), wrap = 62 * smoothstep(p.y, body.shoulder + 25, body.shoulder + 70);
    return p.add(v((fit.radii.x * .8 + 10 * s + out) * sin(angle), 0, (12 + out) * cos(angle) + wrap * sin(angle) ** 2));
  };
  const guide = hair.guide('curtain', path);
  for (let i = -1; i <= n; i++) {
    // Full width from the top, under the nape, and closed at both ends.
    // Let the wisps hang well below the solid layer, tapering that layer
    // into the middle of the curls before the tips start to part.
    const s = max(i, 0) / n * (hair.cards ? .68 : 1), end = i < 0 || i === n;
    hair.follow(guide, s);
    hair.row(end ? 1 : low ? 8 : 14, angle => end ? path(s)
      : body.settle(ring(s, angle, 0).lerp(path(s), hair.cards ? .6 * smoothstep(s, .28, .68) : 0), 8), i < 0, () => .18);
  }
  hair.follow(-1);
  // On a bob the inner layer is shorter than one turn. Its wide
  // crossing strips would bunch up into a second knot at the nape.
  if (!hair.cards || short) return;
  const count = low ? 8 : 16, half = (low ? 1.2 : 1.7) * fit.radii.x / count, span = low ? 2.4 : 3.4;
  for (let k = 0; k < count; k++) {
    const angle = PI + span * ((k + random()) / count - .5), phase = tau * random();
    strip(hair.cards, random, k % 2, Array.from({ length: n + 1 }, (_, i) => {
      const t = i / n, at = angle + .12 * sin(5 * t + phase);
      return { t, ...laid(body, ring(t, at, 4), ring(t, at + .01, 4).sub(ring(t, at - .01, 4)).normalize().multiplyScalar(half), 6) };
    }), guide);
  }
}

// Loose strands that fall behind each ear, inside the ringlets.
function behindEars(hair, fit, body, low, random) {
  if (!hair.cards) return;
  for (const side of [-1, 1]) for (let k = 0; k < (low ? 2 : 4); k++) {
    const turn = side * (low ? 2 + .2 * k : 1.78 + .14 * k), root = place(fit, turn, .75, low ? 13 : 9.5), from = place(fit, turn, .93, 13.5), out = side * max(abs(from.x), body.ear + 5 - 5 * k), phase = tau * random();
    // Short of the shoulder, so that they stay clear of it as the head turns.
    const fall = min(100, from.y - body.shoulder - 45);
    const path = new CatmullRomCurve3([root, from.clone().setX(out), v(out, from.y - .35 * fall, from.z - 2), v(out - side * 4, from.y - .7 * fall, from.z - 6), v(out - side * 10, from.y - fall, from.z - 12)]);
    const guide = hair.guide(Math.floor((turn + PI) / tau * 13.999), s => path.getPoint(s)), across = v(-out * .1, 0, side).normalize();
    strip(hair.cards, random, k % 2, Array.from({ length: 9 }, (_, i) => {
      const t = i / 8, centre = path.getPoint(t);
      return { t, ...laid(body, centre.addScaledVector(across, 2.5 * sin(8 * t + phase)), across.clone().multiplyScalar((low ? 15 : 9) * (.3 + .7 * smoothstep(t, 0, .2))), (low ? 20 : 11) + 5 * (1 - t)) };
    }), guide);
  }
}

// Ringlets from rows of roots, to chin length or past the shoulders. Every
// third root adds a thinner stray spiral that lifts off the mass.
function* ringlets(hair, fit, low, random, body, { rings, tip, volume, flare = 0, short = false, radius, sparse = 2.4 }) {
  // A chord across one turn of a ringlet shows even at arm's length.
  if (hair.cards) hair.cards.slack = .32;
  const scale = low ? 1.3 : plain(hair) ? 1.1 : hair.cards ? 1 : 1.2, fewer = low ? sparse : plain(hair) ? 1.4 : hair.cards ? 1 : 1.5;
  if (!hair.cards) hair.round = .34;
  let index = 0;
  for (const { turn, t, fall, sector, under } of roots(random, rings.map(([at, count]) => [at, Math.ceil(count / fewer)]), low || !hair.cards)) {
    if (!(index % 8)) yield;
    for (const stray of index++ % 3 || low || under ? [0] : [0, 1]) {
      const size = radius * scale * (stray ? .55 : .7 + .6 * random());
      // Locks from the temples lie closer, against the cheek and the neck.
      const close = under ? .72 : abs(fall) < 1.45 ? low ? .8 : .6 : 1;
      // A lock falls in front of the shoulder or behind it. The two kinds
      // must not share a guide: their average would run through the shoulder
      // and be thrown out of it as soon as the figure moves.
      const over = fall + .08 * stray;
      const { path, length, facing } = hang(fit, body, random, {
        turn: turn + .1 * stray, t, fall: over, tip: tip(fall) + 44 * random() - 14 + 30 * stray, flare, short,
        volume: close * (volume + 14 * (1 - t) + 9 * random() + 5 * stray), clear: close * (16 + 1.3 * size), rest: (low || !hair.cards ? 1 : 1.3) * size + 5,
      });
      ringlet(hair, low, random, path, {
        length, radius: size, pitch: (low || !hair.cards ? 4.9 : 6.1) * size * (.8 + .6 * random()), band: (stray ? .95 : 1.17) * size,
        key: abs(over) < 1.5 ? over < 0 ? 4 : 9 : sector, facing, bands: stray ? 1 : 2 + index % 2, trail: true, stretch: short ? .48 : .24, core: !stray, lane: 2 * stray,
      });
    }
  }
  yield;
  curtain(hair, fit, body, low, random, tip(PI) + 60, short);
  yield;
  behindEars(hair, fit, body, low, random);
  yield;
  // One lock on each side always grows halfway between the brow and the
  // temple and frames the face. Dyed stripes run down these two.
  const framing = generator(263);
  for (const side of [-1, 1]) {
    const size = radius * scale, { path, length, facing } = hang(fit, body, framing, {
      turn: side * PI / 4, t: .9, fall: .96 * side, tip: tip(1) + 12 * framing(), flare, short,
      volume: .6 * (volume + 6), clear: .6 * (16 + 1.3 * size), rest: (low || !hair.cards ? 1 : 1.3) * size + 5,
    });
    ringlet(hair, low, framing, path, {
      length, radius: size, pitch: (low || !hair.cards ? 4.9 : 6.1) * size, band: 1.17 * size,
      key: side < 0 ? 4 : 9, facing, trail: true, stretch: short ? .48 : .24, core: true,
    });
  }
  yield;
  // The locks draping over opposite shoulders part over the spine.
  // A few from either side cross the join and fall down the middle.
  if (hair.cards && !low) {
    const middle = generator(259);
    for (let i = 0; i < (short ? 6 : 10); i++) {
      const side = i % 2 ? -1 : 1, turn = side * (PI - .08 * i - .1 * middle());
      const fall = side * (PI + .17 - .1 * (i >> 1)), size = radius * (1 + .3 * middle());
      const { path, facing, length } = hang(fit, body, middle, {
        turn, t: .6 + .2 * middle(), fall, tip: tip(PI) + 20 * middle(), flare, short,
        volume: volume + 12, clear: 36, rest: size + 8,
      });
      ringlet(hair, low, middle, path, {
        length, radius: size, pitch: 6.3 * size, band: 1.4 * size, key: side > 0 ? 13 : 0,
        facing, bands: 1, trail: true, stretch: .2,
      });
    }
    yield;
  }
  yield* clearScalp(hair, fit.figure, fit, low ? 2.6 : 1.2);
  // The wide live cards on long curls can cut inside a turn as they
  // swing past the ear. Give them more room, up to the temple as well as over
  // the jaw and dressed shoulder.
  const wide = tip(PI) < body.shoulder && plain(hair) && !low;
  lift(body, hair, wide ? 14 : 10, wide ? body.top - 95 : body.chin + 40, 4);
}

// Around the front of the parting short curls spring up from the scalp, where
// the long ones still lie flat. They turn with the head.
function* springs(crown, figure, fit, low, random, radius) {
  // Without the fine strands between locks, keep a row of smaller loops
  // over the parting even in the lighter mesh.
  if (crown.cards) crown.cards.slack = .4;
  const n = crown.cards ? low ? 5 : 26 : low ? 10 : 16;
  for (let i = 0; i < n; i++) {
    const turn = 2.1 * ((i + random()) / n - .5), t = .97 - .5 * random() ** 1.3, aside = turn + Math.sign(turn) * (.35 + .4 * random()), size = radius * (.55 + .35 * random()) * (low ? 1.25 : 1);
    const points = [0, .3, .65, 1].map(s => place(fit, lerp(turn, aside, s), t - .12 * sin(PI * s) - .06 * s, lerp(.6 * size + 2.5, size + 5 + 7 * (1 - abs(turn)), smoothstep(s, 0, .3))));
    const curve = new CatmullRomCurve3(points);
    ringlet(crown, low, random, s => curve.getPointAt(min(s, 1)), {
      length: curve.getLength(), radius: size, pitch: 4.5 * size, band: .9 * size, facing: points[0].clone().sub(fit.centre).normalize(), bands: 2, trail: true, stretch: .12, core: true,
    });
  }
  yield* clearScalp(crown, figure, fit, low ? 2.6 : 1.2);
}

// A loc: matted hair wound into a cylinder, uneven along its length, with a
// slow twist and a fuzz of loose loops. It gathers from the section of scalp
// it grows on, `section(angle, f, lift)`, into the cylinder within a
// centimetre. A mat of fibres is wrapped round a dark core. `seams` collects
// where the mat meets itself.
function rope(hair, low, random, section, path, length, radius, key, middle, seams) {
  const fine = !low && !!hair.cards?.studio, guide = hair.guide(key, path), even = max(6, Math.round(length / (low ? 30 : fine ? 9 : hair.cards ? 18 : 20)));
  // It closes over its blunt end in a few short rows.
  // The scalp lets go of it over a few more.
  const sprout = low ? [] : fine ? [4, 8, 13] : [6, 13], cap = low ? [.45] : fine ? [.75, .35, .1] : [.6, .15];
  const stops = [0, ...sprout.map(s => s / length), ...Array.from({ length: even }, (_, i) => i / even).filter(t => t * length > (sprout.at(-1) ?? 0) + 4 && (1 - t) * length > radius), ...cap.map(c => 1 - c * radius / length), 1];
  const n = stops.length - 1, frames = sweep(path, stops);
  const phase = tau * random(), kink = tau * random(), hand = random() < .5 ? -1 : 1, wound = hand * tau * length / (85 + 40 * random());
  // Every loc thickens and thins in its own places and ends blunt.
  const girth = t => radius * (low ? 1.1 : 1) * (1 + .13 * sin(phase + length * t / 19) + .09 * sin(phase + length * t / 9) + .07 * sin(kink + length * t / 4.3))
    * (low ? .86 + .14 * smoothstep(t, .02, .2) : .5 + .5 * smoothstep(t * length, 0, 22)) * (1 - .16 * smoothstep(t, .6, 1) - .24 * smoothstep(t * length, length - 24, length)) * sqrt(max(0, 1 - max(0, (t - 1) * length / (.8 * radius) + 1) ** 2));
  const centres = frames.map(({ t, p, normal, binormal }) => p.clone()
    .addScaledVector(normal, .9 * smoothstep(t, 0, .1) * sin(kink + length * t / 13)).addScaledVector(binormal, .9 * smoothstep(t, 0, .1) * cos(phase + length * t / 17)));
  // The root: a low mound on its section, drawn up into the first ring.
  const around = (i, angle, scale) => {
    const { t, normal, binormal } = frames[i], a = angle + wound * t, r = scale * girth(t) * (1 + .09 * cos(2 * angle + phase));
    return centres[i].clone().addScaledVector(binormal, r * sin(a)).addScaledVector(normal, r * cos(a));
  };
  // Match the section's angles to the ring's, so the mound is not twisted.
  const rise = centres[0].clone(), ahead = section(0, .5, 0).sub(section(PI, .5, 0)), offset = Math.atan2(ahead.dot(frames[0].binormal), ahead.dot(frames[0].normal));
  const turnway = Math.sign(section(PI / 2, .5, 0).sub(rise).dot(frames[0].binormal.clone().multiplyScalar(cos(offset)).addScaledVector(frames[0].normal, -sin(offset)))) || 1;
  const base = (angle, f, lift) => section(turnway * (angle - offset), f, lift);
  const sides = low ? 4 : fine ? 9 : 7, core = hair.cards ? .84 : 1, ring = hair.cards ? fine ? 5 : 3 : low ? 4 : 6;
  hair.follow(guide, 0);
  hair.row(1, () => base(0, 0, low ? 5 : 3), true, () => .8);
  hair.row(ring, angle => base(angle, (low ? .5 : .32) * core, low ? 5 : 3), false, () => .8);
  for (let i = hair.cards && !low ? 0 : 1; i <= n; i += hair.cards && i < n - cap.length - 1 ? 2 : 1) {
    if (hair.cards && i < n && i >= n - cap.length) continue;
    hair.follow(guide, stops[i]);
    hair.row(i === n ? 1 : ring, angle => i === n ? centres[n].clone().lerp(centres[n - cap.length - 1], hair.cards ? .75 : 0) : around(i, angle, core), false,
      angle => (hair.cards ? .55 : .72) + (hair.cards ? 0 : .12 * sin(2 * angle + wound * stops[i])));
  }
  hair.follow(-1);
  if (!hair.cards) return;
  const { positions, triangles, colors, uv, bind } = hair.cards;
  // Each loc takes the light as a cord of its own.
  hair.cards.round = 1.6;
  // The mat runs round and along the loc. Its pattern turns back every few
  // centimetres, so that it never stretches and never shows a seam.
  const span = 34, tone = 1.1 + .25 * random(), flip = random() < .5, slide = random();
  const rows = [-2, -1, ...stops.keys()];
  rows.forEach((i, k) => {
    const first = positions.length / 3, t = stops[max(0, i)], run = (i < 0 ? (i + 2) * 5 : 10 + t * length) / span + slide, fold = abs(run % 2 - 1);
    for (let j = 0; j <= sides; j++) {
      const angle = tau * j / sides, p = i === -2 ? base(angle, low ? .42 : .68, low ? 4 : 2) : i === -1 ? base(angle, low ? .32 : .4, low ? 6 : 3.4) : around(i, angle, 1), at = j / sides;
      positions.push(p.x, p.y, p.z);
      bind.push(guide, t);
      uv.push((.1 + .8 * (flip ? 1 - at : at)) / 4, .16 + .56 * fold);
      const value = tone * (i < 0 ? .84 + .05 * (i + 2) : .92 + .08 * smoothstep(t, 0, .08)) * (1 + .07 * sin(kink + length * t / 11));
      colors.push(value * 1.01, value, value * .985);
      if (k && j) triangles.push(first + j - 1 - sides - 1, first + j - sides - 1, first + j - 1, first + j - sides - 1, first + j, first + j - 1);
    }
    seams.push([first, first + sides]);
  });
  if (low) return;
  // Loose loops stand off it and roughen the outline.
  for (let w = 0; w < (fine ? 2 : 1); w++) {
    const a0 = phase + PI * w, turns = hand * tau * length / 95;
    strip(hair.cards, random, 3, frames.flatMap(({ t, normal, binormal }, i) => {
      if (!fine && i % 2 && i < n) return [];
      const a = a0 + turns * t, radial = normal.clone().multiplyScalar(cos(a)).addScaledVector(binormal, sin(a));
      const course = centres[min(i + 1, n)].clone().sub(centres[max(i - 1, 0)]).normalize();
      return [{ t, centre: centres[i].clone().addScaledVector(radial, .92 * girth(t)), across: course.cross(radial).normalize().addScaledVector(radial, .35 * sin(7 * t + w)).multiplyScalar(.6 * girth(t)) }];
    }), guide);
  }
  const at = t => {
    let i = 0;
    while (i < n - 1 && stops[i + 1] < t) i++;
    const s = MathUtils.clamp((t - stops[i]) / (stops[i + 1] - stops[i]), 0, 1), { normal, binormal } = frames[i];
    return { p: centres[i].clone().lerp(centres[i + 1], s), course: centres[i + 1].clone().sub(centres[i]).normalize(), normal, binormal };
  };
  // Short hairs that never matted stand off all along it.
  for (let k = 0, count = Math.round(length / (fine ? 9 : 26)); k < count; k++) {
    const t = (k + random()) / count * .97, a = tau * random(), { p, course, normal, binormal } = at(t), out = 2 + 3.5 * random(), along = (4 + 6 * random()) * (random() < .3 ? -1 : 1);
    const radial = normal.clone().multiplyScalar(cos(a)).addScaledVector(binormal, sin(a)), across = course.clone().cross(radial).normalize().multiplyScalar(1.6 + 1.4 * random());
    strip(hair.cards, random, 3, (fine ? [0, .5, 1] : [0, 1]).map(s => ({
      t, centre: p.clone().addScaledVector(radial, .8 * girth(t) + out * sin(.5 * PI * s)).addScaledVector(course, along * s), across,
    })), guide, .85);
  }
  // The hair of its section lies flat on the scalp, turns in towards the middle
  // and winds up into the loc.
  const tufts = fine ? 22 : 12;
  for (let k = 0; k < tufts; k++) {
    const from = tau * (k + .8 * random()) / tufts, wind = hand * (.7 + .5 * random()), up = Math.min(.3, (6 + 7 * random()) / length);
    const { p, normal, binormal } = at(up), end = from - offset + wind;
    const rim = f => base(from - offset + wind * (1 - f), f, 2.3 + 3.2 * (1 - f)), half = 1.5 + 1.1 * random(), out = .82 + .22 * random();
    const top = p.addScaledVector(normal, .85 * girth(up) * cos(end)).addScaledVector(binormal, .85 * girth(up) * sin(end));
    const line = [rim(out), rim(.62), rim(.36), top];
    strip(hair.cards, random, [2, 3, 1, 2, 3][k % 5], line.map((centre, i) => {
      const course = line[min(i + 1, 3)].clone().sub(line[max(i - 1, 0)]), away = centre.clone().sub(middle).normalize();
      return { t: i === 3 ? up : 0, centre, across: course.cross(away).normalize().multiplyScalar(half * [.45, .9, .7, .5][i]) };
    }), guide);
  }
}

// Locs grow on sections of the scalp in uneven rows, each with the hair nearest
// to its root. Between two sections the skin shows.
const locRings = [[.08, 6], [.23, 14], [.39, 21], [.55, 25], [.71, 27], [.87, 27]], known = new WeakMap();
function* sections(figure, fit) {
  if (known.has(fit)) return known.get(fit);
  const random = generator(881), { inside } = yield* measureSkin(figure, fit), radius = (fit.radii.x + fit.radii.y + fit.radii.z) / 3;
  const roots = locRings.flatMap(([row, count], k) => Array.from({ length: count }, (_, i) => {
    const turn = (i + .5 * (k % 2) + .42 * (random() - .5)) / count * tau - PI, t = row + .045 * (random() - .5);
    return { turn, t, d: direction(turn, t) };
  }));
  // Half the way to the neighbours in the direction `u`, in head radii.
  function reach(d, u) {
    let near = .13;
    for (const { d: other } of roots) {
      const x = other.x - d.x, y = other.y - d.y, z = other.z - d.z, square = x * x + y * y + z * z, along = x * u.x + y * u.y + z * u.z;
      if (square > 1e-9 && along > 0 && square < .12) near = min(near, square / (2 * along));
    }
    while (near > .02 && inside(d.clone().addScaledVector(u, near).normalize()) < 0) near *= .8;
    return near;
  }
  // The share of the skin that hair covers: a soft patch for every root.
  function cover(d) {
    let first = 9, second = 9, a, b;
    for (const { d: root } of roots) {
      const y = root.y - d.y;
      if (abs(y) > .4) continue;
      const square = (root.x - d.x) ** 2 + y * y + (root.z - d.z) ** 2;
      if (square < first) [second, b, first, a] = [first, a, square, root];
      else if (square < second) [second, b] = [square, root];
    }
    if (!b) return 0;
    const seam = (second - first) / (2 * a.distanceTo(b)) * radius + .5 * sin(43 * d.x + 31 * d.z) * sin(37 * d.y + 29 * d.z);
    // Most of them are half overgrown, some for their whole length.
    const open = smoothstep(sin(19 * d.x + 8 * d.y + 2) * sin(17 * d.z - 11 * d.x) + .5 * sin(53 * d.x + 47 * d.z), -.5, .35);
    return .18 + .75 * max(smoothstep(seam, .2, 2.6), .62 * (1 - open)) * (1 - .6 * smoothstep(sqrt(first), .13, .2));
  }
  const all = { roots, reach, cover };
  known.set(fit, all);
  return all;
}
function* locs(lengths, fit, low, random, body, figure) {
  const { roots, reach } = yield* sections(figure, fit), scalp = scalpOf(figure, fit), seams = [];
  for (const [i, { turn, t, d }] of roots.entries()) {
    if (!(i % 4)) yield;
    const east = v(cos(turn), 0, -sin(turn)), north = d.clone().cross(east).normalize(), edges = new Map();
    const section = (angle, f, lift) => {
      const u = east.clone().multiplyScalar(sin(angle)).addScaledVector(north, cos(angle)), id = Math.round(20 * angle);
      if (!edges.has(id)) edges.set(id, reach(d, u) - .012);
      return scalp.at(d.clone().addScaledVector(u, f * edges.get(id)).normalize(), lift);
    };
    // Locs at the front fall to the temples or lie back over the crown.
    // Those over the ears end on the shoulders, the rest hang behind.
    const back = t < .65 && random() < .5;
    const aside = Math.sign(turn || 1) * max(abs(turn), back ? 1.7 + 1.1 * random() : 1.02 + .5 * random());
    const across = abs(aside), side = across > 1.3 && across < 2.2, radius = 3.7 + 2.5 * random() ** 1.3;
    const { path, length } = hang(fit, body, random, {
      turn, t, fall: aside, tip: body.shoulder + (side ? 34 + 30 * random() : across < 1.45 ? 28 * random() - 14 : 36 * random() - 40), flare: .02,
      crest: back ? .3 * smoothstep(across - abs(turn), .6, 1.4) : 0,
      volume: 11 + 13 * (1 - t) + 5 * random(), clear: low ? 14 : 12, rest: (low ? 10 : 8.5) + 6 * random(), root: scalp.at(d, low ? 11 : 4.5), sprout: !low,
    });
    rope(lengths, low, random, section, path, length, radius, Math.floor((aside + PI) / tau * 13.999), fit.centre, seams);
  }
  const { positions } = lengths.cards ?? {}, ends = seams.map(([i]) => v(0, 0, 0).fromArray(positions, 3 * i)), p = v(0, 0, 0), q = v(0, 0, 0);
  yield* clearScalp(lengths, figure, fit, low ? 2.6 : 1.8);
  lift(body, lengths, 6, body.chin + 40, 4);
  // Both ends of the mat go as far as the one that had to give way more, or a
  // slit would open.
  seams.forEach(([a, b], k) => {
    p.fromArray(positions, 3 * a);
    q.fromArray(positions, 3 * b);
    const to = p.distanceTo(ends[k]) > q.distanceTo(ends[k]) ? p : q;
    for (const i of [a, b]) to.toArray(positions, 3 * i);
  });
}

// Hair beside the face turns with the head as far as the chin. Behind the
// neck it starts to stay with the back sooner. From the shoulders down it
// all rests on the body.
const drape = ({ ride }) => (x, y, z) => {
  const front = smoothstep(z, -30, 30), w = smoothstep(-y, 10 + 50 * front, 100 + 22 * front);
  return w && ride ? ride(x, y, z, w) : w;
};

// Close-cropped coils in place of combed strands: short cards shingled over
// the cap, shorter and sparser towards the hairline, where the cut fades
// into the skin.
function nap(studio, low, tapered = false) {
  const cards = strandCards(studio, low), random = generator(457);
  function hairline(point, centre) {
    const rings = low ? 6 : 13;
    for (let k = 0; k < rings; k++) {
      const inward = k / (rings - 1), count = Math.round((low ? 44 : 96) * (1 - .5 * inward));
      for (let i = 0; i < count; i++) {
        const a = tau * (i + random()) / count, outline = 1 - .8 * inward - .05 * random();
        // A wide card across a steep turn in the hairline trails onto
        // bare skin. Keep the nap short around the temples and nape.
        const turn = min(a, tau - a);
        const rear = tapered ? behindEar(turn) : 0;
        const temple = tapered ? templeTurn(turn) : 0;
        // The envelope bridges the hollow of the nape, where longer cards would hang off the skin.
        const nape = tapered ? 0 : smoothstep(turn, 2.1, 2.4), pinch = max(rear, .8 * temple, .9 * nape);
        const start = outline - (.11 * rear + .026 * temple + (.05 + .05 * random()) * nape) * (1 - inward);
        let reach = .06 + .09 * random();
        const drift = .12 * (random() - .5), wide = tau / count * (.6 + .5 * random());
        if (pinch) {
          const chord = point(a, start).distanceTo(point(a + drift, start - reach));
          reach *= lerp(1, min(1, 10 / chord), pinch);
        }
        const lane = inward < .1 ? 2 + i % 2 : inward < .26 ? 1 + i % 2 : i % 2;
        strip(cards, random, lane, [0, .5, 1].map(s => {
          const arc = start - reach * s, p = point(a + drift * s, arc);
          const across = point(a + drift * s + wide, arc).sub(p);
          if (pinch) across.clampLength(0, lerp(across.length(), 2.7, pinch));
          return {
            centre: p.clone().addScaledVector(p.clone().sub(centre).normalize(), (low ? 2.4 : .4) + (1.2 + 2.4 * inward) * sin(PI * (.2 + .8 * s))),
            across,
          };
        }));
      }
    }
  }
  return { ...cards, hairline };
}

// Combed strands that wave from the root and start on an uneven hairline
// instead of a fringe.
function waves(studio, low) {
  const cards = strandCards(studio, low);
  const hairline = (point, centre) => cards.hairline((angle, t) => point(
    angle + .09 * smoothstep(t, .05, .3) * sin(20 * t + 3 * sin(4 * angle)),
    min(t, .975 + .02 * sin(9 * angle) + .015 * sin(23 * angle + 1))), centre, { fine: false });
  return { ...cards, hairline };
}

// Curls hold their hairs together from the skin on, so they thin out over a
// shorter way than combed hair, or the roots would lie bare in front of them.
const curled = cover => {
  const { inside } = cover;
  return Object.assign(cover, { inside: Object.assign(d => inside(d), { deep: () => .05 }) });
};
const curly = { overEars: true, cards: waves, strands: strands('curly'), structure: 'curly', roughness: .95, haze: true,
  follicles: () => curled(hairlineCover(hairlineHeight, { soft: .16 })) };
// A coily hairline is dense to its edge. The hair is cut close where it meets
// the ears and the neck.
const coily = { cards: nap, strands: strands('coily'), structure: 'coily', roughness: 1, haze: true,
  * follicles({ figure, fit }) { return curled(hairlineCover(yield* measureLine(figure, fit), { depth: .96, soft: .07 })); } };

const frameMaterials = new Set(eyewearIds.flatMap(id => frameParts.map(part => 'Accessory_' + id + '_' + part)));

// The rail descends behind the helix, so follow its fitted section along z.
// Use the actual frame and hinge in the shared head socket.
function frameRail(figure) {
  const head = figure.socket('head'), bins = new Map(), pitch = 2;
  for (const mesh of figure.lod[0]) {
    if (!frameMaterials.has(mesh.material.name) || mesh.parent !== head) continue;
    const { attributes: { position }, index } = mesh.geometry;
    const points = Array.from({ length: position.count }, (_, i) =>
      v().fromBufferAttribute(position, i).applyMatrix4(mesh.matrix).multiplyScalar(1000));
    for (let k = 0; k < index.count; k += 3) {
      const corners = [points[index.getX(k)], points[index.getX(k + 1)], points[index.getX(k + 2)]];
      const side = Math.sign(corners[0].x);
      if (corners.some(p => side * p.x < 45 || p.z > 65)) continue;
      const start = Math.floor(min(...corners.map(p => p.z)) / pitch), end = Math.floor(max(...corners.map(p => p.z)) / pitch);
      for (let i = start; i <= end; i++) {
        const a = i * pitch, b = a + pitch, key = i * 2 + (side > 0);
        const box = bins.get(key) ?? { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity };
        function include(x, y) {
          box.left = min(box.left, x);
          box.right = max(box.right, x);
          box.bottom = min(box.bottom, y);
          box.top = max(box.top, y);
        }
        for (const [j, p] of corners.entries()) {
          if (p.z >= a && p.z <= b) include(p.x, p.y);
          const q = corners[(j + 1) % 3];
          for (const z of [a, b]) if ((p.z < z && q.z > z) || (p.z > z && q.z < z)) {
            const t = (z - p.z) / (q.z - p.z);
            include(lerp(p.x, q.x, t), lerp(p.y, q.y, t));
          }
        }
        bins.set(key, box);
      }
    }
  }
  return (low, high) => {
    const gap = 1.15, side = high.x > -low.x;
    const start = Math.floor((low.z - gap) / pitch), end = Math.floor((high.z + gap) / pitch);
    let rise = 0;
    for (let k = start; k <= end; k++) {
      const box = bins.get(k * 2 + side);
      if (!box || low.x > box.right + gap || high.x < box.left - gap || high.y < box.bottom - gap) continue;
      rise = max(rise, box.top + gap - low.y);
    }
    return rise;
  };
}

function combAroundFrames(figure) {
  const rise = frameRail(figure), point = v();
  for (const mesh of generatedHair(figure)) {
    const { position, uv } = mesh.geometry.attributes;
    if (!uv) continue;
    const { cover, scalp: fit } = mesh.userData.groom;
    let moved = false;
    for (let start = 0, end = 1; end <= position.count; end++) {
      if (end < position.count && uv.getY(end) >= uv.getY(end - 1)) continue;
      const low = v(Infinity, Infinity, Infinity), high = v(-Infinity, -Infinity, -Infinity);
      for (let i = start; i < end; i++) {
        point.fromBufferAttribute(position, i).multiplyScalar(1000);
        low.min(point);
        high.max(point);
      }
      // Move the whole curl. Raising just the vertices inside the rail
      // leaves its neighbours spanning the frame or folds the ribbon.
      let lift = 0, out = 0;
      // The skull widens above the ears, so a curl moves outwards as it rises
      // and can meet a higher part of the frame.
      for (let k = 0; k < 4; k++) {
        const up = rise(low, high), aside = .3 * up * Math.sign(high.x + low.x);
        if (!up) break;
        for (const corner of [low, high]) corner.set(corner.x + aside, corner.y + up, corner.z);
        lift += .001 * up;
        out += .001 * aside;
      }
      if (lift) {
        for (let i = start; i < end; i++) position.setXYZ(i, position.getX(i) + out, position.getY(i) + lift, position.getZ(i));
        // A frame can lift the far end of the same curl into a hat. Tuck
        // the raised lock as a unit so its middle cannot bridge the band.
        if (fit) {
          let held = 0;
          for (let i = start; i < end && held < 1; i++) held = max(held, under(point.fromBufferAttribute(position, i).multiplyScalar(1000), fit, cover));
          if (held) for (let i = start; i < end; i++) {
            point.fromBufferAttribute(position, i).multiplyScalar(1000);
            compress(point, fit, cover, 0, held).multiplyScalar(.001);
            position.setXYZ(i, point.x, point.y, point.z);
          }
        }
        moved = true;
      }
      start = end;
    }
    if (moved) {
      position.needsUpdate = true;
      if (mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      if (mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
    }
  }
}

// A rounded afro. The outline is fullest above the ears and at the back of
// the crown, and rises steeply from the hairline.
const roundedAfro = defineStyle('afro', function* ({ crown, fit, low, figure }) {
  function depth(turn, t) {
    const d = direction(turn, t);
    const angle = abs(MathUtils.euclideanModulo(turn + PI, tau) - PI);
    const inset = .038 * behindEar(angle) * smoothstep(t, .76, .92) + .095 * templeTurn(angle) * smoothstep(t, .52, .9);
    // A cloud, not a ball: it swells and sinks a little from place to place.
    return (50 + 14 * abs(d.x) + 6 * max(0, -d.z) + 3.5 * sin(5 * turn + 3 * t) * sin(9 * t) + 2.5 * sin(11 * turn - 7 * t)) * smoothstep(1 - t - inset, 0, lerp(.27, .36, smoothstep(cos(turn), .2, .9))) ** .8;
  }
  yield* coils(crown, fit, low, generator(211), {
    depth, count: 265, radius: 4, pitch: 7.7, band: 4.2, splay: .65, core: .6, tufts: 3100, tuft: .68, overhang: .28, tuck: true, mixed: 1, shade: .34, bed: .88, rounded: true,
  });
  yield* haze(crown, fit, low, generator(811), depth, 3100);
  yield* coilyEdge(crown, fit, low, { count: 3900, depth: 32 });
  yield* finishCoils(crown, figure, fit, low);
}, { ...coily, cards: (studio, low) => nap(studio, low, true) });

const afro = {
  ...roundedAfro,
  * install(context) {
    const hook = yield* roundedAfro.install(context), { figure } = context;
    if (!wearsGlasses(figure.recipe)) return hook;
    let fitted = false;
    return {
      ...hook,
      * afterPose() {
        yield* made(hook?.afterPose());
        if (fitted) return;
        fitted = true;
        combAroundFrames(figure);
      },
    };
  },
};

// Tight curls on top, fading into close-cut sides and back.
const shortCurls = defineStyle('short_curls', function* ({ crown, fit, low, figure }) {
  yield* coils(crown, fit, low, generator(223), {
    depth(turn, t) {
      const d = direction(turn, t);
      return max((26 + 7 * max(0, d.z)) * smoothstep(d.y, .26, .7) * smoothstep(1 - t, -.04, .2), 17 * smoothstep(1 - t, 0, .3));
    },
    count: 1500, radius: 4.2, pitch: 7.2, band: 5, splay: .5, core: .4, tufts: 1200, tuft: .55, overhang: 0, mixed: .8, shade: .3, bed: .9,
  });
  if (crown.cards) for (const part of [crown, crown.cards]) settle(part.positions, figure, fit, low ? 5 : part.cards ? 2.5 : 1.2);
  yield* coilyEdge(crown, fit, low, { count: 3900, depth: 15, wide: .7 });
  yield* finishCoils(crown, figure, fit, low);
}, coily);

// Larger, separate coils with their own weight: fuller at the sides, and
// each one droops a little at the tip.
const twistOut = defineStyle('twist_out', function* ({ crown, fit, low, figure }) {
  yield* coils(crown, fit, low, generator(227), {
    depth(turn, t) {
      const d = direction(turn, t);
      const shoulder = .07 * templeTurn(abs(MathUtils.euclideanModulo(turn + PI, tau) - PI)) * smoothstep(t, .5, .9);
      return (50 + 20 * abs(d.x) + 10 * max(0, -d.z) - 6 * max(0, d.z)) * smoothstep(1 - t - shoulder, 0, lerp(.27, .38, smoothstep(cos(turn), .1, .9))) ** .75;
    },
    count: 300, radius: 6, pitch: 11, band: 4.6, splay: .45, droop: .24, core: .52, bands: 3, tufts: 2200, tuft: .85, mixed: .6, shade: .34, bed: .84, tuck: true, overhang: .52,
  });
  yield* coilyEdge(crown, fit, low, { count: 3600, depth: 30, wide: .5 });
  yield* finishCoils(crown, figure, fit, low);
}, coily);

const curlyBob = defineStyle('curly_bob', function* ({ crown, lengths, fit, low, figure }) {
  const body = yield* settled(figure, fit);
  yield* cap(crown, fit, { solidLoft: 2, edge: { kind: 'coiled', seed: 67, bands: open } }, low);
  underlay(crown, fit, low);
  // The cuff combs the first turn downwards. Starting the free section
  // at full volume gives the locks a horizontal kink behind the ears.
  yield* ringlets(lengths, fit, low, generator(229), body, {
    rings: [[.12, 8], [.3, 14], [.5, 20], [.7, 24], [.88, 26], [.97, 20]],
    tip: () => max(body.chin - 4, body.shoulder + 40), volume: fit.cover ? 18 : 24, short: true, radius: 10.5,
  });
  yield* springs(crown, figure, fit, low, generator(241), 10.5);
  // Beside the face it turns with the jaw.
}, { ...curly, weight: (x, y, z) => smoothstep(-y, 40 + 40 * smoothstep(z, -30, 30), 150 + 20 * smoothstep(z, -30, 30)) });

const longCurls = defineStyle('long_curls', function* ({ crown, lengths, fit, low, figure }) {
  const body = yield* settled(figure, fit);
  yield* cap(crown, fit, { solidLoft: 2, edge: { kind: 'coiled', seed: 67, bands: open } }, low);
  lengths.weight = drape(body);
  underlay(crown, fit, low);
  yield* ringlets(lengths, fit, low, generator(233), body, {
    rings: [[.12, 9], [.3, 17], [.5, 24], [.7, 28], [.88, 30], [.97, 24]],
    tip: fall => body.shoulder - (abs(fall) < 1.45 ? 58 : 112 + 30 * smoothstep(abs(fall), 1.6, 2.6)),
    volume: 30, flare: .1, radius: 9, sparse: 3.15,
  });
  yield* springs(crown, figure, fit, low, generator(251), 9);
}, { ...curly });

// Locs take months to grow out a dye. On dark skin, light ones show dark hair at
// the scalp, unless the recipe gives its colour.
const hex = /^#[0-9a-f]{6}$/i, bright = c => .2126 * c.r + .7152 * c.g + .0722 * c.b;
function grownOut({ color, figure, options: { roots, wig } }) {
  if (roots !== undefined && !(typeof roots === 'string' && hex.test(roots))) throw new TypeError('Expected roots of the hair as #rrggbb');
  if (roots || wig || figure.years?.grey > .3) return roots ?? color;
  return bright(new Color(figure.skinHex)) < .16 && bright(new Color(color)) > .08 ? '#2b1e19' : color;
}

// Shoulder-length locs: over the shoulders at the back, to the collarbone in front.
const locsStyle = defineStyle('locs', function* ({ lengths, fit, low, figure }) {
  const body = yield* settled(figure, fit);
  lengths.weight = drape(body);
  yield* locs(lengths, fit, low, generator(239), body, figure);
}, { ...coily, overEars: true, options: ['roots'], grown: grownOut, strands: strands('matted'), cards: strandCards, * follicles({ figure, fit }) {
  const line = hairlineCover(yield* measureLine(figure, fit), { depth: 1, soft: .05 }), { cover } = yield* sections(figure, fit);
  return Object.assign(d => {
    const share = line(d);
    return share && share * cover(d);
  }, { reach: 2.2, inside: line.inside });
} });

export const styles = { afro, short_curls: shortCurls, twist_out: twistOut, curly_bob: curlyBob, long_curls: longCurls, locs: locsStyle };
export const catalog = [
  { id: 'afro', label: 'Rounded afro', group: 'coils', family: 'female', color: '#2a1d18', frame: { height: .56, drop: .04 } },
  { id: 'short_curls', label: 'Short tapered curls', group: 'coils', family: 'male', color: '#241815' },
  { id: 'twist_out', label: 'Twist-out', group: 'coils', family: 'male', color: '#33221b', frame: { height: .56, drop: .04 } },
  { id: 'curly_bob', label: 'Curly bob', group: 'curls', family: 'female', color: '#4a2d1f' },
  { id: 'long_curls', label: 'Long ringlets', group: 'curls', family: 'female', color: '#3a2219', frame: { height: .62, drop: .13 } },
  { id: 'locs', label: 'Shoulder-length locs', group: 'locs', family: 'male', color: '#2b1e19', frame: { height: .56, drop: .1 } },
];
