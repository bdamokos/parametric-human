// The skin of the lids against the eye behind it, on the mesh that is drawn.
import { Quaternion, Vector3 } from 'three';

// Shares of a triangle that find a dip in the middle of a face or an edge.
const spots = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [.5, .5, 0], [0, .5, .5], [.5, 0, .5], [1 / 3, 1 / 3, 1 / 3]];

export function eyes(human, shape) {
  const head = human.bones.head.getWorldQuaternion(new Quaternion());
  return ['l', 'r'].map(side => {
    const bone = human.bones['eye_' + side];
    return { centre: bone.getWorldPosition(new Vector3()), forward: new Vector3(0, 1, 0).transformDirection(bone.matrixWorld), head, shape };
  });
}

// Least room between the skin close to the eyes and the balls behind it, in metres.
export function clearance(body, sides, region) {
  const { index } = body.geometry, points = new Map(), at = new Vector3();
  const point = i => {
    if (!points.has(i)) points.set(i, body.localToWorld(body.getVertexPosition(i, new Vector3())));
    return points.get(i);
  };
  let least = Infinity;
  for (const [k, e] of region) {
    const { centre, forward, shape } = sides[e], face = [point(index.getX(k)), point(index.getX(k + 1)), point(index.getX(k + 2))];
    for (const [a, b, c] of spots) {
      at.set(0, 0, 0).addScaledVector(face[0], a).addScaledVector(face[1], b).addScaledVector(face[2], c).sub(centre);
      const r = at.length();
      least = Math.min(least, r - shape.reach(at.dot(forward) / r));
    }
  }
  return least;
}

export function lidRegion(body, sides) {
  const { index } = body.geometry, out = [], p = new Vector3();
  for (let k = 0; k < index.count; k += 3) {
    body.localToWorld(body.getVertexPosition(index.getX(k), p));
    const e = sides.findIndex(({ centre, forward }) => p.distanceTo(centre) < .0165 && p.clone().sub(centre).dot(forward) > .002);
    if (e >= 0) out.push([k, e]);
  }
  return out;
}

// The lids of the left eye in millimetres from the middle of the eye, along to the temple,
// up and forwards: both margins from corner to corner, and `depth(along, up)` of the
// foremost skin there.
export function lidShape(human, line) {
  human.root.updateMatrixWorld(true);
  const body = human.lod[0].find(mesh => /_body$/.test(mesh.name)), { index } = body.geometry, centre = human.bones.eye_l.getWorldPosition(new Vector3()), near = new Map();
  const at = i => {
    if (!near.has(i)) near.set(i, body.localToWorld(body.getVertexPosition(i, new Vector3())).sub(centre).multiplyScalar(1000));
    return near.get(i);
  };
  const [upper, lower] = ['upper', 'lower'].map(key => line[key].map(row => row.reduce((sum, [i, w]) => sum.addScaledVector(at(i), w), new Vector3())).sort((a, b) => a.x - b.x));
  const height = (rim, a) => {
    const i = Math.max(1, rim.findIndex(p => p.x >= a)), [p, q] = [rim[i - 1], rim[i]];
    return p.y + (q.y - p.y) * (a - p.x) / (q.x - p.x);
  };
  const faces = [];
  for (let k = 0; k < index.count; k += 3) {
    const face = [at(index.getX(k)), at(index.getX(k + 1)), at(index.getX(k + 2))];
    if (face.every(({ x, y, z }) => Math.abs(x) < 26 && Math.abs(y) < 26 && z > -9)) faces.push(face);
  }
  const depth = (a, b) => faces.reduce((front, [p, q, r]) => {
    const area = (q.x - p.x) * (r.y - p.y) - (r.x - p.x) * (q.y - p.y), s = ((a - p.x) * (r.y - p.y) - (r.x - p.x) * (b - p.y)) / area, t = ((q.x - p.x) * (b - p.y) - (a - p.x) * (q.y - p.y)) / area;
    return s >= 0 && t >= 0 && s + t <= 1 ? Math.max(front, p.z + s * (q.z - p.z) + t * (r.z - p.z)) : front;
  }, -Infinity);
  return { upper, lower, depth, over: a => height(upper, a), under: a => height(lower, a) };
}
