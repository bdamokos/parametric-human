// Behind-the-ear devices, drawn in millimetres from the earlobe landmark.
// Work on the left (+X out, +Z forward) and mirror the finished parts.
import { MathUtils, Matrix4 } from 'three';
import { generatedHair } from '../hair/kit.mjs';
import {
  cloth, concha, decal, hoop, lathe, mirrored, pipe, relief, sampled, skinOnly, spline, stand, tiers,
} from './audio.mjs';
import { columns, part, point as v, tau } from './kit.mjs';

const { max, min, sin, cos, round } = Math, { lerp, smoothstep } = MathUtils;
const out = v(1, 0, 0), up = v(0, 1, 0);
// Shell colours can be chosen independently of a figure's skin and hair.
const palette = {
  champagne: '#bcb1a1', sand: '#dfbf9d', honey: '#c48c5e', copper: '#a66343',
  chestnut: '#774432', umber: '#523529', espresso: '#332522', graphite: '#535358',
};
const shade = value => typeof value === 'string' && Object.hasOwn(palette, value) ? palette[value] : value;
const charcoal = '#333439', nickel = '#c9c4bb';

function measureEar({ surfaces, side }) {
  // The ear projects beyond the temple. Take the union of both levels so
  // switching the body mesh never moves the hook or the receiver.
  const rim = surfaces.flatMap(({ vertices }) => vertices.filter(p =>
    side * p.x > 2 && p.y > 10 && p.y < 65 && p.z > -40 && p.z < 10));
  const top = rim.length ? max(...rim.map(p => p.y)) : 53;
  const back = rim.length ? min(...rim.map(p => p.z)) : -24;
  const across = columns(surfaces, ['y', 'z', 'x'], p => side * p.x > -70 && p.y > -20 && p.y < 155);
  const skin = (y, z) => max(-50, ...across(y, z).map(x => side * x));
  return { top, back, skin };
}

// An oval shell tapering into the ear hook at the top. Each station gives
// the centre, half width and half depth. The temples of a pair of glasses
// pass on the skull side of the upper curve.
function housing({ top, back }, implant, count, studio, textures, shell, draw) {
  const d = implant ? 1 : 0, tail = top - (implant ? 34 : 26);
  back += implant ? 1.35 : 1.75;
  const path = spline([
    [-1 - 2 * d, tail - 2.8, back - 3 + d, 0, 0],
    [-.8 - 2 * d, tail - 2.2, back - 3 + d, 1.8, 2.2],
    [-.5 - 2 * d, tail - 1, back - 3.4 + d, 2.6, 3.1],
    [-2 * d, tail + 2, back - 4 + d, 2.85 + .4 * d, 3.45 + .5 * d],
    [2 - 1.5 * d, top - 20 - 3 * d, back - 4.7, 3 + .3 * d, 3.65 + .5 * d],
    [4.1, top - 14, back - 4.7, 3 + .3 * d, 3.7 + .45 * d],
    [5.5, top - 9, back - 3.7, 2.85 + .3 * d, 3.5 + .35 * d],
    [6, top - 5.7, back - 2, 2.45 + .3 * d, 2.85 + .35 * d],
    [6, top - 4.2, back - .8, 1.8, 2],
    [6, top - 3.4, back, 0, 0],
  ]);
  const centre = t => v(...path(t));
  function surface(t, angle) {
    const [x, y, z, width, depth] = path(t);
    const tangent = centre(t + .002).sub(centre(t - .002)).normalize();
    const rear = out.clone().cross(tangent).normalize().negate(), lateral = tangent.cross(rear).negate();
    return v(x, y, z).addScaledVector(lateral, width * cos(angle)).addScaledVector(rear, depth * sin(angle));
  }
  shell('housing', [sampled(surface, count(36), count(22))]);
  const inside = centre(.55);
  const plate = (t, angle, length, arc, lift) =>
    decal(surface, [t, angle], [length, arc], inside, { lift, sides: count(14), pitch: 1.5 });
  draw('microphones', '#484643', [plate(.66, .35, .029, .21, .08), plate(.79, .35, .032, .21, .08)],
    .35, .46, cloth(textures, 'perforated'));
  // Recessed rocker and the split between the processor and battery.
  draw('controls', charcoal, [plate(.47, .44, .092, .33, .09), ...hoop(surface, .32, .09, count(24))], .1, .48);
  if (studio) {
    draw('trim', nickel, [plate(.51, .44, .009, .18, .16), plate(.43, .44, .009, .18, .16),
      ...hoop(surface, .88, .08, count(24))], .77, .35);
  }
  return { centre, surface };
}

// The base mesh closes the ear canal. Seat the soft silicone dome at the
// floor of the concha and keep the hard collar outside the skin.
function receiver({ surfaces, side }, count, draw) {
  const field = relief(surfaces, side, [8, 36], [-18, 8], .5, -40);
  const seat = concha(field), x = field.over(seat.y, seat.z);
  seat.x = (Number.isFinite(x) ? x : -6) + 3.1;
  const axis = v(-1, -.12, .18).normalize();
  const dome = lathe([[0, -.2], [1.4, -.2], [2.35, .8], [2.75, 2.6], [2.65, 3.4], [2.1, 4.1], [1.1, 4.35], [.9, 3]], count(20));
  draw('dome', '#d2c8bb', stand(dome, seat, axis), .02, .44, { transparent: true, opacity: .6 });
  draw('receiver', nickel, stand(lathe([[0, -2.7], [1, -2.55], [1.35, -2], [1.35, .2], [0, .2]], count(16)), seat, axis), .48, .36);
  return seat.addScaledVector(axis, -2.1);
}

// Fit a flat circular transmitter to the head behind and above the pinna.
// Estimate the tangent across the footprint, then lift that plane just
// enough to clear the highest point of skin under the disc.
function transmitter({ top, back, skin }, body, hair, count, shell, draw) {
  const y = top + 16, z = back - 24, radius = 13;
  const normal = v(20, skin(y - 10, z) - skin(y + 10, z), skin(y, z - 10) - skin(y, z + 10)).normalize();
  const forward = normal.clone().cross(up).normalize(), vertical = forward.clone().cross(normal);
  const origin = v(skin(y, z), y, z);
  const at = (turn, r, h = 0) => origin.clone().addScaledVector(vertical, r * cos(turn))
    .addScaledVector(forward, r * sin(turn)).addScaledVector(normal, h);
  let lift = 0;
  for (let r = 1; r <= radius; r++) for (let i = 0; i < 32; i++) {
    const p = at(i * tau / 32, r);
    lift = max(lift, (skin(p.y, p.z) - p.x) * normal.x);
  }
  // Allow for the compressed hair under the cover, or just a fraction
  // of a millimetre to prevent flicker on a bare scalp.
  origin.addScaledVector(normal, lift + (hair ? 3.2 : .45));
  const contacts = [origin];
  for (let i = 0; i < 16; i++) contacts.push(at(i * tau / 16, radius - 1), at(i * tau / 16, 6));
  const disc = profile => stand(lathe(profile, count(40)), origin, normal);
  shell('coil', disc([[0, 0], [11.8, 0], [12.6, .35], [13, 1], [13, 2.8], [12.7, 3.65], [12, 4.1],
    [8, 4.55], [6.9, 4.55], [6.6, 4.2], [0, 4.2]]));
  draw('magnet', charcoal, disc([[6.75, 4.25], [6.5, 4.7], [5.9, 4.96], [0, 5.15]]), .13, .52);
  // A flexible lead leaves the back of the case and bends into a strain
  // relief in the lower front edge of the transmitter.
  const turn = 2.8, socket = at(turn, radius - .6, 2.1), end = at(turn, radius + 3.5, 2.1);
  const start = body.surface(.65, tau / 4);
  const lead = [start, start.clone().add(v(.4, 1, -4)),
    start.clone().lerp(end, .47).add(v(3.5, -2, -5.3)), end, socket];
  contacts.push(...lead);
  draw('cable', charcoal, [
    ...pipe(lead, .8, { steps: count(28), sides: count(10) }),
    ...pipe([start.clone().add(v(0, 0, .65)), lead[1]], t => lerp(1.55, .91, t), { steps: 4, sides: count(14), ends: 'flat' }),
    ...pipe([end, socket], t => lerp(1, 1.7, t), { steps: 4, sides: count(14), ends: 'flat' }),
  ], .03, .55);
  return { origin, normal, contacts };
}

// Separate whole locks that already hang over the ear. The rows of each
// card or solid lock occupy a contiguous run of connected vertices.
function overhangs({ attributes: { position }, index }, toEar, { top, back }) {
  const end = new Uint32Array(position.count), over = new Uint8Array(position.count), p = v();
  const ids = index.array;
  for (let k = 0; k < ids.length; k += 3) {
    const a = ids[k], b = ids[k + 1], c = ids[k + 2], first = min(a, b, c);
    end[first] = max(end[first], a, b, c);
  }
  for (let start = 0; start < end.length;) {
    let last = start, falls = false;
    for (let j = start; j <= last; j++) {
      last = max(last, end[j]);
      const previous = p.z;
      p.fromBufferAttribute(position, j).applyMatrix4(toEar);
      // A low-detail strip spanning the whole temple cannot tuck under
      // the coil without cutting through the rounded scalp in between.
      if (j > start && p.x > -25 && Math.abs(p.z - previous) > 55 && p.y < top + 23) falls = true;
      if (p.x > 11 && p.y < top - 2 && p.y > 10 && p.z > back + 6 && p.z < 12) falls = true;
    }
    if (falls) over.fill(1, start, last + 1);
    start = last + 1;
  }
  return over;
}

// A long diagonal across a rounded scalp can cut the skin even if both
// ends clear it. Sample the edge every 2 mm. Reduce the cut at the end
// farther from the device first, preserving the fit at the nearer end.
function clearScalp({ attributes: { position }, index }, toEar, skin, outer, reach, target, weight) {
  const edges = index.array, p = v(), q = v();
  for (let k = 0; k < edges.length; k++) {
    let a = edges[k], b = edges[k % 3 === 2 ? k - 2 : k + 1];
    if (outer[a] || (!weight[a] && !weight[b])) continue;
    if (reach[a] < reach[b]) [a, b] = [b, a];
    p.fromBufferAttribute(position, a).applyMatrix4(toEar);
    q.fromBufferAttribute(position, b).applyMatrix4(toEar);
    const span = Math.hypot(p.y - q.y, p.z - q.z);
    if (span < 12) continue;
    const steps = Math.ceil(span / 2);
    for (let j = 1; j < steps; j++) {
      const t = j / steps, base = skin(lerp(p.y, q.y, t), lerp(p.z, q.z, t));
      const room = max(0, lerp(p.x, q.x, t) - base - .3);
      const cutA = -(1 - t) * target[a], cutB = -t * target[b];
      if (cutA > 0) weight[a] = min(weight[a], max(0, room - weight[b] * cutB) / cutA);
      if (cutB > 0) weight[b] = min(weight[b], max(0, room - weight[a] * cutA) / cutB);
    }
  }
}

// A close cut around the hook, case and coil. The crown tapers down to
// stubble, while the free lengths of a bob or longer cut can hang over the
// hardware. Include a margin for the span of the coarser LOD's triangles.
function fitHair({ figure, frame, side }, earFit, earpiece, coil) {
  const { skin } = earFit;
  const contacts = coil ? earpiece.concat(coil.contacts) : earpiece;
  const p = v(), local = new Matrix4().makeScale(side * 1000, 1000, 1000).multiply(frame);
  for (const mesh of generatedHair(figure)) {
    const loose = mesh.isSkinnedMesh, toEar = local.clone(), { position } = mesh.geometry.attributes;
    if (!loose) {
      mesh.updateWorldMatrix(true, false);
      toEar.multiply(mesh.matrixWorld);
    }
    const fromEar = toEar.clone().invert(), outer = !loose && overhangs(mesh.geometry, toEar, earFit);
    const blend = new Float32Array(position.count), target = new Float32Array(position.count), reach = new Float32Array(position.count);
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i).applyMatrix4(toEar);
      if (p.x < -55 || p.y < -30 || p.y > 145 || p.z < -112 || p.z > 54) continue;
      const hangs = loose || outer[i];
      let distance = Infinity, above = -Infinity, earDistance = Infinity;
      for (let j = 0; j < contacts.length; j++) {
        const q = contacts[j];
        const d = (p.y - q.y) ** 2 + (p.z - q.z) ** 2;
        distance = min(distance, d);
        if (j < earpiece.length) earDistance = min(earDistance, d);
        if (hangs) above = max(above, q.x + 8 - .010 * d);
      }
      if (distance > 56 ** 2) continue;
      reach[i] = distance;
      if (hangs) {
        target[i] = max(0, above - p.x);
      } else {
        // A closer cut behind the case. Leave more hair at the crown,
        // where the cards turn over the upper rim of the ear.
        let room = .85 + .03 * earDistance + 1.65 * smoothstep(p.y, earFit.top - 16, earFit.top - 9);
        const x = skin(p.y, p.z);
        if (coil) {
          const { origin, normal } = coil;
          const clearance = origin.x - x - ((p.y - origin.y) * normal.y + (p.z - origin.z) * normal.z) / normal.x;
          room = min(room, max(1.5, clearance - 1.15));
        }
        target[i] = min(0, x + room - p.x);
      }
      blend[i] = 1 - smoothstep(Math.sqrt(distance), hangs ? 7 : 12, hangs ? 19 : 28);
    }
    // A single card may span the entire transmitter. If it crosses the
    // footprint, keep all three corners on the same side of the case.
    const { array } = mesh.geometry.index, weight = blend.slice();
    for (let k = 0; k < array.length; k += 3) {
      const a = array[k], b = array[k + 1], c = array[k + 2];
      const share = max(blend[a], blend[b], blend[c]);
      weight[a] = max(weight[a], share);
      weight[b] = max(weight[b], share);
      weight[c] = max(weight[c], share);
    }
    if (!loose) clearScalp(mesh.geometry, toEar, skin, outer, reach, target, weight);
    let moved = false;
    for (let i = 0; i < position.count; i++) {
      if (!weight[i] || !target[i]) continue;
      p.fromBufferAttribute(position, i).applyMatrix4(toEar);
      p.x += weight[i] * target[i];
      p.applyMatrix4(fromEar).toArray(position.array, 3 * i);
      moved = true;
    }
    if (moved) {
      position.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
    }
  }
}

function device(id, implant) {
  return part(id, ['ear_l', 'ear_r'], context => {
    const { figure, side, color, options, finish } = context;
    const fine = tiers[figure.quality] ?? 1, count = n => max(6, 2 * round(n * fine / 2));
    const surface = options.finish ?? (implant ? 'matte' : 'metallic');
    if (!['matte', 'metallic'].includes(surface)) throw new RangeError('Expected matte or metallic finish for ' + id);
    const draw = (name, tint, shapes, ...look) => finish(name, tint, side < 0 ? shapes.map(mirrored) : shapes, ...look);
    const metal = surface === 'metallic';
    const housingColor = shade(color ?? (metal ? 'champagne' : 'graphite'));
    const coilColor = shade(options.coilColor ?? housingColor);
    const shell = (name, shapes) => draw(name, name === 'coil' ? coilColor : housingColor, shapes, metal ? .72 : .06, metal ? .33 : .63);
    const ear = measureEar(context), { top, back } = ear;
    const body = housing(ear, implant, count, fine > 1, figure.detail.textures, shell, draw);
    const hook = [body.centre(.89), v(6, top - 1, back + 4), v(6.6, top + 1.11, -12),
      v(6.6, top + 1.21, -5), v(6.1, top + .6, 1), v(5, top - 2.3, 4), v(5.35, top - 7, 6)];
    const contacts = [...hook, ...[.1, .25, .4, .55, .7, .85].map(body.centre)];
    let coil;
    if (implant) {
      coil = transmitter(ear, body, figure.recipe.hair, count, shell, draw);
    } else {
      const tip = receiver(context, count, draw);
      hook.push(v(4.4, top - 14, 7), v(2.5, 31, 6), v(1, 26, 3), tip);
      contacts.push(...hook.slice(-4));
    }
    const width = t => lerp(implant ? 1.48 : 1.36, implant ? 1.05 : .61, smoothstep(t, .02, .42));
    draw(implant ? 'hook' : 'tube', '#bfcdd2', pipe(hook, width, { steps: count(implant ? 30 : 48), sides: count(12) }),
      .04, .16, { transparent: true, opacity: implant ? .49 : .24, depthWrite: false });
    fitHair(context, ear, contacts, coil);
  }, { measure: skinOnly });
}

export const parts = {
  hearing_aid: device('hearing_aid', false),
  cochlear_implant: device('cochlear_implant', true),
};

function entry(id, label, family, shots) {
  return { id, label, group: 'audio', family, shot: shots[0], shots };
}
export const catalog = [
  entry('hearing_aid', 'Behind-the-ear hearing aid', 'female', [
    { at: 'ear_l', offset: [0, .033, -.012], az: 119, el: 14, height: .084, hair: 'bun' },
    { at: 'ear_l', offset: [0, .032, -.007], az: 74, el: 6, height: .086, hair: 'pixie',
      options: { finish: 'matte', color: 'chestnut' }, wear: ['glasses'] },
  ]),
  entry('cochlear_implant', 'Cochlear implant processor', 'male', [
    { at: 'ear_l', offset: [0, .047, -.024], az: 122, el: 9, height: .117, hair: 'textured_crop' },
    { at: 'ear_r', socket: 'ear_r', offset: [0, .046, -.024], az: -92, el: 8, height: .12, hair: 'short',
      options: { finish: 'metallic', color: 'honey', coilColor: 'espresso' }, wear: ['round_wire'] },
  ]),
];
