// Stretch marks of a belly that was stretched, painted into the skin's own map.
import { smooth } from './chart.mjs';
import { item, put } from './marks.mjs';
import { hash, noise } from './noise.mjs';
import { frameAt, limb } from './places.mjs';

const { abs, floor, hypot } = Math;

// Keep the same tapered lines at every week. Each side fans outward from
// the lower abdomen. The pigment change is relative to the surrounding skin.
export function striaePaint(surface, { striae, mature }, seed, { melanin, blood }) {
  const trunk = limb(surface, 'trunk', '');
  if (!trunk) return [];
  const dark = melanin / (1 + melanin);
  const colour = {
    blood: .47 * (1 - mature) * (1 - .38 * dark) - .3 * blood * mature,
    melanin: .18 * dark * (1 - mature) - (.094 + .24 * melanin) * mature,
    vein: .38 * (1 - mature), gloss: .08 + .16 * mature, plain: .67,
  };
  return [-1, 1].flatMap(sign => {
    const point = trunk([2.15, sign * 22]);
    if (!point) return [];
    const key = seed + 317 * sign, frame = frameAt(surface, point, { turn: -sign * 14 });
    return item(frame, { reach: 84, paint(x, y, out) {
      const curve = x / 11 + .35 * noise(x / 28, y / 34, key) + .002 * sign * y;
      const k = floor(curve), along = y - 21 * hash(k, 2, key);
      const end = smooth(1, .24, abs(along) / (21 + 36 * abs(hash(k, 1, key)))) * smooth(81, 46, hypot(x, y));
      if (!end) return;
      // Stagger the streaks and let each wander and narrow independently.
      const d = 11 * abs(curve - k - .5 + .18 * hash(k, 5, key) + .11 * noise(y / 8, k, key + 1));
      const wide = (.49 + 1.6 * end) * (1 + .29 * hash(k, 3, key) + .21 * noise(y / 5, k, key + 2));
      const share = end * striae * smooth(wide * 1.3, wide * .24, d) * (.7 + .3 * hash(k, 4, key));
      put(out, share, { ...colour, height: -.14 + .049 * noise(x, y / 1.6, key + 6) });
    } });
  });
}
