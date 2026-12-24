import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { Box3, Raycaster, Texture, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createPhoneScreen, PHONE_APPS } from 'parametric-human/props/phone-screen';
import { createPhone, PHONE_MODELS } from 'parametric-human/props/phones';
import { createPhoneInteraction, samplePhoneGesture } from 'parametric-human/solvers/phone-interaction';
import { HAND_LIMITS, handModel, namedAngles } from '../src/shared/hand-model.mjs';
import { digitDepth } from './support/digits.mjs';
import { sight } from './support/sight.mjs';

const v = (...xyz) => new Vector3(...xyz);
const at = joint => joint.getWorldPosition(v());
const near = (a, b, tol = 0.00001) => assert.ok(a.distanceTo(b) < tol, 'gap ' + a.distanceTo(b));

test('screen landmarks hit the visible glass, including both leaves of the flip', () => {
  for (const [id, size] of [...PHONE_MODELS.map(id => [id, 'standard']), ['smartphone_pro', 'large']]) {
    const phone = createPhone(id, { size });
    assert.ok(phone.depth < phone.width * 0.32 && phone.width < phone.height);
    phone.root.updateMatrixWorld(true);
    for (const [u, row] of [
      [0.17, 0.16],
      [0.74, 0.77],
      [0.02, 0.02],
    ]) {
      const p = phone.screenPoint(u, row);
      const ray = new Raycaster(p.clone().add(v(0, 0, 0.1)), v(0, 0, -1));
      const hit = ray.intersectObject(phone.root).find(hit => hit.object.name === 'screen');
      near(hit.point, p);
      assert.ok(hit.object.material.emissiveMap.isTexture);
    }
    if (phone.cameraButton) {
      const ray = new Raycaster(phone.cameraButton.clone().add(v(0.1, 0, 0)), v(-1, 0, 0));
      const [hit] = ray.intersectObject(phone.root);
      assert.equal(hit.object.name, 'camera control');
      near(hit.point, phone.cameraButton);
    }
    if (phone.keypad.length) {
      for (const key of phone.keypad) {
        const [hit] = new Raycaster(key.clone().add(v(0, 0, 0.1)), v(0, 0, -1)).intersectObject(phone.root);
        assert.equal(hit.object.name, 'key');
        near(hit.point, key);
      }
    }
    phone.dispose();
  }
});

test('hinge motion keeps the lower panel still and the display texture belongs to the caller', () => {
  const screenTexture = new Texture();
  let disposed = false;
  screenTexture.addEventListener('dispose', () => {
    disposed = true;
  });
  const phone = createPhone('flip_smartphone', { screenTexture, glow: 0 });
  const bottom = phone.screenPoint(0.5, 0.8);
  phone.setOpenAngle(90);
  assert.ok(phone.screenPoint(0.5, 0.2).z > 0.04);
  near(phone.screenPoint(0.5, 0.8), bottom);
  phone.setOpenAngle(0);
  const closed = phone.screenPoint(0.5, 0.2);
  assert.ok(closed.z > bottom.z && closed.distanceTo(bottom) < 0.001);
  phone.root.updateMatrixWorld(true);
  const coverAt = (x, y) => {
    const [hit] = new Raycaster(v(x, y, 0.1), v(0, 0, -1)).intersectObject(phone.root);
    assert.equal(hit.object.name, 'cover display');
    return hit.uv;
  };
  const topLeft = coverAt(-0.02, -0.015),
    bottomRight = coverAt(0.02, -0.045);
  assert.ok(topLeft.x < bottomRight.x && topLeft.y < bottomRight.y, 'upright clock on closed lid');
  assert.equal(phone.root.getObjectByName('screen').material.map, screenTexture);
  assert.equal(phone.root.getObjectByName('cover display').material.emissiveIntensity, 0);
  assert.throws(() => phone.setOpenAngle(-1), RangeError);
  assert.throws(() => phone.screenPoint(0.1, NaN), RangeError);
  phone.dispose();
  assert.equal(disposed, false);
});

test('feed strokes reverse, thumbs alternate, and seeking across a key boundary is continuous', () => {
  const up = t => samplePhoneGesture(t, { mode: 'scroll' }).taps.right;
  assert.ok(up(0.63).v < up(0).v && up(0.9).lift > 0);
  assert.ok(samplePhoneGesture(0.63, { mode: 'scroll', direction: 'down' }).taps.right.v > up(0.63).v);
  const type = t => samplePhoneGesture(t, { mode: 'type', method: 'two_hand_thumb' }).taps;
  assert.ok(type(0).right.lift < type(0).left.lift);
  assert.ok(type(0.5 / 2.45).right.lift > type(0.5 / 2.45).left.lift);
  for (const key of ['u', 'v', 'lift']) assert.ok(Math.abs(type(-1e-6).right[key] - type(1e-6).right[key]) < 1e-7);
  assert.throws(() => samplePhoneGesture(0, { mode: 'tap', u: 2 }), RangeError);
  assert.throws(() => samplePhoneGesture(NaN), RangeError);
});

// Record text runs and fill colours without a browser dependency.
function drawingSurface() {
  const labels = [],
    fills = [];
  const ctx = {
    canvas: { width: 720, height: 1560 },
    labels,
    fills,
    beginPath() {},
    rect() {},
    roundRect() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    setTransform() {},
    arc() {},
    clip() {},
    stroke() {},
    createLinearGradient: () => ({ addColorStop() {} }),
    fill() {
      fills.push(this.fillStyle);
    },
    fillText(...args) {
      labels.push(args);
    },
    measureText(text) {
      return { width: text.length * 8 };
    },
  };
  return { ...ctx.canvas, getContext: () => ctx, labels, fills };
}

test('scene clock, local conversation, theming and hit-tested key feedback', () => {
  const canvas = drawingSurface();
  const screen = createPhoneScreen({
    canvas,
    clock: '23:59',
    messages: [],
    style: { outgoing: { backgroundColor: '#185634' } },
  });
  screen.sample(61, { app: 'camera', orientation: 'landscape', recording: true });
  assert.ok(canvas.labels.some(([text]) => text === '01:01'));
  assert.equal(screen.sample(60).time, '00:00');
  assert.equal(screen.sample(0).time, '23:59');
  for (const app of PHONE_APPS) screen.set({ app });
  screen.send('At the gate', 'them');
  screen.send('On my way');
  assert.deepEqual(
    screen.frame.messages.map(m => m.from),
    ['them', 'me']
  );
  assert.ok(canvas.labels.some(([text]) => text === 'On my way'));
  assert.ok(canvas.fills.includes('#185634'));
  const key = screen.keys.find(k => k.label === 'k');
  const contact = { u: key.u, v: key.v, lift: 0, error: 0 };
  assert.deepEqual(screen.sample(0, { contacts: { right: contact } }).pressed, ['k']);
  assert.deepEqual(screen.sample(0, { contacts: { right: { ...contact, lift: 0.003 } } }).pressed, []);
  assert.deepEqual(screen.sample(0, { contacts: { right: { ...contact, error: 0.005 } } }).pressed, []);
  assert.throws(() => screen.set({ clock: '25:00' }), RangeError);
  assert.throws(() => screen.send(''), TypeError);
  screen.dispose();
});

// Evaluate actual skinned vertices independently of the solver's pad selection.
// A joint landing on target can still leave the fingertip through the phone.
const folder = process.env.HUMAN_BASES;
for (const family of ['female', 'male'])
  test(family + ' grip, gaze and pad contact', { skip: !folder && 'set HUMAN_BASES to the folder with the GLB files' }, async () => {
    const figure = assembleHuman(await loadHuman(join(folder, family + '_base.glb')));
    const skin = figure.lod[0].find(o => o.material.name === 'Human_skin');
    const { skinIndex, skinWeight } = skin.geometry.attributes;
    const indices = [];
    for (let i = 0; i < skinIndex.count; i++) {
      for (let j = 0; j < 4; j++) {
        const bone = skin.skeleton.bones[skinIndex.getComponent(i, j)];
        if (skinWeight.getComponent(i, j) && /^(hand|thumb|index|middle|ring|pinky)_/.test(bone.name)) {
          indices.push(i);
          break;
        }
      }
    }
    const ownedBy = (i, side) =>
      [0, 1, 2, 3].some(
        j =>
          skinWeight.getComponent(i, j) > 0.5 &&
          new RegExp('^(index|middle|ring|pinky)_.*' + side + '$').test(
            skin.skeleton.bones[skinIndex.getComponent(i, j)].name
          )
      );
    let phone = createPhone('smartphone_pro');
    let motion = createPhoneInteraction(figure, phone);
    const pose = { root: { yaw: 0.48, x: 0.13 } };
    function check(options, t = 0) {
      const { contacts, hands } = motion.sample(t, { ...options, pose });
      const target = phone.root.localToWorld(phone.screenPoint(0.5, 0.5));
      for (const side of ['l', 'r'])
        near(sight(figure, side), target.clone().sub(at(figure.bones['eye_' + side])).normalize());
      for (const arm of Object.values(hands)) assert.ok(arm.positionError < 0.00001);
      const inverse = phone.root.matrixWorld.clone().invert();
      const points = indices.map(i => skin.getVertexPosition(i, v()).applyMatrix4(skin.matrixWorld));
      for (const point of points) {
        const p = point.clone().applyMatrix4(inverse);
        const gap = Math.max(
          Math.abs(p.x) - phone.width / 2,
          Math.abs(p.y) - phone.height / 2,
          Math.abs(p.z) - phone.depth / 2 - (p.z > 0 ? 0.00035 : 0.00019)
        );
        assert.ok(gap > -0.00001, 'penetration at ' + p.toArray());
      }
      if (options.method === 'one_finger_index') {
        // The nails face the reader. A mirrored palm can hit the same key.
        assert.ok(hands.right.palmNormal.dot(contacts.right.normal) < -0.3);
      }
      const direction = (digit, i, side) =>
        v(0, 1, 0)
          .transformDirection(figure.bones[digit + '_0' + i + '_' + side].matrixWorld)
          .transformDirection(inverse);
      const cover = side => {
        const own = indices.flatMap((i, k) => (ownedBy(i, side) ? [points[k].clone().applyMatrix4(inverse)] : []));
        return { own, far: side === 'r' ? -1 : 1 };
      };
      const under = p => Math.abs(p.z) < phone.depth / 2 && p.y > -phone.height / 2 - 0.003 && p.y < -phone.height / 2 + 0.001;
      if (options.method === 'two_hand_thumb') {
        for (const side of ['l', 'r']) {
          const { own, far } = cover(side);
          assert.ok(
            own.every(p => p.z > 0 || p.x * far < 0.0002),
            'the fingers of each hand stay behind their own half'
          );
          assert.ok(own.some(under), 'little finger beneath the lower edge');
        }
      }
      if (['read', 'scroll'].includes(options.mode) && options.orientation !== 'landscape' && phone.width < 0.074) {
        const { own, far } = cover('r');
        const round = own.filter(p => Math.abs(p.z) < phone.depth / 2 && p.x * far > phone.width / 2 - 0.001);
        assert.ok(round.some(p => p.x * far < phone.width / 2 + 0.003), 'fingertips round the far edge');
        assert.ok(own.some(under), 'little finger beneath the lower edge');
      }
      if (options.mode === 'film' && options.orientation !== 'portrait') {
        // A mirrored shot must change hands and leave the lens end clear.
        assert.deepEqual(Object.keys(hands), [options.hand]);
        assert.deepEqual(contacts, {});
        const side = options.hand[0],
          sign = side === 'r' ? 1 : -1;
        const local = points.map(p => p.clone().applyMatrix4(inverse));
        assert.ok(
          local.some(
            p => Math.abs(p.z) < phone.depth / 2 && Math.abs(p.x + (sign * phone.width) / 2) < 0.001 && p.y < -0.035
          ),
          'little finger beneath the lower rail'
        );
        assert.ok(
          !local.some(p => Math.abs(p.z) < 0.02 && p.y > 0.02 && Math.abs(p.x) < phone.width / 2),
          'clear far end'
        );
        for (const digit of ['pinky', 'thumb']) {
          const links = [1, 2, 3].map(i => direction(digit, i, side));
          assert.ok(
            links[0].angleTo(links[1]) < 0.79 && links[1].angleTo(links[2]) < 0.79,
            'gentle ' + digit + ' bends'
          );
          assert.ok(links[0].clone().cross(links[1]).dot(links[1].clone().cross(links[2])) > -0.03, 'no reverse bend');
        }
      }
      if (options.cameraButton && options.orientation === 'landscape') {
        const local = points.map(p => p.clone().applyMatrix4(inverse));
        // A pad can hit the rail exactly even if the last link has rolled
        // sideways. In landscape the nail faces the top rail's outward +X,
        // and the finger flexes across the screen plane, clear of the lens.
        for (const suffix of ['l', 'r']) {
          const thumb = figure.bones['thumb_03_' + suffix];
          const thumbNail = v(0, 0, -1).transformDirection(thumb.matrixWorld).transformDirection(inverse);
          assert.ok(thumbNail.x < -0.75, 'thumb pad faces the bottom rail');
          assert.ok(
            direction('thumb', 2, suffix).angleTo(direction('thumb', 3, suffix)) < 0.65,
            'thumb follows bottom edge'
          );
          const index = i => figure.bones['index_0' + i + '_' + suffix];
          const nail = v(0, 0, -1).transformDirection(index(3).matrixWorld).transformDirection(inverse);
          assert.ok(nail.x > 0.6 && Math.abs(nail.z) < 0.1, 'index nail faces upward');
          const hinges = [1, 2, 3].map(i => v(1, 0, 0).transformDirection(index(i).matrixWorld));
          assert.ok(hinges[0].dot(hinges[1]) > 0.98 && hinges[1].dot(hinges[2]) > 0.98, 'consistent finger roll');
        }
        for (const s of [-1, 1]) {
          assert.ok(
            local.some(
              p =>
                p.x < -phone.width / 2 &&
                p.x > -phone.width / 2 - 0.001 &&
                s * p.y > 0.05 &&
                s * p.y < 0.078 &&
                Math.abs(p.z) < 0.004
            ),
            'thumb under rail'
          );
        }
        assert.ok(!local.some(p => p.z > 0 && Math.abs(p.x) < 0.03 && Math.abs(p.y) < 0.06), 'clear viewfinder');
        assert.ok(
          !local.some(p => p.z < 0 && p.x > -0.012 && p.x < 0.03 && p.y > 0.025 && p.y < 0.072),
          'clear camera island'
        );
      }
      if (options.mode === 'scroll' || options.method === 'two_hand_thumb') {
        for (const side of Object.keys(contacts)) {
          const joint = i => figure.bones['thumb_0' + i + '_' + side[0]];
          const first = at(joint(2))
            .sub(at(joint(1)))
            .normalize();
          const second = at(joint(3))
            .sub(at(joint(2)))
            .normalize();
          const tip = v(0, 1, 0).transformDirection(joint(3).matrixWorld);
          // Reject pronounced S bends even when the distal pad lands on target.
          assert.ok(first.clone().cross(second).dot(second.clone().cross(tip)) > -0.1);
          assert.ok(second.angleTo(tip) < Math.PI / 2);
        }
      }
      for (const contact of Object.values(contacts)) {
        const local = options.cameraButton ? phone.cameraButton.clone() : phone.screenPoint(contact.u, contact.v);
        const goal = phone.root.localToWorld(local).addScaledVector(contact.normal, contact.lift);
        // One patch of the thumb stays on the glass while the thumb bends. The
        // skin next to it can hold that patch up by a fraction of a millimetre.
        const give = contact.digit === 'thumb' ? 0.00025 : 0.00001;
        near(contact.pad, goal, give);
        assert.ok(points.some(p => p.distanceTo(goal) < give));
      }
      return contacts;
    }
    check({ mode: 'read' });
    check({ mode: 'scroll' });
    check({ mode: 'scroll' }, 0.62);
    check({ mode: 'type', hand: 'left' });
    check({ mode: 'type', method: 'two_hand_thumb' }, 0.21);
    check({ mode: 'type', method: 'one_finger_index' });
    for (const u of [0, 1]) for (const v of [0, 1]) check({ mode: 'tap', hand: u ? 'left' : 'right', u, v });
    for (const orientation of ['portrait', 'landscape']) {
      check({ mode: 'photo', orientation, cameraButton: true });
      check({ mode: 'qr_scan', orientation, hand: 'left' });
    }
    check({ mode: 'photo', orientation: 'landscape', cameraButton: true }, 0.5);
    for (const options of [{ mode: 'scroll' }, { mode: 'type' }, { mode: 'type', method: 'two_hand_thumb' }, { mode: 'photo' }]) {
      let last;
      for (let t = 0; t < 1.3; t += 0.01) {
        const { hands } = motion.sample(t, options);
        const now = Object.keys(hands).flatMap(side =>
          [1, 2, 3].map(i => figure.bones['thumb_0' + i + '_' + side[0]].quaternion.clone())
        );
        now.forEach((q, i) => assert.ok(!last || q.angleTo(last[i]) < 0.07, options.mode + ' thumb jumps at ' + t));
        last = now;
      }
    }
    const sample = motion.sample(0.25, { mode: 'scroll' });
    const expected = at(figure.bones.thumb_03_r);
    motion.sample(0, { mode: 'read' });
    near(motion.step(0.25, { mode: 'scroll' }).contacts.right.pad, sample.contacts.right.pad);
    near(at(figure.bones.thumb_03_r), expected);
    for (const size of ['standard', 'large']) {
      if (size === 'large') {
        phone.dispose();
        phone = createPhone('smartphone_pro', { size });
        motion = createPhoneInteraction(figure, phone);
        check({ mode: 'type', method: 'two_hand_thumb', hand: 'left' }, 0.21);
        check({ mode: 'film', hand: 'right', orientation: 'portrait' }, 1);
        check({ mode: 'photo', orientation: 'landscape', cameraButton: true });
        check({ mode: 'photo', orientation: 'landscape', cameraButton: true }, 0.5);
      }
      for (const hand of ['right', 'left']) check({ mode: 'film', hand }, 1.03);
    }
    phone.dispose();
    const bar = createPhone('burner_phone');
    const typing = createPhoneInteraction(figure, bar, { mode: 'type' });
    const first = typing.sample(0).contacts.right;
    near(first.pad, bar.root.localToWorld(bar.keypad[1].clone()), 0.00025);
    assert.throws(() => typing.step(-1), RangeError);
    assert.throws(() => typing.sample(0, { mode: 'photo', cameraButton: true }), RangeError);
    bar.dispose();

    const screen = createPhoneScreen({ canvas: drawingSurface() });
    const device = createPhone('smartphone_pro', { screen });
    const keyboard = createPhoneInteraction(figure, device, { mode: 'type' });
    for (const method of ['one_hand_thumb', 'two_hand_thumb', 'one_finger_index']) {
      const { display, contacts } = keyboard.sample(method === 'two_hand_thumb' ? 0.21 : 0, { method });
      assert.equal(display.pressed.length, 1);
      const key = screen.keys.find(k => k.label === display.pressed[0]);
      const finger = Object.values(contacts).find(c => c.lift < 0.0005);
      // The pad rests on the glass somewhere on that key.
      near(finger.pad, device.root.localToWorld(device.screenPoint(finger.u, finger.v)), 0.0005);
      assert.ok(Math.abs(finger.u - key.u) < 0.4 * key.width && Math.abs(finger.v - key.v) < 0.4 * key.height);
      assert.equal(display.draft.at(-1).toLowerCase(), key.label);
    }
    // A scripted phrase can span the full width of the keyboard.
    const text = 'Zap';
    for (const [i, letter] of [...text].entries()) {
      const { display, contacts } = keyboard.sample(i / 3.25, { text });
      assert.deepEqual(display.pressed, [letter.toLowerCase()]);
      assert.equal(display.draft, text.slice(0, i + 1));
      assert.equal(contacts.right.digit, 'index');
    }
    // At 24 fps a frame may fall a fraction before the nominal beat.
    const early = keyboard.sample(0.3, { text }).display;
    assert.deepEqual(early.pressed, ['a']);
    assert.equal(early.draft, 'Za');
    const recording = keyboard.sample(1, { mode: 'film' }).display;
    assert.equal(recording.recording, true);
    assert.equal(recording.shutter, false);
    const photo = { mode: 'photo', orientation: 'landscape', cameraButton: true };
    assert.equal(keyboard.sample(0, photo).display.shutter, true);
    assert.equal(keyboard.sample(0.45, photo).display.shutter, false);
    device.dispose();
    screen.dispose();

    const flip = createPhone('flip_smartphone');
    const open = createPhoneInteraction(figure, flip, { mode: 'open' });
    open.sample(0.42);
    assert.ok(Math.abs(flip.openAngle - 90) < 1e-8);
    open.step(0.6);
    assert.equal(flip.openAngle, 180);
    open.sample(0);
    assert.equal(flip.openAngle, 0);
    flip.dispose();
    figure.dispose();
  });

// The fingers behind a phone lie side by side, clear of its camera plate.
for (const family of ['female', 'male'])
  test(family + ' digits share no space on any phone', { skip: !folder && 'set HUMAN_BASES to the folder with the GLB files' }, async () => {
    const figure = assembleHuman(await loadHuman(join(folder, family + '_base.glb')));
    const skin = figure.lod[0].find(o => o.material.name === 'Human_skin');
    const { skinIndex, skinWeight } = skin.geometry.attributes;
    const digits = Array.from({ length: skinIndex.count }, (_, i) => i).filter(i =>
      [0, 1, 2, 3].some(
        k =>
          skinWeight.getComponent(i, k) > 0.5 &&
          /^(thumb|index|middle|ring|pinky)_/.test(skin.skeleton.bones[skinIndex.getComponent(i, k)].name)
      )
    );
    const holds = [
      [{ mode: 'read' }, 0],
      [{ mode: 'scroll' }, 0.1],
      [{ mode: 'scroll' }, 0.62],
      [{ mode: 'type' }, 0.6],
      [{ mode: 'type', method: 'two_hand_thumb' }, 0.21],
      [{ mode: 'type', method: 'two_hand_thumb' }, 0.6],
      [{ mode: 'type', method: 'one_finger_index' }, 0],
      [{ mode: 'photo' }, 0],
    ];
    for (const id of PHONE_MODELS) {
      const phone = createPhone(id);
      const motion = createPhoneInteraction(figure, phone);
      phone.root.updateMatrixWorld(true);
      const local = phone.root.matrixWorld.clone().invert();
      const plates = [];
      phone.root.traverse(part => {
        if (!['island rim', 'recess'].includes(part.name)) return;
        part.geometry.computeBoundingBox();
        plates.push(new Box3().copy(part.geometry.boundingBox).applyMatrix4(part.matrixWorld).applyMatrix4(local));
      });
      assert.equal(plates.length > 0, id.startsWith('smartphone'), 'camera plate of ' + id);
      for (const hand of ['right', 'left'])
        for (const [options, t] of holds) {
          const { hands } = motion.sample(t, { ...options, hand });
          const label = [id, hand, ...Object.values(options), t].join(' ');
          for (const side of Object.keys(hands)) {
            const { depth, pair } = digitDepth(figure.skeleton, side);
            assert.ok(depth < 0.0005, `${label}, ${side}: ${(1000 * depth).toFixed(2)} mm ${pair}`);
            const model = handModel(figure.skeleton, side);
            for (const [digit, angles] of Object.entries(namedAngles(model, model.measure())))
              for (const [control, angle] of Object.entries(angles)) {
                const [low, high] = HAND_LIMITS[digit][control];
                assert.ok(angle > low - 0.5 && angle < high + 0.5, `${label}, ${side}: ${digit} ${control} ${angle.toFixed(0)}`);
              }
          }
          const toPhone = phone.root.matrixWorld.clone().invert(), p = v();
          for (const i of digits) {
            skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld).applyMatrix4(toPhone);
            assert.ok(!plates.some(box => box.containsPoint(p)), label + ': skin in the camera plate');
          }
        }
      phone.dispose();
    }
    figure.dispose();
  });

// Every pose lays the clothes, by far the dearest part of a frame.
test('one pose a frame takes the head to the phone, and leaves a pose that can be taken up again', { skip: !folder && 'set HUMAN_BASES to the folder with the GLB files' }, async () => {
  const figure = assembleHuman(await loadHuman(join(folder, 'female_base.glb'))), phone = createPhone('smartphone');
  const motion = createPhoneInteraction(figure, phone), { setPose } = figure;
  let poses = 0;
  figure.setPose = entry => (poses++, setPose(entry));
  const { pose } = motion.sample(0.4, { mode: 'scroll' });
  assert.equal(poses, 1);
  phone.root.updateWorldMatrix(true, false);
  near(v(...pose.gaze.target), phone.root.localToWorld(phone.screenPoint(0.5, 0.5)));
  const head = figure.bones.head.quaternion.toArray();
  figure.setPose(pose);
  figure.bones.head.quaternion.toArray().forEach((value, i) => assert.ok(Math.abs(value - head[i]) < 1e-9));
  phone.dispose();
  figure.dispose();
});
