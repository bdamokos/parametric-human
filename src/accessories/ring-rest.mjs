// How a ring lies in its hole. Rings through the wing of the nose, the septum and
// the rim of the ear hang by gravity and lie against the skin. A ring round the lip
// is held by the lip: it turns about its hole until its inside is on the edge, and its
// end goes back into the lip behind it.
// Rings are in millimetres of the frame of their piece.
import { Vector3 } from 'three';
import { figureContact, hangs } from './hang.mjs';
import { freePart, lipPath } from './ring-path.mjs';

const { acos, atan2, cos, hypot, PI, sin } = Math;

/**
 * The smallest ring of `sizes` that clears the resting skin by `room` millimetres, or the
 * one that comes closest to it. `make(diameter)` gives the ring and `field` the skin,
 * from skinField.
 */
export function snug({ field, make, thick, sizes, room = .3 }) {
  let best;
  if (sizes.length < 2) return make(sizes[0]);
  for (const size of sizes) {
    const ring = make(size);
    let least = Infinity;
    for (const { at, radius } of [...ring.balls, ...Array.from(freePart(ring, thick), at => ({ at, radius: thick / 2 }))]) {
      least = Math.min(least, field(at).d - radius);
      if (least < (best?.least ?? -Infinity)) break;
    }
    if (!best || least > best.least + .02) best = { ring, least };
    if (least >= room) break;
  }
  return best.ring;
}

// How far the wire of a ring is from the skin where it is nearest.
function roomOf(ring, field, thick, enough = -Infinity) {
  let least = Infinity;
  for (const at of freePart(ring, thick, PI / 14, -PI)) {
    least = Math.min(least, field(at).d - thick / 2);
    if (least < enough) break;
  }
  return least;
}
/**
 * A ring round the edge of a fold, such as the rim of the ear: the smallest of `sizes` that goes
 * round, sunk from `way` towards `sink` until it lies on the edge. `make(diameter, way)` gives the ring.
 */
export function drape({ field, make, thick, sizes, way, sink, room = .1 }) {
  let best;
  for (const size of sizes) for (let turn = 80; turn >= 0; turn -= 4) {
    const ring = make(size, way.clone().multiplyScalar(cos(turn * PI / 180)).addScaledVector(sink, sin(turn * PI / 180))), least = roomOf(ring, field, thick, best?.least);
    if (!best || least > best.least + .02) best = { ring, least };
    if (least >= room) return ring;
  }
  return best.ring;
}

/** Let a ring swing about its hole. `frame` is where the piece lies on the unposed skin and `bind` leads from there to its `joint`. `line` and `holes` come from ringPath. `along` and `across` are limits in degrees, in its plane and out of it. */
export function hangRing(figure, { joint, bind, frame, anchor, surface, meshes, ring, line, holes, thick, balls = [], along, across }) {
  // It turns where it can be seen to go in.
  const { centre, radius, pivot } = ring, length = pivot.distanceTo(centre), m = p => p.clone().multiplyScalar(.001);
  // Places of the wire that the flesh round the holes doesn't hold.
  const [from, to = line.length] = holes.map(({ at }) => line.reduce((best, p, i) => p.distanceTo(at) < line[best].distanceTo(at) ? i : best, 0));
  const free = line.filter((p, i) => i % 2 && i > from && i < to && holes.every(({ at }) => at.distanceTo(p) > 1 + thick / 2) && p.distanceTo(centre) > .8 * radius);
  const points = [...free.map(at => ({ at, radius: thick / 2 })), ...balls].map(({ at, radius }) => ({ at: m(at), radius: .001 * radius }));
  return hangs(figure, {
    anchor, meshes, pivot: m(pivot), down: centre.clone().sub(pivot).normalize(), axis: ring.across, shape: 'ring', length: .001 * length, radius: .001 * radius, points,
    limits: { along: along * PI / 180, across: across * PI / 180 }, damping: .25,
    contacts: [figureContact(figure, { frame: joint, bind, at: new Vector3().setFromMatrixPosition(frame).applyMatrix4(bind).toArray(), reach: .001 * (length + 2 * radius + 5), on: [surface] })],
  });
}

/**
 * The line where the plane x = 0 of `frame` cuts the skin, from the hole upwards, as
 * pairs of vertices with the share of the second. It runs over the edge of the lip and
 * down behind it, `long` metres in all.
 */
export function sectionOf(surface, frame, long = .024) {
  const back = frame.clone().invert(), origin = new Vector3().setFromMatrixPosition(frame), faces = surface.near(origin, 1.2 * long), flat = new Map(), edges = new Map();
  const key = p => p.toArray().map(v => Math.round(1e6 * v)).join();
  const cuts = [];
  for (const face of faces) {
    const local = face.corners.map(corner => corner.clone().applyMatrix4(back)), names = face.corners.map(key), ends = [];
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3, a = local[i], b = local[j];
      if ((a.x < 0) === (b.x < 0)) continue;
      const share = a.x / (a.x - b.x), name = [names[i], names[j]].sort().join('/');
      ends.push({ name, i: face.ids[i], j: face.ids[j], share, at: a.clone().lerp(b, share) });
    }
    if (ends.length !== 2) continue;
    cuts.push(ends);
    for (const end of ends) edges.set(end.name, [...edges.get(end.name) ?? [], ends]);
  }
  let start, least = Infinity;
  for (const cut of cuts) {
    const d = cut[0].at.distanceTo(new Vector3()) + cut[1].at.distanceTo(new Vector3());
    if (d < least) [least, start] = [d, cut];
  }
  const line = [];
  let cut = start, end = start?.[0].at.y > start?.[1].at.y ? start[0] : start?.[1], way = 0;
  while (cut && way < long && !flat.has(end.name)) {
    flat.set(end.name, true);
    if (line.length) way += end.at.distanceTo(line.at(-1).at);
    line.push(end);
    const next = edges.get(end.name).find(other => other !== cut);
    if (!next) break;
    end = next[0].name === end.name ? next[1] : next[0];
    cut = next;
  }
  return line;
}

/**
 * Keeps a ring of the plane x = 0 on the edge of the lip. Its hole is at the origin
 * and its centre is along z without a turn. `up` is the way to the edge.
 */
export function createHug({ mesh, line, anchor, up, thick }) {
  const a = new Vector3(), b = new Vector3(), into = anchor.matrixWorld.clone(), n = line.length, y = new Float64Array(n), z = new Float64Array(n), seen = new Float64Array(2 * n).fill(NaN);
  // Where the lip is now, in the frame of the piece. Returns the index of its edge.
  function read() {
    into.copy(anchor.matrixWorld).invert().multiply(mesh.matrixWorld);
    let edge = 0, most = -Infinity;
    line.forEach(({ i, j, share }, k) => {
      mesh.getVertexPosition(i, a).lerp(mesh.getVertexPosition(j, b), share).applyMatrix4(into).multiplyScalar(1000);
      [y[k], z[k]] = [a.y, a.z];
      const high = a.dot(up);
      if (high > most) [most, edge] = [high, k];
    });
    return edge;
  }
  /** The turn of a ring of this radius, and how far it stays clear of the lip (below 0 it cuts in). */
  function solve(radius, edge) {
    const e = atan2(y[edge], z[edge]), long = hypot(y[edge], z[edge]), most = acos(Math.min(.999, long / (2 * radius))), inner = radius - thick / 2;
    let best = { turn: e, room: -Infinity };
    // From the turn that goes deepest behind the lip outwards, the first that is free.
    for (let turn = e + most; turn >= e - most; turn -= PI / 180) {
      const cy = radius * sin(turn), cz = radius * cos(turn);
      let room = Infinity;
      for (let k = 0; k <= edge; k++) if (hypot(y[k], z[k]) > 1.2) room = Math.min(room, inner - hypot(y[k] - cy, z[k] - cz));
      if (room > best.room) best = { turn, room };
      if (room >= -.05) break;
    }
    return best;
  }
  return {
    /** How many places the edge has. Without any, the ring has nothing to lie on. */
    long: n > 2 ? n : 0,
    solve,
    /** The edge on the resting face, whatever the lips do now. */
    still() {
      let edge = 0;
      line.forEach(({ at }, k) => {
        [y[k], z[k]] = [1000 * at.y, 1000 * at.z];
        if (at.dot(up) > line[edge].at.dot(up)) edge = k;
      });
      return edge;
    },
    /**
     * The line of the ring on the lip as it is now, or null when nothing has moved, and the
     * room that it has.
     */
    follow(radius, resting = false) {
      const edge = resting ? this.still() : read();
      if (line.every((_, k) => Math.abs(y[k] - seen[2 * k]) + Math.abs(z[k] - seen[2 * k + 1]) < .002)) return null;
      line.forEach((_, k) => { [seen[2 * k], seen[2 * k + 1]] = [y[k], z[k]]; });
      // An open jaw draws the lip higher than on a living face, where the ring would hold it
      // together. A slightly larger circle hides that better than a wire that is pressed out.
      let wide = radius, { turn, room } = solve(wide, edge);
      while (!resting && room < -.05 && wide < 1.3 * radius) ({ turn, room } = solve(wide += .1, edge));
      return { room, turn, points: lipPath({ y, z }, edge, wide, turn, thick) };
    },
  };
}
