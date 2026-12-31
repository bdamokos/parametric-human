// Short cuts: clipper lengths that fade to skin, tapered sides and layered
// tops. A coat of strand cards grows from roots spread over the real scalp
// and is combed along a flow field, over a thin recessed backing.
import { CatmullRomCurve3, MathUtils } from 'three';
import { contract } from '../contract.mjs';
import { generator } from '../strands.mjs';
import { coverFor } from './cover.mjs';
import { defineStyle, fringe, hairlineHeight, lock, lowered, meander, openParting, partedCover, sampleSkin, tau, v } from './kit.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { hairlineCover, insideDistance } from './scalp.mjs';
import { strandMaterial } from './shading.mjs';

const { sin, cos, abs, PI, exp, sqrt, atan2, max, min, ceil } = Math;
const { clamp, lerp, smoothstep, euclideanModulo } = MathUtils;

// The envelope of the kit is convex and stands off the temples and the nape
// by a centimetre. Clipper lengths have to sit on the skin itself, so sample
// the fitted head over a grid of directions from the centre of the fit.
const fields = new WeakMap(), bands = 72, sectors = 144;
const give = 6;
// Where sideburns end, as a share of the height of the ear.
const sideburns = { short: .72, medium: .45, long: .1 };
const skinField = (figure, fit, seed) => finish(measureField(figure, fit, seed));
function* measureField(figure, fit, seed, sideburn = 'medium') {
  if (!Object.hasOwn(sideburns, sideburn)) throw new RangeError("Expected sideburn to be 'short', 'medium' or 'long'");
  if (!fields.has(fit)) fields.set(fit, {});
  const known = fields.get(fit);
  if (known[sideburn]) return known[sideburn];
  const { centre, radii } = fit;
  const table = new Float32Array(bands * sectors), loose = new Float32Array(bands * sectors);
  const inner = new Float32Array(bands * sectors).fill(9);
  const cell = (x, y, z) => min(bands - 1, Math.floor(Math.acos(clamp(y, -1, 1)) / PI * bands)) * sectors + Math.floor((atan2(x, z) + tau) % tau / tau * sectors) % sectors;
  for (const level of figure.lod) {
    const body = level.find(mesh => mesh.material.name === contract.asset.materials.skin);
    yield* sampleSkin(figure, body, fit, { spacing: figure.detail.hair === 'solid' ? 2.4 : 1.4, below: 135, aside: 135, away: 150 }, (x, y, z, free) => {
      const reach = sqrt(x * x + y * y + z * z), at = cell(x / reach, y / reach, z / reach);
      if (reach > table[at]) table[at] = reach;
      if (reach < inner[at]) inner[at] = reach;
      if (free > loose[at]) loose[at] = free;
    });
  }
  // Very near the pole the angular cells are narrower than the mesh
  // sampling interval. A missed sector must not leave a dent across the
  // width of a clump. Take the highest sample within a 3 mm arc.
  for (let band = 0; band < 7; band++) {
    const row = table.slice(band * sectors, (band + 1) * sectors);
    const reach = ceil(3 * sectors / (tau * radii.x * sin((band + .5) * PI / bands)));
    for (let s = 0; s < sectors; s++) {
      const i = band * sectors + s;
      for (let j = -reach; j <= reach; j++) table[i] = max(table[i], row[euclideanModulo(s + j, sectors)]);
    }
  }
  // Close the few empty cells around the pole from their neighbours.
  for (let band = 0; band < bands; band++) for (let pass = 0; pass < sectors; pass++) {
    let open = 0;
    for (let s = 0; s < sectors; s++) {
      const at = band * sectors + s;
      if (table[at]) continue;
      table[at] = table[band * sectors + (s + 1) % sectors] || table[band * sectors + (s + sectors - 1) % sectors] ||
        (pass && band ? table[at - sectors] : 0);
      open++;
    }
    if (!open) break;
  }
  function sample(values, d) {
    const value = (band, sector) => values[clamp(band, 0, bands - 1) * sectors + euclideanModulo(sector, sectors)];
    const a = Math.acos(clamp(d.y, -1, 1)) / PI * bands - .5, b = euclideanModulo(atan2(d.x, d.z), tau) / tau * sectors - .5;
    const i = Math.floor(a), j = Math.floor(b), s = a - i, t = b - j;
    return (1 - s) * ((1 - t) * value(i, j) + t * value(i, j + 1)) + s * ((1 - t) * value(i + 1, j) + t * value(i + 1, j + 1));
  }
  // Only an ear puts several layers of skin on one ray through the side of
  // the head. Box the left one, as angles from the front and elevations.
  const ear = { front: 9, back: 0, upper: -1, lower: 1 };
  for (let band = 0; band < bands; band++) for (let sector = 0; sector < sectors / 2; sector++) {
    const y = cos((band + .5) / bands * PI), a = (sector + .5) / sectors * tau, at = band * sectors + sector;
    if (a < 1.1 || a > 2.3 || y > .3 || y < -.66 || (table[at] - inner[at]) * radii.x < 8) continue;
    Object.assign(ear, { front: min(ear.front, a), back: max(ear.back, a), upper: max(ear.upper, y), lower: min(ear.lower, y) });
  }
  if (ear.back - ear.front < .15 || ear.upper - ear.lower < .2) Object.assign(ear, { front: 1.42, back: 1.72, upper: -.08, lower: -.58 });
  // The hairline: brow, temple, a sideburn in front of the ear, an arc
  // a few millimetres outside the ear and a nape just under the lobes.
  const { front, back, upper, lower } = ear, drop = upper - lower, level = lower + .45 * drop, burn = lower + sideburns[sideburn] * drop;
  const outline = [
    ...(figure.form.clippedLine ?? [[0, .45], [.44, .51], [.68, .48], [.88, .42]]).map(([at, y], i) => [i < 3 ? at : min(at, front - .4), y]), [front - .18, burn], [front - .06, burn - .04 * drop],
    [back + .07, level], [back + .3, lower - .1], [PI - .4, lower - .15], [PI, lower - .08],
  ];
  const wrapped = coverFor(figure.recipe)?.gather === 'long';
  function hairline(angle) {
    const a = min(euclideanModulo(angle, tau), tau - euclideanModulo(angle, tau)), k = outline.findIndex(([end]) => a <= end);
    if (k < 1) return outline[k < 0 ? outline.length - 1 : 0][1];
    const [start, y] = outline[k - 1], [end, next] = outline[k], x = (2 * a - front - back) / (back - front + .12);
    const foot = lerp(burn, level, smoothstep(a, front, back));
    const line = lerp(y, next, smoothstep(a, start, end));
    const cut = max(line, foot + (upper + .05 - foot) * sqrt(max(0, 1 - x * x)));
    // Let the hair below a wrap follow the nape past the arch of the ear.
    // Leave room between the ends of the fine hairs and the moving neck.
    return wrapped ? lerp(cut, max(line, -.62), smoothstep(a, back + .1, back + .65)) : cut;
  }
  // A unit direction in the frame of the fit and a height over the skin.
  // Where the skin of the neck slides under a turning head, stand off it.
  // Periodic at the nape. Large undulations set the two sides apart,
  // smaller ones break up the clipper line in groups of a few follicles.
  const random = generator(seed), phase = [0, 0, 0, 0].map(() => tau * random());
  const field = {
    centre, radii, ear, wrapped,
    // How far a direction lies inside the hairline, as a difference in elevation.
    // No hairline is the same on both sides. The clippers keep an even
    // distance from an ear.
    outline: angle => .5 * hairline(angle) + .25 * (hairline(angle - .025) + hairline(angle + .025)) +
      (1 - .75 * field.beside(angle)) * (.014 * sin(3 * angle + phase[0]) + .01 * sin(8 * angle + phase[1]) +
      .007 * sin(21 * angle + phase[2]) + .004 * sin(45 * angle + phase[3])),
    beside(angle) {
      const a = min(euclideanModulo(angle, tau), tau - euclideanModulo(angle, tau));
      return smoothstep(a, front - .2, front - .05) * (1 - smoothstep(a, back + .05, back + .2));
    },
    inside: null,
    // Nothing roots or spreads past the hairline beside an ear.
    open(d) {
      const a = abs(atan2(d.x, d.z));
      return smoothstep(max(front - .12 - a, a - back - .12), -.04, .04);
    },
    // A level above the ears. The backing stays over it, out of the sideburns.
    shelf(angle) {
      const a = min(euclideanModulo(angle, tau), tau - euclideanModulo(angle, tau));
      return upper + .08 - 1.3 * max(0, front - .45 - a, a - back - .25);
    },
    normal: d => d.clone().divide(radii).normalize(),
    at: (d, height) => d.clone().multiply(radii).multiplyScalar(sample(table, d)).add(centre)
      .addScaledVector(field.normal(d), height + give * sample(loose, d)),
    scale: d => d.clone().multiply(radii).length() * sample(table, d),
  };
  // The point of the temple: over the sideburn the hair reaches forward to it
  // from the side of the head, and falls back again below.
  const from = [front - .1, upper + .32], to = [front - .41, upper + .16], run = [to[0] - from[0], to[1] - from[1]];
  field.outline.beyond = d => {
    const a = abs(atan2(d.x, d.z));
    if (a > front) return -1;
    // One side reaches a little further than the other.
    const side = d.x > 0 ? 0 : .02, r = sqrt(1 - d.y * d.y), x = a - from[0] - side, y = d.y - from[1];
    const t = clamp((x * run[0] * r * r + y * run[1]) / (run[0] * run[0] * r * r + run[1] * run[1]), 0, 1);
    return lerp(.22, .06, t) - Math.hypot((x - t * run[0]) * r, y - t * run[1]);
  };
  field.outline.blend = .16;
  field.inside = insideDistance(field.outline);
  // 1 over an ear and behind it. The skin there grows hair closer to the ear
  // than cards can hang without touching it.
  field.close = angle => {
    const a = min(euclideanModulo(angle, tau), tau - euclideanModulo(angle, tau));
    return smoothstep(a, front - .04, front + .08) * (1 - smoothstep(a, back + .1, back + .3));
  };
  field.roots = Object.assign(angle => {
    const a = min(euclideanModulo(angle, tau), tau - euclideanModulo(angle, tau));
    return field.outline(angle) - lerp(.062, .02, smoothstep(a, back - .1, back + .1)) * field.close(angle);
  }, field.outline);
  return known[sideburn] = field;
}

// Lays hair made for the convex envelope of a head on the skin itself towards
// the hairline, where the envelope bridges the temples and the hollow of the
// nape. `points` is a flat list in the frame of the fit. A coarse mesh needs
// more `room` over the round of the skin.
export function settle(points, figure, fit, room = 2) {
  const field = skinField(figure, fit, 5), { centre, offset } = fit, p = v(0, 0, 0);
  for (let i = 0; i < points.length; i += 3) {
    const d = p.fromArray(points, i).sub(centre).clone().divide(fit.radii).normalize();
    const share = 1 - smoothstep(min(field.inside(d), d.y - hairlineHeight(atan2(d.x, d.z))), .04, .3);
    if (!share) continue;
    const skin = field.at(d, 0).distanceTo(centre), gap = min(offset(d, 0).distanceTo(centre) - skin, p.length() - skin - room);
    if (gap > 0) p.setLength(p.length() - share * gap).add(centre).toArray(points, i);
  }
}

// The outline of close-cut hair around the measured ears of a figure.
export const clipperLine = (figure, fit, seed = 5) => skinField(figure, fit, seed).outline;
export function* measureLine(figure, fit, seed = 5) { return (yield* measureField(figure, fit, seed)).outline; }
// The measured scalp itself: `at(direction, height)`, and how far a direction
// lies `inside` the hairline.
export const scalpOf = (figure, fit) => skinField(figure, fit, 5);
export const measureSkin = (figure, fit) => measureField(figure, fit, 5);

const facing = (angle, y) => v(sqrt(1 - y * y) * sin(angle), y, sqrt(1 - y * y) * cos(angle));
const turn = d => euclideanModulo(atan2(d.x, d.z), tau);
// The top of the head, reaching down to the brow at the front.
const high = d => d.y + .14 * max(0, d.z) + lowered(atan2(d.x, d.z));
const top = d => smoothstep(high(d), .42, .66);
// Length comes in gradually over the upper sides, so a longer top leaves no ledge.
const blend = d => smoothstep(high(d), .34, .8) ** 1.6;
const whorl = v(.1, .8, -.59).normalize();
// Hair leaves the whorl in a spiral. Each hair takes the centre a little
// `off` its place, so that those around it lie across it and cover it.
const from = (d, off) => d.clone().sub(whorl).sub(off)
  .addScaledVector(whorl.clone().cross(d), .45 + 1.1 * (1 - smoothstep(d.distanceTo(whorl), 0, .22)));
const beside = (d, angle, distance) => {
  const side = v(0, 1, 0).cross(d).normalize();
  return d.clone().addScaledVector(side, distance * cos(angle)).addScaledVector(side.cross(d), distance * sin(angle)).normalize();
};
const crowned = d => .8 + .2 * smoothstep(d.distanceTo(whorl), .02, .12);
// The backing sinks to the skin where hair parts, or it would bury the roots.
const sunk = d => .75 + .25 * smoothstep(d.distanceTo(whorl), .02, .2);
// Combing takes over from the spiral a few centimetres out.
const combed = (d, off, x, z) => from(d, off).addScaledVector(v(x, 0, z), smoothstep(d.distanceTo(whorl), .04, .32));

// One clump of narrow cards per root, combed along `flow` for `length`
// millimetres. It leaves the skin at the slope `lift` and levels out `volume`
// above it, so the layers shingle like cut hair. `over` is how far a clump
// may cross the hairline, which can differ from hair to hair.
function* coat(hair, field, low, studio, {
  count, seed = 11, length, flow, lift = () => 1, volume, lane, density = () => 1, strands = l => l > 34 ? 4 : l > 12 ? 3 : 2,
  width = l => clamp(.16 * l, 1.9, 4.2), over: beyond = () => .025, stray = .25, layers = [.6, 1.05], flick = () => 0, margin = () => 0, even = .5,
  roots, stepsAt = l => clamp(ceil(l / 9.5), 2, 8), minimum = .8, fine = () => 0, clipped = false,
}) {
  const { cards } = hair;
  if (!cards) return;
  const broad = !low && !studio;
  // Broader cards show more of a tone each, so theirs differ less.
  const calm = low || studio ? even : max(even, .85);
  const random = generator(seed), base = studio ? 1.5 : .9, total = Math.round(count * (low ? .42 : studio ? 2 : 1));
  // Stubble cannot lie over a gap in the next row. Jitter its golden-angle
  // distribution by a fraction of the root spacing, even on a dense crown.
  const jitter = clipped ? 2 / sqrt(total) : .4;
  // Everything leaves the whorl, so a few longer hairs lie across it.
  const over = length(whorl, 1) > 8 ? (low ? 12 : 90) : 0;
  for (let i = 0; i < total + over; i++) {
    if (!(i % 512)) yield;
    const [height, angle] = [random(), random()], across = i >= total;
    const [a, y] = roots && !across ? roots(i, total, field, height, angle) : [i * 2.39996 + jitter * angle, 1 - 1.86 * (i + height) / total];
    if (y >= 1 && !across) continue;
    const r = sqrt(max(0, 1 - y * y)), root = across ? beside(whorl, a, .02 + .09 * height) : v(r * sin(a), y, r * cos(a)), rim = field.inside(root);
    const pick = [random(), random(), random(), random(), random(), random(), random()];
    if (rim < -margin(root) * field.open(root) || pick[0] >= density(root, rim) && !across) continue;
    const l = length(root, rim) * (.78 + .44 * pick[1]);
    if (l < minimum) continue;
    const slope = lift(root, rim), layer = lerp(layers[0], layers[1], pick[2]);
    const level = max(.5, layer * volume(root, rim));
    const straight = l * slope / sqrt(1 + slope * slope) <= level;
    const reach = straight ? l / sqrt(1 + slope * slope) : l - .45 * level;
    const steps = low ? clamp(ceil(l / 15), 1, 5) : stepsAt(l);
    const sway = stray * (2 * pick[3] - 1), tip = flick(root, rim) * pick[4];
    const path = [{ d: root, h: base }], off = v(pick[5] - .5, 0, pick[6] - .5).multiplyScalar(.5);
    if (across) off.copy(root).sub(whorl).multiplyScalar(2.5 + 2 * pick[5]);
    let d = root, run = 0;
    for (let k = 1; k <= steps; k++) {
      const f = flow(d, off), normal = d.clone();
      const along = f.addScaledVector(normal, -f.dot(normal)).normalize();
      along.multiplyScalar(cos(sway)).addScaledVector(normal.cross(along), sin(sway));
      // Trim whatever would cross the outline, as scissors do around an ear.
      let stride = reach / steps, next;
      for (let tries = 0; tries < 4; tries++, stride /= 2) {
        next = d.clone().addScaledVector(along, stride / field.scale(d)).normalize();
        if (field.inside(next) >= -beyond(next, pick[2]) * field.open(next)) break;
        next = null;
      }
      if (!next) break;
      d = next;
      run += stride;
      const t = k / steps, here = max(.5, layer * volume(d, field.inside(d)));
      const h = straight ? run * slope : here * (1 - exp(-run * slope / here));
      path.push({ d, h: base + h + tip * t * t });
      if (stride < reach / steps) break;
    }
    if (path.length < 2) continue;
    // Lay every vertex out as a direction and a height, so that a card set
    // beside the centreline still clears the skin under it.
    const last = path.length - 1;
    for (const [k, station] of path.entries()) {
      const along = path[min(k + 1, last)].d.clone().sub(path[max(k - 1, 0)].d);
      station.side = along.cross(station.d).normalize().divideScalar(field.scale(station.d));
      station.inset = field.inside(station.d);
    }
    const full = strands(l), narrow = broad ? fine(root, rim) : 0;
    const members = low ? 1 : studio ? full : Math.round(lerp(ceil(.6 * full), full, narrow)), wide = low ? 2.3 : studio ? 1 : lerp(full > 1 ? 2 : 1.6, 1, narrow), half = .5 * width(l) * wide;
    // Light reaches the roots of hair this short. A card with a dark root and
    // a bright tip would lie on the next like a scale.
    const cropped = low ? 0 : 1 - smoothstep(l, 9, 24);
    // What lies deep in the coat gets less light. In fair hair that is all the depth there is.
    const tone = (1 + (1 - calm) * .5 * (random() - .5)) * (low ? 1 : lerp(lerp(.7, .86, cropped), lerp(1.1, 1.04, cropped), pick[2]));
    // A broad card lies as close to its neighbours as the narrow ones it replaces.
    const stand = low ? 1 : 1 / wide;
    // Clumps that end together at the hairline would stand there like teeth.
    const thin = low ? 0 : 1 - smoothstep(path[last].inset, .02, .07);
    for (let m = 0; m < members; m++) {
      const across = members > 1 ? .8 * members * half * (2 * (m + random()) / members - 1) : 0;
      const rise = members > 1 ? .8 * random() : 0, roll = stand * (members > 1 ? 1 : .15) * (random() - .5), cup = stand * (members > 1 ? .45 : .1);
      const end = max(1, last - (m && last > 3 ? Math.floor(2.4 * random()) : 0)), spread = half * (.8 + .4 * random());
      const start = cards.colors.length;
      const strip = lane(root, rim, i + m, studio);
      cards.ribbon(end, thin > pick[3] ? max(strip, 1 + (i + m) % 3) : strip, t => {
        const { d, h, side, inset } = path[Math.round(t * end)], edge = min(0, inset) - .02 * field.open(d);
        const out = x => field.inside(d.clone().addScaledVector(side, x).normalize()) < edge;
        // Fibres gather towards their tips, so the card opens out to keep them parallel.
        let span = spread * (.7 + .3 * smoothstep(t, 0, .3)) * (1 + (low ? 0 : members > 1 ? .45 : .8) * t);
        const turn = roll * t;
        // Beside an ear a clump closes up and its cards narrow rather than cross the hairline.
        let shift = across * (1 - .2 * t * t);
        while (abs(shift) > .4 && out(shift)) shift *= .5;
        while (inset < .4 && span > .6 && (out(shift + span) || out(shift - span))) span *= .6;
        return u => field.at(d.clone().addScaledVector(side, shift + span * u * cos(turn)).normalize(),
          h + rise * sin(PI * t) + span * (u * sin(turn) + abs(sin(turn)) + cup * (1 - u * u)));
      });
      // The generator varies the tone of whole cards far more than a field
      // of short hairs does. Pull each card towards the common tone.
      let mean = 0;
      for (let c = start; c < cards.colors.length; c++) mean += cards.colors[c] / (cards.colors.length - start);
      const gain = tone * lerp(1, 1.3 / mean, .5 + .5 * calm);
      for (let c = start; c < cards.colors.length; c++) cards.colors[c] = gain * lerp(cards.colors[c], mean, .75 * cropped);
      for (let c = 2 * start / 3 + 1; c < cards.uv.length; c += 2) cards.uv[c] = lerp(.13 * cropped, 1, cards.uv[c]);
    }
  }
}

// The opaque layer under the cards, from the crown out to `edge` inside the
// hairline, where it drops to the skin. Without cards it is the whole style.
function shell(hair, field, low, { height, edge = () => .05, shade = () => .6, beside, temples, sides = () => -1 }) {
  const count = hair.cards ? (low ? 56 : hair.cards.studio ? 96 : 72) : temples ? low ? 96 : 128 : low ? 64 : 96, rings = hair.cards ? (low ? 12 : hair.cards.studio ? 26 : 20) : low ? 16 : 26;
  // Average the outline, so that no facet has to bridge a sideburn or a temple.
  function rim(angle) {
    // On a solid crop there are no wisps to fill the sideburns below
    // the backing. Fit the last rows to the hairline around the ear.
    if (temples) return clamp(field.outline(angle) + .015 - .055 * field.beside(angle), -.95, .95);
    let sum = 0;
    for (let k = -3; k <= 3; k++) sum += (field.outline(angle + .06 * k) + edge(angle + .06 * k)) / 7;
    return clamp(max(sum, field.shelf(angle), low ? sides(angle) : -1), -.95, .95);
  }
  function point(angle, t, drop) {
    const rimArc = Math.acos(rim(angle));
    const arc = t * (temples ? lerp(1.53 - .48 * cos(angle), rimArc, smoothstep(t, .55, 1)) : rimArc);
    const d = v(sin(arc) * sin(angle), cos(arc), sin(arc) * cos(angle));
    return field.at(d, (drop ? 1 : max(1.5, height(d, field.inside(d)))) + (low ? 1.2 : 0));
  }
  // Under the thin hair towards the hairline it is as light as that.
  const light = t => hair.cards ? a => lerp(shade(a), 1.05, smoothstep(t, .55, .85)) : shade;
  hair.row(1, () => point(0, 0), true, shade);
  for (let k = 1; k <= rings; k++) hair.row(count, angle => point(tau - angle, k / rings), false, light(k / rings));
  hair.row(count, angle => point(tau - angle, 1, true), false, light(1));
  if (!beside || !hair.cards || low) return;
  openParting(hair, field, beside, { half: .012, seat: d => field.at(d, max(1.5, height(d, field.inside(d)))) });
  // The line from the brow back, where it runs nearest to each step.
  hair.parting = Array.from({ length: 25 }, (_, i) => {
    const z = lerp(.72, -.05, i / 24), across = Array.from({ length: 121 }, (_, k) => v((k - 60) / 100, 0, z)).map(d => d.setY(sqrt(1 - d.x * d.x - z * z)));
    return field.at(across.reduce((best, d) => beside(d) < beside(best) ? d : best), 0);
  });
}

// Sparser lanes of the atlas towards the hairline and for clipped lengths,
// whose cards are too short to pass for a lock.
const lanes = (rim, i, soft = .1, long = false) => rim < .3 * soft ? 3 : rim < soft ? 2 + i % 2 : rim < 2 * soft || !long ? 1 + i % 2 : i % 2;
const mix = (a, b, t) => a.multiplyScalar(1 - t).addScaledVector(b, t);
// Down the sides and behind the ears, straight down over the nape.
const fall = (d, back = .55, forward = 0) => v(0, -1, forward - (back + forward) * smoothstep(-d.z, -.5, .45));
const front = d => smoothstep(d.z, .25, .85);
const nape = d => smoothstep(-d.z, .2, .7) * smoothstep(-d.y, .15, .5);
// The middle of it, clear of the ears.
const fuzz = d => nape(d) * (1 - smoothstep(abs(d.x), .4, .65));

// Flat tapered locks for a fringe or a lifted front, as free lengths with
// guide chains. `course(i)` lists [direction, height] stations of lock i.
function tufts(hair, field, low, count, course, size, key, feather = 5) {
  for (let i = 0; i < count; i++) {
    const path = new CatmullRomCurve3(course(i).map(([d, h]) => field.at(d.normalize(), h)));
    // The solid core ends where the lock leaves the crop. Only strands
    // cross the bare forehead, even after thinning has flattened them.
    lock(hair, low, t => path.getPoint(t), 16, p => p.clone().sub(field.centre), t => size(t, i), 10, feather, key(i), 0, undefined, { backingEnd: .38 });
  }
}

// The measured line keeps clear of the ears and stays that high behind them. A cut
// that is graded by hand runs on down to the nape, about a centimetre under the lobes.
// Seen from the middle of the head the neck soon gives way to the shoulders, and strands
// would jump down to them. They end above that place, and the roots in the skin,
// `painted`, go on alone. Clippers clear the skin behind the ear, and scissors leave
// the hair `near` it.
const napes = [new WeakMap(), new WeakMap()];
function napeField(field, near = false) {
  const known = napes[+near], [from, to, corner, round] = near ? [-.02, .2, .25, .07] : [.04, .36, .4, 0];
  if (field.wrapped) return field;
  if (known.has(field)) return known.get(field);
  const { front, back, lower } = field.ear, lobe = field.at(facing((front + back) / 2, lower), 0).y;
  const under = (angle, ends) => {
    let y = lower + .4;
    while (y > -.9 && !ends(facing(angle, y))) y -= .01;
    return y;
  };
  const below = drop => d => field.at(d, 0).y < lobe - drop, sides = [back + corner, PI];
  const [side, middle] = sides.map((angle, i) => under(angle, below([4, 11][i])));
  const [sideHeld, middleHeld] = sides.map((angle, i) => max([side, middle][i], under(angle, d => below(24)(facing(angle, max(-.98, d.y - .13))))));
  const line = (side, middle) => Object.assign(angle => {
    const a = min(euclideanModulo(angle, tau), tau - euclideanModulo(angle, tau)), high = field.outline(angle);
    // As ragged as the line it leaves, but not as steep as that is beside an ear.
    const ragged = .5 * (high - field.outline(angle + .2)), down = lerp(side, middle, smoothstep(a, back + corner, PI)) + (near ? clamp(ragged, -.02, .02) : ragged);
    return lerp(high, min(high, down), smoothstep(a, back + from, back + to));
  }, field.outline);
  const outline = line(sideHeld + round, middleHeld), painted = line(side + round, middle);
  const low = { ...field, outline, inside: insideDistance(outline), painted, graded: insideDistance(painted), roots: Object.assign(angle => min(painted(angle), field.roots(angle)), painted) };
  known.set(field, low);
  return low;
}

// At the nape stubble thins out over two fingers' width, far down the neck.
// Where it goes on alone it is as dark as the hair above.
const softNape = (field, cover) => Object.assign(d => lerp(cover(d), field.graded ? .97 * smoothstep(field.graded(d), -.08, .2) ** 1.2 : .74 * smoothstep(field.inside(d), -.36, .3) ** 1.6, smoothstep(-d.z, .45, .8)), cover, field.graded && { reach: 3.2, stroke: 1.3, warm: 0, alone: true });

// A style is a coat over a shell: `length`, `volume` and `flow` over the
// scalp and the softness of the hairline. Fine hairs cross the outline,
// thinned by `hem`, `wisps` loose ones lift off the surface, and `free` adds loose locks.
function cut({ field: reshape = field => field, ...spec }) {
  const build = function* ({ crown, lengths, fit, low, studio, figure, options }) {
    const field = reshape(yield* measureField(figure, fit, spec.seed, options.sideburn)), volume = (d, rim) => spec.volume(d, rim) * crowned(d);
    const { length, edge = a => .23 + .12 * smoothstep(-cos(a), .3, .8), soft = .09, taper = .04, wisps = 700, down = 900 } = spec;
    const combed = (figure.recipe.accessories ?? []).filter(item => item.hairCover === 'over').map(({ socket }) => (socket === 'ear_r') === Boolean(options.mirror) ? 1 : -1);
    if (!crown.cards || !spec.bare) shell(crown, field, low, crown.cards ? { edge, height: (d, rim) => .3 * volume(d, rim) * sunk(d) * (spec.bed?.(d) ?? 1), beside: spec.beside,
      // A few coarse cards would leave it bare on the clipped sides, a smooth plate
      // with an edge. The skin carries follicles there. Hair combed over an implant keeps it.
      sides: a => spec.temples || combed.some(side => side * sin(a) > 0) ? -1 : .47 - .12 * max(0, cos(a)) - lowered(a) + .03 * sin(7 * a + 1) + .02 * sin(17 * a) } : {
      edge: spec.solid ?? (() => .05),
      temples: spec.temples,
      height: (d, rim) => ((low || studio ? .85 : .93) + .05 * sin(29 * d.x + 3 * d.y) * sin(23 * d.z)) * volume(d, rim) * smoothstep(rim, -.02, .12) + 1,
      shade: a => .72 + .06 * sin(23 * a),
    });
    // Every root grows round the whorl, where the hair has the most to cover.
    // At the hairline the follicles in the skin take over from the cards.
    const density = (d, rim) => (.25 + .75 * smoothstep(rim, -.01, .11 + .05 * nape(d))) * lerp(1, spec.density?.(d, rim) ?? 1, smoothstep(d.distanceTo(whorl), .08, .3));
    // At `live` the cards inside are broad. At the hairline and along a parting,
    // where single ones show, they are as fine as anywhere.
    const live = !low && !studio, fine = (d, rim) => max(1 - smoothstep(rim, .16, .42), .5 * (1 - blend(d)), spec.beside ? 1 - smoothstep(spec.beside(d), .05, .14) : 0);
    const spare = live ? (d, rim) => density(d, rim) * lerp(.62, 1, fine(d, rim)) : density;
    yield;
    if (crown.cards && spec.clipped) crown.cards.clipped = true;
    if (spec.stubble) yield* coat(crown, field, low, studio, spec.stubble);
    yield* coat(crown, field, low, studio, { lane: (d, rim, i) => lanes(rim, i, soft + taper * nape(d), length(d, rim) > 20), ...spec, count: spec.count * (live ? 1.3 : 1), volume, density: spare, fine });
    if (low) {
      // The coarse cut omits the fine hairs. Keep a little of the taper
      // where the nape is all that shows below a wrap.
      if (field.wrapped && !spec.bare) yield* coat(crown, field, low, studio, {
        ...spec, count: 420, seed: spec.seed + 4, volume, lane: () => 2,
        roots: (i, total, field, height, angle) => {
          const a = (i % 2 ? 1 : -1) * lerp(field.ear.back + .22, PI, angle);
          return [a, field.outline(a) + .24 * height];
        },
        density: (d, rim) => smoothstep(rim, 0, .13),
      });
      return spec.free?.(lengths, field, low);
    }
    // No backing lies under the sideburns and round the ears, so the hair is
    // denser there.
    const { front, back, lower } = field.ear;
    if (!spec.bare) yield* coat(crown, field, low, studio, {
      lane: (d, rim, i) => rim < .05 ? 3 : 1 + i % 2, ...spec, count: 1500, seed: spec.seed + 4, volume, strands: () => 1, fine: () => 1,
      roots: (i, total, field, height, angle) => {
        const a = lerp(front - .5, back + .35, angle), foot = max(lower - .1, field.outline(a) - .02);
        return [i % 2 ? a : -a, lerp(foot, max(foot, field.shelf(a) + .1), height)];
      },
      density: (d, rim) => smoothstep(rim, -.02, .08),
    });
    // Along a parting roots stand close on both sides, up to the brow.
    if (spec.line) yield* coat(crown, field, low, studio, {
      ...spec, count: 800, seed: spec.seed + 5, volume, strands: () => 1, fine: () => 1, lane: (d, rim, i) => rim < .04 ? 3 : 1 + i % 2,
      roots: (i, total, field, height, angle) => {
        const z = lerp(.94, -.35, (i + angle) / total), x = spec.line(z) + (i % 2 ? 1 : -1) * (.005 + .055 * height ** 1.5);
        return [atan2(x, z), sqrt(max(0, 1 - x * x - z * z))];
      },
      density: (d, rim) => smoothstep(rim, -.015, .05),
    });
    // Fine short hairs along the outline, sparser the further out they root.
    yield* coat(crown, field, low, studio, {
      ...spec, count: down / .13, fine: () => 1, seed: spec.seed + 1, strands: () => 1, even: .8,
      // The nape thins out into fuzz over a centimetre and a half.
      margin: d => .045 + .06 * fuzz(d), over: d => .025 + .1 * fuzz(d), layers: [.5, .9], flick: () => 1.5,
      density: (d, rim) => +(rim < .09 + .06 * fuzz(d)) * lerp(1, .15 + .85 * smoothstep(rim, -.1, .06), fuzz(d)) * (spec.hem?.(d) ?? 1),
      length: (d, rim) => min(length(d, rim), 5 + 9 * smoothstep(rim, -.045, .09)),
      volume: (d, rim) => min(volume(d, rim), 2.5), lift: () => .5, width: () => 2.4,
      lane: (d, rim, i) => rim < .05 || i % 3 ? 3 : 2,
    });
    // A final sparse layer following this cut's ear and nape fit. Keep
    // the clipped ends short even where the fade is down to stubble.
    if (!spec.bare) yield* fringe(crown, fit, low, {
      seed: spec.seed + 3, clip: { field, length }, flyaways: false,
      bands: { brow: [0, front - .34], sideburn: [front - .34, front - .13],
        ear: [front, back + .05], ...(!spec.hem && { nape: [back + .18, PI] }) },
    });
    // Loose hairs over the surface break the silhouette and the parting.
    yield* coat(crown, field, low, studio, {
      ...spec, count: wisps / .6, seed: spec.seed + 2, strands: () => 1, even: .3, layers: [1.02, 1.38], stray: 1.6 * (spec.stray ?? .25) + .08,
      density: (d, rim) => .6 * smoothstep(length(d, rim), 5, 14),
      flick: (d, rim) => 2 + .1 * length(d, rim), width: () => 3.4, volume,
      lane: (d, rim, i) => i % 3 ? 3 : 2,
    });
    spec.free?.(lengths, field, low);
  };
  const follicles = function* ({ fit, figure, options }) {
    const field = reshape(yield* measureField(figure, fit, spec.seed, options.sideburn));
    const cover = spec.cover ? spec.cover(field) : softNape(field, hairlineCover(field.roots, { depth: .92 }));
    // What the scissors or clippers grade to nothing thins out hair by hair.
    cover.inside = Object.assign(d => field.inside(d), { deep: spec.graded ?? (d => .13 + .28 * nape(d)), apart(d) {
      const rim = field.inside(d);
      return lerp(spec.clipped ? lerp(.6, .92, smoothstep(rim, .08, .35)) : spec.bare ? .6 : .76, 1, smoothstep(spec.length(d, rim), 6, 22));
    } });
    return spec.beside ? partedCover(cover, spec.beside) : cover;
  };
  return { build, follicles, options: ['sideburn'] };
}
// Short ends point every way, which spreads their highlights.
const strands = (id, color, studio, own) => strandMaterial(id, color, studio, own, { width: .5 });
const style = (id, { build, follicles, options }, look) => defineStyle(id, build, { cropped: true, strands, ...look, follicles, options });

const tapered = (rim, short, long, band = .42) => short + (long - short) * smoothstep(rim, 0, band);
// The nape below the bulge of the skull, where a graded cut ends.
const hollow = d => smoothstep(-d.z, .2, .7) * smoothstep(-d.y, .38, .75);
// It is graduated over a longer way, or the hair above would end over it in a hem.
const graded = (d, rim, short, long, band) => tapered(rim, lerp(short, 2, hollow(d)), long, band + .3 * hollow(d));
// Hair hides the skin long before all of it is there. It thins out by the same
// factor on every step down the nape, or it would seem to end in a ledge.
const thinned = (d, rim) => 10 ** (-1.2 * smoothstep(-d.z, .2, .7) * (1 - clamp(rim / .42, 0, 1)));
// The backing under it ends higher up, on no even line.
const raised = a => .25 + (.18 + .05 * sin(13 * a) + .03 * sin(29 * a + 1)) * smoothstep(-cos(a), .3, .8);

// An even clipper length straight on the skin, which shows through it. The
// hairline thins out over a centimetre.
const buzz = cut({
  field: napeField,
  cover: field => Object.assign(hairlineCover(field.painted ?? field.outline, { depth: .9, soft: field.painted ? d => .12 + .13 * hollow(d) : .12 }), field.painted && { reach: 2.5, stroke: 1, warm: 0, alone: true }), bare: true, clipped: true,
  count: 13500, seed: 23, margin: () => .03, stray: .5, even: .85, wisps: 0, down: 1500,
  edge: a => .07 + .02 * sin(5 * a),
  strands: () => 1, width: () => 3.8,
  length: (d, rim) => 5.6 * (.45 + .55 * smoothstep(rim, -.03, .14)),
  volume: () => 5, lift: () => .55,
  flow: from,
  // Combed into fibres, sparse cards blend into even stubble. Drawn as cards, denser ones do.
  lane: (d, rim, i, studio) => rim < .06 ? 3 : rim < .11 ? 2 + i % 2 : studio || rim < .17 ? 1 + i % 2 : i % 3 ? 0 : 1,
});

// Shorter than any strand can show: a shadow in the skin, which keeps the whole
// outline of the hair. `length` is in millimetres. Right after a shave the roots
// still darken the skin.
const shaved = {
  options: ['length'],
  build() {},
  * follicles({ fit, figure, options: { length = 1 } }) {
    if (!(length >= 0 && length <= 3)) throw new RangeError('Expected the length of shaved hair from 0 to 3 mm');
    const { roots, close } = yield* measureSkin(figure, fit);
    return Object.assign(hairlineCover(roots, { depth: .2 + .55 * (1 - exp(-length / 1.4)), soft: d => lerp(.2, .07, close(atan2(d.x, d.z))) }), { stroke: .5 + .6 * length, reach: .3 * length });
  },
};

// Stubble that thins out to bare skin over the ears and nape and grades up
// into the short sides, under a longer top brushed forward.
// The clippers follow the ear arch and round off at the cheek. Everything
// grades with the distance from this line, whichever way it runs.
const fadeEdge = a => -.205 + .054 * sin(9 * abs(a) + 1.4) - .65 * smoothstep(abs(a), 1.5, 2.4);
const fadeField = field => {
  const outline = a => max(field.outline(a), fadeEdge(a));
  // The clippers grade upwards from the ears, the nape and the sideburns, so in
  // front of an ear only the height counts. The line at the temple stays crisp.
  const { front, upper } = field.ear, crest = upper + .05, foot = field.outline(front - .18);
  const climb = y => y > crest ? .1 + y - crest : .1 * max(0, y - foot) / (crest - foot);
  return { ...field, outline, inside(d) {
    const a = atan2(d.x, d.z), rim = field.inside(d);
    const rise = rim > 0 ? lerp(climb(d.y), rim, smoothstep(abs(a), front - .15, front + .12)) : rim;
    return min(rise, lerp(3, 1.7, smoothstep(d.z, .45, .7)) * rim, d.y - fadeEdge(a));
  } };
};
const grade = (d, rim) => smoothstep(rim, .14, .68 + .25 * smoothstep(d.z, .06, .38));
const fadeBlend = d => smoothstep(d.y + .14 * max(0, d.z), .44, .78);
// The scissors take over from the clippers higher up, or the top would end in a ledge.
const fadeTop = d => smoothstep(d.y + .14 * max(0, d.z), .5, .97);
const fadeSides = {
  count: 15900, seed: 47, even: 1, stray: .075, layers: [.92, 1.04],
  // Stagger the short follicles in rows parallel to the hairline, where
  // a uniform distribution over the crown leaves gaps in the stubble.
  roots(i, total, field, height, angle) {
    const around = ceil(sqrt(total * 10)), row = Math.floor(i / around);
    const a = tau * (i % around + .5 * (row % 2) + .64 * angle) / around;
    const low = field.outline(a);
    return [a, low + max(1.3 - .75 * smoothstep(cos(a), -.2, .5), .86 - low) * ((row + height) / ceil(total / around)) ** 1.1];
  },
  // Shorter stubble is part of the follicle layer.
  length: (d, rim) => .86 + 8.6 * grade(d, rim),
  volume: (d, rim) => .55 + 1.6 * grade(d, rim),
  lift: () => .21,
  flow: d => fall(d, .24, .08),
  width: l => 1.2 + .3 * l,
  minimum: 1.9,
  strands: () => 1,
  stepsAt: l => l > 5 ? 2 : 1,
  density(d, rim) {
    // There is less room for the gradient over an ear.
    const near = exp(-(((abs(atan2(d.x, d.z)) - 1.57) / .35) ** 2));
    return smoothstep(rim * (1 + .55 * near), .18, lerp(.8, .62, near)) ** (1.6 - .6 * near) * (1 - .7 * smoothstep(fadeBlend(d), .5, 1));
  },
  lane(d, rim, i) {
    const level = 2.55 * smoothstep(rim, .24, .62);
    return 3 - Math.floor(level + (i * .61803398875) % 1);
  },
};
const fade = cut({
  count: 6400, seed: 43, stray: .11, even: .85, wisps: 0, down: 0, stubble: fadeSides,
  strands: l => l > 26 ? 4 : l > 15 ? 2 : 1, width: l => clamp(.15 * l, 3.2, 4.5),
  // From bare skin over the ears and nape to the full tone of the short sides.
  field: fadeField,
  graded: d => lerp(.55, .2, smoothstep(d.z, .5, .8)),
  cover: field => Object.assign(d => .97 * smoothstep(field.inside(d), -.02, lerp(.3 + .06 * smoothstep(-d.z, 0, .5), .1, smoothstep(d.z, .5, .8))) ** 1.2, { reach: 3.2 }),
  bare: true,
  edge: a => .38 + .035 * sin(3 * a + 1), solid: () => .2,
  density: (d, rim) => (.24 + .36 * fadeBlend(d)) * smoothstep(fadeBlend(d), .04, .5) * smoothstep(rim, .02, .2),
  length: (d, rim) => lerp(3.7 + 8 * grade(d, rim), 34 + 8 * front(d), fadeTop(d)),
  volume: (d, rim) => lerp(.65 + 2.3 * grade(d, rim), 9 - 2 * front(d), fadeTop(d)),
  lift: d => lerp(.27, .62, fadeBlend(d)),
  flick: d => 1.7 * fadeBlend(d),
  flow(d, off) {
    const around = smoothstep(abs(d.x), .52, .94);
    const lay = mix(fall(d), v(0, -.85, -.48), around);
    return mix(lay, combed(d, off, .3 * sin(17 * d.x + 5 * d.z), .2 * sin(13 * d.z)), fadeBlend(d) * (1 - .18 * around));
  },
  lane: (d, rim, i) => fadeBlend(d) > .6 ? i % 2 : 1 + i % 2,
});

// Scissor-tapered sides under a choppy top that is pushed forward into a
// short fringe.
const texturedCrop = cut({
  field: napeField,
  count: 5200, seed: 59, stray: .5, even: .5, wisps: 420, down: 900,
  // The nape is graduated down to stubble.
  taper: .24, hem: d => 1 - .97 * sqrt(hollow(d)), edge: raised,
  density: (d, rim) => (1 - .5 * top(d)) * thinned(d, rim),
  length: (d, rim) => lerp(graded(d, rim, 6, 17, .42), 36 + 5 * sin(9 * d.x + 7 * d.z), blend(d)),
  volume: (d, rim) => lerp(1 + .25 * graded(d, rim, 6, 17, .42), 9 - 2 * front(d), blend(d)),
  lift: d => lerp(.5, .6, top(d)),
  flick: d => 4 * top(d),
  over: (d, chance) => .02 + .14 * chance * chance * smoothstep(cos(turn(d)), .55, .9),
  flow: (d, off) => mix(fall(d, .4), combed(d, off, .32 * sin(15 * d.x + 6 * d.z), .2 * sin(11 * d.z + 4 * d.x)), top(d)),
});

// The parting runs back from the left of the brow and dies out before the
// whorl. The longer side is combed across and back with a low wave over the
// brow, and the sides taper into the sideburns and the nape.
const drift = meander(67), cropDrift = meander(131);
const parting = d => d.x - .34 - .12 * smoothstep(-d.z, -.4, .5) + drift(.6 - .7 * d.z);
const parted = d => smoothstep(d.z, -.45, .05);
// At the brow the shorter side turns back across the parting and closes it.
const closing = (d, away, across) => mix(away, across, smoothstep(d.z, .68, .82));
// How far a direction lies off a parting. Beyond its ends there is none.
const off = line => d => abs(line(d)) + .3 * (1 - parted(d)) + .3 * smoothstep(-d.y, -.5, -.3) + .2 * smoothstep(d.z, .66, .86);
// The hair beside it lies nearly flat and rises over a centimetre or two.
const flat = (d, line) => 1 - .72 * parted(d) * (1 - smoothstep(abs(line(d)), .01, .16));
const sidePart = cut({
  field: napeField,
  beside: off(parting), line: z => -parting(v(0, 0, z)),
  count: 3850, seed: 67, stray: .1, even: .4, soft: .11, edge: raised, wisps: 300, down: 1700, layers: [.72, 1.04],
  bed: d => 1 - parted(d) * (1 - smoothstep(abs(parting(d)), .01, .1)),
  density: (d, rim) => (1 - .42 * top(d) * smoothstep(abs(parting(d)), .03, .12)) * thinned(d, rim),
  length: (d, rim) => lerp(graded(d, rim, 4, 26, .5), parting(d) < 0 ? 70 : lerp(46, 32, parted(d)), top(d)),
  volume: (d, rim) => lerp(1.2 + .15 * graded(d, rim, 4, 26, .5),
    (4.5 + 1.5 * smoothstep(-parting(d), 0, .3) * (1 - smoothstep(-parting(d), .5, 1.1)) + 2.5 * front(d) * smoothstep(-parting(d), -.05, .25)) *
      flat(d, parting) * (1 + .1 * sin(31 * d.z + 9 * d.y)), top(d)),
  lift: d => lerp(.5, .3 + .25 * front(d) * smoothstep(-parting(d), -.1, .02), top(d)),
  flow: (d, off) => mix(fall(d, .75), mix(from(d, off), parting(d) < 0 ? v(-1, .1, -.3 - .55 * front(d)) : closing(d, v(1, -.5, -.45), v(-1, .1, -.6)), parted(d)), top(d)),
});

// The original short style: a neat crop parted on the right, its top brushed across
// with a low crest over the brow. Scissors leave a centimetre of hair beside the ears and
// nearly as much at the nape, enough to hide the skin, and the ends hang a little over
// the hairline there. Over an ear they cut it shorter. No clipper taper shows. At the
// hairline it lies flat, or it would throw a dark shadow over the ears.
const cropParting = d => -d.x - .3 - .1 * smoothstep(-d.z, -.4, .5) + cropDrift(.6 - .7 * d.z);
const cropSides = (d, rim) => tapered(rim, lerp(11, 9, hollow(d)) - 6 * exp(-(((abs(atan2(d.x, d.z)) - 1.36) / .16) ** 2)), 28, .34 + .16 * hollow(d));
const crop = cut({
  field: field => napeField(field, true),
  beside: off(cropParting), line: z => cropParting(v(0, 0, z)),
  count: 4500, seed: 131, stray: .14, even: .45, soft: .11, wisps: 260, down: 1700, layers: [.7, 1.04],
  bed: d => 1 - parted(d) * (1 - smoothstep(abs(cropParting(d)), .01, .1)),
  edge: a => lerp(.16 + .02 * sin(7 * a), raised(a), smoothstep(-cos(a), .1, .5)),
  graded: d => .1 + .16 * nape(d), over: (d, chance) => .025 + .1 * chance * hollow(d),
  density: (d, rim) => (1 - .4 * top(d) * smoothstep(abs(cropParting(d)), .03, .12)) * 10 ** (-.45 * hollow(d) * (1 - clamp(rim / .2, 0, 1))),
  length: (d, rim) => lerp(cropSides(d, rim), cropParting(d) < 0 ? 40 : lerp(30, 24, parted(d)), top(d)),
  volume: (d, rim) => lerp(.6 + .1 * cropSides(d, rim) + (.8 + .07 * cropSides(d, rim)) * smoothstep(rim, .02, .2),
    (4.5 + 3 * front(d) * smoothstep(-cropParting(d), -.05, .25)) * flat(d, cropParting), top(d)),
  lift: d => lerp(.5, .3 + .35 * front(d) * smoothstep(-cropParting(d), -.1, .02), top(d)),
  flow: (d, off) => mix(fall(d, .6), mix(from(d, off), cropParting(d) < 0 ? v(1, .1, -.2 - .3 * front(d)) : closing(d, v(-1, -.5, -.4), v(1, .1, -.5)), parted(d)), top(d)),
});

// A side-swept fringe as free locks: from the left of the crown across the
// brow, three groups that can swing on their own guides.
const sweptFringe = (hair, field, low) => tufts(hair, field, low, hair.cards ? 8 : 12, i => {
  const slot = hair.cards ? i : i * 7 / 11;
  const x = .42 - .1 * slot, h = field.outline(abs(x)), reach = .085 + .009 * slot + .048 * sin(4 * i) + .022 * sin(9.7 * i + 1);
  return [
    [v(x + .12, h + .3, .7), 9],
    [v(x, h + .1, .9), 10],
    [v(x - .13 + .035 * cos(i * 3), h - .4 * reach, 1), 7 + sin(5 * i)],
    [v(x - .31 + .065 * sin(2 * i), h - reach, 1), 4.5],
  ];
}, t => [6 * (1 - .72 * smoothstep(t, .35, 1)), 1.8 * (1 - .5 * t)], i => Math.floor(i / (hair.cards ? 3 : 4)), 4);

// A soft crop combed forward from the whorl, fuller at the crown, with
// wisps in front of the ears and over the nape.
const pixie = cut({
  temples: true,
  count: 2720, seed: 97, stray: .22, even: .4, soft: .1, wisps: 460, down: 1000, margin: () => .02, layers: [.55, 1.08],
  density: d => 1 - .5 * top(d),
  length: (d, rim) => lerp(tapered(rim, 9, 36, .32), 68 + 9 * sin(7 * d.x + 5 * d.z), top(d)),
  volume: (d, rim) => lerp(1.2 + .1 * tapered(rim, 9, 36, .32), 8 - 3 * front(d), top(d)),
  lift: d => lerp(.4, .35, top(d)),
  flick: d => 2.5 * (1 - top(d)),
  over: (d, chance) => max(.045 * chance, (.08 + .92 * chance ** 2.4) * max(.13 * smoothstep(cos(turn(d)), .5, .9), .12 * nape(d), .1 * smoothstep(d.z, .05, .3) * (1 - top(d)))),
  flow: (d, off) => mix(fall(d, .15, .35), combed(d, off, -.9 * front(d) + .3 * sin(9 * d.x + 4 * d.z), .2), top(d)),
  free: sweptFringe,
});

export const styles = {
  buzz: style('buzz', buzz, { tint: '#4f3d30' }),
  shaved: style('shaved', shaved, { tint: '#3a2c24', strands: null }),
  textured_crop: style('textured_crop', texturedCrop, { tint: '#3a2a20' }),
  fade: style('fade', fade, { tint: '#1f1a18' }),
  side_part: style('side_part', sidePart, { tint: '#5a3d28' }),
  pixie: style('pixie', pixie, { tint: '#6b4630' }),
};
// Takes the place of the first release's `short`.
export const classics = { short: style('short', crop, { tint: '#382321' }) };
export const catalog = [
  { id: 'buzz', label: 'Buzz cut', group: 'short', family: 'male', color: '#5a4636' },
  { id: 'shaved', label: 'Shaved head', group: 'short', family: 'male', color: '#3a2c24' },
  { id: 'textured_crop', label: 'Textured crop', group: 'short', family: 'male', color: '#3b2a20' },
  { id: 'fade', label: 'Taper fade', group: 'short', family: 'male', color: '#1d1917' },
  { id: 'side_part', label: 'Tapered side part', group: 'short', family: 'male', color: '#7a5a3a' },
  { id: 'pixie', label: 'Pixie crop', group: 'short', family: 'female', color: '#5e3b28' },
];
