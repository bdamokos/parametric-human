import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Ray, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { planFacialExpression, sampleFacialExpression } from 'parametric-human/solvers';
import { eachFace } from './support/clearance.mjs';

const at = joint => joint.getWorldPosition(new Vector3());
const vertices = (mesh, frame) => {
  const matrix = frame.clone().multiply(mesh.matrixWorld);
  return Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) =>
    mesh.getVertexPosition(i, new Vector3()).applyMatrix4(matrix));
};

// Sample a vertical line through the central incisors, just off their seam.
// A closed mouth should hide everything. At full gape the tongue should sit
// between the two rows of visible teeth.
function mouth(human, teeth, tongue) {
  const eyes = at(human.bones.eye_l).lerp(at(human.bones.eye_r), .5);
  const rays = Array.from({ length: 76 }, (_, i) => {
    const start = eyes.clone().add(new Vector3(.002, -.043 - .001 * i, .2));
    return { ray: new Ray(start, new Vector3(0, 0, -1)), z: -Infinity };
  });
  const hit = new Vector3(), skin = human.lod[0].find(m => m.name === 'LOD0_body');
  for (const mesh of [skin, teeth, tongue]) {
    eachFace(mesh, (face, box) => {
      if (box.min.x > rays[0].ray.origin.x || box.max.x < rays[0].ray.origin.x) return;
      for (const sample of rays) {
        const { ray } = sample;
        if (ray.origin.y < box.min.y || ray.origin.y > box.max.y) continue;
        if (ray.intersectTriangle(...face, false, hit) && hit.z > sample.z) {
          sample.z = hit.z;
          sample.visible = mesh.name;
        }
      }
    });
  }
  return rays.map(({ visible }) => visible).filter((name, i, all) => name !== all[i - 1]);
}

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' expression scores reach distinct lip and jaw targets at both detail levels', async () => {
    const h = assembleHuman(await loadHuman(join(folder, file)));
    for (const [emotion, key, sibling] of [['awed_wonder', 'expr_lip_pout_bite', 'expr_lip_pucker'],
      ['steely_focus', 'expr_jaw_clench', 'expr_lip_press']]) {
      const { expressions } = sampleFacialExpression(planFacialExpression(emotion, 13), 1.8);
      assert.ok(expressions[key] > .01);
      h.setPose({ morphs: expressions });
      for (const level of [0, 1]) {
        const skin = h.lod[level].find(m => m.name === 'LOD' + level + '_body');
        const index = skin.morphTargetDictionary[key], targets = skin.geometry.morphAttributes.position;
        const other = targets[skin.morphTargetDictionary[sibling]].array;
        assert.equal(skin.morphTargetInfluences[index], expressions[key]);
        assert.ok(targets[index].array.some(v => Math.abs(v) > .0005), 'inactive ' + key);
        assert.ok(targets[index].array.some((v, i) => Math.abs(v - other[i]) > .0005), 'duplicate ' + key);
      }
    }
    h.dispose();
  });
  test(file + ' facial features follow the head, eyelids and jaw', async () => {
    const base = await loadHuman(join(folder, file));
    const h = assembleHuman(base, { morphs: { face_narrow: .34, height_delta: -.7 } });
    const feature = id => h.lod[0].find(mesh => mesh.name === 'LOD0_' + id);
    const brows = feature('brows'), lashes = feature('lash_fibres'), teeth = feature('teeth'), tongue = feature('tongue');
    if (!h.meta.appearance || h.meta.appearance.quality === 'low') {
      assert.ok(!brows && !lashes && !teeth && !tongue);
      h.dispose();
      return;
    }
    const throat = feature('throat');
    assert.ok(throat?.isSkinnedMesh && throat.geometry.attributes.color);
    assert.ok(teeth.material.clearcoat > .4 && tongue.material.clearcoat > .2);
    const parts = [brows, lashes, teeth, tongue];
    for (const mesh of parts) {
      assert.ok(mesh?.visible);
      if (mesh === lashes) continue;
      assert.ok(mesh.isSkinnedMesh && mesh.material.map && mesh.geometry.attributes.uv);
      if (mesh === brows) {
        const { data } = mesh.material.map.image;
        assert.ok(mesh.material.transparent && data.some((v, i) => i % 4 === 3 && v < 5)
          && data.some((v, i) => i % 4 === 3 && v > 200), 'missing hair alpha');
      }
    }

    const skin = feature('body').name;
    assert.deepEqual(mouth(h, teeth, tongue), [skin]);
    const head = h.bones.head.matrixWorld.clone();
    const snapshot = () => {
      const frame = head.clone().multiply(h.bones.head.matrixWorld.clone().invert());
      return parts.map(mesh => vertices(mesh, frame));
    };
    const rest = snapshot(), wall = vertices(throat, head.clone().identity());
    h.setPose({ morphs: { jaw_open: 1 } });
    assert.deepEqual(mouth(h, teeth, tongue), [skin, teeth.name, tongue.name, teeth.name, skin]);

    const open = vertices(throat, head.clone().identity());
    assert.ok(open.some((v, i) => v.y < wall[i].y - .002), 'throat should follow the lower jaw');
    assert.ok(open.some((v, i) => v.distanceTo(wall[i]) < 1e-6), 'the roof should stay put');

    // Remove the rigid head turn to compare expression shifts in the rest frame.
    h.setPose({ joints: { head: { yaw: 35, pitch: 12 } }, morphs: { jaw_open: 1, blink_l: 1 } });
    const moved = () => snapshot().map((points, j) => points.map((p, i) => p.sub(rest[j][i])));
    const [, lash, bite, tip] = moved();
    assert.ok(Math.min(...lash.filter((p, i) => rest[1][i].x > 0).map(p => p.y)) < -.006, 'left lashes stayed open');
    assert.ok(lash.every((p, i) => rest[1][i].x > 0 || p.length() < .001), 'wink moved the opposite lashes');
    const front = points => points.reduce((best, p, i) => p.z > points[best].z ? i : best, 0);
    assert.ok(bite[front(rest[2])].length() < 1e-6, 'upper teeth moved with the lower jaw');
    assert.ok(Math.min(...bite.map(p => p.y)) < -.018 && tip[front(rest[3])].y < -.015,
      'lower teeth and tongue tip should descend together');
    // Raised brows take the upper lashes up with them, less far.
    h.setPose({ joints: { head: { yaw: 35, pitch: 12 } }, morphs: { expr_brow_raise: 1 } });
    const [up, lifted] = moved().map(points => Math.max(...points.map(p => p.y)));
    assert.ok(up > .002, 'brow did not rise');
    assert.ok(lifted > .0003 && lifted < up / 2, `lashes rose ${(lifted * 1000).toFixed(1)} mm`);

    // A raised brow whose inner end stays low is a glare. The skin goes along.
    const eye = h.meta.eyes.l, side = p => p.x > 0, inner = (p, i) => side(rest[0][i]) && rest[0][i].x < .02;
    const shift = morphs => {
      h.setPose({ morphs });
      return snapshot()[0].map((p, i) => p.sub(rest[0][i]).y);
    };
    const at = (values, pick) => values.filter((_, i) => pick(rest[0][i], i)).reduce((sum, v, _, { length }) => sum + v / length, 0);
    const arch = (p, i) => side(p) && p.x > .035 && p.x < .05;
    const outerUnit = shift({ expr_brow_raise: 1 }), innerUnit = shift({ expr_inner_brow_raise: 1 });
    assert.ok(at(outerUnit, arch) > .004 && at(outerUnit, inner) > .001, 'outer raise');
    assert.ok(at(innerUnit, inner) > .003 && at(innerUnit, arch) < .5 * at(innerUnit, inner), 'inner raise');
    assert.ok(Math.abs(at(outerUnit, arch) + at(innerUnit, arch) - at(outerUnit, inner) - at(innerUnit, inner)) < .002, 'both raises tilt the brows');
    const card = rest[0].filter(side), level = pick => Math.min(...card.filter(pick).map(p => p.y));
    assert.ok(level(p => p.x < .015) > level(p => p.x > .05) - .003, 'the brows frown at rest');
    const body = feature('body'), { position } = body.geometry.attributes, p = new Vector3();
    h.setPose({});
    const patch = [];
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i);
      if (Math.abs(p.x) < .02 && p.z > eye[2] && Math.abs(p.y - eye[1] - .035) < .006) patch.push([i, body.getVertexPosition(i, new Vector3()).y]);
    }
    h.setPose({ morphs: { expr_brow_raise: 1, expr_inner_brow_raise: 1 } });
    assert.ok(patch.length > 4 && patch.every(([i, y]) => body.getVertexPosition(i, p).y - y > .002), 'the forehead stayed put');
    h.setLOD(1);
    // A face without brows looks startled, so the coarse level keeps them.
    assert.deepEqual(parts.filter(mesh => mesh.visible), [brows]);
    h.dispose();
  });
}
