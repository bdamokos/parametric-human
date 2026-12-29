import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { ShaderLib, Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { eyeShape, IOR } from '../src/optics/anatomy.mjs';
import { causticMap, HEIGHT, LOWEST, TILES, WIDTH } from '../src/optics/caustic.mjs';
import { eyeMaterial, lidShade } from '../src/optics/material.mjs';
import { irisTone } from '../src/optics/pigment.mjs';
import { eachFace } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const find = (h, name) => h.lod[0].find(m => m.name === 'LOD0_' + name);
const close = (x, y, tolerance = 1e-6) => assert.ok(Math.abs(x - y) < tolerance, x + ' differs from ' + y);
const world = (mesh, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);

// The dark centre painted on an eye without the traced cornea, as a share of
// the iris. Take the boundary half way between the last dark and first
// coloured ring.
function painted(h, level) {
  const mesh = h.lod[level].find(m => m.material.name === 'Human_eyes');
  const { position, color } = mesh.geometry.attributes, { l, irisAngle } = h.meta.eyes;
  let dark = 0, light = Infinity;
  for (let i = 0; i < position.count; i++) {
    if (position.getX(i) <= 0 || position.getZ(i) <= l[2]) continue;
    const angle = Math.atan2(Math.hypot(position.getX(i) - l[0], position.getY(i) - l[1]), position.getZ(i) - l[2]);
    if (color.getX(i) < .01) dark = Math.max(dark, angle);
    else light = Math.min(light, angle);
  }
  return (light + dark) / (2 * irisAngle);
}

test('pupil dilation is absolute per frame, bounded and isolated per figure', () => {
  const base = syntheticHuman(), source = base.scene.getObjectByName('LOD0_eyes').geometry, count = source.index.count;
  const pupil = h => find(h, 'eyes').material.userData.pupil.value;
  const a = assembleHuman(base, { pupilSize: .32, pose: { pupilSize: .85 } }), b = assembleHuman(base);
  const share = pupil(a) / .85;
  close(pupil(b), .36 * share);
  assert.equal(a.setPose({ pupilSize: .15 }).pupilSize, .15);
  close(pupil(a), .15 * share);
  a.setPose({});
  close(pupil(a), .32 * share);
  for (const bad of [NaN, '0.5', null, Infinity, .149, .851]) {
    const error = Number.isFinite(bad) ? RangeError : TypeError;
    assert.throws(() => a.setPose({ pupilSize: bad }), error);
    assert.throws(() => assembleHuman(base, { pupilSize: bad }), error);
  }
  // Figures share the eyeballs and the maps. The last one to go frees the maps.
  const maps = ['eyeIris', 'eyeWhite', 'eyeCaustic'].map(key => find(a, 'eyes').material.userData.eye[key]);
  let released = 0;
  for (const map of maps) map.addEventListener('dispose', () => released++);
  a.dispose();
  a.dispose();
  assert.equal(released, 0);
  assert.equal(source.index.count, count);
  close(pupil(b), .36 * share);
  b.dispose();
  assert.equal(released, maps.length);
});

test('the cornea passes the light it does not reflect and throws it across the iris', () => {
  const shape = eyeShape({ radius: .012, irisAngle: .5 }), { table } = causticMap(shape).userData;
  const spread = tile => {
    let sum = 0, moment = 0;
    for (let j = 0; j < HEIGHT; j++) for (let i = 0; i < WIDTH; i++) {
      const x = 2 * (i + .5) / WIDTH - 1, y = (j + .5) / HEIGHT, v = table[(tile * HEIGHT + j) * WIDTH + i];
      if (x * x + y * y < .9) {
        sum += v;
        moment += v * x;
      }
    }
    return { mean: sum / (Math.PI / 4 * WIDTH * HEIGHT * .9), x: moment / sum };
  };
  // From the front the dome gathers more light than falls on the iris itself,
  // but never more than its own wider opening receives.
  const front = spread(TILES - 1), gain = (Math.sin(1.02 * shape.irisAngle) * shape.radius / shape.iris.radius) ** 2;
  close(front.x, 0, .02);
  assert.ok(front.mean > 1 - ((IOR - 1) / (IOR + 1)) ** 2 - .05 && front.mean < 1.35 * gain, 'light ' + front.mean);
  // A lamp level with the iris, from +x, lights the -x side.
  const side = spread(Math.round(-LOWEST / (1 - LOWEST) * (TILES - 1)));
  assert.ok(side.x < -.12, 'side light centred at ' + side.x);
});

test('a painted eye is darker under the upper lid and in its corners', () => {
  // Crowd bakes paint the eye once. With a white as bright at its edge as in the
  // middle, everybody stared until the full figure took over.
  const eye = eyeMaterial(eyeShape({ radius: .012, irisAngle: .5 }), irisTone('#3b2417'), {}).userData.eye, at = (yaw, pitch) => lidShade(eye, 0, new Vector3(Math.sin(yaw), Math.tan(pitch) * Math.cos(yaw), Math.cos(yaw)));
  eye.eyeSpan[0].set(-.010, .020);
  for (const row of eye.eyeLids) row.set(.25, -.4, .25, -.4);
  const middle = at(0, -.05), upper = at(0, .24), lower = at(0, -.39), corner = at(.95, -.05);
  assert.ok(middle > .5 && middle < 1, `the middle gets ${middle} of the light`);
  assert.ok(upper < .4 * middle, `the edge below the upper lid gets ${upper}, the middle ${middle}`);
  assert.ok(corner < .8 * middle && lower < middle && lower > upper, `corner ${corner}, lower edge ${lower}`);
});

test('iris colours stay within the range of living eyes', () => {
  const light = c => .2126 * c.r + .7152 * c.g + .0722 * c.b;
  let previous = 0;
  // The same hue from dark to bright keeps its order below a white shirt.
  for (const hex of ['#1a120c', '#3b2417', '#6b4423', '#a8763e', '#ffffff']) {
    const tone = irisTone(hex);
    assert.ok(light(tone) > previous && light(tone) < .18, hex);
    previous = light(tone);
  }
  // Even a pure swatch comes out as a dull green or blue, on the same side.
  for (const [hex, key] of [['#00ffcc', 'g'], ['#0000ff', 'b'], ['#00ff00', 'g']]) {
    const tone = irisTone(hex), top = Math.max(tone.r, tone.g, tone.b), low = Math.min(tone.r, tone.g, tone.b);
    assert.equal(tone[key], top);
    assert.ok((top - low) / top < .5, hex + ' is too pure');
  }
});

// The eye replaces parts of three's physical shader. A renamed chunk would
// drop the replacement without any error.
test('the eye shader finds every part of the physical shader it replaces', () => {
  const base = syntheticHuman(), h = assembleHuman(base), { material } = find(h, 'eyes');
  const { vertexShader, fragmentShader } = ShaderLib.physical, shader = { uniforms: {}, vertexShader, fragmentShader };
  material.onBeforeCompile(shader);
  for (const part of ['vEyeFrame =', 'vDirectionalShadowCoord[ i ].z +=']) assert.ok(shader.vertexShader.includes(part), part);
  for (const part of ['vec2 lidsAt(', '#define RE_Direct RE_Direct_Eye', 'eyeSurface( normal,']) assert.ok(shader.fragmentShader.includes(part), part);
  assert.ok(!shader.fragmentShader.includes('gl_FragCoord'), 'shadows are dithered over the white of the eye');
  assert.equal(shader.uniforms.eyePupil, material.userData.pupil);
  h.dispose();
});

// Find the two open ends of each strand without assuming a section count.
// Roots left on the transparent card float above the skin at oblique angles.
function checkRoots(h, mesh, limit) {
  const { array } = mesh.geometry.index, edges = new Map(), loops = [];
  for (let k = 0; k < array.length; k += 3) for (let j = 0; j < 3; j++) {
    const a = array[k + j], b = array[k + (j + 1) % 3];
    if (!edges.delete(b + ',' + a)) edges.set(a + ',' + b, [a, b]);
  }
  const next = new Map(edges.values());
  while (next.size) {
    const points = [];
    for (let i = next.keys().next().value; next.has(i);) {
      points.push(world(mesh, i));
      const j = next.get(i);
      next.delete(i);
      i = j;
    }
    const centre = points.reduce((v, p) => v.add(p), new Vector3()).divideScalar(points.length);
    loops.push({ centre, radius: centre.distanceTo(points[0]), gap: Infinity });
  }
  loops.sort((a, b) => a.radius - b.radius);
  const roots = loops.slice(loops.length / 2);
  assert.ok(roots.length > 10 && loops[roots.length - 1].radius < .3 * roots[0].radius, 'blunt tips');
  const sample = roots.filter((root, i) => i % Math.ceil(roots.length / 8) === 0);
  const triangle = new Triangle(), p = new Vector3();
  eachFace(find(h, 'body'), (face, box) => {
    for (const root of sample) {
      if (box.distanceToPoint(root.centre) > .002) continue;
      triangle.set(...face).closestPointToPoint(root.centre, p);
      root.gap = Math.min(root.gap, p.distanceTo(root.centre));
    }
  });
  const worst = Math.max(...sample.map(root => root.gap));
  assert.ok(worst < limit, mesh.name + ' roots stand ' + worst * 1e3 + ' mm off the skin');
}

function checkFeatures(h) {
  const parts = ['waterline', 'lash_fibres', 'brow_fibres'].map(name => find(h, name)), [margin, lash, brow] = parts;
  assert.ok(parts.every(Boolean));
  assert.ok(!find(h, 'lashes'), 'the lash strip shows behind the lashes');
  const snapshot = mesh => mesh.geometry.attributes.position.array.slice();
  // Largest rise (or fall, sign -1) on the left, any movement on the right.
  const higher = (mesh, before, sign = 1) => {
    const p = mesh.geometry.attributes.position;
    let left = 0, right = 0;
    for (let i = 0; i < p.count; i++) {
      const dy = p.getY(i) - before[3 * i + 1];
      if (p.getX(i) > 0) left = Math.max(left, sign * dy);
      else right = Math.max(right, Math.abs(dy));
    }
    return { left, right };
  };
  h.setPose({});
  const wet = snapshot(margin), fringe = snapshot(lash), hair = snapshot(brow);
  for (const mesh of parts.slice(1)) checkRoots(h, mesh, mesh === lash ? .0004 : .00015);
  h.setPose({ joints: { head: { yaw: 28, pitch: 12 } }, morphs: { blink_l: 1 } });
  const { left, right } = higher(lash, fringe, -1);
  assert.ok(left > .006 && right < 1e-6 && higher(margin, wet, -1).right < 1e-6, 'wink did not stay on one side: ' + [left, right, higher(margin, wet, -1).right]);
  checkRoots(h, lash, .0004);
  h.setPose({ morphs: { expr_brow_raise: 1 } });
  assert.ok(higher(brow, hair).left > .002, 'brow fibres detached from the expression');
  checkRoots(h, brow, .00015);
  const down = { eyes: { pitch: 30 } };
  h.setPose(down);
  assert.ok(higher(lash, fringe, -1).left > .001);
  const lookedDown = parts.map(snapshot);
  h.setPose({ eyes: { pitch: -25 } });
  assert.ok(higher(lash, fringe).left > .0005);
  h.setPose(down);
  assert.deepEqual(parts.map(snapshot), lookedDown);
  h.setPose({});
  assert.deepEqual([wet, fringe, hair], parts.map(snapshot));
  h.setLOD(1);
  assert.ok(parts.every(m => !m.visible));
}

// A film of a widening pupil builds an iris per size. Only the last may stay.
function checkFilm(h) {
  let freed = 0;
  const iris = () => find(h, 'eyes').userData.film.meshes().filter(m => /iris|pupil/.test(m.name)).map(m => m.geometry), old = iris();
  for (const geometry of old) geometry.addEventListener('dispose', () => freed++);
  h.setPose({ pupilSize: .3 });
  assert.ok(iris().every(geometry => !old.includes(geometry)));
  assert.equal(freed, old.length);
  h.dispose();
  // An iris that was freed before is no longer held, so nothing frees it again.
  assert.equal(freed, old.length);
}

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' draws the same pupil at every level and tracks the moving lids', async () => {
    const base = await loadHuman(join(folder, file));
    const low = assembleHuman(base, { level: 'crowd' });
    assert.ok(!find(low, 'lash_fibres') && !find(low, 'waterline'));
    for (const size of [.15, .85]) {
      low.setPose({ pupilSize: size });
      for (const level of [0, 1]) close(painted(low, level), size, .02);
    }
    low.dispose();

    const morphs = { face_narrow: .4, height_delta: -.7 };
    for (const quality of ['live', 'preview']) {
      const h = assembleHuman(base, { level: quality, morphs, irisHex: '#347570', heightScale: .92 });
      h.setPose({ eyes: { yaw: -35, pitch: 30 }, pupilSize: .85, joints: { head: { yaw: 27 } } });
      close(painted(h, 1), .85, .02);
      // Both eyes turn about their own joints, out to the corneal apex.
      const eyes = find(h, 'eyes'), shape = eyeShape(h.meta.eyes), { eyeSpace } = eyes.geometry.attributes;
      const apex = [0, 1].map(side => Array.from({ length: eyeSpace.count }, (_, i) => i).find(i => eyeSpace.getW(i) === side));
      for (const [k, side] of ['l', 'r'].entries()) {
        const bone = h.bones['eye_' + side], forward = new Vector3(0, 1, 0).transformDirection(bone.matrixWorld);
        const at = bone.getWorldPosition(new Vector3()).addScaledVector(forward, shape.apex * h.root.scale.x);
        close(world(eyes, apex[k]).distanceTo(at), 0, 2e-5);
      }
      if (h.meta.appearance.quality !== 'low') checkFeatures(h);
      if (quality === 'live') checkFilm(h);
      h.dispose();
    }
  });
}
