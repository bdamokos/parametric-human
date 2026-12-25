// Toenails: the plates, the folds of skin and the paint of the fingernails
// (../hands/nail-art.mjs) on ten beds of the feet. A bed is found once on the skin
// of the base, where every toe lies straight, and goes with its toe from there.
import { Matrix3, Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { plain } from '../geometry.mjs';
import { layPlates } from '../hands/nail-art.mjs';
import { flatten, nailForm, smooth } from '../hands/nail-forms.mjs';
import { layBed } from '../hands/landmarks.mjs';
import { describeNails, nailOptions, readNails, upTo } from '../hands/nail-look.mjs';
import { mixSeed } from '../population/math.mjs';
import { personOf, skinTraits } from '../skin.mjs';
import { roundEnd } from './round.mjs';
import { TOES, legSkin, readFoot, toeSides } from './anatomy.mjs';

const { max, min, abs, ceil } = Math;
const TOENAILS = ['l', 'r'].flatMap(side => TOES.map(toe => toe + '_' + side));
const { gloss, color, chips, grown } = nailOptions;
const KIND = { field: 'toenails', digits: TOES, names: TOENAILS, options: { length: upTo(0, 8, ' mm'), gloss, color, chips, grown } };

/** The recipe field `toenails`, checked and worked out for each of the ten. */
export const readToenails = (given, seed) => readNails(given, seed, KIND);

// For each toe, from big to little: the share of its width that the nail covers,
// the way from the tip back to the cuticle and to the end of the bed in millimetres,
// how much of the moon shows and how uneven the free edges are.
const WIDE = [.74, .8, .78, .78, .64], BASE = [16.3, 9.6, 8.8, 8, 7], EDGE = [2.6, 1.9, 1.8, 1.7, 1.6], MOON = [.55, .15, 0, 0, 0], AHEAD = [-.3, -.4, -.3, -.4, -.4];
// Flatter and squarer than a fingernail, cut nearly straight across.
const CUT = { arc: .2, corner: .16, short: 1.3, bow: .1, round: .16, arch: .12, lift: .2 };
const LITTLE = { ...CUT, arc: .5, corner: .25, bow: .3, round: .36 };
// Where the round end of a toe begins and how long its cap is, from the tip in millimetres.
const ROUND = [29, 20, 18, 15, 12], CAP = [10.5, 7.4, 7, 6.6, 6.2];
// How long the skin takes to turn into the round end, how much a pad gives on the floor, and how softly its rim leaves it.
const BLEND = 7, PRESS = .8, SOFT = 1.2;
// Half a nail in the units of its bed, so that folds and edges are as fine as the nail.
const HALF = 5;
// The steepest that a nail goes down towards its edge.
const STEEP = -.26;
// Level from side to side: the skin comes up to a nail that lies on a crooked toe.
// The big one and its neighbour follow the slope of their toe.
const PLANE = (u, v) => [1, v, u * u, v * v], SLOPE = (u, v) => [1, u, v, u * u, v * v];

// Points spread over triangles, about one for every square of `apart`, as [x, y, z, way up].
function spread(points, faces, apart) {
  const out = [], a = new Vector3(), b = new Vector3(), c = new Vector3(), n = new Vector3(), p = new Vector3();
  for (const f of faces) {
    [a, b, c].forEach((v, k) => v.copy(points[f[k]]));
    n.copy(b).sub(a).cross(p.copy(c).sub(a)).normalize();
    const steps = max(1, min(12, ceil(max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / apart)));
    for (let i = 0; i < steps; i++) for (let j = 0; j < steps - i; j++) {
      const s = (i + 1 / 3) / steps, t = (j + 1 / 3) / steps;
      p.copy(a).multiplyScalar(1 - s - t).addScaledVector(b, s).addScaledVector(c, t);
      out.push([p.x, p.y, p.z, n.z]);
    }
  }
  return out;
}

// The toe of every vertex of the base, and the frame of each bed on it, in metres.
const known = new WeakMap();
function bedsOf(geometry) {
  const source = geometry.userData.fullPosition ?? geometry.attributes.position, index = geometry.userData.fullIndex ?? geometry.index;
  if (known.has(source)) return known.get(source);
  const points = plain(source), beds = [];
  let floor = Infinity;
  for (let i = 1; i < points.length; i += 3) floor = min(floor, points[i]);
  for (const side of [1, -1]) {
    const skin = legSkin(points, index, side, floor), foot = readFoot(skin), sides = toeSides(skin, foot), { webs } = foot;
    foot.toes.forEach((toe, k) => {
      const free = max(webs[k - 1]?.[2] ?? 0, webs[k]?.[2] ?? 0), mine = skin.places.map((p, i) => p[2] > free && (!k || sides[k - 1][i] === 1) && (k === 4 || sides[k][i] === 0));
      const vertices = [];
      skin.of.forEach((at, i) => { if (at >= 0 && mine[at]) vertices.push(i); });
      const at = skin.places.map(([x, y, z]) => new Vector3(side * x, y, z)), faces = skin.faces.filter(f => f.every(i => mine[i]));
      // The nail faces the way of the skin under it, and runs along the toe.
      const y = new Vector3(side * toe.along[0], 0, toe.along[1]), z = new Vector3(0, 1, 0), x = new Vector3(), tip = new Vector3(side * toe.tip[0], toe.tip[1], toe.tip[2]);
      const local = [], q = new Vector3();
      let end = 0, middle = 0, wide = 0;
      for (let pass = 0; pass < 4; pass++) {
        y.addScaledVector(z, -y.dot(z)).normalize();
        x.crossVectors(y, z);
        at.forEach((p, i) => {
          q.copy(p).sub(tip);
          local[i] = new Vector3(q.dot(x), q.dot(y), q.dot(z));
        });
        end = max(...local.filter((_, i) => mine[i]).map(p => p.y));
        // The nail keeps to what both its root and its end have room for, as toes round off to one side.
        const rings = [.35, .8].map(t => local.filter((p, i) => mine[i] && abs(p.y - end + BASE[k] * t) < 2.5).map(p => p.x)).filter(ring => ring.length > 3);
        const [low, high] = [max(...rings.map(ring => min(...ring))), min(...rings.map(ring => max(...ring)))];
        [middle, wide] = [(low + high) / 2, high - low];
        if (pass === 3) break;
        // The slope of the back of the toe under the nail, along it only: a nail lies level from side to side.
        const under = spread(local, faces, 1.5).filter(([px, py, , up]) => up > .3 && abs(px - middle) < .3 * wide && py < end - EDGE[k] && py > end - BASE[k]);
        const mean = [0, 1, 2].map(j => under.reduce((sum, v) => sum + v[j], 0) / under.length), slope = under.reduce((sum, v) => sum + (v[1] - mean[1]) * (v[2] - mean[2]), 0) / under.reduce((sum, v) => sum + (v[1] - mean[1]) ** 2, 0);
        z.addScaledVector(y, -slope).normalize();
        // The end of a bent toe looks far down, its nail less so.
        z.y = max(z.y, .88);
        z.normalize();
      }
      // The points that carry the bed: the upper part of the last joint.
      const carry = vertices.filter(i => { const p = local[skin.of[i]]; return p.y > end - BASE[k] - 5 && skin.places[skin.of[i]][1] > 6; });
      // The skin that gets finer triangles, and where the free part of the toe ends.
      const ends = vertices.filter(i => { const p = local[skin.of[i]]; return p.y > end - ROUND[k] - 4 && skin.places[skin.of[i]][1] > 1; });
      const border = new Set(skin.faces.filter(f => f.some(i => mine[i]) && f.some(i => !mine[i])).flat().filter(i => mine[i])), rim = vertices.filter(i => border.has(skin.of[i]));
      beds.push({ toe: k, side, floor, vertices, carry, ends, rim, half: WIDE[k] * wide / 2, base: end - BASE[k], edge: end - EDGE[k], end, x, y, z,
        origin: tip.clone().addScaledVector(x, middle).multiplyScalar(1e-3).setY((tip.y + middle * x.y) / 1e3 + floor) });
    });
  }
  known.set(source, beds);
  return beds;
}

/** The ten beds on the skin at `points`, with the way into the frame of each, for ../hands/nails.mjs. */
export function toenailSeats(mesh, points = fittedPositions(mesh)) {
  const { geometry, skeleton } = mesh, start = plain(geometry.userData.fullPosition ?? geometry.attributes.position), index = geometry.userData.fullIndex ?? geometry.index;
  const seats = bedsOf(geometry).map(bed => {
    // How the toe has turned and grown since: the straight map that fits its end best.
    const from = new Vector3(), to = new Vector3(), p = new Vector3(), q = new Vector3(), n = bed.carry.length;
    for (const i of bed.carry) from.add(p.fromArray(start, 3 * i)), to.add(q.fromArray(points, 3 * i));
    from.divideScalar(n);
    to.divideScalar(n);
    const A = new Matrix3().set(0, 0, 0, 0, 0, 0, 0, 0, 0), B = A.clone();
    for (const i of bed.carry) {
      p.fromArray(start, 3 * i).sub(from);
      q.fromArray(points, 3 * i).sub(to);
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
        A.elements[3 * c + r] += p.getComponent(r) * p.getComponent(c);
        B.elements[3 * c + r] += q.getComponent(r) * p.getComponent(c);
      }
    }
    const map = B.multiply(A.invert()), z = new Vector3(), y = bed.y.clone().applyMatrix3(map), x = bed.x.clone().applyMatrix3(map), across = min(1.03, x.length()), along = max(.96, y.length());
    y.normalize();
    // A bent toe looks at the floor, its nail does not.
    y.y = max(y.y, STEEP);
    y.normalize();
    x.addScaledVector(y, -x.dot(y)).normalize();
    z.crossVectors(x, y);
    const unit = 1e-3 * bed.half * across / HALF, origin = bed.origin.clone().sub(from).applyMatrix3(map).add(to), k = 1e-3 / unit * along;
    // The frame starts at the root of the toe's end, so that the nail lies ahead of it.
    const back = 24, at = origin.addScaledVector(y, -back * unit).multiplyScalar(1 / unit), toBind = mesh.bindMatrix.clone(), lowest = 1e3 * bed.floor;
    const local = i => { p.fromArray(points, 3 * i).applyMatrix4(toBind).divideScalar(unit).sub(at); return new Vector3(p.dot(x), p.dot(y), p.dot(z)); };
    const own = new Set(bed.vertices), places = new Map(bed.vertices.map(i => [i, local(i)])), faces = [];
    bed.sample ??= [];
    if (!bed.sample.length) for (let f = 0; f < index.count; f += 3) if (own.has(index.getX(f)) && own.has(index.getX(f + 1)) && own.has(index.getX(f + 2))) bed.sample.push([index.getX(f), index.getX(f + 1), index.getX(f + 2)]);
    for (const f of bed.sample) faces.push(f.map(i => places.get(i)));
    const frame = { centre: 0, half: HALF, base: back + bed.base * k, edge: back + bed.edge * k };
    const mm = 1 / (1e3 * unit), skin = spread(faces.flat(), faces.map((_, i) => [3 * i, 3 * i + 1, 3 * i + 2]), .8), tip = max(...[...places.values()].map(v => v.y)), root = max(...bed.rim.map(i => places.get(i).y));
    // One round surface for the end of the toe, and the bed on its back.
    const begin = max(root + .5 * mm, tip - ROUND[bed.toe] * mm), round = roundEnd(skin, { from: begin, cap: CAP[bed.toe] * mm, press: PRESS * mm });
    // The nail lies in the middle of it, as far from its tip on every foot.
    const ahead = tip - EDGE[bed.toe] * mm - frame.edge;
    frame.base += ahead;
    frame.edge += ahead;
    const centre = round.sliceAt((frame.base + frame.edge) / 2).x;
    frame.centre = centre;
    const rows = [];
    for (let u = -1.1; u <= 1.1; u += .1) for (let v = -.1; v <= 1; v += .05) { const px = centre + u * HALF, py = frame.base + v * (frame.edge - frame.base); rows.push([px, py, round.back(px, py), 1]); }
    // The floor in the frame of the nail: how high a point lies over it.
    const high = v => ((v[0] + at.dot(x)) * x.y + (v[1] + at.dot(y)) * y.y + (v[2] + at.dot(z)) * z.y) * unit * 1e3 - lowest;
    const onto = v => {
      const share = smooth(begin, begin + BLEND * mm, v[1]);
      if (!share) return v;
      const to = round.onto(v), h = high(to), lift = h < SOFT ? ((h < -SOFT ? 0 : (h + SOFT) ** 2 / (4 * SOFT)) - h) * mm : 0;
      return [x, y, z].map((axis, j) => v[j] + share * (to[j] + lift * axis.y - v[j]));
    };
    const uneven = v => smooth(begin - 10 * mm, begin - 4 * mm, v[1]) * (1 - smooth(begin + (BLEND - 1) * mm, begin + (BLEND + 3) * mm, v[1]));
    const joint = skeleton.bones.findIndex(bone => bone.name === 'ball_' + (bed.side > 0 ? 'l' : 'r'));
    const seat = { bed: { digit: TOES[bed.toe], cut: bed.toe < 4 ? CUT : LITTLE, give: 3.2, even: max(8, (bed.toe > 3 ? .013 : .009) / unit), joint: { p: at, hinge: { index: joint } }, x, y, z, ...frame, tip, onto, uneven, ...layBed(rows, frame, bed.toe < 2 ? SLOPE : PLANE) },
      unit, toHand: toBind, back: toBind.clone().invert(), toe: bed.toe };
    // Points that finer levels put between those of the base belong to the toe of both their ends.
    seat.own = ({ attributes: { position }, userData: { sourceVertexCount: first = position.count, sourceEdges = [] } }) => {
      const on = new Uint8Array(position.count);
      for (const i of bed.vertices) on[i] = 1;
      sourceEdges.forEach(([a, b], i) => { on[first + i] = on[a] && on[b]; });
      const list = [];
      on.forEach((yes, i) => { if (yes) list.push(i); });
      return list;
    };
    return seat;
  });
  return seats;
}

/** Whether a vertex lies on the end of a toe, where the skin round a nail needs finer triangles. */
export function onToeEnds({ geometry }) {
  const on = new Set(bedsOf(geometry).flatMap(({ ends }) => ends));
  return i => on.has(i);
}

// Install on a figure in its fitted bind pose.
export function* installToenails(figure, { toenails, age }) {
  const { seed, each } = readToenails(toenails, skinTraits({}, personOf(figure.recipe)).seed), body = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  if (!figure.atLeast('skin', 'mapped') || !body?.geometry.attributes.uv || !figure.bones.ball_l) return {};
  // Past sixty the plates grow thicker, duller and yellower, with coarser ridges.
  const old = smooth(60, 88, age ?? 0), seats = toenailSeats(body);
  yield;
  const nails = seats.map((seat, k) => {
    const name = TOENAILS[k], millimetre = 1e3 * seat.unit, own = mixSeed(seed, 40 + k), look = each[name], { bed, toe } = seat;
    if (toenails.gloss === undefined && !look.painted) look.gloss = .32 - .2 * old;
    seat.bed = { ...bed, thick: (toe ? .4 : .6) + .5 * old, cut: { ...bed.cut, lift: CUT.lift + .35 * old } };
    const form = nailForm(seat.bed, { ...look, length: look.length / millimetre, grown: look.grown / millimetre }, own);
    return { ...seat, name, digit: toe, look, millimetre, form, flat: flatten(form, millimetre), seed: own, phase: 4 * k, moon: MOON[toe], ahead: AHEAD[toe], ridges: 1 + 1.6 * old };
  });
  return yield* layPlates(figure, body, nails, { name: 'toenails', described: describeNails(toenails, seed), yellow: old, quiet: .45 });
}
