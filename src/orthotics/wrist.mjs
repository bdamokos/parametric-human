// A wrist splint: a padded sleeve with a stay in the palm, an opening for the
// thumb and straps over the back.
import { Matrix4 } from 'three';
import { wristCarrier } from '../shared/forearm-twist.mjs';
import { lerp, smooth, tau, vec } from './field.mjs';
import { fabrics } from './fabrics.mjs';
import { covering, createPress, gathers, over, ring, strap, wrapAngle } from './laying.mjs';
import { Limb, columns, ridge, step } from './limb.mjs';
import { colour, orthosis } from './part.mjs';
import { loop } from './solids.mjs';
import { Work } from './work.mjs';

const { abs, max, min, PI, sqrt, sin, cos } = Math;

function* splint({ figure, options, own, addMesh, socket }) {
  const side = socket.at(-1), { over: outside = null } = options, work = new Work(figure, 'wrist_splint', { own, addMesh, socket }), name = joint => joint + '_' + side;
  if (outside !== null && typeof outside !== 'boolean') throw new TypeError('Expected over as true or false');
  work.finish('sleeve', { color: colour(options.color, '#353b44'), roughness: .93, tile: .011, kind: 'fabric', bumpMap: fabrics.mesh(), bumpScale: .7 });
  work.finish('binding', { color: colour(options.trim, '#15171a'), roughness: .85, tile: .01, kind: 'fabric', bumpMap: fabrics.webbing(), bumpScale: .5 });
  work.finish('strap', { color: '#1b1d20', roughness: .93, tile: .016, kind: 'fabric', bumpMap: fabrics.loops(), bumpScale: .6 });
  work.finish('plastic', { color: '#101113', roughness: .42 });
  figure.root.updateMatrixWorld(true);
  const at = joint => vec().setFromMatrixPosition(figure.bones[name(joint)].matrixWorld), hand = at('hand'), knuckle = at('middle_01');
  const palm = at('index_01').sub(hand).cross(at('pinky_01').sub(hand)).normalize();
  if (palm.dot(at('thumb_02').sub(hand)) < 0) palm.negate();
  const thumb = /^thumb/, size = hand.distanceTo(at('lowerarm')) / .26, reach = hand.distanceTo(knuckle);
  const make = on => new Limb(figure, {
    joints: ['lowerarm', 'hand', 'middle_01'].map(name), tip: knuckle.clone().sub(hand).setLength(.05), from: -.25 * size, to: reach + .02, reach: [.035, .015], front: palm, radius: .24,
    turns: [{ bone: wristCarrier(figure.bones, side) }, { bone: name('hand'), from: -.17 * size, to: -.02 }], on,
  });
  const limb = make(joint => /^(lowerarm|upperarm|hand|index_metacarpal|middle_metacarpal|ring_metacarpal|pinky_metacarpal)/.test(joint) && joint.endsWith(name('')));
  yield;
  const digit = make(joint => thumb.test(joint) && joint.endsWith(name('')));
  yield;
  const upper = work.sheet('sleeve', 80, 40, { thick: .0028, round: true, size: [.2, .2] }), lower = work.sheet('sleeve', 80, 12, { thick: .0028, round: true, size: [.2, .05] });
  const edges = [0, 1].map(() => work.sheet('binding', 80, 3, { thick: .0036, round: true, size: [.2, .008] })), eye = work.cord('binding', 73, { radius: .0021, flat: .8, sides: 8 });
  const stay = work.sheet('sleeve', 12, 40, { thick: .002, size: [.03, .19] }), seams = [0, 1].map(() => work.sheet('binding', 2, 40, { thick: .0008, size: [.003, .19] }));
  const straps = [0, 1, 2, 3].map(() => ({ band: work.sheet('strap', 80, 6, { thick: .0015, round: true, size: [.2, .026] }), tab: work.sheet('strap', 30, 6, { thick: .0015, size: [.09, .024] }),
    patch: work.sheet('binding', 8, 4, { thick: .0008, size: [.018, .02] }), loop: work.solid('plastic', loop(.0155, .0045, .0014)) }));
  const { press, lift: release } = createPress(figure);
  return () => {
    release();
    limb.pose();
    digit.pose();
    const { number, field } = limb, skin = s => [number[wristCarrier(figure.bones, side)], number[name('hand')], smooth(s, -.035, .02)];
    const bare = limb.draw(['skin']), cloth = ['top', 'outerwear'], far = limb.draw(cloth);
    let slack = 0, cells = 0;
    for (let v = Math.ceil(limb.row(-.17 * size)); v < limb.row(-.04); v++) for (let u = 0; u < field.columns; u++) if (far[v * columns + u]) { slack += far[v * columns + u] - bare[v * columns + u]; cells++; }
    const onTop = outside ?? (cells > 0 && slack / cells < .009);
    if (onTop) press(limb, bare, cloth, gathers(-.165 * size, reach, .07 * size));
    const body = onTop ? limb.draw(['skin', ...cloth]) : bare;
    const { hidden, clear, hide } = covering(limb, body, onTop ? [] : [{ kinds: cloth, depth: .012 }]);
    // The ball of the thumb lifts the cloth a little. Where the thumb leaves it, the cloth is open.
    const own = digit.draw(['skin']), plain = limb.wrap(body, { passes: 12, gap: .0010 }), full = new Float32Array(plain), rise = .007;
    for (let k = 0; k < full.length; k++) full[k] = max(full[k], min(own[k], plain[k] + rise));
    const base = clear(limb.wrap(full, { passes: 5, gap: .0005 }), .005), lift = .0032;
    let x = 0, y = 0, sum = 0, first = Infinity, last = -Infinity;
    for (let v = 0; v < field.rows; v++) for (let u = 0; u < columns; u++) if (own[v * columns + u] > base[v * columns + u] + lift - .0015) {
      const angle = u / columns * tau, r = base[v * columns + u];
      x += r * sin(angle); y += r * cos(angle); sum++;
      first = min(first, v); last = max(last, v);
    }
    const middle = sum ? Math.atan2(x, y) : 0;
    let wide = .3;
    for (let v = first; v <= last; v++) for (let u = 0; u < columns; u++) if (own[v * columns + u] > base[v * columns + u] + lift - .0015) wide = max(wide, abs(wrapAngle(u / columns * tau - middle)));
    wide = min(1.25, wide * 1.12 + .06);
    const long = sum ? (last - first) * step : .02, centre = sum ? limb.from + (first + last) / 2 * step : .03, tall = long / 2 * 1.12 + .003;
    const top = -.17 * size, foot = reach - .006, open = angle => { const a = wrapAngle(angle - middle) / wide; return abs(a) < 1 ? tall * sqrt(1 - a * a) : 0; }, middleOf = min(centre, foot - tall - .012);
    const turn = s => -PI + tau * s, before = angle => middleOf - open(angle), after = angle => middleOf + open(angle);
    // The palm side ends lower than the back, along the crease of the fingers.
    const end = angle => foot - .010 * smooth(cos(angle), -.2, 1);
    upper.lay(ring(limb, base, lift, top, before), (s, t) => skin(lerp(top, before(turn(s)), t)));
    lower.lay(ring(limb, base, lift, after, end), (s, t) => skin(lerp(after(turn(s)), end(turn(s)), t)));
    hide(upper, turn, (s, t) => lerp(top, before(turn(s)), t));
    edges.forEach((edge, i) => {
      edge.lay(i ? ring(limb, base, lift + .0004, angle => end(angle) - .0065, angle => end(angle) + .001) : ring(limb, base, lift + .0004, top - .001, top + .007), () => skin(i ? foot : top));
      hide(edge, turn, s => (i ? end(turn(s)) : top));
    });
    const eyeAt = t => [middle + wide * sin(tau * t), middleOf - tall * cos(tau * t)];
    const points = Array.from({ length: 73 }, (_, i) => { const [angle, s] = eyeAt(i / 72); return limb.place(angle, s, limb.read(base, angle, s) + lift - .0012, vec()); });
    const ways = points.map((_, i) => { const [angle, s] = eyeAt(i / 72); return limb.place(angle, s, 1, vec()).sub(limb.place(angle, s, 0, vec())); });
    eye.lay(points, t => skin(eyeAt(t)[1]), i => ways[i]);
    // The pocket of the stay, from the forearm into the palm on the side away from the thumb.
    const way = Math.sign(middle) || 1, lean = s => -way * .12 * smooth(s, -.02, .04), head = -.155 * size, tail = foot - .022, half = .0135;
    const stayAt = (s, t) => { const down = lerp(head, tail, t), e = min(t, 1 - t) * (tail - head) / half, w = half * (e < 1 ? sqrt(max(.03, 1 - (1 - e) ** 2)) : 1); return [lean(down) + (2 * s - 1) * w / limb.read(base, lean(down), down), down]; };
    stay.lay((s, t, p) => { const [angle, down] = stayAt(s, t); limb.place(angle, down, limb.read(base, angle, down) + lift + .0004 + .0016 * sqrt(max(0, 1 - (2 * s - 1) ** 4)), p); }, (s, t) => skin(lerp(head, tail, t)));
    hide(stay, () => 0, (s, t) => lerp(head, tail, t));
    seams.forEach((seam, i) => {
      const edge = (s, t) => { const [angle, down] = stayAt(i, t); return [angle + (s - .5) * .0026 / .028, down]; };
      seam.lay((s, t, p) => { const [angle, down] = edge(s, t); limb.place(angle, down, limb.read(base, angle, down) + lift + .0009, p); }, (s, t) => skin(lerp(head, tail, t)));
      hide(seam, () => 0, (s, t) => lerp(head, tail, t));
    });
    const laid = over(limb, base, (angle, s) => lift + .0022 * ridge(wrapAngle(angle - lean(s)) * .028, half, .004) * (s > head && s < tail ? 1 : 0), 3);
    straps.forEach(({ band, tab, patch, loop: buckle }, i) => {
      const at = [-.140 * size, -.092 * size, -.044 * size, min(foot - .017, middleOf + tall + .0105)][i], width = i === 3 ? min(.02, 2 * (foot - .009 - at)) : .025, back = PI, to = i % 2 ? 1 : -1;
      band.lay(ring(limb, laid, .0017, at - width / 2, at + width / 2, .0015), () => skin(at));
      hide(band, turn, () => at);
      const span = [back + min(to * .75, -to * .95), back + max(to * .75, -to * .95)];
      tab.lay(strap(limb, laid, .0033, span, at, width - .002, { thick: .0015, end: to }), () => skin(at));
      hide(tab, s => lerp(...span, s), () => at);
      const mark = [back + min(to * .3, to * .62), back + max(to * .3, to * .62)];
      patch.lay(strap(limb, laid, .0039, mark, at, width - .009, { thick: .0008 }), () => skin(at));
      hide(patch, s => lerp(...mark, s), () => at);
      buckle.lay(limb.stand(laid, back - to * .97, at, .0032).multiply(new Matrix4().makeScale(1, width / .031, 1)), skin(at));
      buckle.shown = hidden(back - to * .97, at) ? [] : null;
    });
    work.finishUp();
  };
}

export const wristParts = { wrist_splint: orthosis(splint, ['trim', 'over'], ['wrist_l', 'wrist_r']) };
