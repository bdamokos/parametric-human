import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createGarmentMotion, createIdleLife, evaluateLocomotionPose, groundStairs, planFootsteps, planStanding } from 'parametric-human/solvers';
import { firstCrossing } from './support/clearance.mjs';

// How far a point of the hem stands out of the curve through two neighbours on
// either side.
function tooth(mesh, sign) {
  const { uv, position } = mesh.geometry.attributes, end = Math.min(...uv.array.filter((_, k) => k % 2)), q = new Vector3();
  const rim = Array.from({ length: uv.count }, (_, i) => i).filter(i => uv.getY(i) === end && sign * position.getX(i) > 0).map(i => vertex(mesh, i));
  return Math.max(...rim.map((p, i) => {
    const at = k => rim[(i + k + rim.length) % rim.length];
    return q.copy(at(-1)).add(at(1)).multiplyScalar(4).sub(at(-2)).sub(at(2)).divideScalar(6).distanceTo(p);
  }));
}

const vertex = (mesh, i, p = new Vector3()) => mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);

// The last course before the facing turns inside has the longest drop
// in pattern space. Follow that edge around the finished, skinned leg.
function checkHem(mesh, leather, sign, widest) {
  const { uv, position } = mesh.geometry.attributes;
  let end = Infinity;
  for (let i = 0; i < uv.count; i++) end = Math.min(end, uv.getY(i));
  const rim = [];
  for (let i = 0; i < uv.count; i++) {
    if (uv.getY(i) !== end || sign * position.getX(i) <= 0) continue;
    rim.push(vertex(mesh, i));
  }
  const flat = rim.reduce((length, p, i) => length + .5 * p.distanceTo(rim.at(i - 1)), 0);
  // The shoe alone measures up to 225 mm from the counter over the laces.
  // Leave room for the cloth and its turned edge, but not for a flare.
  assert.ok(flat > .18 && flat < widest, 'formal hem laid flat measures ' + flat + ' m');

  // A cutout over the tongue can clear the shoe but leave two projecting
  // points. The hem drapes over the instep, so follow the leather itself:
  // the whole front edge has to lie on it, within the plies and the roll.
  const front = Math.max(...rim.map(p => p.z)), q = new Vector3();
  for (const p of rim) {
    if (p.z < front - .03) continue;
    const lift = Math.min(...leather.map(t => t.closestPointToPoint(p, q).distanceTo(p)));
    assert.ok(lift < .013, 'notch in hem of ' + lift + ' m');
  }
}

const folder = process.env.HUMAN_BASES;
for (const family of ['male', 'female']) {
  const file = folder && join(folder, family + '_base.glb');
  if (!file || !existsSync(file)) continue;
  test(family + ' formal hems taper to a continuous slant and clear the laces', async () => {
    const base = await loadHuman(file);
    for (const wardrobe of [['pleated_trousers', 'derby'], ['dinner_trousers', 'oxford_shoes']]) {
      const figure = assembleHuman(base, { build: 'lean', wardrobe });
      try {
        for (const [level, meshes] of figure.lod.entries()) {
          figure.setLOD(level);
          const pants = meshes.filter(m => m.material.name === 'Garment_bottom');
          const feet = meshes.filter(m => m.material.name === 'Garment_feet');
          const leather = feet.flatMap(mesh => {
            const { index } = mesh.geometry, at = i => vertex(mesh, index.getX(i));
            return Array.from({ length: index.count / 3 }, (_, i) => new Triangle(at(3 * i), at(3 * i + 1), at(3 * i + 2)));
          });
          for (const sign of [-1, 1]) checkHem(pants[0], leather, sign, family === 'male' ? .266 : .251);
          const hit = firstCrossing(feet, pants);
          assert.ok(!hit, wardrobe.join(' + ') + ' crossing at ' + hit?.point.toArray());
        }
      } finally { figure.dispose(); }
    }
  });
}

test('the hem of somebody who stands at ease lies on the shoe without teeth', { skip: !folder || !existsSync(join(folder, 'female_base.glb')) }, async () => {
  for (const [family, seed, uses, wardrobe] of [['female', 5, null, ['pleated_trousers', 'penny_loafer']], ['male', 9, ['pocket'], ['chinos', 'derby']]]) {
    const figure = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { wardrobe });
    const standing = planStanding(figure, { seed, ...uses && { uses } });
    figure.setPose(createIdleLife({ seed, standing: { ...standing, way: uses ? 1 : 0 } }).sample(4).pose);
    const pants = figure.lod[0].find(m => m.material.name === 'Garment_bottom');
    for (const sign of [-1, 1]) { const out = tooth(pants, sign); assert.ok(out < .0035, family + ' tooth of ' + out + ' m'); }
    figure.dispose();
  }
});

// On the way down stairs the rear shin leans 60 degrees over a flat shoe and
// the toes bend. Without a shape solved there the toecap came 2 cm out of the
// cloth. Beyond 45 degrees a pointed foot pushed the collar of a boot into it.
const files = Object.fromEntries(['male', 'female'].map(family => [family, folder && join(folder, family + '_base.glb')]));
test('the hem lies on the shoe down stairs and over a pointed foot', { skip: !existsSync(files.male ?? '') || !existsSync(files.female ?? '') }, async () => {
  const slot = (figure, name) => figure.lod[0].filter(m => m.material.name === name);
  const check = (figure, where) => {
    figure.root.updateMatrixWorld(true);
    const hit = firstCrossing(slot(figure, 'Garment_feet'), slot(figure, 'Garment_bottom'));
    assert.ok(!hit, where + ': the shoe comes through the hem at ' + hit?.point.toArray().map(v => v.toFixed(3)));
  };
  const walker = assembleHuman(await loadHuman(files.male), { build: 'athletic', wardrobe: ['chinos', 'derby'] });
  const plan = planFootsteps({ skeleton: walker.skeleton, targetPos: { x: 0, z: 4 }, seed: 2, ground: groundStairs({ rise: -.17, run: .29, count: 5, start: 1 }), walker: { age: 80, weaker: { side: 'left', strength: .4 } } });
  const motion = createGarmentMotion(walker);
  for (const time of [2.5, 2.6, 4.2, 6]) {
    for (let k = 3; k >= 0; k--) { evaluateLocomotionPose(walker.skeleton, plan, time - k / 30); walker.root.updateMatrixWorld(true); motion.step(1 / 30); }
    check(walker, 'stairs at ' + time + ' s');
  }
  walker.dispose();
  const pointed = assembleHuman(await loadHuman(files.female), { build: 'athletic', wardrobe: ['chinos', 'hiking_boot'] });
  for (const flex of [40, 48]) { pointed.setPose({ joints: { hip_l: { raise: 42 }, knee_l: { flex: 70 }, ankle_l: { flex }, ankle_r: { flex } } }); check(pointed, 'foot at ' + flex + ' degrees'); }
  pointed.dispose();
});

// The cloth of a shin that leans or lies has the calf to rest on. If it falls
// through, the leg looks broken below the knee.
const trailing = {
  'behind the walker': { hip_l: { raise: -10 }, knee_l: { flex: 40 }, ankle_l: { flex: -20 } },
  'behind the runner': { hip_l: { raise: -8 }, knee_l: { flex: 84 }, ankle_l: { flex: -25 } },
  'under the kneeling': { hip_l: { raise: 62, abduct: 6 }, knee_l: { flex: 140 }, ankle_l: { flex: -45 } },
};
for (const family of ['male', 'female']) test(family + ' trousers hang straight on a shin that lies down', { skip: !existsSync(files[family] ?? '') }, async () => {
  const base = await loadHuman(files[family]), p = new Vector3();
  for (const [id, build, level] of [['chinos', undefined, 'live'], ['jeans', undefined, 'crowd'], ['jeans', 'athletic', 'live'], ['pleated_trousers', 'soft', 'live']]) {
    const figure = assembleHuman(base, { build, level, wardrobe: [id, 'court_sneaker'] }), motion = createGarmentMotion(figure);
    const lod = Number(figure.detail.body === 'coarse'), [cloth] = figure.lod[lod].filter(m => m.material.name === 'Garment_bottom');
    const skin = figure.lod[lod].find(m => m.material.name === contract.asset.materials.skin), whole = skin.geometry.userData.fullIndex.array;
    const { position, uv } = cloth.geometry.attributes, end = Math.min(...uv.array.filter((_, i) => i % 2)), calf = figure.skeleton.bones.indexOf(figure.bones.calf_l);
    const { skinIndex, skinWeight } = skin.geometry.attributes, courses = [], shin = [];
    for (let i = 0; i < position.count; i++) {
      const n = Math.round((uv.getY(i) - end) * .064 / .04);
      if (position.getX(i) > 0 && n > 0 && n < 9) (courses[n] ??= []).push(i);
    }
    for (const i of new Set(whole)) for (let j = 0; j < 4; j++) if (skinIndex.getComponent(i, j) === calf && skinWeight.getComponent(i, j) > .97) shin.push(i);
    // Seen from the shin: up from the ankle, and forward.
    const place = () => {
      const knee = figure.bones.calf_l.getWorldPosition(new Vector3()), ankle = figure.bones.foot_l.getWorldPosition(new Vector3()), up = knee.sub(ankle).normalize();
      const bind = figure.skeleton.boneInverses[calf], ahead = new Vector3(0, 0, 1).transformDirection(bind).transformDirection(figure.bones.calf_l.matrixWorld);
      ahead.addScaledVector(up, -ahead.dot(up)).normalize();
      const seen = (mesh, i) => { vertex(mesh, i, p).sub(ankle); return [p.dot(up), p.dot(ahead)]; };
      const line = courses.map(ids => ids.reduce((sum, i) => sum + seen(cloth, i)[1], 0) / ids.length);
      const back = courses.map(ids => { const at = ids.map(i => seen(cloth, i)); return [at.reduce((sum, [h]) => sum + h, 0) / at.length, Math.min(...at.map(([, z]) => z))]; });
      return { line, back, leg: shin.map(i => seen(skin, i)) };
    };
    figure.setPose({});
    figure.root.updateMatrixWorld(true);
    motion.settle();
    const { line: still } = place();
    for (const [where, joints] of Object.entries(trailing)) {
      figure.setPose({ joints });
      figure.root.updateMatrixWorld(true);
      motion.settle();
      const { line, back, leg } = place(), off = line.map((z, n) => z - still[n]), label = `${id} ${build ?? ''} ${level} ${where}`;
      const bow = off.map((z, n) => Math.abs(z - off[1] - (off[8] - off[1]) * (n - 1) / 7)), sag = Math.max(...off.slice(1).map(Math.abs));
      assert.ok(sag < .034, `${label}: sags by ${sag.toFixed(3)} m`);
      assert.ok(Math.max(...bow.slice(1)) < .015, `${label}: bends by ${bow.slice(1).map(b => (1000 * b).toFixed(0))} mm`);
      for (const [h, z] of back.slice(1)) {
        const calfAt = Math.min(...leg.filter(([y]) => Math.abs(y - h) < .008).map(([, z]) => z));
        assert.ok(h < .06 || calfAt > z, `${label}: the calf comes ${(1000 * (z - calfAt)).toFixed(0)} mm out of the back at ${h.toFixed(2)} m`);
      }
    }
    figure.dispose();
  }
});
