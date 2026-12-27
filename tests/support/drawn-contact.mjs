import { Ray, Triangle, Vector3 } from 'three';

// The surface that one hand meets, as drawn: how deep it sinks in and how far
// its nearest point stays away, in metres. A point is only inside when the
// surface also lies over it towards `out`: beside a lapel there is air behind
// the lining.
export function drawn(human, side, out) {
  const own = new RegExp(`^(?!clavicle|scapula|thigh|calf|foot|ball).*_${side}$`), hands = [], faces = [], a = new Vector3(), b = new Vector3(), c = new Vector3();
  human.root.updateMatrixWorld(true);
  const wrist = human.bones['hand_' + side].getWorldPosition(new Vector3());
  for (const mesh of human.lod[0]) {
    const { geometry: { attributes, index }, material: { name } } = mesh;
    if (!mesh.visible || /hair|eyes|lash|brow|tear|mouth|teeth/i.test(name)) continue;
    const main = i => {
      let best = 0;
      for (let k = 1; k < 4; k++) if (attributes.skinWeight.getComponent(i, k) > attributes.skinWeight.getComponent(i, best)) best = k;
      return mesh.skeleton.bones[attributes.skinIndex.getComponent(i, best)].name;
    };
    const points = new Map(), at = i => {
      if (!points.has(i)) points.set(i, mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
      return points.get(i);
    };
    // Beyond the open edge of a sheet there is no inside.
    const near = [], edges = new Map(), key = (p, q) => [p, q].map(p => p.toArray().map(x => Math.round(x * 1e6)).join()).sort().join(' ');
    for (let k = 0; k < index.count; k += 3) {
      const ids = [0, 1, 2].map(j => index.getX(k + j));
      if (at(ids[0]).distanceTo(wrist) > .3) continue;
      near.push(ids);
      ids.forEach((i, j) => { const edge = key(at(i), at(ids[(j + 1) % 3])); edges.set(edge, (edges.get(edge) ?? 0) + 1); });
    }
    for (const ids of near) {
      const mine = mesh.isSkinnedMesh && ids.some(i => own.test(main(i)));
      if (!mine) faces.push([...ids.map(at), ids.map((i, j) => edges.get(key(at(i), at(ids[(j + 1) % 3]))) === 1), name]);
      else if (name === 'Human_skin') hands.push(...ids.filter(i => /thumb|index|middle|ring|pinky|hand/.test(main(i))).map(at));
    }
  }
  const triangle = new Triangle(), q = new Vector3(), n = new Vector3(), worst = { sink: 0, gap: Infinity };
  for (const p of new Set(hands)) {
    let least = .012, sign = 0, into;
    for (const [i, j, k, open, name] of faces) {
      if (Math.abs(i.x - p.x) > .05 || Math.abs(i.y - p.y) > .05 || Math.abs(i.z - p.z) > .05) continue;
      const d = triangle.set(i, j, k).closestPointToPoint(p, q).distanceTo(p);
      if (d > least + 1e-7) continue;
      if (d < least - 1e-7) sign = 0;
      least = Math.min(d, least);
      into = name;
      const { x, y, z } = triangle.getBarycoord(q, n) ?? { x: 1, y: 1, z: 1 };
      if (open[0] && z < 1e-3 || open[1] && x < 1e-3 || open[2] && y < 1e-3) sign += 1;
      else sign += a.copy(p).sub(q).dot(n.copy(b.copy(j).sub(i)).cross(c.copy(k).sub(i)).normalize());
    }
    const ray = new Ray(p, new Vector3(...out).normalize()), over = ([i, j, k, , name]) => name === into && ray.intersectTriangle(k, j, i, true, q)?.distanceTo(p) < .02;
    if (sign < 0 && least > worst.sink && faces.some(over)) Object.assign(worst, { sink: least, into });
    worst.gap = Math.min(worst.gap, least);
  }
  return worst;
}
