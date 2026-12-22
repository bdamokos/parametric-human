// The solid backing of long hair stays behind its strands while they move.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { MathUtils, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createHairPhysics } from 'parametric-human/solvers/hair-physics';
import { backingDepth } from '../src/shared/hair-motion.mjs';
import { relaxed } from './support/worn.mjs';

const folder = process.env.HUMAN_BASES, files = (folder ? await readdir(folder) : []).filter(file => file.endsWith('_base.glb'));

// The hair seen from the direction `turn` round the figure, two millimetres
// to a pixel: the share of its outline where the backing shows, and where it
// is much darker than the strands.
function look(human, turn) {
  const pixel = .002, seen = new Map(), p = new Vector3(), up = new Vector3(0, 1, 0);
  human.root.updateMatrixWorld(true);
  for (const mesh of human.lod[0].filter(mesh => mesh.userData.groom)) {
    const { position, color, uv, hairMove } = mesh.geometry.attributes, { map, userData: { hair } } = mesh.material, index = mesh.geometry.index.array;
    const at = new Float32Array(3 * position.count);
    for (let i = 0; i < position.count; i++) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).applyAxisAngle(up, -turn);
      if (hair.under && mesh.isSkinnedMesh && hairMove) p.z -= backingDepth(hairMove.getX(i));
      p.toArray(at, 3 * i);
    }
    for (let k = 0; k < index.length; k += 3) {
      const [a, b, c] = [index[k], index[k + 1], index[k + 2]], [ax, ay, bx, by, cx, cy] = [a, b, c].flatMap(i => [at[3 * i] / pixel, at[3 * i + 1] / pixel]);
      const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(area) < 1e-6) continue;
      for (let x = Math.ceil(Math.min(ax, bx, cx)); x <= Math.max(ax, bx, cx); x++) for (let y = Math.ceil(Math.min(ay, by, cy)); y <= Math.max(ay, by, cy); y++) {
        const v = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area, w = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area, u = 1 - v - w;
        if (u < 0 || v < 0 || w < 0) continue;
        const mix = get => u * get(a) + v * get(b) + w * get(c), z = mix(i => at[3 * i + 2]), id = x * 4096 + y, last = seen.get(id);
        if (last && last.z > z) continue;
        let tone = mix(i => color.getY(i));
        if (map) {
          const { data, width, height } = map.image, [s, t] = [mix(i => uv.getX(i)) * width, mix(i => uv.getY(i)) * height].map((x, k) => MathUtils.clamp(Math.floor(x), 0, (k ? height : width) - 1));
          if (data[4 * (t * width + s) + 3] < 128) continue;
          tone *= (data[4 * (t * width + s) + 1] / 255) ** 2.2;
        }
        seen.set(id, { z, tone, backing: !uv });
      }
    }
  }
  const all = [...seen.values()], strands = all.filter(x => !x.backing).map(x => x.tone).sort((a, b) => a - b), usual = strands[strands.length >> 1];
  return { backing: 1 - strands.length / all.length, dark: all.filter(x => x.backing && x.tone < .5 * usual).length / all.length };
}

// Straight hair on the broad shoulders and tied hair over loose: the two that
// gather their backing most.
for (const file of files) for (const hair of file.startsWith('male') ? ['long'] : ['half_up']) {
  test(file + ' the backing of ' + hair + ' stays behind the strands as the head turns', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)), { hair: { id: hair, color: '#e8cf96' }, wardrobe: ['basic_top'] }), physics = createHairPhysics(human);
    for (const head of [{}, { yaw: 60, pitch: 10 }, { pitch: 30 }]) {
      human.setPose({ surfaceY: 0, joints: { ...relaxed, head } });
      physics.settle();
      for (let i = 0; i < 60; i++) physics.step(1 / 60);
      const { backing, dark } = look(human, 200 * MathUtils.DEG2RAD), where = JSON.stringify(head);
      if (process.env.SHOW) console.log(file, hair, where, backing.toFixed(4), dark.toFixed(4));
      assert.ok(dark < .02, where + ' shows dark backing on ' + (100 * dark).toFixed(1) + '% of the hair');
    }
    physics.dispose();
    human.dispose();
  });
}
