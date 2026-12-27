// The outline of plain tops: how a sleeve falls from the shoulder, and how the back
// of a top goes over the spine of somebody who bends forward with raised thighs.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { MathUtils, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { release } from './support/release.mjs';

const folder = process.env.HUMAN_BASES, both = (name, turn) => ({ [name + '_l']: turn, [name + '_r']: turn });
const at = (figure, name) => new Vector3().setFromMatrixPosition(figure.bones[name].matrixWorld);
const mm = v => (1000 * v).toFixed(1) + ' mm';

// Where a plane meets the final surface, as short lines.
function* cuts(figure, level, name, origin, normal) {
  for (const mesh of figure.lod[level]) if (mesh.material.name === name) {
    const { index, attributes: { position } } = mesh.geometry;
    const points = Array.from({ length: position.count }, (_, i) => mesh.localToWorld(mesh.getVertexPosition(i, new Vector3())));
    const side = points.map(p => p.clone().sub(origin).dot(normal));
    for (let k = 0; k < index.count; k += 3) {
      const ends = [];
      for (let e = 0; e < 3; e++) {
        const a = index.getX(k + e), b = index.getX(k + (e + 1) % 3);
        if (side[a] * side[b] < 0) ends.push(points[a].clone().lerp(points[b], side[a] / (side[a] - side[b])));
      }
      if (ends.length === 2) yield ends;
    }
  }
}
// How far lines reach from a point one way, up to `most`.
function reach(lines, from, way, along, most) {
  let far = 0;
  const p = new Vector3(), q = new Vector3();
  for (const [a, b] of lines) {
    p.subVectors(a, from); q.subVectors(b, from);
    const u = p.dot(along), v = q.dot(along);
    if (u * v > 0 || u === v) continue;
    const r = MathUtils.lerp(p.dot(way), q.dot(way), u / (u - v));
    if (r > far && r < most) far = r;
  }
  return far;
}

for (const file of folder ? await readdir(folder) : []) {
  if (!/^(fe)?male_base\.glb$/.test(file)) continue;
  const base = await loadHuman(join(folder, file)), female = file.startsWith('female');

  for (const [top, recipe] of [['basic_top', {}], ['basic_top', { build: female ? 'soft' : 'broad' }], ['basic_top', { build: 'athletic', stature: 'tall' }], ['long_sleeve', {}]]) {
    test([file, top, ...Object.values(recipe), 'falls from the shoulder in one line'].join(' '), () => {
      const bare = assembleHuman(base, { ...recipe, wardrobe: ['jeans'] }), figure = assembleHuman(base, { ...recipe, wardrobe: [top, 'jeans'] });
      for (const h of [bare, figure]) {
        release(h);
        h.setPose({ joints: { ...both('shoulder', { abduct: 12 }), ...both('elbow', { flex: 8 }) } });
        h.root.updateMatrixWorld(true);
      }
      for (const level of [0, 1]) for (const s of ['l', 'r']) {
        const start = at(figure, 'upperarm_' + s), along = at(figure, 'lowerarm_' + s).sub(start), length = along.length();
        along.normalize();
        // The outside of the arm, and turned from there towards the front and the back.
        const up = new Vector3(0, 1, 0).addScaledVector(along, -along.y).normalize();
        for (const turn of [-45, 0, 45]) {
          const way = up.clone().applyAxisAngle(along, turn * Math.PI / 180), normal = new Vector3().crossVectors(along, way);
          const [skin, cloth] = [[bare, 'Human_skin'], [figure, 'Garment_top']].map(([h, name]) => {
            const lines = [...cuts(h, level, name, start, normal)];
            return t => reach(lines, start.clone().addScaledVector(along, t), way, along, .16);
          });
          const label = `LOD${level} ${s} ${turn}°`, line = [];
          for (let t = 0; t < .62 * length; t += .008) {
            const out = cloth(t);
            if (!out) break;
            line.push(out);
            const gap = out - skin(t);
            assert.ok(gap > .002, `${label} is ${mm(gap)} off the arm ${mm(t)} down`);
            // It rests on the shoulder and stands free only where the arm narrows under it.
            if (t < .03) assert.ok(gap < .0125, `${label} stands ${mm(gap)} off the shoulder`);
          }
          assert.ok(line.length > 12, label + ' has no sleeve');
          // Between two wide places it may crease, but not draw in.
          const pinch = Math.max(...line.map((v, i) => Math.min(Math.max(...line.slice(0, i + 1)), Math.max(...line.slice(i))) - v));
          assert.ok(pinch < .005, `${label} draws in by ${mm(pinch)}`);
        }
      }
    });
  }

  for (const top of ['henley', 'cable_sweater', 'pique_polo', 'camp_shirt', 'oxford_shirt', 'basic_top']) {
    test(file + ' ' + top + ' goes over a bent back without a ledge', () => {
      const figure = assembleHuman(base, { wardrobe: [top, 'jeans'] });
      release(figure);
      for (const [raise, lean] of [[88, 0], [70, 30], [70, 50], [100, 70]]) for (const level of [0, 1]) {
        figure.setLOD(level);
        figure.setPose({ joints: { ...both('hip', { raise }), ...both('knee', { flex: 80 }), spine: { lean }, ...both('shoulder', { raise: lean, abduct: 12 }) } });
        figure.root.updateMatrixWorld(true);
        const spine = ['spine_01', 'spine_02', 'spine_03', 'neck_01'].map(name => at(figure, name));
        for (const x of [-.05, .003, .05]) {
          const lines = [...cuts(figure, level, 'Garment_top', new Vector3(x, 0, 0), new Vector3(1, 0, 0))], outline = [];
          const low = spine[0], along = spine[3].clone().sub(low), length = along.length();
          along.setX(0).normalize();
          const way = new Vector3(0, along.z, -along.y), from = low.clone().setX(x);
          for (let t = .05; t < .8 * length; t += .015) outline.push([t, reach(lines, from.clone().addScaledVector(along, t), way, along, .4)]);
          const turns = outline.slice(1, -1).map(([t, r], i) => {
            const [a, p] = outline[i], [b, q] = outline[i + 2];
            return Math.abs(MathUtils.radToDeg(Math.atan2(q - r, b - t) - Math.atan2(r - p, t - a)));
          });
          assert.ok(outline.every(([, r]) => r), top + ' leaves the back bare');
          const most = Math.max(...turns);
          assert.ok(most < 30, `${top} LOD${level} hips ${raise}° lean ${lean}° turns by ${most.toFixed()}° at ${mm(outline[1 + turns.indexOf(most)][0])} over the waist`);
        }
      }
    });
  }
}
