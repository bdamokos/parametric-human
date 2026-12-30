import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferGeometry, Color, Float32BufferAttribute, Raycaster, Triangle, Uint16BufferAttribute, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { motionPanels } from '../src/shared/cloth.mjs';
import { easeCollar } from '../src/wardrobe/collar-skin.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { release } from './support/release.mjs';

// On a seated lean the rib presses flat against the shell above
// the gorge. Any unlined patch here shows as teeth of wool in the knit.
test('the peacoat lining covers the rib all the way up the open throat', () => {
  const figure = assembleHuman(syntheticHuman(), { level: 'live', wardrobe: ['henley', 'peacoat'] });
  release(figure);
  const at = name => figure.bones[name].getWorldPosition(new Vector3());
  const sx = at('upperarm_l').x / .18;
  for (const [level, meshes] of figure.lod.entries()) {
    figure.setLOD(level);
    const { mesh, data: { belt, sy, gorge } } = motionPanels(figure).find(p => p.kind === 'lapels' && meshes.includes(p.mesh));
    const shell = meshes.find(m => m.uuid === mesh.userData.coatInsert);
    const { color } = shell.geometry.attributes;
    for (const side of [-1, 1]) {
      const start = new Vector3(side * .046 * sx, belt + sy * (gorge + .048), .5);
      const [hit] = new Raycaster(start, new Vector3(0, 0, -1)).intersectObject(shell, false);
      const { a, b, c } = hit.face;
      // On the coarse cut one triangle can straddle the roll.
      const dye = Triangle.getInterpolatedAttribute(color, a, b, c, hit.barycoord, new Vector3());
      assert.ok(dye.x > dye.z, 'blue wool shows through the knit');
    }
  }
});

// Probe the visible surface. An Oxford under an unbroken coat front can
// have the right dye and pass all the mesh and skin-clearance checks.
test('a tucked Oxford is visible inside the rolled lapels at both detail levels', () => {
  const shirt = { id: 'oxford_shirt', color: '#349e72' };
  const jacket = { id: 'blazer', color: '#713345' };
  const figure = assembleHuman(syntheticHuman(), { level: 'crowd', wardrobe: [jacket, shirt] });
  release(figure);
  const waist = figure.bones.spine_01.getWorldPosition(new Vector3());
  const neck = figure.bones.neck_01.getWorldPosition(new Vector3());
  const ink = new Color(shirt.color);
  for (const [level, meshes] of figure.lod.entries()) {
    figure.setLOD(level);
    function probe(x, height, objects) {
      const start = waist.clone().lerp(neck, height).add(new Vector3(x, 0, .4));
      const ray = new Raycaster(start, new Vector3(0, 0, -1));
      const hits = ray.intersectObjects(objects, false);
      assert.ok(hits.length, 'empty front at ' + [level, x, height]);
      return hits;
    }
    const garments = meshes.filter(m => m.material.name.startsWith('Garment_'));
    function sample(x, height) {
      const hits = probe(x, height, garments);
      const { object, face } = hits[0];
      return { dye: new Color().fromBufferAttribute(object.geometry.attributes.color, face.a), hits };
    }
    // Both halves of the stand should frame a genuine opening. A dark
    // triangle on a closed front would still occlude the wearer's neck.
    const neckHit = probe(0, 1, meshes)[0];
    assert.equal(neckHit.object.material.name, 'Human_skin', 'closed shirt band');
    for (const sign of [-1, 1]) {
      const band = sample(.042 * sign, 1);
      assert.ok(band.dye.g > band.dye.r && band.hits[0].distance < neckHit.distance + .03, 'missing collar');
      // The spread point is tucked under the wool. Both sides of
      // the folded Oxford should remain under the jacket collar.
      const point = sample(.074 * sign, .917);
      const [wool, top, underside] = point.hits;
      assert.ok(point.dye.r > point.dye.g && top && underside && top.object !== wool.object &&
        underside.object === top.object && top.object.userData.shirtPart === 'fall', 'missing tucked collar point');
      assert.ok(underside.distance - top.distance > .001, 'collar has no thickness');
      assert.ok(top.distance - wool.distance < .016, 'collar falls away from the jacket');
      const gorge = sample(.060 * sign, .81);
      assert.ok(gorge.dye.r > gorge.dye.g, 'shirt point hangs below the gorge');
      const bib = sample(.018 * sign, .73);
      for (const channel of ['r', 'g', 'b']) assert.ok(Math.abs(bib.dye[channel] - ink[channel]) < .03);
      const leaf = sample(.065 * sign, .73);
      assert.ok(leaf.dye.r > leaf.dye.g, 'shirt extends over the lapel');
      assert.ok(leaf.hits.some(hit => hit.distance - leaf.hits[0].distance > .004 &&
        hit.distance - leaf.hits[0].distance < .035), 'lapel lies flat or floats above the chest');
    }
    const centre = sample(0, .58);
    assert.ok(centre.dye.g > centre.dye.r, 'placket lost the shirt dye');
    const below = sample(.024, .17);
    assert.ok(below.dye.r > below.dye.g, 'shirt extends below the fastening');
    // Both pressed turns should be visible to a through-ray, including
    // with an explicitly coloured shirt under a contrasting jacket.
    const square = sample(.106, .565);
    const [front, back] = square.hits;
    assert.ok(square.dye.r > .7 && square.dye.g > .7, 'missing white pocket square');
    assert.ok(back?.object === front.object && back.distance - front.distance > .0006 &&
      back.distance - front.distance < .003, 'missing second turn of the pocket square');
  }
});

// A centred zip or a mirrored row of buttons can both look plausible
// head on. Check the actual cloth layers between the two button stations.
test('blazer foreparts cross in opposite directions and fasten only at the upper horn', () => {
  for (const [family, edge] of [['male', -1], ['female', 1]]) {
    const figure = assembleHuman(syntheticHuman({ family }), { level: 'crowd', wardrobe: ['blazer'] });
    release(figure);
    const waist = figure.bones.spine_01.getWorldPosition(new Vector3());
    for (const [level, meshes] of figure.lod.entries()) {
      figure.setLOD(level);
      const coat = meshes.filter(m => m.material.name === 'Garment_outerwear');
      const overlap = x => {
        const start = waist.clone().add(new Vector3(x, .064, .4));
        const hits = new Raycaster(start, new Vector3(0, 0, -1)).intersectObjects(coat, false);
        assert.ok(hits.length, 'empty coat front');
        return hits.some(hit => hit.object !== hits[0].object && hit.distance - hits[0].distance < .006);
      };
      assert.ok(overlap(edge * .026), 'lap ends too close to the button line');
      assert.ok(!overlap(edge * .039), 'lap extends past the intended edge');
      assert.ok(overlap(-edge * .039), 'overlap on the wrong side');
      const buttons = [];
      // Only count jacket hardware. The Oxford underneath also has
      // pearls at waist height when the fronts are released.
      for (const { mesh, kind } of motionPanels(figure)) {
        if (kind !== 'lapels' || !coat.includes(mesh)) continue;
        const { position, metalness } = mesh.geometry.attributes;
        if (!metalness) continue;
        for (let i = 0; i < position.count; i++) {
          if (!metalness.getX(i)) continue;
          const point = mesh.localToWorld(mesh.getVertexPosition(i, new Vector3()));
          const x = point.x, y = point.y - waist.y;
          if (Math.abs(x) < .06 && y > 0 && y < .13) buttons.push({ x, y });
        }
      }
      for (const top of [false, true]) {
        const row = buttons.filter(p => (p.y > .064) === top);
        if (family === 'female' && !top) {
          assert.equal(row.length, 0, 'extra button on single-button jacket');
          continue;
        }
        assert.ok(row.length, 'missing fastening');
        const centre = key => {
          const coords = row.map(p => p[key]);
          return .5 * (Math.max(...coords) + Math.min(...coords));
        };
        const horn = x => {
          const start = waist.clone().add(new Vector3(x, centre('y'), .4));
          const [hit] = new Raycaster(start, new Vector3(0, 0, -1)).intersectObjects(coat, false);
          return Boolean(hit.object.geometry.attributes.metalness?.getX(hit.face.a));
        };
        assert.equal(horn(.006), top, top ? 'covered top button' : 'lower button done up');
        if (top) assert.ok(Math.abs(centre('x')) < .002, 'fastening off centre');
        else {
          // Cut in two by the edge above it, it would look like half a button.
          for (let d = -.009; d <= .0091; d += .003) assert.ok(!horn(centre('x') + d), 'lower button looks out from under the overlap');
        }
      }
    }
  }
});

// Hiding a central pearl still leaves the shirt closed. Check the
// actual gap between the tabs and the position of the same top button.
test('Oxford collar opens at the neck and draws its pearl back to centre when buttoned', () => {
  for (const layered of [false, true]) for (const buttoned of [false, true]) {
    const shirt = { id: 'oxford_shirt', buttoned };
    const wardrobe = layered ? [shirt, 'blazer'] : [shirt];
    const figure = assembleHuman(syntheticHuman(), { level: 'crowd', wardrobe });
    release(figure);
    const neck = figure.bones.neck_01.getWorldPosition(new Vector3());
    for (const [level, meshes] of figure.lod.entries()) {
      figure.setLOD(level);
      const pearl = [];
      const stand = meshes.find(mesh => mesh.userData.shirtPart === 'stand');
      const { metalness } = stand.geometry.attributes;
      for (let i = 0; i < metalness.count; i++) {
        if (metalness.getX(i)) pearl.push(stand.localToWorld(stand.getVertexPosition(i, new Vector3())));
      }
      assert.ok(pearl.length, 'missing pearl on the stand');
      const centre = pearl.reduce((p, q) => p.add(q), new Vector3()).divideScalar(pearl.length);
      assert.ok(Math.abs(centre.y - neck.y) < .035, 'pearl is outside the throat');
      const offset = Math.abs(centre.x - neck.x);
      assert.ok(buttoned ? offset < .002 : offset > .017, 'pearl did not travel with the underlap');
      const start = new Vector3(neck.x + .003, centre.y, neck.z + .40);
      const [hit] = new Raycaster(start, new Vector3(0, 0, -1)).intersectObjects(meshes, false);
      assert.equal(hit.object.material.name === 'Human_skin', !buttoned, 'opening does not follow the pearl');
    }
  }
});

// A discontinuity in shoulder weights exposes the lining as a ridge
// down the side of a turned collar, even when it clears the skin.
test('the stand and leaf bend smoothly when the head turns', () => {
  const figure = assembleHuman(syntheticHuman(), { level: 'live', wardrobe: ['oxford_shirt'] });
  release(figure);
  for (const [level, meshes] of figure.lod.entries()) {
    figure.setLOD(level);
    figure.setPose({ joints: { head: { yaw: 26, tilt: 5 } } });
    const parts = meshes.filter(m => m.userData.shirtPart);
    assert.deepEqual(parts.map(m => m.userData.shirtPart).sort(), ['fall', 'stand']);
    for (const mesh of parts) {
      const { index, attributes: { position } } = mesh.geometry;
      const bind = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i));
      const motion = bind.map((p, i) => mesh.getVertexPosition(i, new Vector3()).sub(p));
      for (let i = 0; i < index.count; i += 3) for (let k = 0; k < 3; k++) {
        const a = index.getX(i + k), b = index.getX(i + (k + 1) % 3);
        // Allow a 30-degree turn and roundoff on short seam edges.
        assert.ok(motion[a].distanceTo(motion[b]) <= .52 * bind[a].distanceTo(bind[b]) + .00008,
          'discontinuous motion across the ' + mesh.userData.shirtPart);
      }
    }
  }
});

// The nearest coat stitch can swap from the chest to the throat within a few
// millimetres on a real body. Copied as it is, that step crumples the collar in
// any pose but the bind pose, and parts it from the shoulder underneath.
test('a collar crosses an abrupt change of bones in the coat without a step', () => {
  const cloth = lift => {
    const position = [], joints = [], weights = [];
    for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) {
      position.push(.003 * i - .06, lift, .003 * j - .06);
      joints.push(i < 20 ? 0 : 1, 0, 0, 0);
      weights.push(1, 0, 0, 0);
    }
    return new BufferGeometry()
      .setAttribute('position', new Float32BufferAttribute(position, 3))
      .setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4))
      .setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
  };
  const geometry = cloth(0), fall = cloth(.006);
  easeCollar({ geometry, neck: new Vector3(), shoulder: new Vector3(.18, 0, 0) }, { geometry: fall });
  const share = ({ attributes: { skinIndex, skinWeight } }, i) => [0, 1, 2, 3].reduce((sum, k) =>
    sum + (skinIndex.getComponent(i, k) === 1 ? skinWeight.getComponent(i, k) : 0), 0);
  for (let row = 1; row < 40; row++) {
    const i = 40 * row + 20;
    assert.ok(Math.abs(share(fall, i) - share(fall, i - 40)) < .13, 'stitches 3 mm apart follow different bones');
    assert.ok(Math.abs(share(fall, i) - share(geometry, i)) < .02, 'the collar parts from the coat beneath it');
  }
  assert.ok(share(fall, 20) < .01 && share(fall, 1580) > .99, 'the collar lost its anchors');
});
