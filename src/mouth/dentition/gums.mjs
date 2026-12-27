// The gums around teeth that moved. The sheet follows the necks, runs evenly
// through the space between two teeth, and closes to a ridge where one is gone. Its
// margin runs in rounded arches over the necks.
import { Vector3 } from 'three';
import { archOf, axesOf } from './arrange.mjs';
import { reliefOf } from './crowns.mjs';

const MM = .001;
// How far the points between two teeth reach down, in heights of the crown, for
// back and for front teeth: in the bases, and here.
const DART = [.26, .46], POINT = [.15, .31];
// The rounded lip of the margin: height over its lowest line in mm, by zone.
const LIP = [[.38, 1.5], [.43, .45], [.46, -.05], [.48, .6], [.52, .6], [.54, -.05], [.57, .5]];
// How far the sheet stands out from the enamel there, in mm: full gums that roll
// in at the margin and go under it.
const ROLL = [[.38, .55], [.417, .52], [.43, .47], [.437, .43], [.445, .35], [.453, .22], [.46, .12], [.465, -.05], [.475, -.7]];
const along = (line, zone) => {
  const k = Math.min(line.length - 1, Math.max(1, line.findIndex(([z]) => z >= zone) >>> 0)), [a, x] = line[k - 1], [b, y] = line[k];
  return x + (y - x) * Math.min(1, Math.max(0, (zone - a) / (b - a)));
};
// The margin from the middle of a tooth (0) to where two meet (1), as the share of
// the way down to the tip of the point and how steep it is: an arch round the neck
// that ends in a blunt tip.
const TIP = .45, ARCH = 2.2;
const archAt = g => {
  const past = Math.max(0, g - 1 + TIP), top = 1 - TIP / 2, x = (g - past * past / (2 * TIP)) / top;
  return [x ** ARCH, ARCH * x ** (ARCH - 1) * (1 - past / TIP) / top];
};
// A place across a crown, held short of its sides without a corner.
const within = x => Math.abs(x) < .7 ? x : Math.sign(x) * (.95 - .25 * Math.exp((.7 - Math.abs(x)) / .25));
export const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
// Place across the sheet, from the fold under the lip (0) over the margins of the
// neck (.46 and .54) to the midline of the palate or the floor (1).
export const zoneAt = (uv, i) => (((1 - uv.getY(i)) % .5) - .002) / .496;

/**
 * Move `points` (flat, fitted bind space) with the crowns. `upper(i)` tells the
 * jaw of a vertex, `recession` how far age has drawn the margin back, in mm, and
 * `years` the share of the years that wear teeth.
 * Returns how much of a ridge each vertex has become, and the way to the lip there.
 */
export function fitGums(points, uv, crowns, matrices, upper, { gone, recession, years, tilt }) {
  const axes = axesOf(tilt), { up } = axes, ridge = new Float32Array(uv.count), front = new Float32Array(3 * uv.count), p = new Vector3(), a = new Vector3(), b = new Vector3();
  for (const jaw of [1, -1]) {
    const own = crowns.filter(crown => crown.jaw === jaw), arch = archOf(own, axes);
    const row = own.map(crown => ({ crown, matrix: matrices.get(crown), back: matrices.get(crown).clone().invert(), relief: reliefOf(crown), at: arch.nearest(crown.centre)[0], neck: crown.centre.clone().addScaledVector(crown.up, crown.height / 2) }))
      .sort((x, y) => x.at - y.at);
    for (let i = 0; i < uv.count; i++) {
      if (upper(i) !== (jaw > 0)) continue;
      p.fromArray(points, 3 * i);
      const [s, far] = arch.nearest(p), zone = zoneAt(uv, i);
      let k = row.findIndex(({ at }) => at > s);
      k = k < 0 ? row.length : k;
      const before = row[Math.max(0, k - 1)], after = row[Math.min(row.length - 1, k)], share = before === after ? 0 : (s - before.at) / (after.at - before.at);
      const t = smooth(.15, .85, share), deep = jaw * (p.dot(up) - before.neck.dot(up) * (1 - share) - after.neck.dot(up) * share) / MM;
      let hold = (1 - smooth(.5, 6.5, deep)) * (1 - smooth(6, 14, far / MM)) * smooth(.05, .32, zone);
      if (zone > .27 && zone < .9) for (const { crown } of row) {
        if (!gone.has(crown.number)) continue;
        const side = a.copy(p).sub(crown.centre).dot(crown.along), x = side / (.5 * crown.width);
        if (Math.abs(x) > 1.4 || Math.abs(a.dot(crown.out)) > 2 * crown.depth) continue;
        const beside = row[row.findIndex(entry => entry.crown === crown) + (x * (crown.side === 'l' ? 1 : -1) > 0 ? 1 : -1)]?.crown;
        // The bone has gone with the root: the ridge is thin and a little sunken,
        // and stands highest next to the neighbours that still hold it.
        const near = 1 - smooth(1, beside && gone.has(beside.number) ? 1.2 : 1.4, Math.abs(x)), w = near * smooth(.27, .36, zone) * (1 - smooth(.58, .66, zone));
        const u = Math.max(-1, Math.min(1, (.5 - zone) / .13)), front = crown.number % 10 < 4;
        const half = crown.depth * (front ? .46 : .4), across = Math.sin(.5 * Math.PI * u) * half - (front ? .05 : 0) * crown.depth;
        // It closes a little below the neck, with a dip in the middle.
        const crest = crown.height / 2 - (2.9 + .9 * Math.min(1, x * x)) * MM, height = crest + 3.4 * (1 - Math.cos(.5 * Math.PI * u)) * MM;
        a.copy(crown.centre).addScaledVector(crown.along, side).addScaledVector(crown.out, across).addScaledVector(crown.up, height);
        p.lerp(a, w);
        // No papilla is left on the side of the palate or the tongue either.
        const low = crest - a.copy(p).sub(crown.centre).dot(crown.up);
        if (zone > .52 && low > 0) p.addScaledVector(crown.up, near * low);
        ridge[i] = Math.max(ridge[i], w);
      }
      hold += (1 - hold) * ridge[i];
      a.copy(p).applyMatrix4(before.matrix).sub(p);
      b.copy(p).applyMatrix4(after.matrix).sub(p);
      const offset = b.clone().sub(a), apart = Math.max(0, offset.dot(arch.direction((before.at + after.at) / 2)) / MM), aside = offset.length() / MM - apart;
      p.addScaledVector(a.lerp(b, t), hold);
      if (before !== after) {
        // Where the margin runs: 0 at the middle of a tooth, 1 where two teeth meet.
        const meet = before.crown.width / (before.crown.width + after.crown.width), near = share < meet ? before : after;
        const g = share < meet ? share / meet : (1 - share) / (1 - meet);
        // A canine and the tooth behind it share a point of a size in between.
        const ahead = [before, after].reduce((sum, { crown }) => sum + (crown.number % 10 < 4 ? .5 : 0), 0), sized = ([back, front]) => back + (front - back) * ahead;
        const tall = before.crown.height * (1 - share) + after.crown.height * share;
        // A rounded arch over the neck and a short, blunt point. It gets lower with
        // the years, and between teeth that stand apart it is a broad, low bridge.
        const open = gone.has(before.crown.number) || gone.has(after.crown.number), reach = (open ? .4 : 1) * sized(POINT) * (1 - .55 * years) / (1 + .12 * apart), [arc, slope] = archAt(g);
        // The roll keeps its width where the margin runs down steeply to a point.
        const half = (share < meet ? meet : 1 - meet) * (after.at - before.at), steep = tall * reach * slope / half, stretch = zone < .46 ? Math.min(2.2, Math.hypot(1, steep)) : 1, lip = along(LIP, zone) * stretch;
        const lower = tall * reach * arc - MM * (recession + Math.min(1.2, .4 * aside) * g * g), line = tall * sized(DART) * g ** 2.8 - lower;
        // The margin itself goes to its new line. What lies above it follows less
        // and less, so that the sheet never folds.
        const edge = smooth(.33, .40, zone) * (1 - smooth(.57, .62, zone)), follow = line * (1 - smooth(1.5, 9, deep)) * (1 - smooth(.62, .85, zone)) * smooth(.12, .3, zone);
        let rise = edge * (MM * (lip - deep) - .05 * tall - lower) + (1 - edge) * follow;
        // Nor may a long point of the base hang over the new margin.
        if (zone < .4) rise += Math.max(0, MM * (LIP[0][1] * stretch + 12 * (.38 - zone) - deep) - .05 * tall - lower - rise) * smooth(.2, .3, zone);
        p.addScaledVector(up, jaw * (1 - ridge[i]) * rise);
        // On the lip side the margin lies as a thin skin on the enamel and sinks with
        // it between the teeth, where the point runs out to nothing. The rows behind it
        // end inside the tooth.
        const roll = along(ROLL, zone), skin = roll > .08 ? .08 + (roll - .08) * (1 - .8 * smooth(.45, 1, g)) : roll;
        const face = smooth(.3, .42, zone) * (1 - smooth(.5, .56, zone)) * (1 - ridge[i]);
        if (face > 0) {
          const other = smooth(-.12, .12, share - meet), reach = [];
          a.copy(before.crown.out).multiplyScalar(1 - other).addScaledVector(after.crown.out, other).normalize().toArray(front, 3 * i);
          a.set(0, 0, 0);
          for (const [{ crown, back, relief }, weight] of [[before, 1 - other], [after, other]]) {
            if (!weight || gone.has(crown.number)) continue;
            const q = p.clone().applyMatrix4(back).sub(crown.centre), wide = .5 * crown.width;
            const { out } = crown, move = relief(wide * within(q.dot(crown.along) / wide), q.dot(crown.up)) - q.dot(out) + skin * MM;
            reach.push(Math.max(-3 * MM, Math.min(1.5 * MM, move)));
            a.addScaledVector(out, weight * reach.at(-1));
          }
          // Of two teeth in one place the point lies on the one in front.
          if (reach.length > 1) a.addScaledVector(near.crown.out, Math.min(other, 1 - other) * Math.abs(reach[0] - reach[1]));
          p.addScaledVector(a, face);
        }
        // Where two teeth overlap, neither may come through. What moves off one can
        // meet the other, so each has a second turn.
        const beside = row.slice(Math.max(0, k - 2), k + 2), crowded = open ? 1 : smooth(.6, 1.6, aside);
        if (zone > .3 && zone < .53) for (const entry of [...beside, ...beside]) {
          const { crown, back, relief } = entry, close = entry === before || entry === after ? crowded : 1;
          if (gone.has(crown.number)) continue;
          const q = p.clone().applyMatrix4(back).sub(crown.centre), across = q.dot(crown.along) / (.5 * crown.width);
          if (Math.abs(across) > 1.02) continue;
          // The point beside a tooth that stands in front stays off its face.
          const bow = Math.abs(across), rise = crown.height * (.5 - (open ? .4 : 1) * sized(POINT) * archAt(Math.min(1, bow))[0]) - (recession + .5) * MM - q.dot(crown.up);
          if (rise > 0 && close) {
            const lift = close * rise * (1 - smooth(.7, .92, bow)) * smooth(.36, .42, zone) * (1 - smooth(.48, .53, zone));
            p.addScaledVector(crown.up, lift);
            q.addScaledVector(crown.up, lift);
          }
          const under = relief(q.dot(crown.along), q.dot(crown.up)) - q.dot(crown.out) + skin * MM;
          if (under > 0) p.addScaledVector(crown.out, under * (1 - smooth(.95, 1.02, Math.abs(across))) * smooth(.3, .33, zone) * (1 - smooth(.461, .475, zone)));
        }
      }
      p.toArray(points, 3 * i);
    }
  }
  return { ridge, front };
}

/** Normals of a flat list of points, without seams where vertices share a place. */
export function normalsOf(points, index, same) {
  const normals = new Float64Array(points.length), a = new Vector3(), b = new Vector3(), c = new Vector3();
  for (let f = 0; f < index.count; f += 3) {
    const ids = [index.getX(f), index.getX(f + 1), index.getX(f + 2)];
    a.fromArray(points, 3 * ids[0]);
    b.fromArray(points, 3 * ids[1]).sub(a);
    c.fromArray(points, 3 * ids[2]).sub(a);
    b.cross(c);
    for (const i of ids) for (let k = 0; k < 3; k++) normals[3 * same[i] + k] += b.getComponent(k);
  }
  const out = new Float64Array(points.length);
  for (let i = 0; i < same.length; i++) a.fromArray(normals, 3 * same[i]).normalize().toArray(out, 3 * i);
  return out;
}

/** For each vertex the first one at the same place. */
export function samePlace(points) {
  const first = new Map(), same = new Uint32Array(points.length / 3);
  for (let i = 0; i < same.length; i++) {
    const key = [0, 1, 2].map(k => Math.round(points[3 * i + k] * 1e6)).join();
    if (!first.has(key)) first.set(key, i);
    same[i] = first.get(key);
  }
  return same;
}
