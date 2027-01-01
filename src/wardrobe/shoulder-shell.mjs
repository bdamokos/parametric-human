// The cloth from the neck to the middle of the upper arm and down the side of
// the body, solved as one sheet while the arm is raised. It keeps its length:
// the side panel is drawn up, the armpit stretches into a web, and what is
// spare above the shoulder stands up in rolls beside the neck. The order of its
// sums is part of the result, as in lap-solver.mjs, and all of the solver is one
// function that a worker can be made of.
import { crewOf, faster } from '../shared/crew.mjs';

// How a cloth takes a raised arm. Lengths are in metres.
//
// give    how much longer it gets under tension
// spring  how firmly it goes back to its length before that
// squash  how firmly it keeps its length when pushed together
// relaxedSquash  the same for wool before the raised arm draws its canvas taut
// fold    how near two stitches either side of a third may come, as a share
//         of their distance in the cut, and firm how strongly it insists
// thick   what is sewn behind its outer face
// gap     how near two folds may lie
// puff    how much the filling pushes it out while the arm goes up
// carried how much of the weight under the arm the lining takes
// drag    how high the folds stand that run out from the armpit
const cloth = values => ({ give: .02, spring: 0, squash: .5, fold: .9, firm: .2, thick: .006, gap: .014, puff: 1, carried: 0, drag: 0, ...values });
const shirting = cloth({ give: .015, squash: .5, fold: .8, firm: .08, thick: .003, gap: .011 });
const knit = cloth({ give: .16, spring: .15, squash: .22, fold: .93, firm: .3, thick: .005, gap: .013 });
const suiting = cloth({ fold: .9, firm: .2, thick: .008 });
const melton = cloth({ give: .015, relaxedSquash: .32, fold: .95, firm: .45, thick: .011, gap: .018 });
const quilt = cloth({ give: .015, squash: .4, fold: .92, firm: .3, thick: .014, gap: .020, puff: 3 });
const denim = cloth({ give: .01, fold: .88, firm: .2, thick: .005 });
const cloths = { oxford: shirting, crepe: shirting, satin: shirting, linen: shirting, cotton: knit, pique: knit, knit, rib: knit, wool: knit,
  cashmere: knit, fleece: knit, hopsack: suiting, tweed: suiting, twill: suiting, canvas: denim, melton, denim, leather: denim, nylon: shirting };
// A sewn coat has a lining and an interfaced armhole, which carry the weight of the side panel, and folds in drags.
const drags = new Map([suiting, melton, denim].map(own => [own, { ...own, carried: 1, drag: .008 }]));
export function shoulderCloth({ weave, slot, setIn }) {
  const own = slot === 'outerwear' && weave === 'nylon' ? quilt : cloths[weave] ?? cloth();
  return setIn && drags.get(own) || own;
}

export function shoulderWork(kernels) {
  const { sqrt, hypot, floor, min, max, abs, exp } = Math;
  const clamp = (v, low, high) => max(low, min(high, v));
  const smoothstep = (v, low, high) => {
    if (v <= low) return 0;
    if (v >= high) return 1;
    const x = (v - low) / (high - low);
    return x * x * (3 - 2 * x);
  };
  // The arm goes up in so many steps, and the cloth falls into place in so many
  // more, all of them short enough for the threads to keep up.
  const raise = 16, falls = 20, rate = 120;
  // How far up the arm may stop where the cloth finds no room any higher.
  const stages = [.6875, .75, .8125, .875, .9375, 1].map(part => part * raise);
  const still = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

  // Skin a list of points or directions with a set of joint transforms. Joints
  // without one stay with the chest.
  function skinned({ skinIndex, skinWeight }, ids) {
    const starts = new Uint32Array(ids.length + 1), joints = [], shares = [];
    ids.forEach((i, n) => {
      for (let j = 4 * i; j < 4 * i + 4; j++) if (skinWeight.array[j]) { joints.push(skinIndex.array[j]); shares.push(skinWeight.array[j]); }
      starts[n + 1] = joints.length;
    });
    const used = [...new Set(joints)], link = Uint16Array.from(joints, j => 12 * used.indexOf(j)), share = Float64Array.from(shares), table = new Float64Array(12 * used.length);
    const carry = (frames, from, out, turn = false) => {
      used.forEach((j, u) => table.set(frames.get(j) ?? still, 12 * u));
      for (let n = 0, k = 0; n < ids.length; n++, k += 3) {
        const x = from[k], y = from[k + 1], z = from[k + 2];
        let a = 0, b = 0, c = 0;
        for (let j = starts[n]; j < starts[n + 1]; j++) {
          const e = link[j], w = share[j];
          a += w * (table[e] * x + table[e + 3] * y + table[e + 6] * z); b += w * (table[e + 1] * x + table[e + 4] * y + table[e + 7] * z); c += w * (table[e + 2] * x + table[e + 5] * y + table[e + 8] * z);
          if (!turn) { a += w * table[e + 9]; b += w * table[e + 10]; c += w * table[e + 11]; }
        }
        out[k] = a; out[k + 1] = b; out[k + 2] = c;
      }
      return out;
    };
    //| Object.assign(carry, { own: { starts, link, share, table }, set(frames, table) { used.forEach((j, u) => table.set(frames.get(j) ?? still, 12 * u)); } });
    return carry;
  }

  // Some points of a list, and what joints some vertices hang on.
  const pick = (from, ids) => Float64Array.from({ length: 3 * ids.length }, (_, k) => from[3 * ids[floor(k / 3)] + k % 3]);

  const held = ({ skinIndex, skinWeight }, ids) => {
    const own = ({ array }) => ({ array: array.constructor.from({ length: 4 * ids.length }, (_, k) => array[4 * ids[floor(k / 4)] + k % 4]) });
    return { skinIndex: own(skinIndex), skinWeight: own(skinWeight) };
  };

  // Neighbours of each vertex, by the edges of the faces.
  function around(index, count) {
    const near = Array.from({ length: count }, () => new Set());
    for (let k = 0; k < index.length; k += 3) for (let j = 0; j < 3; j++) {
      const a = index[k + j], b = index[k + (j + 1) % 3];
      if (a !== b) { near[a].add(b); near[b].add(a); }
    }
    return near.map(set => [...set]);
  }

  // Stitches, faces or lists of them by the cell of space they lie in. Cells far
  // apart may share a list, so whoever reads it still has to measure.
  const slot = (x, y, z) => (x * 73856093 ^ y * 19349663 ^ z * 83492791) & 8191;

  // Threads along the edges, and spans over them that resist a sharp fold.
  function weave(points, index, free, { give, squash, fold, firm, spring }) {
    const count = free.length, edges = new Map(), taut = [], bent = [];
    const span = (a, b) => hypot(points[3 * a] - points[3 * b], points[3 * a + 1] - points[3 * b + 1], points[3 * a + 2] - points[3 * b + 2]);
    for (let k = 0; k < index.length; k += 3) for (let j = 0; j < 3; j++) {
      const a = index[k + j], b = index[k + (j + 1) % 3], c = index[k + (j + 2) % 3], key = min(a, b) * count + max(a, b);
      if (!edges.has(key)) edges.set(key, [a, b]);
      edges.get(key).push(c);
    }
    const link = (a, b, least, most, press, pull) => {
      const w = free[a] + free[b], length = span(a, b);
      if (!w || !length) return;
      (most < 2 ? taut : bent).push([3 * a, 3 * b], [(length * least) ** 2, (length * most) ** 2, length * least, length * most, press, pull, most < 2 ? spring : 0, free[a] / w, free[b] / w]);
    };
    const seen = new Set();
    for (const [a, b, c, d] of edges.values()) {
      // The longest side of both faces runs across the grain.
      const length = span(a, b), bias = d !== undefined && length > max(span(a, c), span(b, c), span(a, d), span(b, d)) - 1e-6;
      if (bias) link(a, b, .85, 1.16 + give, .5 * squash, .35);
      else link(a, b, 1, 1 + give, squash, .9);
      if (d !== undefined) link(c, d, bias ? fold - .12 : fold, 9, firm, 0);
    }
    const near = around(index, count);
    for (let v = 0; v < count; v++) for (const a of near[v]) for (const b of near[v]) {
      if (a >= b || seen.has(a * count + b)) continue;
      const across = span(a, b);
      if (across < .985 * (span(a, v) + span(v, b))) continue;
      seen.add(a * count + b);
      link(a, b, fold, 9, firm, 0);
    }
    const all = [...taut, ...bent];
    return { edges: taut.length / 2, ends: Uint32Array.from(all.filter((_, n) => n % 2 === 0).flat()), limits: Float64Array.from(all.filter((_, n) => n % 2).flat()) };
  }

  // points are the cut in the chest's axes, skin the joints they hang on, hold how firmly each stitch stays
  // where skinning alone would put it, collar how near it is to the neckline,
  // body the skin it was cut over, lift how much of the rise of the armpit each
  // stitch of the side panel shares, worn the room for what is under it, and
  // high how far lapels and pockets stand up from it, which a sleeve minds.
  // patches lists the stitches under each crest or pocket, which stiffens them, and
  // armhole those along its seam, one after the other all the way round.
  // sewn marks the seam round the armhole of a lined coat.
  function shoulderShell({ points, patches, armhole, index, skin, hold, collar, lift, worn, high, sleeve, body, fabric, sewn }) {
    // A stitch that is held yields less to its neighbours.
    const count = points.length, size = count / 3, carry = skinned(skin, [...hold.keys()]), flesh = skinned(body.skin, Array.from({ length: body.points.length / 3 }, (_, n) => n));
    const free = Float64Array.from(hold, h => h > .999 ? 0 : 1 - .96 * h);
    const { edges, ends, limits: pattern } = weave(points, index, free, fabric), near = around(body.index, body.points.length / 3), beside = around(index, size);
    // Pair each stitch with the skin under it, and keep the room it was cut
    // with up to the thickness of its layers.
    const under = new Int32Array(size), room = new Float64Array(size);
    for (let n = 0; n < size; n++) {
      let best = Infinity;
      for (let b = 0; b < body.points.length; b += 3) {
        const d = (points[3 * n] - body.points[b]) ** 2 + (points[3 * n + 1] - body.points[b + 1]) ** 2 + (points[3 * n + 2] - body.points[b + 2]) ** 2;
        if (d < best) { best = d; under[n] = b / 3; }
      }
      const b = 3 * under[n];
      let d = 0;
      for (let c = 0; c < 3; c++) d += (points[3 * n + c] - body.points[b + c]) * body.normals[b + c];
      room[n] = clamp(.9 * d, .002, max(fabric.thick, worn[n]));
    }
    // Skinning bunches the neckline where a collarbone rises. A collar is one
    // band, so let its stitches share their moves with those beside them.
    const ring = [...hold.keys()].filter(n => collar[n] > 0), share = new Float64Array(3 * ring.length);
    function settle(home) {
      for (let pass = 0; pass < 24; pass++) {
        for (let r = 0; r < ring.length; r++) {
          const i = 3 * ring[r], near = beside[ring[r]];
          let x = 0, y = 0, z = 0;
          for (let k = 0; k < near.length; k++) {
            const j = 3 * near[k];
            x += home[j] - points[j]; y += home[j + 1] - points[j + 1]; z += home[j + 2] - points[j + 2];
          }
          share[3 * r] = x / near.length + points[i] - home[i]; share[3 * r + 1] = y / near.length + points[i + 1] - home[i + 1]; share[3 * r + 2] = z / near.length + points[i + 2] - home[i + 2];
        }
        for (let r = 0; r < ring.length; r++) for (let a = 0, n = ring[r]; a < 3; a++) home[3 * n + a] += collar[n] * share[3 * r + a];
      }
    }
  // How near each stitch lies to the lower half of the seam round the armhole.
    const far = (n, m) => hypot(points[3 * n] - points[3 * m], points[3 * n + 1] - points[3 * m + 1], points[3 * n + 2] - points[3 * m + 2]);
    const seam = [...hold.keys()].filter(n => beside[n].some(m => sleeve[m] !== sleeve[n])), heights = seam.map(n => points[3 * n + 1]), foot = heights.reduce((a, b) => min(a, b), 9), tall = heights.reduce((a, b) => max(a, b), -9) - foot;
  const beneath = Float64Array.from(hold, (_, n) => (1 - smoothstep(seam.reduce((d, m) => min(d, far(n, m)), 1), .03, .08)) * (1 - smoothstep(points[3 * n + 1] - foot, .4 * tall, .7 * tall)));
    const weight = Float64Array.from(hold, (_, n) => 1 - fabric.carried * (1 - smoothstep(points[3 * n + 1] - foot, .25 * tall, .7 * tall)) * (sleeve[n] || smoothstep(points[3 * n + 1] - foot, -.14, -.04)));
    const crown = Float64Array.from(hold, (h, n) => (1 - h) * (1 - smoothstep(seam.reduce((d, m) => min(d, far(n, m)), 1), .05, .11)) * smoothstep(points[3 * n + 1] - foot, .6 * tall, .85 * tall));
    // The stitches that follow the lower half of that seam, and how much each of
    // those on it counts for them.
    const along = armhole.length ? [...hold.keys()].flatMap(n => {
      const d = armhole.map(m => far(n, m)), least = d.reduce((a, b) => min(a, b)), all = free[n] ? 1 - smoothstep(least, 0, .07) : 0;
      if (!all) return [];
      const near = d.map(v => 1 / (v + 1e-4) ** 2), sum = near.reduce((a, b) => a + b);
      return [{ n, all, share: near.map(v => v / sum) }];
    }) : [];
    // Taut cloth hangs from the armpit. A pull travels one stitch at a time in
    // the loop below, so raise the side panel as a whole.
    const panel = [...lift.keys()].filter(n => lift[n] > 0), crest = panel.filter(n => lift[n] > .999);
    // How far a stitch that is held goes back to its place in one step.
    const pull = Float64Array.from(hold, (h, n) => free[n] ? 1 - (1 - .3 * h ** 2 - .65 * smoothstep(h, .8, .99)) ** 2.5 : 1);
    //| const nearby = [...kernels.lined(near), ...kernels.lined(beside)];
    const { gap } = fabric, apart = (1.5 * gap) ** 2, top = high.reduce((a, b) => max(a, b), 0);

    // The cloth under a patch moves and turns, but keeps its shape.
    const stiff = patches.map(ids => {
      const middle = [0, 1, 2].map(a => ids.reduce((sum, n) => sum + points[3 * n + a], 0) / ids.length);
      return { ids, own: Float64Array.from({ length: 3 * ids.length }, (_, k) => points[3 * ids[floor(k / 3)] + k % 3] - middle[k % 3]) };
    });
    function brace(now, turns, share) {
      stiff.forEach(({ ids, own }, patch) => {
        const m = new Float64Array(3), A = new Float64Array(9);
        for (const n of ids) for (let a = 0; a < 3; a++) m[a] += now[3 * n + a] / ids.length;
        ids.forEach((n, k) => { for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) A[3 * c + r] += (now[3 * n + r] - m[r]) * own[3 * k + c]; });
        nearestTurn(A, turns[patch]);
        turned(turns[patch]);
        ids.forEach((n, k) => {
          if (!free[n]) return;
          const x = own[3 * k], y = own[3 * k + 1], z = own[3 * k + 2];
          for (let a = 0; a < 3; a++) now[3 * n + a] += share * (m[a] + R[a] * x + R[3 + a] * y + R[6 + a] * z - now[3 * n + a]);
        });
      });
    }

    // Gives the sheet and how far along the path the arm came. Where the cloth
    // finds no room there, it takes the last stage before that leaves some.
    return function* solve(path, rise = 1) {
      // The crown can compress until the canvas takes the strain of an
      // overhead reach. Keep the resistance to sharp folds throughout.
      let limits = pattern;
      if (fabric.relaxedSquash && rise < .6) {
        const slack = (1 - smoothstep(rise, .16, .6)) * (1 - fabric.relaxedSquash / fabric.squash);
        limits = pattern.slice();
        for (let k = 4; k < 9 * edges; k += 9) limits[k] *= 1 - slack;
      }
      let now = points.slice(), home = points.slice(), before = points.slice(), old = points.slice(), speed = new Float64Array(count), normal = new Float64Array(count);
      let wall = new Float64Array(body.points.length), out = new Float64Array(body.points.length), at = under.slice(), turns = stiff.map(() => [0, 0, 0, 1]);
      const g = 4 / rate ** 2, drag = exp(-8 / rate), most = 1.2 / rate;
      let pairs = new Int32Array(4096), needs = new Float64Array(2048), met = 0;
      let heads = new Int32Array(8192), nexts = new Int32Array(size);
      // The same arrays in the memory of a module.
      //| const F = Float64Array, fast = kernels.arena([now, home, old, normal, wall, out, at, heads, nexts, [F, size], [F, count], points, free, room, hold, high, Uint8Array.from(sleeve), Uint32Array.from(index), ends, limits,
      //|   ...nearby, body.points, body.normals, ...[carry, flesh].flatMap(({ own: { starts, link, share, table } }) => [starts, Uint32Array.from(link), share, table]), [Int32Array, 256 * size], [F, 128 * size], Uint8Array.from(sewn), crown, [F, size]]);
      //| if (fast) [now, home, old, normal, wall, out, at, heads, nexts] = fast.arrays;
      //| const [Now, Home, Old, Normal, Wall, Out, At, Heads, Nexts, Loose, Mean, Points, Free, Room, Hold, High, Sleeve, Index, Ends, Limits, NearAt, Near, BesideAt, Beside, Skin, Lit, CarryAt, CarryLink, CarryShare, CarryTable, FleshAt, FleshLink, FleshShare, FleshTable, Pairs, Needs, Sewn, Crown, Slack] = fast?.spots ?? [];
      const away = (n, b) => (now[n] - wall[3 * b]) ** 2 + (now[n + 1] - wall[3 * b + 1]) ** 2 + (now[n + 2] - wall[3 * b + 2]) ** 2;
      function clear(seek, rubs) {
        //| if (fast) return fast.e.shell_clear(...Free, ...Room, ...Wall, ...Out, ...NearAt, ...Near, ...Old, ...Now, ...At, +seek, +rubs);
        for (let n = 0, i = 0; n < size; n++, i += 3) if (free[n]) {
          if (seek) for (let tries = 4, d = away(i, at[n]); tries--;) {
            let best = at[n];
            for (const b of near[at[n]]) { const e = away(i, b); if (e < d) { d = e; best = b; } }
            if (best === at[n]) break;
            at[n] = best;
          }
          const q = 3 * at[n], depth = room[n] - (now[i] - wall[q]) * out[q] - (now[i + 1] - wall[q + 1]) * out[q + 1] - (now[i + 2] - wall[q + 2]) * out[q + 2];
          if (depth <= 0 || depth > .07) continue;
          now[i] += depth * out[q]; now[i + 1] += depth * out[q + 1]; now[i + 2] += depth * out[q + 2];
          if (!rubs) continue;
          const u = now[i] - old[i], v = now[i + 1] - old[i + 1], w = now[i + 2] - old[i + 2], along = u * out[q] + v * out[q + 1] + w * out[q + 2];
          const x = u - along * out[q], y = v - along * out[q + 1], z = w - along * out[q + 2], grip = min(1, .4 * depth / (hypot(x, y, z) + 1e-9));
          now[i] -= grip * x; now[i + 1] -= grip * y; now[i + 2] -= grip * z;
        }
      }
      // Stitches that lay apart in the cut and have come near each other.
      function meet() {
        const reach = 1.8 * gap + top, limit = reach ** 2;
        //| if (fast) {
        //|   met = fast.e.shell_meet(...Now, ...Points, ...Free, ...Sleeve, ...High, ...Heads, ...Nexts, ...Pairs, ...Needs, gap, top, apart) >>> 0;
        //|   if (met < 0xffffffff) return;
        //|   throw new Error('Too many stitches near each other');
        //| }
        met = 0;
        heads.fill(-1);
        for (let n = 0; n < size; n++) {
          const i = 3 * n, X = now[i], Y = now[i + 1], Z = now[i + 2], x = floor(X / reach), y = floor(Y / reach), z = floor(Z / reach);
          for (let a = x - 1; a <= x + 1; a++) for (let b = y - 1; b <= y + 1; b++) for (let c = z - 1; c <= z + 1; c++) {
            for (let m = heads[slot(a, b, c)]; m >= 0; m = nexts[m]) {
              const j = 3 * m;
              if ((X - now[j]) ** 2 + (Y - now[j + 1]) ** 2 + (Z - now[j + 2]) ** 2 > limit || !(free[n] + free[m])) continue;
              const square = (points[i] - points[j]) ** 2 + (points[i + 1] - points[j + 1]) ** 2 + (points[i + 2] - points[j + 2]) ** 2;
              if (square <= apart) continue;
              if (met === pairs.length) {
                const more = new Int32Array(2 * met), wide = new Float64Array(met);
                more.set(pairs); wide.set(needs);
                pairs = more; needs = wide;
              }
              const rise = sleeve[n] === sleeve[m] ? 0 : high[n] + high[m];
              needs[met / 2] = rise ? min(gap + rise, sqrt(square) / 1.5) : gap;
              pairs[met++] = i; pairs[met++] = j;
            }
          }
          const key = slot(x, y, z);
          nexts[n] = heads[key];
          heads[key] = n;
        }
      }
      function part() {
        //| if (fast) return fast.e.shell_part(...Pairs, ...Needs, ...Free, ...Now, met);
        for (let e = 0; e < met; e += 2) {
          const a = pairs[e], b = pairs[e + 1], x = now[b] - now[a], y = now[b + 1] - now[a + 1], z = now[b + 2] - now[a + 2], square = x * x + y * y + z * z, need = needs[e / 2];
          if (square >= need * need || !square) continue;
          const d = sqrt(square);
          const wa = free[a / 3], wb = free[b / 3], w = .8 * (d - need) / d / (wa + wb);
          now[a] += wa * w * x; now[a + 1] += wa * w * y; now[a + 2] += wa * w * z;
          now[b] -= wb * w * x; now[b + 1] -= wb * w * y; now[b + 2] -= wb * w * z;
        }
      }
      // The arm and the skin some part of the way up.
      function pose(part) {
        const frames = path(part);
        //| if (fast) {
        //|   const { e } = fast;
        //|   carry.set(frames, fast.arrays[29]); flesh.set(frames, fast.arrays[33]);
        //|   e.shell_skin(...CarryAt, ...CarryLink, ...CarryShare, ...CarryTable, ...Points, ...Home, 0);
        //|   settle(home);
        //|   e.shell_skin(...FleshAt, ...FleshLink, ...FleshShare, ...FleshTable, ...Skin, ...Wall, 0);
        //|   e.shell_skin(...FleshAt, ...FleshLink, ...FleshShare, ...FleshTable, ...Lit, ...Out, 1);
        //|   return e.shell_units(...Out);
        //| }
        carry(frames, points, home);
        settle(home);
        flesh(frames, body.points, wall);
        flesh(frames, body.normals, out, true);
        for (let q = 0; q < out.length; q += 3) { const l = 1 / (hypot(out[q], out[q + 1], out[q + 2]) || 1); out[q] *= l; out[q + 1] *= l; out[q + 2] *= l; }
      }
      function light() {
        //| if (fast) return fast.e.shell_face(...Now, ...Index, ...Normal);
        face(now, index, normal);
      }
      // How far the armpit has come up.
      const climb = () => crest.length && crest.reduce((sum, n) => sum + now[3 * n + 1] - points[3 * n + 1], 0) / crest.length;
      function step(k) {
        const falling = k >= raise, passes = falling ? 3 : 4;
        if (!falling) {
          before.set(home);
          pose((k + 1) / raise);
          for (let i = 0; i < count; i++) now[i] += home[i] - before[i];
          const rise = climb();
          for (const n of panel) now[3 * n + 1] += .59 * max(0, points[3 * n + 1] + lift[n] * rise - now[3 * n + 1]);
          light();
        }
        old.set(now);
        const puff = falling ? 0 : 5e-4 * fabric.puff;
        for (let n = 0, i = 0; n < size; n++, i += 3) {
          for (let a = 0; a < 3; a++) {
            if (free[n] && falling) now[i + a] += clamp(drag * speed[i + a], -most, most) - (a === 1 ? g * weight[n] : 0);
            if (free[n]) now[i + a] += puff * normal[i + a];
            now[i + a] += pull[n] * (home[i + a] - now[i + a]);
          }
        }
        if (k % 3 === 0) meet();
        for (let pass = 0; pass < passes; pass++) {
          // Work through the cloth both ways in turn, or it creeps to one side.
          // The spans, which come last, change slowly.
          const total = pass % 3 ? edges : ends.length / 2, back = k + pass & 1;
          //| if (fast) fast.e.shell_pull(...Ends, ...Limits, ...Now, total, back); else
          for (let n = 0; n < total; n++) {
            const e = back ? total - 1 - n : n, l = 9 * e, a = ends[2 * e], b = ends[2 * e + 1];
            const x = now[b] - now[a], y = now[b + 1] - now[a + 1], z = now[b + 2] - now[a + 2], square = x * x + y * y + z * z;
            const firm = square > limits[l + 1] ? limits[l + 5] : square < limits[l] ? limits[l + 4] : limits[l + 6];
            if (!firm) continue;
            const w = firm * (1 - limits[l + (square > limits[l + 1] ? 3 : 2)] / sqrt(square)), wa = w * limits[l + 7], wb = w * limits[l + 8];
            now[a] += wa * x; now[a + 1] += wa * y; now[a + 2] += wa * z;
            now[b] -= wb * x; now[b + 1] -= wb * y; now[b + 2] -= wb * z;
          }
          part();
          brace(now, turns, .5);
          clear(!pass, falling);
        }
        for (let i = 0; i < count; i++) speed[i] = now[i] - old[i];
      }
      // Where the pose leaves no room the sheet has gone through itself. Let the
      // slack there run out, a little further round each time, until it is clear.
      function* clean() {
        let loose = new Float64Array(size), mean = new Float64Array(count);
        //| if (fast) { loose = fast.arrays[9].fill(0); mean = fast.arrays[10]; }
        for (let round = 0; ; round++) {
          const crossed = yield* tangled(now, index);
          if (!crossed.size || round === 9) return !crossed.size;
          for (const n of crossed) loose[n] = 1;
          const share = min(.95, .75 + .02 * round);
          //| if (fast) fast.e.shell_spread(...BesideAt, ...Beside, ...Loose, share, 2 + round); else
          for (let ring = 0; ring < 2 + round; ring++) for (let n = 0; n < size; n++) for (const m of beside[n]) if (share * loose[m] > loose[n]) loose[n] = share * loose[m];
          for (let pass = 0; pass < 12; pass++) {
            //| if (fast) fast.e.shell_smooth(...BesideAt, ...Beside, ...Loose, ...Free, ...Hold, ...Mean, ...Now); else {
            mean.fill(0);
            for (let n = 0; n < size; n++) if (loose[n]) for (const m of beside[n]) for (let a = 0; a < 3; a++) mean[3 * n + a] += now[3 * m + a] / beside[n].length;
            for (let n = 0; n < size; n++) if (loose[n] && free[n]) for (let a = 0; a < 3; a++) now[3 * n + a] += .6 * loose[n] * (1 - .8 * hold[n]) * (mean[3 * n + a] - now[3 * n + a]);
            //| }
            if (pass % 3 === 2 && round !== 5 && round < 8) clear(true, false);
          }
          yield;
        }
      }
      // The seam under the arm takes most of the pull. Share it with the cloth
    // round it, which also rounds off its corners. Across the chest the armpit
    // stays low and its folds lie close together: leave those.
      function even(passes) {
        const open = smoothstep(climb(), .03, .06);
        if (!open) return;
      const tense = new Float64Array(size), mean = new Float64Array(count);
        for (let e = 0; e < edges; e++) {
        const a = ends[2 * e], b = ends[2 * e + 1], long = sqrt(((now[b] - now[a]) ** 2 + (now[b + 1] - now[a + 1]) ** 2 + (now[b + 2] - now[a + 2]) ** 2) / limits[9 * e + 1]);
        const t = smoothstep(long, 1.2, 1.7);
        for (const n of [a / 3, b / 3]) tense[n] = max(tense[n], t);
        }
        for (let ring = 0; ring < 2; ring++) { const last = tense.slice(); for (let n = 0; n < size; n++) for (const m of beside[n]) tense[n] = max(tense[n], .8 * last[m]); }
        for (let pass = 0; pass < passes; pass++) {
          mean.fill(0);
          for (let n = 0; n < size; n++) if (tense[n]) for (const m of beside[n]) for (let a = 0; a < 3; a++) mean[3 * n + a] += now[3 * m + a] / beside[n].length;
          for (let n = 0; n < size; n++) if (tense[n] && free[n]) for (let a = 0; a < 3; a++) now[3 * n + a] += .5 * open * tense[n] * (1 - hold[n]) * (mean[3 * n + a] - now[3 * n + a]);
        }
        // Under the arm it spans the hollow beside the seam instead of lying in it.
        for (let pass = 0; pass < 15; pass++) {
          light();
          mean.fill(0);
          for (let n = 0, i = 0; n < size; n++, i += 3) if (beneath[n] && free[n]) {
            for (const m of beside[n]) for (let a = 0; a < 3; a++) mean[i + a] += (now[3 * m + a] - now[i + a]) / beside[n].length;
            if (mean[i] * normal[i] + mean[i + 1] * normal[i + 1] + mean[i + 2] * normal[i + 2] <= 0) mean.fill(0, i, i + 3);
          }
          for (let n = 0; n < size; n++) for (let a = 0; a < 3; a++) now[3 * n + a] += .6 * open * beneath[n] * mean[3 * n + a];
        }
        clear(true, false);
      }
      // Sewn to a lining, the seam runs round the armpit in one bow: draw it along the cloth, and the cloth round it with it.
      function bow() {
        const mean = new Float64Array(count), ring = [...sewn.keys()].filter(n => sewn[n]);
        for (let pass = 0; pass < 12; pass++) {
          light();
          mean.fill(0);
          for (const n of ring) if (beneath[n] && free[n]) {
            const line = beside[n].filter(m => sewn[m]), i = 3 * n;
            if (line.length < 2) continue;
            for (const m of line) for (let a = 0; a < 3; a++) mean[i + a] += .5 * beneath[n] * (now[3 * m + a] - now[i + a]) / line.length;
            const out = mean[i] * normal[i] + mean[i + 1] * normal[i + 1] + mean[i + 2] * normal[i + 2];
            for (let a = 0; a < 3; a++) mean[i + a] -= out * normal[i + a];
          }
          //| if (fast) {
          //|   fast.arrays[10].set(mean);
          //|   fast.e.shell_wide(...BesideAt, ...Beside, ...Sewn, ...Free, ...Mean, 3);
          //|   mean.set(fast.arrays[10]);
          //| } else
          for (let wide = 0; wide < 3; wide++) for (let n = 0, i = 0; n < size; n++, i += 3) if (!sewn[n] && free[n]) for (let a = 0; a < 3; a++) {
            let sum = 0;
            for (const m of beside[n]) sum += mean[3 * m + a];
            mean[i + a] = .95 * sum / beside[n].length;
          }
          for (let i = 0; i < count; i++) now[i] += mean[i];
        }
        clear(true, false);
      }
      // Its canvas draws the head of the sleeve flat where the arm pushes the cloth together.
      function press() {
        const mean = new Float64Array(count);
        let slack = new Float64Array(size);
        for (let e = 0; e < edges; e++) {
          const a = ends[2 * e], b = ends[2 * e + 1], short = 1 - smoothstep(sqrt(((now[b] - now[a]) ** 2 + (now[b + 1] - now[a + 1]) ** 2 + (now[b + 2] - now[a + 2]) ** 2) / limits[9 * e + 1]), .75, .97);
          for (const n of [a / 3, b / 3]) slack[n] = max(slack[n], short);
        }
        for (let wide = 0; wide < 3; wide++) slack = slack.map((own, n) => (own + beside[n].reduce((sum, m) => sum + slack[m], 0)) / (1 + beside[n].length));
        //| fast?.arrays[38].set(slack);
        for (let pass = 0; pass < 24; pass++) {
          //| if (fast) fast.e.shell_flat(...BesideAt, ...Beside, ...Crown, ...Free, ...Slack, ...Mean, ...Now); else {
          mean.fill(0);
          for (let n = 0; n < size; n++) if (crown[n] && free[n]) for (const m of beside[n]) for (let a = 0; a < 3; a++) mean[3 * n + a] += (now[3 * m + a] - now[3 * n + a]) / beside[n].length;
          for (let i = 0; i < count; i++) { const n = floor(i / 3); now[i] += .5 * min(1, 2 * slack[n]) * crown[n] * mean[i]; }
          //| }
          if (pass % 4 === 3) clear(true, false);
        }
      }
      // The front, the back, the side and the sleeve all meet in one stitch at the
      // bottom of the armhole, which the pull draws to a point. The seam goes round
      // there in a curve: slide it along the cloth, with what lies beside it. Where
      // that takes the cloth through itself, go less far.
      function* round() {
        const far = new Float64Array(size).fill(1);
        for (let slide = 0; slide < 3; slide++) {
          const flat = now.slice();
          curve();
          const bent = now.slice();
          for (let again = 0; ; again++) {
            const crossed = yield* tangled(now, index);
            if (!crossed.size) break;
            if (again === 4) { now.set(flat); return; }
            for (let ring = 0; ring < 2; ring++) for (const n of [...crossed]) for (const m of beside[n]) crossed.add(m);
            for (const n of crossed) far[n] *= .5;
            for (let i = 0; i < count; i++) now[i] = flat[i] + far[floor(i / 3)] * (bent[i] - flat[i]);
          }
        }
      }
      function curve() {
        const long = armhole.length, line = new Float64Array(3 * long), next = new Float64Array(3 * long);
        armhole.forEach((n, r) => { for (let a = 0; a < 3; a++) line[3 * r + a] = now[3 * n + a]; });
        for (let pass = 0; pass < 4; pass++) {
          for (let r = 0; r < long; r++) for (let a = 0; a < 3; a++) {
            const p = line[3 * r + a];
            next[3 * r + a] = p + .5 * beneath[armhole[r]] * ((line[3 * ((r + 1) % long) + a] + line[3 * ((r + long - 1) % long) + a]) / 2 - p);
          }
          line.set(next);
        }
        armhole.forEach((n, r) => { for (let a = 0; a < 3; a++) line[3 * r + a] -= now[3 * n + a]; });
        light();
        for (const { n, share, all } of along) {
          const i = 3 * n;
          let x = 0, y = 0, z = 0;
          for (let r = 0; r < long; r++) { x += share[r] * line[3 * r]; y += share[r] * line[3 * r + 1]; z += share[r] * line[3 * r + 2]; }
          const off = x * normal[i] + y * normal[i + 1] + z * normal[i + 2], much = all * (1 - hold[n]);
          now[i] += much * (x - off * normal[i]); now[i + 1] += much * (y - off * normal[i + 1]); now[i + 2] += much * (z - off * normal[i + 2]);
        }
      }
      const kept = [];
      for (let k = 0; k < raise; k++) {
        step(k);
        if (stages.includes(k + 1)) kept.push({ part: (k + 1) / raise, shape: now.slice(), moves: speed.slice(), skins: at.slice() });
        if (k % 4 === 3) yield;
      }
      for (let first = true; ; first = false) {
        const { part, shape, moves, skins } = kept.pop();
        if (!first) {
          now.set(shape);
          speed.set(moves);
          at.set(skins);
          pose(part);
          meet();
        }
        for (let k = 0; k < falls; k++) {
          step(raise + k);
          if (k % 6 === 5) yield;
        }
        brace(now, turns, .8);
        even(10);
        if (!(yield* clean()) && kept.length) continue;
        if (fabric.carried) {
          press();
          // Where the sheet would meet itself it goes less far, and a little further each time.
          for (let turn = 0; turn < 6; turn++) {
            const from = now.slice(), much = new Float64Array(size).fill(1);
            bow();
            const to = now.slice();
            for (let round = 0; round < 9; round++) {
              const crossed = yield* tangled(now, index);
              if (!crossed.size) break;
              for (const n of crossed) much[n] = 0;
              for (let ring = 0; ring < 8; ring++) for (let n = 0; n < size; n++) for (const m of beside[n]) much[n] = min(much[n], much[m] + .2);
              for (let i = 0; i < count; i++) now[i] = from[i] + (round < 8 && smoothstep(much[floor(i / 3)], 0, 1)) * (to[i] - from[i]);
              yield;
            }
          }
        }
        if (armhole.length) yield* round();
        //| if (fast) return { shape: now.slice(), part };
        return { shape: now, part };
      }
    };
  }

  // The turn that best explains a set of moves, found from the last one (Müller et
  // al., A Robust Method to Extract the Rotational Part of Deformations, 2016).
  // A turn is a quaternion, R its matrix by columns.
  const R = new Float64Array(9);
  function turned([x, y, z, w]) {
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
    R[0] = 1 - (yy + zz); R[1] = xy + wz; R[2] = xz - wy;
    R[3] = xy - wz; R[4] = 1 - (xx + zz); R[5] = yz + wx;
    R[6] = xz + wy; R[7] = yz - wx; R[8] = 1 - (xx + yy);
  }
  function nearestTurn(A, turn) {
    for (let pass = 0; pass < 12; pass++) {
      turned(turn);
      let x = 0, y = 0, z = 0, along = 1e-9;
      for (let c = 0; c < 9; c += 3) {
        x += R[c + 1] * A[c + 2] - R[c + 2] * A[c + 1]; y += R[c + 2] * A[c] - R[c] * A[c + 2]; z += R[c] * A[c + 1] - R[c + 1] * A[c];
        along += R[c] * A[c] + R[c + 1] * A[c + 1] + R[c + 2] * A[c + 2];
      }
      const by = 1 / abs(along);
      x *= by; y *= by; z *= by;
      const angle = sqrt(x * x + y * y + z * z);
      if (angle < 1e-6) break;
      const one = 1 / angle, s = Math.sin(angle / 2), a = x * one * s, b = y * one * s, c = z * one * s, d = Math.cos(angle / 2), [e, f, g, h] = turn;
      turn[0] = a * h + d * e + b * g - c * f;
      turn[1] = b * h + d * f + c * e - a * g;
      turn[2] = c * h + d * g + a * f - b * e;
      turn[3] = d * h - a * e - b * f - c * g;
      const long = 1 / sqrt(turn[0] * turn[0] + turn[1] * turn[1] + turn[2] * turn[2] + turn[3] * turn[3]);
      for (let k = 0; k < 4; k++) turn[k] *= long;
    }
  }

  // Unit normals of a sheet.
  function face(points, index, out) {
    out.fill(0);
    for (let k = 0; k < index.length; k += 3) {
      const a = 3 * index[k], b = 3 * index[k + 1], c = 3 * index[k + 2];
      const ax = points[a] - points[b], ay = points[a + 1] - points[b + 1], az = points[a + 2] - points[b + 2], cx = points[c] - points[b], cy = points[c + 1] - points[b + 1], cz = points[c + 2] - points[b + 2];
      const x = cy * az - cz * ay, y = cz * ax - cx * az, z = cx * ay - cy * ax;
      for (const v of [a, b, c]) { out[v] += x; out[v + 1] += y; out[v + 2] += z; }
    }
    for (let k = 0; k < out.length; k += 3) { const l = 1 / (hypot(out[k], out[k + 1], out[k + 2]) || 1); out[k] *= l; out[k + 1] *= l; out[k + 2] *= l; }
    return out;
  }

  // The stitches of all faces that pass through another, in short steps. Two faces that both
  // lie where the last check of this sheet found them need no second look.
  const checked = new WeakMap();
  function* tangled(P, index) {
    //| const fast = kernels.tangled(P, index);
    //| if (fast) return fast;
    const faces = index.length / 3, last = checked.get(index), met = [], still = [], moved = [], low = new Float64Array(3 * faces), high = new Float64Array(3 * faces), cell = v => floor(v / .02), out = new Set();
    const heads = new Int32Array(8192).fill(-1), nexts = [], items = [], seen = new Int32Array(faces).fill(-1);
    for (let f = 0; f < faces; f++) for (let c = 0; c < 3; c++) {
      const [x, y, z] = [P[3 * index[3 * f] + c], P[3 * index[3 * f + 1] + c], P[3 * index[3 * f + 2] + c]];
      low[3 * f + c] = min(x, y, z); high[3 * f + c] = max(x, y, z);
    }
    for (let f = 0; f < faces; f++) (last && stays(f) ? still : moved).push(f);
    function stays(f) {
      for (let k = 0; k < 9; k++) { const i = 3 * index[3 * f + floor(k / 3)] + k % 3; if (P[i] !== last.P[i]) return false; }
      return true;
    }
    // Whether the line from p to q goes through face f.
    function pierces(p, q, f) {
      const a = 3 * index[3 * f], b = 3 * index[3 * f + 1], c = 3 * index[3 * f + 2];
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const dx = P[q] - P[p], dy = P[q + 1] - P[p + 1], dz = P[q + 2] - P[p + 2], hx = dy * vz - dz * vy, hy = dz * vx - dx * vz, hz = dx * vy - dy * vx, det = ux * hx + uy * hy + uz * hz;
      if (abs(det) < 1e-16) return false;
      const sx = P[p] - P[a], sy = P[p + 1] - P[a + 1], sz = P[p + 2] - P[a + 2], u = (sx * hx + sy * hy + sz * hz) / det;
      if (u < 0 || u > 1) return false;
      const qx = sy * uz - sz * uy, qy = sz * ux - sx * uz, qz = sx * uy - sy * ux, v = (dx * qx + dy * qy + dz * qz) / det, w = (vx * qx + vy * qy + vz * qz) / det;
      return v >= 0 && u + v <= 1 && w >= 0 && w <= 1;
    }
    let count = 0;
    for (const f of moved.length ? still.concat(moved) : moved) {
      const look = count >= still.length;
      if (++count % 256 === 0) yield;
      for (let x = cell(low[3 * f]); x <= cell(high[3 * f]); x++) for (let y = cell(low[3 * f + 1]); y <= cell(high[3 * f + 1]); y++) for (let z = cell(low[3 * f + 2]); z <= cell(high[3 * f + 2]); z++) {
        const key = slot(x, y, z);
        for (let n = look ? heads[key] : -1; n >= 0; n = nexts[n]) {
          const g = items[n];
          if (g === f || seen[g] === f) continue;
          seen[g] = f;
          let apart = false;
          for (let c = 0; c < 3; c++) if (low[3 * f + c] > high[3 * g + c] || low[3 * g + c] > high[3 * f + c]) apart = true;
          for (let i = 0; i < 9 && !apart; i++) if (index[3 * f + i % 3] === index[3 * g + floor(i / 3)]) apart = true;
          if (apart) continue;
          for (let e = 0; e < 3; e++) if (pierces(3 * index[3 * f + e], 3 * index[3 * f + (e + 1) % 3], g) || pierces(3 * index[3 * g + e], 3 * index[3 * g + (e + 1) % 3], f)) {
            met.push(f, g);
            break;
          }
        }
        nexts.push(heads[key]);
        heads[key] = items.push(f) - 1;
      }
    }
    if (last) for (let k = 0; k < last.met.length; k += 2) if (stays(last.met[k]) && stays(last.met[k + 1])) met.push(last.met[k], last.met[k + 1]);
    for (const f of met) for (let j = 0; j < 3; j++) out.add(index[3 * f + j]);
    checked.set(index, { P: P.slice(), met });
    return out;
  }
  // Draws stitches that pass through each other towards those around them, a
  // little further out each time, until they lie in order. The blend with the
  // turns beside this one presses a crease less far or further, and stitches that
  // cross there need the same. More rounds than it takes leave them room. Each stitch moves as
  // far as it is `free`, and none goes in towards the skin against the normals `lit`.
  // `thick` is the cloth.
  function* unfold(place, own, crossed, { faces, beside, twins }, free, lit, thick) {
    const far = [];
    let loose = new Float64Array(beside.length), next = new Float64Array(place.length);
    //| const given = place, fast = kernels.take(beside, () => kernels.arena([...kernels.lined(beside), Uint32Array.from(twins.keys()), ...kernels.lined([...twins.values()]), loose, Float64Array.from(free), next, next, next, next, loose]));
    //| const [BesideAt, Beside, First, TwinsAt, Twins, Loose, Free, Lit, From, Next, Drawn, Last] = fast?.spots ?? [];
    //| if (fast) {
    //|   loose = fast.arrays[5].fill(0); next = fast.arrays[9]; place = fast.arrays[10];
    //|   fast.arrays[7].set(lit); place.set(given);
    //| }
    for (let k = 0; k < faces.length; k += 3) if ([0, 1, 2].some(j => [0, 1, 2].some(c => abs(place[3 * faces[k + j] + c] - own[3 * faces[k + j] + c]) > .02))) far.push(faces[k], faces[k + 1], faces[k + 2]);
    const loosen = ids => {
      let any = false;
      for (const n of ids) if (free[n]) { loose[n] = 1; any = true; }
      return any;
    };
    // Whether stitches cross where the cloth is pressed that far.
    const pressed = function* (share) {
      for (let k = 0; k < next.length; k++) next[k] = own[k] + share * (place[k] - own[k]);
      return loosen(yield* tangled(next, far));
    };
    let folded = loosen(crossed);
    if (!(yield* pressed(.8)) && !folded) {
      //| if (fast) kernels.give(beside, fast);
      return;
    }
    const from = place.slice();
    //| fast?.arrays[8].set(from);
    // Thin cloth that crosses beside this turn gets one round more. Further ones would
    // draw in the sleeve down to the elbow. Wadding and heavy wool keep their stand.
    const beyond = function* () { return thick < .01 && [yield* pressed(1.1), yield* pressed(.8)].includes(true); };
    for (let round = 0; round < 5 || round < 9 && folded || round < 6 && (yield* beyond()); round++) {
      next.set(place);
      const share = .75 + .04 * round;
      //| if (fast) fast.e.fit_loosen(...BesideAt, ...Beside, ...Loose, ...Last, share, 2 + round); else
      for (let ring = 0; ring < 2 + round; ring++) {
        const last = loose.slice();
        beside.forEach((near, n) => { for (const m of near) loose[n] = max(loose[n], min(1, share * last[m])); });
      }
      for (let pass = 0; pass < 12; pass++) {
        //| if (fast) fast.e.fit_draw(...BesideAt, ...Beside, ...First, ...TwinsAt, ...Twins, ...Loose, ...Free, ...Lit, ...From, ...Next, ...Drawn); else
        for (const [n, same] of twins) if (loose[n]) {
          const moved = [0, 1, 2].map(c => {
            const here = place[3 * n + c], mean = beside[n].reduce((sum, m) => sum + place[3 * m + c], 0) / beside[n].length;
            return here + free[n] * loose[n] * (mean - here) - from[3 * n + c];
          });
          const sink = min(0, moved.reduce((sum, d, c) => sum + d * lit[3 * n + c], 0));
          for (const twin of same) for (let c = 0; c < 3; c++) next[3 * twin + c] = from[3 * n + c] + moved[c] - sink * lit[3 * n + c];
        }
        //| if (!fast)
        place.set(next);
        if (pass % 3 === 2) yield;
      }
      folded = loosen(yield* tangled(place, faces));
      yield;
    }
    //| if (fast) { given.set(place); kernels.give(beside, fast); }
  }
  // One turn of the arm in one go, with the joints at each step of the way.
  function solve({ sheet, frames, rise }) {
    const turn = shoulderShell(sheet)(part => frames[part * raise - 1], rise);
    let step;
    do step = turn.next(); while (!step.done);
    return step.value;
  }
  return { around, face, held, pick, raise, shoulderShell, skinned, smoothstep, solve, tangled, unfold };
}
const own = shoulderWork();
export const { around, face, held, pick, raise, skinned } = own, shoulderShell = (...all) => faster(own).shoulderShell(...all), tangled = (...all) => faster(own).tangled(...all), unfold = (...all) => faster(own).unfold(...all);
export const shoulderCrew = crewOf(shoulderWork, null, 'shoulderWork');
