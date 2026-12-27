// The bare feet of a posed adult, read once from the skin: where heel, arch, ball
// and the joints of each toe lie, and what of it belongs to every point. Lengths are in
// millimetres in the bind pose, x from the inner to the outer side, y up from the
// floor and z towards the toes, as in ../feet/anatomy.mjs.
import { plain } from '../geometry.mjs';
import { legSkin, readFoot, toeSides } from '../feet/anatomy.mjs';

const { max, min, hypot, exp } = Math;
export const SIDES = ['l', 'r'];
const smooth = (a, b, x) => { const t = max(0, min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + t * (b - a);
// Nothing above this height moves.
const HIGH = 130;
// Joints along a toe, as shares of its free length in front of the web.
const BENDS = [[.42], [.35, .68], [.35, .68], [.35, .68], [.35, .68]];

// The points as the base has them, without nails, folds or any shape: finer
// levels put a point halfway between two others.
function bare({ attributes: { position }, userData: { fullPosition = position, sourceVertexCount: first = position.count, sourceEdges = [], reshaped } }) {
  const out = Float64Array.from(plain(fullPosition));
  for (const [i, way] of reshaped ?? []) for (let k = 0; k < 3; k++) out[3 * i + k] -= way[k];
  sourceEdges.forEach(([a, b], n) => { for (let k = 0; k < 3; k++) out[3 * (first + n) + k] = (out[3 * a + k] + out[3 * b + k]) / 2; });
  return out;
}
// The points as they are drawn, before joints move them.
function drawn({ geometry, morphTargetInfluences = [] }) {
  const out = Float64Array.from(plain(geometry.attributes.position));
  (geometry.morphAttributes.position ?? []).forEach((target, m) => {
    const weight = morphTargetInfluences[m];
    if (!weight) return;
    const by = plain(target);
    for (let i = 0; i < out.length; i++) out[i] += weight * by[i];
  });
  return out;
}

// The landmarks of a foot on the plain base, and where the shape of this person has taken them.
function landmarks(skin, now) {
  const foot = readFoot(skin), sides = toeSides(skin, foot), { heel, length, toes, webs, edge, top } = foot, { places } = skin;
  const carry = (point, reach, own = () => true) => {
    const way = [0, 0, 0];
    let all = 0;
    places.forEach((p, i) => {
      const d = hypot(p[0] - point[0], p[1] - point[1], p[2] - point[2]);
      if (d > 4 * reach || !own(i)) return;
      const w = exp(-.5 * (d / reach) ** 2) + 1e-9;
      all += w;
      for (let k = 0; k < 3; k++) way[k] += w * (now[i][k] - p[k]);
    });
    return point.map((v, k) => v + (all ? way[k] / all : 0));
  };
  const rims = Array.from({ length: 21 }, (_, k) => [false, true].map(outer => edge(outer, max(.04, min(.96, k / 20))))), crests = Array.from({ length: 21 }, (_, k) => top(max(.02, min(.98, k / 20))));
  const along = (list, t) => { const at = 20 * max(0, min(.9999, t)), k = Math.floor(at); return [list[k], list[k + 1], at - k]; };
  const rim = t => { const [a, b, u] = along(rims, t); return [lerp(a[0], b[0], u), lerp(a[1], b[1], u)]; };
  const crest = t => { const [a, b, u] = along(crests, t); return min(80, lerp(a, b, u)); };
  const shaped = toes.map((toe, k) => {
    const own = i => places[i][2] > max(webs[k - 1]?.[2] ?? 0, webs[k]?.[2] ?? 0) && (!k || sides[k - 1][i] === 1) && (k === 4 || sides[k][i] === 0);
    const middle = s => { const z = toe.joint[2] + s * toe.along[1], piece = toe.pieces.reduce((a, b) => Math.abs(b.z - z) < Math.abs(a.z - z) ? b : a); return [toe.joint[0] + s * toe.along[0], piece.y, z]; };
    const web = max(...webs.flatMap((p, gap) => gap === k || gap === k - 1 ? [(p[0] - toe.joint[0]) * toe.along[0] + (p[2] - toe.joint[2]) * toe.along[1]] : []));
    const bends = BENDS[k].map(share => lerp(web, toe.reach, share)), points = [carry(toe.joint, 12), ...bends.map(s => carry(middle(s), 5, own)), carry(middle(toe.reach - 2), 4, own)];
    // Each piece of the toe turns about a level axis across its own way.
    const ways = points.slice(1).map((p, j) => { const x = p[0] - points[j][0], z = p[2] - points[j][2], size = hypot(x, z) || 1; return [x / size, z / size]; });
    const pad = carry(middle(toe.reach - (k ? 11 : 17)), 6, own);
    return { ...toe, bends, points: points.slice(0, -1), ways, pad };
  });
  const middle = t => { const [a, b] = rim(t); return carry([(a + b) / 2, 4, heel + t * length], 12); };
  return { foot, sides, heel, length, webs, toes: shaped, rim, crest, pads: { heel: middle(.13), ball: middle(.7) }, wide: [.13, .7].map(t => (rim(t)[1] - rim(t)[0]) / 2) };
}

// Which toe skin belongs to: hard in front of the webs, shared behind them.
function shares({ toes, webs }, [x, , z], gap) {
  const over = webs.map((web, k) => {
    const a = toes[k], b = toes[k + 1], mid = z > web[2] ? web[0] : (a.joint[0] + a.along[0] / a.along[1] * (z - a.joint[2]) + b.joint[0] + b.along[0] / b.along[1] * (z - b.joint[2])) / 2;
    const soft = smooth(-9, 9, x - lerp(mid, web[0], smooth(web[2] - 14, web[2], z)));
    return gap[k] < 0 ? soft : lerp(soft, gap[k], smooth(web[2], web[2] + (k < 3 ? 7 : 5), z));
  });
  let left = 1;
  return [...over.map(t => { const w = left * (1 - t); left *= t; return w; }), left];
}

const BONES = ['calf_', 'foot_', 'ball_'];
// Everything a solver asks of the points `ids` of one mesh, side by side in plain arrays.
function table(mesh, ids, count) {
  const make = n => new Float64Array(n * count);
  return { mesh, ids, count, rest: make(3), t: make(1), across: make(1), high: make(1), toe: make(5), along: make(5), front: make(1), bone: make(3), moved: make(3) };
}
function carried({ geometry: { attributes: { skinIndex, skinWeight } }, skeleton }, i, side, out, at) {
  let sum = 0;
  for (let j = 0; j < skinIndex.itemSize; j++) {
    const name = skeleton.bones[skinIndex.getComponent(i, j)].name, w = skinWeight.getComponent(i, j), k = BONES.findIndex(start => name === start + side);
    // Helper joints of the shin turn with it.
    if (w) out[at + max(0, k)] += w, sum += w;
  }
  for (let k = 0; k < 3; k++) out[at + k] /= sum || 1;
}

/**
 * The feet of a figure: `{ sides: { l, r }, floor }`, each side with its landmarks and one
 * table for every mesh that shows it, the finest first. Null when shoes or socks hide them.
 */
export function readBareFeet(figure) {
  const skins = [...new Set(figure.lod.flat())].filter(mesh => mesh.material.name === 'Human_skin'), nails = figure.lod[0].find(mesh => mesh.name === 'LOD0_toenails');
  const [finest] = skins, { attributes: { position }, userData, index } = finest.geometry, first = userData.sourceVertexCount ?? position.count;
  const whole = userData.sourceFull ?? userData.sourceIndex ?? userData.fullIndex ?? index, was = bare(finest.geometry), now = drawn(finest);
  let ground = Infinity, floor = Infinity;
  for (let i = 0; i < first; i++) ground = min(ground, was[3 * i + 1]);
  const shown = new Uint8Array(position.count);
  for (const i of index.array) shown[i] = 1;
  shown.forEach((yes, i) => { if (yes) floor = min(floor, now[3 * i + 1]); });
  const out = {}, bind = finest.skeleton.boneInverses, sideOf = side => Math.sign(bind[finest.skeleton.bones.findIndex(({ name }) => name === 'foot_' + side)].clone().invert().elements[12]);
  for (const side of SIDES) {
    const sign = sideOf(side), skin = legSkin(was.subarray(0, 3 * first), whole, sign, ground), ends = readFoot(skin).toes.map(({ tip }) => tip);
    const seen = [];
    skin.of.forEach((at, i) => { if (at >= 0) seen[at] ||= shown[i]; });
    if (!ends.every(tip => seen[skin.places.indexOf(tip)])) return null;
    out[side] = { side, sign, skin };
  }
  const place = (points, i, sign) => [1e3 * sign * points[3 * i], 1e3 * (points[3 * i + 1] - floor), 1e3 * points[3 * i + 2]];
  for (const side of SIDES) {
    const own = out[side], { sign, skin } = own, shaped = [];
    skin.of.forEach((at, i) => { if (at >= 0) shaped[at] = place(now, i, sign); });
    Object.assign(own, landmarks(skin, shaped), { tables: [] });
    for (const mesh of skins) {
      const { geometry } = mesh, from = mesh === finest ? was : bare(geometry), to = mesh === finest ? now : drawn(mesh), full = geometry.userData.fullIndex ?? geometry.index;
      const leg = legSkin(from, full, sign, ground), gaps = toeSides(leg, own.foot), ids = [];
      leg.of.forEach((at, i) => { if (at >= 0 && leg.places[at][1] < HIGH) ids.push(i); });
      const t = table(mesh, Uint32Array.from(ids), ids.length);
      ids.forEach((i, n) => {
        const at = leg.of[i], p = leg.places[at], share = shares(own, p, gaps.map(gap => gap[at])), z = (p[2] - own.heel) / own.length, [inner, outer] = own.rim(z);
        t.rest.set(place(to, i, sign), 3 * n);
        t.t[n] = z;
        t.across[n] = max(0, min(1, (p[0] - inner) / (outer - inner)));
        t.high[n] = p[1] / own.crest(z);
        own.toes.forEach(({ joint, along }, k) => {
          t.toe[5 * n + k] = share[k];
          t.along[5 * n + k] = (p[0] - joint[0]) * along[0] + (p[2] - joint[2]) * along[1];
          t.front[n] += share[k] * smooth(0, 26, t.along[5 * n + k]);
        });
        carried(mesh, i, side, t.bone, 3 * n);
      });
      own.tables.push(t);
    }
    // A nail goes with the last bone of its toe.
    if (nails) {
      const { position } = nails.geometry.attributes, each = position.count / 10, start = side === 'l' ? 0 : 5 * each, ids = Uint32Array.from({ length: 5 * each }, (_, n) => start + n), t = table(nails, ids, ids.length), points = plain(position);
      ids.forEach((i, n) => {
        const k = Math.floor(n / each);
        t.rest.set(place(points, i, sign), 3 * n);
        t.t[n] = 1;
        t.across[n] = k / 4;
        t.high[n] = 1;
        t.toe[5 * n + k] = 1;
        t.along[5 * n + k] = own.toes[k].reach - 6;
        t.front[n] = 1;
        t.bone[3 * n + 2] = 1;
      });
      own.tables.push(Object.assign(t, { nails: true }));
    }
    for (const t of own.tables) t.ids.forEach((i, n) => { t.moved.set(t.rest.subarray(3 * n, 3 * n + 3), 3 * n); });
    delete own.skin;
    delete own.foot;
    delete own.sides;
  }
  return { sides: out, floor };
}
