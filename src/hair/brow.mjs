// The front hairline of hair that falls to both sides of a parting: fine hairs
// that root in the scalp itself, thicker the further in, and sweep off the
// forehead into the lengths on their side.
import { MathUtils } from 'three';
import { generator } from '../strands.mjs';
import { v } from './kit.mjs';
import { measureSkin } from './short.mjs';

const { sin, cos, abs, sqrt, PI } = Math, { lerp, smoothstep } = MathUtils;

// `part` is the angle at which the parting meets the forehead. On a side with
// `tuck` the hairline runs open from the brow to the ear, over which its hairs
// comb back.
export function* brow({ cards }, figure, fit, low, { part = 0, seed = 1, tuck = 0 }) {
  if (!cards) return;
  const { at, inside, outline, ear } = yield* measureSkin(figure, fit), random = generator(seed), first = cards.positions.length / 3, count = (low ? 36 : cards.studio ? 420 : 240) * (tuck ? 1.8 : 1), { colors } = cards;
  for (let i = 0; i < count; i++) {
    if (!(i % 32)) yield;
    const u = (i + random()) / count, a = tuck ? tuck * lerp(.12, ear.front + .1, u) : lerp(-1.08, 1.08, u), side = tuck || (a + .06 * (random() - .5) < part ? -1 : 1), y = outline(a) - .014 + (tuck ? .26 : .2) * random() ** (tuck ? 1.2 : 1.5);
    const pick = random(), long = random(), rise = random(), slope = random(), wave = 2 * PI * random(), wide = random();
    const root = v(sqrt(1 - y * y) * sin(a), y, sqrt(1 - y * y) * cos(a)), rim = inside(root);
    if (pick > .3 + .7 * smoothstep(rim, -.012, .06)) continue;
    // None at the foot of the ear, whose bulge a hair would cut across.
    if (tuck && abs(a) > ear.front - .14 && y < ear.upper + .09) continue;
    const turn = side * (tuck ? 1.75 + .4 * slope : Math.max(.75, abs(a) + .3) + .35 * slope), level = tuck ? ear.upper + .08 + .5 * Math.max(0, y - ear.upper - .1) : .05;
    const end = v(sin(turn), level + .25 * slope, cos(turn)).normalize();
    const reach = lerp(.2, .62, long) * lerp(.55, 1, smoothstep(rim, 0, .1)), arch = tuck ? .05 * rise * (1 - smoothstep(abs(a), .9, 1.3)) : (.1 + .06 * rise) * (1 - .8 * smoothstep(abs(a), .5, 1)), half = (low ? 3.4 : cards.studio ? .9 : 1.3) * (.65 + .7 * wide), start = colors.length;
    // On the open side the edge is all hairs of one direction: fine single ones, spread from the root on.
    const open = tuck && !low ? 1 - smoothstep(rim, .04, .12) : 0;
    cards.ribbon(low ? 4 : 7, rim < .03 || open > .3 ? 3 : rim < .08 ? 2 + i % 2 : 1 + i % 3 % 2, t => {
      const f = reach * t, d = root.clone().lerp(end, f);
      d.y += arch * sin(PI * f) + .006 * sin(wave + 4 * t) * t;
      const way = end.clone().sub(root).setY(end.y - root.y + PI * arch * cos(PI * f)), across = d.normalize().clone().cross(way).normalize();
      // They come up from the skin into the lengths that cover their ends.
      const p = at(d, low ? 2.5 : lerp(.9, 1.7, open)).lerp(fit.offset(d, 3.6 + 1.6 * rise), smoothstep(inside(d) + .25 * t, .06, .32));
      // Above the ears the head can stand out further than the lengths do.
      const skin = at(d, 1.7), short = skin.distanceTo(fit.centre) - p.distanceTo(fit.centre);
      if (tuck && short > 0 && short < 6) p.copy(skin);
      return u => p.clone().addScaledVector(across, u * half * lerp(.4 + .6 * smoothstep(t, 0, .2), 1.5, open) * (1 - .6 * smoothstep(t, .6, 1)));
    }, -1, () => 0, random);
    for (let c = 2 * start / 3 + 1; open && c < cards.uv.length; c += 2) cards.uv[c] = lerp(.45 * open, 1, cards.uv[c]);
    // A dark root on bare skin would read as a tick.
    let mean = 0;
    for (let c = start; c < colors.length; c++) mean += colors[c] / (colors.length - start);
    for (let c = start; c < colors.length; c++) colors[c] = lerp(colors[c], mean, .6 + .4 * open) * lerp(1, 1.2 / mean, .7);
  }
  if (cards.fine) cards.fine.grown = [first, cards.positions.length / 3];
}
