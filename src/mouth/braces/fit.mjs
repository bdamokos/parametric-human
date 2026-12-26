// Lays braces on the crowns of one figure. Works in millimetres of its fitted head.
import { Color, Matrix4, Vector3 } from 'three';
import { createRandom } from '../../population/math.mjs';
import { faceOf } from '../dentition/crowns.mjs';
import { base, bracket, contact, elastic, flash, hook, molarTube, SLOT, steelTie } from './bracket.mjs';
import { Parts, round, skin, tube, v } from './parts.mjs';

// Per kind of tooth: from the edge to the slot in the usual heights of the
// brackets, the way across the twins and what the base adds to bring the slots into one line.
const PLACE = {
  1: { central: [4.6, 3.5, 0], lateral: [4.4, 2.8, .2], canine: [4.9, 3.1, 0], premolar1: [4.9, 2.9, 0], premolar2: [4.8, 2.9, 0], molar1: [3.4, 3.8, 0] },
  [-1]: { central: [4, 2.4, .15], lateral: [4, 2.5, .1], canine: [4.4, 3, 0], premolar1: [4.1, 2.9, 0], premolar2: [3.9, 2.9, 0], molar1: [3.3, 3.8, 0] },
};
const TALL = 3.1;  // height of a base
// Outlines of the wires as [away from the teeth, up]: 0.016 inch round, and 0.019 x 0.025 inch with round edges.
const WIRES = { niti: round(.205, 8), tooth: round(.18, 8), steel: [[.24, -.32], [.32, -.24], [.32, .24], [.24, .32], [-.24, .32], [-.32, .24], [-.32, -.24], [-.24, -.32]].map(([a, b]) => [a, .75 * b]) };
const COLORS = { steel: '#b9b6b1', niti: '#8b8883', tooth: '#a5a199', cement: '#cfc8b8', ceramic: '#fff4dc', clear: '#fffaee', shadow: '#ffffff', elastics: '#cdb98f' };
const color = hex => new Color(hex);
const GAP = 6;     // steps of the wire between two teeth

const TURN = .16;   // radians that a base may stand off square to its crown

// The frame of a bracket on a crown, and `lay`, which puts a point of the base on the
// enamel. `line` is the way of the wire. The slot turns to it as far as the cement lets it.
function seat(crown, height, line) {
  const high = height / crown.height, { point, normal } = faceOf(crown, 0, high);
  const x = new Vector3().crossVectors(crown.up, normal).normalize();
  if (line) {
    const goal = line.clone().multiplyScalar(Math.sign(line.dot(x))), angle = x.angleTo(goal);
    x.lerp(goal, angle > TURN ? TURN / angle : 1).normalize();
    normal.addScaledVector(x, -normal.dot(x)).normalize();
  }
  const y = new Vector3().crossVectors(normal, x);
  const frame = new Matrix4().makeBasis(x, y, normal).setPosition(point), back = frame.clone().invert(), far = Math.sign(x.dot(crown.along)), local = new Vector3();
  function lay(a, b, z) {
    let across = 2 * far * a / crown.width, up = high + b / crown.height, found;
    // The crown curves away, so look again from where the first guess came out.
    for (let i = 0; i < 4; i++) {
      found = faceOf(crown, across, up);
      local.copy(found.point).applyMatrix4(back);
      across = Math.max(-.97, Math.min(.97, across + 2 * far * (a - local.x) / crown.width));
      up = Math.max(.05, Math.min(1, up + (b - local.y) / crown.height));
    }
    return found.point.clone().addScaledVector(found.normal, z);
  }
  return { crown, frame, x, y, z: normal, far, lay };
}

const placed = ([points, faces, shade], { frame }) => [points.map(p => p.applyMatrix4(frame)), faces, shade];

// A steel ring round a molar, between two shares of its height.
function band({ grid }, low = .24, high = .74) {
  const at = share => {
    let k = grid.findIndex(ring => ring.share <= share);
    k = Math.max(1, k);
    const a = grid[k - 1], b = grid[k], t = (a.share - share) / (a.share - b.share);
    // The last point of a ring repeats its first.
    return a.points.slice(1).map((p, i) => p.clone().lerp(b.points[i + 1], t));
  };
  const rows = [[high, 0], [high - .01, .17], [.62, .17], [.5, .17], [.36, .17], [low + .01, .17], [low, 0]], points = [];
  for (const [share, off] of rows) {
    const ring = at(share), middle = ring.reduce((sum, p) => sum.add(p), v(0, 0, 0)).divideScalar(ring.length);
    for (const p of ring) points.push(p.add(p.clone().sub(middle).setLength(off)));
  }
  const size = grid[0].points.length - 1, faces = skin(rows.length, size);
  // Turn the ring inside out where the crown runs the other way round.
  const [a, b, c] = faces[4 * size].map(i => points[i]), normal = b.clone().sub(a).cross(c.clone().sub(a)), out = a.clone().sub(points.slice(2 * size, 3 * size).reduce((sum, p) => sum.add(p), v(0, 0, 0)).divideScalar(size));
  return [points, normal.dot(out) > 0 ? faces : faces.map(([a, b, c]) => [a, c, b]), points.map((_, i) => i < size || i >= 6 * size ? .5 : 1)];
}

// The wire as a smooth line: straight in each slot and bent in between.
function wirePath(stops) {
  const path = [], ups = [], n = stops.length;
  stops.forEach(({ slot, way, y, half, crown }, i) => {
    // Its ends stick a little out of the last tubes.
    const last = i === n - 1, reach = half + (crown.kind === 'molar1' ? .8 : 0);
    const from = slot.clone().addScaledVector(way, -(i ? half : reach)), to = slot.clone().addScaledVector(way, last ? reach : half);
    path.push(from, to);
    ups.push(y, y);
    if (last) return;
    const next = stops[i + 1], end = next.slot.clone().addScaledVector(next.way, -next.half), far = end.distanceTo(to);
    for (let k = 1; k < GAP; k++) {
      const t = k / GAP, u = 1 - t;
      path.push(to.clone().multiplyScalar(u * u * (1 + 2 * t)).addScaledVector(way, far * t * u * u).addScaledVector(end, t * t * (3 - 2 * t)).addScaledVector(next.way, -far * t * t * u));
      ups.push(y.clone().lerp(next.y, t));
    }
  });
  return [path, ups];
}

/**
 * The parts of a pair of braces on `crowns`, whose points are in millimetres and
 * whose `tone` is the colour of the enamel.
 * `joints` gives the joint of each jaw, `seed` the irregular edge of the cement.
 * Returns `metal`, `plain` (coloured rings and cement), `glass` (ceramic and clear rings),
 * `shadow` (what they keep from the enamel) and `elastics`, each as Parts.
 */
export function fitBraces(crowns, options, joints, seed) {
  const metal = new Parts(), plain = new Parts(), glass = new Parts(), shadow = new Parts(), elastics = new Parts(), random = createRandom(seed), hooks = {};
  const body = options.brackets === 'metal' ? metal : glass, look = color(COLORS[options.brackets === 'metal' ? 'steel' : 'ceramic']);
  const section = WIRES[options.wire], half = Math.max(...section.map(([a]) => a));
  for (const jaw of [1, -1]) {
    if (options.jaws === (jaw > 0 ? 'lower' : 'upper')) continue;
    const joint = joints[jaw], stops = [];
    // From one last molar round to the other. A crown that is missing or just coming through gets nothing.
    const row = crowns.filter(crown => crown.jaw === jaw && PLACE[jaw][crown.kind] && crown.height > 5 && crown.width > 2).sort((a, b) => order(a) - order(b));
    const slotAt = (crown, high) => v(0, 0, SLOT + PLACE[jaw][crown.kind][2]).applyMatrix4(seat(crown, high).frame);
    const first = row.map(crown => {
      const high = Math.min(PLACE[jaw][crown.kind][0], .58 * crown.height);
      return { high, slot: slotAt(crown, high) };
    });
    // Set each bracket a little higher or lower, so that the wire runs on evenly.
    const seats = first.map(({ high, slot }, k) => {
      if (!first[k - 1] || !first[k + 1]) return { high, slot };
      const off = (first[k - 1].slot.y + first[k + 1].slot.y) / 2 - slot.y, next = high + jaw * Math.max(-.4, Math.min(.4, .6 * off));
      return { high: next, slot: slotAt(row[k], next) };
    });
    row.forEach((crown, k) => {
      const [, usual, raise] = PLACE[jaw][crown.kind], width = Math.min(usual, .72 * crown.width), before = seats[k - 1], after = seats[k + 1];
      const line = before && after && after.slot.clone().sub(before.slot).normalize(), place = seat(crown, seats[k].high, line), { frame, lay, far } = place;
      const put = (to, part, tint) => to.add(part, { color: tint, joint }), molar = crown.kind === 'molar1';
      const slot = v(0, 0, SLOT + raise).applyMatrix4(frame), way = place.x.clone().multiplyScalar(far * (crown.side === 'l' ? 1 : -1));
      stops.push({ slot, way, y: place.y, half: molar ? width / 2 : width / 2 + .1, crown });
      const rough = Array.from({ length: 24 }, random);
      if (molar) {
        if (options.bands) put(metal, band(crown), color(COLORS.steel));
        else {
          put(metal, base(4.2, 3, lay), color(COLORS.steel));
          put(plain, flash(4.2, 3, lay, i => .08 + .2 * rough[i]), color(COLORS.cement));
        }
        put(metal, placed(molarTube(width, raise), place), color(COLORS.steel));
        if (options.elastics) put(metal, placed(hook(-far * 1.1, SLOT + raise, .7), place), color(COLORS.steel));
      } else {
        const wide = Math.min(width + .25, .86 * crown.width);
        // It takes the colour of the tooth it stands on.
        const own = body === glass ? look.clone().multiply(crown.tone) : look, ring = color(COLORS.clear).multiply(crown.tone);
        // Light passes through ceramic, so its hollows are not dark.
        const clear = ([points, faces, shade]) => [points, faces, shade.map(value => .5 + .5 * value)];
        for (const part of [...bracket(width, raise).map(part => placed(part, place)), base(wide, TALL, lay)]) put(body, body === glass ? clear(part) : part, own);
        put(plain, flash(wide, TALL, lay, i => .03 + .12 * rough[i]), color(COLORS.cement));
        const { ties } = options, wound = ties === 'steel', clearRing = ties === 'clear';
        for (const part of wound ? steelTie(width, raise, half) : elastic(width, raise, half)) {
          const tie = placed(part, place);
          put(wound ? metal : clearRing ? glass : plain, clearRing ? clear(tie) : tie, clearRing ? ring : color(wound ? COLORS.steel : ties[k % ties.length]));
        }
        put(shadow, contact(wide, TALL, body === glass ? .18 : .42, lay), color(COLORS.shadow));
        // Hooks are for elastics, and would only stand out from the row without them.
        if (options.elastics && crown.kind === 'canine') put(body, placed(hook(far * (width / 2 - .5), SLOT + raise + .1), place), own);
      }
      hooks[crown.number] = v(molar ? -far * 1.3 : far * (width / 2 - .3), molar ? 1.5 : 1.95, SLOT + raise).applyMatrix4(frame);
    });
    if (stops.length > 1) {
      const [path, ups] = wirePath(stops);
      (options.wire === 'tooth' ? plain : metal).add(tube(path, section, ups), { color: color(COLORS[options.wire]), joint });
    }
  }
  // Elastics from the canine of one jaw to the first molar of the other, both ends on their own jaw.
  const pairs = { class2: [[13, 46], [23, 36]], class3: [[43, 16], [33, 26]] }[options.elastics] ?? [];
  for (const [front, rear] of pairs) if (hooks[front] && hooks[rear]) {
    const from = hooks[front], to = hooks[rear], out = v(Math.sign(from.x) * .8, 0, .6).normalize(), side = v(0, 1, 0).cross(out).cross(out).normalize(), path = [], count = 24;
    // One ring drawn out to two strands that hold on both hooks.
    for (let i = 0; i < count; i++) {
      const a = 2 * Math.PI * i / count, t = .5 - .5 * Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** .35;
      path.push(from.clone().lerp(to, t).addScaledVector(out, .5).addScaledVector(side, .42 * Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** .5));
    }
    const ends = [front, rear].map(number => joints[number < 30 ? 1 : -1]), line = to.clone().sub(from), length = line.lengthSq();
    elastics.add(tube(path, round(.24, 7), [out], { closed: true }), { color: color(COLORS.elastics), joint: i => [...ends, Math.min(1, Math.max(0, path[Math.floor(i / 7)].clone().sub(from).dot(line) / length))] });
  }
  return { metal, plain, glass, shadow, elastics };
}

const order = ({ side, number }) => (side === 'l' ? 1 : -1) * (number % 10);
