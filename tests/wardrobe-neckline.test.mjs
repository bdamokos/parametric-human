// Collars and rollnecks on a thin and a heavy neck, on the built bases.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { crossingTest } from './support/clearance.mjs';

const folder = process.env.HUMAN_BASES, skip = !folder && 'needs built bases';
const bases = folder ? (await readdir(folder)).filter(file => /^(fe)?male_base\.glb$/.test(file)) : [];
const builds = { 'female_base.glb': 'lean', 'male_base.glb': 'broad' };
// How far the top edge may stand off the neck on average, in millimetres. Beside
// the opening of a camp shirt its collar lies on the chest.
const garments = { rib_turtleneck: 4, pique_polo: 6, western_shirt: 6, shirt_dress: 6, camp_shirt: 7 };
const directions = 16;

// The inside of the top edge in each direction round the neck.
function lip(meshes, neck) {
  const edge = Array.from({ length: directions }, () => []), p = new Vector3();
  for (const mesh of meshes) for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
    mesh.localToWorld(mesh.getVertexPosition(i, p)).sub(neck);
    if (p.y > -.1 && Math.hypot(p.x, p.z) < .14) edge[Math.floor((Math.atan2(p.x, p.z) / (2 * Math.PI) + .5) * directions) % directions].push(p.clone());
  }
  return edge.map(points => {
    const top = Math.max(...points.map(q => q.y)) - .008;
    return points.filter(q => q.y > top).reduce((a, b) => Math.hypot(a.x, a.z) < Math.hypot(b.x, b.z) ? a : b).add(neck);
  });
}

// The skin under the clothes is left out of the drawn faces, not of the mesh.
function skinFaces(body, box) {
  const index = (body.geometry.userData.fullIndex ?? body.geometry.index).array, faces = [];
  const at = i => body.localToWorld(body.getVertexPosition(i, new Vector3()));
  for (let k = 0; k < index.length; k += 3) {
    const a = at(index[k]);
    if (box.containsPoint(a)) faces.push(new Triangle(a, at(index[k + 1]), at(index[k + 2])));
  }
  return faces;
}

for (const file of bases) test(`collars on a ${builds[file]} neck, ${file}`, { skip }, async t => {
  const base = await loadHuman(join(folder, file));
  for (const [id, room] of Object.entries(garments)) await t.test(id, () => {
    const human = assembleHuman(base, { level: 'still', build: builds[file], wardrobe: [id] });
    const body = human.lod[0].find(m => m.material.name === 'Human_skin'), cloth = human.lod[0].filter(m => m.isSkinnedMesh && m.material.name === 'Garment_top');
    const near = new Vector3(), n = new Vector3();
    // Cut for another neck it stands off like a hoop or sinks in. A collar
    // that stays behind when the head turns ends up inside the neck.
    for (const [facing, head] of [['ahead', {}], ['turned', { yaw: 50, pitch: 15 }]]) {
      human.setPose({ joints: { head } });
      human.root.updateMatrixWorld(true);
      const neck = human.bones.neck_01.getWorldPosition(new Vector3()), box = new Box3().setFromCenterAndSize(neck, new Vector3(.3, .34, .3));
      const faces = skinFaces(body, box), gaps = lip(cloth, neck).map(p => {
        let gap = Infinity;
        for (const face of faces) {
          const d = 1000 * face.closestPointToPoint(p, near).distanceTo(p);
          if (d < Math.abs(gap)) gap = d * (near.subVectors(p, near).dot(face.getNormal(n)) < 0 ? -1 : 1);
        }
        return gap;
      });
      const mean = gaps.reduce((sum, gap) => sum + gap) / directions;
      assert.ok(mean <= room && Math.min(...gaps) > 0, `${id}, head ${facing}: ${gaps.map(gap => gap.toFixed(1))} mm off the neck`);
      const hit = crossingTest([body], null, box)(cloth);
      assert.ok(!hit, `${id}, head ${facing}: skin comes through at ${hit?.point.toArray().map(v => v.toFixed(3))}`);
    }
    human.dispose();
  });
});

// The plain tops are cut from the body. Cut too high, they stand up the nape
// like a funnel, most of all when the head bows. Where the cloth follows the
// throat, its edge steps at the neck muscles under a bowed chin.
for (const file of bases) test(`the crew neck of a plain top when the head moves, ${file}`, { skip }, async t => {
  const base = await loadHuman(join(folder, file));
  for (const id of ['basic_top', 'long_sleeve']) await t.test(id, () => {
    const human = assembleHuman(base, { level: 'live', wardrobe: [id] }), front = new Map();
    const body = human.lod[0].find(m => m.material.name === 'Human_skin'), cloth = human.lod[0].filter(m => m.isSkinnedMesh && m.material.name === 'Garment_top');
    // Seen from the root of the neck.
    const points = mesh => {
      const neck = human.bones.neck_01.getWorldPosition(new Vector3());
      return Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => mesh.localToWorld(mesh.getVertexPosition(i, new Vector3())).sub(neck));
    };
    for (const [name, head] of Object.entries({ upright: {}, bowed: { pitch: 20 }, 'bowed low': { pitch: 39 }, back: { pitch: -25 }, turned: { yaw: 50, pitch: 15 } })) {
      human.setPose({ joints: { head } });
      human.root.updateMatrixWorld(true);
      const now = cloth.map(points);
      const nape = Math.max(...now.flat().filter(p => p.z < 0 && Math.abs(p.x) < .015).map(p => p.y)) / human.nativeHeight;
      assert.ok(nape < .0175, `${id}, head ${name}: its back edge is ${(100 * nape).toFixed(2)} % of the body height above the root of the neck`);
      // The top point of each strip of 6 mm across the front.
      if (name === 'upright') now.forEach((all, m) => all.forEach((p, i) => {
        const strip = Math.round(p.x / .006), top = front.get(strip);
        if (p.z > .03 && Math.abs(p.x) < .066 && !(top?.p.y >= p.y)) front.set(strip, { p, m, i });
      }));
      const edge = [...front].sort(([a], [b]) => a - b).map(([, { p, m, i }]) => ({ p, moved: now[m][i].clone().sub(p) }));
      const step = Math.max(...edge.slice(1).map(({ p, moved }, k) => moved.distanceTo(edge[k].moved) / p.distanceTo(edge[k].p)));
      assert.ok(front.size > 18 && step < .5, `${id}, head ${name}: the front edge steps by ${step.toFixed(2)} mm per millimetre`);
      const box = new Box3().setFromCenterAndSize(human.bones.neck_01.getWorldPosition(new Vector3()), new Vector3(.3, .34, .3));
      const hit = crossingTest([body], null, box)(cloth);
      assert.ok(!hit, `${id}, head ${name}: skin comes through at ${hit?.point.toArray().map(v => v.toFixed(3))}`);
    }
    human.dispose();
  });
});

for (const file of bases) test(`the band of a V-neck keeps its width along the V, ${file}`, { skip }, async () => {
  // Fails if the band follows the contours of the pattern, which crowd together along the V:
  // it then shrinks to a thread there and frays where the cloth swallows it.
  const human = assembleHuman(await loadHuman(join(folder, file)), { level: 'live', wardrobe: [{ id: 'contrast_v_neck', color: '#ffffff', trim: '#00ff00' }] });
  const neck = human.bones.neck_01.getWorldPosition(new Vector3()), face = new Triangle(), middle = new Vector3();
  for (const lod of [0, 1]) {
    let area = 0;
    for (const mesh of human.lod[lod]) {
      const { position, color } = mesh.geometry.attributes, index = mesh.geometry.index?.array;
      if (mesh.material.name !== 'Garment_top' || !color) continue;
      for (let k = 0; k < index.length; k += 3) {
        const ids = index.subarray(k, k + 3);
        if (ids.some(i => color.getX(i) > .5 * color.getY(i))) continue;
        face.setFromAttributeAndIndices(position, ...ids).getMidpoint(middle).sub(neck);
        if (Math.abs(middle.x) < .11 && middle.y > -.2 && middle.z > .02) area += 1e4 * face.getArea();
      }
    }
    assert.ok(area > 45, `level ${lod}: the band covers ${area.toFixed(1)} cm² in front`);
  }
  human.dispose();
});
