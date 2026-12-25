// The metal and stones of piercings: rings, bars and studs. Everything is in
// millimetres of the frame of the piece.
import { CylinderGeometry, Matrix4, TorusGeometry } from 'three';
import { ball, brilliant, place, turned } from './ears.mjs';
import { point, tau, tube } from './kit.mjs';

/** Metals by name: [colour, roughness]. A hex colour is polished. */
export const METALS = Object.freeze({ gold: ['#e0b478', .2], silver: ['#d3d6da', .17], titanium: ['#a9adb2', .3], black: ['#23252a', .32] });
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const out = point(0, 0, 1), up = point(0, 1, 0);
// How deep a foot sits, so that no gap shows on a rounded place.
const SUNK = .15;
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
  const [color, roughness] = Object.hasOwn(METALS, metal) ? METALS[metal] : [metal, .2];
  return { kind, gauge, diameter, length, flat, gem, color, roughness, ring: !!usual.ring, balls: [top, low] };
}

// A stone in a low bezel with four claws, or a ball on its collar, with its foot at
// `at`, facing `front`.
function head({ metal, stones, feet }, at, front, d, gem) {
  feet.push(d / 2);
  const r = d / 2, foot = at.clone().addScaledVector(front, -SUNK), above = Math.abs(front.y) > .9 ? out : up;
  if (!gem) {
    const neck = place(turned([[0, 0], [r * .62, 0], [r * .66, .06], [r * .66, .3], [r * .5, .42], [0, .42]], 32), foot, front, above);
    return void metal.push(neck, ball(at.clone().addScaledVector(front, r + .12), r, 36));
  }
  const inner = r * .84, girdle = inner * .62 + .12, across = front.clone().cross(above).normalize(), other = front.clone().cross(across), claw = (angle, out, high) => foot.clone().addScaledVector(across, out * Math.cos(angle)).addScaledVector(other, out * Math.sin(angle)).addScaledVector(front, high);
  // The claws bend in over the edge of the stone.
  for (let k = 0; k < 4; k++) {
    const a = tau * (k + .5) / 4, tip = claw(a, inner * .8, girdle + inner * .23);
    metal.push(tube([claw(a, r * .98, girdle - .3 * r), claw(a, r * 1.02, girdle + .02), claw(a, r * .95, girdle + inner * .14), tip], r * .1), ball(tip, r * .115, 12));
  }
  metal.push(place(turned([[0, 0], [r * .78, 0], [r * .92, .06], [r, girdle - .1], [r, girdle + .06], [r * .95, girdle + .12], [r * .87, girdle + .1], [r * .84, girdle - .06], [r * .5, .1], [0, .1]], 40), foot, front, above));
  stones.push(place(brilliant().scale(inner, inner, inner), foot.clone().addScaledVector(front, girdle), front, above));
}

/** The circle of a ring through two holes, with its centre on the side of `towards`. */
export function circle(first, second, towards, radius) {
  const chord = second.clone().sub(first), half = Math.min(chord.length() / 2, radius * .97), pivot = first.clone().addScaledVector(chord.normalize(), half);
  const way = towards.clone().addScaledVector(chord, -towards.dot(chord)).normalize();
  return { pivot, centre: pivot.clone().addScaledVector(way, Math.sqrt(radius * radius - half * half)), across: chord.clone().cross(way).normalize(), way, radius };
}
/** Where the balls of an open ring are. */
export const ringBalls = ({ kind, balls }, loop) => kind !== 'horseshoe' ? [] : [GAP, -GAP].map(angle => ({ at: onCircle(loop, angle), radius: balls[0] / 2 }));
const onCircle = ({ centre, across, way, radius }, angle) => across.clone().cross(way).multiplyScalar(radius * Math.sin(angle)).addScaledVector(way, radius * Math.cos(angle)).add(centre);

/**
 * The shapes of a piece as { metal, stones, feet }: `feet` are the radii of what lies on
 * each hole. `first` and `second` are the holes as { at, normal }, `towards` is the side
 * that a bend or a ring goes to. A ring brings its `loop`. In a navel the lower end
 * rests in the `hollow` { at, normal, under } and the bar goes there by way of `under`.
 */
export function shapesOf({ kind, gauge, balls: [top, low], length, flat, gem }, { first, second, towards, loop, hollow }) {
  const parts = { metal: [], stones: [], feet: [] }, { metal } = parts;
  if (loop) {
    if (kind === 'horseshoe') metal.push(tube(range(33, i => onCircle(loop, GAP + (tau - 2 * GAP) * i / 32)), gauge / 2), ...ringBalls({ kind, balls: [top] }, loop).map(({ at, radius }) => ball(at, radius, 36)));
    else metal.push(new TorusGeometry(loop.radius, gauge / 2, 14, 72).applyMatrix4(new Matrix4().makeBasis(loop.across.clone().cross(loop.way), loop.way, loop.across).setPosition(loop.centre)));
    // The joint of a clicker shows as a narrow sleeve on the wire beside its lowest point.
    if (kind === 'clicker') metal.push(place(new CylinderGeometry(gauge * .57, gauge * .57, gauge * .45, 24), onCircle(loop, .9), loop.across, onCircle(loop, 1).sub(onCircle(loop, .8)).normalize()));
    return parts;
  }
  const from = first.at, normal = first.normal;
  if (kind === 'stud') {
    if (flat && !gem) {
      const r = top / 2;
      parts.feet.push(r);
      metal.push(place(turned([[0, -SUNK], [r * .96, -SUNK], [r, 0], [r, .35], [r * .94, .5], [r * .8, .58], [0, .64]], 48), from, normal, Math.abs(normal.y) > .9 ? out : up));
    } else head(parts, from, normal, top, gem);
    const start = from.clone().addScaledVector(normal, .2), end = from.clone().addScaledVector(normal, -(length ?? 2));
    metal.push(tube([start, start.clone().lerp(end, .5), end], gauge / 2));
    return parts;
  }
  if (hollow) {
    // Down behind the upper rim and out again under it.
    const rear = hollow.at.clone().addScaledVector(hollow.normal, .3);
    metal.push(tube([from.clone().addScaledVector(normal, .3), from.clone().addScaledVector(normal, -2.2), hollow.under, rear.clone().addScaledVector(hollow.normal, -1.6), rear], gauge / 2));
    head(parts, from, normal, top, false);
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
