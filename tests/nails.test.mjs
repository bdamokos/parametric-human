// What nails wear: options, artwork in real millimetres, polish and its wear,
// built-up nails and the room they need.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DataTexture, RGBAFormat, ShaderLib, SRGBColorSpace, Vector3 } from 'three';
import { assembleHuman, nailTemplate } from 'parametric-human';
import { rigFigure, writeGLB } from 'parametric-human/export/formats';
import { loadHuman } from 'parametric-human/node';
import { samplePeople } from 'parametric-human/population';
import { appearanceOf } from 'parametric-human/population/bodies';
import { createPhone } from 'parametric-human/props/phones';
import { createPhoneInteraction, solveFingerGrasp, solveHandshape } from 'parametric-human/solvers';
import { installNails } from '../src/hands/nail-art.mjs';
import { flatten, nailForm } from '../src/hands/nail-forms.mjs';
import { describeNails, NAIL_SHAPES, NAILS, readNails } from '../src/hands/nail-look.mjs';
import { nailRates } from '../src/population/nails.mjs';
import { handSkin, overlap } from '../src/shared/hand-contact.mjs';
import { longNails } from '../src/shared/nail-reach.mjs';
import { finish } from '../src/shared/pose-grid.mjs';

// A disc on a clear ground, with a green spot towards the tip and a blue one to the right.
function disc(size = 128, radius = .3) {
  const data = new Uint8Array(4 * size * size), spots = [[0, 0, radius, 255, 0, 0], [0, .42, .05, 0, 255, 0], [.42, 0, .05, 0, 0, 255]];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) for (const [a, b, r, ...rgb] of spots) {
    if (Math.hypot((x + .5) / size - .5 - a, (y + .5) / size - .5 - b) < r) data.set([...rgb, 255], 4 * (y * size + x));
  }
  const map = new DataTexture(data, size, size, RGBAFormat);
  map.colorSpace = SRGBColorSpace;
  map.name = 'disc';
  map.needsUpdate = true;
  return map;
}

test('nail options go to the nails they name, and wrong ones are refused', () => {
  const image = disc(8), { seed, each } = readNails({ seed: 4, color: { all: '#AA2233', ring: '#112233', thumb_l: '#445566' }, length: { index: 8 }, shape: 'almond', pictures: { pinky_r: image } });
  assert.equal(seed, 4);
  assert.deepEqual(NAILS.map(name => each[name].color), ['#445566', '#aa2233', '#aa2233', '#112233', '#aa2233', '#aa2233', '#aa2233', '#aa2233', '#112233', '#aa2233']);
  assert.deepEqual([each.index_r.length, each.index_r.built, each.ring_r.length, each.ring_r.built], [8, true, 0, false]);
  assert.ok(each.pinky_r.pictures.image === image && !each.pinky_l.pictures);
  assert.equal(readNails().each.thumb_l.gloss, .4);
  assert.equal(readNails({ color: '#aa2233' }).each.thumb_l.gloss, 1);
  for (const [bad, says] of [[{ length: -1 }, /nails\.length/], [{ length: { ring: 21 } }, /nails\.length\.ring/], [{ gloss: 'matt' }, /nails\.gloss/], [{ color: 'red' }, /#rrggbb/], [{ shape: 'oval' }, /almond/],
    [{ colour: '#aa2233' }, /Unknown option nails\.colour/], [{ color: { fourth: '#aa2233' } }, /Unknown nail fourth/], [{ chips: 2 }, /nails\.chips/], [{ built: 1 }, /true or false/], [{ seed: 'x' }, /seed/],
    [{ pictures: 'flowers.png' }, /texture/], [{ pictures: { image, fit: 'fill' } }, /cover/], [{ pictures: { image, across: 'hand', fit: 'plate' } }, /across/], [{ pictures: { ring: { image, zoom: 2 } } }, /zoom/]]) {
    assert.throws(() => readNails(bad), says, JSON.stringify(says));
  }
  // What a figure notes about its nails is plain data.
  const given = { color: { ring: '#112233' }, chips: .4, pictures: { image, scale: .5 } }, noted = describeNails(given, 7);
  assert.deepEqual(JSON.parse(JSON.stringify(noted)), { color: { ring: '#112233' }, chips: .4, seed: 7, pictures: { image: 'disc', scale: .5 } });
});

// Catches sampled nails that a figure refuses, and polish on far too many or too few.
test('sampled people come with nails of their own', () => {
  for (const sex of ['female', 'male']) {
    const people = samplePeople({ count: 600, seed: 5, sex, aids: false }), worn = people.map(person => appearanceOf(person).nails);
    for (const nails of worn) readNails(nails);
    const painted = worn.filter(nails => nails?.color || nails?.tip).length / 600, wanted = people.reduce((sum, person) => sum + nailRates(person).painted, 0) / 600;
    assert.ok(Math.abs(painted - wanted) < .06, `${sex}: ${painted} have polish on, not ${wanted}`);
    assert.ok(new Set(worn.filter(Boolean).map(nails => JSON.stringify(nails))).size > 6, sex + ': all alike');
  }
});

// Catches artwork that is squeezed where a plate bends, slopes or narrows.
test('a plate laid flat keeps circles round', () => {
  const bed = { digit: 'index', half: 5.5, base: 11, edge: 25, tip: 26.5, centre: 0, height: (u, v) => 6 - 1.4 * u * u - 2.6 * v + .5 * u * v };
  for (const shape of NAIL_SHAPES) for (const length of [0, 15]) {
    const form = nailForm(bed, { length, shape, built: length > 0 }), flat = flatten(form, 1);
    // The way over the plate from a place on the flat to a circle round it.
    const spot = (X, Y) => { const at = [0, 0]; flat.back(Y).find(X, at); const [x, z] = form.point(...at); return new Vector3(x, at[1], z); };
    const oval = (X, Y, r) => {
      const reach = Array.from({ length: 24 }, (_, i) => Array.from({ length: 16 }, (_, s) => [s, s + 1].map(k => spot(X + r * k / 16 * Math.cos(Math.PI * i / 12), Y + r * k / 16 * Math.sin(Math.PI * i / 12)))).reduce((sum, [a, b]) => sum + a.distanceTo(b), 0));
      const across = reach.slice(0, 12).map((way, i) => way + reach[12 + i]);
      return Math.max(...across) / Math.min(...across) - 1;
    };
    const big = oval(0, .5 * flat.length, .35 * flat.width), dots = [.2, .4, .6].flatMap(v => [-.25, 0, .25].map(u => oval(u * flat.width, v * (bed.edge - bed.base), 1)));
    assert.ok(big < .02, `${shape} ${length} mm: a circle is ${(100 * big).toFixed(1)} % out of round`);
    assert.ok(Math.max(...dots) < .03, `${shape} ${length} mm: a dot is ${(100 * Math.max(...dots)).toFixed(1)} % out of round`);
  }
});

// The part of the texture that nail `k` takes, from left to right.
const strip = ({ geometry: { attributes: { uv } } }, k) => {
  const own = Array.from({ length: uv.count / 10 }, (_, i) => uv.getX(k * uv.count / 10 + i));
  return [Math.min(...own), Math.max(...own)];
};

// The way over the drawn surface from the middle of the red disc to its edge,
// in twelve directions, and the middle of each colour on the texture.
function measure(mesh, k) {
  const { position, uv } = mesh.geometry.attributes, { width, height, data } = mesh.material.map.image, count = position.count / 10, faces = [], index = mesh.geometry.index, [from, to] = strip(mesh, k);
  // The mean place of the texels in which one channel alone is bright.
  const middle = channel => {
    let x = 0, y = 0, n = 0;
    for (let j = 0; j < height; j++) for (let i = Math.ceil(from * width); i < Math.floor(to * width); i++) {
      const at = 4 * (j * width + i);
      if (data[at + channel] > 200 && data[at + (channel + 1) % 3] < 70 && data[at + (channel + 2) % 3] < 70) { x += i + .5; y += j + .5; n++; }
    }
    return [x / n, y / n];
  };
  for (let i = 0; i < index.count; i += 3) {
    const ids = [0, 1, 2].map(j => index.getX(i + j));
    if (Math.floor(ids[0] / count) !== k) continue;
    const [a, b, c] = ids.map(j => ({ u: uv.getX(j) * width, v: uv.getY(j) * height, p: new Vector3().fromBufferAttribute(position, j) })), area = (b.u - a.u) * (c.v - a.v) - (c.u - a.u) * (b.v - a.v);
    if (area > 1e-4) faces.push({ a, b, c, area });
  }
  const place = (u, v) => {
    for (const { a, b, c, area } of faces) {
      const g = ((u - a.u) * (c.v - a.v) - (c.u - a.u) * (v - a.v)) / area, h = ((b.u - a.u) * (v - a.v) - (u - a.u) * (b.v - a.v)) / area;
      if (g >= -1e-9 && h >= -1e-9 && g + h <= 1 + 1e-9) return a.p.clone().multiplyScalar(1 - g - h).addScaledVector(b.p, g).addScaledVector(c.p, h);
    }
  };
  const red = (u, v) => {
    const x = u - .5, y = v - .5, i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, of = (p, q) => data[4 * (q * width + p) + 1];
    return (1 - b) * ((1 - a) * of(i, j) + a * of(i + 1, j)) + b * ((1 - a) * of(i, j + 1) + a * of(i + 1, j + 1));
  };
  const centre = middle(0), limit = .5 * (red(...centre) + 255);
  const reach = angle => {
    const du = .5 * Math.cos(angle), dv = .5 * Math.sin(angle);
    let way = 0, last = place(...centre), before = 0;
    for (let s = 1; s < 400; s++) {
      const u = centre[0] + s * du, v = centre[1] + s * dv, next = place(u, v), now = red(u, v);
      assert.ok(next, 'the disc runs over the edge of the nail');
      if (now > limit) return way + (limit - before) / (now - before) * next.distanceTo(last);
      way += next.distanceTo(last);
      [last, before] = [next, now];
    }
  };
  const across = Array.from({ length: 12 }, (_, i) => reach(Math.PI * i / 12) + reach(Math.PI * i / 12 + Math.PI));
  return { across, centre, tip: middle(1), right: middle(2), place };
}

const nailsOf = human => human.lod[0].find(mesh => mesh.name === 'LOD0_nails');
const folder = process.env.HUMAN_BASES;
for (const file of folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : []) {
  // One figure for the tests of a base: very long nails on the left hand, longer
  // than most people's on the right. What concerns the plates alone puts others on.
  let human, others;
  const figure = async () => human ??= assembleHuman(await loadHuman(join(folder, file)), { wardrobe: [], nails: { length: Object.fromEntries(NAILS.map(name => [name, name.endsWith('_l') ? 15 : 6])), shape: 'coffin' } });
  const wear = async nails => {
    await figure();
    others?.dispose();
    return (others = finish(installNails(human, nails))).mesh;
  };
  after(() => human?.dispose());

  // Catches solvers that take a long nail through the palm or another finger.
  const deep = side => {
    const skin = handSkin(human.skeleton, side);
    return 1e3 * overlap(skin, skin.model.measure()).nails;
  };
  test(file + ' pinches and grips without a long nail in the hand', async () => {
    const { skeleton } = await figure(), { contacts } = solveHandshape(skeleton, 'left', 'pad_pinch');
    assert.ok(deep('left') < .5, `pinch: a nail sinks ${deep('left').toFixed(1)} mm into skin`);
    assert.ok(Math.abs(contacts[0].gap) < .001, 'the pads meet');
    solveFingerGrasp(skeleton, 'left', { type: 'cylinder', radius: .02 });
    assert.ok(deep('left') < .5, `cylinder: a nail sinks ${deep('left').toFixed(1)} mm into skin`);
  });
  test(file + ' makes a fist round its long nails', async () => {
    solveHandshape((await figure()).skeleton, 'right', 'fist');
    assert.ok(deep('right') < .5, `a nail sinks ${deep('right').toFixed(1)} mm into skin`);
  });

  // Catches a thumb or finger whose nail goes into the glass, or which misses the key because of it.
  test(file + ' types with long nails', async () => {
    const { skeleton } = await figure(), phone = createPhone('smartphone'), p = new Vector3(), half = [phone.width / 2, phone.height / 2, phone.depth / 2];
    for (const method of ['two_hand_thumb', 'one_finger_index']) {
      const play = createPhoneInteraction(human, phone, { mode: 'type', method });
      for (const at of [0, .4, .9]) {
        const { contacts } = play.sample(at);
        human.root.updateMatrixWorld(true);
        for (const { digit, tap, error } of Object.values(contacts)) assert.ok(error < .001, `${method}: the ${tap} of the ${digit} misses by ${(1e3 * error).toFixed(1)} mm`);
        for (const name of NAILS) {
          const [digit, side] = name.split('_'), nail = longNails(skeleton, digit, side);
          let out = 9, front = -9;
          for (let i = 0; i < nail.length; i += 3) {
            const at = phone.root.worldToLocal(human.bones[`${digit}_03_${side}`].localToWorld(p.fromArray(nail, i))).toArray();
            out = Math.min(out, Math.max(...at.map((x, k) => Math.abs(x) - half[k])));
            front = Math.max(front, at[2] - half[2]);
          }
          assert.ok(out > -.0005, `${method}: the nail of ${name} goes ${(-1e3 * out).toFixed(1)} mm into the phone`);
          // Round the edge they would reach into the hand that points.
          if (method === 'one_finger_index' && side === 'l' && ['middle', 'ring'].includes(digit)) assert.ok(front < 0, `the nail of ${name} stands ${(1e3 * front).toFixed(1)} mm in front of the glass`);
        }
      }
    }
  });

  test(file + ' carries circles as circles, upright, on every nail', async () => {
    const worn = { color: '#ffffff', pictures: { image: disc(), fit: 'contain' },
      length: { index: 15, middle: 4, ring: 15, pinky_l: 10 }, shape: { index: 'coffin', middle: 'round', ring_l: 'stiletto', ring_r: 'almond', pinky_l: 'square' } }, mesh = await wear(worn), out = new Vector3(), tip = new Vector3(), side = new Vector3();
    for (const [k, name] of NAILS.entries()) {
      const { across, centre, tip: green, right: blue, place } = measure(mesh, k), least = Math.min(...across), most = Math.max(...across);
      assert.ok(most / least < 1.02, `${name}: ${(100 * (most / least - 1)).toFixed(1)} % out of round`);
      assert.ok(most > .005 && most < .013, `${name}: the disc measures ${(1e3 * most).toFixed(1)} mm`);
      // Seen from outside with the finger pointing up, right is right on both hands.
      const bone = human.bones[name.replace('_', '_03_')], frame = human.skeleton.boneInverses[human.skeleton.bones.indexOf(bone)].clone().invert(), o = place(...centre), towards = spot => place(...spot.map((x, i) => .4 * centre[i] + .6 * x)).sub(o);
      tip.copy(towards(green));
      side.copy(towards(blue));
      out.set(0, 0, -1).transformDirection(frame);
      assert.ok(tip.normalize().dot(new Vector3(0, 1, 0).transformDirection(frame)) > .9, name + ' stands upright');
      assert.ok(side.normalize().cross(tip).dot(out) > .7, name + ' is not mirrored');
    }
    // The template has the size of the nail.
    const { nails, svg } = nailTemplate(human, worn);
    assert.deepEqual(Object.keys(nails), NAILS);
    assert.ok(nails.index_l.length > nails.middle_l.length + 9 && nails.thumb_l.width > nails.pinky_l.width);
    assert.equal(svg.match(/<path/g).length, 10);
    // An exported file keeps the picture, and the lacquer only where it lies.
    let kept;
    await writeGLB(rigFigure(human, { include: part => part === mesh, expressions: false }), { encodeImage: () => ({ mimeType: 'image/png', bytes: new Uint8Array(4) }), extend: gltf => { kept = gltf.materials.find(({ name }) => name === 'Human_nails'); } });
    assert.ok(kept.pbrMetallicRoughness.baseColorTexture && kept.extensions.KHR_materials_clearcoat.clearcoatTexture);
  });

  // Catches a press that shows on another finger, on the other hand, which shares
  // the picture, or through polish, and a bed that is not where it is drawn.
  test(file + ' shows the force of a finger under its own bare nail', async () => {
    const plain = assembleHuman(await loadHuman(join(folder, file)), { level: 'live', wardrobe: [], nails: { color: { ring: '#a01020' } } });
    const mesh = nailsOf(plain), { uv, skinIndex } = mesh.geometry.attributes, shader = { uniforms: {}, ...Object.fromEntries(['vertexShader', 'fragmentShader'].map(key => [key, ShaderLib.physical[key]])) };
    mesh.material.onBeforeCompile(shader);
    const { nailJoint, nailBed, nailBlood } = shader.uniforms, of = name => [...nailBlood.value.slice(3 * NAILS.indexOf(name), 3 * NAILS.indexOf(name) + 3)];
    NAILS.forEach((name, k) => {
      const joint = plain.skeleton.bones.indexOf(plain.bones[name.replace(/_([lr])$/, '_03_$1')]), [root, end, middle] = nailBed.value.slice(4 * k);
      assert.equal(nailJoint.value[k], joint, name);
      const own = Array.from({ length: uv.count }, (_, i) => i).filter(i => skinIndex.getX(i) === joint), [us, vs] = [own.map(i => uv.getX(i)), own.map(i => uv.getY(i))];
      assert.ok(Math.min(...us) < middle && middle < Math.max(...us) && Math.min(...vs) <= root + 1e-6 && root < end && end < Math.max(...vs), 'bed of ' + name);
    });
    assert.ok(nailBlood.value.every(x => x === 0));
    plain.setPose({ fingerForce: { right: { index: 4, thumb: 1, ring: 4 } } });
    const [index, thumb] = [of('index_r'), of('thumb_r')];
    assert.ok(index[1] > .2 && index[2] === 1 && thumb[0] > .3 && thumb[1] === 0, 'a band from 1 N on');
    for (const name of NAILS) if (!/^(index|thumb)_r$/.test(name)) assert.deepEqual([of(name)[0], of(name)[2]], [0, 0], name + ' stays');
    plain.setPose({});
    assert.ok(nailBlood.value.every(x => x === 0), 'the blood comes back');
    plain.dispose();
  });

  // Catches chips and grown-out bands that repeat from nail to nail or change from run to run.
  test(file + ' chips each nail in its own way, the same for the same seed', async () => {
    const old = { color: '#a01020', chips: .7, grown: 2 };
    const bare = async nails => {
      const mesh = await wear(nails), { width, height, data } = mesh.material.map.image;
      return { note: mesh.material.userData.nails, data, shares: NAILS.map((_, k) => {
        const [from, to] = strip(mesh, k);
        let red = 0;
        for (let j = 0; j < height; j++) for (let i = Math.ceil(from * width); i < to * width; i++) red += data[4 * (j * width + i) + 1] < 40;
        return red / ((to - from) * width * height);
      }) };
    };
    const first = await bare(old), again = await bare(first.note), other = await bare({ ...old, seed: 2 }), fresh = await bare({ color: '#a01020' });
    assert.ok(Buffer.from(first.data.buffer).equals(Buffer.from(again.data.buffer)), 'the noted options make the same nails');
    assert.ok(!Buffer.from(first.data.buffer).equals(Buffer.from(other.data.buffer)));
    first.shares.forEach((red, k) => assert.ok(red < .95 * fresh.shares[k], NAILS[k] + ' has lost some polish'));
    assert.ok(first.shares.slice(0, 5).some((red, k) => red !== first.shares[5 + k]), 'left and right differ');
  });
}
