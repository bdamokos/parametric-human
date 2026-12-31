// Updos, tails and braids. The hair sweeps into a tie or a knot that rides
// rigidly on the crown, in three tiers of cards over a recessed backing: the
// comb at the hairline, clumped locks pulled towards the tie and stray hairs
// that break the outline. Tails and plaits hang free on one guide chain each
// and drape over the measured neck, shoulders, chest and back.
import { CatmullRomCurve3, MathUtils } from 'three';
import { contract } from '../contract.mjs';
import { fittedPositions } from '../garment.mjs';
import { triangleCells } from '../shared/closest.mjs';
import { generator } from '../strands.mjs';
import { cap, defineStyle as define, fringe, fringeBands, hairlineHeight, lock, meander, openParting, tau, v } from './kit.mjs';
import { hairlineCover } from './scalp.mjs';
import { strandMaterial } from './shading.mjs';
import { measureSkin } from './short.mjs';

const { sin, cos, abs, PI } = Math, { lerp, smoothstep } = MathUtils;
const aim = (angle, h) => v(Math.sqrt(1 - h * h) * sin(angle), h, Math.sqrt(1 - h * h) * cos(angle));
const behind = axis => aim(PI, axis);
// The closely aligned cards of a combed updo can all catch the rim light at
// once. Broaden and soften the cuticle reflection so the strands stay visible.
const combedStrands = (id, color, dense, own) => strandMaterial(id, color, dense, own, dense ? { width: .47, reflection: .25 } : {});

// Hair pulled back still grows from around the ears: the skin there carries
// roots from the temples down to the measured edge, and to the kit's hairline
// elsewhere. It is soft at the brow and the temples. Over an ear and behind it,
// hair is thick a few millimetres from its edge.
const defineStyle = (id, build, options) => define(id, build, { ...options, * follicles({ figure, fit }) {
  const { roots, close } = yield* measureSkin(figure, fit), beside = d => close(Math.atan2(d.x, d.z));
  const cover = hairlineCover(angle => {
    const a = abs(MathUtils.euclideanModulo(angle + PI, tau) - PI);
    return lerp(hairlineHeight(angle), roots(angle), smoothstep(a, .62, .85) * (1 - smoothstep(a, 1.85, 2.1)));
  }, { soft: d => lerp(.12, .06, beside(d)) }), { inside } = cover;
  cover.inside = Object.assign(d => inside(d), { deep: d => lerp(.22, .045, beside(d)) });
  return Object.assign(cover, { stroke: 6, reach: 2.5 });
} });

// Samples of the skin of the head and trunk and of the clothes already worn
// over it, with their outward normals, in the head frame and hashed into
// cells. Triangles of the torso are large, so sample their edges and centres
// as well as their corners.
const bodies = new WeakMap(), cell = 30;
function* body(figure, fit) {
  if (bodies.has(fit)) return bodies.get(fit);
  const slot = (x, y, z) => ((Math.floor(x / cell) + 128) * 256 + Math.floor(y / cell) + 128) * 256 + Math.floor(z / cell) + 128;
  const flank = [], patch = 10, corners = [], normals = [], worn = [], { centre } = fit;
  // The points of a triangle in the head frame, down to the middle of the trunk.
  const read = ({ points }, array, k, [a, b, c]) => {
    a.fromArray(points, 3 * array[k]);
    b.fromArray(points, 3 * array[k + 1]);
    c.fromArray(points, 3 * array[k + 2]);
    return a.y >= -480 && abs(a.x) <= 250;
  };
  const sample = (mesh, array, meets, visit) => {
    const { bare } = mesh, face = [v(), v(), v()], [a, b, c] = face;
    for (let k = 0; k < array.length; k += 3) {
      if (!read(mesh, array, k, face) || !meets(a, b, c)) continue;
      const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
      const middle = a.clone().add(b).add(c).divideScalar(3);
      for (const p of [a.clone(), b.clone(), c.clone(), middle, a.clone().lerp(b, .5), b.clone().lerp(c, .5), c.clone().lerp(a, .5)]) visit({ p, n, bare });
    }
  };
  for (const mesh of figure.lod[0]) {
    const bare = mesh.material.name === contract.asset.materials.skin;
    if (!bare && !(mesh.isSkinnedMesh && (mesh.material.name.startsWith('Garment_') || mesh.userData.overClothes))) continue;
    const points = Float64Array.from(fittedPositions(mesh)), { index: { array }, userData: { sourceIndex, fullIndex } } = mesh.geometry, own = { points, array, bare };
    yield;
    for (let k = 0; k < points.length; k += 3) {
      points[k] = (points[k] - fit.origin.x) * 1000;
      points[k + 1] = (points[k + 1] - fit.origin.y) * 1000;
      points[k + 2] = (points[k + 2] - fit.origin.z) * 1000;
    }
    worn.push(own);
    if (!bare) continue;
    // The bare triangles, for foot().
    const face = [v(), v(), v()], [a, b, c] = face;
    for (let k = 0; k < array.length; k += 3) {
      if (k % 24576 === 24573) yield;
      if (!read(own, array, k, face)) continue;
      corners.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      normals.push(b.clone().sub(a).cross(c.sub(a)).normalize());
    }
    yield;
    // The ears are looked for on the faces of the base, so the hairline stays where it is when the head is subdivided.
    const beside = (axis, middle, reach) => (a, b, c) => Math.min(a[axis], b[axis], c[axis]) - middle < reach && Math.max(a[axis], b[axis], c[axis]) - middle > -reach;
    const level = beside('y', centre.y - 22, 53), across = beside('z', centre.z, 56);
    sample(own, (sourceIndex ?? fullIndex ?? { array }).array, (a, b, c) => level(a, b, c) && across(a, b, c), found => {
      if (abs(found.p.y - centre.y + 22) < 52 && abs(found.p.z - centre.z) < 55) flank.push(found);
    });
  }
  yield;
  // The samples in their cells, once hair that hangs asks for them.
  let cells = null;
  function sorted() {
    if (cells) return cells;
    cells = new Map();
    for (const mesh of worn) sample(mesh, mesh.array, () => true, found => {
      const key = slot(found.p.x, found.p.y, found.p.z);
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(found);
    });
    return cells;
  }
  function near(p, reach, visit) {
    const n = Math.ceil(reach / cell), cells = sorted();
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) for (let k = -n; k <= n; k++) {
      for (const sample of cells.get(slot(p.x + i * cell, p.y + j * cell, p.z + k * cell)) ?? []) visit(sample);
    }
  }
  function nearest(p, reach, bare) {
    // Most points lie close to the skin. The cells around one settle it when
    // they hold a sample nearer than their own size.
    for (const span of reach > cell ? [cell, reach] : [reach]) {
      let best = null, least = reach * reach;
      near(p, span, sample => {
        const distance = sample.p.distanceToSquared(p);
        if (distance < least && (sample.bare || !bare)) [best, least] = [sample, distance];
      });
      if (span === reach || least <= cell * cell) return best;
    }
  }
  // The point of the bare skin closest to p and the direction off the skin
  // there. The scalp is coarse, so measure to its triangles, not to samples.
  // Cards ask for many of these, so look outwards from p patch by patch.
  const faces = triangleCells(Float64Array.from(corners), patch), found = v(), limit = { least: 30 };
  let facing = null, least = 0, from;
  const look = (n, spot) => {
    const x = spot[0] - from.x, y = spot[1] - from.y, z = spot[2] - from.z, distance = x * x + y * y + z * z;
    if (!(distance < least)) return;
    facing = normals[n];
    least = distance;
    limit.least = Math.sqrt(distance);
    found.fromArray(spot);
  };
  function foot(p) {
    from = p;
    facing = null;
    limit.least = 30;
    least = 30 * 30;
    faces.begin();
    for (let ring = 0; ring <= 30 / patch; ring++) {
      faces.ring(p.x, p.y, p.z, ring, limit, look);
      if (least <= (ring * patch) ** 2) break;
    }
    if (!facing) return null;
    const away = p.clone().sub(found);
    return { q: found.clone(), n: away.dot(facing) > .05 ? away.normalize() : facing };
  }
  // Move a point out to `room` millimetres over the skin or cloth nearest to it.
  function clear(p, room) {
    for (let pass = 0; pass < 3; pass++) {
      const sample = nearest(p, room + 25);
      if (!sample) break;
      const gap = p.clone().sub(sample.p).dot(sample.n);
      if (gap >= room) break;
      p.addScaledVector(sample.n, room - gap);
    }
    return p;
  }
  // A high tail drops behind the nape. Inner faces of a turned collar
  // can point into the body, so take the rear envelope of the samples
  // within the lock's radius, independent of their winding.
  function behindNape(p, room) {
    near(p, room + 25, ({ p: q }) => {
      const r2 = room * room - (p.x - q.x) ** 2 - (p.y - q.y) ** 2;
      if (r2 > 0) p.z = Math.min(p.z, q.z - Math.sqrt(r2));
    });
    return p;
  }
  // The jaw swings over the side of the neck when the head turns. A tail
  // that hangs there has to stay outside the circle the jaw sweeps.
  let jaw;
  function sweep(p, margin) {
    if (jaw === undefined) {
      jaw = 0;
      for (const samples of sorted().values()) for (const { p, bare } of samples) if (bare && p.y < -20 && p.y > -85 && p.z < 35) jaw = Math.max(jaw, Math.hypot(p.x, p.z));
    }
    const need = (jaw + margin) * smoothstep(-p.y, 12, 30) * (1 - smoothstep(-p.y, 72, 95)), r = Math.hypot(p.x, p.z);
    if (r < need) p.set(p.x * need / r, p.y, p.z * need / r);
    return p;
  }
  // Lay a point `gap` millimetres over the skin under it.
  function settle(p, gap) {
    const hit = foot(p);
    return hit ? p.copy(hit.q).addScaledVector(hit.n, gap) : p;
  }
  // The ears are the skin at the side of the head that does not face
  // outwards. `wide` is the half-width of the skull above them.
  const ear = { top: -Infinity, front: -Infinity, back: Infinity, wide: 0 };
  for (const { p, n } of flank) if (abs(p.x) > .85 * fit.radii.x && n.x * Math.sign(p.x) < .2) {
    ear.top = Math.max(ear.top, p.y), ear.front = Math.max(ear.front, p.z), ear.back = Math.min(ear.back, p.z);
  }
  if (ear.top > -Infinity) for (const { p } of flank) if (p.y > ear.top + 8) ear.wide = Math.max(ear.wide, abs(p.x));
  bodies.set(fit, { behindNape, clear: (p, room, margin) => margin ? sweep(clear(p, room), margin) : clear(p, room), settle, normal: p => nearest(p, 90)?.n, foot, ear, scalp: yield* measureSkin(figure, fit) });
  return bodies.get(fit);
}

// The centreline of a free tail. Pay it out from the tie along `heading(t)`
// and push every step off the skin, so it slides over the shoulder or the
// chest and hangs straight below them, then relax the kinks. The frame along
// it has `side` across the tail and `out` facing off the skin under it, so a
// plait lies flat on the body.
const spans = 28;
function hang(skin, anchor, heading, length, room, jaw) {
  let path = [anchor.clone()], contact;
  for (let i = 1; i <= spans; i++) {
    // Where the last step met the skin, slide along it instead of into it.
    const step = heading(i / spans).normalize(), into = contact ? step.dot(contact) : 0;
    if (into < 0 && step.addScaledVector(contact, -into).lengthSq() < .04) step.crossVectors(contact, v(1, 0, 0));
    const free = path[i - 1].clone().addScaledVector(step.normalize(), length / spans);
    path.push(skin.clear(free.clone(), room(i / spans), jaw));
    contact = path[i].distanceTo(free) > .01 ? skin.normal(path[i]) : null;
  }
  for (let pass = 0; pass < 3; pass++) {
    path = path.map((p, i) => i && i < spans ? p.clone().lerp(path[i - 1].clone().add(path[i + 1]).multiplyScalar(.5), .5) : p);
    path.forEach((p, i) => i && skin.clear(p, room(i / spans), jaw));
  }
  const curve = new CatmullRomCurve3(new CatmullRomCurve3(path).getSpacedPoints(spans));
  let faces = [];
  for (let i = 0; i <= spans; i++) faces.push(skin.normal(curve.getPoint(i / spans)) ?? faces[i - 1] ?? v(0, 0, -1));
  for (let pass = 0; pass < 3; pass++) faces = faces.map((n, i) => n.clone().add(faces[Math.max(i - 1, 0)]).add(faces[Math.min(i + 1, spans)]).normalize());
  return t => {
    const p = curve.getPoint(t), tangent = curve.getTangent(t), k = Math.min(Math.floor(t * spans), spans - 1);
    const side = tangent.clone().cross(faces[k].clone().lerp(faces[k + 1], t * spans - k)).normalize();
    return { p, side, out: side.clone().cross(tangent), tangent };
  };
}

// A dark hair tie around a tail, on the guide chain of the tail.
function band(hair, frame, chain, t, radius) {
  const { p, side, out, tangent } = frame(t);
  hair.follow(chain, t);
  for (let j = 0; j <= 6; j++) {
    const s = j / 6, edge = j === 0 || j === 6, r = radius * (.88 + .12 * sin(PI * s));
    const centre = p.clone().addScaledVector(tangent, (s - .5) * 6.5);
    hair.row(edge ? 1 : 18, angle => edge ? centre
      : centre.clone().addScaledVector(side, r * sin(angle)).addScaledVector(out, r * cos(angle)), j === 0, a => .2 + .06 * cos(9 * a + j));
  }
  hair.follow(-1);
}

// A stray card on free hair: from `t0` over `span` of the chain it leaves
// the surface at `start(t)` along `away` and bows out by `bow` millimetres.
function stray(hair, chain, t0, span, start, away, bow, lane, half) {
  hair.cards.ribbon(6, lane, s => {
    const t = t0 + span * s, p = start(t), push = away(t);
    const across = start(Math.min(t + .004, 1)).sub(start(t - .004)).cross(push).normalize();
    p.addScaledVector(push, bow * s ** 1.4);
    return u => p.clone().addScaledVector(across, u * half * (.5 + .5 * sin(PI * s)));
  }, chain, s => t0 + span * s);
}

// A tied tail: many narrow locks packed around the centreline, pinched
// under the tie, fullest just below it and thinning into staggered,
// feathered tips, with loose hairs lifting off its surface.
function tail(hair, low, frame, facing, key, { count = 15, girth = 15, twist = 1.3, fine = 72, seed = 5, elastic = .022 } = {}) {
  hair.tie = frame(0).p;
  const random = generator(seed), gathered = t => .34 + .66 * smoothstep(t, .035, .13);
  const strand = (phase, ring, reach) => t => {
    const { p, side, out } = frame(t * reach);
    const spread = girth * ring * gathered(t) * (1 - .45 * smoothstep(t, .45, 1)), a = phase + twist * t;
    return p.addScaledVector(side, spread * cos(a)).addScaledVector(out, .8 * spread * sin(a));
  };
  for (let i = 0; i < count; i++) {
    const outer = i % 3 < 2, ring = outer ? .8 + .22 * random() : .15 + .3 * random();
    const reach = .8 + .2 * random(), full = .4 + .12 * random();
    lock(hair, low, strand(tau * (i + .6 * random()) / count, ring, reach), 36, facing, t => {
      const r = full * girth * gathered(t) * (1 - (hair.cards ? .55 : 1) * smoothstep(t, .7, 1.05));
      return [r, .7 * r];
    }, 12, 30, key);
  }
  const chain = hair.guide(key, t => frame(t).p);
  band(hair, frame, chain, elastic, .62 * girth);
  if (!hair.cards || low) return;
  // Finer locks of uneven length fill the tail between the broad ones.
  for (let i = 0; i < fine; i++) {
    const reach = .5 + .5 * random(), path = strand(tau * random(), 1.08 * Math.sqrt(random()), reach), half = 2.4 + 2 * random();
    hair.mark(path(0));
    hair.cards.ribbon(30, i % 3 ? 1 : 0, t => {
      const p = path(t), { p: core, out } = frame(t * reach);
      const across = path(Math.min(t + .01, 1)).sub(path(Math.max(t - .01, 0))).cross(p.clone().sub(core).addScaledVector(out, 2)).normalize();
      return u => p.clone().addScaledVector(across, u * half * gathered(t) * (1 - .6 * smoothstep(t, .6, 1)));
    }, chain, t => t * reach);
  }
  for (let i = 0; i < 16; i++) {
    const phase = tau * random(), path = strand(phase, 1.12, 1);
    hair.mark(path(0));
    // They lift away from the body, never into the back under the tail.
    stray(hair, chain, .06 + .6 * random(), .16 + .2 * random(), path, t => {
      const { p, out } = frame(t), away = path(t).sub(p).normalize();
      return away.addScaledVector(out, 2 * Math.max(0, -away.dot(out)));
    }, 4 + 9 * random(), 3 - i % 2, 3.2);
  }
}

// Three strands on the braid curve: across the plait at the base rate and
// in depth at twice that rate, a third of a turn apart, so the strand coming
// in from an edge lies over the one in the middle. A strand is a bundle of
// narrow ribbons around a dark core. The weave tightens towards the tie,
// where the strands end together in a tassel.
function plait(hair, low, frame, key, { width = 8, turns = 6, tie = .87, studio = false, seed = 9 } = {}) {
  hair.tie = frame(0).p;
  const random = generator(seed), chain = hair.guide(key, t => frame(t).p);
  // One strand comes from the top of the head and one from each side. The hair at
  // `angle` round a strand is from one part of its third, so that all of it shows on top.
  const grows = (i, angle) => {
    const { p, side, out } = frame(0), all = angle === undefined, a = tau / 3 * ([0, 1, -1][i] + (all ? 0 : .42 * sin(angle)));
    hair.mark(p.addScaledVector(out, cos(a)).addScaledVector(side, sin(a)), undefined, tau / 3 * (all ? 1 : .2));
  };
  const taper = t => 1 - .42 * smoothstep(t, .2, tie), rate = tau * turns;
  const turn = t => rate * (t + .2 * t * t), turned = a => (Math.sqrt(1 + .8 * a / rate) - 1) / .4;
  const girth = t => .56 * width * taper(t) * (.7 + .3 * smoothstep(t, 0, .05)) * (1 - .45 * smoothstep(t, tie - .06, tie) * (1 - .55 * smoothstep(t, tie, tie + .1)));
  // The centre of each strand and the frame of its bundle, sampled once.
  const samples = 420, rails = [0, 1, 2].map(i => {
    const centre = t => {
      const { p, side, out } = frame(t), a = tau * i / 3 + turn(t), tassel = smoothstep(t, tie, 1);
      const woven = width * taper(t) * (.25 + .75 * smoothstep(t, 0, .05)) * (1 - smoothstep(t, tie - .04, tie + .005)) * (1 + .05 * sin(1.7 * a + i));
      return p.addScaledVector(side, woven * sin(a) + (i - 1) * .42 * width * tassel).addScaledVector(out, -.62 * woven * sin(2 * a));
    };
    const rail = Array.from({ length: samples + 1 }, (_, k) => {
      const t = k / samples, p = centre(t), tangent = centre(Math.min(t + .002, 1)).sub(centre(Math.max(t - .002, 0))).normalize();
      const across = tangent.clone().cross(frame(t).out).normalize();
      // A strand swells where it lies on top and is pressed flat underneath.
      const swell = 1 - .16 * sin(2 * (tau * i / 3 + turn(t))) * (1 - smoothstep(t, tie - .05, tie));
      return { p, across, up: across.clone().cross(tangent), wide: girth(t) * swell, deep: .86 * girth(t) * swell };
    });
    return t => rail[Math.round(MathUtils.clamp(t, 0, 1) * samples)];
  });
  const around = (rail, t, angle, scale = 1) => {
    const { p, across, up, wide, deep } = rail(t);
    return p.clone().addScaledVector(across, scale * wide * sin(angle)).addScaledVector(up, scale * deep * cos(angle));
  };
  // The core is the visible plait without cards and the shadow under them.
  rails.forEach((rail, i) => {
    const rows = low ? 44 : 110, count = hair.cards ? (low ? 5 : 7) : low ? 8 : 12, tone = .96 + .06 * cos(2.1 * i);
    grows(i);
    for (let k = 0; k <= rows; k++) {
      const t = k / rows, end = k === 0 || k === rows;
      hair.follow(chain, t);
      hair.row(end ? 1 : count, angle => end ? rail(t).p.clone() : around(rail, t, angle, hair.cards ? .72 : 1 - smoothstep(t, tie + .04, 1)), k === 0,
        angle => tone + .13 * cos(11 * sin(angle) + 9 * t) - .2 * (1 - smoothstep(t, 0, .1)));
    }
  });
  hair.follow(-1);
  band(hair, frame, chain, tie, .62 * width);
  if (!hair.cards) return;

  // A fibre holds its shape over about three turns of the weave. Lay each
  // strand in lengths that start and end where it runs under another.
  const ring = low ? 5 : studio ? 10 : 7, last = turn(tie - .03);
  rails.forEach((rail, i) => {
    const cuts = [0];
    for (let a = PI * (4.25 + 2 * i) - tau * i / 3; a < last - 2 * PI; a += 6 * PI) cuts.push(turned(a));
    cuts.forEach((from, k) => {
      const to = k + 1 < cuts.length ? turned(turn(cuts[k + 1]) + PI) : tie + .012;
      for (let j = 0; j < ring; j++) {
        const angle = tau * (j + .4 * random()) / ring, drift = .5 * (random() - .5), phase = tau * random();
        const reach = (low ? 1.05 : 1.3) * PI / ring * (.9 + .25 * random()), lift = 1 + .1 * random();
        grows(i, angle);
        hair.cards.ribbon(low ? 26 : 72, 0, s => {
          const t = lerp(from, to, s), a = angle + drift * s + .12 * sin(phase + 9 * s);
          const { across, up, wide, deep } = rail(t);
          const flat = across.clone().multiplyScalar(wide * cos(a)).addScaledVector(up, -deep * sin(a));
          const centre = around(rail, t, a, lift);
          return u => centre.clone().addScaledVector(flat, u * reach);
        }, chain, s => lerp(from, to, s));
      }
    });
    // Looser, uneven hair below the tie.
    for (let j = 0; j < (low ? 3 : 8); j++) {
      const angle = tau * random(), splay = .6 + .9 * random(), end = 1 - .22 * random();
      grows(i, angle);
      hair.cards.ribbon(low ? 8 : 28, 1 + j % 2, s => {
        const t = lerp(tie - .015, end, s), { across, wide } = rail(t);
        const centre = around(rail, t, angle, (.5 + splay * smoothstep(s, .15, 1)) * (1 - .5 * s));
        return u => centre.clone().addScaledVector(across, u * wide * (.55 - .3 * s));
      }, chain, s => lerp(tie - .015, end, s));
    }
  });
  if (low) return;
  // Short hairs work loose where the strands bend over one another.
  for (let i = 0; i < 60; i++) {
    const rail = rails[i % 3], t0 = .03 + (tie - .09) * random(), span = .03 + .05 * random();
    const angle = PI * (random() - .5), bow = 2.5 + 7 * random(), lean = random() - .5;
    grows(i % 3, angle);
    hair.cards.ribbon(6, i % 4 ? 3 : 2, s => {
      const t = t0 + span * s, { across, up, wide } = rail(t);
      const p = around(rail, t, angle, 1.05).addScaledVector(up, bow * s ** 1.4).addScaledVector(across, 3 * lean * s);
      return u => p.clone().addScaledVector(across, u * .5 * wide * (.4 + .6 * sin(PI * s)));
    }, chain, s => t0 + span * s);
  }
}

// A rope of hair wound into a flat spiral. The outer turn lies on the head
// and the inner turns ride up over it, so a knot reads as wrapped hair with a
// direction. `squash` widens it across the head.
function coil(hair, low, anchor, normal, { radius, rope, turns = 1.7, rise = 12, squash = 1, start = 0, strands = 8, seed = 13 }) {
  const random = generator(seed), across = v(1, 0, 0), up = normal.clone().cross(across);
  const centre = s => {
    const a = start + tau * turns * s, r = lerp(radius, .14 * radius, s ** .8);
    return anchor.clone().addScaledVector(across, squash * r * cos(a)).addScaledVector(up, r * sin(a))
      .addScaledVector(normal, .85 * rope + rise * smoothstep(s, 0, .95));
  };
  const flat = t => centre(Math.min(t + .01, 1)).sub(centre(Math.max(t - .01, 0))).cross(normal).normalize();
  hair.tie = anchor;
  for (let i = 0; i < strands; i++) {
    const phase = tau * (i + .5 * random()) / strands, ring = .5 + .14 * random(), full = .5 + .1 * random();
    lock(hair, low, t => {
      const a = phase + 5.5 * t, r = ring * rope * sin(PI * (.06 + .9 * t)) ** .4;
      return centre(t).addScaledVector(flat(t), r * cos(a)).addScaledVector(normal, r * sin(a));
    }, 48, (p, t) => p.clone().sub(centre(t)).addScaledVector(normal, .4), t => {
      const r = full * rope * sin(PI * (.04 + .93 * t)) ** .45;
      return [r, .66 * r];
    }, 12, 0, undefined, 0, undefined, { grows: anchor.clone().addScaledVector(across, cos(phase)).addScaledVector(up, sin(phase)) });
  }
  if (!hair.cards || low) return;
  // Short ends and loose hairs spring off the wrapped rope.
  for (let i = 0; i < 22; i++) {
    const t0 = .9 * random(), span = .05 + .09 * random(), a = PI * (random() - .15), bow = 2 + 6 * random();
    hair.cards.ribbon(6, i % 3 ? 3 : 2, s => {
      const t = t0 + span * s, away = flat(t).multiplyScalar(cos(a)).addScaledVector(normal, sin(a));
      const p = centre(t).addScaledVector(away, rope * 1.02 + bow * s ** 1.4);
      const side = centre(t + .01).sub(centre(t)).cross(away).normalize();
      return u => p.clone().addScaledVector(side, u * 3 * (.5 + .5 * sin(PI * s)));
    });
  }
}

// Unit direction along the sweep from a root towards its tie, `s` of the
// way. The route bows over the ear and round the back of the head, never
// across the face, and stays above the hairline.
function flow(root, tie, s) {
  const front = smoothstep(root.z, -.3, .7), far = smoothstep(-root.x * Math.sign(tie.x), -.1, .7);
  const via = root.clone().lerp(tie, .5).add(v(0, .5 * front + .25 * far, -.25 * front - .9 * far)).normalize();
  const d = root.clone().multiplyScalar((1 - s) ** 2).addScaledVector(via, 2.6 * s * (1 - s)).addScaledVector(tie, s * s).normalize();
  const floor = hairlineHeight(Math.atan2(abs(d.x), d.z)) + .06 - .12 * (1 - smoothstep(s, 0, .2));
  if (s <= 0 || d.y >= floor) return d;
  const level = Math.sqrt((1 - floor * floor) / (d.x * d.x + d.z * d.z));
  return d.set(d.x * level, floor, d.z * level);
}

// Height of combed hair over the skin: a few millimetres at the roots, a
// little more over the crown, and room at the nape, whose skin moves under
// the hair when the head turns.
const nape = d => 4.5 * smoothstep(-d.y, -.05, .35);
function loft(d, volume) {
  const margin = d.y - hairlineHeight(Math.atan2(d.x, d.z));
  return 3.8 + nape(d) + (2 * smoothstep(margin, 0, .3) + 1.4 * smoothstep(margin, .3, 1)) * volume;
}

// One card lying on the head along a curve. `rest(p, slack)` seats a point
// of the curve on the skin and returns the direction off the skin there, so
// the card lies flat on it. Rows far apart need slack, since the card runs
// straight between them over the ridges of the skin. They stand close where
// the roots fade in, and nowhere so far apart that a card cuts behind the ear.
// With `edge`, the direction of a parting, the card is cut off along it at the
// root instead of square. `roll` turns it a little about its length, so that two
// cards of nearly one height cross at a slant along the hair. Flat ones would
// come up through one another square across it.
function* card(cards, curve, rest, steps, lane, half, lift, drift, edge, roll = 0) {
  const slack = Math.min(2, (curve.getLength() / steps / 12) ** 2), { colors, uv } = cards, start = colors.length;
  cards.ribbon(steps, lane, t => {
    const s = t ** 1.4, p = curve.getPointAt(s), way = curve.getTangentAt(s), side = way.clone().cross(rest(p, slack)).normalize(), w = half(t);
    const cut = edge ? MathUtils.clamp(edge.dot(way) / (edge.dot(side) || 1e-6), -2.5, 2.5) * (1 - smoothstep(t, 0, .35)) : 0;
    p.addScaledVector(side, drift(t));
    const up = rest(p, slack);
    // In a hollow of the skin the edges of a broad card come closer to it
    // than its middle. Raise the row by what they lack.
    let short = 0;
    if (w > 1.5) for (const u of [-1, 1]) {
      const edge = p.clone().addScaledVector(side, u * w), seated = edge.clone();
      rest(seated, slack);
      short = Math.max(short, seated.distanceTo(edge));
    }
    p.addScaledVector(up, lift(t) + short + abs(roll) * w);
    if (cut) side.addScaledVector(way, cut);
    side.addScaledVector(up, roll);
    return u => {
      const q = p.clone().addScaledVector(side, u * w);
      // The corners of a slanted root reach far over the skin.
      if (cut) rest(q, slack);
      return q;
    };
  });
  // Combed hair lies in one smooth surface, and light reaches its roots. Cards
  // that differ much in tone, or start very dark, would show in it as patches.
  let mean = 0;
  for (let c = start; c < colors.length; c++) mean += colors[c] / (colors.length - start);
  for (let c = start; c < colors.length; c++) colors[c] = lerp(colors[c], mean, .42) * lerp(1, 1.35 / mean, .8);
  // The hairs of a card start one after another over the first quarter of the bundle, so
  // that no card begins in a blunt end. Along a parting they start together.
  for (let c = 2 * start / 3 + 1; c < uv.length; c += 2) uv[c] = lerp(edge ? .2 : .02, 1, uv[c]);
  yield;
}

// The whole head combed into one tie, or into a tie behind each ear.
// Without cards the kit's solid cap carries broad ribbons instead.
function* groom(hair, fit, low, ties, skin, { volume = 1, parting = 0, seed = 7, studio = false } = {}) {
  const { centre, radii, offset } = fit, { top, front, back, wide } = skin.ear;
  hair.ties = ties.map(tie => tie.clone());
  hair.flow = flow;
  const tieOf = root => ties.length < 2 || root.x >= parting ? ties[0] : ties[1];
  if (!hair.cards) {
    yield* cap(hair, fit, { axis: ties[0].y, tied: true }, low);
    for (let i = -14; i <= 14; i++) {
      const root = aim(i * .225, hairlineHeight(i * .225) + .045), tie = tieOf(root);
      const curve = new CatmullRomCurve3(Array.from({ length: 11 }, (_, j) => {
        const d = flow(root, tie, j / 10);
        return offset(d, 10 + 3.5 * d.y);
      }));
      lock(hair, low, t => curve.getPoint(t).addScaledVector(curve.getPoint(t).sub(centre).normalize(), (4 + 1.5 * sin(i * 3.6)) * sin(PI * t) - 2), 26,
        p => p.clone().sub(centre), t => [1 + (4 + 6 * smoothstep(t, 0, .15)) * (1 - t ** 3), 1.5 + 3.5 * sin(PI * t)], 12);
    }
    return;
  }
  // The smooth fit of the crown stands off the forehead and the temples.
  // Combed hair lies on the measured skin instead, `lift` millimetres over
  // it, and its cards lie flat on that skin. The coarser skin of the low
  // level of detail needs more room.
  const reach = wide ? wide + 2 : Infinity, spare = low ? 2.5 : 0;
  const lie = (d, lift) => {
    // Come down on the skin from outside, where the closest skin is plain.
    const room = lift + spare, p = offset(d, room + 3);
    return skin.settle(p.setX(MathUtils.clamp(p.x, -reach - room, reach + room)), room);
  };
  const seat = height => (p, slack) => {
    const hit = skin.foot(p), room = height(p) + spare + slack;
    if (!hit) return p.clone().sub(centre).normalize();
    if (p.clone().sub(hit.q).dot(hit.n) < room) p.copy(hit.q).addScaledVector(hit.n, room);
    return hit.n;
  };
  const normal = seat(() => 3.5);
  const sweepTo = (root, tie, along, count, raise = 0) => new CatmullRomCurve3(Array.from({ length: count }, (_, j) => {
    const d = flow(root, tie, along(j / (count - 1)));
    return lie(d, loft(d, volume) + raise);
  }));
  // Hair that grows on the scalp comes up from `depth` millimetres over the skin
  // to the surface within `span`, so that no root lies on top of the hair around
  // it. Returns the curve and how it rests on the skin.
  const grow = (root, tie, far, depth, span, raise = 0) => {
    const from = offset(root, 0), up = p => smoothstep(Math.sqrt(p.distanceToSquared(from)), .15 * span, span);
    const curve = new CatmullRomCurve3(Array.from({ length: 11 }, (_, j) => {
      const d = flow(root, tie, far * (j / 10) ** 1.5);
      return lie(d, lerp(depth, loft(d, volume) + raise, up(offset(d, 0))));
    }));
    return [curve, seat(p => lerp(Math.min(depth, 3.5), 3.5, up(p)))];
  };
  // The kit's hairline passes a finger's width over the ear and far behind
  // it. Hair grows down to the top of the ear, into a sideburn in front of
  // it and to a steep edge behind it. `shore(z)` is the height of that edge.
  const shore = (z, kit) => !wide ? kit : z > front + 8 ? lerp(top - 20, kit, smoothstep(z, front + 10, front + 20))
    : z > back - 1 ? top + 2.5 : Math.max(top + 2.5 - 3 * (back - 1 - z), top - 42);
  // Height of the hairline at an angle: the kit's, receding at the temples,
  // more on one side than on the other, never quite even, and lowered
  // around the ears.
  // Beside a tie at the nape the corners of the hairline are swept up with it.
  const line = angle => {
    const own = low || ties.length < 2 ? undefined : ties.reduce((best, tie) => Math.min(best, abs(MathUtils.euclideanModulo(angle - Math.atan2(tie.x, tie.z) + PI, tau) - PI)), PI);
    return own < 1.2 && cos(angle) < 0 ? Math.max(edgeAt(angle), ties[0].y - .1 - .1 * own) : edgeAt(angle);
  };
  const edgeAt = angle => {
    const a = MathUtils.euclideanModulo(angle + PI, tau) - PI, kit = hairlineHeight(a);
    const temple = .05 * Math.exp(-(((abs(a) - .72) / .17) ** 2)) * (a > 0 ? 1 : .65);
    const high = kit + temple + .016 * sin(7 * a + 1) + .012 * sin(17 * a + 2.3) + .009 * sin(31 * a + 4);
    if (!wide || abs(sin(a)) < .45) return high;
    const level = offset(aim(a, kit), 0).y, y = shore(centre.z + wide * cos(a) / abs(sin(a)), level);
    return y < level - 1 ? kit - (level - y) / radii.y : high;
  };

  // A dark layer close over the skin is the depth between the cards. It keeps
  // well inside the hairline, and rounds off the corner of the temple, so that
  // its edge never shows through the thin hair there.
  const inner = Float32Array.from({ length: 96 }, (_, i) => line(i / 96 * tau) + (low ? 0 : .045 * (1 - smoothstep(Math.min(i, 96 - i) / 96 * tau, 1.2, 1.45))));
  const shy = angle => {
    // Behind the ears the hairline drops steeply and the layer follows it.
    let high = -1;
    const far = cos(angle) < -.35 ? 4 : 6;
    for (let k = -far; k <= far; k++) high = Math.max(high, inner[(Math.round(angle / tau * 96) + k + 192) % 96] - .0022 * k * k);
    // It follows the hair down to a tie below the hairline.
    return ties.reduce((y, tie) => Math.min(y, tie.y - .01 + .95 * abs(MathUtils.euclideanModulo(angle - Math.atan2(tie.x, tie.z) + PI, tau) - PI)), high + lerp(.23, .1, smoothstep(-cos(angle), .3, .5)));
  };
  // The parting between two ties wanders a little on its way to the nape. The
  // layer sinks towards it and is cut open there, so that it shows the scalp.
  const drift = meander(seed + 101), partLine = turn => parting + drift(MathUtils.clamp((turn - .53) / 2.97, 0, 1));
  const parted = turn => {
    const x = partLine(turn), flat = Math.sqrt(1 - x * x);
    return v(x, flat * sin(turn), flat * cos(turn));
  };
  const beside = d => ties.length > 1 ? abs(d.x - partLine(MathUtils.euclideanModulo(Math.atan2(d.y, d.z) + 1, tau) - 1)) : 1;
  const rows = low ? 13 : 26, ring = low ? 48 : 96;
  const under = d => {
    return lie(d, lerp(low ? 3.4 : 1.5, 3.4 + nape(d), smoothstep(beside(d), .02, .07 + .03 * nape(d))));
  };
  hair.row(1, () => under(v(0, 1, 0)), true);
  for (let k = 1; k <= rows; k++) {
    hair.row(ring, angle => under(aim(tau - angle, cos(k / rows * Math.acos(Math.min(.95, shy(tau - angle)))))), false, () => .77 + .5 * smoothstep(k / rows, .7, 1));
    yield;
  }
  if (!low && ties.length > 1) openParting(hair, fit, beside, { half: .013, seat: under });

  // The comb at the hairline, each card towards the tie on its own side.
  // Dense cards root well inside the edge, thinner ones at it and wisps
  // outside it, and finer baby hairs cross it.
  const random = generator(seed), roll = generator(seed + 57), slant = () => .4 * (roll() - .5), edge = low ? 64 : studio ? 190 : 114;
  const lowTie = !low && ties[0].y < 0;
  const atTemple = angle => lowTie && cos(angle) > .3 && abs(sin(angle)) > .45;
  const laid = [], ahead = angle => low || atTemple(angle) ? 0 : .045 * smoothstep(cos(angle), .1, .4);
  for (let i = 0; i < edge; i++) {
    // Neither the roots nor the widths of neighbouring cards line up.
    const angle = tau * (i + .25 + .5 * random()) / edge, root = aim(angle, Math.max(line(angle), hairlineHeight(angle)) + .03 * random() ** 2 - ahead(angle)), tie = tieOf(root);
    const zone = random() < .22 ? 2 : i % 2, wispy = zone === 2, phase = tau * random();
    const start = [.03 + .05 * random(), .04 * random(), -.012 - .02 * random()][zone], end = .08 + random() * .37;
    const lift = wispy ? 3 : .5 + 1.8 * random(), half = 85 * tau / edge * (wispy ? .5 : 1.2) * (.7 + .6 * random());
    if (!wispy) laid.push({ angle, half });
    // A broad root on the exposed nape would read as a square tuft.
    const temple = atTemple(angle);
    const base = wispy ? .1 : temple ? .22 : lerp(.24, .7, smoothstep(cos(angle), 0, .3));
    // At a low tie the comb runs almost horizontally over the temples.
    // Bring it up from the skin gradually so its starts don't stand proud
    // of the fine hair underneath, each at its own depth, so that the
    // starts of its neighbours don't line up like the teeth of a comb.
    const [curve, rest] = temple ? grow(flow(root, tie, .046 + .42 * start + .025 * phase / tau), tie, 1 - end, 1.4, 32)
      : [sweepTo(root, tie, t => lerp(start, 1 - end, t), 9), normal];
    yield* card(hair.cards, curve, rest, low ? 7 : studio ? 16 : 12, zone,
      t => half * lerp(base, 1, smoothstep(t, 0, .16)) * (1 - .92 * smoothstep(t, .5, 1)), t => .3 + lift * sin(PI * t), t => .9 * sin(phase + 5 * t), undefined, slant());
    if (temple || low || (cos(angle) < .24 && i % 3)) continue;
    yield* card(hair.cards, sweepTo(root, tie, t => lerp(start - .012, .21, t), 6), normal, studio ? 9 : 6, wispy ? 3 : 2,
      t => half * (.36 + .42 * t), t => .6 + 2 * sin(PI * t), t => 4 * sin(phase + 2.4 * t) * t);
  }

  // Fill the strip between the soft hairline and the broad comb with
  // narrow tufts. The roots are spaced along the rise of the temple
  // so a horizontal sweep cannot leave teeth between them.
  if (lowTie) {
    const mix = generator(seed + 151);
    for (const side of [-1, 1]) {
      // The line falls nearly vertically for several centimetres in
      // front of the ear. Space the tufts by distance along it, since
      // even spacing around the head leaves gaps on this steep stretch.
      const roots = new CatmullRomCurve3(Array.from({ length: 41 }, (_, i) => {
        const a = side * lerp(.5, 1.2, i / 40);
        return aim(a, skin.scalp.outline(a));
      }));
      // Many thin ones close to the line: a few broad ones at scattered
      // depths would stand out as spikes themselves.
      for (let i = 0; i < 230; i++) {
        const root = roots.getPointAt((i + mix()) / 230).normalize();
        const tie = tieOf(root), phase = tau * mix();
        const [curve, rest] = grow(flow(root, tie, .016 * mix() ** 2), tie, .15 + .13 * mix(), 1.2, 24, .3);
        const width = .6 + .4 * mix();
        yield* card(hair.cards, curve, rest, 7, 1 + i % 3,
          t => width * lerp(.3, 1, smoothstep(t, 0, .3)) * (1 - .5 * smoothstep(t, .6, 1)), t => .5 * sin(PI * t), t => sin(phase + 3 * t));
      }
    }
  }

  // Where two dense cards happen to stand apart, one more goes between them.
  // The scalp or the layer under the comb would show there as a bare wedge.
  laid.sort((a, b) => a.angle - b.angle);
  const more = generator(seed + 83);
  const place = (angle, t) => {
    const root = aim(angle, Math.max(line(angle), hairlineHeight(angle)) + .015);
    return offset(flow(root, tieOf(root), t), 0);
  };
  for (const [i, { angle, half }] of laid.entries()) {
    const next = laid[(i + 1) % laid.length], turn = MathUtils.euclideanModulo(next.angle - angle, tau);
    // How far apart they are across the hair, a little way in from the edge.
    const apart = place(angle, .14).sub(place(next.angle, .14)), way = place(angle, .2).sub(place(angle, .08)).normalize();
    const open = apart.addScaledVector(way, -apart.dot(way)).length() - .45 * (half + next.half), count = Math.max(1, Math.ceil(open / 7));
    if (open < -2 || open > 40) continue;
    for (let k = 0; k < count; k++) {
      const middle = angle + turn * (k + 1) / (count + 1), root = aim(middle, Math.max(line(middle), hairlineHeight(middle)) + .012 * more() - ahead(middle)), phase = tau * more(), end = .15 + .3 * more(), broad = 3.4 + 1.6 * more();
      // Tuck a gap filler under the same fine roots as the locks it joins.
      const tie = tieOf(root), temple = atTemple(middle);
      const [curve, rest] = temple ? grow(flow(root, tie, .055), tie, 1 - end, 1.4, 32)
        : [sweepTo(root, tie, t => lerp(.01, 1 - end, t), 9), normal];
      yield* card(hair.cards, curve, rest, low ? 7 : studio ? 16 : 12, 0,
        t => broad * lerp(.24, 1, smoothstep(t, 0, .16)) * (1 - .92 * smoothstep(t, .5, 1)), t => .2 + .8 * sin(PI * t), t => .9 * sin(phase + 5 * t), undefined, .4 * (more() - .5));
    }
  }

  // A sheet of broad cards closes the surface, and clumps of three narrow
  // cards from roots of their own lie over it. The outer two of a clump
  // close on the middle one towards the tie. Between two ties the parting
  // runs from the forehead over the crown down to the nape, and below the
  // crown the hair between the ties is combed out sideways.
  const sheet = low ? 28 : 96, count = low ? 44 : 132, roots = [];
  for (let i = 0; i < sheet + count; i++) {
    const angle = tau * (i + random()) / (i < sheet ? sheet : count) - PI;
    roots.push(aim(angle, lerp(hairlineHeight(angle) + (i < sheet ? .07 : .04), .97, random() ** 1.3)));
  }
  if (ties.length > 1) {
    hair.parting = Array.from({ length: 25 }, (_, i) => offset(parted(lerp(.53, 3.5, i / 24)), 0));
    for (let j = 0; j < (low ? 10 : 36); j++) {
      const angle = PI + 1.5 * (random() - .5);
      roots.push(aim(angle, lerp(hairlineHeight(angle) + .04, .25, random())));
    }
    // Combed away from the parting on both sides, cut to its line. The cards
    // overlap like shingles, so that they leave no gaps between them.
    const along = low ? 15 : studio ? 84 : 56;
    for (let j = 0; j < 2 * along; j++) {
      const turn = lerp(.58, 3.6, ((j >> 1) + .3 + .4 * random()) / along), root = parted(turn), away = j % 2 ? -1 : 1, phase = tau * random();
      const edge = parted(turn + .02).sub(parted(turn - .02)).multiply(radii).normalize();
      root.setX(root.x + away * (.007 + .004 * random())).normalize();
      const [curve, rest] = grow(root, away > 0 ? ties[0] : ties[1], .82 + .16 * random(), 2 + .8 * nape(root), 16, -.2 + .5 * random()), half = (low ? 11 : studio ? 3 : 4) * (.85 + .3 * random());
      yield* card(hair.cards, curve, rest, low ? 6 : 13, j % 5 ? 0 : 1, t => half * (1 - .92 * smoothstep(t, .4, 1)), t => .8 * sin(PI * t), t => .7 * sin(phase + 4 * t) * smoothstep(t, 0, .3), edge, slant());
    }
  }
  // They are still narrow where they come up through the hair around them.
  for (const [i, root] of roots.entries()) {
    const far = .7 + .3 * random(), rise = (i < sheet + count ? .6 : .2) + 2.4 * random(), phase = tau * random(), wide = 3 + 1.6 * random();
    const tie = tieOf(root);
    if (root.dot(tie) > .95 || beside(root) < .045) continue;
    // Each lies in a layer of its own, so that no two cut through one another.
    const [curve, rest] = grow(root, tie, far, 2.6 + .8 * nape(root), 36, (i < sheet ? -.3 : .5) + 1.2 * random());
    if (i < sheet) {
      yield* card(hair.cards, curve, rest, low ? 6 : 13, 0, t => 5.2 * (.1 + .9 * smoothstep(t, .05, .45)) * (1 - .92 * smoothstep(t, .55, 1)), () => 0, t => .8 * sin(phase + 4 * t), undefined, slant());
      continue;
    }
    for (const m of low ? [0] : [-1, 0, 1]) {
      yield* card(hair.cards, curve, rest, low ? 6 : 13, m ? 1 : 0,
        t => (low ? 2.4 : 1) * wide * (.1 + .9 * smoothstep(t, .05, .45)) * (1 - .92 * smoothstep(t, .55, 1)),
        t => (lowTie ? .48 : 1) * rise * sin(PI * t) + .4 * abs(m),
        t => m * 1.7 * wide * (1 - .85 * smoothstep(t, .35, 1)) + .8 * sin(phase + 5 * t), undefined, slant());
    }
  }
  // Where all of it runs together the cards are narrow and the skin is bare
  // below the hairline. A fan of short ones closes the hair round each tie.
  for (const tie of ties) for (let i = 0, fan = low ? 12 : 30; i < fan; i++) {
    const angle = tau * (i + random()) / fan, root = aim(angle, Math.min(.95, hairlineHeight(angle) + .05 + .25 * (i % 3))), half = (low ? 5 : 3.2) * (.8 + .4 * random()), from = .62 + .12 * random();
    if (tieOf(root) !== tie || root.dot(tie) > .95 || root.dot(tie) < -.5) continue;
    yield* card(hair.cards, sweepTo(root, tie, t => lerp(from, 1, t), 7, -.3 + random()), normal, low ? 4 : 7, 0, t => half * (.15 + .85 * smoothstep(t, 0, .4)) * (1 - .3 * t), () => 0, () => 0);
  }
  // Hair rooted between the kit's hairline and the ear.
  const cover = low ? 22 : 120;
  if (wide) for (const mirror of [1, -1]) for (let i = 0; i < cover; i++) {
    const z = lerp(front + 22, back - 34, (i + random()) / cover), angle = mirror * Math.atan2(wide, z - centre.z);
    const kit = offset(aim(angle, hairlineHeight(angle)), 0).y, sideburn = z > front + 8, behind = z < back - 6;
    const rise = behind ? 26 * random() ** 1.6 : Math.max(8, kit - shore(z, kit) + 4) * random(), y = shore(z, kit) + rise + 1 - mirror + (low ? 6 : 0), gap = (low ? 4.4 : 3.6) + 1.2 * smoothstep(top - y, 6, 18) + .8 * random();
    const far = .45 + .5 * random(), phase = tau * random(), half = low ? 3.6 : 1.7 + 1.1 * random(), bow = .5 + 1.5 * random();
    // Beside a tie at the nape the fine hairs of the edge do.
    if (y > kit + (behind ? -2 : 4) || behind && ties.length > 1) continue;
    const from = skin.settle(v(mirror * (wide + 1.5), y, z), gap).sub(centre).divide(radii).normalize(), tie = tieOf(from);
    // Sideburn hair rises into the sweep over the ear. The rest runs
    // straight back, clear of the top of the ear, and round the back of the
    // head to a tie on the other side.
    const above = aim(angle, hairlineHeight(angle) + .05), across = smoothstep(-from.x * Math.sign(tie.x), -.1, .7);
    const via = from.clone().lerp(tie, .5).add(v(0, .18 * smoothstep(z, back - 10, back + 5) + .25 * across, -.5 * across)).normalize();
    const curve = new CatmullRomCurve3(Array.from({ length: 8 }, (_, j) => {
      const s = far * j / 7;
      const d = sideburn ? from.clone().lerp(flow(above, tie, s), smoothstep(s, 0, .3)).normalize()
        : from.clone().multiplyScalar((1 - s) ** 2).addScaledVector(via, 2 * s * (1 - s)).addScaledVector(tie, s * s).normalize();
      const lift = lerp(gap, loft(d, volume) - .2, smoothstep(d.y - hairlineHeight(Math.atan2(d.x, d.z)), -.03, .08)), p = lie(d, lift);
      // It passes over the ear, never through it.
      const over = p.z < front + 8 && p.z > back - 12 ? shore(p.z, 0) + .5 : -Infinity;
      return p.y < over ? skin.settle(p.setY(over).setX(mirror * (wide + lift + (lowTie ? .5 : 3))), lift) : p;
    }));
    yield* card(hair.cards, curve, normal, low ? 6 : 12, y < top - 6 ? 2 + i % 2 : rise < 1 ? 2 : i % 2, t => half * (lowTie ? lerp(.12, 1, smoothstep(t, 0, .28)) : lerp(.45, 1, smoothstep(t, 0, .15))) * (1 - .6 * smoothstep(t, .6, 1)),
      t => .3 + bow * sin(PI * t), t => 1.2 * sin(phase + 4 * t) * t);
  }
  yield;
  // The edge grows out of the scalp itself: fine short hairs from the brow past the
  // temple and the sideburn round to the nape, thicker further in, all of them
  // swept up into the comb.
  const grown = function* () {
    const { scalp } = skin, side = generator(seed + 131), fine = low ? 190 : studio ? 2500 : 1560, { colors } = hair.cards;
    for (let i = 0; i < fine; i++) {
      const mirror = i % 2 ? 1 : -1, above = i % 6 > 3;
      // More of them round the ears, where a gap would show.
      const turn = above ? lerp(scalp.ear.front - .22, scalp.ear.back + .2, side()) : lerp(0, PI, (i + side()) / fine), deep = side() ** (above ? 1.8 : 1.25);
      const foot = lerp(scalp.outline(mirror * turn), Math.max(scalp.outline(mirror * turn), line(mirror * turn) - .07), smoothstep(turn, scalp.ear.back + .05, scalp.ear.back + .3)), start = colors.length;
      const y = foot + (turn > scalp.ear.front - .1 && turn < scalp.ear.back + .1 ? .012 : -.012) + .27 * deep, high = hairlineHeight(turn) + .06, phase = tau * side(), long = side(), thick = side();
      const from = aim(mirror * turn, y), rim = scalp.inside(from);
      if (side() > .35 + .65 * smoothstep(rim, -.01, .07)) continue;
      const upper = aim(mirror * turn, Math.max(y, high)), tie = tieOf(from), far = (.1 + .2 * long) * lerp(.55, 1, smoothstep(rim, 0, .12)), climb = lerp(.42, .15, smoothstep(y, high - .3, high));
      const top = .5 + 1.6 * side(), curve = new CatmullRomCurve3(Array.from({ length: 6 }, (_, j) => {
        const s = far * j / 5, d = from.clone().lerp(flow(upper, tie, s), smoothstep(s, 0, climb)).normalize(), angle = Math.atan2(d.x, d.z);
        // Swept back it passes over the ear.
        const floor = scalp.outline(angle) + .02;
        if (j && d.y < floor) d.multiplyScalar(Math.sqrt((1 - floor * floor) / (1 - d.y * d.y))).setY(floor);
        return scalp.at(d, spare + lerp(1.1, Math.min(5.5, 1.2 * loft(d, volume) + top), smoothstep(scalp.inside(d) + .4 * s, .03, .3)));
      }));
      const half = (low ? 3 : studio ? .95 : 1.25) * (.7 + .7 * thick) * lerp(.7, 1.25, smoothstep(rim, 0, .15));
      yield* card(hair.cards, curve, seat(() => .5), low ? 4 : 6, rim < (above ? .015 : .035) ? 3 : rim < .09 ? 2 + i % 2 : i % 3, t => half * (.2 + .8 * smoothstep(t, 0, .45)) * (1 - .75 * smoothstep(t, .5, 1)), t => .3 * sin(PI * t), t => .8 * sin(phase + 4 * t) * t);
      // A dark root on bare skin would read as a tick.
      const bare = .5 * (1 - smoothstep(rim, 0, .05));
      let mean = 0;
      for (let c = start; c < colors.length; c++) mean += colors[c] / (colors.length - start);
      for (let c = start; c < colors.length; c++) colors[c] = lerp(colors[c], mean, bare);
    }
  };
  if (low) return yield* grown();
  // Fine locks comb back from the sideburn along the upper rim of the
  // ear. Follow the measured arch so they meet the hair behind the ear
  // without cutting across the shell, and stay out of the fold below it.
  if (lowTie && wide) {
    const part = generator(seed + 159);
    for (const side of [-1, 1]) for (let i = 0; i < 32; i++) {
      const start = front + 6 + 4 * part(), height = 3 + 8 * part(), end = back - 3 * part();
      const curve = new CatmullRomCurve3(Array.from({ length: 10 }, (_, j) => {
        const t = j / 9, z = lerp(start, end, t);
        const y = top - 12 + height + 16 * smoothstep(t, .26, .8);
        return skin.settle(v(side * (wide - 3), y, z), 1.6 + 2.2 * sin(PI * t));
      }));
      yield* card(hair.cards, curve, seat(() => 1.4), 10, i % 3, t => 1.5 * (.3 + .7 * sin(PI * t)),
        t => .6 * sin(PI * t), t => .6 * sin(i + 5 * t));
    }
  }
  // Loose hairs bow off the combed surface part of the way to the tie.
  for (let i = 0; i < 48; i++) {
    const angle = tau * random(), root = aim(angle, lerp(hairlineHeight(angle) + .04, .95, random()));
    const from = .45 * random(), span = .2 + .3 * random(), bow = 2.5 + 5 * random(), phase = tau * random();
    yield* card(hair.cards, sweepTo(root, tieOf(root), t => from + span * t, 7, 1), normal, 8, i % 3 ? 3 : 2,
      t => 3.4 * sin(PI * t) ** .3, t => bow * sin(PI * t), t => 2.5 * sin(phase + 4 * t));
  }
  const grownFrom = hair.cards.positions.length / 3;
  yield* grown();
  // Short fine hairs pulled back along the hairline, a few escaped. Behind an ear
  // they would stand off the hair above, and shine by themselves.
  const { ear, ...bands } = fringeBands;
  yield* fringe(hair, fit, low, { tied: true, seed: seed + 7, crown: 5, bands });
  hair.cards.fine.start = grownFrom;
}

// Free hair stays with the head at its tie and hands over to the upper spine
// between `top` and `bottom` millimetres below the head joint.
const fall = (top, bottom) => (x, y) => smoothstep(-y, top, bottom);
const sides = [v(.74, -.4, -.54), v(-.73, -.42, -.55)];
// Down behind the ear lobe, forward and in over the collarbone, clear of
// the shoulder, then straight down.
const forward = mirror => t => v(mirror * (lerp(.3, 0, smoothstep(t, .05, .2)) - .32 * smoothstep(t, .2, .3) * (1 - smoothstep(t, .5, .62))), -1,
  .95 * smoothstep(t, .06, .16) * (1 - smoothstep(t, .3, .55)) - .1);
// Keep more room beside the neck and over the collarbone, where the skin
// shifts under the plait when the head turns or tilts.
const off = room => t => 5 + (room - 5) * smoothstep(t, 0, .1) + 10 * smoothstep(t, .03, .12) * (1 - smoothstep(t, .5, .68));

export const styles = {
  low_ponytail: defineStyle('low_ponytail', function* ({ crown, lengths, fit, low, figure, studio }) {
    const tie = behind(-.34), skin = yield* body(figure, fit);
    yield* groom(crown, fit, low, [tie], skin, { studio });
    const frame = hang(skin, fit.offset(tie, 8),
      t => v(.03, -lerp(.35, 1, smoothstep(t, 0, .16)), -lerp(1, .04, smoothstep(t, 0, .22))), 285,
      t => 4 + 22 * smoothstep(t, 0, .2));
    tail(lengths, low, frame, () => v(0, 1, -1), 'tail');
  }, { structure: 'tail', weight: fall(-10, 115), strands: combedStrands }),

  chignon: defineStyle('chignon', function* ({ crown, fit, low, figure, studio }) {
    yield* groom(crown, fit, low, [behind(-.36)], yield* body(figure, fit), { studio });
    const anchor = fit.offset(behind(-.38), 5);
    coil(crown, low, anchor, anchor.clone().sub(fit.centre).normalize(), { radius: 28, rope: 13, turns: 1.75, rise: 15, squash: 1.25, start: -2.2, strands: 12 });
  }, { strands: combedStrands }),

  pigtails: defineStyle('pigtails', function* ({ crown, lengths, fit, low, figure, studio }) {
    const skin = yield* body(figure, fit);
    yield* groom(crown, fit, low, sides, skin, { parting: -.04, seed: 11, studio });
    // Two short tails on the route of the plaits, one a little fuller and longer.
    sides.forEach((tie, k) => {
      const length = 246 + 16 * k, scale = length / 350, route = forward(Math.sign(tie.x)), room = off(29 - k);
      const frame = hang(skin, fit.offset(tie, 8), t => route(t * scale), length, t => room(t * scale), 20);
      tail(lengths, low, frame, (p, t) => frame(t).out, 'tail' + k, { count: 11, girth: 14 + k, twist: 1.1 - 2.6 * k, fine: 50, seed: 5 + 12 * k });
    });
  }, { structure: 'tail', weight: fall(-6, 30) }),

  twin_braids: defineStyle('twin_braids', function* ({ crown, lengths, fit, low, figure, studio }) {
    const skin = yield* body(figure, fit);
    yield* groom(crown, fit, low, sides, skin, { parting: .05, studio });
    // The two plaits differ a little in weight, weave and length.
    sides.forEach((tie, k) => {
      const frame = hang(skin, fit.offset(tie, 8), forward(Math.sign(tie.x)), 352 - 18 * k, off(18), 16);
      plait(lengths, low, frame, 'plait' + k, { width: 9 - .6 * k, turns: 7.4 + .4 * k, studio, seed: 9 + 4 * k });
    });
  }, { structure: 'braid', weight: fall(-6, 30) }),

  side_braid: defineStyle('side_braid', function* ({ crown, lengths, fit, low, figure, studio }) {
    const tie = v(.7, -.44, -.56), skin = yield* body(figure, fit);
    yield* groom(crown, fit, low, [tie], skin, { studio });
    const frame = hang(skin, fit.offset(tie, 8), forward(1), 340, off(19), 18);
    plait(lengths, low, frame, 'plait', { width: 10.5, turns: 6, studio });
  }, { structure: 'braid', weight: fall(-6, 30) }),
};

// The three tied styles of the first release, on the same groom.
export const classics = {
  ponytail: defineStyle('ponytail', function* ({ crown, lengths, fit, low, figure, studio }) {
    // Gather the roots at the opening, or below a closed band. The elastic
    // on a threaded tail sits just outside the binding.
    const { cover } = fit, threaded = cover?.opening != null, lowTie = cover && !threaded;
    const tie = behind(threaded ? cover.opening : lowTie ? Math.max(-.62, cover.rim(PI) - .17) : .32);
    const skin = yield* body(figure, fit);
    yield* groom(crown, fit, low, [tie], skin, { seed: 17, studio });
    // The tail springs back off the crown before it falls.
    // Keep the cross-section facing up and back as the tail falls.
    // The nearest surface can switch to the inside of a raised collar,
    // where its reversed normal would twist the lock through a half-turn.
    const frame = hang({ ...skin, clear: skin.behindNape, normal: () => v(0, 1, -1) }, fit.offset(tie, threaded ? 3 : 9),
      t => v(.03, lerp(lowTie ? -.55 : .3, -1, smoothstep(t, 0, .18)), -lerp(1, .04, smoothstep(t, .03, .26))), 310,
      t => 5 + 21 * smoothstep(t, 0, .15));
    if (threaded) lengths.threaded = true;
    tail(lengths, low, frame, () => v(0, .3, -1), 'tail', { seed: 21, elastic: threaded ? .05 : .022 });
  }, { structure: 'tail', weight: fall(-10, 115) }),

  braid: defineStyle('braid', function* ({ crown, lengths, fit, low, figure, studio }) {
    const tie = behind(-.4), skin = yield* body(figure, fit);
    yield* groom(crown, fit, low, [tie], skin, { seed: 19, studio });
    const frame = hang(skin, fit.offset(tie, 8), t => v(-.02, -1, -lerp(.7, .03, smoothstep(t, 0, .18))), 335,
      t => 5 + 15 * smoothstep(t, 0, .1));
    plait(lengths, low, frame, 'plait', { width: 11.5, turns: 6.2, studio, seed: 15 });
  }, { structure: 'braid', weight: fall(-8, 90) }),

  bun: defineStyle('bun', function* ({ crown, fit, low, figure, studio }) {
    const tie = behind(.6);
    yield* groom(crown, fit, low, [tie], yield* body(figure, fit), { seed: 23, studio });
    const anchor = fit.offset(tie, 4);
    coil(crown, low, anchor, anchor.clone().sub(fit.centre).normalize(), { radius: 32, rope: 15, turns: 1.9, rise: 21, squash: 1.1, start: -1.4, strands: 12, seed: 29 });
  }, { strands: combedStrands }),
};

export const catalog = [
  { id: 'low_ponytail', label: 'Low ponytail', group: 'updo', family: 'female', color: '#2e1d19' },
  { id: 'chignon', label: 'Chignon', group: 'updo', family: 'female', color: '#6b452c' },
  { id: 'pigtails', label: 'Pigtails', group: 'updo', family: 'female', color: '#7d5f3f', frame: { height: .64, drop: .14 } },
  { id: 'twin_braids', label: 'Twin braids', group: 'braids', family: 'female', color: '#3a2a22', frame: { height: .64, drop: .14 } },
  { id: 'side_braid', label: 'Side braid', group: 'braids', family: 'female', color: '#553626', frame: { height: .64, drop: .14 } },
];
