// A lab coat in a crowd: it goes over the clothes and lies on them as they are
// in each pose, on the double, on the full figure and in the change between them.
import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera } from 'three';
import { assembleHuman, library } from 'parametric-human';
import { bakePerson, createCrowd, walkClip } from 'parametric-human/crowd';
import { fitWorkwear, registerWorkwear } from 'parametric-human/wardrobe/workwear';
import { motionStates } from '../src/shared/cloth.mjs';
import { drawn } from './support/drawn.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

registerWorkwear(library);
const camera = new PerspectiveCamera(40, 16 / 9, .1, 200);
camera.position.set(0, 1, 2.5);
camera.updateMatrixWorld();
const levels = [{ triangles: 600, texels: 256, reach: .06, samples: 1 }];
const bow = { duration: 1, frames: 10, loop: false, pose: (human, t) => human.setPose({ surfaceY: 0, joints: { spine: { lean: 40 * t }, hip_l: { raise: 60 * t } } }) };
const clips = { walk: human => ({ ...walkClip(human), frames: 30, settle: .3, steps: 20 }), bow };
const dressed = () => assembleHuman(syntheticHuman(), { level: 'live', wardrobe: ['basic_top', 'trousers', 'lab_coat'] });
const coat = human => human.lod[0].find(mesh => /lab_coat_cloth/.test(mesh.material.name));
// How far apart two shapes are, but for one corner in a hundred.
const far = (a, b) => a.map((v, i) => Math.abs(v - b[i])).sort()[Math.floor(.99 * a.length)];
const human = dressed(), person = bakePerson(human, { levels, clips, cloth: true });

// How far the coat lies from where it does when it is laid anew.
function fresh(human) {
  const { array } = coat(human).geometry.attributes.position, lies = array.slice();
  fitWorkwear(human);
  const off = far(lies, array);
  array.set(lies);
  return off;
}

// Catches a coat that keeps the shape of a pose from before the clip, so that
// the legs come through its skirt.
test('a coat over the clothes is laid on them again for every moment of a baked clip', () => {
  const at = [.21, .53, .87], hangs = person => {
    const crowd = createCrowd([person], { switches: [], shadows: false }), member = crowd.add(person, { clip: 'walk' }), release = crowd.promote(member, human);
    const seen = at.map(t => {
      crowd.update(camera, t, { height: 1080, wait: true });
      const lies = drawn(coat(human));
      if (!person.cloth) assert.ok(fresh(human) < 1e-6, 'the coat is not laid on the clothes');
      return lies;
    });
    release();
    crowd.dispose();
    return seen;
  };
  const [baked, own] = [person, { ...person, cloth: undefined }].map(hangs);
  assert.ok(far(own[0], own[1]) > .03, 'the coat does not follow the legs');
  baked.forEach((lies, i) => assert.ok(far(lies, own[i]) < .01, `${far(lies, own[i])} m from the coat that is laid at ${at[i]} s`));
});

// Catches a coat that is laid in the pictures that show it, which takes longer
// than a picture has, or that stays behind in a clip that plays only once.
test('a figure in a coat has it laid before it shows, and shows it from then on', async t => {
  const crowd = createCrowd([person], { switches: [], shadows: false }), member = crowd.add(person, { clip: 'walk' }), off = [];
  t.after(() => crowd.dispose());
  crowd.promote(member, human, { clips });
  const over = motionStates.get(human).over ?? {}, { laying } = over;
  // The figure shows as soon as its cloth is ready, so look from the next stride on.
  const { duration } = person.clips.walk;
  let since = NaN, laid = 0;
  over.laying = level => { laid += member.hero.shown; return laying(level); };
  t.after(() => { over.laying = laying; });
  for (let f = 0; !(f > since + 110); f++) {
    if (f === since + 70) member.clip = 'bow';
    crowd.update(camera, f / 60, { height: 1080 });
    assert.ok(f < 3000, 'the figure never shows');
    if (member.hero.shown && Number.isNaN(since) && f / 60 % duration < 1 / 60) since = f;
    if ((f - since) % 9 === 0) off.push(fresh(human));
    await new Promise(done => setImmediate(done));
  }
  assert.equal(laid, 0, 'pictures that lay the coat');
  assert.ok(Math.max(...off) < .015, `the coat lies ${off.map(v => v.toFixed(4))} m from where it would be laid`);
});

// Catches a scarf that is left out of the bake: its ends then hang stiffly from
// the chest of the full figure, and jump where the double turns into it.
test('the ends of a scarf swing on a full figure whose cloth comes from the bake', () => {
  const human = assembleHuman(syntheticHuman(), { level: 'live', wardrobe: ['basic_top', 'trousers'], accessories: ['knit_scarf'] });
  // A scarf swings longer than a coat before it goes evenly with the steps.
  const person = bakePerson(human, { levels, clips: { walk: human => ({ ...walkClip(human), frames: 30 }) }, cloth: true }), knit = human.lod[0].filter(mesh => /knit_scarf/.test(mesh.material.name));
  // Each moment anew: a jump from the last would set it swinging.
  const hangs = person => [.21, .53, .87].map(t => {
    const crowd = createCrowd([person], { switches: [], shadows: false }), member = crowd.add(person, { clip: 'walk' }), release = crowd.promote(member, human);
    crowd.update(camera, t, { height: 1080, wait: true });
    const lies = knit.map(drawn);
    release();
    crowd.dispose();
    return lies;
  });
  const [baked, own] = [person, { ...person, cloth: undefined }].map(hangs);
  const off = baked.map((parts, i) => Math.max(...parts.map((lies, m) => far(lies, own[i][m]))));
  assert.ok(Math.max(...off) < .01, `the scarf lies ${off.map(v => v.toFixed(4))} m from where it swings`);
  human.dispose();
});
