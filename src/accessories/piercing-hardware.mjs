// The metal and stones of piercings: rings, bars and studs. Everything is in
// millimetres of the frame of the piece.
import { BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute } from 'three';
import { smooth } from '../skin/chart.mjs';
import { ball, brilliant, place, turned } from './ears.mjs';
import { point, tau, tube } from './kit.mjs';
import { onRing, wireAlong, wireShape } from './ring-path.mjs';

/** Metals by name: [colour, roughness]. Body jewellery has a mirror polish, and so has a hex colour. */
export const METALS = Object.freeze({ gold: ['#e0b478', .08], silver: ['#dcdfe3', .06], titanium: ['#b9bcc1', .08], black: ['#23252a', .12] });
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const out = point(0, 0, 1), up = point(0, 1, 0);
// How deep a foot sits, so that no gap shows on a rounded place, and how much of the
// radius of a ball goes into soft skin.
const SUNK = .15, PRESSED = .12;
const hex = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
// How far the ends of a horseshoe stand from the bottom of its circle, in radians.
const GAP = .55;

const KINDS = {
  ring: { gauge: 1, ring: true }, clicker: { gauge: 1.2, ring: true }, horseshoe: { gauge: 1.2, ball: 3, ring: true },
  barbell: { gauge: 1.2, ball: 3 }, curved_barbell: { gauge: 1.2, ball: 3 }, stud: { gauge: .8, ball: 3 },
};
const NAMES = ['kind', 'gauge', 'diameter', 'length', 'ball', 'flat', 'metal', 'gem'];

/** The hardware with its defaults. Throws when a value makes no sense. */
export function readHardware(given) {
  const usual = Object.hasOwn(KINDS, given?.kind ?? '') && KINDS[given.kind];
  if (!usual) throw new RangeError('Expected hardware.kind from ' + Object.keys(KINDS).join(', '));
  for (const name of Object.keys(given)) if (!NAMES.includes(name)) throw new RangeError('Unknown hardware field ' + name);
  const { kind, gauge = usual.gauge, diameter = 'fit', length, flat = false, metal = 'titanium', gem = false } = given, [top, low = top] = [given.ball ?? usual.ball ?? 0].flat();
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
  return { kind, gauge, diameter, length, flat, gem, color, roughness, ring: !!usual.ring, balls: [top, low] };
}

// Darkens a shape towards its foot at `at`, where skin takes the light from it.
function shaded(shape, at, front, high) {
  const { position } = shape.attributes, color = new Float32Array(3 * position.count), p = point(0, 0, 0);
  for (let i = 0; i < position.count; i++) color.fill(.25 + .75 * smooth(-.1, high, p.fromBufferAttribute(position, i).sub(at).dot(front)), 3 * i, 3 * i + 3);
  shape.setAttribute('color', new Float32BufferAttribute(color, 3));
  return shape;
}

// The face of a clear stone. Its cut throws the light back in many small flat pieces, each
// from another direction, so each has its own lean and depth here. They go from dark to
// bright as the view turns. The girdle has radius 1 at height 0.
function clearStone() {
  const n = 16, rows = [[0, .34], [.3, .34], [.58, .34], [.82, .2], [1, .02], [1, -.05], [.1, -.6]], positions = [], normals = [], colors = [];
  const on = (row, k) => {
    const [r, h] = rows[row], angle = tau * (k + (row % 2) / 2) / n;
    return point(r * Math.cos(angle), r * Math.sin(angle), h);
  };
  const facet = (corners, row, k, half) => {
    // Eight dark arrows meet in the middle, with light between them.
    const arrow = (k + half) % 2, angle = tau * (k + .5) / n + (arrow ? 2.4 : 0) + .5 * row, lean = [.12, .5, .34, .62, .8, 1.3][row] * (half ? 1 : .55);
    const normal = point(Math.cos(angle) * Math.sin(lean), Math.sin(angle) * Math.sin(lean), Math.cos(lean)), tone = [[1, .1], [.05, .95], [.8, .16], [1, .3], [.6, .4], [.12, .06]][row][arrow];
    for (const p of corners) {
      positions.push(p.x, p.y, p.z);
      normals.push(normal.x, normal.y, normal.z);
      colors.push(tone, tone, tone);
    }
  };
  for (let row = 0; row + 1 < rows.length; row++) for (let k = 0; k < n; k++) {
    // Every second row is turned by half a facet.
    const [a, b, c, d] = [on(row, k), on(row, k + 1), on(row + 1, k), on(row + 1, k + 1)];
    if (row % 2) facet([a, d, b], row, k, 0), facet([a, c, d], row, k, 1);
    else {
      if (row) facet([a, c, b], row, k, 0);
      facet([b, c, d], row, k, 1);
    }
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
function head({ metal, stones, feet }, at, front, d, gem, pressed = PRESSED) {
  feet.push(d / 2);
  const r = d / 2, foot = at.clone().addScaledVector(front, -SUNK), above = Math.abs(front.y) > .9 ? out : up;
  if (!gem) return void metal.push(shaded(ball(at.clone().addScaledVector(front, r * (1 - pressed)), r, 48), at, front, .3 * r));
  const inner = r * .84, girdle = inner * .62 + .12, across = front.clone().cross(above).normalize(), other = front.clone().cross(across), claw = (angle, out, high) => foot.clone().addScaledVector(across, out * Math.cos(angle)).addScaledVector(other, out * Math.sin(angle)).addScaledVector(front, high);
  // The claws bend in over the edge of the stone.
  for (let k = 0; k < 4; k++) {
    const a = tau * (k + .5) / 4, tip = claw(a, inner * .8, girdle + inner * .23);
    metal.push(tube([claw(a, r * .98, girdle - .3 * r), claw(a, r * 1.02, girdle + .02), claw(a, r * .95, girdle + inner * .14), tip], r * .1), ball(tip, r * .115, 12));
  }
  metal.push(place(turned([[0, 0], [r * .78, 0], [r * .92, .06], [r, girdle - .1], [r, girdle + .06], [r * .95, girdle + .12], [r * .87, girdle + .1], [r * .84, girdle - .06], [r * .5, .1], [0, .1]], 40), foot, front, above));
  stones.push(place((isClear(gem) ? clearStone() : brilliant()).scale(inner, inner, inner), foot.clone().addScaledVector(front, girdle), front, above));
}

/** Where the balls of an open ring are. */
export const ringBalls = ({ kind, balls }, loop) => kind !== 'horseshoe' ? [] : [GAP, -GAP].map(angle => ({ at: onRing(loop, angle), radius: balls[0] / 2 }));

/**
 * The shapes of a piece as { metal, stones, feet }: `feet` are the radii of what lies on
 * each hole. `first` and `second` are the holes as { at, normal }, `towards` is the side
 * that a bend or a ring goes to. A ring brings its `loop` and the
 * `path` of its wire, and gives back that `wire`. In a navel the lower end in the `hollow`
 * { at, normal, under } and the bar goes there by way of `under`.
 */
export function shapesOf({ kind, gauge, balls: [top, low], length, flat, gem }, { first, second, towards, loop, path, hollow }) {
  const parts = { metal: [], stones: [], feet: [] }, { metal } = parts;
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
      const r = top / 2;
      parts.feet.push(r);
      metal.push(place(turned([[0, -SUNK], [r * .96, -SUNK], [r, 0], [r, .3], [r * .97, .4], [r * .9, .47], [r * .84, .47], [r * .8, .42], [r * .72, .5], [r * .55, .6], [r * .35, .68], [r * .15, .72], [0, .73]], 64), from, normal, Math.abs(normal.y) > .9 ? out : up));
    } else head(parts, from, normal, top, gem);
    const start = from.clone().addScaledVector(normal, .2), end = from.clone().addScaledVector(normal, -(length ?? 2));
    metal.push(tube([start, start.clone().lerp(end, .5), end], gauge / 2));
    return parts;
  }
  if (hollow) {
    // Down behind the upper rim and out again under it.
    const rear = hollow.at.clone().addScaledVector(hollow.normal, .3);
    metal.push(tube([from.clone().addScaledVector(normal, .3), from.clone().addScaledVector(normal, -2.2), hollow.under, rear.clone().addScaledVector(hollow.normal, -1.6), rear], gauge / 2));
    // The soft skin over the rim takes in more of the ball.
    head(parts, from, normal, top, false, .35);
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
