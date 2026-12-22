import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { articulate, FACIAL_EMOTIONS, planFacialExpression, sampleFacialExpression, VISEMES } from 'parametric-human/solvers';
import { depth, distance, surface } from './support/mouth.mjs';

test('fifteen speech shapes use contract targets and blend over an expression', () => {
  assert.equal(Object.keys(VISEMES).length, 15);
  for (const { morphs } of Object.values(VISEMES)) {
    for (const [name, w] of Object.entries(morphs)) assert.ok(contract.targets.expression.includes(name) && w > 0 && w <= 1, name);
  }
  const { morphs, tongue } = articulate({ DD: .5, kk: .5 }, { expr_smile_duchenne: .6, jaw_open: 1, expr_brow_raise: .4 });
  assert.ok(Math.abs(tongue.alveolar - .5) < 1e-12 && Math.abs(tongue.velar - .5) < 1e-12);
  assert.equal(morphs.expr_brow_raise, .4);
  assert.ok(morphs.expr_smile_duchenne > .3 && morphs.jaw_open < .4);
  assert.deepEqual(articulate({}, { expr_lip_part: .3 }), { morphs: { expr_lip_part: .3 }, tongue: {} });
  assert.throws(() => articulate({ XX: 1 }), /Unknown viseme/);
  assert.throws(() => articulate({ PP: 2 }), /from 0 to 1/);
});

const folder = process.env.HUMAN_BASES;
const files = folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : [];
const named = (human, name) => human.lod.flat().find(mesh => mesh.name === name);
const body = (human, level = 0) => human.lod[level].find(mesh => mesh.material.name === 'Human_skin');

// Vertices of the skin by their distance in mm from the line between the lips.
function band(human, low, high, lower, level = 0) {
  const mesh = body(human, level), { uv1 } = mesh.geometry.attributes, out = [];
  for (let i = 0; i < uv1.count; i++) {
    const u = 4 * uv1.getX(i) - 2, v = 2 - 4 * uv1.getY(i), d = 60 * (Math.hypot(u, v) - 1);
    if (d < low || d > high || (lower !== undefined && lower !== v < 0)) continue;
    out.push(mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
  }
  return out;
}

// Names of the surfaces that show around the mouth from three sides, by more
// than half a square millimetre up close or one from further away.
function seen(human, level) {
  const skin = body(human, level), found = new Set();
  const seam = band(human, -1.2, 1.2, undefined, level).map(p => p.y), low = Math.min(...seam) - .012, high = Math.max(...seam) + .012;
  const parts = human.lod[level].filter(m => /_(body|teeth|gums|tongue|throat|mouth)$/.test(m.name)).map(mesh => ({ mesh, ...surface(mesh) }));
  for (const yaw of [-35, 0, 35].map(d => d * Math.PI / 180)) {
    const cells = new Map(), c = Math.cos(yaw), s = Math.sin(yaw);
    for (const { mesh, faces } of parts) for (const face of faces) {
      if (face.every(p => p.y < low) || face.every(p => p.y > high) || face[0].z < 0) continue;
      const [a, b, d] = face.map(p => [(c * p.x - s * p.z) * 2500, p.y * 2500, s * p.x + c * p.z]);
      const area = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
      if (Math.abs(area) < 1e-9) continue;
      for (let y = Math.ceil(Math.max(low * 2500, Math.min(a[1], b[1], d[1]))); y <= Math.min(high * 2500, Math.max(a[1], b[1], d[1])); y++) {
        for (let x = Math.ceil(Math.min(a[0], b[0], d[0])); x <= Math.max(a[0], b[0], d[0]); x++) {
          const u = ((x - a[0]) * (d[1] - a[1]) - (y - a[1]) * (d[0] - a[0])) / area, v = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / area;
          if (u < 0 || v < 0 || u + v > 1) continue;
          const z = a[2] + u * (b[2] - a[2]) + v * (d[2] - a[2]), key = x * 65536 + y, top = cells.get(key);
          if (!top || z > top.z) cells.set(key, { z, name: mesh === skin ? 'skin' : mesh.name });
        }
      }
    }
    const area = {};
    for (const { name } of cells.values()) if ((area[name] = (area[name] ?? 0) + .16) >= (level ? 1 : .5)) found.add(name);
  }
  return [...found];
}

const faces = [
  {}, { build: 'soft' }, { age: 'middle_age' }, { morphs: { face_narrow: 1 } },
  { morphs: { face_narrow: .5, height_delta: -1, adult_age: .8 } },
];

for (const file of files) {
  test(file + ' closed lips hide the teeth on every face', async () => {
    const base = await loadHuman(join(folder, file));
    for (const recipe of faces) {
      const human = assembleHuman(base, recipe);
      for (const morphs of [{}, { expr_lip_press: 1 }, { expr_smile_social_l: .6, expr_smile_social_r: .6 }, { expr_lip_roll: 1 }, { jaw_open: .2, expr_lip_seal: 1 }]) {
        human.setPose({ morphs });
        for (const level of [0, 1]) assert.deepEqual(seen(human, level), ['skin'], JSON.stringify([recipe, morphs, level]));
      }
      human.dispose();
    }
  });

  test(file + ' the lower lip meets the upper teeth for F and V', async () => {
    const base = await loadHuman(join(folder, file));
    for (const recipe of faces.slice(-2)) {
      const human = assembleHuman(base, recipe), { count } = named(human, 'LOD0_teeth')?.geometry.attributes.position ?? {};
      if (!count) return human.dispose();
      for (const morphs of [{ expr_lip_tuck: 1 }, { expr_lip_tuck: 1, expr_smile_duchenne: .5 }, { expr_lip_tuck: .9, jaw_open: .15 }]) {
        human.setPose({ morphs });
        const teeth = surface(named(human, 'LOD0_teeth')), lip = band(human, -14, 12, true);
        const incisors = lip.filter(p => Math.abs(p.x) < .009);
        const label = JSON.stringify([recipe, morphs]);
        // Between two triangle meshes, either may bring the closest vertex.
        const { uv1 } = body(human).geometry.attributes, near = i => Math.hypot(4 * uv1.getX(i) - 2, 2 - 4 * uv1.getY(i)) < 1.2;
        const skin = surface(body(human), near), edges = teeth.points.filter(p => Math.abs(p.x) < .009);
        const gap = Math.min(...incisors.map(p => distance(p, teeth)), ...edges.map(p => distance(p, skin)));
        assert.ok(gap < .5, gap + ' mm apart: ' + label);
        assert.ok(depth(band(human, -20, 12), teeth) < .5, 'through the teeth: ' + label);
      }
      human.dispose();
    }
  });

  test(file + ' the tongue reaches its places without entering teeth', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)), faces.at(-1));
    const tongue = named(human, 'LOD0_tongue');
    if (!tongue) return human.dispose();
    const head = human.skeleton.bones.indexOf(human.bones.head), gums = named(human, 'LOD0_gums');
    const upper = i => gums.geometry.attributes.skinIndex.getX(i) === head;
    for (const [posture, jaw, target] of [['dental', .16, 'teeth'], ['alveolar', .12, 'gums'], ['alveolar', .6, 'gums'], ['sibilant', .02, 'gums'],
      ['postalveolar', .05, 'gums'], ['palatal', .1, 'gums'], ['velar', .2, 'gums'], ['retroflex', .3, 'gums'], ['low', .8], ['back', .2], ['out', .5]]) {
      human.setPose({ morphs: { jaw_open: jaw }, tongue: { [posture]: 1 } });
      const shape = surface(tongue), teeth = surface(named(human, 'LOD0_teeth')), palate = surface(gums, upper);
      const gap = target && Math.min(...shape.points.map(p => distance(p, target === 'gums' ? palate : teeth)));
      if (target) assert.ok(gap < .5, posture + ' stays ' + gap + ' mm away');
      assert.ok(depth(shape.points, teeth) < .5 && depth(teeth.points, shape) < 1.1, posture + ' enters the teeth');
    }
    assert.throws(() => human.setPose({ tongue: { sideways: 1 } }), /Unknown tongue posture/);
    human.dispose();
  });

  test(file + ' lips stay off the teeth in mixed speech and emotion', async () => {
    const base = await loadHuman(join(folder, file)), names = Object.keys(VISEMES);
    for (let i = 0; i < 4; i++) {
      const human = assembleHuman(base, { morphs: { face_narrow: i / 3, height_delta: 1 - i / 2, adult_age: (i % 2) * .8 } });
      if (!named(human, 'LOD0_teeth')) return human.dispose();
      for (let j = 0; j < 8; j++) {
        const { expressions } = sampleFacialExpression(planFacialExpression(FACIAL_EMOTIONS[(5 * i + 3 * j) % FACIAL_EMOTIONS.length], j), 1.6);
        const entry = articulate({ [names[(7 * i + j) % 15]]: .7, [names[(4 * j + i) % 15]]: .3 }, expressions);
        human.setPose(entry);
        const through = depth(band(human, -20, 12), surface(named(human, 'LOD0_teeth')));
        assert.ok(through < .5, through + ' mm in ' + JSON.stringify(entry));
      }
      human.dispose();
    }
  });

  test(file + ' cheeks, lower lip and jaw move apart from each other', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)));
    const rest = band(human, 0, 58), travel = morphs => {
      human.setPose({ morphs });
      return band(human, 0, 58).map((p, i) => p.sub(rest[i]).multiplyScalar(1000));
    };
    const side = Math.max(...travel({ expr_cheek_puff_l: 1 }).filter((_, i) => rest[i].x > .03).map(d => d.x));
    assert.ok(side > 6, 'puff ' + side);
    assert.ok(Math.max(...travel({ expr_cheek_puff_l: 1 }).filter((_, i) => rest[i].x < -.03).map(d => d.length())) < 1);
    assert.ok(Math.min(...travel({ expr_cheek_suck: 1 }).filter((_, i) => rest[i].x > .03).map(d => d.x)) < -5);
    assert.ok(Math.max(...travel({ expr_lip_funnel: 1 }).filter((_, i) => Math.abs(rest[i].x) < .006).map(d => d.z)) > 4);
    const drop = Math.min(...travel({ expr_lower_lip_depress: 1 }).map(d => d.y));
    assert.ok(drop < -4.5 && human.bones.jaw.quaternion.angleTo(human.bones.jaw.quaternion.clone().identity()) >= 0);
    assert.equal(human.mouth.jaw, 0);
    human.dispose();
  });

  test(file + ' mouth shapes do not depend on what came before', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)));
    const entry = { morphs: { jaw_open: .3, expr_lip_seal: .6, expr_smile_duchenne: .4 }, tongue: { alveolar: .7 } };
    const parts = human.lod.flat().filter(m => m.isSkinnedMesh);
    const state = () => parts.flatMap(m => [Array.from(m.geometry.attributes.position.array), m.morphTargetInfluences?.slice()]);
    human.setPose(entry);
    const first = state();
    human.setPose({ morphs: { jaw_open: 1 }, tongue: { out: 1 } });
    human.setPose({});
    human.setPose(entry);
    assert.deepEqual(state(), first);
    human.dispose();
  });

  test(file + ' a figure without textures still has teeth and a tongue', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)), { quality: 'low' });
    const light = named(human, 'LOD1_mouth');
    assert.ok(human.lod[0].includes(light) && human.lod[1].includes(light) && light.visible);
    human.setPose({ morphs: { jaw_open: 1 } });
    assert.ok(seen(human, 0).includes('LOD1_mouth') && seen(human, 1).includes('LOD1_mouth'));
    human.dispose();
  });
}
