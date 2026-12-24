// Where piercings go, found on the skin of the figure as it stands unposed.
// Each site gives { ends, frame, wall }: the ends of the hole on the skin, the
// frame of the piece with Z out of the skin (or X along the bar when there are two
// ends), and how thick the flesh is there. Distances are in metres.
import { Matrix4, Vector3 } from 'three';
import { measureEar } from './ears.mjs';
import { cast, slope } from './skin-anchor.mjs';

// Hole of a ring above the rim of the wing, and how far behind the tip of the nose.
const RIM = 3.5, BACK = 14, mm = .001, V = (x, y, z) => new Vector3(x, y, z), ahead = V(0, 0, 1);
const along = (p, d, by) => p.clone().addScaledVector(d, by);
const fail = name => { throw new RangeError('This figure has no skin for a piercing at ' + name); };

// A frame with Z along `out` and Y as near to `up` as it gets.
function upright(point, out, up) {
  const z = out.clone().normalize(), x = up.clone().cross(z).normalize();
  return new Matrix4().makeBasis(x, z.clone().cross(x), z).setPosition(point);
}
// One hole, seen from `outside` along `inwards`, and the far side of the flesh.
function hole(name, faces, target, outwards, up) {
  const [hit, back] = cast(faces, along(target, outwards, .03), outwards.clone().negate(), .05);
  if (!hit) fail(name);
  const normal = slope(faces, hit.point, hit.face.normal.dot(outwards) > 0 ? hit.face.normal : outwards);
  return { ends: [{ point: hit.point, normal }], frame: upright(hit.point, normal, up), wall: back ? back.distance - hit.distance : Infinity, back: back?.point };
}
// Two holes with a bar between them. X runs from the second to the first, and
// Z is out of the skin.
function pair(first, second, out) {
  const x = first.point.clone().sub(second.point), wall = x.length(), z = along(out, x.normalize(), -out.dot(x)).normalize();
  return { ends: [first, second], frame: new Matrix4().makeBasis(x, z.clone().cross(x), z).setPosition(first.point.clone().lerp(second.point, .5)), wall };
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
      return hole('the nostril', faces, V(10 * side * mm, rim + (ring ? RIM : 6.5) * mm, tip.z - BACK * mm), out, V(0, 1, 0));
    },
    septum() {
      const { faces, tip, base } = face(), z = Math.max(base.z + 2 * mm, tip.z - 9 * mm);
      const [under] = cast(faces, V(1e-5, base.y - 1.5 * mm, z), V(0, 1, 0), .02);
      if (!under) fail('the septum');
      const inside = under.point.clone().add(V(0, 3 * mm, 0)), ends = [1, -1].map(side => {
        const [hit] = cast(faces, inside, V(side, 0, 0), .012);
        return { point: hit?.point ?? along(inside, V(side, 0, 0), 2 * mm), normal: hit?.face.normal.clone() ?? V(side, 0, 0) };
      });
      // Both walls lie deep in the nose. The skin below them carries the ring.
      const wall = ends[0].point.distanceTo(ends[1].point), end = { point: under.point, normal: slope(faces, under.point, under.face.normal, .002) };
      return { ends: [end], frame: upright(under.point, ahead, V(0, 1, 0)), wall, height: 3 * mm };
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
        return { point: hit.point, normal: slope(faces, hit.point, hit.face.normal) };
      });
      return pair(upper, lower, upper.normal.clone().add(lower.normal).normalize());
    },
    lip(side, { ring }) {
      const { faces, parting } = face(), x = side * 13 * mm;
      let [y, z] = [parting.y, parting.z];
      if (side) {
        // The parting line climbs or falls a little towards the corner.
        let least = Infinity;
        for (let i = -16; i <= 16; i++) {
          const [hit] = cast(faces, V(x, parting.y + i * .25 * mm, eye.z + .12), V(0, 0, -1));
          if (hit && hit.point.z < least) [least, y, z] = [hit.point.z, hit.point.y, hit.point.z];
        }
      }
      const out = V(side * .35, 0, 1).normalize(), site = hole('the lip', faces, V(x, y - (ring ? 8 : side ? 11 : 13) * mm, z), out, V(0, 1, 0));
      return { ...site, over: V(x, y, z) };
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
      const faces = near(deep.setX(0), .04);
      const [upper, lower] = [9, 0].map(up => {
        const [hit] = cast(faces, V(1e-5, deep.y + up * mm, deep.z + .08), V(0, 0, -1));
        if (!hit) fail('the navel');
        return { point: hit.point, normal: slope(faces, hit.point, hit.face.normal, .005) };
      });
      return pair(upper, lower, upper.normal.clone().add(lower.normal).normalize());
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
  const onEar = (name, { faces, measured, world }, side, y, z, up) => {
    const x = measured.outer(y, z);
    if (x === null) fail(name);
    const n = measured.normal(y, z);
    return hole(name, faces, world(V(x, y, z)), V(side * n.x, n.y, n.z), up);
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
      const e = ear(side, middle), first = e.measured.pierce(5.4, 5.8), y = first.y + 6.5 * (number - 1);
      return onEar('the lobe', e, side, y, number === 1 ? first.z : e.measured.edge(y).z + 4, V(0, 1, 0));
    },
    helix(side, { ring }, middle) {
      const e = ear(side, middle), y = .78 * e.top, rim = e.measured.edge(y);
      const tangent = e.measured.edge(y + 2.5).sub(e.measured.edge(y - 2.5)).normalize();
      return onEar('the helix', e, side, y, rim.z + (ring ? 2.6 : 4), V(side * tangent.x, tangent.y, tangent.z));
    },
    tragus(side, options, middle) {
      const e = ear(side, middle), [x, y, z] = bowl(e);
      let front = z;
      while (front < 14 && e.measured.outer(y, front) < x + 4) front += .25;
      return onEar('the tragus', e, side, y, front + 1.6, V(0, 1, 0));
    },
    conch(side, options, middle) {
      const e = ear(side, middle), [, y] = bowl(e);
      return onEar('the conch', e, side, y + 2, -8, V(0, 1, 0));
    },
  });
  return sites;
}
