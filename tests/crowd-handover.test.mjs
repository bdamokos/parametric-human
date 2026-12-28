// Somebody in a crowd whom the camera walks up to: the change from the light
// double to the full figure costs no picture and shows nothing.
import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera } from 'three';
import { assembleHuman } from 'parametric-human';
import { bakePerson, createCrowd } from 'parametric-human/crowd';
import { prepareClothes } from 'parametric-human/solvers';
import { syntheticHuman } from './support/synthetic.mjs';

const small = [{ triangles: 1200, texels: 128, reach: .03, samples: 1 }, { triangles: 300, texels: 64, reach: .06, samples: 1 }];
const camera = new PerspectiveCamera(40, 16 / 9, .1, 200);
camera.position.set(0, 1, 9);
const step = angle => (human, t) => human.setPose({ surfaceY: 0, joints: { hip_l: { raise: angle * Math.sin(2 * Math.PI * t) }, hip_r: { raise: -angle * Math.sin(2 * Math.PI * t) } } });
const clips = { stride: { duration: 1, frames: 10, settle: .3, pose: step(28) }, sway: { duration: 1, frames: 10, settle: .3, pose: step(9) } };
const dressed = () => assembleHuman(syntheticHuman(), { wardrobe: ['basic_top', 'a_line_skirt'] });
let person;
const walker = () => person ??= bakePerson(dressed(), { levels: small, clips });

// The camera comes up to somebody for some seconds at sixty pictures each.
// `see` looks at every picture, and `between` runs between two of them.
async function approach({ see, between = () => {}, seconds = 8, speed = .8 }) {
  const human = dressed(), crowd = createCrowd([walker()], { switches: [200], shadows: false }), member = crowd.add(walker(), { position: [0, 0, 0], clip: 'stride' });
  crowd.promote(member, human);
  for (let f = 0; f < 60 * seconds; f++) {
    camera.position.z = Math.max(2.5, 9 - speed * f / 60);
    camera.updateMatrixWorld();
    crowd.update(camera, f / 60, { height: 1080 });
    see({ f, human, member, crowd });
    await between(human, f);
    await new Promise(done => setImmediate(done));
  }
  crowd.dispose();
  human.dispose();
}

// Catches a figure that solves its cloth in the very pictures in which it takes
// over, or that never gets that done.
test('the cloth of a walker whom nobody prepared is worked out before the figure shows', async () => {
  let first = NaN, waits = 0, before = 0, solved;
  await approach({ speed: 5, see({ f, member: { hero }, crowd: { stats } }) {
    if (!hero.shown) before += stats.preparing;
    else if (Number.isNaN(first)) {
      first = f;
      ({ solved } = hero);
    } else if (hero.waits || hero.solved > solved || stats.preparing) waits++;
  } });
  assert.ok(before > 0 && first > 0, `prepares in ${before} pictures, shows in picture ${first}`);
  assert.equal(waits, 0, 'pictures with cloth to solve');
});

// Catches work that goes to people who are about to pass the camera, or have,
// so that the one it walks up to is still a double when it gets there.
test('the cloth of whom the camera walks up to comes before that of people who pass by', async () => {
  const humans = Array.from({ length: 3 }, dressed), crowd = createCrowd([walker()], { switches: [200], shadows: false, full: 1 }), [met, passed, behind] = humans.map(human => {
    const member = crowd.add(walker(), { clip: 'stride' });
    crowd.promote(member, human);
    return member;
  });
  let f = 0;
  const go = async until => {
    for (; f < 1200 && !until(); f++) {
      const t = f / 60;
      // It sways, and looks at the one far down the way whom it walks up to.
      camera.position.set(.35 * Math.sin(t / 2), 1.2, 9 - t);
      camera.lookAt(0, .9, 3 - t);
      met.position.set(.2, 0, -14 + t);
      passed.position.set(1.1, 0, 3 + t / 2);
      behind.position.set(-1, 0, 10 + t);
      crowd.update(camera, t, { height: 1080 });
      await new Promise(done => setImmediate(done));
    }
    return f / 60;
  };
  const done = await go(() => f && !met.hero.prepares);
  assert.ok(done < 8 && passed.hero.prepares && behind.hero.prepares, `done after ${done} s, passer-by ${passed.hero.prepares ? 'later' : 'first'}, one behind the camera ${behind.hero.prepares ? 'later' : 'first'}`);
  // By then the first also knows what it does when it stops.
  await go(() => !passed.hero.prepares || !behind.hero.prepares);
  met.clip = 'sway';
  crowd.update(camera, f / 60, { height: 1080 });
  assert.ok(!met.hero.prepares, 'whoever stops for the camera has to work out how to stand');
  camera.position.set(0, 1, 9);
  camera.rotation.set(0, 0, 0);
  crowd.dispose();
  for (const human of humans) human.dispose();
});

// Catches a page that waits for its figures for ever, because there are more of
// them than may be shown at a time.
test('the crowd says when the figures that it may show have their cloth', async () => {
  const humans = [dressed(), dressed()], crowd = createCrowd([walker()], { switches: [200], shadows: false, full: 1 }), counts = [];
  camera.position.z = 9;
  humans.forEach((human, i) => crowd.promote(crowd.add(walker(), { position: [i, 0, -i], clip: 'stride' }), human));
  while (counts.length < 3000 && counts.at(-1) !== 0) {
    counts.push(crowd.update(camera, 0, { height: 1080 }).preparing);
    await new Promise(done => setImmediate(done));
  }
  assert.ok(counts[0] === 1 && counts.at(-1) === 0, `${counts[0]} at first, ${counts.at(-1)} after ${counts.length} pictures`);
  crowd.dispose();
  for (const human of humans) human.dispose();
});

// Catches work in short steps that another piece of work gets into, so that the
// cloth depends on how fast the machine is.
test('the cloth of a figure is the same however its work was spread over the pictures', async t => {
  const { now } = performance, shapes = [];
  t.after(() => { performance.now = now; });
  for (const [ms, between] of [[0], [5], [.7, (human, f) => f % 7 === 3 && f < 100 && prepareClothes(human, { poses: [step(60)].map(pose => h => pose(h, .25)) })]]) {
    // Every look at the clock takes this long, so each step has its own picture or none.
    let clock = 0;
    performance.now = () => (clock += ms);
    let last;
    await approach({ between, see({ human, member }) {
      if (member.hero.shown) last = human.lod[0].filter(mesh => /^Garment_/.test(mesh.material.name)).map(mesh => mesh.geometry.attributes.position.array.slice());
    } });
    assert.ok(last, 'the figure never shows');
    shapes.push(last);
  }
  for (const other of shapes.slice(1)) other.forEach((array, m) => {
    const far = array.reduce((most, v, i) => Math.max(most, Math.abs(v - shapes[0][m][i])), 0);
    assert.ok(far < 1e-4, `mesh ${m} lies ${far} m elsewhere`);
  });
});
