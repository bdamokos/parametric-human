import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Matrix4, Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateSitToStandPose, planSitting, planSitToStand } from 'parametric-human/solvers';
import { createFloorPosture } from 'parametric-human/solvers/floor-postures';
import { enableSeatedFolds } from 'parametric-human/wardrobe/seated-folds';
import { drafts } from '../src/wardrobe/pants-fit.mjs';
import { eye } from './support/eye.mjs';
import { placed } from './support/showing.mjs';

enableSeatedFolds();
const seat = (raise = 88, flex = 88, abduct = 8, more) => ({ joints: { hip_l: { raise, abduct }, hip_r: { raise, abduct }, knee_l: { flex }, knee_r: { flex }, shoulder_l: { abduct: 40 }, shoulder_r: { abduct: 40 }, ...more } });
const slot = (figure, name) => figure.lod[0].filter(m => m.visible && m.material.name === name);
const chair = seat(), sofa = seat(106, 100, 10), { abs, max, min, round } = Math;

// The skin near a joint, hidden or not, and how far a point is from it.
function skinNear(figure, bone, reach) {
  const [skin] = slot(figure, 'Human_skin'), points = placed(skin), { array } = skin.geometry.userData.fullIndex ?? skin.geometry.index;
  const at = figure.bones[bone].getWorldPosition(new Vector3()), p = new Vector3(), faces = [];
  for (let k = 0; k < array.length; k += 3) if (p.fromArray(points, 3 * array[k]).distanceTo(at) < reach) faces.push(new Triangle(...[0, 1, 2].map(c => new Vector3().fromArray(points, 3 * array[k + c]))));
  return q => min(...faces.map(face => face.closestPointToPoint(q, p).distanceTo(q)));
}

// Points along an edge, each at `t`, rose `by` so much: how far the worst of them leaves the
// straight run of those around it.
function ragged(edge, reach = .3) {
  return edge.map(a => {
    const near = edge.filter(b => b.side === a.side && abs(b.t - a.t) < reach), mean = key => near.reduce((sum, b) => sum + b[key], 0) / near.length, t = mean('t'), by = mean('by');
    const slope = near.reduce((sum, b) => sum + (b.t - t) * (b.by - by), 0) / max(1e-9, near.reduce((sum, b) => sum + (b.t - t) ** 2, 0));
    return { t: a.t, off: abs(a.by - by - slope * (a.t - t)) };
  }).reduce((a, b) => b.off > a.off ? b : a);
}

for (const family of ['male', 'female']) {
  const file = process.env.HUMAN_BASES && join(process.env.HUMAN_BASES, family + '_base.glb');
  const check = (name, run) => test(`${family} ${name}`, { skip: !file }, run);
  let base;
  // A dressed figure, and where the stitches of the trousers lie on the flat pattern: t in
  // quarter turns outwards round the leg from its front, d in metres down from the belt.
  async function wear(wardrobe, build) {
    base ??= await loadHuman(file);
    let stitches, fit, belt;
    // Those of the belt lie above the first of the others.
    drafts.see = (_, all, cut, above = []) => { stitches = all; fit = cut; belt = above; drafts.see = null; };
    const figure = assembleHuman(base, { family, build, wardrobe });
    drafts.see = null;
    const [mesh] = slot(figure, 'Garment_bottom');
    // Each stitch in the world, and as the pelvis sees it: x to the left, y up along the trunk, z forward.
    const lie = (pose, some = stitches) => {
      figure.setPose(pose);
      figure.root.updateMatrixWorld(true);
      const points = placed(mesh), { pelvis } = figure.bones;
      const back = new Matrix4().multiplyMatrices(pelvis.matrixWorld, figure.skeleton.boneInverses[figure.skeleton.bones.indexOf(pelvis)]).invert();
      return some.map(({ id, t, d, x }) => { const here = new Vector3().fromArray(points, 3 * id); return { id, t, d, side: Math.sign(x), here, at: here.clone().applyMatrix4(back) }; });
    };
    return { figure, mesh, fit, stitches, belt, lie };
  }

  // The front of the lap rose in two horns in front of the button.
  check('the lap of a sitter leaves the front of the waistband in sight', async () => {
    for (const id of ['jeans', 'bermuda_shorts', 'track_shorts']) {
      const { figure, mesh, stitches, lie } = await wear([id]), top = min(...stitches.map(s => s.d)), belt = new Set(stitches.filter(s => s.d < top + .03 && abs(s.t) < .45).map(s => s.id));
      lie(chair);
      const from = [0, .7, 1], all = eye([mesh], from, { use: (_, i) => belt.has(i) }), now = eye([mesh], from);
      const seen = [...all].filter(([key, { near }]) => now.get(key).near < near + .002).length / all.size;
      assert.ok(seen > .36, `${id}: ${round(100 * seen)} % of the waistband`);
      figure.dispose();
    }
  });

  // The fork swung forward with the thighs, so the cloth lay flat across the gap between
  // them. The front of the knee was a tube two centimetres off the kneecap, and behind it
  // jeans had no folds.
  check('jeans fall into the groin, lie on the kneecap and fold behind the knee', async () => {
    const { figure, fit: { fork, cap }, mesh, lie } = await wear(['jeans']);
    for (const pose of [chair, sofa]) {
      const all = lie(pose), fly = all.filter(s => abs(s.t + .5) < .12 && abs(s.d - fork) < .02 && abs(s.at.x) < .02);
      const low = fly.reduce((sum, s) => sum.add(s.at), new Vector3()).divideScalar(fly.length);
      const lap = max(...all.filter(s => abs(s.at.z - low.z) < .015 && abs(s.at.x) > .05 && abs(s.at.x) < .13).map(s => s.at.y));
      assert.ok(lap - low.y > .065, `the lap is ${round(1e3 * (lap - low.y))} mm above the fork`);
      const from = skinNear(figure, 'calf_l', .13), off = max(...all.filter(s => s.side > 0 && abs(s.t) < .3 && abs(s.d - cap) < .05).map(s => from(s.here)));
      assert.ok(off < .018, `the cloth is ${round(1e3 * off)} mm off the kneecap`);
      // How much the cloth turns from face to face behind the knee, in degrees.
      const { array } = mesh.geometry.index, sheet = new Map(all.map(s => [s.id, s])), edges = new Map();
      let turns = 0, length = 0;
      for (let k = 0; k < array.length; k += 3) {
        const ids = [array[k], array[k + 1], array[k + 2]], [a, b, c] = ids.map(i => sheet.get(i));
        if ([a, b, c].some(s => !s || s.side < 0 || s.t < 1.1 && s.t > -.4 || abs(s.d - cap) > .1)) continue;
        const face = new Vector3().subVectors(b.at, a.at).cross(new Vector3().subVectors(c.at, a.at)).normalize();
        for (const [p, q] of [[a, b], [b, c], [c, a]]) {
          const key = min(p.id, q.id) + ',' + max(p.id, q.id), other = edges.get(key), long = p.at.distanceTo(q.at);
          if (other) { turns += long * face.angleTo(other); length += long; } else edges.set(key, face);
        }
      }
      const turn = turns / length * 180 / Math.PI;
      assert.ok(turn > 9, `the cloth turns by ${turn.toFixed(1)} degrees behind the knee`);
    }
    figure.dispose();
  });

  // On the way up the front of the leg was a round dome from the thigh to the shin, clear of the kneecap.
  check('long trousers lie on the kneecap of a leg raised to a stair', async () => {
    for (const id of ['jeans', 'chinos']) {
      const { figure, fit: { cap }, stitches, lie } = await wear([id]), front = stitches.filter(s => s.x > 0 && abs(s.t) < .3 && s.d > cap - .05 && s.d < cap + .08);
      for (const [raise, flex] of [[57, 91], [52, 69]]) {
        const all = lie(seat(0, 0, 4, { hip_l: { raise, abduct: 4 }, knee_l: { flex } }), front), from = skinNear(figure, 'calf_l', .16);
        const off = all.reduce((sum, s) => sum + from(s.here), 0) / all.length;
        assert.ok(off < .0125, `${id}, thigh at ${raise} and knee at ${flex} degrees: the cloth is ${(1e3 * off).toFixed(1)} mm off the kneecap`);
      }
      figure.dispose();
    }
  });

  // It was pulled in under the fly, and the cloth of the seat stood out below as a small bulge between the thighs.
  check('the seam between the legs of a sitter has no dent under the fly', async () => {
    for (const id of ['jeans', 'chinos']) {
      const { figure, fit: { fork }, stitches, lie } = await wear([id]), seam = stitches.filter(s => abs(s.x) < .003 && s.z < .09 && s.z > -.08 && s.d > fork - .03);
      const run = lie(chair, seam).sort((a, b) => b.at.y - a.at.y).map(s => s.at.z), dent = max(...run.map((z, i) => min(max(...run.slice(0, i + 1)), max(...run.slice(i))) - z));
      assert.ok(run.length > 9 && dent < .016, `${id}: ${round(1e3 * dent)} mm deep, ${run.length} stitches`);
      figure.dispose();
    }
  });

  // It ran back over the hip and forward again in a loop, and took the pocket along.
  check('the side seam of a sitter turns forward at the hip', async () => {
    for (const id of ['jeans', 'chinos']) {
      const { figure, lie } = await wear([id]);
      const [stands, ...sits] = [{}, chair, sofa].map(pose => {
        const seam = lie(pose).filter(s => s.side > 0 && abs(s.t - 1) < .06 && s.d > .05 && s.d < .40).sort((a, b) => a.d - b.d);
        let front = -Infinity, back = 0;
        for (const { at } of seam) { front = max(front, at.z); back = max(back, front - at.z); }
        return back;
      });
      for (const back of sits) assert.ok(back < .57 * stands, `${id}: ${round(1e3 * back)} mm back, ${round(1e3 * stands)} mm standing`);
      figure.dispose();
    }
  });

  // The joints that a stitch goes with change along the band and left a notch in its edge.
  check('the edges of the waistband stay even on a seat', async () => {
    const { figure, stitches, belt, lie } = await wear(['jeans']), top = min(...stitches.map(s => s.d)) + .004;
    for (const [edge, points] of [['upper', belt.filter(s => s.d < .006)], ['lower', stitches.filter(s => s.d < top)]]) {
      const stand = lie({}, points), rise = new Map();
      lie(chair, points).forEach((s, i) => rise.set(s.side + ' ' + s.t.toFixed(2), { side: s.side, t: s.t, by: s.at.y - stand[i].at.y }));
      const { off, t } = ragged([...rise.values()]);
      assert.ok(off < .003, `${edge} edge ${(1e3 * off).toFixed(1)} mm out of line at ${t.toFixed(2)}`);
    }
    figure.dispose();
  });

  // One stitch of the hem went along with the thigh and the next one did not.
  check('the hem of a T-shirt and the front of the waistband under it have no tooth on a seat', async () => {
    const { figure } = await wear(['basic_top', 'trousers']), worn = [['Garment_top', 1], ['Garment_bottom', -1]].map(([name, up]) => [name, up, slot(figure, name)[0]]);
    // The outermost stitch of the edge in each direction from the middle of the body.
    const edges = worn.map(([, up, mesh]) => {
      const stand = placed(mesh).slice(), edge = new Map();
      for (let k = 0; k < stand.length; k += 3) {
        const [x, y, z] = stand.slice(k, k + 3), t = Math.atan2(x, z) * 2 / Math.PI, key = round(t / .05);
        if (Math.hypot(x, z) < .3 && (up > 0 || z > .03) && !(up * y >= up * edge.get(key)?.y)) edge.set(key, { k, t, y, side: 1 });
      }
      return [...edge.values()];
    });
    figure.setPose(chair);
    figure.root.updateMatrixWorld(true);
    worn.forEach(([name, , mesh], i) => {
      const now = placed(mesh), { off, t } = ragged(edges[i].map(s => ({ ...s, by: now[s.k + 1] - s.y })), .15);
      assert.ok(off < .003, `${name} ${(1e3 * off).toFixed(1)} mm out of line at ${t.toFixed(2)}`);
    });
    figure.dispose();
  });

  // What shows, in mm2, although the body, all of it, would be in front of it.
  function through(figure, from, counts) {
    const [skin] = slot(figure, 'Human_skin'), { geometry } = skin, cut = geometry.index, step = .002;
    const sight = eye([skin, ...slot(figure, 'Garment_top'), ...slot(figure, 'Garment_bottom')], from, { step });
    geometry.index = geometry.userData.fullIndex ?? cut;
    const whole = eye([skin], from, { step });
    geometry.index = cut;
    return 4 * [...sight].filter(([key, { mesh, id, near, outer }]) => counts(mesh.material.name, outer, mesh, id) && whole.get(key)?.near > near + .01).length;
  }
  const squat = seat(112, 135, 12, { spine: { lean: 35 } });

  // The hem of a T-shirt rose at the back of somebody who leans forward, and one saw past the hip to the other knee.
  check('a T-shirt reaches down to the shorts in a squat', async () => {
    const { figure } = await wear(['basic_top', 'basic_shorts']);
    figure.setPose(squat);
    figure.root.updateMatrixWorld(true);
    for (const x of [-.8, .8]) {
      const hollow = through(figure, [x, .2, -1], (name, outer) => name === 'Human_skin' || !outer && name === 'Garment_bottom');
      assert.ok(hollow < 300, hollow + ' mm2 of a hollow');
    }
    figure.dispose();
  });

  // The skin ended just under the hem, and the opening on the outside of the thigh showed the T-shirt through the leg.
  check('the thigh goes on inside the hem of shorts in a squat', async () => {
    base ??= await loadHuman(file);
    for (const id of ['basic_shorts', 'bermuda_shorts', 'track_shorts']) {
      const figure = assembleHuman(base, { family, wardrobe: ['basic_top', id] });
      figure.setPose(squat);
      figure.root.updateMatrixWorld(true);
      // Under the chin one looks into the neckline, as into any.
      const chest = figure.bones.spine_03.getWorldPosition(new Vector3()).y, heights = new Map(slot(figure, 'Garment_top').map(mesh => [mesh, placed(mesh)]));
      for (const from of [[.47, .25, .88], [.8, 0, .6], [-.47, .25, .88], [-.8, 0, .6]]) {
        const gap = through(figure, from, (name, outer, mesh, id) => name === 'Garment_top' && heights.get(mesh)[3 * id + 1] < chest);
        assert.ok(gap < 400, `${id}: ${gap} mm2 of the T-shirt through the thigh from ${from}`);
      }
      figure.dispose();
    }
  });

  // The coarse mesh had no point just below the band of a tall figure, so its lap fell 16 cm into the belly.
  check('plain cloth lies on a seat at the same place on both levels', async () => {
    base ??= await loadHuman(file);
    for (const id of ['trousers', 'basic_shorts']) {
      const figure = assembleHuman(base, { build: 'muscular', stature: 'tall', wardrobe: [id] });
      figure.setPose(chair);
      const [fine, coarse] = figure.lod.map(meshes => { const points = placed(meshes.find(m => m.material.name === 'Garment_bottom')); return Array.from({ length: points.length / 3 }, (_, i) => new Vector3().fromArray(points, 3 * i)); });
      const off = max(...coarse.map(p => min(...fine.map(q => p.distanceTo(q)))));
      assert.ok(off < .04, `${id}: ${round(1e3 * off)} mm apart`);
      figure.dispose();
    }
  });

  // The thighs rose out of plain cloth and left a deep slit on either side of the belly, down to the fork.
  check('plain trousers and shorts run from the belly to the thighs without a slit on a low sofa', async () => {
    base ??= await loadHuman(file);
    for (const id of ['trousers', 'basic_shorts']) {
      const figure = assembleHuman(base, { family, wardrobe: [id] }), [mesh] = slot(figure, 'Garment_bottom');
      figure.setPose(sofa);
      figure.root.updateMatrixWorld(true);
      const points = placed(mesh), hip = figure.bones.thigh_l.getWorldPosition(new Vector3()), inLap = i => abs(points[3 * i]) < abs(hip.x) && points[3 * i + 1] > hip.y + .01 && points[3 * i + 2] > hip.z + .02 && points[3 * i + 2] < hip.z + .2;
      // How long the edges are where the cloth in view drops back by more than 12 mm.
      const seen = eye([mesh], [0, 1, 1], { use: (_, i) => inLap(i) }), edges = 3 * [...seen].filter(([key, { near }]) => [1, 65536].some(next => abs((seen.get(key + next)?.near ?? near) - near) > .012)).length;
      assert.ok(edges < 1000, `${id}: ${edges} mm of edges`);
      figure.dispose();
    }
  });

  // The cloth of the hips came to lie on the thigh as wide as it was, and stood off it in a pointed corner.
  check('plain cloth goes round the outer side of the thigh on a chair', async () => {
    base ??= await loadHuman(file);
    for (const [id, most] of [['trousers', .027], ['basic_shorts', .034]]) {
      const figure = assembleHuman(base, { family, wardrobe: [id] }), [mesh] = slot(figure, 'Garment_bottom');
      figure.setPose(chair);
      figure.root.updateMatrixWorld(true);
      const points = placed(mesh), hip = figure.bones.thigh_l.getWorldPosition(new Vector3()), along = figure.bones.calf_l.getWorldPosition(new Vector3()).sub(hip).normalize(), gap = skinNear(figure, 'thigh_l', .34);
      const off = Array.from({ length: points.length / 3 }, (_, i) => new Vector3().fromArray(points, 3 * i)).filter(p => { const q = p.clone().sub(hip), run = q.dot(along); return run > .05 && run < .2 && q.x > .04 && q.y > .03; }).map(gap);
      assert.ok(off.length > 100 && max(...off) < most, `${id}: ${round(1e3 * max(...off))} mm off the thigh, ${off.length} stitches`);
      figure.dispose();
    }
  });

  // Plain cloth kept the lap of the last seat on someone who stands again, up to 17 cm in front of the thighs.
  check('trousers and shorts hang after a seat as they did before', async () => {
    base ??= await loadHuman(file);
    for (const id of ['trousers', 'basic_shorts', 'jeans', 'bermuda_shorts']) {
      const figure = assembleHuman(base, { family, wardrobe: [id] }), [mesh] = slot(figure, 'Garment_bottom');
      const stand = () => { figure.setPose({}); figure.root.updateMatrixWorld(true); return placed(mesh); };
      const before = stand();
      figure.setPose(sofa);
      const off = stand().reduce((most, v, k) => max(most, abs(v - before[k])), 0);
      assert.ok(off < 1e-6, `${id}: ${(1000 * off).toFixed(1)} mm`);
      figure.dispose();
    }
  });

  // The hem at the front stood up in points and came through the shirt.
  check('the hem of shorts stays on the thigh in a deep squat', async () => {
    for (const id of ['bermuda_shorts', 'track_shorts']) {
      const { figure, lie, fit } = await wear([id]), all = lie(seat(112, 135, 12, { spine: { lean: 35 } })), from = skinNear(figure, 'thigh_l', .45);
      const off = max(...all.filter(s => s.side > 0 && abs(s.t) < .4 && s.d > fit.hem - .015).map(s => from(s.here)));
      assert.ok(off < .025, `${id} stands ${round(1e3 * off)} mm off`);
      figure.dispose();
    }
  });

  // The skin of the thighs that shows in front of the cloth, in mm2, from the direction `from`.
  function bareThighs(figure, mesh) {
    const [skin] = slot(figure, 'Human_skin'), worn = [mesh, ...slot(figure, 'Garment_top'), skin], { skinIndex, skinWeight } = skin.geometry.attributes;
    const thigh = Uint8Array.from({ length: skinIndex.count }, (_, i) => [0, 1, 2, 3].reduce((sum, k) => sum + (/^(thigh|calf)/.test(skin.skeleton.bones[skinIndex.getComponent(i, k)].name) && skinWeight.getComponent(i, k)), 0) > .5);
    return from => {
      figure.root.updateMatrixWorld(true);
      const cloth = eye([mesh], from);
      return [...eye(worn, from, { use: (m, i) => m !== skin || thigh[i] })].filter(([key, { mesh: hit, near }]) => hit === skin && cloth.get(key)?.outer && near < cloth.get(key).near + .03).length * 9;
    };
  }

  // Somebody who leans forward on the way down pressed the thighs through the cloth.
  check('no thigh comes through shorts on the way down to a low sofa', async () => {
    for (const [id, build] of [['bermuda_shorts', 'soft'], ['bermuda_shorts'], ['track_shorts']]) {
      const { figure, mesh } = await wear(['basic_top', id], build), seen = bareThighs(figure, mesh);
      const plan = planSitToStand({ skeleton: figure.skeleton, direction: 'sit', seatHeight: .35 });
      for (let time = 1.1; time < 2.1; time += .15) {
        evaluateSitToStandPose(figure.skeleton, plan, time);
        const bare = seen([0, 1, .8]);
        assert.ok(bare < 120, `${id}: ${bare} mm2 of thigh at ${time.toFixed(2)} s`);
      }
      figure.dispose();
    }
  });

  // The lap of a sitter was laid on thighs that open wide or on a single raised one, and the buttock
  // or the inside of the thigh came through.
  check('no thigh comes through shorts in a deep squat or on one knee', async () => {
    const back = [0, .2, -1], left = [1, .1, .1], above = [-.7, .6, .5];
    for (const [id, build, ...looks] of [['basic_shorts', undefined, ['deep_squat', back], ['one_knee', back]], ['track_shorts', 'soft', ['one_knee', left]], ['bermuda_shorts', undefined, ['one_knee', above]]]) {
      const { figure, mesh } = await wear(['basic_top', id], build), seen = bareThighs(figure, mesh);
      for (const [posture, from] of looks) {
        createFloorPosture(figure, { posture, side: id === 'bermuda_shorts' ? 'left' : 'right' }).pose();
        const bare = seen(from);
        assert.ok(bare < 60, `${id}, ${posture}: ${bare} mm2 of thigh`);
      }
      figure.dispose();
    }
  });

  // The shirt under a closed coat is not drawn. From the front one looked past the
  // waistband into an empty coat.
  check('a closed blazer over chinos is not hollow on a chair', async () => {
    const { figure } = await wear(['blazer', 'chinos']), [skin] = slot(figure, 'Human_skin'), { geometry } = skin;
    figure.setPose(planSitting(figure, { seed: 4, seat: .45 }).pose);
    figure.root.updateMatrixWorld(true);
    const from = [0, -.2, 1], clothes = figure.lod[0].filter(m => m.visible && m.isSkinnedMesh && /^(Garment_|Human_skin)/.test(m.material.name)), sight = eye(clothes, from), cut = geometry.index;
    geometry.index = geometry.userData.fullIndex ?? cut;
    const whole = eye([skin], from);
    geometry.index = cut;
    // Lining that is seen although the body, all of it, would be in front of it.
    const hollow = [...sight].filter(([key, { mesh, near, outer }]) => !outer && mesh.material.name === 'Garment_outerwear' && whole.get(key)?.near > near).length * 9;
    assert.ok(hollow < (family === 'male' ? 3300 : 600), hollow + ' mm2 of the inside');
    figure.dispose();
  });

  // The strip of shirt behind the waistband widens with the lap. Shorts, which lie on the skin of
  // the knee as well, did not tell it how far the thighs are raised, and it lost all of its points.
  check('the shirt behind the waistband of shorts widens under a closed blazer', async () => {
    const { figure } = await wear(['blazer', 'bermuda_shorts']), [strip] = figure.lod[0].filter(m => m.userData.behind), { position } = strip.geometry.attributes;
    const wide = pose => { figure.setPose(pose); return max(...position.array.filter((_, k) => k % 3 === 0)); };
    const narrow = wide({}), lap = wide(chair);
    assert.ok(lap > narrow + .005, `${narrow} m on somebody who stands, ${lap} m on a seat`);
    assert.equal(wide({}), narrow);
    figure.dispose();
  });
}
