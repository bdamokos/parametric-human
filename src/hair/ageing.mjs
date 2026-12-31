// Hair that loses its pigment and its number with age. Strands turn white one
// by one, first at the temples and last at the nape. With testosterone it
// goes from the corners of the forehead and the whorl until the two meet (Norwood
// 1975), with estrogen it gets sparser along the parting behind a hairline that stays
// (Ludwig 1977). Works on the finished shape of any style.
import { Color, MathUtils, Vector3 } from 'three';
import { generator } from '../strands.mjs';

const { abs, atan2, exp, floor, max, min, sin } = Math, { clamp, smoothstep } = MathUtils;
export const WHITE = new Color(0xcbc7bd), whorl = new Vector3(0, .8, -.6), top = new Vector3(0, .94, .34);
// White hairs among dark ones lie in their shade, and the dark ones set the tone.
const seen = share => share ** 1.7;
const bell = (x, size) => exp(-.5 * (x / size) ** 2);

/** The share of hairs lost at a direction from the middle of the scalp. */
export function lostAt(d, thinning, receding, hairline) {
  if (!(thinning > .01)) return 0;
  const angle = atan2(d.x, d.z), side = abs(angle);
  if (!receding) {
    const behind = smoothstep(d.y - hairline(angle), .02, .2);
    // The part widens through the crown while the leading hairs stay.
    // A broad, lighter loss around it softens the transition to the sides.
    const along = bell(d.x, .085 + .32 * thinning) * smoothstep(d.y, .52, .9);
    return min(.8, thinning * (1.1 * bell(d.angleTo(top), .49) + .53 * along)) * behind;
  }
  // The spot on the crown is not a circle, and it thins out over several centimetres.
  const round = atan2(d.x, .6 * (d.y - whorl.y) + .8 * (d.z - whorl.z));
  // How far the front has gone back, at the corners more than in the middle.
  const most = thinning * (.13 + .43 * bell(side - .72, .35) + .45 * smoothstep(thinning, .42, .8)), back = most * (1 - smoothstep(side, 1.05, 1.45));
  // It ends gradually towards the ears, or the sideburns would begin at an upright edge.
  const front = (1 - smoothstep(d.y - hairline(angle), .44 * back, 1.4 * back + .08)) * smoothstep(most, 0, .055) * (1 - smoothstep(side, 1, 1.4));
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

// Cut the solid backing along the edges of bare patches. Its triangles are far
// wider than the edge of a patch, so dropping whole ones would leave corners.
// Vertices that `stay` are not cut.
function cutAlong(part, lost, stay = () => false) {
  const { positions, triangles } = part, sizes = Object.entries({ positions: 3, colors: 3, normals: 3, strand: 4, bind: 2, covered: 1 }).filter(([key]) => part[key]?.length);
  const all = Object.fromEntries(sizes.map(([key]) => [key, Array.from(part[key])])), p = new Vector3(), a = new Vector3(), b = new Vector3();
  const share = Array.from({ length: positions.length / 3 }, (_, i) => stay(i) ? 0 : lost(p.fromArray(positions, 3 * i))), cuts = new Map(), out = [];
  const cut = (i, j) => {
    const key = min(i, j) + ' ' + max(i, j);
    if (cuts.has(key)) return cuts.get(key);
    let from = 0, to = 1;
    a.fromArray(all.positions, 3 * i);
    b.fromArray(all.positions, 3 * j);
    for (let k = 0; k < 7; k++) {
      const t = (from + to) / 2;
      if (lost(p.copy(a).lerp(b, t)) < .5) from = t;
      else to = t;
    }
    for (const [name, size] of sizes) for (let k = 0; k < size; k++) all[name].push(name === 'bind' ? all.bind[size * i + k] : MathUtils.lerp(all[name][size * i + k], all[name][size * j + k], from));
    cuts.set(key, share.length);
    return share.push(.5) - 1;
  };
  for (let k = 0; k < triangles.length; k += 3) {
    const ring = [];
    for (let j = 0; j < 3; j++) {
      const i = triangles[k + j], next = triangles[k + (j + 1) % 3], stays = share[i] < .5;
      if (stays) ring.push(i);
      if (stays !== share[next] < .5) ring.push(stays ? cut(i, next) : cut(next, i));
    }
    for (let j = 2; j < ring.length; j++) out.push(ring[0], ring[j - 1], ring[j]);
  }
  for (const [name] of sizes) part[name] = Array.isArray(part[name]) ? all[name] : new part[name].constructor(all[name]);
  part.triangles = out;
}

/**
 * Bleach and thin the parts of a style. `tint` is the colour of its material,
 * `cover` its roots in the skin. `gone(d)` is the share lost for another reason
 * than age. `receding` hair goes from the corners and the whorl, other hair along
 * the parting. With `gone.roots` a lock goes or stays by the place of its root, and
 * hair from beside a bare patch falls over it. In a `tied` style each hair is
 * missing only where the patch is, because hair from behind it lies beside.
 * With `gone.edge` the backing is cut where the share times this number is a
 * half. A loss of `gone.even` all over takes the backing whole or not at all.
 * `gone.fuzz` is how much of the bare skin short broken hairs still cover.
 * `standing` hair is a mass that stands off the head all round, like an afro.
 * With `alone` there are no cards over the solid hair, and it is seen from far
 * away, where a hole would look like broken geometry. It then thins by getting
 * lower and taking on the tone of the `scalp`. Age ends it where cards are bare,
 * an illness only where nearly all is lost.
 * `pale(d)` is the share of hairs that have lost their colour with the skin they grow from.
 * Returns the cover that is left.
 */
export function ageHair({ grey = 0, thinning = 0, receding, seed = 1, gone = null, pale = null }, { fit, hairline, tint, skin, alone = false, scalp = tint }) {
  const bare = thinning > .01 || gone, lostOn = (d, roots = false, lose = gone) => gone && !roots ? max(lostAt(d, thinning, receding, hairline), lose(d)) : lostAt(d, thinning, receding, hairline);
  const base = new Color(tint), white = ['r', 'g', 'b'].map(c => WHITE[c] / max(base[c], .004));
  const bald = new Color(scalp), flat = .1 * (.3 * bald.r + .6 * bald.g + .1 * bald.b), under = ['r', 'g', 'b'].map(c => .85 * (.9 * bald[c] + flat) / max(base[c], .004));
  const at = (p, d) => d.copy(p).sub(fit.centre).divide(fit.radii).normalize();
  const whiteAt = d => clamp(grey * (1 + .9 * (1 - grey) * (bell(abs(atan2(d.x, d.z)) - 1.35, .5) * (1 - smoothstep(d.y, .25, .75)) - smoothstep(-d.z, .2, .8) * (1 - smoothstep(d.y, 0, .5)))), 0, 1);
  const local = (d, lose) => lose(d) * (gone.even >= .97 ? 1 : gone.even ? .5 : .3);
  const p = new Vector3(), d = new Vector3(), beside = new Vector3();
  // Long loose hair comes down from further up, and brings the colour it has there.
  const above = d => [0, .15, .3, .45, .6].reduce((most, t) => max(most, pale(beside.copy(d).lerp(top, t).normalize())), 0);
  // How well a mass of coils hides what is under it, from 0 for short curls to 1 for an afro. It
  // follows from the millimetres that the first part stands off the skin: all of the solid mass of a
  // crowd, or the backing under the cards, which fills the lower two thirds.
  let thick;
  const depth = ({ positions }) => {
    const high = [];
    for (let i = 0; i < positions.length; i += 3 * 17) {
      p.fromArray(positions, i).sub(fit.centre);
      const length = p.length(), r = d.copy(p).divide(fit.radii).length();
      if (d.y / r > .3) high.push(length * (1 - (skin?.(d)?.reach ?? r) / r));
    }
    return high.sort((a, b) => a - b)[floor(.75 * high.length)] ?? 0;
  };
  function* apply(part, long = false, tied = false, standing = false) {
    if (standing && gone?.roots) thick ??= smoothstep(depth(part) * (alone ? 1 : 1.6), 28, 40);
    // Coils a few centimetres deep close over a patch from all sides, except along the hairline.
    const lose = standing && gone?.roots ? d => gone(d) * (1 - .9 * thick * smoothstep(d.y - hairline(atan2(d.x, d.z)), .08, .25)) : gone;
    const plain = alone && !part.uv, solid = plain || !part.uv && !part.guides?.length;
    // Where this much is lost, nothing but skin shows between cards. Long and
    // coiled ones start from fewer roots.
    const bareAt = long || standing ? .48 : .7, cut = solid && !plain && gone?.edge, even = solid ? gone?.even ?? 0 : 0;
    // Long hair is combed over the patches further in, so its backing stays there.
    if (cut) cutAlong(part, q => gone.edge * lose(at(q, d)) * (long && !tied ? 1 - smoothstep(d.y - hairline(atan2(d.x, d.z)), .12, .3) : 1));
    // A solid lock falls over a bare place from a root beside it, and ends there
    // only when hair has got thin at the root as well.
    const locks = plain && part.guides?.length > 0;
    if (plain && thinning > .01) {
      const roots = locks && pieces(part), lostHere = q => .5 * lostAt(at(q, d), thinning, receding, hairline) / bareAt, shares = new Map();
      cutAlong(part, lostHere, i => {
        if (!locks) return false;
        if (!shares.has(roots[i])) shares.set(roots[i], lostHere(new Vector3().fromArray(part.positions, 3 * roots[i])));
        return shares.get(roots[i]) < .3;
      });
    }
    const { positions, triangles, colors, uv, strand } = part, random = generator(5077 + 613 * seed), group = pieces(part), own = new Map();
    const count = positions.length / 3, lost = new Float32Array(count), whole = cut || even ? new Float32Array(count) : lost, thin = new Float32Array(count), aged = part.aged = new Float32Array(3 * count);
    for (let i = 0; i < count; i++) {
      if (i % 4096 === 4095) yield;
      at(p.fromArray(positions, 3 * i), d);
      const byRoot = gone?.roots && uv;
      lost[i] = plain && gone ? max(lostAt(d, thinning, receding, hairline), local(d, lose)) : lostOn(d, byRoot, lose);
      if (whole !== lost) whole[i] = max(even, lostOn(d, true, lose));
      thin[i] = lost[i];
      // The hair beside a bald place gets lower towards it, further in or further out.
      if (thinning > .01) {
        thin[i] = max(lost[i], .9 * lostAt(beside.copy(d).lerp(top, .22).normalize(), thinning, receding, hairline));
        for (const by of [-.14, -.28]) {
          beside.copy(d).lerp(top, by).normalize();
          if (beside.y > hairline(atan2(beside.x, beside.z))) thin[i] = max(thin[i], (1 + 1.6 * by) * lostAt(beside, thinning, receding, hairline));
        }
      }
      if (locks && !gone) [lost, thin].forEach(list => { list[i] = min(list[i], list[group[i]]); });
      let piece = own.get(group[i]);
      if (!piece) own.set(group[i], piece = { turn: random(), stay: random(), root: lost[i], most: 0, gone: byRoot ? lose(d) : 0, pale: pale && uv ? pale(d) : 0, white: whiteAt(d) });
      if (byRoot) lost[i] = max(lost[i], tied ? min(piece.gone, lose(d)) : piece.gone > .25 + .5 * piece.stay ? 1 : .6 * piece.gone);
      if (!tied) piece.root = max(piece.root, piece.gone);
      piece.most = max(piece.most, lost[i]);
      // A lock takes its colour from its root, the mass under it from the skin below.
      let share = seen(uv || part.guides?.length ? piece.white : whiteAt(d));
      if (pale) share = max(share, uv ? piece.pale : plain && long && !tied ? above(d) : pale(d));
      // Locks differ a little. The material picks the hairs of a card that are white.
      const w = aged[3 * i] = clamp(share + .4 * share * (1 - share) * (piece.turn - .5), 0, 1) * (1 - (part.covered?.[i] ?? 0));
      aged[3 * i + 2] = piece.turn;
      // An illness leaves hairs all over with the scalp between them.
      // On a close crop the skin shows through a local patch even at crowd detail. Hair
      // from elsewhere can fall over it when it is long. Pulled back tight, it covers the
      // patches further in, but not a margin that has lost its roots. A mass of coils sinks
      // to the skin only in the middle of a patch.
      const open = !long ? 1 : !tied ? 0 : gone?.roots ? 1 - smoothstep(d.y - hairline(atan2(d.x, d.z)), .06, .2) : 1;
      // The thin fringe in front of such a margin is no solid rim.
      const missing = plain && gone?.edge ? tied && !gone.roots ? max(lose(d), .75 * lose(beside.copy(d).lerp(top, .09).normalize())) : lose(d) : 0;
      const patch = missing && (standing ? .6 : .85 * open) * smoothstep(missing, standing ? .45 : .12, .98);
      const bared = plain ? gone ? max(patch, min(1, 1.2 * lost[i] ** 2)) : .7 * smoothstep(lost[i], .1, 1) : 0;
      // Skin has none of the shade between locks.
      for (let c = 0; c < 3; c++) colors[3 * i + c] = MathUtils.lerp(colors[3 * i + c] * (1 + w * (white[c] - 1)), under[c] * MathUtils.lerp(colors[3 * i + c], 1, .8), bared);
    }
    if (!bare) return;
    yield;
    // What is left lies flatter, all layers alike, or they would cut through
    // each other. The edge of the backing lies just above the skin. Locks that
    // hang keep their shape.
    // Sparse stubble needs to meet the skin. With no backing, the usual
    // clearance for a dense coat shows as daylight under the entire crop.
    const stubble = part.clipped && gone?.even ? smoothstep(gone.even, .03, .4) : 0;
    const span = new Float32Array(count);
    // Long edges need more room over the curve of the head than short ones.
    for (let k = 0; k < triangles.length; k++) {
      const a = triangles[k], b = triangles[k % 3 === 2 ? k - 2 : k + 1], far = p.fromArray(positions, 3 * a).distanceTo(d.fromArray(positions, 3 * b));
      span[a] = max(span[a], far);
      span[b] = max(span[b], far);
    }
    if (uv || solid) for (let i = 0; i < count; i++) {
      if (i % 4096 === 0) yield;
      p.fromArray(positions, 3 * i).sub(fit.centre);
      const r = d.copy(p).divide(fit.radii).length();
      // Hair that hangs beside the face stays where it hangs. A mass comes down to the
      // skin where it ends, or one could look in under its edge.
      const low = hairline(atan2(d.x, d.z)) - d.y / r, hangs = (standing ? 0 : smoothstep(r, 1.25, 1.4) * smoothstep(low, -.2, 0)) + smoothstep(low, .02, .3);
      const above = r - (skin?.(d)?.reach ?? r), mm = r / p.length() * (1 + span[i] ** 2 / 600);
      const flat = standing ? gone ? max(smoothstep(lost[i], .04, .3), .8 * smoothstep(thin[i], .05, .5))
        // Years take height from all of it. The rest still stands up and keeps the head round.
        : .25 * min(1, thinning) + .4 * smoothstep(thin[i], .05, .7)
        // Layers of solid hair sink through each other when they come down all the way.
        : plain ? gone ? smoothstep(max(lost[i], thin[i], even), .05, .5) : .45 * smoothstep(thin[i], .05, .6) : uv ? (.75 + .2 * smoothstep(thin[i], .45, .85)) * smoothstep(thin[i], .05, .6) : max(smoothstep(lost[i], 0, .1), smoothstep(thin[i], .05, .6));
      const clearance = uv || plain ? 1 - .86 * stubble : .5;
      const down = max(0, 1 - hangs) * (plain ? max(flat, (locks ? .8 : 1) * smoothstep(lost[i], .6 * bareAt, bareAt)) : max(flat, .78 * stubble)) * max(0, above - clearance * mm);
      // Where the temple has emptied, a card that starts on the skin beside it stays out of it.
      const up = uv && above > -2.5 * mm ? clamp(.7 * clearance * mm - above, 0, .9 * mm) : 0;
      // The scalp envelope follows the highest neighbouring sample. Tuck
      // the roots of the first hairs through it, leaving the tips free.
      const inset = stubble ? 1.1 * stubble * mm * (1 - smoothstep(uv[2 * i + 1], .15, .75)) : 0;
      if (down > 0 || up || inset) p.multiplyScalar(1 + (up - down - inset) / r).add(fit.centre).toArray(positions, 3 * i);
    }
    // Light reaches further into thin hair.
    for (let i = 0; i < count; i++) strand[4 * i + 3] = max(strand[4 * i + 3], .7 * smoothstep(max(thin[i], .8 * own.get(group[i]).most * (uv ? 1 : 0)), .02, .3));
    // Hairs go one by one. The material leaves out this share of each card. A
    // hair that still grows also covers some of the bare skin beside it. Cards lie
    // over each other, so each one misses more than the hair as a whole.
    if (uv) for (let i = 0; i < count; i++) aged[3 * i + 1] = max(own.get(group[i]).root, (tied ? 1 : .8) * lost[i]) ** .6;
    // The shadow map draws whole cards, too much for the few hairs that are left.
    part.sparse = uv && aged.reduce((sum, share, i) => sum + (i % 3 === 1 ? share : 0), 0) > .7 * count;
    const keep = k => {
      // Without cards age has cut all to shape by now. An illness thins it until about half is lost.
      if (plain) return !gone || (whole[triangles[k]] + whole[triangles[k + 1]] + whole[triangles[k + 2]]) / 3 < .55;
      // Sparse hair shows the scalp instead of a backing.
      if (solid) return max(whole[triangles[k]], whole[triangles[k + 1]], whole[triangles[k + 2]]) < (standing ? .3 : .1) && (cut || standing || min(thin[triangles[k]], thin[triangles[k + 1]], thin[triangles[k + 2]]) < .22);
      // Next to nothing left, but the shadow map would draw it whole.
      if (tied && uv && min(lost[triangles[k]], lost[triangles[k + 1]], lost[triangles[k + 2]]) > .85) return false;
      const { root, stay } = own.get(group[triangles[k]]);
      // The solid body of a lock would show as a ribbon among sparse hairs.
      if (!uv && root > .25) return false;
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
    const age = lostAt(d, thinning, receding, hairline), illness = gone?.(d) ?? 0;
    const lost = max(age, illness), share = cover(d);
    return (lost > .02 ? min(share, 1) : share) * (1 - lost) ** ((cover.stroke ? .5 : 1.2) + .9 * smoothstep(lost, .3, .8)) * (1 - .6 * grey * smoothstep(lost, .02, .4)) + .03 * min(share, 1) * smoothstep(age, .4, .9) * (1 - illness)
      // Between longer hairs the fine ones make up for more of the skin.
      + (cover.stroke ? 1 : 2.4) * (gone?.fuzz ?? 0) * min(1.6 * share, 1) * illness * min(1, .3 + 2.8 * (1 - illness)) * (1 - age);
  }, cover);
  return { apply, roots, pale: pale && (d => max(seen(grey), pale(d))), white: new Vector3(...white), root: '#' + root.getHexString() };
}
