// Closed shoes as they come, without the creases and foam of enableFootwearResponse().
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { assembleHuman, createHelperDriver, library } from 'parametric-human';
import { bakePerson, createCrowd, walkClip } from 'parametric-human/crowd';
import { bakeClip, rigFigure, walking } from 'parametric-human/export/formats';
import { loadHuman } from 'parametric-human/node';
import { evaluateLocomotionPose, planFootsteps } from 'parametric-human/solvers';
import { createFloorPosture } from 'parametric-human/solvers/floor-postures';
import { registerWorkwear } from 'parametric-human/wardrobe/workwear';
import { drapes } from '../src/shared/cloth.mjs';

const folder = process.env.HUMAN_BASES, skip = folder ? false : 'set HUMAN_BASES to the adult bases', DEG = Math.PI / 180;
registerWorkwear(library);

// Fault: a shoe folded at the joint of the toes like a hinge. On somebody who knelt the sole had a corner, the vamp a
// notch, and the shoe stood on its tip.
test('a shoe bends over the ball of a kneeling foot, and its heel and toe cap keep their shape', { skip }, async t => {
  const base = await loadHuman(join(folder, 'female_base.glb'));
  for (const id of ['oxford_shoes', 'chelsea_boot', 'shoes', 'work_boot']) {
    const figure = assembleHuman(base, { family: 'female', wardrobe: [id], pose: { surfaceY: 0 } }), mesh = figure.lod[0].find(({ material }) => material.name === 'Garment_feet'), { position } = mesh.geometry.attributes;
    t.after(() => figure.dispose());
    const p = new Vector3(), { foot_l: foot, ball_l: ball } = figure.bones;
    const seen = bone => {
      figure.root.updateMatrixWorld(true);
      const inverse = bone.matrixWorld.clone().invert();
      return i => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).applyMatrix4(inverse);
    };
    figure.root.updateMatrixWorld(true);
    const joint = ball.getWorldPosition(new Vector3()), stand = foot.matrixWorld.clone(), heel = [], cap = [], under = [];
    for (let i = 0; i < position.count; i++) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      if (p.x <= 0) continue;
      const ahead = p.z - joint.z;
      if (ahead < -.055 && p.y < .035) heel.push(i);
      if (ahead > .065) cap.push(i);
      // The outsole, one centimetre after another.
      const row = Math.round(ahead / .01) + 7;
      if (p.y < .03 && row >= 0 && row < 13 && !(under[row]?.y <= p.y)) under[row] = { i, y: p.y };
    }
    const line = under.filter(Boolean), shape = () => [[foot, heel], [ball, cap]].map(([bone, ids]) => ids.map(seen(bone)));
    // Which way each centimetre of the sole points as if the foot stood flat.
    const ways = () => {
      const at = seen(foot), points = line.map(({ i }) => at(i).applyMatrix4(stand));
      return points.slice(1).map((q, i) => Math.atan2(q.y - points[i].y, q.z - points[i].z) / DEG);
    };
    const cut = shape(), straight = ways(), posture = createFloorPosture(figure, { posture: 'one_knee', side: 'right' });
    posture.pose();
    for (const [part, k] of [['heel', 0], ['toe cap', 1]]) {
      const now = shape()[k], most = Math.max(...now.map((q, i) => q.distanceTo(cut[k][i])));
      assert.ok(now.length > 50, `${id}: found the ${part}`);
      assert.ok(most < 2e-4, `${id}: the ${part} is ${(1e3 * most).toFixed(2)} mm out of shape`);
    }
    const bent = ways().map((way, i) => way - straight[i]), corner = Math.max(...bent.slice(1).map((way, i) => way - bent[i]));
    assert.ok(bent.at(-1) - bent[0] > 40, `${id}: the sole bends by ${(bent.at(-1) - bent[0]).toFixed(0)} degrees`);
    assert.ok(corner < 25, `${id}: a corner of ${corner.toFixed(0)} degrees in the sole`);
    // Toes bend back by 58 degrees at most, and this foot stands steeper.
    const [back, front] = [line.at(-5), line.at(-1)].map(({ i }) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld)), tilt = Math.atan2(back.y - front.y, Math.hypot(back.x - front.x, back.z - front.z)) / DEG;
    assert.ok(tilt < 25, `${id}: the front of the sole is ${tilt.toFixed(0)} degrees off the floor`);
    posture.dispose();
  }
});

// Fault: straight steps from row to row of the last gave the toe a bevelled edge all the way round, like a cut stone.
test('the toe of a leather shoe is round', { skip }, async t => {
  for (const family of ['female', 'male']) {
    const figure = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { family, wardrobe: ['oxford_shoes'] }), { geometry: { index, attributes: { position } } } = figure.lod[0].find(({ material }) => material.name === 'Garment_feet');
    t.after(() => figure.dispose());
    const edges = new Map(), welt = .03;
    let most = 0, tip = -Infinity;
    for (let i = 0; i < position.count; i++) if (position.getX(i) > 0) tip = Math.max(tip, position.getZ(i));
    for (let k = 0; k < index.count; k += 3) {
      const ids = [0, 1, 2].map(j => index.getX(k + j)), [a, b, c] = ids.map(i => new Vector3().fromBufferAttribute(position, i));
      if (![a, b, c].every(p => p.x > 0 && p.y > welt && p.z > tip - .045)) continue;
      const way = b.sub(a).cross(c.sub(a)).normalize();
      if (!way.lengthSq()) continue;
      ids.forEach((i, j) => {
        const l = ids[(j + 1) % 3], key = Math.min(i, l) + '-' + Math.max(i, l), other = edges.get(key);
        if (other) most = Math.max(most, way.angleTo(other) / DEG);
        else edges.set(key, way);
      });
    }
    assert.ok(edges.size > 200, `${family}: found the toe`);
    assert.ok(most < 15, `${family}: an edge of ${most.toFixed(0)} degrees on the toe`);
  }
});

// Fault: only what laid the clothes in every pose bent the shoes. They folded at the joint of the toes, or kept the
// bend of an old pose, on a full figure that brings its cloth from the bake, in an exported walk and at `{ ms: 8 }`.
test('shoes also bend where the clothes are not laid in every pose', { skip }, async t => {
  const base = await loadHuman(join(folder, 'female_base.glb')), wearing = recipe => {
    const figure = assembleHuman(base, { family: 'female', ...recipe }), { geometry } = figure.lod[0].find(({ material }) => material.name === 'Garment_feet');
    t.after(() => figure.dispose());
    return { figure, points: () => geometry.attributes.position.array.slice() };
  };
  const far = (a, b) => a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i])), 0);
  const jointed = wearing({ wardrobe: ['derby'], level: { name: 'live', motion: 'joints' }, pose: { surfaceY: 0 } }), cut = jointed.points(), posture = createFloorPosture(jointed.figure, { posture: 'one_knee', side: 'right' });
  posture.pose();
  assert.ok(far(jointed.points(), cut) > .01, 'on one knee, with clothes that follow the joints');
  posture.dispose();
  jointed.figure.setPose({ surfaceY: 0 });
  assert.ok(far(jointed.points(), cut) < 1e-6, 'and straight again');

  const { figure, points } = wearing({ wardrobe: ['jeans', 'derby'], pose: { surfaceY: 0 } }), motion = walking(figure), rig = rigFigure(figure), clip = bakeClip(figure, rig, motion);
  const shapes = rig.parts.find(({ name }) => /Garment_feet/.test(name)).morphs, curves = shapes.map(({ name }) => clip.weights[name]);
  assert.ok(shapes.length >= 2 && shapes.length <= 10, `${shapes.length} shapes of the shoes in a file`);
  assert.ok(curves.every(curve => Math.max(...curve) > .9 && Math.min(...curve) < .1), 'each shows once in the stride');

  figure.setPose({ surfaceY: 0 });
  const small = [{ triangles: 1200, texels: 256, reach: .03, samples: 1 }], person = bakePerson(figure, { levels: small, clips: { walk: walkClip }, cloth: true }), crowd = createCrowd([person]), camera = new PerspectiveCamera(40, 1, .1, 50);
  t.after(() => crowd.dispose());
  figure.setPose({ surfaceY: 0 });
  const flat = points(), member = crowd.add(person, { position: [0, 0, -2.5], clip: 'walk' }), { duration } = person.clips.walk, seen = [];
  t.after(crowd.promote(member, figure, { at: 420 }));
  for (let i = 0; i < 6; i++) {
    crowd.update(camera, 3 + duration * i / 6, { height: 1080, wait: true });
    seen.push(far(points(), flat));
  }
  assert.ok(member.hero.shown && Math.max(...seen) > .01 && Math.min(...seen) < .003, `in a crowd by ${seen.map(v => (1e3 * v).toFixed(1))} mm`);
});

// Fault: a page that turns the joints with a solver and lays no clothes kept the shoes of the last pose. They stayed curled
// under flat feet when somebody who had knelt walked off, and folded at the joint of the toes in every step.
test('shoes find out by themselves that the toes have turned', { skip }, async t => {
  const figure = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { family: 'female', wardrobe: ['jeans', 'derby'], pose: { surfaceY: 0 } }), { skeleton } = figure, helpers = createHelperDriver(figure);
  t.after(() => figure.dispose());
  const { geometry } = figure.lod[0].find(({ material }) => material.name === 'Garment_feet'), points = () => geometry.attributes.position.array.slice();
  const far = (a, b) => a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i])), 0), cut = points();
  const plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 3 } }), { land } = plan.steps[2], times = [0, ...Array.from({ length: 8 }, (_, i) => land + i * .08)];
  const draw = seconds => { evaluateLocomotionPose(skeleton, plan, seconds); helpers(); };
  const laid = times.map(seconds => { draw(seconds); drapes.get(skeleton).lay(); return points(); }), bends = laid.map(shape => far(shape, cut));
  assert.ok(bends[0] < 1e-6 && Math.max(...bends) > .01, 'flat at first, bent in a step');

  const posture = createFloorPosture(figure, { posture: 'one_knee', side: 'right' });
  posture.pose();
  assert.ok(far(points(), cut) > .02, 'bent on one knee');
  posture.dispose();
  times.forEach((seconds, i) => {
    draw(seconds);
    assert.ok(far(points(), laid[i]) < 1e-6, `${seconds.toFixed(2)} s into the walk: ${(1e3 * far(points(), laid[i])).toFixed(1)} mm from the shoes of laid clothes`);
  });
  const { version } = geometry.attributes.normal;
  points();
  assert.equal(geometry.attributes.normal.version, version, 'nothing to draw again while the toes stay as they are');
  draw(land + .3);
  assert.ok(geometry.attributes.normal.version > version, 'and a new shape once they turn');
});
