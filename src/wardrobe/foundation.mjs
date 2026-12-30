// Take measurements on the wearer's fitted form. These are pattern
// dimensions, independent of the topology and density of the skin mesh.
import { MathUtils } from 'three';
import { clothedPositions } from '../garment.mjs';
import { isFitted, shaping } from './cut.mjs';
import { armTest } from './patterns.mjs';

const { clamp, lerp, smoothstep } = MathUtils;
const { abs, sin, cos, exp, hypot, max, min, PI } = Math;
const bell = x => exp(-x * x);
const gauge = .016;

function measurements(body, figure, belt, shoulder) {
  const pos = clothedPositions(body), arm = armTest(figure, body);
  const rows = Array.from({ length: 31 }, () => ({ sides: [], front: [], back: [] }));
  for (let i = 0; i < pos.length; i += 3) {
    const x = abs(pos[i]), y = pos[i + 1] - belt, z = pos[i + 2];
    if (y < -.03 || y > .48 || x > 1.24 * shoulder.x || arm(i / 3)) continue;
    const j = Math.round(y / gauge);
    for (let k = max(0, j - 1); k <= min(rows.length - 1, j + 1); k++) {
      const row = rows[k];
      row.sides.push(x);
      if (x < shoulder.x * .75) {
        row.front.push(z);
        row.back.push(-z);
      }
    }
  }
  // Estimate the load-bearing arc, ignoring the tiny, densely sampled
  // extrema of skin detail. Use a smooth section between each pair of ribs.
  function profile(key, quantile, fallback) {
    let curve = rows.map(row => {
      const values = row[key].sort((a, b) => a - b);
      return values[Math.floor(quantile * values.length)] ?? fallback;
    });
    for (let pass = 0; pass < 3; pass++) {
      curve = curve.map((v, i) => .5 * v + .25 * ((curve[i - 1] ?? v) + (curve[i + 1] ?? v)));
    }
    return h => {
      const t = clamp(h / gauge, 0, curve.length - 1), i = Math.floor(t);
      return lerp(curve[i], curve[i + 1] ?? curve[i], t - i);
    };
  }
  return {
    width: profile('sides', .984, shoulder.x * .84),
    front: profile('front', .94, .112),
    back: profile('back', .965, .086),
  };
}

function weight({ slot, weave, ease }) {
  if (slot === 'outerwear') return .97;
  if (weave === 'cashmere') return .77;
  if (weave === 'fleece' || ease >= .019) return .85;
  if (weave === 'denim' || weave === 'tweed' || weave === 'wool') return .73;
  if (weave === 'knit' && ease >= .014) return .65;
  if (weave === 'rib' || weave === 'pique' || weave === 'knit') return .19;
  return .43;
}

// Stretch jerseys use the wearer's waist and rib measurements. Heavier
// cable knits and structured woven shirts still need the wider armhole.
export function jersey({ weave, ease }) {
  return weave === 'pique' || weave === 'rib' || (weave === 'knit' && ease <= .014);
}

// The bra foundation is an internal fitting form. Lift the supported
// volume into a continuous band, bridge the two cups under tension,
// and round into the ribs just above the underband. There is no separate
// visible mesh to penetrate the shirt during animation.
function support(form, female, span, pregnant) {
  let peak = 0, apex = .6 * span;
  for (let i = 0; i <= 16; i++) {
    const h = span * (.43 + .34 * i / 16);
    const depth = form.front(h);
    if (depth > peak) { peak = depth; apex = h; }
  }
  const centre = female ? clamp(apex + .017, .57 * span, .70 * span) : .65 * span;
  const band = centre - .114;
  const base = form.front(band);
  const rise = clamp(peak - base, .013, .060);
  return { centre, peak, front(h) {
    const t = (h - centre) / (h < centre ? .099 : .143);
    const rounded = peak + (female ? .004 : 0) - rise * (1 - bell(t));
    const join = smoothstep(h, band - .045, band + .04);
    // Late in a pregnancy the belly begins right below the bust.
    return lerp(form.front(h), pregnant ? Math.max(rounded, form.front(h)) : rounded, join);
  } };
}

export function foundation({ figure, options, body, belt, shoulder, spec, open, parts }) {
  const span = shoulder.y - belt, heavy = weight(spec), female = figure.meta.family === 'female';
  const taken = isFitted({ figure, options });
  const tailored = spec.weave === 'hopsack', soft = spec.weave === 'cashmere';
  const form = measurements(body, figure, belt, shoulder);
  const bra = support(form, female, span, figure.pregnancy > 0), stretch = jersey(spec);
  const shaped = stretch && taken;
  // A tailored coat has a block of its own for each cut. On all other pieces a
  // chosen cut decides how far the sides, front and back bridge the waist. The yoke
  // from the armpit up is the same in every cut.
  const cut = tailored ? 0 : shaping({ options });
  const bridge = (h, usual, fitted) => cut ? lerp(cut < 0 ? 1 : min(usual, fitted), usual, smoothstep(h, .45 * span, .7 * span)) : usual;
  const ease = .009 + (spec.ease ?? .011) + heavy * .007 - (shaped ? .009 : stretch ? .003 : 0);
  const widthAt = h => form.width(min(h, span * .67)) + ease * .85;
  const hip = widthAt(.019), chest = widthAt(span * .66);
  const width = h => {
    const block = lerp(hip, chest, smoothstep(h, 0, span * .66));
    // Let the side dart take up the surplus between the arms. The
    // bottom of the armscye sits inside the shoulder pivot.
    // Let the two side bodies of a tailored coat take in some of
    // the extra chest ease at the button, well above the hip seam.
    const dart = tailored ? (taken ? .016 : .007) * bell((h - .100) / .074)
      : shaped ? .005 * bell((h - .108) / .078) : cut > 0 ? .009 * bell((h - .104) / .076) : 0;
    const ease = lerp(widthAt(h), block, bridge(h, shaped ? .13 : .30 + .63 * heavy, .12 + .30 * heavy)) - dart;
    const arm = shoulder.x - (tailored && taken ? .015 : .024) + .047 * (1 - smoothstep(h, .026, .175));
    // At a broad waist the widening side seam meets the inward
    // curve below the arm at an angle. Round the join over the
    // neighbouring courses, ending before the armhole.
    if (spec.slot === 'outerwear' && spec.setIn && !open && !parts) {
      const round = max(0, .022 - abs(ease - arm));
      return min(ease, arm) - round * round / .088 * (1 - smoothstep(h, .14, .18));
    }
    return min(ease, arm);
  };
  // Large panels fall in a straight line from chest to hip. A fine
  // stretch top takes more of its waist suppression from the side seam.
  // Below a full chest every top but a tailored jacket falls that way, and
  // doesn't follow the fold there.
  const full = tailored && female ? 0 : (shaped ? .75 : .95) * smoothstep(bra.peak - form.front(0), .025, .065);
  function section(h) {
    const t = smoothstep(h, -.05, bra.centre);
    const drape = lerp(form.front(0) + .015, bra.peak, t);
    // Take the side body in from the bust point to a high fastening.
    // The front dart shapes the canvas, the longer back dart suppresses
    // the excess behind the ribs. Neither changes the shoulder pitch.
    const fitted = tailored && taken;
    const bridged = lerp(bra.front(h), drape, bridge(h, fitted ? .40 : shaped ? .14 : heavy * .94, .16 + .30 * heavy)), body = form.front(h);
    const clear = .5 * (drape + body + hypot(drape - body, .006));
    const front = lerp(bridged, max(bridged, clear), full * smoothstep(bra.centre - h, 0, .04)) + ease
      - (fitted ? .009 * bell((h - .087) / .067) : 0);
    const hollow = (tailored ? (fitted ? .014 : .008) : shaped ? .004 : 0) * bell((h - .105) / .080);
    const back = lerp(form.back(h), lerp(form.back(0), form.back(.27), t), bridge(h, heavy * .84, .10 + .25 * heavy)) + ease - hollow;
    return { width: width(h), front, back };
  }
  // Drag lines begin at separate points on each side seam. A high hip
  // tugs a broad diagonal across the front, while the other side buckles
  // into two shorter folds. A lining dissipates most of this strain.
  const bias = sin(span * 20 + spec.weave.length * 3 + ease * 203);
  const lined = spec.slot === 'outerwear';
  const relief = tailored ? .41 : lined ? .62 : shaped ? .71 : soft ? .94 : spec.weave === 'fleece' ? 1.22 : 1.04 - .25 * heavy;
  const pinch = t => bell(t) - .58 * bell(t - 1.46);
  function folds(a, h) {
    const s = sin(a), c = cos(a), k = .78 + heavy * .77;
    const run = h - .076 + .046 * s - .023 * s * s + .011 * c + .012 * bias;
    const flank = h - .12 - .085 * (s - .7) + .022 * c - .014 * bias;
    const long = (.0062 * bell(run / (.019 * k)) - .0032 * bell((run + .029) / (.016 * k))) *
      bell((s + .66) / .77);
    const buckle = (.0046 * bell(flank / (.014 * k)) - .0028 * bell((flank - .018) / (.012 * k)) +
      .0034 * bell((flank - .045 + .017 * c) / (.018 * k))) * bell((s - .87) / .38);
    const slack = (.0031 * cos(7 * a + 1.4 * cos(3 * a) + 10 * h + bias)
      + .0022 * sin(13 * a + 9 * h + sin(5 * a))) * bell((h - .085) / .093);
    // A turn across the ribs pulls one side of the panel on the bias.
    // The compressed weft on the other side releases below the armhole.
    const rib = h - .127 - .135 * s - .023 * c - .011 * bias;
    const fan = .0069 * pinch(rib / .021) * bell((s - .76) / .42)
      + .0036 * pinch((rib + .049 - .029 * s) / .015) * bell((s - .58) / .25);
    const drag = .0054 * pinch((h - .156 + .072 * s + .025 * c) / .019) * bell((s + .63) / .34);
    const front = 1 - .7 * smoothstep(c, .83, 1);
    // At a fastened coat button, the overlap bears the load on one
    // side and the underlap on the other. The two pulls leave the
    // button at different angles and dissipate at the waist darts.
    let strain = 0;
    if (tailored && c > 0) {
      const bearing = s * (taken ? -1 : 1);
      const run = abs(bearing), y = h - .088;
      const line = bearing < 0 ? y + .048 * run - .009 * run ** 2 : y - .056 * run;
      const pull = smoothstep(run, .04, .27) * (1 - smoothstep(run, .39, .87));
      strain = .0038 * pull * pinch(line / (.012 + .011 * run));
    }
    return ((long + buckle + slack + front * (drag + fan)) * relief + strain) * smoothstep(h, 0, .036);
  }
  function panel(angle, h) {
    const { width, front, back } = section(h), s = sin(angle), c = cos(angle);
    const f = folds(angle, h);
    const x = (width + f) * s;
    const t = .25 + .135 * heavy;
    const contour = c * (1 + t * s * s);
    const lift = female && c > 0 ? .006 * (1 - heavy) * bell((h - bra.centre) / .082) * bell(s / .34) : 0;
    const z = .5 * (front - back) + (.5 * (front + back) + f) * contour - lift;
    return { x, z };
  }
  // A low armhole leaves a shelf of stiff leather against the ribs
  // when the wearer leans forward to push up from a seat.
  const pit = span - .119 - heavy * .012 + (tailored || spec.weave === 'leather' ? .023 : shaped ? .018 : 0);
  const mid = (section(pit).front - section(pit).back) * .5;
  return { panel, section, pit, mid, heavy, span, ease, full, half: PI / 2 };
}
