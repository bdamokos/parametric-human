// How deep the hands and the sleeves lie under the visible clothes and skin of
// the trunk and the legs. The way out is the shortest of several directions, and
// sheets of cloth that follow each other closely count as one. `thumbs` are part of the hands.
import { Vector3 } from 'three';
import { eachFace } from './clearance.mjs';

const limb = /^(upperarm_half|lowerarm|hand|thumb|index|middle|ring|pinky)_.*([lr])$/, shoulder = /^(clavicle|upperarm)_/;
const whole = /^(upperarm|upperarm_half|upperarm_twist_0[12]|lowerarm|hand|thumb|index|middle|ring|pinky)_.*([lr])$/;
const ways = [[1, 0, 0], [0, 1, 0], [.6, .8, 0], [-.5, .85, 0], [0, .8, .6], [0, .8, -.6], [.7, 0, .7], [.7, 0, -.7],
  [0, .2, 1], [0, .96, .28], [0, .96, -.28], [.3, .95, 0]];
const cell = .01, sheet = .015;
const key = (u, v) => (Math.floor(u / cell) + 2048) * 4096 + Math.floor(v / cell) + 2048;

// `upper` counts the arm from the shoulder down, not only from its middle.
export function sinking(human, level = 0, { upper = false } = {}) {
  const [arm, joint] = upper ? [whole, /^(clavicle|scapula)_/] : [limb, shoulder];
  human.root.updateMatrixWorld(true);
  const faces = [], points = new Map();
  for (const mesh of human.lod[level]) {
    const { name } = mesh.material;
    if (!mesh.isSkinnedMesh || !/^(Human_skin|Garment_(?!feet))/.test(name)) continue;
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    const parts = mesh.skeleton.bones.map(b => arm.exec(b.name)?.[2] ?? (joint.test(b.name) ? 'joint' : 'trunk'));
    const thumb = mesh.skeleton.bones.map(b => b.name.startsWith('thumb'));
    const ofThumb = i => [0, 1, 2, 3].some(k => thumb[skinIndex.getComponent(i, k)] && skinWeight.getComponent(i, k) > .5);
    const kinds = Array.from({ length: skinIndex.count }, (_, i) => {
      const sum = { l: 0, r: 0, joint: 0, trunk: 0 };
      for (let k = 0; k < 4; k++) sum[parts[skinIndex.getComponent(i, k)]] += skinWeight.getComponent(i, k);
      return sum.l > .85 ? 'l' : sum.r > .85 ? 'r' : sum.trunk > .8 ? 'trunk' : 'joint';
    });
    eachFace(mesh, (face, box, ids) => {
      if (ids.every(i => kinds[i] === 'trunk')) faces.push(face);
      else ids.forEach((id, k) => {
        if (kinds[id].length === 1) points.set(mesh.uuid + id, { p: face[k], side: kinds[id], hand: name === 'Human_skin', thumb: ofThumb(id), depth: Infinity });
      });
    });
  }
  const at = name => human.bones[name].getWorldPosition(new Vector3());
  const across = at('thigh_l').sub(at('thigh_r')).setY(0).normalize(), up = new Vector3(0, 1, 0), front = across.clone().cross(up);
  for (const side of ['l', 'r']) for (const [x, y, z] of ways) {
    const way = across.clone().multiplyScalar(side === 'l' ? x : -x).addScaledVector(up, y).addScaledVector(front, z).normalize();
    const u = new Vector3(z, x, y).cross(way).normalize(), v = way.clone().cross(u), cells = new Map();
    // Points already found free need no other way out.
    for (const point of points.values()) if (point.side === side && point.depth) {
      const k = key(point.p.dot(u), point.p.dot(v));
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k).push({ point, u: point.p.dot(u), v: point.p.dot(v), h: point.p.dot(way), hits: [] });
    }
    for (const face of faces) {
      const [a, b, c] = face.map(p => [p.dot(u), p.dot(v), p.dot(way)]);
      const bu = b[0] - a[0], bv = b[1] - a[1], cu = c[0] - a[0], cv = c[1] - a[1], det = bu * cv - cu * bv;
      if (Math.abs(det) < 1e-13) continue;
      for (let i = Math.min(a[0], b[0], c[0]); i < Math.max(a[0], b[0], c[0]) + cell; i += cell) {
        for (let j = Math.min(a[1], b[1], c[1]); j < Math.max(a[1], b[1], c[1]) + cell; j += cell) {
          for (const { u: pu, v: pv, h, hits } of cells.get(key(i, j)) ?? []) {
            const s = ((pu - a[0]) * cv - cu * (pv - a[1])) / det, t = (bu * (pv - a[1]) - (pu - a[0]) * bv) / det;
            const depth = a[2] + s * (b[2] - a[2]) + t * (c[2] - a[2]) - h;
            if (s >= 0 && t >= 0 && s + t <= 1 && depth > 0) hits.push([depth, det > 0]);
          }
        }
      }
    }
    for (const { point, hits } of [...cells.values()].flat()) {
      let depth = 0;
      hits.sort((a, b) => a[0] - b[0]);
      for (const [i, [d, out]] of hits.entries()) {
        if (out) depth = d;
        else if (d - depth > sheet || !hits[i + 1]?.[1] || hits[i + 1][0] - d > sheet) break;
      }
      point.depth = Math.min(point.depth, depth);
    }
  }
  const deepest = which => Math.max(0, ...[...points.values()].filter(which).map(p => p.depth));
  return { hands: deepest(p => p.hand), thumbs: deepest(p => p.hand && p.thumb), sleeves: deepest(p => !p.hand) };
}
