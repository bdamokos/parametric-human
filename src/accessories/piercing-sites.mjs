// Where piercings go, found on the skin of the figure as it stands unposed. Each
// site is one for pierces.mjs: { position, normal, tangent, biteMm }, in metres.
import { Vector3 } from 'three';
import { measureEar } from './ears.mjs';
import { cast } from './skin-anchor.mjs';
import { chartAt } from '../skin/chart.mjs';
import { underLip } from '../skin/regions.mjs';

// How wide the skin between the nostrils may be and how much of it a ring goes through, hole of a
// ring above the rim of the wing, how far behind the tip of the nose, and hole of a ring below the middle of the soft
// border of the red.
const WIDE = 16, THROUGH = 7, RIM = 3.5, BACK = 14, BELOW = 5.3, mm = .001, V = (x, y, z) => new Vector3(x, y, z), ahead = V(0, 0, 1);
const along = (p, d, by) => p.clone().addScaledVector(d, by);
const fail = name => { throw new RangeError('This figure has no skin for a piercing at ' + name); };

// A hole through a fold of flesh, seen from `outside` along `inwards`. `edge` is the way to
// its free edge. A wall is taken for no more than `most` millimetres thick.
function hole(name, faces, target, outwards, edge, most = 4.5) {
  const [hit, back] = cast(faces, along(target, outwards, .03), outwards.clone().negate(), .05);
  if (!hit) fail(name);
  const biteMm = Math.min(most, Math.max(1, back ? 1000 * (back.distance - hit.distance) : 3));
  return { position: along(hit.point, outwards, -biteMm * mm / 2), normal: edge, tangent: outwards, biteMm };
}
// Two holes in the open, `first` above.
function pair(first, second, out) {
  const tangent = first.clone().sub(second), biteMm = Math.min(20, Math.max(1, 1000 * tangent.length()));
  tangent.normalize();
  return { position: first.clone().lerp(second, .5), normal: along(out, tangent, -out.dot(tangent)).normalize(), tangent, biteMm };
}

// The profile of the face, a millimetre at a time from the eyes down.
function profile(faces, eye) {
  const line = [];
  for (let i = 18; i < 100; i++) {
    const [hit] = cast(faces, V(1e-5, eye.y - i * mm, eye.z + .15), V(0, 0, -1));
    line.push(hit ? hit.point : V(0, eye.y - i * mm, -1));
  }
  const best = (from, to, sign) => {
    let k = from;
    for (let i = from; i < Math.min(to, line.length); i++) if (sign * line[i].z > sign * line[k].z) k = i;
    return k;
  };
  const tip = best(4, 34, 1), base = best(tip + 6, tip + 22, -1), upper = best(base + 3, base + 16, 1), parting = best(upper + 3, upper + 14, -1);
  return { tip: line[tip], base: line[base], upper: line[upper], parting: line[parting] };
}

// Where nostrils go up into the nose, the skin that joins them is a rounded foot under a thin wall.
// A ring goes through the foot where it is widest or, in a wide one, a little lower, so that
// nothing below is in the way of its arms. It does so where the foot is slimmest, and leans 15
// degrees forward, or a small one would touch the upper lip.
function betweenNostrils(faces, foot, tip) {
  let best = null, slimmest = Infinity;
  for (let back = 6; back < 14; back += .5) {
    let widest = 0, above = Infinity, site = null;
    for (let up = 1; up < 10; up += .5) {
      const at = V(0, foot + up * mm, tip - back * mm), [left, right] = [1, -1].map(side => cast(faces, at, V(side, 0, 0), WIDE / 2 * mm)[0]?.point);
      if (!left || !right) continue;
      const biteMm = 1000 * left.distanceTo(right);
      if (biteMm > widest) {
        [widest, above] = [biteMm, Infinity];
        if (!site || biteMm < THROUGH) site = { position: left.clone().lerp(right, .5), normal: V(0, -.966, .259), tangent: V(1, 0, 0), biteMm, dark: true, shared: true };
      }
      above = Math.min(above, biteMm);
    }
    // There is a wall over the foot only where it gets thinner again.
    if (above < .8 * widest && widest < slimmest) [best, slimmest] = [site, widest];
  }
  return best;
}

export function createSites(figure, surface) {
  const { mesh, near } = surface, eye = V(...figure.meta.eyes.l);
  // Height, face shape and age move the eyes along with their joints.
  const joint = figure.skeleton.bones.findIndex(bone => bone.name === 'eye_l');
  if (joint >= 0) eye.setFromMatrixPosition(figure.skeleton.boneInverses[joint].clone().invert());
  let kept;
  const face = () => kept ??= (faces => ({ faces, ...profile(faces, eye) }))(near(V(0, eye.y - .045, eye.z + .02), .085));
  const sites = {
    nostril(side, { ring }) {
      // Going down the front of the wing, its rim is where the skin steps back.
      const { faces, tip, base } = face(), out = V(.88 * side, 0, .475).normalize();
      const front = y => cast(faces, V(11 * side * mm, y, tip.z + .02), V(0, 0, -1))[0]?.point.z ?? 0;
      let rim = tip.y, step = 0;
      for (let y = tip.y + 2 * mm; y > base.y; y -= .25 * mm) {
        const drop = front(y) - front(y - mm);
        if (drop > step) [rim, step] = [y, drop];
      }
      if (ring) return { ...hole('the nostril', faces, V(10 * side * mm, rim + RIM * mm, tip.z - BACK * mm), out, V(0, -1, 0), 2.5), dark: true };
      // A stud sits in the crease over the wing, at the rear third of it. The wing
      // ends behind where the skin turns from it to the cheek.
      const wide = (y, z) => (cast(faces, V(40 * side * mm, y, z), V(-side, 0, 0))[0]?.point.x ?? 0) * side;
      const hollow = (at, from, to, reach) => {
        let best = from, most = -Infinity;
        for (let s = from; s <= to; s += .5) {
          const bend = at(s - reach) + at(s + reach) - 2 * at(s);
          if (bend > most) [best, most] = [s, bend];
        }
        return best;
      };
      const mid = rim + 4.5 * mm, end = hollow(s => wide(mid, tip.z - s * mm), 17, 30, 3), z = tip.z - (end - 9) * mm;
      const crease = hollow(s => wide(rim + s * mm, z), 6, 14, 3);
      return hole('the nostril', faces, V(10 * side * mm, rim + (crease - .5) * mm, z), out, V(0, -1, 0));
    },
    septum() {
      const { faces, tip, base } = face(), z = Math.max(base.z + 2 * mm, tip.z - 9 * mm), under = x => cast(faces, V(x, base.y - 1.5 * mm, z), V(0, 1, 0), .02)[0]?.point;
      const middle = under(1e-5);
      if (!middle) fail('the septum');
      const thin = betweenNostrils(faces, middle.y, tip.z);
      if (thin) return thin;
      // The nostrils are shallow, so the flesh between them hides the holes. The arms of a
      // ring go up where each of them begins, some way above the skin between them.
      const [right, left] = [-1, 1].map(side => {
        for (let x = 4; x < 9; x += .25) {
          const p = under(side * x * mm);
          if (p && p.y - middle.y > 2.6 * mm) return p;
        }
        return V(side * 5 * mm, middle.y + 2 * mm, z);
      });
      const wide = (left.x - right.x) / 2;
      return { position: V((left.x + right.x) / 2, (left.y + right.y) / 2, z), normal: V(0, -1, 0), tangent: V(1, 0, 0), biteMm: Math.min(20, 2000 * wide), edge: true, dark: true };
    },
    eyebrow(side) {
      const brow = figure.lod[0].find(object => object.name === 'LOD0_brows');
      let at = V(eye.x * side + 10 * side * mm, eye.y + 20 * mm, 0), half = 4 * mm;
      const { position } = brow?.geometry.attributes ?? {};
      if (position) {
        const { morphTargetInfluences: given = [] } = brow, moves = brow.geometry.morphAttributes.position ?? [], p = V(0, 0, 0), q = V(0, 0, 0), own = [];
        for (let i = 0; i < position.count; i++) {
          p.fromBufferAttribute(position, i);
          moves.forEach((move, k) => given[k] && p.addScaledVector(q.fromBufferAttribute(move, i), given[k]));
          if (p.x * side > 0) own.push(p.clone());
        }
        const xs = own.map(o => o.x * side), x = Math.min(...xs) + .7 * (Math.max(...xs) - Math.min(...xs)), ys = own.filter(o => Math.abs(o.x * side - x) < 2.5 * mm).map(o => o.y);
        if (ys.length) at = V(x * side, (Math.min(...ys) + Math.max(...ys)) / 2, 0);
      }
      const faces = near(V(at.x, at.y, eye.z + .01), .035), lean = V(.3 * side, 1, 0).normalize();
      const [upper, lower] = [1, -1].map(way => {
        const p = along(at, lean, way * half);
        const [hit] = cast(faces, V(p.x, p.y, eye.z + .08), V(0, 0, -1));
        if (!hit) fail('the eyebrow');
        return hit;
      });
      return pair(upper.point, lower.point, upper.face.normal.clone().add(lower.face.normal).normalize());
    },
    lip(side, { ring }) {
      const { faces, parting } = face(), map = hit => chartAt(...surface.flat(hit.face, hit.point));
      let { y } = parting, x = side * 13 * mm;
      // A ring at the side sits three quarters of the way to the corner, where the red is less high.
      if (ring && side) for (let far = 10; far < 24; far += .5) {
        const [hit] = cast(faces, V(side * far * mm, y - 3 * mm, eye.z + .12), V(0, 0, -1));
        x = side * far * mm;
        if (hit && Math.abs(map(hit)[0]) > .047) break;
      }
      if (side) {
        // The parting line climbs or falls a little towards the corner.
        let least = Infinity;
        for (let i = -16; i <= 16; i++) {
          const [hit] = cast(faces, V(x, parting.y + i * .25 * mm, eye.z + .12), V(0, 0, -1));
          if (hit && hit.point.z < least) [least, y] = [hit.point.z, hit.point.y];
        }
      }
      const front = y => cast(faces, V(x, y, eye.z + .12), V(0, 0, -1))[0];
      let low = y - (side ? 11 : 13) * mm;
      if (ring) {
        // Under the red, whose border the face map tells.
        const from = y - 3 * mm;
        for (low = from; low > from - 14 * mm; low -= .25 * mm) {
          const hit = front(low);
          if (hit && underLip(...map(hit)) > 0) break;
        }
        low -= BELOW * mm;
      }
      // While the figure is made its lips may still be apart, so the skin in front counts.
      return { ...hole('the lip', faces, front(low)?.point ?? V(x, low, parting.z), V(side * .35, 0, 1).normalize(), V(0, 1, 0)), overhung: true };
    },
    navel() {
      // The navel is drawn in the texture, so its place is one of the flat map.
      const { uv } = mesh.geometry.attributes, { index } = surface, to = [.3805, .4363];
      let deep;
      for (let k = 0; k < index.length && !deep; k += 3) {
        const [a, b, c] = [index[k], index[k + 1], index[k + 2]].map(i => [uv.getX(i) - to[0], uv.getY(i) - to[1], i]);
        if (Math.abs(a[0]) > .1 || Math.abs(a[1]) > .1) continue;
        const area = (p, q) => p[0] * q[1] - p[1] * q[0], parts = [area(b, c), area(c, a), area(a, b)], all = parts[0] + parts[1] + parts[2];
        if (!all || parts.some(part => part / all < -1e-6)) continue;
        deep = V(0, 0, 0);
        [a, b, c].forEach(([, , i], n) => deep.addScaledVector(surface.at(i), parts[n] / all));
      }
      if (!deep) fail('the navel');
      const faces = near(deep.setX(0), .04), front = y => cast(faces, V(1e-5, y, deep.z + .08), V(0, 0, -1))[0];
      // A navel with a hollow: the bar goes through its upper rim, and the gem lies in it.
      const line = Array.from({ length: 121 }, (_, i) => front(deep.y + (i - 60) * .3 * mm)?.point).filter(Boolean), top = line.at(-1), foot = line[0];
      const depth = p => foot.z + (top.z - foot.z) * (p.y - foot.y) / (top.y - foot.y) - p.z;
      const floor = line.reduce((a, b) => depth(b) > depth(a) ? b : a), from = line.indexOf(floor);
      if (depth(floor) > 3 * mm) {
        const over = line.findIndex((p, i) => i > from && depth(p) < 1.4 * mm), below = line.findLastIndex((p, i) => i < from && depth(p) < 1.4 * mm);
        // The rim is where the skin over the hollow steps out most, as seen from the front.
        let edge = from + 1;
        for (let i = from + 1; i < (over < 0 ? line.length : over + 1); i++) if (line[i].z - line[i - 1].z > line[edge].z - line[edge - 1].z) edge = i;
        const rim = line[Math.min(edge, line.length - 1)], low = line[Math.max(0, below)], hit = front(rim.y + 3.4 * mm);
        const y = Math.max(low.y + 2.2 * mm, rim.y - 2.4 * mm), wall = front(Math.min(y, floor.y + .4 * (rim.y - floor.y)));
        // The gem lies in the mouth of the hollow, with its upper edge under the rim, and on the
        // lower lip where that comes near.
        const lip = Math.max(...[-1.6, 0, 1.6].flatMap(x => [-1.8, -.9, 0].map(h => cast(faces, V(x * mm, Math.min(y + h * mm, rim.y - .6 * mm), deep.z + .08), V(0, 0, -1))[0]?.point.z ?? -1)));
        const position = V(0, y, Math.max(rim.z - 1.5 * mm, lip - .3 * mm));
        return { ...pair(hit.point, wall.point, ahead), hollow: { position, normal: V(0, -.12, 1).normalize(), under: V(0, rim.y - .6 * mm, rim.z - 4 * mm) } };
      }
      const [upper, lower] = [9, 0].map(up => {
        const [hit] = cast(faces, V(1e-5, deep.y + up * mm, deep.z + .08), V(0, 0, -1));
        if (!hit) fail('the navel');
        return hit;
      });
      return pair(upper.point, lower.point, upper.face.normal.clone().add(lower.face.normal).normalize());
    },
  };
  // Ears are measured as those of the earrings, in millimetres from the landmark.
  const ears = {};
  function ear(side, middle) {
    if (ears[side]) return ears[side];
    const faces = near(middle, .075), vertices = [], index = [];
    for (const { corners } of faces) for (const corner of corners) {
      index.push(index.length);
      vertices.push(corner.clone().sub(middle).multiplyScalar(1000));
    }
    const measured = measureEar([{ vertices, index }], side), world = p => V(side * p.x, p.y, p.z).multiplyScalar(mm).add(middle);
    // The rim is highest where the ear still stands out from the head.
    let top = 30;
    while (top < 75 && measured.edge(top + 1).x) top++;
    return ears[side] = { faces, measured, world, top };
  }
  const onEar = (name, { faces, measured, world }, side, y, z, edge) => {
    const x = measured.outer(y, z);
    if (x === null) fail(name);
    const n = measured.normal(y, z), out = V(side * n.x, n.y, n.z).normalize();
    return hole(name, faces, world(V(x, y, z)), out, typeof edge === 'function' ? edge(out) : edge);
  };
  // The bowl of the ear: its deepest place between the rim and the cheek.
  const bowl = ({ measured: m }) => {
    let best = [Infinity];
    for (let y = 18; y < 28; y++) for (let z = -6; z < 5; z++) {
      const x = m.outer(y, z);
      if (x !== null && x < best[0]) best = [x, y, z];
    }
    return best;
  };
  Object.assign(sites, {
    lobe(side, { hole: number = 2 }, middle) {
      const e = ear(side, middle), first = e.measured.pierce(5.4, 5.8), y = first.y + 5.5 * (number - 1);
      return onEar('the lobe', e, side, y, number === 1 ? first.z : e.measured.edge(y).z + 5.5, V(0, -1, 0));
    },
    helix(side, { ring }, middle) {
      const e = ear(side, middle), y = .78 * e.top, rim = e.measured.edge(y);
      const tangent = e.measured.edge(y + 2.5).sub(e.measured.edge(y - 2.5)).normalize();
      const site = onEar('the helix', e, side, y, rim.z + (ring ? 3.4 : 5), out => V(side * tangent.x, tangent.y, tangent.z).cross(out).multiplyScalar(side).normalize());
      if (!ring) return site;
      // The ring sinks along the rim.
      const down = V(side * tangent.x, tangent.y, tangent.z), { tangent: out } = site;
      if (down.y > 0) down.negate();
      return { ...site, way: site.normal, sink: down.addScaledVector(out, -down.dot(out)).normalize() };
    },
    tragus(side, options, middle) {
      const e = ear(side, middle), [x, y, z] = bowl(e);
      let front = z;
      while (front < 14 && e.measured.outer(y, front) < x + 4) front += .25;
      return onEar('the tragus', e, side, y, front + 3.6, V(0, 1, 0));
    },
    conch(side, options, middle) {
      const e = ear(side, middle), [, y] = bowl(e);
      return onEar('the conch', e, side, y + 2, -8, V(0, 1, 0));
    },
  });
  return sites;
}
