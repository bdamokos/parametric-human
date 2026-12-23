// Hair that loses its pigment and its number with age. Strands turn white one
// by one, first at the temples and last at the nape. A man's hair goes
// from the corners of the forehead and the whorl until the two meet (Norwood
// 1975), a woman's gets sparser along the parting behind a hairline that stays
// (Ludwig 1977). Works on the finished shape of any style.
import { Color, MathUtils, Vector3 } from 'three';
import { generator } from '../strands.mjs';

const { abs, atan2, exp, max, min, sin } = Math, { clamp, smoothstep } = MathUtils;
const WHITE = new Color(0xcbc7bd), whorl = new Vector3(0, .8, -.6), top = new Vector3(0, .94, .34);
// White hairs among dark ones lie in their shade, and the dark ones set the tone.
const seen = share => share ** 1.7;
const bell = (x, size) => exp(-.5 * (x / size) ** 2);

/** The share of hairs lost at a direction from the middle of the scalp. */
export function lostAt(d, thinning, male, hairline) {
  if (!(thinning > .01)) return 0;
  const angle = atan2(d.x, d.z), side = abs(angle);
  if (!male) {
    const behind = smoothstep(d.y - hairline(angle), .02, .2);
    return min(.8, 1.5 * thinning) * behind * bell(d.angleTo(top), .5);
  }
  // The spot on the crown is not a circle, and it thins out over several centimetres.
  const round = atan2(d.x, .6 * (d.y - whorl.y) + .8 * (d.z - whorl.z));
  // How far the front has gone back, at the corners more than in the middle.
  const back = thinning * (.1 + .5 * bell(side - .72, .3) + .45 * smoothstep(thinning, .42, .8)) * (1 - smoothstep(side, 1.05, 1.45));
  const front = back > .02 ? 1 - smoothstep(d.y - hairline(angle), .5 * back, 1.4 * back + .08) : 0;
  const spot = (.35 + .62 * smoothstep(thinning, .3, .68)) * smoothstep(thinning, .12, .4) * (1 - smoothstep(d.angleTo(whorl) * (1 + .09 * sin(2 * round + 1) + .07 * sin(3 * round + 2.4)), .16 * thinning, .36 + .92 * thinning));
  const crown = (.55 + .4 * smoothstep(thinning, .4, .8)) * thinning * bell(d.angleTo(top), .62);
  // In the end a ring round the sides and the back is left.
  const line = -.3 + .84 * smoothstep(side, .7, 1.2) - .2 * smoothstep(side, 1.8, 2.9);
  const above = smoothstep(thinning, .55, .74) * smoothstep(d.y, line, line + .22);
  return clamp(max(front, spot, crown, .985 * above), 0, 1);
}

// Runs of vertices that hang together, a card or a tuft of the backing.
function pieces({ positions, triangles }) {
  const parent = Int32Array.from({ length: positions.length / 3 }, (_, i) => i);
  const find = i => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  for (let k = 0; k < triangles.length; k += 3) for (let j = 1; j < 3; j++) {
    const a = find(triangles[k]), b = find(triangles[k + j]);
    if (a !== b) parent[max(a, b)] = min(a, b);
  }
  return parent.map((_, i) => find(i));
}

/**
 * Bleach and thin the parts of a style. `tint` is the colour of its material,
 * `cover` its roots in the skin. `standing` hair is a mass that stands off the
 * head all round, like an afro. Returns the cover that is left.
 */
export function ageHair({ grey = 0, thinning = 0, male, seed = 1 }, { fit, hairline, tint, skin }) {
  const base = new Color(tint), white = ['r', 'g', 'b'].map(c => WHITE[c] / max(base[c], .004));
  const at = (p, d) => d.copy(p).sub(fit.centre).divide(fit.radii).normalize();
  const whiteAt = d => clamp(grey * (1 + .9 * (1 - grey) * (bell(abs(atan2(d.x, d.z)) - 1.35, .5) * (1 - smoothstep(d.y, .25, .75)) - smoothstep(-d.z, .2, .8) * (1 - smoothstep(d.y, 0, .5)))), 0, 1);
  const p = new Vector3(), d = new Vector3(), beside = new Vector3();
  function apply(part, standing = false) {
    const { positions, triangles, colors, uv, strand, guides } = part, random = generator(5077 + 613 * seed), group = pieces(part), own = new Map();
    const count = positions.length / 3, lost = new Float32Array(count), thin = new Float32Array(count), aged = part.aged = new Float32Array(3 * count);
    for (let i = 0; i < count; i++) {
      at(p.fromArray(positions, 3 * i), d);
      lost[i] = lostAt(d, thinning, male, hairline);
      // The hair beside a bald place gets lower towards it, further in or further out.
      if (thinning > .01) {
        thin[i] = max(lost[i], .9 * lostAt(beside.copy(d).lerp(top, .22).normalize(), thinning, male, hairline));
        for (const by of [-.14, -.28]) {
          beside.copy(d).lerp(top, by).normalize();
          if (beside.y > hairline(atan2(beside.x, beside.z))) thin[i] = max(thin[i], (1 + 1.6 * by) * lostAt(beside, thinning, male, hairline));
        }
      }
      const share = seen(whiteAt(d));
      let piece = own.get(group[i]);
      if (!piece) own.set(group[i], piece = { turn: random(), stay: random(), root: lost[i], most: 0 });
      piece.most = max(piece.most, lost[i]);
      // Locks differ a little. The material picks the hairs of a card that are white.
      const w = aged[3 * i] = clamp(share + .4 * share * (1 - share) * (piece.turn - .5), 0, 1);
      aged[3 * i + 2] = piece.turn;
      for (let c = 0; c < 3; c++) colors[3 * i + c] *= 1 + w * (white[c] - 1);
    }
    if (!(thinning > .01)) return;
    // What is left lies flatter, all layers alike, or they would cut through
    // each other. The edge of the backing lies just above the skin. Locks that
    // hang keep their shape.
    const backing = !uv && !guides?.length, span = new Float32Array(count);
    // Long edges need more room over the curve of the head than short ones.
    for (let k = 0; k < triangles.length; k++) {
      const a = triangles[k], b = triangles[k % 3 === 2 ? k - 2 : k + 1], far = p.fromArray(positions, 3 * a).distanceTo(d.fromArray(positions, 3 * b));
      span[a] = max(span[a], far);
      span[b] = max(span[b], far);
    }
    if (uv || backing) for (let i = 0; i < count; i++) {
      p.fromArray(positions, 3 * i).sub(fit.centre);
      const r = d.copy(p).divide(fit.radii).length();
      // Hair that hangs beside the face stays where it hangs. A mass comes down to the
      // skin where it ends, or one could look in under its edge.
      const low = hairline(atan2(d.x, d.z)) - d.y / r, hangs = (standing ? 0 : smoothstep(r, 1.25, 1.4) * smoothstep(low, -.2, 0)) + smoothstep(low, .02, .3);
      const above = r - (skin?.(d)?.reach ?? r), mm = r / p.length() * (1 + span[i] ** 2 / 600);
      const flat = standing ? max(smoothstep(lost[i], .04, .3), .8 * smoothstep(thin[i], .05, .5))
        : uv ? (.75 + .2 * smoothstep(thin[i], .45, .85)) * smoothstep(thin[i], .05, .6) : max(smoothstep(lost[i], 0, .1), smoothstep(thin[i], .05, .6));
      const down = max(0, 1 - hangs) * flat * max(0, above - (uv ? 1 : .5) * mm);
      // Where the temple has emptied, a card that starts on the skin beside it stays out of it.
      const up = uv && above > -2.5 * mm ? clamp(.7 * mm - above, 0, .9 * mm) : 0;
      if (down > 0 || up) p.multiplyScalar(1 + (up - down) / r).add(fit.centre).toArray(positions, 3 * i);
    }
    // Light reaches further into thin hair.
    for (let i = 0; i < count; i++) strand[4 * i + 3] = max(strand[4 * i + 3], .7 * smoothstep(max(thin[i], .8 * own.get(group[i]).most * (uv ? 1 : 0)), .02, .3));
    // Hairs go one by one. The material leaves out this share of each card. A
    // hair that still grows also covers some of the bare skin beside it. Cards lie
    // over each other, so each one misses more than the hair as a whole.
    if (uv) for (let i = 0; i < count; i++) aged[3 * i + 1] = max(own.get(group[i]).root, .8 * lost[i]) ** .6;
    const keep = k => {
      // Sparse hair shows the scalp instead of a backing.
      if (backing) return max(lost[triangles[k]], lost[triangles[k + 1]], lost[triangles[k + 2]]) < (standing ? .3 : .1) && (standing || min(thin[triangles[k]], thin[triangles[k + 1]], thin[triangles[k + 2]]) < .22);
      const { root, stay } = own.get(group[triangles[k]]);
      return root < .97 && stay > .6 * root * root;
    };
    let n = 0;
    for (let k = 0; k < triangles.length; k += 3) if (keep(k)) {
      for (let j = 0; j < 3; j++) triangles[n++] = triangles[k + j];
    }
    triangles.length = n;
  }
  const root = new Color(tint).lerp(WHITE, .85 * seen(grey));
  // Between the hairs that are left, short and fine ones still cover some skin,
  // dark ones more plainly than white ones. Under longer hair the scalp is clean,
  // but for the few fine hairs that no bald head loses.
  const roots = cover => Object.assign(d => {
    const lost = lostAt(d, thinning, male, hairline), share = cover(d);
    return (lost > .02 ? min(share, 1) : share) * (1 - lost) ** ((cover.stroke ? .5 : 1.2) + .9 * smoothstep(lost, .3, .8)) * (1 - .6 * grey * smoothstep(lost, .02, .4)) + .03 * min(share, 1) * smoothstep(lost, .4, .9);
  }, cover);
  return { apply, roots, white: new Vector3(...white), root: '#' + root.getHexString() };
}
