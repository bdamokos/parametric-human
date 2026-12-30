// Small caps without a brim, built on the measured head like the other hats.
import { Color, Float32BufferAttribute, MathUtils, Vector3 } from 'three';
import { fabric, hat, sheet } from './headwear.mjs';
import { tau } from './kit.mjs';

const { abs, acos, atan2, cos, exp, floor, hypot, min, PI, sin } = Math, { clamp, lerp, smoothstep } = MathUtils;
const bell = x => exp(-x * x);

// Paint a sheet by its place across and by its row. The dye itself is white.
function paint(shape, columns, dye) {
  const n = columns + 1, count = shape.attributes.position.count, colors = new Float32Array(3 * count);
  for (let i = 0; i < count; i++) dye(i % n / columns, floor(i / n)).toArray(colors, 3 * i);
  return shape.setAttribute('color', new Float32BufferAttribute(colors, 3));
}
const tone = (color, light) => color.clone().multiplyScalar(light);

// A round cap over the crown, centred this far behind the top of the head. Both
// angles are in the unit directions of the scalp fit, where it is a circle.
const tilt = .47, spread = .80;
// How far down it comes at each turn about the upright axis of the head.
const reach = a => {
  const up = cos(tilt), back = -cos(a) * sin(tilt);
  return atan2(back, up) + acos(cos(spread) / hypot(up, back));
};
const styles = ['knitted', 'velvet'];
const kippah = hat('kippah', a => cos(reach(a)), ({ over, nap, color, options, finish }) => {
  const { style = 'knitted' } = options, knitted = style === 'knitted';
  if (!styles.includes(style)) throw new RangeError('Expected a kippah style from ' + styles.join(', '));
  const base = new Color(color ?? (knitted ? '#27364f' : '#17171b')), band = options.trim == null ? knitted ? new Color('#c9d3dc') : tone(base, .8) : new Color(options.trim);
  const place = (turn, angle, distance, target, sink = 0) => {
    const x = sin(angle) * sin(turn), z = sin(angle) * cos(turn), y = cos(angle);
    const up = y * cos(tilt) + z * sin(tilt), front = z * cos(tilt) - y * sin(tilt);
    const way = atan2(x, front), polar = acos(clamp(up, -1, 1));
    return over(way, polar, distance - (sink && sink * nap(way, polar)), target);
  };
  const columns = knitted ? 144 : 128, rows = knitted ? 32 : 26, stitches = 36;
  // Over the turned edge, which sinks into the hair, and a little way back up inside.
  const hem = [[1.012, 1.3], [1.012, .5], [.99, 0], [.93, 0]];
  const seam = turn => abs(sin(2 * turn));
  const cap = sheet(columns, rows + hem.length, (s, k, target) => {
    const turn = tau * s;
    if (k > rows) return place(turn, spread * hem[k - rows - 1][0], hem[k - rows - 1][1], target, 1);
    const t = k / rows, edge = smoothstep(t, .93, 1);
    // Rounds of crochet, or four panels drawn in at their seams.
    const relief = knitted ? .34 * cos(PI * k) * (1 - edge) + .22 * cos(tau * stitches * s) * smoothstep(t, .2, .5)
      : 1.5 * smoothstep(seam(turn) * t, .0, .34) - 1.1 * bell(seam(turn) * t / .030) * smoothstep(t, .02, .1) - .5 * bell((t - .93) / .012);
    return place(turn, spread * t, 1.7 + relief - .4 * edge, target, smoothstep(t, .45, 1));
  }, { tiles: stitches, pitch: 9 });
  const design = (s, k) => {
    if (k > rows) return tone(base, .8);
    if (!knitted) return tone(base, k === rows ? .8 : 1);
    // A stepped wave between two plain rounds, counted in stitches.
    const row = rows - k, wave = abs((s * 18 % 1) * 8 - 4);
    const drawn = row === 1 || row === 2 || row === 11 || row === 12 || abs(row - 4.5 - wave * .95) < 1.1;
    return drawn ? band : tone(base, k % 2 ? .93 : 1.05);
  };
  const cloth = fabric(options.fabric ?? (knitted ? 'knit' : 'felt'));
  finish(cloth.kind === 'knit' ? 'knit' : 'cloth', '#ffffff', [paint(cap, columns, design)], 0, .94, { ...cloth, colors: true });
  if (knitted) return;
  // A covered button where the four panels meet.
  const button = sheet(20, 6, (s, k, target) => {
    const t = k / 6;
    return place(tau * s, .055 * sin(PI / 2 * min(1, 1.1 * t)), 1.2 + 2.2 * cos(PI / 2 * t), target);
  }, { tiles: 2, pitch: 9 });
  finish('button', band, [button], 0, .9, fabric('felt'));
}, { adult: true, room: 11, options: ['style', 'trim'] });

// A cap with an upright side and a nearly flat top, above the ears.
const seat = a => .16 + .19 * cos(a) - .035 * cos(2 * a);
const kufi = hat('kufi', seat, ({ over, edge, clear, color = '#f1ece0', options, finish }) => {
  const base = new Color(color), thread = options.trim == null ? new Color('#b59a63') : new Color(options.trim);
  const columns = 168, crown = 16, wall = 20, top = over(0, 0, 4).clone();
  // The stiff side is an even curve round the head and whatever hair is under it.
  const n = 96, ring = Array.from({ length: n }, (_, i) => over(tau * i / n, edge(tau * i / n), 2.6).clone());
  const waves = Array.from({ length: 5 }, (_, k) => [cos, sin].map(f => ring.reduce((sum, p, i) => sum.addScaledVector(p, f(tau * k * i / n) * (k ? 2 : 1) / n), new Vector3())));
  const foot = new Vector3(), around = turn => waves.reduce((sum, [a, b], k) => sum.addScaledVector(a, cos(k * turn)).addScaledVector(b, sin(k * turn)), foot.set(0, 0, 0));
  const hem = [[.6, -.1], [.9, -.8], [.6, -1.5], [-6, -1.9]];
  const cap = sheet(columns, crown + wall + hem.length, (s, k, target) => {
    const turn = tau * s, rim = edge(turn);
    if (k > crown + wall) { const [down, out] = hem[k - crown - wall - 1], leg = around(turn), wide = 1 + out / hypot(leg.x, leg.z); return target.set(leg.x * wide, leg.y - down, leg.z * wide); }
    around(turn);
    // The top is a shallow dome, sewn into the side over a soft corner.
    const high = lerp(top.y, foot.y, .08), corner = .96;
    if (k <= crown) {
      const t = k / crown, r = corner * t ** .9;
      target.set(lerp(top.x, foot.x, r), lerp(top.y, high, t ** 2.6), lerp(top.z, foot.z, r));
    } else {
      const t = (k - crown) / wall, r = lerp(corner, 1, sin(PI / 2 * min(1, t * 1.6)));
      target.set(lerp(top.x, foot.x, r), lerp(high, foot.y, t), lerp(top.z, foot.z, r));
    }
    const quilt = k > crown ? .35 * abs(cos(tau * 42 * s)) * smoothstep(k, crown + 1, crown + 3) : .3 * cos(PI * k);
    return clear(target, 1.6 + quilt);
  }, { tiles: 48, pitch: 9 });
  const design = (s, k) => {
    if (k > crown + wall) return tone(base, .82);
    if (k <= crown) return k === crown ? tone(base, .8) : tone(base, k % 4 ? 1 : .94);
    // Diamonds between two borders, in satin stitch.
    const row = k - crown, x = abs((s * 21 % 1) * 8 - 4), y = abs(row - 10.5);
    const drawn = row === 3 || row === 18 || abs(x + y * .72 - 3.9) < .72 || x + y < 1.2;
    return drawn ? thread : base;
  };
  finish('cloth', '#ffffff', [paint(cap, columns, design)], 0, .92, { ...fabric(options.fabric ?? 'twill'), colors: true });
}, { options: ['trim'], adult: true });

export const parts = { kippah, kufi };

const behind = { at: 'eyes', offset: [0, .05, -.05], az: 148, el: 26, height: .36, hair: 'short' };
const side = { ...behind, az: 38, el: 6, offset: [0, .05, -.02] };
export const catalog = [
  { id: 'kippah', label: 'Kippah', group: 'headwear', family: 'male', shot: behind, shots: [behind, { ...side, az: 75, options: { style: 'velvet' } }] },
  { id: 'kufi', label: 'Kufi cap', group: 'headwear', family: 'male', shot: side, shots: [side, behind] },
];
