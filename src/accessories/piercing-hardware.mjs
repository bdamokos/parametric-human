// The metal and stones of piercings: rings, bars and studs. Everything is in
// millimetres of the frame of the piece.
import { BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute } from 'three';
import { smooth } from '../skin/chart.mjs';
import { ball, brilliant, framed, place, turned } from './ears.mjs';
import { point, tau, tube } from './kit.mjs';
import { onRing, wireAlong, wireShape } from './ring-path.mjs';

/** Metals by name: [colour, roughness]. Body jewellery has a mirror polish, and so has a hex colour. */
export const METALS = Object.freeze({ gold: ['#e0b478', .08], silver: ['#dcdfe3', .06], titanium: ['#b9bcc1', .08], black: ['#23252a', .12] });
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const out = point(0, 0, 1), up = point(0, 1, 0);
// How deep a foot sits, so that no gap shows on a rounded place, and how much of the
// radius of a ball goes into soft skin.
const SUNK = .15, PRESSED = .3;
const hex = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
// How far the ends of a horseshoe stand from the bottom of its circle, in radians.
const GAP = .55;

const KINDS = {
  ring: { gauge: 1, ring: true }, clicker: { gauge: 1.2, ring: true }, horseshoe: { gauge: 1.2, ball: 3, ring: true },
  barbell: { gauge: 1.2, ball: 3 }, curved_barbell: { gauge: 1.2, ball: 3 }, stud: { gauge: .8, ball: 3 },
};
const NAMES = ['kind', 'gauge', 'diameter', 'length', 'ball', 'flat', 'back', 'metal', 'gem'];

/** The hardware with its defaults. Throws when a value makes no sense. */
export function readHardware(given) {
  const usual = Object.hasOwn(KINDS, given?.kind ?? '') && KINDS[given.kind];
  if (!usual) throw new RangeError('Expected hardware.kind from ' + Object.keys(KINDS).join(', '));
  for (const name of Object.keys(given)) if (!NAMES.includes(name)) throw new RangeError('Unknown hardware field ' + name);
  const { kind, gauge = usual.gauge, diameter = 'fit', length, flat = false, back = false, metal = 'titanium', gem = false } = given, [top, low = top] = [given.ball ?? usual.ball ?? 0].flat();
  const within = (name, value, from, to) => {
    if (!(value >= from && value <= to)) throw new RangeError('Expected hardware.' + name + ' from ' + from + ' to ' + to + ' millimetres');
  };
  within('gauge', gauge, .5, 3);
  if (diameter !== 'fit') for (const value of [diameter].flat()) within('diameter', value, 4, 30);
  if (length !== undefined) within('length', length, 1, 40);
  if (usual.ball) for (const value of [top, low]) within('ball', value, 1, 10);
  if (gem && !hex(gem)) throw new RangeError('Expected the gem as #rrggbb, or false for plain metal');
  if (!Object.hasOwn(METALS, metal) && !hex(metal)) throw new RangeError('Expected a metal from ' + Object.keys(METALS).join(', ') + ' or #rrggbb');
  const [color, roughness] = Object.hasOwn(METALS, metal) ? METALS[metal] : [metal, .08];
  return { kind, gauge, diameter, length, flat, back, gem, color, roughness, ring: !!usual.ring, balls: [top, low] };
}

// Darkens a shape towards its foot at `at`, where skin takes the light from it.
function shaded(shape, at, front, high) {
  const { position } = shape.attributes, color = new Float32Array(3 * position.count), p = point(0, 0, 0);
  for (let i = 0; i < position.count; i++) color.fill(.25 + .75 * smooth(-.1, high, p.fromBufferAttribute(position, i).sub(at).dot(front)), 3 * i, 3 * i + 3);
  shape.setAttribute('color', new Float32BufferAttribute(color, 3));
  return shape;
}
// A polished ball shows the `skin` that it lies on in the half towards it, darker near the foot. Below
// it is more skin, on the side of `down`.
function mirrored(shape, at, front, r, { color: skin, down }) {
  const { position, normal } = shape.attributes, color = new Float32Array(3 * position.count), p = point(0, 0, 0), n = point(0, 0, 0);
  for (let i = 0; i < position.count; i++) {
    const low = Math.max(smooth(.95, .5, n.fromBufferAttribute(normal, i).dot(front)), .85 * smooth(0, .6, n.dot(down))), dim = 1 - .55 * smooth(.9 * r, .1 * r, p.fromBufferAttribute(position, i).sub(at).dot(front));
    for (let c = 0; c < 3; c++) color[3 * i + c] = dim * (1 + low * (skin[c] - 1));
  }
  shape.setAttribute('color', new Float32BufferAttribute(color, 3));
  return shape;
}

// A clear stone in the round brilliant cut: a flat table, eight kites round it, and small
// facets between them down to the girdle, which has radius 1 at height 0. Nearly all of them
// send light back. Through the table shows the lower half, in soft pieces that lean a little.
// A tone above 1 is light that comes back through the stone. The few dark glints follow no order, as in a real stone.
function clearStone() {
  const at = (r, k, h) => point(r * Math.cos(tau * k / 8), r * Math.sin(tau * k / 8), h), positions = [], normals = [], colors = [], a = point(0, 0, 0), b = point(0, 0, 0);
  const facet = (tone, corners, lean) => {
    const n = lean ?? a.subVectors(corners[1], corners[0]).cross(b.subVectors(corners[2], corners[0])).normalize().clone();
    for (let i = 2; i < corners.length; i++) for (const p of [corners[0], corners[i - 1], corners[i]]) {
      positions.push(p.x, p.y, p.z);
      normals.push(n.x, n.y, n.z);
      colors.push(tone, tone, tone * 1.01);
    }
  };
  const table = k => at(.55, k, .34), star = k => at(.77, k + .5, .22), girdle = k => at(1, k, .03), inner = k => at(.3, k + .5, .34), top = point(0, 0, .34);
  const kites = [1.25, 1, 1.6, .9, 1.3, 1.05, .8, 1.4], stars = [1.1, .85, 1.7, .2, 1, 1.3, .9, 1.15], halves = [1, 1.4, .8, 1.1, .15, 1.2, .9, 1.7, .85, 1.1, 1.3, .3, 1, .85, 1.5, 1], under = [1.3, 1, 1.5, .85, 1.1, .4, 1.9, .95], rays = [1.4, 1, .85, 1.2, .3, 1, 1.6, .9, 1.1, .8, 1.3, 1, .9, 1.8, 1.1, .85];
  const soft = (k, by) => point(by * Math.cos(tau * k / 8), by * Math.sin(tau * k / 8), 1).normalize();
  for (let k = 0; k < 8; k++) {
    facet(kites[k], [table(k), star(k - 1), girdle(k), star(k)]);
    facet(stars[k], [table(k), star(k), table(k + 1)]);
    facet(halves[2 * k], [star(k), girdle(k), at(1, k + .5, .03)]);
    facet(halves[2 * k + 1], [star(k), at(1, k + .5, .03), girdle(k + 1)]);
    facet(under[k], [top, inner(k - 1), inner(k)], soft(k + 4, .06 + .05 * (k % 3)));
    facet(rays[2 * k], [inner(k - 1), table(k), inner(k)], soft(k, .05 + .07 * (k * 5 % 3)));
    facet(rays[2 * k + 1], [inner(k), table(k), table(k + 1)], soft(k + .5, .16));
    facet(.6, [girdle(k), at(1, k, -.05), at(1, k + .5, -.05), at(1, k + .5, .03)]);
    facet(.6, [at(1, k + .5, .03), at(1, k + .5, -.05), at(1, k + 1, -.05), girdle(k + 1)]);
  }
  const shape = new BufferGeometry().setIndex(range(positions.length / 3, i => i));
  for (const [name, values] of Object.entries({ position: positions, normal: normals, color: colors })) shape.setAttribute(name, new Float32BufferAttribute(values, 3));
  return shape;
}
/** Whether a stone has no colour of its own. */
export const isClear = gem => {
  const { s, l } = new Color(gem).getHSL({});
  return l > .8 || (l > .6 && s < .15);
};

// A stone in a low bezel with four claws, or a ball, with its foot at `at`,
// facing `front`. A ball goes into the skin by `pressed` of its radius.
function head({ metal, stones, feet, skin, clear }, at, front, d, gem, pressed = PRESSED) {
  feet.push(d / 2);
  const r = d / 2, foot = at.clone().addScaledVector(front, -SUNK), above = Math.abs(front.y) > .9 ? out : up;
  if (!gem) return void metal.push(mirrored(ball(at.clone().addScaledVector(front, r * (1 - pressed)), r, 48), at, front, r, skin));
  const inner = r * .84, girdle = inner * .62 + .12, across = front.clone().cross(above).normalize(), other = front.clone().cross(across), claw = (angle, out, high) => foot.clone().addScaledVector(across, out * Math.cos(angle)).addScaledVector(other, out * Math.sin(angle)).addScaledVector(front, high);
  // The claws bend in over the edge of the stone.
  for (let k = 0; k < 4; k++) {
    const a = tau * (k + .5) / 4, tip = claw(a, inner * .8, girdle + inner * .23);
    metal.push(tube([claw(a, r * .98, girdle - .3 * r), claw(a, r * 1.02, girdle + .02), claw(a, r * .95, girdle + inner * .14), tip], r * .1), ball(tip, r * .115, 12));
  }
  metal.push(place(turned([[0, 0], [r * .78, 0], [r * .92, .06], [r, girdle - .1], [r, girdle + .06], [r * .95, girdle + .12], [r * .87, girdle + .1], [r * .84, girdle - .06], [r * .5, .1], [0, .1]], 40), foot, front, above));
  const middle = foot.clone().addScaledVector(front, girdle);
  stones.push(place((isClear(gem) ? clearStone() : brilliant()).scale(inner, inner, inner), middle, front, above));
  clear.push(framed(middle, front, above).scale(point(inner, inner, inner)));
}

/** Where the balls of an open ring are. */
export const ringBalls = ({ kind, balls }, loop) => kind !== 'horseshoe' ? [] : [GAP, -GAP].map(angle => ({ at: onRing(loop, angle), radius: balls[0] / 2 }));

/**
 * The shapes of a piece as { metal, stones, feet, clear }: `feet` are the radii of what lies
 * on each hole and `clear` the frames of the stones. `skin` is { color, down }: its linear colour, and the way down. `first` and `second` are the holes as { at, normal }, `towards` is the side
 * that a bend or a ring goes to. A ring brings its `loop` and the
 * `path` of its wire, and gives back that `wire`. In a navel the lower end in the `hollow`
 * { at, normal, under } and the bar goes there by way of `under`.
 */
export function shapesOf({ kind, gauge, balls: [top, low], length, flat, back, gem }, { first, second, towards, loop, path, hollow, skin }) {
  const parts = { metal: [], stones: [], feet: [], clear: [], skin }, { metal } = parts;
  if (loop) {
    const { points, holes, count } = path;
    if (kind === 'horseshoe') {
      // Two arms, each from its ball into the flesh.
      const free = points.filter(p => p.clone().sub(loop.centre).normalize().dot(loop.way) < Math.cos(GAP) - 1e-6), cut = free.findIndex((p, i) => i && p.distanceTo(free[i - 1]) > 1.2);
      const ends = ringBalls({ kind, balls: [top] }, loop), arms = cut < 0 ? [free] : [[...free.slice(0, cut), ends[0].at], [ends[1].at, ...free.slice(cut)]];
      for (const arm of arms) metal.push(wireShape(wireAlong(arm, gauge, holes.filter(({ at }) => arm.some(p => p.distanceTo(at) < 1)))));
      metal.push(...ends.map(({ at, radius }) => ball(at, radius, 48)));
    } else {
      parts.wire = wireAlong(points, gauge, holes, count);
      metal.push(wireShape(parts.wire));
    }
    // The joint of a clicker shows as a narrow sleeve on the wire beside its lowest point. On a lip it is out of sight.
    if (kind === 'clicker' && !count) metal.push(place(new CylinderGeometry(gauge * .57, gauge * .57, gauge * .45, 24), onRing(loop, .9), loop.across, onRing(loop, 1).sub(onRing(loop, .8)).normalize()));
    return parts;
  }
  const from = first.at, normal = first.normal;
  if (kind === 'stud') {
    if (flat && !gem) {
      // High enough to stay clear of the skin where that is hollow, as in the bowl of the ear.
      const r = top / 2;
      parts.feet.push(r);
      metal.push(place(turned([[0, -SUNK], [r * .96, -SUNK], [r, 0], [r, .6], [r * .97, .7], [r * .9, .77], [r * .84, .77], [r * .8, .72], [r * .72, .8], [r * .55, .9], [r * .35, .98], [r * .15, 1.02], [0, 1.03]], 64), from, normal, Math.abs(normal.y) > .9 ? out : up));
    } else head(parts, from, normal, top, gem);
    const start = from.clone().addScaledVector(normal, .2), end = back ? second.at.clone().addScaledVector(second.normal, .2) : from.clone().addScaledVector(normal, -(length ?? 2));
    // The flat disc that holds it from behind.
    if (back) metal.push(shaded(place(turned([[0, -SUNK], [1.4, -SUNK], [1.5, 0], [1.5, .3], [1.4, .42], [1.2, .5], [.7, .56], [0, .58]], 48), second.at, second.normal, Math.abs(second.normal.y) > .9 ? out : up), second.at, second.normal, .4));
    metal.push(tube([start, start.clone().lerp(end, .5), end], gauge / 2));
    return parts;
  }
  if (hollow) {
    // Down behind the upper rim and out again under it.
    const rear = hollow.at.clone().addScaledVector(hollow.normal, .3);
    metal.push(tube([from.clone().addScaledVector(normal, .3), from.clone().addScaledVector(normal, -2.2), hollow.under, rear.clone().addScaledVector(hollow.normal, -1.6), rear], gauge / 2));
    // The soft skin over the rim takes in more of the ball.
    head(parts, from, normal, top, false, .45);
    head(parts, hollow.at, hollow.normal, low, gem);
    return parts;
  }
  const middle = from.clone().lerp(second.at, .5), long = length ? length / (from.distanceTo(second.at) + .001) : 1, [p, q] = [from, second.at].map(at => at.clone().sub(middle).multiplyScalar(long).add(middle));
  if (kind === 'barbell') {
    const axis = p.clone().sub(q).normalize();
    metal.push(tube([p, middle, q], gauge / 2));
    head(parts, p, axis, top, false);
    head(parts, q, axis.clone().negate(), low, gem);
    return parts;
  }
  const mid = p.clone().lerp(q, .5).addScaledVector(towards, -gauge * 1.6);
  metal.push(tube([p.clone().addScaledVector(normal, .3), p.clone().lerp(mid, .55).addScaledVector(towards, -.7), mid, q.clone().lerp(mid, .55).addScaledVector(towards, -.7), q.clone().addScaledVector(second.normal, .3)], gauge / 2));
  head(parts, p, normal, top, false);
  head(parts, q, second.normal, low, gem);
  return parts;
}
