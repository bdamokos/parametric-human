// The hairline: fine transition hairs where the hair meets the skin, the
// line of a parting and the darker roots of the strand cards.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Mesh, Raycaster, Triangle, Vector3 } from 'three';
import { assembleHuman, contract, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { fringeBands, hairlineHeight } from '../src/hair/kit.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];

// The follicles in the skin alone draw the edge of these.
const drawn = ['buzz', 'fade', 'locs', 'shaved'];
const fringed = library.hair.ids().filter(id => !drawn.includes(id));
const clipped = ['short', 'textured_crop', 'side_part', 'pixie'];
const tied = ['ponytail', 'braid', 'bun', 'low_ponytail', 'chignon', 'pigtails', 'twin_braids', 'side_braid'];
// Loose lengths that cover the ears and the nape, and the medium cuts that
// also cover the forehead with a fringe, leave those bands out.
const loose = ['bob', 'french_bob', 'wavy_bob', 'lob', 'shag', 'shoulder_layers', 'curtain_bangs',
  'long', 'long_straight', 'long_waves', 'long_layers', 'long_fringe', 'curly_bob', 'long_curls'];
const covered = {
  // Coily hair ends in small tufts of its own from the temples to behind the ears.
  ear: [...loose, 'afro', 'short_curls', 'twist_out'],
  sideburn: ['afro', 'short_curls', 'twist_out'],
  nape: ['bob', 'french_bob', 'wavy_bob', 'lob', 'shag', 'shoulder_layers', 'curtain_bangs',
    'long', 'long_straight', 'long_waves', 'long_layers', 'long_fringe', 'curly_bob', 'long_curls',
    // Clipped down to stubble, which the follicles draw.
    'textured_crop'],
  brow: ['french_bob', 'shag', 'curtain_bangs'],
};
// Partings laid out along a straight course, which the wander bends.
const parted = ['long_layers', 'long_straight', 'long_waves', 'pigtails', 'twin_braids'];

const cardsOf = (human, level = 0) => human.lod[level].find(m => m.userData.fine);
const world = (mesh, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);

// The scalp the hair was fitted to, in the bind pose. A stance moves the head.
const groomOf = human => human.lod[0].find(m => m.userData.groom).userData.groom;
const headBind = ({ skeleton, bones }) => skeleton.boneInverses[skeleton.bones.indexOf(bones.head)].clone().invert();

// A direction around the scalp fit, as the kit measures its outline: the
// angle from the front and the elevation of a unit direction.
function frame(human) {
  const { centre, radii } = groomOf(human), still = headBind(human).multiply(human.bones.head.matrixWorld.clone().invert());
  return p => {
    const d = p.clone().applyMatrix4(still).sub(centre).divide(radii).normalize();
    return { angle: Math.atan2(d.x, d.z), elevation: d.y };
  };
}

// Cards of one ribbon run from root to tip with v rising row by row.
function ribbons(mesh, start, end) {
  const uv = mesh.geometry.attributes.uv, runs = [];
  let run;
  for (let i = start; i < end; i++) {
    if (!run || uv.getY(i) < uv.getY(i - 1) - 1e-6) runs.push(run = []);
    run.push(i);
  }
  return runs.map(ids => {
    const rows = [];
    for (const i of ids) if (!rows.length || Math.abs(uv.getY(i) - uv.getY(rows.at(-1)[0])) > 1e-6) rows.push([i]); else rows.at(-1).push(i);
    const centre = row => row.reduce((sum, i) => sum.add(world(mesh, i)), new Vector3()).divideScalar(row.length);
    let length = 0;
    for (let k = 1; k < rows.length; k++) length += centre(rows[k]).distanceTo(centre(rows[k - 1]));
    const width = rows.reduce((most, row) => Math.max(most, world(mesh, row[0]).distanceTo(world(mesh, row.at(-1)))), 0);
    // `length` follows the card, `span` runs from root to tip.
    return { ids, root: centre(rows[0]), length: 1000 * length, span: 1000 * centre(rows[0]).distanceTo(centre(rows.at(-1))), width: 1000 * width };
  });
}

// Signed distance to the skin of the head, in millimetres: negative inside.
// `free` is the most that skin within a centimetre of the nearest does not
// turn with the head.
function skinProbe(human) {
  const skin = human.lod[0].find(m => m.material.name === contract.asset.materials.skin);
  const head = human.bones.head.getWorldPosition(new Vector3()), index = skin.geometry.index;
  const bone = human.skeleton.bones.indexOf(human.bones.head), { skinIndex, skinWeight } = skin.geometry.attributes;
  const loose = i => {
    let held = 0;
    for (let k = 0; k < 4; k++) if (skinIndex.getComponent(i, k) === bone) held += skinWeight.getComponent(i, k);
    return 1 - held;
  };
  const points = [], cells = new Map(), size = .02, key = (x, y, z) => x + ',' + y + ',' + z;
  for (let i = 0; i < skin.geometry.attributes.position.count; i++) points.push(world(skin, i));
  for (let k = 0; k < index.count; k += 3) {
    const face = new Triangle(points[index.getX(k)], points[index.getX(k + 1)], points[index.getX(k + 2)]);
    if (face.a.distanceTo(head) > .25) continue;
    face.free = Math.max(loose(index.getX(k)), loose(index.getX(k + 1)), loose(index.getX(k + 2)));
    const c = face.getMidpoint(new Vector3()).divideScalar(size).floor();
    const at = key(c.x, c.y, c.z);
    if (!cells.has(at)) cells.set(at, []);
    cells.get(at).push(face);
  }
  const q = new Vector3(), n = new Vector3();
  return p => {
    const c = p.clone().divideScalar(size).floor();
    let best = Infinity, sign = 1;
    const near = [];
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
      for (const face of cells.get(key(c.x + x, c.y + y, c.z + z)) ?? []) {
        face.closestPointToPoint(p, q);
        const d = q.distanceTo(p);
        near.push([d, face.free]);
        if (d >= best) continue;
        best = d;
        sign = p.clone().sub(q).dot(face.getNormal(n)) >= 0 ? 1 : -1;
      }
    }
    const free = near.reduce((most, [d, f]) => d < best + .01 ? Math.max(most, f) : most, 0);
    return { gap: 1000 * sign * best, free };
  };
}

// Without them every style ends at the hard edge of its cap.
test('every style grows fine hairs along each visible band', () => {
  const base = syntheticHuman();
  for (const id of fringed) {
    const human = assembleHuman(base, { hair: id });
    const cards = cardsOf(human);
    assert.ok(cards, id + ' has no transition hairs');
    const { start, strays } = cards.userData.fine, where = frame(human), seen = new Set();
    for (const { root } of ribbons(cards, start, strays)) {
      const a = Math.abs(where(root).angle);
      for (const [band, [from, to]] of Object.entries(fringeBands)) if (a >= from - .02 && a <= to + .02) seen.add(band);
    }
    for (const band of Object.keys(fringeBands)) {
      if (covered[band]?.includes(id)) continue;
      assert.ok(seen.has(band), id + ' has no fine hairs along the ' + band);
    }
    // LOD1 keeps its budget: the transition hairs are for close views.
    assert.ok(!cardsOf(human, 1), id + ' carries transition hairs at LOD1');
  }
});

// Baby hairs as long or as broad as the combed cards would read as a
// second, untidy layer of hair, not as a soft edge.
test('transition hairs are shorter and finer than the combed cards around them', () => {
  const base = syntheticHuman();
  for (const id of ['long_layers', 'ponytail', 'wavy_bob', 'afro', 'bun']) {
    const human = assembleHuman(base, { hair: id });
    const cards = cardsOf(human), { start, strays, end, grown: [from, to] = [end, end] } = cards.userData.fine;
    const median = values => values.sort((a, b) => a - b)[values.length >> 1];
    const fine = ribbons(cards, start, strays), main = [...ribbons(cards, 0, start), ...ribbons(cards, end, from), ...ribbons(cards, to, cards.geometry.attributes.position.count)];
    const [fineLength, mainLength] = [fine, main].map(r => median(r.map(x => x.span)));
    const [fineWidth, mainWidth] = [fine, main].map(r => median(r.map(x => x.width)));
    assert.ok(fineLength < .5 * mainLength && fineLength > 1.5, id + ' baby hairs are ' + fineLength.toFixed(1) + ' mm, the cards ' + mainLength.toFixed(1));
    assert.ok(fineWidth < .6 * mainWidth, id + ' baby hairs are ' + fineWidth.toFixed(1) + ' mm wide, the cards ' + mainWidth.toFixed(1));
    // Not a uniform comb: lengths vary.
    const lengths = fine.map(x => x.span), mean = lengths.reduce((a, b) => a + b) / lengths.length;
    const spread = Math.sqrt(lengths.reduce((sum, x) => sum + (x - mean) ** 2, 0) / lengths.length);
    assert.ok(spread > .2 * mean, id + ' baby hairs all have the same length');
  }
});

// A changed seed or an unseeded random would make the hairline flicker
// between builds of the same recipe.
test('the hairline and its flyaways are the same for the same recipe, and few', () => {
  const base = syntheticHuman();
  for (const quality of ['live', 'preview']) for (const id of ['long', 'ponytail', 'wavy_bob']) {
    const [a, b] = [0, 1].map(() => cardsOf(assembleHuman(base, { hair: id, level: quality })));
    assert.deepEqual(a.userData.fine, b.userData.fine);
    assert.ok(a.geometry.attributes.position.array.every((x, i) => x === b.geometry.attributes.position.array[i]), id);
    const { strays, end } = a.userData.fine, count = ribbons(a, strays, end).length;
    assert.ok(count >= 3 && count <= (quality === 'preview' ? 16 : 8), id + ' has ' + count + ' flyaways at ' + quality);
  }
});

// A painted stripe: a ruler-straight parting, or one that wanders off
// across the crown. Two styles must not share the same wander either.
test('partings wander a little and each in its own way', () => {
  const base = syntheticHuman(), profiles = [];
  for (const id of parted) {
    const human = assembleHuman(base, { hair: id });
    const crown = human.lod[0].find(m => m.userData.parting);
    assert.ok(crown, id + ' records its parting');
    const head = human.socket('head');
    const line = crown.userData.parting.map(p => head.localToWorld(new Vector3(...p).applyMatrix4(crown.matrix)));
    const local = line.map(p => head.worldToLocal(p.clone()).multiplyScalar(1000));
    // Residuals from the best straight line through the parting, seen from above.
    const n = local.length, mz = local.reduce((s, p) => s + p.z, 0) / n, mx = local.reduce((s, p) => s + p.x, 0) / n;
    const slope = local.reduce((s, p) => s + (p.z - mz) * (p.x - mx), 0) / local.reduce((s, p) => s + (p.z - mz) ** 2, 0);
    const residual = local.map(p => p.x - mx - slope * (p.z - mz));
    const most = Math.max(...residual.map(Math.abs));
    assert.ok(most > .8 && most < 6, id + ' parting strays ' + most.toFixed(2) + ' mm from a straight line');
    const turns = residual.slice(1).filter((r, i) => Math.sign(r) !== Math.sign(residual[i])).length;
    assert.ok(turns >= 2, id + ' parting bends only ' + turns + ' times');
    profiles.push(residual);
  }
  for (let i = 1; i < profiles.length; i++) {
    const difference = Math.max(...profiles[i].map((r, k) => Math.abs(r - profiles[0][k])));
    assert.ok(difference > .5, parted[i] + ' wanders exactly like ' + parted[0]);
  }
});

// Flat-toned cards read as painted on: the hair has to darken towards the
// scalp so that it grows out of it.
test('strand cards are darker at the root than along their lengths', () => {
  const base = syntheticHuman();
  for (const id of ['long_layers', 'ponytail', 'bob', 'afro']) {
    const cards = cardsOf(assembleHuman(base, { hair: id }));
    const { uv, color } = cards.geometry.attributes, tone = [[0, 0], [0, 0]];
    for (let i = 0; i < uv.count; i++) {
      const v = uv.getY(i), bin = v < .02 ? 0 : v > .35 && v < .65 ? 1 : -1;
      if (bin < 0) continue;
      tone[bin][0] += color.getX(i) + color.getY(i) + color.getZ(i);
      tone[bin][1]++;
    }
    const [root, middle] = tone.map(([sum, count]) => sum / count);
    assert.ok(root < .75 * middle, id + ' roots are ' + (root / middle).toFixed(2) + ' of the mid-length tone');
  }
});

// On the bases: on or just above the skin, never under it, never over an
// ear or near an eye. Over the neck and jaw, which move under the head, they
// keep the room the cap keeps there.
for (const file of bases) {
  test(file + ' transition hairs lie on the skin, clear of the ears and eyes', async () => {
    const base = await loadHuman(join(folder, file));
    for (const quality of ['live', 'preview']) for (const id of fringed) {
      const human = assembleHuman(base, { hair: id, level: quality });
      const cards = cardsOf(human), { start, strays, end } = cards.userData.fine;
      const gap = skinProbe(human), where = frame(human);
      // The moving neck needs clearance, but a short coil cannot span it.
      // Test each root independently so a dense neighbouring lock cannot
      // conceal a detached curl in a front view.
      if (id === 'afro' || id === 'locs') {
        const rear = ribbons(cards, start, strays).filter(({ root }) => Math.abs(where(root).angle) > 1.9);
        assert.ok(rear.length);
        for (const { root } of rear) {
          const distance = gap(root).gap;
          assert.ok(distance < 3.5, id + ' ' + quality + ' has a rear root ' + distance.toFixed(2) + ' mm off skin');
        }
      }
      const eyes = ['eye_l', 'eye_r'].map(name => human.bones[name].getWorldPosition(new Vector3()));
      let low = Infinity, high = 0, room = 0;
      for (let i = start; i < end; i++) {
        const p = world(cards, i), { gap: d, free } = gap(p);
        if (Number.isFinite(d)) {
          low = Math.min(low, d);
          if (i < strays && free < .01) high = Math.max(high, d);
          if (i < strays) room = Math.max(room, d);
        }
        const { angle, elevation } = where(p), a = Math.abs(angle);
        // Clipper cuts and tied hair use the measured helix, checked against
        // the actual ear mesh in hair-short rather than the common cut-out.
        if (![...clipped, ...tied].includes(id) && a > 1.22 && a < 1.9) {
          assert.ok(elevation >= hairlineHeight(angle) - .03, id + ' grows a fine hair over the ear');
        }
        assert.ok(eyes.every(e => e.distanceTo(p) > .03), id + ' grows a fine hair near an eye');
      }
      assert.ok(low > -.05, id + ' ' + quality + ' puts a fine hair ' + (-low).toFixed(2) + ' mm under the skin');
      assert.ok(high < 7, id + ' ' + quality + ' lets baby hairs stand ' + high.toFixed(1) + ' mm off the skin');
      assert.ok(room < 13, id + ' ' + quality + ' lets baby hairs stand ' + room.toFixed(1) + ' mm off the neck');
    }
  });
}

// A narrow lock with a uniform edge still reads as a curtain. The fine
// groups must spread at the face, end at different heights and move with
// the same guide as the lock behind them.
test('loose cuts split the front locks into moving temple wisps', () => {
  const base = syntheticHuman();
  for (const id of [...loose, 'half_up'].filter(id => !['curly_bob', 'long_curls'].includes(id))) {
    const human = assembleHuman(base, { hair: id });
    const cards = human.lod[0].find(m => m.userData.temples);
    assert.ok(cards, id);
    const { index, along } = cards.geometry.userData.guide;
    const sides = new Set();
    for (const [start, end] of cards.userData.temples) {
      const locks = ribbons(cards, start, end), tips = [], angles = [];
      const guide = index[start];
      assert.ok(guide >= 0 && index.subarray(0, start).includes(guide), id + ' has an independent wisp guide');
      for (const { ids, width } of locks) {
        assert.ok(width < 2.6 && ids.every(i => index[i] === guide), id);
        assert.ok(along[ids.at(-1)] > along[ids[0]], id);
        const mid = human.socket('head').worldToLocal(world(cards, ids[Math.floor(ids.length / 2)]));
        sides.add(Math.sign(mid.x));
        angles.push(Math.atan2(mid.x, mid.z));
        tips.push(world(cards, ids.at(-1)).y);
      }
      assert.ok(Math.max(...tips) - Math.min(...tips) > .015, id + ' wisps form a straight hem');
      assert.ok(Math.max(...angles) - Math.min(...angles) > .06, id + ' has parallel wisps');
    }
    assert.equal(sides.size, 2, id);
    human.dispose();
  }
});

// Gathering hair from the sideburn draws it diagonally through the loose
// layer. The long ribbons that reach the tie must start above the temples.
test('half-up hair gathers the crown and leaves the temples loose', () => {
  for (const quality of ['live', 'preview']) {
    const human = assembleHuman(syntheticHuman(), { level: quality, hair: 'half_up' });
    const crown = cardsOf(human), where = frame(human);
    const locks = ribbons(crown, crown.userData.fine.end, crown.geometry.attributes.position.count);
    const sides = new Set();
    for (const { root, span } of locks) {
      if (span < 80) continue;
      const { angle, elevation } = where(root);
      if (Math.abs(angle) < .9) continue;
      sides.add(Math.sign(angle));
      assert.ok(elevation > .15, quality + ' gathers a lock from below the temple at ' + angle);
    }
    assert.equal(sides.size, 2);
    human.dispose();
  }
});

// A clipped or gathered hairline follows the rim of the ear a few millimetres
// off it. A wide bare arc round the ear looks like a mistake of the barber.
for (const file of bases) test(file + ' hair grows up to the ears', async () => {
  const base = await loadHuman(join(folder, file));
  for (const id of ['short', 'buzz', 'textured_crop', 'side_part', 'pixie', 'afro', 'short_curls', 'twist_out', 'ponytail', 'low_ponytail', 'bun', 'chignon',
    'pigtails', 'twin_braids', 'side_braid', 'braid']) {
    const human = assembleHuman(base, { hair: id });
    human.root.updateMatrixWorld(true);
    const points = name => human.lod[0].filter(mesh => name.test(mesh.material.name)).flatMap(mesh =>
      Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => world(mesh, i)));
    const head = human.bones.head.getWorldPosition(new Vector3()), skin = points(/^Human_skin$/).filter(p => p.y > head.y), hair = points(/^Hair_/);
    for (const side of [-1, 1]) {
      const out = p => side * (p.x - head.x), widest = Math.max(...skin.map(out)), ear = skin.filter(p => out(p) > widest - .012);
      const top = Math.max(...ear.map(p => p.y)), low = Math.min(...ear.map(p => p.y)), beside = hair.filter(p => out(p) > .03);
      // Seen from the side, from points spread over the upper third of the ear.
      const gaps = ear.filter(p => p.y > top - .35 * (top - low)).map(p => Math.min(...beside.map(q => Math.hypot(q.y - p.y, q.z - p.z)))).sort((a, b) => a - b);
      const typical = gaps[gaps.length >> 1];
      assert.ok(typical < .018, id + ' leaves ' + (1000 * typical).toFixed(0) + ' mm bare round an ear');
    }
    human.dispose();
  }
});

// The dark layer under the cards, or the skin, in a jagged gap down the back
// of the head. The hair starts at the line itself and lies away from it.
for (const file of bases) test('a parting between two ties is a clean line on ' + file, async () => {
  const base = await loadHuman(join(folder, file)), ray = new Raycaster();
  for (const id of ['pigtails', 'twin_braids']) {
    const human = assembleHuman(base, { hair: id }), head = human.socket('head');
    const [crown, cards] = ['parting', 'fine'].map(key => human.lod[0].find(m => m.userData[key]));
    const still = [crown, cards].map(m => Object.assign(new Mesh(m.geometry), { matrixWorld: m.matrixWorld }));
    const line = crown.userData.parting.map(p => head.localToWorld(new Vector3(...p).applyMatrix4(crown.matrix)));
    const middle = groomOf(human).centre.clone().applyMatrix4(headBind(human).invert()).applyMatrix4(human.bones.head.matrixWorld);
    let seen = 0, bare = 0;
    for (let i = 2; i < line.length - 2; i++) for (const step of [0, .5]) for (const across of [-9, -7, -5, -3.5, 3.5, 5, 7, 9]) {
      const p = line[i].clone().lerp(line[i + 1], step).setX(line[i].x + across / 1000), out = p.clone().sub(middle).normalize();
      ray.set(p.addScaledVector(out, .03), out.clone().negate());
      seen++;
      if (ray.intersectObjects(still, false)[0]?.object !== still[1]) bare++;
    }
    assert.ok(bare < .03 * seen, id + ' shows no hair in ' + bare + ' of ' + seen + ' places beside its parting');
  }
});
