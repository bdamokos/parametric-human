// Where the hair of a card starts: one hair after the other, at both levels of detail.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { BufferAttribute, BufferGeometry, Mesh, Raycaster, Vector3 } from 'three';
import { assembleHuman, contract, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { edgeOf } from '../src/hair/edge.mjs';
import { coverAt } from '../src/hair/scalp.mjs';
import { cardsOf } from '../src/hair/thin.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];
const crops = ['short', 'textured_crop', 'side_part'];
const strands = (human, level) => human.lod[level].filter(m => /^Hair_.*_cards$/.test(m.material.name) && !m.userData.again);
const mean = values => values.reduce((sum, x) => sum + x, 0) / values.length;

// A straight cut of many roots, a row of which looks like the teeth of a comb.
test('the hairs of a card start one after the other along every hairline', () => {
  const base = syntheticHuman();
  // Shaved hair has no cards.
  for (const id of library.hair.ids().filter(id => id !== 'shaved')) {
    const human = assembleHuman(base, { hair: id });
    for (const level of [0, 1]) {
      let gradual = 0, gone = 0;
      for (const { geometry: { attributes: { uv, rooted } } } of strands(human, level)) {
        assert.ok(rooted, id + ' starts all hairs of a card at once at LOD' + level);
        for (const { start, across, rows } of cardsOf(uv.array)) {
          const missing = Array.from({ length: rows }, (_, row) => rooted.getX(start + row * across));
          // A hair that has started goes on to its tip, unless it is too short for a lock.
          // Mats of the same width follow each other without a break.
          gradual += missing.filter((x, row) => x > .3 && (!row || missing[row - 1] < .05) && Math.min(...missing.slice(row)) < .5 * x).length;
          if (Math.min(...missing) > .97) gone++;
          assert.ok(missing.every(x => x >= 0 && x <= 1), id);
          // From further off nothing is blended, so the light level keeps its cost.
          if (level) assert.ok(missing.every((_, row) => rooted.getZ(start + row * across) === 0), id);
        }
      }
      assert.ok(gradual > 12, id + ' has only ' + gradual + ' cards that fill up from their root at LOD' + level);
      assert.ok(gone < 4 + .1 * gradual, id + ' hides ' + gone + ' cards altogether at LOD' + level);
    }
    human.dispose();
  }
});

// Skin shows through beside the face where the hair hangs away from the hairline.
test('long hair is whole soon after its root', () => {
  const base = syntheticHuman();
  for (const id of ['bob', 'lob', 'wavy_bob', 'long', 'long_layers', 'shoulder_layers']) {
    const human = assembleHuman(base, { hair: id }), a = new Vector3(), b = new Vector3(), other = new Vector3();
    for (const { geometry: { attributes: { uv, rooted, position } }, userData: { temples = [], fine } } of strands(human, 0)) {
      const own = i => temples.some(([from, to]) => i >= from && i < to) || fine && (i >= fine.start && i < fine.end || fine.grown && i >= fine.grown[0] && i < fine.grown[1]);
      for (const { start, across, rows } of cardsOf(uv.array)) {
        if (own(start) || across > 3) continue;
        let way = 0;
        for (let row = 1; row < rows; row++) {
          const i = start + row * across, middle = (v, at) => v.fromBufferAttribute(position, at).add(other.fromBufferAttribute(position, at + across - 1)).multiplyScalar(.5);
          way += 1000 * middle(a, i).distanceTo(middle(b, i - across));
          if (way > 25) assert.ok(rooted.getX(i) < .02, id + ' lacks ' + rooted.getX(i).toFixed(2) + ' of a lock ' + way.toFixed(0) + ' mm from its root');
        }
      }
    }
    human.dispose();
  }
});

// On a card this short the atlas shows six turns of a curl as a dense pom-pom.
test('the hairline of long curls has no crowded short cards', () => {
  const base = syntheticHuman();
  for (const id of ['curly_bob', 'long_curls']) {
    const human = assembleHuman(base, { hair: id }), a = new Vector3(), b = new Vector3();
    for (const { geometry: { attributes: { uv, position } }, userData: { fine } } of strands(human, 0)) {
      if (!fine) continue;
      const short = cardsOf(uv.array).filter(({ start, across, rows, lane }) => {
        if (start >= fine.start && start < fine.end || fine.grown && start >= fine.grown[0] && start < fine.grown[1] || across > 3) return false;
        let way = 0;
        for (let i = start + across; i < start + rows * across; i += across) way += 1000 * a.fromBufferAttribute(position, i).distanceTo(b.fromBufferAttribute(position, i - across));
        return way < 24 && rows > 2;
      });
      assert.ok(short.length < 40, id + ' has ' + short.length + ' cards shorter than one curl');
    }
    human.dispose();
  }
});

// Pressing, ageing and thinning rebuild the index of a groom that is on already.
test('the blended edge keeps to the triangles that its groom draws', () => {
  const groom = new BufferGeometry().setIndex([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  groom.setAttribute('position', new BufferAttribute(new Float32Array(27), 3));
  groom.setAttribute('rooted', new BufferAttribute(Float32Array.from({ length: 27 }, (_, i) => i % 3 === 2 && i < 18 ? .5 : 0), 3));
  const edge = edgeOf(g => g), drawn = () => Array.from(edge(groom).index.array);
  assert.deepEqual(drawn(), [0, 1, 2, 3, 4, 5]);
  groom.setIndex([3, 4, 5, 6, 7, 8]);
  assert.deepEqual(drawn(), [3, 4, 5]);
  groom.index.array.set([0, 1, 2]);
  groom.index.needsUpdate = true;
  assert.deepEqual(drawn(), [0, 1, 2]);
  assert.equal(edge(groom).attributes.position, groom.attributes.position);
});

// Seen from 5 m a crop turned into a smooth cap with an edge across the temple, much
// brighter than the strands that it stands for.
for (const file of bases) test('a crop keeps its texture and its tone from further off on ' + file, async () => {
  const base = await loadHuman(join(folder, file)), ray = new Raycaster();
  for (const id of crops) {
    const human = assembleHuman(base, { hair: id, level: 'live' }), { centre } = human.lod[0].find(m => m.userData.groom).userData.groom;
    human.root.updateMatrixWorld(true);
    const { skeleton, bones } = human, bind = skeleton.boneInverses[skeleton.bones.indexOf(bones.head)].clone().invert();
    const middle = centre.clone().applyMatrix4(bind.invert()).applyMatrix4(bones.head.matrixWorld);
    const backing = human.lod[1].filter(m => m.material.name.startsWith('Hair_') && !m.geometry.attributes.uv);
    const skin = human.lod[1].find(m => m.material.name === contract.asset.materials.skin);
    let bare = 0, seen = 0;
    for (const side of [-1, 1]) for (let angle = 1; angle <= 1.9; angle += .1) for (let up = .1; up <= .35; up += .05) {
      const out = new Vector3(side * Math.sin(angle), up, Math.cos(angle)).normalize();
      ray.set(middle.clone().addScaledVector(out, .3), out.clone().negate());
      const hits = ray.intersectObjects([skin, ...backing], false);
      seen++;
      if (hits[0] && hits[0].object !== skin) bare++;
    }
    assert.ok(bare < .1 * seen, id + ' has a smooth plate over ' + bare + ' of ' + seen + ' places at the sides');
    const open = level => mean(strands(human, level).flatMap(({ geometry: { attributes: { strand } } }) => Array.from({ length: strand.count }, (_, i) => strand.getW(i))));
    assert.ok(open(1) < 1.15 * open(0), id + ' lets ' + (open(1) / open(0)).toFixed(2) + ' times as much light in');
    human.dispose();
  }
});

// A wide bare strip round the ear, or hair painted on the ear itself.
for (const file of bases) test('shaved hair and hair pulled back grow a few millimetres from the ear on ' + file, async () => {
  const base = await loadHuman(join(folder, file));
  for (const hair of [{ id: 'bun' }, { id: 'low_ponytail' }, { id: 'shaved', length: 3 }]) {
    const human = assembleHuman(base, { hair, level: 'live' }), { id } = hair, { skeleton, bones } = human;
    const skin = human.lod[0].find(m => m.material.name === contract.asset.materials.skin), roots = human.lod[0].find(m => m.material.userData.follicles);
    const head = new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(bones.head)].clone().invert());
    const over = [], on = [], p = new Vector3();
    for (const side of [-1, 1]) {
      // The upper rim of an ear reaches out furthest from the head.
      const flank = [], { position } = skin.geometry.attributes;
      for (let i = 0; i < position.count; i++) {
        p.fromBufferAttribute(position, i).sub(head);
        if (p.x * side > 0 && p.y > -.02 && p.y < .1) flank.push([p.x * side, p.y, p.z]);
      }
      const out = Math.max(...flank.map(([x]) => x)), rim = flank.filter(([x]) => x > out - .008), top = Math.max(...rim.map(([, y]) => y));
      const middle = mean(rim.filter(([, y]) => y > top - .006).map(([, , z]) => z));
      const { index, attributes } = roots.geometry;
      for (let k = 0; k < index.count; k += 3) {
        const face = [0, 1, 2].map(i => index.getX(k + i)), centre = new Vector3();
        for (const i of face) centre.add(p.fromBufferAttribute(attributes.position, i).sub(head).divideScalar(3));
        if (centre.x * side < 0 || Math.abs(centre.z - middle) > .008) continue;
        const cover = coverAt(roots, ...face, 1 / 3, 1 / 3, 1 / 3);
        if (centre.y > top + .003 && centre.y < top + .009) over.push(cover);
        if (centre.y < top + .001 && centre.x * side > out - .008) on.push(cover);
      }
    }
    assert.ok(mean(over) > .3, id + ' leaves the skin over the ear bare: ' + mean(over).toFixed(2));
    assert.ok(Math.max(0, ...on) < .25, id + ' grows on the ear: ' + Math.max(...on).toFixed(2));
    human.dispose();
  }
});
