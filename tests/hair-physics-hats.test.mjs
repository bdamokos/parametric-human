// Moving hair stays under the hat that it was pressed under.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createHairPhysics } from 'parametric-human/solvers/hair-physics';
import { relaxed } from './support/worn.mjs';

const folder = process.env.HUMAN_BASES, files = (folder ? await readdir(folder) : []).filter(file => file.endsWith('_base.glb'));
const wide = 180, high = 90;

// How many vertices of the hair cards that lie above the rim stand more than 1.5 mm out
// of the hat, seen from the middle of the head, and how far the worst does.
function outside(human) {
  human.root.updateMatrixWorld(true);
  const { skeleton, bones } = human, meshes = human.lod[0], { centre, radii, cover } = meshes.find(m => m.userData.groom).userData.groom;
  const back = skeleton.boneInverses[skeleton.bones.indexOf(bones.head)].clone().invert().multiply(bones.head.matrixWorld.clone().invert());
  const place = (mesh, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).applyMatrix4(back).sub(centre);
  const spot = p => Math.min(high - 1, Math.floor(Math.acos(p.y / p.length()) / Math.PI * high)) * wide + Math.min(wide - 1, Math.floor((Math.atan2(p.x, p.z) / Math.PI + 1) / 2 * wide));
  const hat = new Float32Array(wide * high), p = new Vector3(), face = new Triangle();
  for (const mesh of meshes.filter(m => m.material.name.startsWith('Accessory_'))) {
    const { index, attributes: { position } } = mesh.geometry, points = Array.from({ length: position.count }, (_, i) => place(mesh, i));
    for (let k = 0; k < index.count; k += 3) {
      face.set(points[index.getX(k)], points[index.getX(k + 1)], points[index.getX(k + 2)]);
      const n = Math.ceil(Math.max(face.a.distanceTo(face.b), face.b.distanceTo(face.c), face.c.distanceTo(face.a)) / .003) || 1;
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
        p.copy(face.a).multiplyScalar(1 - (i + j) / n).addScaledVector(face.b, i / n).addScaledVector(face.c, j / n);
        hat[spot(p)] = Math.max(hat[spot(p)], p.length());
      }
    }
  }
  let count = 0, most = 0;
  for (const mesh of meshes.filter(m => m.userData.groom && m.geometry.attributes.uv)) for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
    const at = place(mesh, i), out = at.length() - (hat[spot(at)] || Infinity);
    if (out < .0015) continue;
    // Hair from below the rim may swing up beside the hat.
    const d = mesh.isSkinnedMesh ? p.fromBufferAttribute(mesh.geometry.attributes.position, i).applyMatrix4(mesh.bindMatrix).sub(centre) : p.copy(at);
    d.divide(radii).normalize();
    if (d.y < cover.rim(Math.atan2(d.x, d.z))) continue;
    count++;
    most = Math.max(most, out);
  }
  return { count, most };
}

// A felt brim, a knit that hugs the head, and hair that hangs or falls close.
const worn = { female: [['lob', 'fedora'], ['long', 'beanie']], male: [['long', 'fedora'], ['bob', 'beanie']] };
for (const file of files) for (const [hair, hat] of worn[file.split('_')[0]] ?? []) {
  test(file + ' ' + hair + ' stays under a ' + hat + ' while the head turns', async () => {
    const pose = u => ({ joints: { ...relaxed, head: { yaw: -35 * u, pitch: -15 * u } } });
    const human = assembleHuman(await loadHuman(join(folder, file)), { hair, accessories: [hat], wardrobe: ['basic_top'], level: 'live', pose: pose(1) });
    const styled = outside(human), physics = createHairPhysics(human), check = label => {
      const { count, most } = outside(human);
      // Single tips may show at the rim in a fast shake.
      assert.ok(count <= styled.count + 6 && most < .006, label + ': ' + count + ' points of the hair stand out of the hat, by up to ' + (1000 * most).toFixed(1) + ' mm');
    };
    assert.ok(styled.count < 4, styled.count + ' points of the hair as it was styled stand out of the hat');
    physics.settle();
    check('settled');
    for (let i = 1; i <= 60; i++) {
      human.setPose(pose(Math.cos(i / 9)));
      physics.step(1 / 60);
      if (i % 20 === 0) check('shaking, frame ' + i);
    }
    physics.dispose();
    human.dispose();
  });
}
