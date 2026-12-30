// Procedural strand cards. The four lanes of the atlas are successively
// lighter in coverage, from the body of a lock to just a few loose hairs.
import { MathUtils } from 'three';

const { sin, cos, max, PI } = Math, { lerp, smoothstep } = MathUtils;
const tau = PI * 2;
export function generator(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}

// Points and widths in the fitted head frame, in millimetres. Use the same
// conversion to socket space or skin weights as the solid underlayer.
export function strandCards(studio, low, random = generator(151)) {
  const positions = [], triangles = [], colors = [], uv = [], bind = [];
  const across = low ? 1 : 2;
  const density = low ? 4 : studio ? 14 : 8;

  // A card is a curved strip of quads. V runs from the roots to the tips.
  // Randomise grain direction across the strip, never along its length.
  // `guide` and `along(t)` record the guide chain a card follows in motion.
  // Cards added on top of a style draw from their own `source` of random
  // numbers, so that the cards after them stay as they were.
  function ribbon(steps, lane, section, guide = -1, along = () => 0, source = random) {
    const flip = source() < .5, warmth = .97 + .06 * source();
    const tone = 1.2 + .5 * source(), light = source() * tau;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps, start = positions.length / 3;
      const sample = section(t);
      // Light barely reaches the roots. A card that starts further along its
      // guide has none.
      const value = tone * (.52 + .48 * smoothstep(guide < 0 ? t : max(t, 2 * along(0)), 0, .18)) * (1 + .06 * sin(7 * t + light));
      for (let j = 0; j <= across; j++) {
        const u = j / across;
        positions.push(...sample(2 * u - 1).toArray());
        bind.push(guide, guide < 0 ? 0 : along(t));
        uv.push((lane + (flip ? 1 - u : u)) / 4, t);
        colors.push(value * warmth, value, value / warmth);
        if (!i || !j) continue;
        const b = start + j, a = b - across - 1;
        triangles.push(a - 1, a, b - 1, a, b, b - 1);
      }
    }
  }

  // Comb from the outline over the crown. The irregular starts extend
  // past the solid cap, breaking up the hairline at brow, ears and nape.
  // Without `fine` ones: on a card that short all the turns of a curl would crowd into a tuft.
  function hairline(point, centre, { fine = true } = {}) {
    const count = low ? 64 : studio ? 190 : 114;
    for (let i = 0; i < count; i++) {
      const a = tau * (i + random() * .5) / count, phase = tau * random();
      // Three zones soften the transition from the opaque cap into the
      // free hairs. Keep the densest lane behind the sparse outer fringe.
      const zone = i % 5 === 0 ? 2 : i % 2;
      const start = [.94, .985, 1.025][zone] + random() * .031, end = .08 + random() * .37;
      const wispy = i % 5 === 0;
      const sweep = .11 * sin(a) + .09 * (random() - .5);
      const half = tau / count * (wispy ? .48 : 1.24);
      const lift = wispy ? 6 : .9 + 2.8 * random();
      ribbon(low ? 7 : studio ? 16 : 12, zone, t => {
        const angle = a + t * t * sweep + .012 * sin(phase + 5 * t);
        const arc = lerp(start, end, t), width = half * (.56 + .44 * smoothstep(t, 0, .12));
        return u => {
          const d = MathUtils.euclideanModulo(angle + u * width, tau);
          const p = point(d, arc);
          const normal = p.clone().sub(centre).normalize();
          return p.addScaledVector(normal, (.3 + lift * sin(PI * t)) * (1 - .26 * u * u));
        };
      });
      if (low || !fine || cos(a) < .24) continue;
      // Finer baby hairs cross the outline and blend into the comb.
      ribbon(studio ? 9 : 6, wispy ? 3 : 2, t => {
        const angle = a + .055 * sin(phase + 2.4 * t);
        const length = lerp(start + .035, .79, t);
        return u => {
          const d = MathUtils.euclideanModulo(angle + u * half * (.36 + .42 * t), tau);
          const p = point(d, length);
          return p.addScaledVector(p.clone().sub(centre).normalize(), 1 + 2.8 * sin(PI * t));
        };
      });
    }
  }

  // Wrap ribbons around a moving elliptical frame, phasing the twist
  // separately for each strip. Wisps lift off and rejoin near the tips.
  function lock(frames, guide = -1) {
    const steps = frames.length - 1;
    const wisps = low ? 0 : studio ? 5 : 2;
    const phase = tau * random();
    for (let i = 0; i < density + wisps; i++) {
      const wisp = i >= density;
      const angle = phase + tau * (wisp ? random() : (i + .2 * random()) / density);
      const twist = (random() - .5) * 1.7, wave = tau * random();
      const span = tau / density * (wisp ? .27 : .8 + .34 * random());
      const radius = (wisp ? 1.18 : .82) + .24 * random();
      let first = Math.floor(steps * random() * .08);
      const last = steps - Math.floor(steps * random() * .08);
      const lane = wisp ? 3 : i % 2;
      // On the side of the head only the ends show from under the body of the lock.
      if (!studio && !low && !wisp && cos(angle + .5 * twist) < -.3) first = Math.round(.68 * steps);
      ribbon(last - first, lane, t => {
        const { p, side, out, width, thickness } = frames[first + Math.round((last - first) * t)];
        const a = angle + twist * t + .13 * sin(wave + 7 * t);
        const tip = 1 - .3 * smoothstep(t, .7, 1);
        const offset = wisp ? 2.8 * sin(PI * t) : .66 * sin(11 * t + wave);
        return u => {
          const theta = a + span * u * tip;
          const r = radius * (1 - .10 * u * u);
          return p.clone().addScaledVector(side, width * sin(theta) * r)
            .addScaledVector(out, thickness * cos(theta) * r + offset);
        };
      }, guide, t => frames[first + Math.round((last - first) * t)].t ?? 0);
    }

    // Break the ridges with wider fans that drift across adjacent locks.
    // These are sparsely covered and lie just above the outer surface.
    const fans = low ? 1 : studio ? 6 : 3;
    for (let i = 0; i < fans; i++) {
      const wind = tau * random(), sideBias = 2 * random() - 1;
      const lift = .7 + 4.4 * random(), drift = .28 + .58 * random();
      const last = steps - Math.floor(steps * random() * .07);
      ribbon(last, i % 3 === 0 ? 3 : 2, t => {
        const { p, side, out, width, thickness } = frames[Math.round(t * last)];
        const a = sideBias + drift * sin(wind + t * 5);
        const splay = (.16 + .53 * sin(t * PI)) * (1 - .3 * smoothstep(t, .8, 1));
        const wave = sin(t * PI) * (lift + 1.5 * sin(wind + 8 * t));
        const root = .14 + .86 * smoothstep(t, 0, .10);
        return u => p.clone().addScaledVector(side, width * root * (a + splay * u))
          .addScaledVector(out, root * thickness * (.96 - .19 * u * u) + wave);
      }, guide, t => frames[Math.round(t * last)].t ?? 0);
    }
  }

  return { positions, triangles, colors, uv, bind, random, ribbon, hairline, lock, studio, low };
}
