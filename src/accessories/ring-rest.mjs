// How a ring lies in its hole. Rings through the wing of the nose, the septum and
// the rim of the ear hang by gravity and lie against the skin. A ring round the lip
// is held by the lip: it turns about its hole until its inside is on the edge.
// Rings are in millimetres of the frame of their piece.
import { Vector3 } from 'three';
import { figureContact, hangs } from './hang.mjs';

const { acos, atan2, cos, hypot, PI, sin } = Math;
const around = ({ centre, way, across, radius }, angle, target) => {
  // From the far end of the ring, away from the hole.
  target.crossVectors(across, way).multiplyScalar(radius * sin(angle));
  return target.addScaledVector(way, radius * cos(angle)).add(centre);
};
// Places of the wire that the flesh round the hole doesn't hold.
function wire(ring, thick, near) {
  return Array.from({ length: 28 }, (_, i) => ({ at: around(ring, i * PI / 14, new Vector3()), radius: thick / 2 })).filter(({ at }) => at.distanceTo(ring.pivot) > near);
}
const nearOf = ({ pivot, radius, centre }) => Math.sqrt(Math.max(0, radius ** 2 - pivot.distanceToSquared(centre))) + 1;

/** The smallest ring of `sizes` that clears the skin where it was put, or the one that comes closest. */
export function snugRing(figure, { socket, anchor, surface, make, thick, sizes }) {
  let best;
  const out = new Vector3(), p = new Vector3(), contact = contactOf(figure, { socket, anchor, surface, reach: sizes.at(-1) + 4 });
  contact.update();
  for (const size of sizes) {
    const ring = make(size);
    let deep = 0;
    for (const { at, radius } of wire(ring, thick, nearOf(ring))) if (contact.push(p.copy(at).multiplyScalar(.001).applyMatrix4(anchor.matrixWorld), .001 * radius, out)) deep = Math.max(deep, 1000 * out.length());
    if (!best || deep < best.deep - .02) best = { ring, deep, size };
    if (deep < .1) break;
  }
  return best;
}

function contactOf(figure, { socket, anchor, surface, reach }) {
  const at = figure.socket(socket).worldToLocal(anchor.getWorldPosition(new Vector3())).toArray();
  return figureContact(figure, { socket, at, reach: .001 * reach, on: [surface] });
}

/** Let a ring swing about its hole. `along` and `across` are limits in degrees, in its plane and out of it. */
export function hangRing(figure, { socket, anchor, surface, meshes, ring, thick, balls = [], along, across }) {
  const { pivot, centre, radius } = ring, length = pivot.distanceTo(centre), m = p => p.clone().multiplyScalar(.001);
  const points = [...wire(ring, thick, nearOf(ring)), ...balls].map(({ at, radius }) => ({ at: m(at), radius: .001 * radius }));
  return hangs(figure, {
    socket, anchor, meshes, pivot: m(pivot), down: ring.way, axis: ring.across, shape: 'ring', length: .001 * length, radius: .001 * radius, points,
    limits: { along: along * PI / 180, across: across * PI / 180 }, damping: .25, least: 1e-17,
    contacts: [contactOf(figure, { socket, anchor, surface, reach: length + 2 * radius + 5 })],
  });
}

/**
 * The line where the plane x = 0 of `frame` cuts the skin, from the hole upwards, as
 * pairs of vertices with the share of the second. It runs over the edge of the lip and
 * down behind it, `long` metres in all.
 */
export function sectionOf(surface, frame, long = .016) {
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
 * and the ring was built with its centre along z. `up` is the way to the edge.
 */
export function createHug({ mesh, line, anchor, up, thick }) {
  const a = new Vector3(), b = new Vector3(), into = anchor.matrixWorld.clone(), n = line.length, y = new Float64Array(n), z = new Float64Array(n);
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
    read, solve,
    follow(radius, meshes) {
      const { turn, room } = solve(radius, read());
      for (const object of meshes) {
        object.quaternion.set(-sin(turn / 2), 0, 0, cos(turn / 2));
        object.updateMatrix();
        object.updateMatrixWorld(true);
      }
      return room;
    },
  };
}
