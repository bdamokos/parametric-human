// Curly and coily hair: an afro, short curls, a curly bob, long ringlets,
// locs and a twist-out. The curl is in the geometry, as bands wound around
// the centreline of each lock, and in the fibres of its own strand atlas.
import {
  CatmullRomCurve3, DataTexture, DoubleSide, LinearFilter, LinearMipmapLinearFilter, MathUtils, MeshStandardMaterial,
} from 'three';
import { catalog as eyewear } from '../accessories/eyewear.mjs';
import { columns } from '../accessories/kit.mjs';
import { worldPoint } from '../math.mjs';
import { contract } from '../contract.mjs';
import { fittedPositions } from '../garment.mjs';
import { generator, strandCards } from '../strands.mjs';
import { cap, defineStyle, fringe, fringeBands, generatedHair, hairlineHeight, tau, v } from './kit.mjs';

// Ringlets that reach the neck hide the ears and the nape.
const open = { brow: fringeBands.brow, sideburn: fringeBands.sideburn };

const { sin, cos, abs, sqrt, min, max, PI } = Math, { lerp, smoothstep } = MathUtils;

// The fibres of a card are small coils seen from the side: a sine across the
// lane, brighter on the near half of each turn. Fibres of one clump keep
// roughly in step and `gather` draws them together. As in the straight
// atlas, the four lanes thin out from the body of a lock to a few loose hairs.
function atlas(size, { counts, turns, swing, scatter, gather }) {
  const random = generator(419), pixels = new Uint8Array(size * size * 4);
  const width = size / 4;
  for (const [lane, count] of counts.entries()) {
    const clumps = Array.from({ length: Math.ceil(count / 6) }, () => [tau * random(), .85 + .3 * random()]);
    for (let i = 0; i < count; i++) {
      // Leave a gap between the clumps, so a band parts into strands.
      const clump = Math.floor(i / count * clumps.length), [step, rate] = clumps[clump];
      const centre = .14 + .72 * lerp((i + random()) / count, (clump + .5) / clumps.length, gather);
      const phase = step + scatter * (random() - .5), reach = swing * (.6 + .8 * random());
      const tone = 68 + 186 * random(), warm = 1 - .08 * random();
      const start = random() * (.03 + .08 * abs(centre - .5));
      const end = 1 - (random() * .13 + .16 * abs(centre - .5)) * (lane === 0 ? .3 : 1);
      const radius = (.0048 + .0045 * random()) * width;
      const at = y => width * (lane + centre + reach * sin(tau * turns * rate * y / size + phase));
      for (let y = Math.floor(start * size); y < end * size; y++) {
        const t = y / size, x = at(y), next = at(y + 1);
        const taper = smoothstep(t, start, start + .08) * (1 - smoothstep(t, end - .2, end));
        const r = radius * sqrt(taper), near = cos(tau * turns * rate * t + phase);
        // A steep stretch of the coil spans several pixels of one row.
        const from = min(x, next), to = max(x, next);
        for (let j = Math.floor(from - r); j <= Math.ceil(to + r); j++) {
          const index = 4 * (y * size + j);
          const distance = max(from - j - .5, j + .5 - to, 0);
          const coverage = MathUtils.clamp(r + .5 - distance, 0, 1) * min(1, taper * 5);
          if (pixels[index + 3] >= 255 * coverage) continue;
          const value = min(255, tone * (.74 + .26 * near) * (.9 + .1 * cos(9 * t + phase)));
          pixels.set([value, value * warm, value * warm * warm, 255 * coverage], index);
        }
      }
    }
  }
  const map = new DataTexture(pixels, size, size);
  map.name = 'Curls';
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  map.anisotropy = 4;
  return map;
}

const fibres = {
  curly: { counts: [48, 30, 14, 6], turns: 6, swing: .06, scatter: .9, gather: .45 },
  coily: { counts: [54, 36, 17, 7], turns: 20, swing: .06, scatter: tau, gather: 0 },
};
const strands = kind => (id, color, studio, own) => own(new MeshStandardMaterial({
  name: 'Hair_' + id + '_cards', color, vertexColors: true, roughness: .93,
  map: own(atlas(studio ? 1024 : 512, fibres[kind])), side: DoubleSide, alphaTest: .35, alphaToCoverage: true,
}));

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
// is how far along its guide chain the row sits.
function strip(cards, random, lane, rows, guide = -1) {
  const { positions, triangles, colors, uv, bind } = cards;
  const flip = random() < .5, warmth = .92 + .16 * random();
  const tone = .96 + 1.47 * random(), light = tau * random();
  rows.forEach(({ centre, across, t }, i) => {
    const start = positions.length / 3, s = i / (rows.length - 1);
    const value = tone * (.48 + .52 * smoothstep(s, 0, .24)) * (1 + .14 * sin(7 * s + light));
    for (const u of [0, 1]) {
      positions.push(...centre.clone().addScaledVector(across, 2 * u - 1).toArray());
      bind.push(guide, guide < 0 ? 0 : t);
      uv.push((lane + (flip ? 1 - u : u)) / 4, s);
      colors.push(value * warmth, value, value / warmth);
    }
    if (i) triangles.push(start - 2, start - 1, start, start - 1, start + 1, start);
  });
}

// A ringlet: bands of hair wound around the centreline like a spring cut
// from tape. A hanging lock starts as flat bands side by side on the scalp,
// facing `facing`, and its weight keeps the coil open over the first
// `stretch` of its length. With `trail` the bands are strands of one curl
// instead of separate coils: a second close behind the first and thinner
// strays after it. With a `key` it swings on a guide chain. `core` is the
// share of the radius filled by a dark strand that closes the spiral.
function ringlet(hair, low, random, path, { length, radius, pitch, band, key, facing, bands = 2, trail = false, stretch = 0, core = 0, lane = 0 }) {
  const guide = key === undefined ? -1 : hair.guide(key, path), solid = !hair.cards;
  const open = t => stretch ? .45 + .55 * smoothstep(t, .02, stretch) : 1;
  // Space the frames evenly around the coil instead of along the lock.
  const samples = 40, wound = [0];
  for (let i = 1; i <= samples; i++) wound.push(wound[i - 1] + open((i - .5) / samples) / samples);
  const turns = length / pitch * wound[samples], n = max(4, Math.ceil(turns * (low ? 5 : 6)));
  const stops = [], hand = random() < .5 ? -1 : 1, start = stretch ? 0 : tau * random();
  for (let i = 0; i <= n; i++) {
    const target = wound[samples] * i / n;
    let k = 1;
    while (k < samples && wound[k] < target) k++;
    stops.push(min(1, (k - 1 + (target - wound[k - 1]) / (wound[k] - wound[k - 1])) / samples));
  }
  const frames = sweep(path, stops, facing);
  const girth = t => (stretch ? open(t) : smoothstep(t, -.08, .14)) * (1 - .3 * smoothstep(t, .8, 1));
  // The fibres of the atlas fray the tip. The band itself stays wide.
  const half = t => .5 * band * (low ? 1.7 : 1) * smoothstep(t, -.1, .08) * (1 - .3 * smoothstep(t, .9, 1));
  function wind(k) {
    const count = solid || low ? 1 : bands, stray = trail ? min(k, 2) : 0;
    const behind = trail ? [0, .62, 2.5 + k][stray] : tau * k / count, slim = [1, .9, .55][stray];
    const centres = frames.map(({ t, p, normal, binormal }, i) => {
      const a = start + hand * (tau * turns * i / n + behind * open(t));
      const radial = normal.clone().multiplyScalar(cos(a)).addScaledVector(binormal, sin(a));
      const aside = (k - (count - 1) / 2) * 1.3 * band * (1 - open(t));
      return { t, radial, centre: p.clone().addScaledVector(radial, (1 - .1 * stray) * radius * girth(t)).addScaledVector(binormal, aside) };
    });
    // The band lies across its own course, flat against the coil.
    return centres.map(({ t, radial, centre }, i) => {
      const course = centres[min(i + 1, n)].centre.clone().sub(centres[max(i - 1, 0)].centre).normalize();
      return { t, radial, centre, across: course.cross(radial).normalize().multiplyScalar(slim * half(t)) };
    });
  }
  if (solid) {
    wind(0).forEach(({ t, radial, centre, across }, i) => {
      const end = i === 0 || i === n;
      hair.follow(guide, t);
      hair.row(end ? 1 : low ? 4 : 6, angle => end ? centre
        : centre.clone().addScaledVector(across, sin(angle)).addScaledVector(radial, .3 * band * cos(angle)), i === 0);
    });
    hair.follow(-1);
    return;
  }
  for (let k = 0; k < (low ? 1 : bands); k++) strip(hair.cards, random, trail ? min(lane + k, 3) : (lane + k) % 3, wind(k), guide);
  if (!core) return;
  const m = max(2, Math.ceil(n / 6));
  for (let j = 0; j <= m; j++) {
    const { t, p, normal, binormal } = frames[Math.round(.9 * n * j / m)], end = j === 0 || j === m;
    const r = core * radius * girth(t);
    hair.follow(guide, t);
    hair.row(end ? 1 : 3, angle => end ? p
      : p.clone().addScaledVector(binormal, r * sin(angle)).addScaledVector(normal, r * cos(angle)), j === 0, () => .22);
  }
  hair.follow(-1);
}

// The dark body of a mass of coils, `depth(turn, t)` millimetres off the
// scalp. It closes the gaps between the clumps and gives them depth.
function mass(hair, fit, low, depth, shade, relief) {
  const count = low ? 56 : hair.cards ? 64 : 96, rows = low ? 9 : hair.cards ? 18 : 28;
  const lumps = (turn, t) => sin(9 * turn + 4 * sin(7 * t)) * sin(13 * t + 3 * sin(5 * turn));
  hair.row(1, () => place(fit, 0, 0, depth(0, 0)), true, () => shade);
  for (let k = 1; k <= rows; k++) {
    const t = .93 * k / rows;
    hair.row(count, angle => place(fit, tau - angle, t, k === rows ? 2.5 : max(2.5, depth(tau - angle, t) * (1 + relief * lumps(tau - angle, t)))),
      false, angle => shade * (1 + .22 * lumps(tau - angle, t)));
  }
}

const templeTurn = a => smoothstep(a, .73, .97) * (1 - smoothstep(a, 1.1, 1.28));
const behindEar = a => smoothstep(a, 1.59, 1.96) * (1 - smoothstep(a, 2.33, 2.53));

// A mass of short coils standing off the scalp, as deep as `depth(turn, t)`.
// Each clump is a small ringlet rooted in the dark body. Flat tufts of coiled
// fibres fill in between them and fray the outline.
function coils(hair, fit, low, random, { depth, count, radius, pitch, band, splay = .5, droop = 0, core = .6, bands = 1, tufts = 0, overhang = 1, tuck = false }) {
  if (!hair.cards) {
    // Without cards the body is the hair. Rounded clumps break its outline.
    mass(hair, fit, low, (turn, t) => .86 * depth(turn, t), .7, .1);
    const n = low ? 110 : 260;
    for (let i = 0; i < n; i++) {
      const turn = i * 2.39996 + random(), t = .9 * sqrt((i + .5) / n), reach = depth(turn, t);
      const size = min(1, reach / 30) * (low ? 15 : 10) * (.7 + .6 * random()), tone = .66 + .2 * random();
      if (reach < 8) continue;
      const base = place(fit, turn, t, .8 * reach), normal = base.clone().sub(fit.centre).normalize();
      const side = normal.clone().cross(v(.3, 1, .2)).normalize(), up = side.clone().cross(normal);
      const ring = (wide, high) => angle => base.clone().addScaledVector(side, wide * size * sin(angle))
        .addScaledVector(up, wide * size * cos(angle)).addScaledVector(normal, high * size);
      hair.row(1, ring(0, .95), true, () => tone);
      hair.row(low ? 5 : 7, ring(.72, .62), false, () => tone);
      hair.row(low ? 5 : 7, ring(1, 0), false, () => .8 * tone);
    }
    return;
  }
  mass(hair, fit, low, (turn, t) => (low ? core + .12 : core) * depth(turn, t), .2, .06);
  const n = low ? Math.round(count / 5) : count, scale = low ? 1.7 : 1;
  for (let i = 0; i < n; i++) {
    const turn = i * 2.39996 + random(), t = sqrt((i + .5) / n);
    const reach = depth(turn, t), d = direction(turn, t);
    const lean = splay * sqrt(random()), spin = tau * random(), long = .8 + .45 * random();
    // Where the mass is shallow the coils are finer, down to a tight nap.
    const fine = MathUtils.clamp(reach / (4.5 * radius), .55, 1);
    const size = radius * scale * fine * (.8 + .4 * random()), lift = max(1.1 * size + 2, core * reach - 4);
    if (reach < 6) continue;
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
    const over = overhang * (smoothstep(around, .35, .7) * (1 - smoothstep(around, .95, 1.1)) + .5 * smoothstep(around, 2.2, 2.7));
    const axis = normal.clone().addScaledVector(up, lean * cos(spin) * (1 - rim) + (.3 - .65 * over) * rim)
      .addScaledVector(normal.clone().cross(up), lean * sin(spin) * (1 - .6 * rim)).normalize();
    const length = max(6, (reach - lift) * long / max(.7, axis.dot(normal)));
    const sag = droop * length * (1 - rim + 2.5 * rim * over) * (1 - .8 * max(0, normal.y));
    const path = s => root.clone().addScaledVector(axis, length * s).add(v(0, -sag * s * s, 0));
    ringlet(hair, low, random, path, { length, radius: size, pitch: pitch * scale * fine, band: band * scale * fine, bands, lane: i % 3 === 2 ? 1 : 0 });
  }
  const m = low ? Math.round(tufts / 3) : tufts;
  for (let i = 0; i < m; i++) {
    const turn = tau * random(), t = .88 * sqrt(random()), reach = depth(turn, t);
    // Most tufts lie low over the dark body and hide it. The rest stand up
    // through the coils.
    const rise = random() ** 2, tilt = .06 + (.3 + .65 * rise) * random(), spin = tau * random();
    // Shorten the tuft where the tucked rim turns sharply into the nape.
    const tuckShare = tuck ? behindEar(min(turn, tau - turn)) * smoothstep(t, .73, .88) : 0;
    const size = scale * (13 + 12 * random()) * min(1, reach / 25) * (1 - .63 * tuckShare);
    const height = max(4 + .15 * size, reach * (core + (1 - core) * (.04 + .86 * rise)));
    const lane = [0, 1, 1, 2, 2, 3][i % 6];
    if (reach < 7) continue;
    const p = place(fit, turn, t, height), normal = p.clone().sub(fit.centre).normalize();
    const side = normal.clone().cross(v(cos(spin), sin(spin) * .7, sin(spin))).normalize();
    const axis = side.clone().cross(normal).multiplyScalar(cos(tilt)).addScaledVector(normal, sin(tilt));
    strip(hair.cards, random, lane, [0, .34, .67, 1].map(s => ({
      centre: p.clone().addScaledVector(axis, size * (s - .3)).addScaledVector(normal, .18 * size * sin(PI * s)),
      across: side.clone().multiplyScalar(.5 * size),
    })));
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

// The centreline of a lock rooted at `turn` and `t` on the scalp. It lies
// over the head, at least `rest` millimetres off the scalp beyond its root,
// to the hairline at `fall`, where it stands off by `volume`, and hangs to
// the height `tip`. Past the shoulders it
// keeps `clear` of the measured body: in front of the shoulder for a lock
// from the temple, behind it for the rest.
function hang(fit, body, random, { turn, t, fall, volume, tip, rest, flare = 0, clear = 30, crest = 0, tuck = true }) {
  const root = place(fit, turn, t, .55 * rest + 2), points = [root];
  // Hair from the front hairline arches back over the crown first.
  const arch = crest + .34 * smoothstep(t, .5, 1) * (1 - smoothstep(abs(turn), .8, 1.3));
  // A lock that crosses much of the head takes more points to stay on it.
  const hops = 2 + Math.round(abs(fall - turn) / .5);
  for (let h = 1; h <= hops; h++) {
    const f = h / (hops + 1);
    points.push(place(fit, lerp(turn, fall, f), lerp(t, 1, f) - arch * sin(PI * f), max(rest, volume * (.22 + .78 * f * f))));
  }
  const edge = place(fit, fall, 1, volume), front = abs(fall) < 1.45, side = Math.sign(edge.x);
  points.push(edge);
  const drop = edge.y - tip, n = Math.round(drop / 26), sway = tau * random();
  const level = body.shoulder + 38, long = tip < level;
  for (let i = 1; i <= n; i++) {
    const s = i / n, y = edge.y - drop * s;
    const p = v(edge.x * (1 + flare * s) + 7 * sin(sway + 5 * s), y, edge.z * (1 + .5 * flare * s) + 7 * cos(sway + 4 * s));
    // Below the jaw a lock from the temple comes in towards the neck.
    if (front && tuck) p.x = lerp(p.x, side * min(abs(p.x), 74), smoothstep(edge.y - y, 50, 120));
    if (long) {
      // Sweep towards the chest or the back before the shoulder is in the way.
      const swept = smoothstep(edge.y - y, 0, edge.y - level);
      const limit = front ? body.front(p.x, body.shoulder - 25) : body.back(p.x, body.shoulder - 25);
      p.x = lerp(p.x, side * min(abs(p.x), front ? 88 : 104), swept);
      if (limit !== undefined) p.z = lerp(p.z, front ? max(p.z, limit + clear) : min(p.z, limit - clear), swept);
    }
    const limit = front ? body.front(p.x, y) : body.back(p.x, y);
    if (limit !== undefined) p.z = front ? max(p.z, limit + clear) : min(p.z, limit - clear);
    points.push(p);
  }
  const curve = new CatmullRomCurve3(points);
  curve.arcLengthDivisions = 48;
  return { path: s => curve.getPointAt(min(s, 1)), length: curve.getLength(), facing: root.clone().sub(fit.centre).normalize() };
}

// Rows of roots from the crown to the hairline. Hair from the front of the
// scalp falls to the temples and leaves the face free.
function* roots(random, rings, parting = 1.04) {
  for (const [t, count] of rings) {
    for (let i = 0; i < count; i++) {
      const turn = (i + .5 * (t * 10 % 2 > 1 ? 1 : 0) + .5 * (random() - .5)) / count * tau - PI;
      const aside = Math.sign(turn || 1) * max(abs(turn), parting + (random() < .5 ? .34 * random() : .5 + .4 * random()));
      yield { turn, t, fall: aside, sector: Math.floor((aside + PI) / tau * 13.999) };
    }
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

// A dark sheet of hair around the back of the neck, inside the outer locks,
// so that the gaps between them show depth instead of skin. It wraps the
// neck and lies flat against the back below it. Loose strands hang over it.
function curtain(hair, fit, body, low, random, tip) {
  const top = place(fit, PI, .9, 30), n = low ? 5 : 10;
  const path = s => {
    const y = lerp(top.y, tip, s), limit = body.back(40, y);
    return v(0, y, min(top.z, limit === undefined ? top.z : limit - 30));
  };
  const ring = (s, angle, out) => {
    const p = path(s), wrap = 42 * smoothstep(p.y, body.shoulder + 25, body.shoulder + 70);
    return p.add(v((fit.radii.x * .8 + 10 * s + out) * sin(angle), 0, (12 + out) * cos(angle) + wrap * sin(angle) ** 2));
  };
  const guide = hair.guide('curtain', path);
  for (let i = -1; i <= n; i++) {
    // Full width from the top, under the nape, and closed at both ends.
    const s = max(i, 0) / n, end = i < 0 || i === n;
    hair.follow(guide, s);
    hair.row(end ? 1 : low ? 8 : 14, angle => end ? path(s) : ring(s, angle, 0), i < 0, () => .18);
  }
  hair.follow(-1);
  if (!hair.cards) return;
  const count = low ? 8 : 16, half = (low ? 1.2 : 1.7) * fit.radii.x / count, span = low ? 2.4 : 3.4;
  for (let k = 0; k < count; k++) {
    const angle = PI + span * ((k + random()) / count - .5), phase = tau * random();
    strip(hair.cards, random, k % 2, Array.from({ length: n + 1 }, (_, i) => {
      const t = i / n, at = angle + .12 * sin(5 * t + phase);
      return { t, centre: ring(t, at, 4), across: ring(t, at + .01, 4).sub(ring(t, at - .01, 4)).normalize().multiplyScalar(half) };
    }), guide);
  }
}

// Ringlets from rows of roots, to chin length or past the shoulders. Every
// third root adds a thinner stray spiral that lifts off the mass.
function ringlets(hair, fit, low, random, body, { rings, tip, volume, flare, radius, sparse = 2.4 }) {
  const scale = low ? 1.3 : 1;
  let index = 0;
  for (const { turn, t, fall, sector } of roots(random, low ? rings.map(([at, count]) => [at, Math.ceil(count / sparse)]) : rings)) {
    for (const stray of index++ % 3 || low ? [0] : [0, 1]) {
      const size = radius * scale * (stray ? .55 : .7 + .6 * random());
      // Locks from the temples lie closer, against the cheek and the neck.
      const close = !low && abs(fall) < 1.45 ? .6 : 1;
      const { path, length, facing } = hang(fit, body, random, {
        turn: turn + .1 * stray, t, fall: fall + .08 * stray, tip: tip(fall) + 44 * random() - 14 + 30 * stray, flare, tuck: !low,
        volume: close * (volume + 14 * (1 - t) + 9 * random() + 5 * stray) * (low ? 1.3 : 1), clear: close * (16 + 1.3 * size), rest: size + (low ? 12 : 4),
      });
      ringlet(hair, low, random, path, {
        length, radius: size, pitch: 2.5 * size * (.8 + .4 * random()), band: (stray ? 1.1 : .82) * size,
        key: sector, facing, bands: stray ? 1 : 2, trail: true, stretch: .2, core: stray ? 0 : .5, lane: 2 * stray,
      });
    }
  }
  curtain(hair, fit, body, low, random, tip(PI) + 60);
}

// A loc: a tapered rope with an uneven surface, wrapped in bands of matted
// fibres that roughen its outline. It rises from `root` in its pad.
function rope(hair, low, random, root, path, length, radius, key) {
  const guide = hair.guide(key, path), n = max(4, Math.round(length / (low ? 34 : 10)));
  // The last ring sits just short of the end, for a blunt tip.
  const frames = sweep(path, Array.from({ length: n + 1 }, (_, i) => i < n ? i / (n - 1) * (1 - 3 / length) : 1));
  const phase = tau * random(), kink = tau * random(), hand = random() < .5 ? -1 : 1;
  const girth = t => radius * (low ? 1.12 : 1) * (.7 + .3 * smoothstep(t, 0, .1)) * (1 - .36 * smoothstep(t, .5, 1)) *
    (1 + .08 * sin(phase + 31 * t) + .05 * sin(kink + 53 * t));
  const centres = frames.map(({ t, p, normal, binormal }) =>
    p.clone().addScaledVector(normal, sin(kink + 17 * t)).addScaledVector(binormal, cos(phase + 13 * t)));
  hair.follow(guide, 0);
  hair.row(1, () => root, true, () => .6);
  frames.forEach(({ t, tangent, normal, binormal }, i) => {
    const c = centres[i], r = girth(t);
    hair.follow(guide, t);
    hair.row(i === n ? 1 : low ? 4 : 7, angle => i === n ? c.clone().addScaledVector(tangent, .8 * r)
      : c.clone().addScaledVector(binormal, r * sin(angle)).addScaledVector(normal, r * cos(angle)),
    false, angle => .6 + .16 * sin(2 * angle + hand * 45 * t + phase) + .08 * sin(kink + 80 * t));
  });
  hair.follow(-1);
  if (!hair.cards) return;
  for (let k = 0; k < (low ? 1 : 3); k++) {
    const rows = frames.map(({ t, normal, binormal }, i) => {
      const a = phase + tau * k / 3 + hand * tau * t * length / 60, r = girth(t);
      const radial = normal.clone().multiplyScalar(cos(a)).addScaledVector(binormal, sin(a));
      const course = centres[min(i + 1, n)].clone().sub(centres[max(i - 1, 0)]).normalize();
      return { t, centre: centres[i].clone().addScaledVector(radial, r + .4), across: course.cross(radial).normalize().multiplyScalar(.85 * r) };
    });
    // The rope starts above the pad. Run its fibres all the way down
    // around the stem, closing the exposed ring between pad and rope.
    if (!low) {
      const first = rows[0], base = root.clone().lerp(first.centre, .27);
      rows.unshift({ t: 0, centre: base, across: first.across.clone().multiplyScalar(.56) });
    }
    strip(hair.cards, random, k % 2, rows, guide);
  }
}

// Locs on a grid of gently wandering partings. The hair of each cell gathers into a
// low pad around its root, and the scalp shows as fine lines between the
// pads. Locs from the front hang at the temples, in front of the ears, or
// lie back over the crown.
function locs(crown, lengths, fit, low, random, body) {
  const edge = generator(242);
  const rings = [[.08, 7], [.22, 12], [.36, 17], [.5, 21], [.64, 24], [.78, 25], [.92, 25]];
  // Warp the whole chart together so adjacent pads share the same
  // wandering seam. The hanging lock leaves the shifted centre of its pad.
  const warp = (a, s) => [
    a + .028 * sin(5 * a + 8 * s) + .013 * sin(11 * a - 13 * s),
    s + .011 * cos(4 * a + 5 * s) + .005 * sin(13 * a - 9 * s),
  ];
  for (const [k, [row, count]] of rings.entries()) {
    for (let i = 0; i < count; i++) {
      const col = (i + .5 * (k % 2)) / count * tau - PI, wide = .97 * PI / count, deep = .067;
      const [turn, t] = warp(col, row);
      // Round the corners of each section. Parameterise by angle about
      // the root so adjacent fans stay in order as they twist inwards.
      const section = (angle, f, lift) => {
        const x = sin(angle), y = cos(angle);
        const scale = f / (abs(x) ** 5 + abs(y) ** 5) ** .2;
        return place(fit, ...warp(col + scale * wide * x, row + scale * deep * y), lift);
      };
      const comb = crown.cards && !low, outer = k === rings.length - 1;
      crown.row(1, () => place(fit, turn, t, comb ? 4 : 5.4), true, () => .72);
      if (!low) crown.row(8, angle => section(angle, .53, comb ? 2.7 : 4.6), false, () => .66);
      crown.row(low ? 6 : 8, angle => section(angle, comb ? .8 : 1, comb ? 1.65 : 2.6), false, () => .5);
      crown.row(1, () => place(fit, turn, t, comb ? 1 : 2.2), false, () => .5);
      if (comb) {
        // Comb the whole perimeter into the stem. The outer row has
        // extra, finer hairs along its exposed edge at the face and nape.
        const n = crown.cards.studio ? 26 : 15, fringe = outer ? Math.ceil(n / 2) : 0;
        const phase = edge() * tau, twist = .34 + .36 * edge();
        // The skin of the nape follows part of the neck turn.
        const nape = outer ? 1.65 * smoothstep(-cos(col), .35, .85) : 0;
        for (let j = 0; j < n + fringe; j++) {
          const fine = j >= n;
          const a = fine ? 2.1 * ((j - n + edge()) / fringe - .5) : phase + tau * (j + .45 * edge()) / n;
          const half = (fine ? .12 : tau / n) * (.79 + .4 * edge());
          const reach = fine ? 1 + .16 * edge() : .91 + .1 * edge();
          const base = nape + (fine ? .8 : 1.45) + .58 * edge(), bend = twist + .14 * edge();
          const rows = [0, .25, .5, .75, 1].map(s => {
            const angle = a + bend * s, f = lerp(reach, .095, s);
            const lift = lerp(base, 6.8, s) + .75 * sin(PI * s);
            const centre = section(angle, f, lift);
            const across = section(angle + half, f, lift).sub(section(angle - half, f, lift)).multiplyScalar(.5);
            return { centre, across };
          });
          // Separate the dressing from the hanging loc's random stream.
          strip(crown.cards, j < 4 ? random : edge, fine ? 2 : j % 2, rows);
        }
      }
      const temple = .95 + .47 * random(), back = t < .6 && random() < .5;
      const aside = Math.sign(turn || 1) * max(abs(turn), back ? 2.2 + .7 * random() : temple);
      const front = abs(aside) < 1.45;
      const { path, length } = hang(fit, body, random, {
        turn, t, fall: aside, tip: body.shoulder - (front ? 18 : 40) + 36 * random(), flare: .04, crest: back ? .3 * smoothstep(abs(aside) - abs(turn), .6, 1.4) : 0,
        volume: 17 + 9 * (1 - t) + 5 * random() + 9 * (1 - smoothstep(abs(aside), 1.8, 2.1)), clear: 14, rest: 14.5,
      });
      rope(lengths, low, random, place(fit, turn, t, 4), path, length, 4.4 + 1.4 * random(), Math.floor((aside + PI) / tau * 13.999));
    }
  }
}

// Hair beside the face turns with the head as far as the chin. Behind the
// neck it starts to stay with the back sooner. From the shoulders down it
// all rests on the body.
function drape(x, y, z) {
  const front = smoothstep(z, -30, 30);
  return smoothstep(-y, 10 + 50 * front, 100 + 22 * front);
}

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
        const pinch = max(rear, .8 * temple);
        const start = outline - (.11 * rear + .026 * temple) * (1 - inward);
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
    min(t, .975 + .02 * sin(9 * angle) + .015 * sin(23 * angle + 1))), centre);
  return { ...cards, hairline };
}

const curly = { cards: waves, strands: strands('curly'), structure: 'curly', roughness: .95 };
const coily = { cards: nap, strands: strands('coily'), structure: 'coily', roughness: 1 };

// A short, close nap under the overhanging afro. The helix can be a
// centimetre or more below the cut-out of the convex cap. Measure its
// height from each lobe and lay the roots on the actual temple instead.
function earNap(hair, fit, low) {
  const { figure, origin, centre } = fit, { cards } = hair;
  if (!cards) return;
  const random = generator(613);
  const skin = figure.lod[0].find(m => m.material.name === contract.asset.materials.skin);
  const points = fittedPositions(skin), index = (skin.geometry.userData.fullIndex ?? skin.geometry.index).array;
  const local = p => p.sub(origin).multiplyScalar(1000).sub(centre);
  const vertices = Array.from({ length: points.length / 3 }, (_, i) => local(v().fromArray(points, 3 * i)));
  const across = columns([{ vertices, index }], ['y', 'z', 'x'], p => abs(p.x) > 30 && abs(p.y) < 70 && abs(p.z) < 80);
  for (const side of [-1, 1]) {
    const ear = local(worldPoint(figure.socket(side > 0 ? 'ear_l' : 'ear_r')));
    const rim = vertices.filter(p => side * (p.x - ear.x) > 2 && p.y > ear.y + 10 && p.y < ear.y + 65 &&
      p.z > ear.z - 40 && p.z < ear.z + 10);
    if (!rim.length) continue;
    const top = max(...rim.map(p => p.y));
    const count = low ? 52 : cards.studio ? 520 : 320;
    for (let i = 0; i < count; i++) {
      const z = lerp(-65, 39, (i + random()) / count);
      // Round the front into the temple above the rail. At the back of
      // the helix, follow the plunging edge of the cap in a short taper.
      const dip = smoothstep(-z, 14, 36), rear = smoothstep(-z, 35, 65);
      const edge = top + 4.5 - 8 * dip - 36 * rear + 9 * smoothstep(z, 29, 39) + sin(.47 * z) + .6 * sin(1.3 * z);
      const depth = ((i % 5) + random()) / 5, y = lerp(edge, 19, depth);
      const x = max(...across(y, z).map(a => side * a));
      if (!Number.isFinite(x)) continue;
      const scale = (.5 + .5 * depth) * (.8 + .4 * random()) * (1 - .27 * rear);
      const length = (5 + 9 * random()) * scale, bend = random() - .5;
      // Behind the helix, the neck slides under the head during a turn.
      // Let the last curls rise onto the edge of the fuller crown there.
      const stand = max(1.7, .2 * (top - y)) * smoothstep(-z, 28, 53);
      const root = v(side * (x + (low ? 3.8 : 1.4) + stand), y, z).add(centre);
      // A tight turn at the rim unwinds into the larger crown coils.
      const path = t => root.clone().add(v(side * (.83 * t + .12 * sin(PI * t)), .54 * t, bend * t).multiplyScalar(length));
      ringlet(hair, low, random, path, { length, radius: 1.5 * scale, pitch: 5.4 * scale,
        band: (low ? 3.8 : 2.8) * scale, bands: 1, lane: depth < .14 ? 2 : depth < .5 ? 1 : 0 });
    }
  }
}

const frameMaterials = new Set(eyewear.flatMap(({ id }) =>
  ['frame', 'hardware', 'rims', 'tips'].map(part => 'Accessory_' + id + '_' + part)));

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
      const lift = rise(low, high) * .001;
      if (lift > 0) {
        for (let i = start; i < end; i++) position.setY(i, position.getY(i) + lift);
        moved = true;
      }
      start = end;
    }
    if (moved) {
      position.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
      if (mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      if (mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
    }
  }
}

// A rounded afro. The outline is fullest above the ears and at the back of
// the crown, and rises steeply from the hairline.
const roundedAfro = defineStyle('afro', ({ crown, fit, low }) => {
  // The close temple nap supplies the sideburn transition.
  const bands = { brow: fringeBands.brow, ear: [fringeBands.ear[0], 1.92], nape: [2.34, PI] };
  cap(crown, fit, { edge: { kind: 'coiled', seed: 67, bands } }, low);
  coils(crown, fit, low, generator(211), {
    depth(turn, t) {
      const d = direction(turn, t);
      const angle = abs(MathUtils.euclideanModulo(turn + PI, tau) - PI);
      const inset = .038 * behindEar(angle) * smoothstep(t, .76, .92) +
        .043 * templeTurn(angle) * smoothstep(t, .87, .96);
      return (50 + 14 * abs(d.x) + 6 * max(0, -d.z)) * smoothstep(1 - t - inset, 0, .17) ** .6;
    },
    count: 800, radius: 4.4, pitch: 7.4, band: 5.2, splay: .6, core: .45, tufts: 900, overhang: 0, tuck: true,
  });
  earNap(crown, fit, low);
}, { ...coily, cards: (studio, low) => nap(studio, low, true) });

const afro = {
  ...roundedAfro,
  install(context) {
    roundedAfro.install(context);
    const { figure } = context;
    if (!figure.recipe.accessories?.some(a => eyewear.some(frame => frame.id === (a.id ?? a)))) return;
    let fitted = false;
    return {
      afterPose() {
        if (fitted) return;
        fitted = true;
        combAroundFrames(figure);
      },
    };
  },
};

// Tight curls on top, fading into close-cut sides and back.
const shortCurls = defineStyle('short_curls', ({ crown, fit, low }) => {
  cap(crown, fit, { edge: { kind: 'coiled', seed: 67 } }, low);
  coils(crown, fit, low, generator(223), {
    depth(turn, t) {
      const d = direction(turn, t);
      return max((26 + 7 * max(0, d.z)) * smoothstep(d.y, .26, .7) * smoothstep(1 - t, -.04, .2), 10 * smoothstep(1 - t, .04, .42));
    },
    count: 1500, radius: 4.2, pitch: 7.2, band: 5, splay: .5, core: .4, tufts: 700, overhang: 0,
  });
}, coily);

// Larger, separate coils with their own weight: fuller at the sides, and
// each one droops a little at the tip.
const twistOut = defineStyle('twist_out', ({ crown, fit, low }) => {
  cap(crown, fit, { edge: { kind: 'coiled', seed: 67 } }, low);
  coils(crown, fit, low, generator(227), {
    depth(turn, t) {
      const d = direction(turn, t);
      return (50 + 20 * abs(d.x) + 10 * max(0, -d.z) - 6 * max(0, d.z)) * smoothstep(1 - t, 0, .17) ** .6;
    },
    count: 330, radius: 6.4, pitch: 11, band: 4.6, splay: .45, droop: .3, core: .36, bands: 3, tufts: 700,
  });
}, coily);

const curlyBob = defineStyle('curly_bob', ({ crown, lengths, fit, low, figure }) => {
  const body = torso(figure, fit);
  cap(crown, fit, { edge: { kind: 'coiled', seed: 67, bands: open } }, low);
  underlay(crown, fit, low);
  ringlets(lengths, fit, low, generator(229), body, {
    rings: [[.12, 8], [.3, 14], [.5, 20], [.7, 24], [.88, 26], [.97, 20]],
    tip: () => max(body.chin - 4, body.shoulder + 40), volume: 34, flare: .2, radius: 10.5,
  });
}, { ...curly, weight: (x, y) => smoothstep(-y, 40, 150) });

const longCurls = defineStyle('long_curls', ({ crown, lengths, fit, low, figure }) => {
  const body = torso(figure, fit);
  cap(crown, fit, { edge: { kind: 'coiled', seed: 67, bands: open } }, low);
  underlay(crown, fit, low);
  ringlets(lengths, fit, low, generator(233), body, {
    rings: [[.12, 10], [.3, 18], [.5, 26], [.7, 31], [.88, 34], [.97, 26]],
    tip: fall => body.shoulder - (abs(fall) < 1.45 ? 58 : 112 + 30 * smoothstep(abs(fall), 1.6, 2.6)),
    volume: 30, flare: .1, radius: 9, sparse: 3.4,
  });
}, { ...curly, weight: drape });

// Shoulder-length locs: over the shoulders at the back, to the collarbone in front.
const locsStyle = defineStyle('locs', ({ crown, lengths, fit, low, figure }) => {
  locs(crown, lengths, fit, low, generator(239), torso(figure, fit));
  fringe(crown, fit, low, { kind: 'coiled', seed: 241 });
}, { ...coily, cards: strandCards, weight: drape });

export const styles = { afro, short_curls: shortCurls, twist_out: twistOut, curly_bob: curlyBob, long_curls: longCurls, locs: locsStyle };
export const catalog = [
  { id: 'afro', label: 'Rounded afro', group: 'coils', family: 'female', color: '#2a1d18', frame: { height: .56, drop: .04 } },
  { id: 'short_curls', label: 'Short tapered curls', group: 'coils', family: 'male', color: '#241815' },
  { id: 'twist_out', label: 'Twist-out', group: 'coils', family: 'male', color: '#33221b', frame: { height: .56, drop: .04 } },
  { id: 'curly_bob', label: 'Curly bob', group: 'curls', family: 'female', color: '#4a2d1f' },
  { id: 'long_curls', label: 'Long ringlets', group: 'curls', family: 'female', color: '#3a2219', frame: { height: .62, drop: .13 } },
  { id: 'locs', label: 'Shoulder-length locs', group: 'locs', family: 'male', color: '#2b1e19', frame: { height: .56, drop: .1 } },
];
