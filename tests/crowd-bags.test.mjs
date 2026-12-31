// A bag over a lab coat in a crowd. It is laid on the coat, so it has to come
// from where the coat comes from: the bake, or a tape of the full figure.
import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { assembleHuman, library } from 'parametric-human';
import { bakePerson, createCrowd, walkClip } from 'parametric-human/crowd';
import { registerWorkwear } from 'parametric-human/wardrobe/workwear';
import { overClothes } from '../src/crowd/over.mjs';
import { drawn } from './support/drawn.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

registerWorkwear(library);
const camera = new PerspectiveCamera(40, 16 / 9, .1, 200);
camera.position.set(0, 1, 2.5);
camera.updateMatrixWorld();
const levels = [{ triangles: 600, texels: 256, reach: .06, samples: 1 }];
const bow = { duration: 1, frames: 10, settle: .2, steps: 20, loop: false, pose: (human, t) => human.setPose({ surfaceY: 0, joints: { spine: { lean: 40 * t }, hip_l: { raise: 60 * t } } }) };
const clips = { walk: human => ({ ...walkClip(human), frames: 30, settle: .3, steps: 20 }), bow };
const human = assembleHuman(syntheticHuman(), { level: 'live', wardrobe: ['basic_top', 'trousers', 'lab_coat'], accessories: ['messenger_bag'] });
const person = bakePerson(human, { levels, clips, cloth: true }), bag = human.lod[0].filter(mesh => /messenger_bag/.test(mesh.material.name));
// The distance that one corner in a hundred exceeds, over all parts of the bag.
const far = (a, b) => Math.max(...a.map((part, m) => {
  const off = Float32Array.from({ length: part.length / 3 }, (_, i) => Math.hypot(...[0, 1, 2].map(k => part[3 * i + k] - b[m][3 * i + k]))).sort();
  return off[Math.floor(.99 * off.length)];
}));

// How far the bag lies from where it does when it is laid anew.
function fresh() {
  const all = human.lod[0].filter(mesh => mesh.geometry.attributes.normal).flatMap(({ geometry: { attributes: { position, normal } } }) => [position.array, normal.array]), before = all.map(array => array.slice());
  const lies = bag.map(mesh => mesh.geometry.attributes.position.array.slice());
  overClothes(human).lay();
  const off = far(lies, bag.map(mesh => mesh.geometry.attributes.position.array));
  all.forEach((array, i) => array.set(before[i]));
  return off;
}

// Catches a bag that hangs in the air where it was for the pose before, up to a
// quarter of a metre from the coat.
test('a bag follows the coat that it hangs over, from the bake and without it', t => {
  const at = [['walk', .21], ['walk', .53], ['walk', .87], ['bow', .4], ['bow', .95]], hangs = person => {
    const crowd = createCrowd([person], { switches: [], shadows: false }), seen = at.map(([clip, time]) => {
      const member = crowd.add(person, { clip }), release = crowd.promote(member, human);
      crowd.update(camera, time, { height: 1080, wait: true });
      const lies = bag.map(drawn);
      if (!person.cloth) assert.ok(fresh() < 1e-6, clip + ': the bag is not laid on the coat');
      release();
      return lies;
    });
    crowd.dispose();
    return seen;
  };
  const [baked, own] = [person, { ...person, cloth: undefined }].map(hangs);
  const off = baked.map((lies, i) => far(lies, own[i]));
  t.diagnostic(off.map(v => (1000 * v).toFixed(1)).join(' ') + ' mm from the bake to the bag that is laid in the pose');
  assert.ok(Math.max(...off) < .01, `${off.map(v => v.toFixed(3))} m apart at ${at.join(' ')}`);
});

// Catches a bag that goes round the hip and back with every swing of the arms, or
// a strap that snaps from one line to another.
test('a bag over a coat hangs steadily through a walk', t => {
  const clip = walkClip(human), moments = 36, chest = human.bones.spine_02, point = new Vector3();
  const lies = Array.from({ length: moments }, (_, i) => {
    clip.pose(human, i / moments * clip.duration);
    human.root.updateMatrixWorld(true);
    overClothes(human).lay();
    const back = chest.matrixWorld.clone().invert();
    return bag.map(mesh => {
      const { position } = mesh.geometry.attributes, out = new Float32Array(position.count * 3);
      for (let v = 0; v < position.count; v++) mesh.getVertexPosition(v, point).applyMatrix4(mesh.matrixWorld).applyMatrix4(back).toArray(out, 3 * v);
      return out;
    });
  });
  // Its way from one moment to the next, less the mean of that and the way after.
  const jumps = lies.map((now, i) => {
    const [before, after] = [lies.at(i - 1), lies[(i + 1) % moments]];
    return far(now, now.map((part, m) => part.map((_, k) => (before[m][k] + after[m][k]) / 2)));
  });
  t.diagnostic(jumps.map(v => (1000 * v).toFixed(0)).join(' ') + ' mm');
  assert.ok(Math.max(...jumps) < .01, `the bag jumps ${Math.max(...jumps).toFixed(3)} m`);
});

// Catches a bake file from before bags came along with the coat. The bag would
// hang in the air, or wear the cloth of something else.
test('a bake with a coat but without the bag over it asks to be baked again', () => {
  const garments = person.cloth.length - bag.length, without = { ...person, cloth: person.cloth.slice(0, garments), clips: Object.fromEntries(Object.entries(person.clips).map(([name, clip]) => [name, { ...clip, cloth: clip.cloth.slice(0, garments) }])) };
  const crowd = createCrowd([without], { switches: [], shadows: false }), member = crowd.add(without, { clip: 'walk' });
  assert.throws(() => crowd.promote(member, human), /bake again/);
  crowd.promote(member, human, { clips });
  crowd.dispose();
});

// Catches a bag that stays behind when only the coat is shown from a tape, as it is
// where nothing swings.
test('a bag follows the coat through clips without a run-up', async t => {
  const own = { ...person, cloth: undefined }, scene = createCrowd([own], { switches: [], shadows: false }), member = scene.add(own, { clip: 'walk' }), off = [];
  t.after(() => scene.dispose());
  scene.promote(member, human, { clips: { walk: human => ({ ...clips.walk(human), settle: 0 }), bow: { ...bow, settle: 0 } } });
  // It is compared at the same moments of a round each time, 60 pictures long.
  const picture = person.clips.walk.duration / 60;
  let since = NaN;
  for (let f = 0; !(f > since + 110); f++) {
    if (f === since + 70) member.clip = 'bow';
    scene.update(camera, f * picture, { height: 1080 });
    assert.ok(f < 4000, 'the figure never shows');
    if (member.hero.shown && Number.isNaN(since) && f % 60 === 0) since = f;
    if ((f - since) % 9 === 0) off.push(fresh());
    await new Promise(done => setImmediate(done));
  }
  t.diagnostic(off.map(v => (1000 * v).toFixed(0)).join(' ') + ' mm');
  assert.ok(Math.max(...off) < .03, `the bag lies ${off.map(v => v.toFixed(3))} m from where it would be laid`);
});
