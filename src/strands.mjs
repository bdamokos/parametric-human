// Procedural strand cards. The four strips of the atlas are successively
// lighter in coverage, from the body of a lock to just a few loose hairs.
import {
  CustomBlending, DataTexture, DoubleSide, LinearFilter, LinearMipmapLinearFilter, MathUtils, MaxEquation,
  MeshStandardMaterial, OneFactor, ZeroFactor,
} from 'three';

const { sin, cos, PI, abs } = Math, { lerp, smoothstep } = MathUtils;
const tau = PI * 2;
export function generator(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}

function atlas(size, sample) {
  const random = generator(307), pixels = new Uint8Array(size * size * 4);
  const width = size / 4;
  for (const [lane, count] of [63, 42, 17, 5].entries()) {
    for (let i = 0; i < count; i++) {
      const centre = .06 + .88 * (i + random()) / count;
      const phase = tau * random(), curl = .007 + .025 * random();
      const tone = 68 + 186 * random(), warm = 1 - .08 * random();
      const start = random() * (.028 + .08 * abs(centre - .5));
      const end = 1 - (random() * .13 + .16 * abs(centre - .5)) * (lane === 0 ? .3 : 1);
      const radius = (.0045 + .0045 * random()) * width;
      for (let y = Math.floor(start * size); y < end * size; y++) {
        const t = y / size;
        const bend = curl * (sin(6 * t + phase) + .35 * sin(18 * t + phase) + .12 * sin(32 * t - phase));
        const x = width * (lane + centre + bend);
        const taper = smoothstep(t, start, start + .08) * (1 - smoothstep(t, end - .23, end));
        const r = radius * Math.sqrt(taper);
        for (let j = Math.floor(x - r); j <= Math.ceil(x + r); j++) {
          const index = 4 * (y * size + j);
          const coverage = MathUtils.clamp(r + .5 - abs(x - j - .5), 0, 1) * Math.min(1, taper * 5);
          if (pixels[index + 3] >= 255 * coverage) continue;
          // Read the longitudinal variation of the CC0 lock from root to tip.
          const grain = sample ? sample[96 * (63 - Math.floor(64 * t)) + Math.floor(centre * 96)] / 128 : 1;
          const value = Math.min(255, tone * (.875 + .125 * cos(13 * t + phase)) * (.35 + .65 * grain));
          pixels.set([value, value * warm, value * warm * warm, 255 * coverage], index);
        }
      }
    }
  }
  const map = new DataTexture(pixels, size, size);
  map.name = 'Strands';
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  map.anisotropy = 4;
  return map;
}

// Cards are cut out along the fibres, with soft edges where the picture has
// several samples per pixel. The cover of a fibre is also its alpha: writing
// that would leave holes in the picture, through which the page shows as
// light specks. So the colour replaces what is there, and alpha only grows.
export const cutout = {
  side: DoubleSide, alphaTest: .35, alphaToCoverage: true,
  blending: CustomBlending, blendSrc: OneFactor, blendDst: ZeroFactor,
  blendEquationAlpha: MaxEquation, blendSrcAlpha: OneFactor, blendDstAlpha: OneFactor,
};

export function strandMaterial(id, color, studio, own, sample) {
  return own(new MeshStandardMaterial({
    name: 'Hair_' + id + '_cards', color, vertexColors: true, roughness: .91,
    map: own(atlas(studio ? 1024 : 512, sample)), ...cutout,
  }));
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
    const flip = source() < .5, warmth = .92 + .16 * source();
    const tone = .96 + 1.47 * source(), light = source() * tau;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps, start = positions.length / 3;
      const sample = section(t);
      const value = tone * (.48 + .52 * smoothstep(t, 0, .24)) * (1 + .14 * sin(7 * t + light));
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
  function hairline(point, centre) {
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
      if (low || cos(a) < .24) continue;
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
      const first = Math.floor(steps * random() * .08);
      const last = steps - Math.floor(steps * random() * .08);
      const lane = wisp ? 3 : i % 2;
      ribbon(last - first, lane, t => {
        const { p, side, out, width, thickness } = frames[first + Math.round((last - first) * t)];
        const a = angle + twist * t + .13 * sin(wave + 7 * t);
        const tip = 1 - .97 * smoothstep(t, .79, 1);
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
        const splay = (.16 + .53 * sin(t * PI)) * (1 - .9 * smoothstep(t, .88, 1));
        const wave = sin(t * PI) * (lift + 1.5 * sin(wind + 8 * t));
        const root = .14 + .86 * smoothstep(t, 0, .10);
        return u => p.clone().addScaledVector(side, width * root * (a + splay * u))
          .addScaledVector(out, root * thickness * (.96 - .19 * u * u) + wave);
      }, guide, t => frames[Math.round(t * last)].t ?? 0);
    }
  }

  return { positions, triangles, colors, uv, bind, random, ribbon, hairline, lock, studio, low };
}
