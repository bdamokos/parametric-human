import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { NAPKIN_ACTIONS, planNapkin } from 'parametric-human/solvers/napkins';
import { createNapkin, updateNapkin } from 'parametric-human/props/napkins';
import { handSkin, patch, patchPoint, poseSkin } from '../src/shared/hand-contact.mjs';
import { ACROSS, DOWN, GRIP, offset } from '../src/shared/napkin.mjs';
import { faceOf, onSheet } from '../src/solvers/napkin-surface.mjs';

const v = (...a) => new Vector3(...a), at = b => b.getWorldPosition(v());
const vertex = (state, i, j) => v().fromArray(state.positions, offset(i, j));
const folder = process.env.HUMAN_BASES;

test('a missing stage, a minor or a mismatched sheet cannot start an adult action', () => {
  for (const stage of ['baby', 'child', 'teenager', undefined]) assert.throws(() => planNapkin({ meta: { stage } }), /adult/);
  const adult = { meta: { stage: 'adult' } };
  assert.throws(() => planNapkin({ ...adult, recipe: { age: 17 } }), /adult/);
  for (const options of [{ hand: 'middle' }, { action: 'lap_place', seat: false }, { action: 'lap_place', kind: 'tissue' },
    { action: 'blow' }, { kind: 'cloth_napkin', pull: true }, { hands: 'left' }]) assert.throws(() => planNapkin(adult, options), RangeError);
  assert.throws(() => createNapkin('serviette'), RangeError);
});

test('changing a sheet updates its bounds in place without retaining the caller’s buffer', () => {
  const prop = createNapkin('paper_napkin'), { geometry } = prop.mesh;
  const { position } = geometry.attributes, positions = position.array.slice();
  assert.throws(() => updateNapkin(prop, { kind: 'tissue', positions }), RangeError);
  for (const x of [.1, 2]) {
    positions.fill(x);
    updateNapkin(prop, { kind: prop.kind, positions });
    positions.fill(0);
    assert.equal(geometry.attributes.position, position);
    assert.ok(Math.abs(geometry.boundingSphere.center.x - x) < 1e-6);
    assert.ok(Math.abs(position.getX(0) - x) < 1e-6);
  }
  prop.dispose();
});

// Read the thumb and index pads back from the posed fingers, independently
// of the target sent to the arm solver.
function checkGrip(human, state, hand, cloth) {
  const skin = handSkin(human.skeleton, hand);
  poseSkin(skin, skin.model.measure());
  const pad = digit => patchPoint(skin, patch(skin, digit + '.pad')).applyMatrix4(skin.model.hand.matrixWorld);
  const pinch = pad('thumb').lerp(pad('index'), .5);
  assert.ok(pinch.distanceTo(cloth) < .001, hand + ' loses ' + state.action + ' at ' + state.t);
  const { pronation, flex, deviation } = state[hand];
  assert.ok(Math.abs(pronation) <= 100 * Math.PI / 180 && Math.abs(flex) <= 80 * Math.PI / 180 && Math.abs(deviation) <= 38 * Math.PI / 180);
  return skin;
}

function checkFace(human, face, state, hand) {
  const { origin, turn } = face.frame(), back = turn.invert(), p = v();
  const gap = q => {
    q.sub(origin).applyQuaternion(back);
    return q.z - face.skin(q.x, q.y);
  };
  const eyes = [at(human.bones.eye_r), at(human.bones.eye_l)];
  let nearest = Infinity, air = Infinity;
  for (let i = 0; i < state.positions.length; i += 3) {
    p.fromArray(state.positions, i);
    for (const eye of eyes) nearest = Math.min(nearest, p.distanceTo(eye));
    air = Math.min(air, gap(p));
  }
  assert.ok(nearest > .014, 'a corner crosses an eye');
  assert.ok(air > 0 && air < .004, state.action + ' misses the face by ' + air);
  for (let i = 0; i < hand.count; i++) {
    p.fromArray(hand.posed, 3 * i).applyMatrix4(hand.model.hand.matrixWorld);
    assert.ok(gap(p) > 0, 'a finger enters the face in ' + state.action);
  }
}

// Test from the other direction too. Look up the height of the resting
// napkin at the vertices of the drawn trousers between the hips and knees.
function checkLap(human, state) {
  const a = vertex(state, 0, 0), b = vertex(state, ACROSS, DOWN), p = v();
  const dx = (b.x - a.x) / ACROSS, dz = (b.z - a.z) / DOWN;
  let tested = 0, near = [Infinity, Infinity];
  for (const mesh of human.lod[0].filter(m => m.material.name.startsWith('Garment_bottom'))) {
    for (const id of new Set(mesh.geometry.index.array)) {
      mesh.getVertexPosition(id, p).applyMatrix4(mesh.matrixWorld);
      const x = (p.x - a.x) / dx, z = (p.z - a.z) / dz;
      if (x < 0 || x >= ACROSS || z < 0 || z >= DOWN) continue;
      const i = Math.floor(x), j = Math.floor(z), u = x - i, w = z - j;
      const y = (di, dj) => state.positions[offset(i + di, j + dj) + 1];
      const gap = (1 - Math.max(u, w)) * y(0, 0) + Math.min(u, w) * y(1, 1) + Math.abs(u - w) * (u > w ? y(1, 0) : y(0, 1)) - p.y;
      const leg = Number(x > ACROSS / 2);
      near[leg] = Math.min(near[leg], gap);
      tested++;
    }
  }
  const sheet = onSheet(state.positions, { origin: at(human.bones.thigh_l).lerp(at(human.bones.thigh_r), .5), turn: human.root.quaternion });
  for (const side of ['left', 'right']) {
    const skin = handSkin(human.skeleton, side);
    poseSkin(skin, skin.model.measure());
    for (let i = 0; i < skin.count; i++) {
      p.fromArray(skin.posed, 3 * i).applyMatrix4(skin.model.hand.matrixWorld);
      assert.ok(sheet(p) <= 0, side + ' fingers sink through the cloth after release');
    }
  }
  assert.ok(tested > 20 && near.every(d => d >= 0 && d < .012), 'drape misses a thigh or cuts through it: ' + near);
}

for (const [family, build, hand] of [['female', 'lean', 'right'], ['male', 'broad', 'left'], ['female', undefined, 'left'], ['male', undefined, 'right']]) {
  test(`${family} ${build ?? 'average'} keeps the ${hand} pinch, clears the eyes and rests the napkin on both thighs`, { skip: !folder && 'Set HUMAN_BASES' }, async t => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { ...build && { build }, wardrobe: ['basic_top', 'jeans'] });
    t.after(() => human.dispose());
    const seat = hand === 'left';
    for (const action of NAPKIN_ACTIONS) {
      const lap = action === 'lap_place', pull = action === 'tissue_pull' || action === 'nose_blow';
      const plan = planNapkin(human, { action, hand, pull, seat: lap || seat, ...lap && seat && { kind: 'paper_napkin' } });
      const { napkinAt, contact, release, duration } = plan;
      const time = contact + .37 * (release - contact), first = napkinAt(time);
      const wrist = human.bones['hand_' + hand[0]], before = wrist.matrixWorld.clone();
      assert.ok(first.positions.every(Number.isFinite));
      if (lap) {
        const open = napkinAt(1.35);
        checkGrip(human, open, 'left', vertex(open, ACROSS, 0));
        checkGrip(human, open, 'right', vertex(open, 0, 0));
        const end = napkinAt(duration);
        assert.equal(end.held, false);
        checkLap(human, end);
        assert.deepEqual(end.positions, napkinAt(duration - .18).positions);
      } else {
        const skin = checkGrip(human, first, hand, vertex(first, ACROSS / 2, GRIP));
        if (action !== 'hand_wipe' && action !== 'tissue_pull') {
          checkFace(human, faceOf(human), first, skin);
          for (const t of [contact - .22, release + .4]) {
            const frame = napkinAt(t);
            const reach = vertex(frame, ACROSS / 2, 0).distanceTo(vertex(frame, ACROSS / 2, GRIP));
            assert.ok(reach < .09, 'the short flap stretches into a ribbon on the way to or from the face');
          }
        }
        if (action === 'hand_wipe' || action === 'mouth_wipe') {
          const start = napkinAt(contact), mid = napkinAt((contact + release) / 2);
          // The point of greatest pressure moves within the short flap.
          const edge = state => Array.from({ length: GRIP }, (_, j) => vertex(state, ACROSS / 2, j))
            .reduce((a, b) => a.distanceToSquared(state.target) < b.distanceToSquared(state.target) ? a : b);
          for (const state of [start, mid]) assert.ok(edge(state).distanceTo(state.target) < .01, 'the working fold floats away');
          assert.ok(edge(start).distanceTo(edge(mid)) > (action === 'hand_wipe' ? .05 : .015), 'the wipe stays in one place');
        }
      }
      if (pull) {
        const box = createNapkin('tissue_box'), start = napkinAt(0);
        updateNapkin(box, start);
        assert.ok(vertex(start, ACROSS / 2, DOWN).y < box.root.position.y);
        let last = start;
        for (let i = 1; i <= 30; i++) {
          const state = napkinAt(i / 30);
          checkGrip(human, state, hand, vertex(state, ACROSS / 2, GRIP));
          assert.ok(vertex(last, ACROSS / 2, DOWN).distanceTo(vertex(state, ACROSS / 2, DOWN)) < .035, 'hem jumps out of slot');
          last = state;
        }
        assert.ok(vertex(last, ACROSS / 2, DOWN).y > box.root.position.y);
        box.dispose();
      }
      const lowered = napkinAt(duration);
      if (!lap && action !== 'tissue_pull') {
        const grip = vertex(lowered, ACROSS / 2, GRIP);
        const hem = vertex(lowered, ACROSS / 2, DOWN);
        assert.ok(grip.y - hem.y > .075, 'the hanging hem retracts into the hand when folded');
      }
      napkinAt(.127);
      const again = napkinAt(time);
      assert.ok(again.positions.every((x, i) => x === first.positions[i]), action + ' depends on playback order');
      assert.ok(before.elements.every((x, i) => Math.abs(x - wrist.matrixWorld.elements[i]) < 1e-7));
      assert.throws(() => napkinAt(NaN), TypeError);
    }
  });
}
