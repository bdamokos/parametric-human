import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Matrix4, Ray, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { eachFace } from './support/clearance.mjs';
import { release } from './support/release.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { enableWardrobeStyling } from 'parametric-human/wardrobe/styling';

enableWardrobeStyling();

const folder = process.env.HUMAN_BASES, real = { skip: !folder && 'needs HUMAN_BASES' };
const { PI, sin, cos, sqrt, max, abs, min } = Math;
const load = async (family, recipe) => assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { family, level: 'live', ...recipe });
const named = (figure, level, pattern) => figure.lod[level].filter(m => pattern.test(m.material.name));

test('a misspelt way to wear a top, or one its cut does not take, is refused', () => {
  const dress = piece => assembleHuman(syntheticHuman(), { wardrobe: [piece], level: 'crowd' });
  assert.throws(() => dress({ id: 'oxford_shirt', sleeves: 'rolled' }), /forearm or elbow/);
  assert.throws(() => dress({ id: 'oxford_shirt', tuck: 'half' }), /in or front or out/);
  assert.throws(() => dress({ id: 'cable_sweater', tuck: 'in' }), /front or out/);
  assert.throws(() => dress({ id: 'camp_shirt', sleeves: 'elbow' }), RangeError);
  assert.throws(() => dress({ id: 'hoodie', tuck: 'front' }), RangeError);
});

test('a shirt cut to hang out is the same when told to', () => {
  const cloth = piece => {
    const figure = assembleHuman(syntheticHuman(), { wardrobe: [piece], level: 'crowd' });
    release(figure);
    return figure.lod.flat().filter(m => m.material.name === 'Garment_top').map(m => m.geometry.attributes.position.array);
  };
  for (const id of ['oxford_shirt', 'henley']) assert.deepEqual(cloth({ id, tuck: 'out' }), cloth(id));
});

const bends = {
  straight: { elbow_l: { flex: 0 } },
  half: { elbow_l: { flex: 45 } },
  square: { shoulder_l: { raise: 25 }, elbow_l: { flex: 90 } },
  closed: { shoulder_l: { raise: 30 }, elbow_l: { flex: 140 } },
  turned: { shoulder_l: { raise: 30 }, elbow_l: { flex: 80 }, wrist_l: { twist: 70 } },
};

// From all sides of the left forearm: a bare arm below the sleeve and cloth on
// it above, and no end of the skin to see on looking into the sleeve.
for (const [family, build, id, sleeves] of [
  ['female', 'athletic', 'oxford_shirt', 'elbow'], ['male', 'broad', 'oxford_shirt', 'forearm'],
  ['female', 'broad', 'cable_sweater', 'forearm'], ['male', 'athletic', 'hoodie', 'elbow'],
]) test(`the bare forearm is whole below the ${id} worn to the ${sleeves}`, real, async () => {
  const figure = await load(family, { build, wardrobe: [{ id, sleeves }] });
  release(figure);
  const at = name => new Vector3().setFromMatrixPosition(figure.bones[name].matrixWorld), ray = new Ray(), hit = new Vector3();
  // Where the sleeve ends, from the elbow. On the straight arm nothing else is near.
  const ends = [0, 0];
  for (const level of [0, 1]) for (const [name, joints] of Object.entries(bends)) {
    figure.setLOD(level);
    figure.setPose({ joints: { shoulder_l: { abduct: 35 }, ...joints } });
    figure.root.updateMatrixWorld(true);
    const where = `level ${level}, ${name}`, elbow = at('lowerarm_l'), wrist = at('hand_l'), axis = wrist.clone().sub(elbow), length = axis.length();
    axis.normalize();
    const side = new Vector3(0, 1, 0).cross(axis).normalize(), up = new Vector3().crossVectors(axis, side);
    const along = p => p.clone().sub(elbow).dot(axis), off = p => p.clone().sub(elbow).addScaledVector(axis, -along(p)).length();
    const skin = named(figure, level, /^Human_skin$/), cloth = named(figure, level, /^Garment_top$/), faces = [], edges = new Map();
    const key = p => p.toArray().map(v => Math.round(v * 1e5)).join();
    for (const mesh of [...skin, ...cloth]) eachFace(mesh, face => {
      if (face.every(p => off(p) > .17 || along(p) < 0 || along(p) > length)) return;
      // The chest is no part of the arm.
      const bare = skin.includes(mesh);
      if (bare && face.some(p => off(p) > .075)) return;
      faces.push({ face, bare });
      face.forEach((p, i) => {
        if (!bare) { if (name === 'straight' && off(p) < .075) ends[level] = max(ends[level], along(p)); return; }
        const q = face[(i + 1) % 3], pair = [key(p), key(q)].sort().join();
        edges.set(pair, edges.has(pair) ? null : p.clone().lerp(q, .5));
      });
    });
    const edge = ends[level];
    assert.ok(edge > .05 && edge < .7 * length, `${where}: the sleeve ends ${edge.toFixed(3)} m below the elbow`);
    const first = () => {
      let near = Infinity, found = null;
      for (const f of faces) if (ray.intersectTriangle(...f.face, false, hit) && hit.distanceTo(ray.origin) < near) [near, found] = [hit.distanceTo(ray.origin), f];
      return found;
    };
    const seenAt = (t, a) => {
      ray.direction.copy(side).multiplyScalar(-cos(a)).addScaledVector(up, -sin(a));
      ray.origin.copy(elbow).addScaledVector(axis, t).addScaledVector(ray.direction, -.16);
      return first();
    };
    const upper = at('upperarm_l').sub(elbow).projectOnPlane(axis).normalize(), bent = joints.elbow_l.flex > 45;
    for (let i = 0; i < 24; i++) {
      // From the side of the upper arm one would look out from within it.
      const within = bent && upper.dot(side) * cos(i * PI / 12) + upper.dot(up) * sin(i * PI / 12) > .2;
      if (!within) for (let t = .04; t < edge - .012; t += .004) assert.ok(!seenAt(t, i * PI / 12)?.bare, `${where}: the arm comes through the sleeve ${(1000 * (edge - t)).toFixed(0)} mm above its end`);
      // In front of a closed arm there is the chest.
      if (!within && name !== 'closed') for (let t = edge + .006; t < .9 * length; t += .02) assert.ok(seenAt(t, i * PI / 12)?.bare, `${where}: a hole in the arm ${(1000 * (t - edge)).toFixed(0)} mm below the sleeve`);
    }
    const open = [...edges.values()].filter(p => p && along(p) > .02 && along(p) < edge && off(p) < .06);
    let views = 0, seen = 0;
    for (const p of open) for (let i = 0; i < 40; i++) {
      const z = 1 - (i + .5) / 40, r = sqrt(1 - z * z), a = i * 2.39996;
      ray.direction.copy(axis).multiplyScalar(z).addScaledVector(side, r * cos(a)).addScaledVector(up, r * sin(a));
      ray.origin.copy(p).addScaledVector(ray.direction, 1e-4);
      views++;
      if (!first()) seen++;
    }
    assert.ok(seen <= .02 * views, `${where}: one sees where the arm ends, from ${seen} of ${views} views`);
  }
});

// What one meets first on the way in to the waist, `a` round it from the front
// and `d` below the top of the trousers.
function facing(figure, bind, belt) {
  const move = new Matrix4().multiplyMatrices(figure.bones.pelvis.matrixWorld, bind), ray = new Ray(), hit = new Vector3(), faces = [];
  for (const mesh of named(figure, 0, /^(Human_skin|Garment_top|Garment_bottom)$/)) eachFace(mesh, face => { faces.push([mesh.material.name, face]); });
  return (a, d) => {
    ray.direction.set(-sin(a), 0, -cos(a));
    ray.origin.copy(ray.direction).multiplyScalar(-.34).setY(belt - d);
    ray.applyMatrix4(move);
    let near = Infinity, found;
    for (const [name, face] of faces) if (ray.intersectTriangle(...face, false, hit) && hit.distanceTo(ray.origin) < near) [near, found] = [hit.distanceTo(ray.origin), name];
    return found;
  };
}

const open = { shoulder_l: { abduct: 60 }, shoulder_r: { abduct: 60 } };
const stances = {
  standing: open,
  walking: { ...open, hip_l: { raise: 28 }, hip_r: { raise: -12 }, knee_r: { flex: 20 } },
  reaching: { ...open, shoulder_l: { raise: 150 } },
  seated: { ...open, hip_l: { raise: 85 }, hip_r: { raise: 85 }, knee_l: { flex: 85 }, knee_r: { flex: 85 } },
};
for (const [family, build, top, bottom] of [
  ['male', 'athletic', 'oxford_shirt', 'chinos'], ['female', 'broad', 'oxford_shirt', 'a_line_skirt'],
  ['female', 'athletic', 'henley', 'jeans'], ['male', 'broad', 'breton', 'pleated_trousers'],
]) test(`the ${top} goes into the ${bottom} or over them where it should`, real, async () => {
  const hems = {};
  for (const tuck of ['in', 'front', 'out']) {
    const figure = await load(family, { build, wardrobe: [{ id: top, tuck }, bottom] });
    release(figure);
    figure.root.updateMatrixWorld(true);
    const bind = figure.bones.pelvis.matrixWorld.clone().invert(), p = new Vector3();
    const each = (pattern, visit) => named(figure, 0, pattern).forEach(m => { for (let i = 0; i < m.geometry.attributes.position.count; i++) visit(m.getVertexPosition(i, p).applyMatrix4(m.matrixWorld)); });
    let belt = -Infinity, back = Infinity;
    each(/^Garment_bottom$/, q => { if (abs(q.x) < .1) belt = max(belt, q.y); });
    each(/^Garment_top$/, q => { if (abs(q.x) < .04 && q.z < 0) back = min(back, q.y); });
    hems[tuck] = belt - back;
    for (const [name, joints] of Object.entries(stances)) {
      figure.setPose({ joints });
      figure.root.updateMatrixWorld(true);
      const see = facing(figure, bind, belt), say = `${tuck}, ${name}`;
      for (let i = 0; i < 48; i++) for (const d of [-.04, -.015, 0, .015]) assert.notEqual(see(i * PI / 24, d), 'Human_skin', `${say}: skin at the waist, ${i * 7.5} degrees round`);
      // The lap of a seated figure is in the way of what is below.
      if (name === 'seated') continue;
      // A raised arm draws the sides of a shirt up with it.
      for (const [a, over] of [[.1, tuck === 'out'], [-.2, tuck === 'out'], [.4, tuck === 'out'], ...name === 'reaching' ? [] : [[PI / 2, tuck !== 'in'], [-PI / 2, tuck !== 'in']], [2.4, tuck !== 'in'], [PI, tuck !== 'in']])
        for (const d of [.026, .045]) assert.equal(see(a, d), over ? 'Garment_top' : 'Garment_bottom', `${say}: ${d} m below the waist at ${a}`);
    }
  }
  assert.ok(hems.out > .07 && hems.front > .85 * hems.out, `the back of a half tuck hangs ${hems.front} m, untucked ${hems.out} m`);
});
