import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { ShaderLib, Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { articulate, createTissueMotion, FACIAL_EMOTIONS, planFacialExpression, sampleFacialExpression, VISEMES } from 'parametric-human/solvers';
import { band, body, depth, distance, named, seen, surface, through } from './support/mouth.mjs';
import { random } from './support/speech.mjs';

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

const faces = [
  {}, { build: 'soft' }, { age: 50 }, { morphs: { face_narrow: 1 } },
  { age: 65, morphs: { face_narrow: .5, height_delta: -1 }, proportions: { thigh: 1.1 } },
];
// Little skin lies between the edge of the gums and this chin.
// The first swallow moved the skin of the throat, but the light on it stayed until the second.
if (files.length) test('the first swallow of a person is shaded like the next', async () => {
  const human = assembleHuman(await loadHuman(join(folder, files[0])), { level: 'live', wardrobe: ['basic_top', 'trousers'] });
  const normals = () => (human.setPose({ mouth: { swallow: .5 } }), human.lod[0].find(mesh => mesh.material.name === 'Human_skin').geometry.attributes.normal.array.slice());
  const first = normals(), next = normals();
  assert.ok(first.every((x, i) => x === next[i]));
  human.dispose();
});

// A planner that moves only joints leaves the mouth alone while the same is asked of it.
// This fails when it is left alone for too long: the lips of an earlier pose, or a tongue
// that somebody else has moved since.
if (files.length) test('a mouth in a pose of the joints alone is the one that is asked for', async () => {
  const human = assembleHuman(await loadHuman(join(folder, files[0])), { level: 'live', wardrobe: ['basic_top', 'trousers'] });
  const skin = human.lod[0].find(mesh => mesh.material.name === 'Human_skin'), shown = () => [...skin.morphTargetInfluences, ...['jaw', 'tongue_01', 'tongue_02'].flatMap(name => human.bones[name]?.matrix.elements ?? [])];
  const open = { morphs: { jaw_open: .5 } }, smile = { morphs: { expr_smile_social_l: .6, expr_smile_social_r: .6 } }, asked = [open, { ...open, tongue: { alveolar: 1 } }, smile, { ...smile, mouth: { side: 3 } }, smile, {}, open];
  const whole = asked.map(entry => (human.setPose(entry), shown()));
  for (const [i, entry] of asked.entries()) for (const pass of ['first', 'again']) {
    human.poseJoints(entry);
    assert.deepEqual(shown(), whole[i], `mouth ${i}, ${pass}`);
  }
  human.setPose(smile);
  human.poseJoints(open);
  assert.deepEqual(shown(), whole[0], 'after a whole pose');
  human.dispose();
});

const thinChin = { face: { jaw_width: -.74, chin_width: -.54, chin_height: -.65, chin_projection: -.28, chin_side: -.27, mouth_width: .97, mouth_projection: .61, mouth_tilt: .5, lips: -.23, lip_balance: .54, lip_seam: .93, cheekbones: -.29, jowls: -.3 } };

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

  test(file + ' the lips of any face meet at rest and in a faint smile', async () => {
    const base = await loadHuman(join(folder, file)), next = random(5), mouth = contract.face.traits.filter(name => /^(lip|mouth|jaw|chin)/.test(name));
    for (let i = 0; i < 6; i++) {
      const face = Object.fromEntries(mouth.map(name => [name, 2 * next() - 1])), human = assembleHuman(base, { face, age: 20 + 70 * next() });
      for (const morphs of [{}, { expr_smile_social_l: .1, expr_smile_social_r: .1, expr_lip_pucker: .03 }]) {
        human.setPose({ morphs });
        assert.ok(!human.mouth || human.mouth.opening < .1, human.mouth?.opening + ' mm open: ' + JSON.stringify(face));
      }
      human.dispose();
    }
  });

  test(file + ' the line between resting lips waves, and its corners lie no higher than the rest', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)));
    human.setPose({});
    const seam = band(human, -.6, .6).map(p => [Math.abs(p.x), p.y * 1000]), half = Math.max(...seam.map(([x]) => x));
    const height = (from, to) => { const part = seam.filter(([x]) => x >= from * half && x <= to * half); return part.reduce((sum, [, y]) => sum + y, 0) / part.length; };
    const rise = height(.9, 1) - height(0, .6), dip = height(.25, .55) - height(0, .1);
    assert.ok(rise < .3 && rise > -2.5, rise + ' mm');
    assert.ok(dip > .3 && dip < 2, 'the middle dips by ' + dip + ' mm');
    human.dispose();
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
        assert.ok(gap < .1, gap + ' mm apart: ' + label);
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
    // In vowels and k the tip rests behind the lower teeth, or the tongue would hover over a dark gap.
    const crowns = named(human, 'LOD0_teeth'), jaw = human.skeleton.bones.indexOf(human.bones.jaw);
    for (const posture of ['palatal', 'velar', 'low', 'back']) {
      human.setPose({ morphs: { jaw_open: .3 }, tongue: { [posture]: 1 } });
      const front = list => list.reduce((a, b) => b.z > a.z ? b : a), lower = surface(crowns, i => crowns.geometry.attributes.skinIndex.getX(i) === jaw).faces.flat();
      const above = 1000 * (front(surface(tongue).points).y - front(lower).y);
      assert.ok(above < 0, posture + ' holds the tip ' + above.toFixed(1) + ' mm over the lower teeth');
    }
    human.dispose();
  });

  test(file + ' lips stay off the teeth in mixed speech and emotion', async () => {
    const base = await loadHuman(join(folder, file)), names = Object.keys(VISEMES);
    for (let i = 0; i < 4; i++) {
      const human = assembleHuman(base, { age: 25 + 40 * (i % 2), morphs: { face_narrow: i / 3, height_delta: 1 - i / 2 } });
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

  test(file + ' a wide mouth keeps its lining and gums behind the skin', async () => {
    const base = await loadHuman(join(folder, file)), { expressions } = sampleFacialExpression(planFacialExpression('belly_laugh', 1), 1.6);
    for (const recipe of [{}, { morphs: { face_narrow: 1 } }, thinChin]) {
      const human = assembleHuman(base, recipe);
      for (const pose of recipe === thinChin ? [{ morphs: { jaw_open: .8 } }] : [articulate({ I: 1 }), { morphs: { smile: 1 } }, { morphs: { expr_lip_stretch: 1 } }, { morphs: expressions }]) {
        human.setPose(pose);
        assert.equal(through(human), 0, JSON.stringify(pose));
      }
      human.dispose();
    }
  });

  test(file + ' lips keep their contact on a breathing figure', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)), faces.at(-1));
    const motion = createTissueMotion(human.lod.flat().filter(m => m.material.name === 'Human_skin'));
    for (const viseme of ['PP', 'FF']) {
      human.setPose(articulate({ [viseme]: 1 }, { expr_smile_duchenne: .7, jaw_open: .15 }));
      motion.apply({ chest: .003, abdomen: .004, lift: .001 });
      if (viseme === 'PP') for (const level of [0, 1]) assert.deepEqual(seen(human, level), ['skin']);
      else if (named(human, 'LOD0_teeth')) {
        const teeth = surface(named(human, 'LOD0_teeth')), lip = band(human, -14, 12, true).filter(p => Math.abs(p.x) < .009);
        assert.ok(Math.min(...lip.map(p => distance(p, teeth))) < .5);
        assert.ok(depth(band(human, -20, 12), teeth) < .5);
      }
    }
    motion.dispose();
    human.dispose();
  });

  test(file + ' light fades evenly from the front teeth to the throat', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)));
    const teeth = named(human, 'LOD0_teeth');
    if (!teeth) return human.dispose();
    const { vertexShader, fragmentShader } = ShaderLib.physical, shader = { uniforms: {}, vertexShader, fragmentShader };
    teeth.material.onBeforeCompile(shader, {});
    // The function is plain arithmetic, so it runs here as it does on the card.
    const source = shader.fragmentShader.match(/float mouthLight\(\) \{([\s\S]*?)\n\}/)[1].replaceAll('float ', 'const ');
    const light = new Function('vMouth', 'mouthOpening', 'mouthGap', 'mouthPlane', 'mix', 'smoothstep', `const { max, sqrt } = Math; ${source}`);
    const mix = (a, b, t) => a + (b - a) * t, step = (a, b, x) => (x = Math.min(1, Math.max(0, (x - a) / (b - a)))) * x * (3 - 2 * x);
    const head = human.bones.head, p = new Vector3(), bind = head.matrixWorld.clone().invert().premultiply(human.skeleton.boneInverses[human.skeleton.bones.indexOf(head)].clone().invert());
    for (const morphs of [{ expr_smile_duchenne: 1, expr_lip_part: .6 }, { expr_smile_social_l: .8, expr_smile_social_r: .8, expr_lip_part: .5 }, articulate({ DD: 1 }).morphs]) {
      human.setPose({ morphs });
      const { mouthOpening, mouthGap, mouthPlane, toMouth } = shader.uniforms;
      const at = (...v) => light({ x: v[0], y: v[1], z: v[2] }, mouthOpening.value, mouthGap.value, mouthPlane.value, mix, step);
      const crowns = Array.from({ length: teeth.geometry.attributes.position.count }, (_, i) =>
        teeth.getVertexPosition(i, p).applyMatrix4(teeth.matrixWorld).applyMatrix4(bind).applyMatrix4(toMouth.value).toArray());
      for (const v of crowns) {
        const here = at(...v);
        // The necks, 10 mm up, lie behind the lip.
        if (v[1] < 8 && Math.abs(v[0]) < 16 && v[2] < 10) assert.ok(here > .6, 'a dark front tooth ' + [v, here]);
        for (const [x, y, z] of [[.5, 0, 0], [0, .5, 0], [0, 0, .5]]) assert.ok(Math.abs(at(v[0] + x, v[1] + y, v[2] + z) - here) < .06, 'a step at ' + v);
      }
      assert.ok(at(0, 55, 0) < .15, 'a bright throat');
    }
    human.dispose();
  });

  test(file + ' the light mouth moves like the detailed one', async () => {
    const base = await loadHuman(join(folder, file));
    const [full, light] = [{}, { level: 'crowd' }].map(options => assembleHuman(base, options));
    for (const entry of [articulate({ aa: 1 }), { morphs: { jaw_open: 1 } }, articulate({ DD: 1 }), articulate({ TH: 1 })]) {
      const [a, b] = [full, light].map(human => {
        human.setPose(entry);
        return surface(named(human, 'LOD1_mouth')).points;
      });
      assert.ok(Math.max(...a.map((p, i) => p.distanceTo(b[i]) * 1000)) < 7, JSON.stringify(entry));
    }
    full.dispose();
    light.dispose();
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
    assert.ok(drop < -4.5, 'lower lip ' + drop);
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
    const human = assembleHuman(await loadHuman(join(folder, file)), { level: 'crowd' });
    const light = named(human, 'LOD1_mouth');
    assert.ok(human.lod[0].includes(light) && human.lod[1].includes(light) && light.visible);
    human.setPose({ morphs: { jaw_open: 1 } });
    assert.ok(seen(human, 0).includes('LOD1_mouth') && seen(human, 1).includes('LOD1_mouth'));
    human.dispose();
  });
}
