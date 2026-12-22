import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { crossings } from './support/clearance.mjs';
import { release } from './support/release.mjs';

const folder = process.env.HUMAN_BASES, arms = { shoulder_l: { abduct: 45 }, shoulder_r: { abduct: 45 } };
// Which side of the trunk each bend shortens, in degrees from the front.
const bends = { lean: [{ lean: 28 }, 0], arch: [{ lean: -16 }, 180], side: [{ side: 22 }, 90] };
const slot = (figure, level, name) => figure.lod[level].filter(mesh => mesh.material.name === 'Garment_' + name);

// The body of a top between the belt and the ribs, as threads that run up it.
function lengths(figure, mesh) {
  const { index: { array: index }, attributes: { position } } = mesh.geometry, cut = position.array.slice(), threads = [];
  const { skeleton, bones } = figure, belt = skeleton.boneInverses[skeleton.bones.indexOf(bones.spine_01)].clone().invert().elements[13];
  for (let k = 0; k < index.length; k += 3) for (let e = 0; e < 3; e++) {
    const a = index[k + e], b = index[k + (e + 1) % 3], step = [0, 1, 2].map(i => cut[3 * a + i] - cut[3 * b + i]), length = Math.hypot(...step);
    const y = .5 * (cut[3 * a + 1] + cut[3 * b + 1]);
    if (a < b && length > .002 && Math.abs(step[1]) > .8 * length && y > belt && y < belt + .16) threads.push([a, b, Math.atan2(cut[3 * a], cut[3 * a + 2]) * 180 / Math.PI]);
  }
  const at = i => mesh.localToWorld(mesh.getVertexPosition(i, new Vector3()));
  return side => threads.reduce((sum, [a, b, angle]) => Math.abs((angle - side + 540) % 360 - 180) > 30 ? sum : sum + at(a).distanceTo(at(b)), 0);
}

for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  const base = await loadHuman(join(folder, file)), build = file.startsWith('female') ? 'soft' : 'athletic';

  // Skinned cloth shrinks to half its length in the lap of a bend, and is
  // drawn out by a third behind it. Real cloth folds and slides instead.
  for (const top of ['oxford_shirt', 'hoodie', 'cable_sweater', 'field_jacket', 'blazer']) {
    test(file + ' ' + top + ' keeps its length as the trunk bends', () => {
      const figure = assembleHuman(base, { build, wardrobe: [top, 'jeans'] });
      release(figure);
      const layer = /jacket|blazer/.test(top) ? 'outerwear' : 'top';
      for (const level of [0, 1]) {
        figure.setLOD(level);
        figure.setPose({ joints: arms });
        const mesh = slot(figure, level, layer).reduce((a, b) => a.geometry.attributes.position.count > b.geometry.attributes.position.count ? a : b);
        const length = lengths(figure, mesh), sides = [0, 90, 180, -90], still = new Map(sides.map(side => [side, length(side)]));
        const cut = mesh.geometry.attributes.position.array.slice();
        for (const [name, [spine, short]] of Object.entries(bends)) {
          figure.setPose({ joints: { ...arms, spine } });
          const kept = side => length(side) / (still.get(side) || 1), label = top + ' LOD' + level + ' ' + name;
          const long = short > 0 ? short - 180 : 180;
          if (still.get(short)) assert.ok(kept(short) > .9, label + ' shrank to ' + kept(short));
          if (still.get(long)) assert.ok(kept(long) < 1.23, label + ' stretched to ' + kept(long));
          const through = Math.max(0, ...crossings(slot(figure, level, layer), slot(figure, level, 'bottom')).map(hit => hit.depth));
          if (layer === 'top') assert.ok(through < .003, label + ' cuts ' + through + ' into the trousers');
        }
        // Nothing of a bend stays behind.
        figure.setPose({ joints: arms });
        assert.ok(cut.every((v, i) => v === mesh.geometry.attributes.position.array[i]));
      }
    });
  }

  test(file + ' the folds of a shirt depend on the pose alone', () => {
    const pose = { joints: { ...arms, spine: { lean: 12, twist: 14, side: -9 } } };
    const [first, second] = [[pose], [{ joints: { spine: { lean: 40 } } }, {}, pose]].map(poses => {
      const figure = assembleHuman(base, { build, wardrobe: ['oxford_shirt', 'jeans'] });
      release(figure);
      for (const p of poses) figure.setPose(p);
      return slot(figure, 0, 'top').map(mesh => mesh.geometry.attributes.position.array);
    });
    assert.ok(first.every((array, m) => array.every((v, i) => v === second[m][i])));
  });
}
