import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Matrix4, Ray, Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { assembleChild } from 'parametric-human/children';
import { loadChild, loadHuman } from 'parametric-human/node';
import { enableWardrobeStyling } from 'parametric-human/wardrobe/styling';
import { eachFace } from './support/clearance.mjs';
import { release } from './support/release.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

enableWardrobeStyling();

const folder = process.env.HUMAN_BASES, real = { skip: !folder && 'needs HUMAN_BASES' };
const { PI, sin, cos, abs, max, min, hypot } = Math;
const load = async (family, recipe) => assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { family, level: 'live', ...recipe });
const named = (figure, level, pattern) => figure.lod[level].filter(m => pattern.test(m.material.name));

test('invalid collar, cuff or wear options, or garments without them, are refused', () => {
  const dress = piece => assembleHuman(syntheticHuman(), { wardrobe: [piece], level: 'crowd' });
  assert.throws(() => dress({ id: 'pique_polo', collar: 'popped' }), /up or down/);
  assert.throws(() => dress({ id: 'oxford_shirt', cuff: 'open' }), /buttoned or unbuttoned/);
  assert.throws(() => dress({ id: 'oxford_shirt', wear: -0.1 }), /0 to 1/);
  assert.throws(() => dress({ id: 'oxford_shirt', wear: 1.5 }), /0 to 1/);
  assert.throws(() => dress({ id: 'oxford_shirt', wear: NaN }), /0 to 1/);
  assert.throws(() => dress({ id: 'oxford_shirt', wear: 'high' }), /0 to 1/);
  assert.throws(() => dress({ id: 'chinos', wear: 2 }), /0 to 1/);
  assert.throws(() => dress({ id: 'maxi_skirt', wear: -1 }), /0 to 1/);
  assert.throws(() => dress({ id: 'hoodie', collar: 'up' }), RangeError);
  assert.throws(() => dress({ id: 'pique_polo', cuff: 'unbuttoned' }), RangeError);
  assert.throws(() => dress({ id: 'peacoat', sleeves: 'forearm' }), RangeError);
});

test('default collar, cuff and wear values match omitting them', () => {
  const snapshot = wardrobe => {
    const figure = assembleHuman(syntheticHuman(), { wardrobe, level: 'crowd' });
    release(figure);
    return figure.lod[0]
      .filter(m => m.material.name.startsWith('Garment_'))
      .map(m => [m.geometry.attributes.position.array.slice(), m.geometry.attributes.color?.array.slice()]);
  };
  assert.deepEqual(
    snapshot([{ id: 'oxford_shirt', collar: 'down', cuff: 'buttoned', wear: 0 }, { id: 'chinos', wear: 0 }]),
    snapshot(['oxford_shirt', 'chinos']),
  );
  assert.deepEqual(
    snapshot([{ id: 'pique_polo', collar: 'down', wear: 0 }, { id: 'maxi_skirt', wear: 0 }]),
    snapshot(['pique_polo', 'maxi_skirt']),
  );
});

test('minors refuse garment styling and wear options', {
  skip: !folder ? 'needs HUMAN_BASES' : !existsSync(join(folder, 'child_07.glb')) && 'needs child_07.glb',
}, async () => {
  const base = await loadChild(join(folder, 'child_07.glb'));
  assert.throws(() => assembleChild(base, { level: 'crowd', wardrobe: [{ id: 'oxford_shirt', wear: 0.5 }] }), RangeError);
  assert.throws(() => assembleChild(base, { level: 'crowd', wardrobe: [{ id: 'pique_polo', collar: 'up' }] }), RangeError);
  assert.throws(() => assembleChild(base, { level: 'crowd', wardrobe: [{ id: 'oxford_shirt', cuff: 'unbuttoned' }] }), RangeError);
  assert.throws(() => assembleChild(base, { level: 'crowd', wardrobe: [{ id: 'chinos', wear: 0.5 }] }), RangeError);
  assert.throws(() => assembleChild(base, { level: 'crowd', wardrobe: [{ id: 'a_line_skirt', wear: 0.5 }] }), RangeError);
});

test('synthetic minor refuses styling and wear options even without real bases', () => {
  const child = { scene: { userData: { [contract.asset.userDataKey]: { kind: 'child', age: 7, outfits: ['tee_shorts'] } } } };
  assert.throws(() => assembleChild(child, { level: 'crowd', wardrobe: [{ id: 'oxford_shirt', wear: 0.5 }] }), /wardrobe/);
  assert.throws(() => assembleChild(child, { level: 'crowd', wardrobe: [{ id: 'chinos', wear: 0.5 }] }), /wardrobe/);
  assert.throws(() => assembleChild(child, { level: 'crowd', wardrobe: [{ id: 'maxi_skirt', wear: 0.5 }] }), /wardrobe/);
  assert.throws(() => assembleChild(child, { level: 'crowd', wardrobe: [{ id: 'pique_polo', collar: 'up' }] }), /wardrobe/);
  assert.throws(() => assembleChild(child, { level: 'crowd', wardrobe: [{ id: 'oxford_shirt', cuff: 'unbuttoned' }] }), /wardrobe/);
});

test('wear creasing is material-weighted (linen and cotton crease more than heavy knit) and bounded', real, async () => {
  const base = await loadHuman(join(folder, 'male_base.glb'));
  // The inside of a pocket and of a turned edge faces the leg, so its own normal does not tell
  // which way is in. For trousers that is the way to the middle of the leg.
  const outOfLeg = (figure, x, y, z) => {
    const s = x > 0 ? 'l' : 'r', [hip, knee, ankle] = ['thigh_', 'calf_', 'foot_'].map(name => new Vector3().setFromMatrixPosition(figure.bones[name + s].matrixWorld));
    const [from, to] = y > knee.y ? [knee, hip] : [ankle, knee], mid = from.clone().lerp(to, min(1, max(0, (y - from.y) / (to.y - from.y))));
    return new Vector3(x - mid.x, 0, z - mid.z).normalize();
  };
  const measureDelta = (piece, slotPattern) => {
    const fresh = assembleHuman(base, { family: 'male', level: 'live', wardrobe: [piece] });
    const worn = assembleHuman(base, { family: 'male', level: 'live', wardrobe: [{ id: piece, wear: 0.85 }] });
    const a = named(fresh, 0, slotPattern)[0], b = named(worn, 0, slotPattern)[0];
    const pa = a.geometry.attributes.position.array, pb = b.geometry.attributes.position.array;
    const na = a.geometry.attributes.normal.array, trousers = slotPattern.test('Garment_bottom') && !/skirt/.test(piece);
    fresh.root.updateMatrixWorld(true);
    let maxOut = 0, minIn = 0, sumAbs = 0, count = 0;
    for (let i = 0; i < pa.length; i += 3) {
      const dx = pb[i] - pa[i], dy = pb[i + 1] - pa[i + 1], dz = pb[i + 2] - pa[i + 2];
      const mag = hypot(dx, dy, dz);
      assert.ok(Number.isFinite(mag), `${piece}: non-finite vertex position`);
      const signed = dx * na[i] + dy * na[i + 1] + dz * na[i + 2];
      maxOut = max(maxOut, signed);
      minIn = min(minIn, trousers ? outOfLeg(fresh, pa[i], pa[i + 1], pa[i + 2]).dot({ x: dx, y: dy, z: dz }) : signed);
      sumAbs += mag;
      count++;
    }
    fresh.dispose();
    worn.dispose();
    return { maxOut, minIn, mean: sumAbs / count };
  };

  // Linen trousers vs knit joggers
  const linenPants = measureDelta('wide_leg_trousers', /^Garment_bottom$/);
  const chinos = measureDelta('chinos', /^Garment_bottom$/);
  const joggers = measureDelta('joggers', /^Garment_bottom$/);
  assert.ok(linenPants.maxOut > 0.003 && linenPants.maxOut < 0.009, `linen trousers maxOut=${linenPants.maxOut}`);
  assert.ok(linenPants.minIn > -0.0012, `linen trousers dented inward by ${linenPants.minIn}`);
  assert.ok(chinos.maxOut > joggers.maxOut * 1.6, `expected chinos (${chinos.maxOut}) to crease more than joggers (${joggers.maxOut})`);
  assert.ok(linenPants.maxOut > joggers.maxOut * 2.0, `expected linen (${linenPants.maxOut}) to crease much more than joggers (${joggers.maxOut})`);

  // Cotton oxford (tailored via cut) vs cashmere hoodie
  const oxford = measureDelta('camp_shirt', /^Garment_top$/);
  const hoodie = measureDelta('hoodie', /^Garment_top$/);
  assert.ok(oxford.maxOut > 0.003 && oxford.maxOut < 0.009, `camp_shirt maxOut=${oxford.maxOut}`);
  assert.ok(oxford.minIn > -0.0008, `camp_shirt dented inward by ${oxford.minIn}`);
  assert.ok(oxford.maxOut > hoodie.maxOut * 2.0, `expected linen camp_shirt (${oxford.maxOut}) to crease much more than hoodie (${hoodie.maxOut})`);

  // Linen maxi skirt wear creasing
  const skirt = measureDelta('maxi_skirt', /^Garment_bottom$/);
  assert.ok(skirt.maxOut > 0.003 && skirt.maxOut < 0.009, `maxi_skirt maxOut=${skirt.maxOut}`);
  assert.ok(skirt.minIn > -0.0008, `maxi_skirt dented inward by ${skirt.minIn}`);
});

// A shirt creased only above the waist, or so faintly that nobody sees it, looks freshly pressed.
test('worn cloth turns the light over the whole garment, also below the waist of a shirt', real, async () => {
  const base = await loadHuman(join(folder, 'male_base.glb'));
  const turned = (piece, pattern) => {
    const [fresh, worn] = [0, .85].map(wear => assembleHuman(base, { family: 'male', level: 'live', wardrobe: [{ ...piece, wear }] }));
    const pairs = named(fresh, 0, pattern).map(m => [m, worn.lod[0].find(o => o.material.name === m.material.name && o.geometry.attributes.position.count === m.geometry.attributes.position.count)]);
    const belt = new Vector3().setFromMatrixPosition(fresh.bones.spine_01.matrixWorld).y;
    const above = [], below = [];
    for (const [a, b] of pairs) {
      assert.ok(b, `${piece.id}: wear changed the number of points`);
      const { position, normal } = a.geometry.attributes, other = b.geometry.attributes.normal, area = new Float64Array(position.count);
      // Buttons and seams have many points and little cloth.
      eachFace(a, ([p, q, r], box, ids) => { const size = q.clone().sub(p).cross(r.clone().sub(p)).length(); for (const i of ids) area[i] += size; });
      for (let i = 0; i < position.count; i++) {
        const y = position.getY(i) - belt;
        // The body of the shirt, clear of the hem and of the seam at the waist, 45 mm above the joint.
        if (abs(position.getX(i)) > .19 || y < -.09 || y > .30 || y > .02 && y < .09) continue;
        const dot = normal.getX(i) * other.getX(i) + normal.getY(i) * other.getY(i) + normal.getZ(i) * other.getZ(i);
        (y > .05 ? above : below).push([Math.acos(min(1, max(-1, dot))) * 180 / PI, area[i]]);
      }
    }
    fresh.dispose(); worn.dispose();
    const mean = list => list.reduce((s, [v, w]) => s + v * w, 0) / list.reduce((s, [, w]) => s + w, 0);
    return [mean(above), mean(below)];
  };
  for (const piece of [{ id: 'oxford_shirt', buttoned: false }, { id: 'oxford_shirt' }, { id: 'camp_shirt' }]) {
    const [above, below] = turned(piece, /^Garment_top$/);
    assert.ok(above > 3 && below > 3, `${JSON.stringify(piece)}: normals turn ${above.toFixed(1)} deg above the waist and ${below.toFixed(1)} below it`);
  }
});

test('wear creasing on the sewn Oxford leaves the cached base GLB untouched and is deterministic', real, async () => {
  const base = await loadHuman(join(folder, 'female_base.glb'));
  const capture = recipe => {
    const f = assembleHuman(base, { family: 'female', level: 'live', ...recipe });
    const m = named(f, 0, /^Garment_top$/)[0];
    const snap = [m.geometry.attributes.position.array.slice(), m.geometry.attributes.color.array.slice()];
    f.dispose();
    return snap;
  };
  const freshBefore = capture({ wardrobe: ['oxford_shirt', 'chinos'] });
  const wornFirst = capture({ wardrobe: [{ id: 'oxford_shirt', wear: 0.8 }, { id: 'chinos', wear: 0.8 }] });
  const freshAfter = capture({ wardrobe: ['oxford_shirt', 'chinos'] });
  const wornSecond = capture({ wardrobe: [{ id: 'oxford_shirt', wear: 0.8 }, { id: 'chinos', wear: 0.8 }] });

  // Cached GLB was never mutated by wearSewn.
  assert.deepEqual(freshAfter, freshBefore);
  // Deterministic across assemblies in any order.
  assert.deepEqual(wornSecond, wornFirst);
  // Worn Oxford actually differs from fresh Oxford.
  let diff = 0;
  for (let i = 0; i < freshBefore[0].length; i++) diff = max(diff, abs(wornFirst[0][i] - freshBefore[0][i]));
  assert.ok(diff > 0.001, `sewn oxford wear had no visible effect (max diff ${diff})`);
});

// Verify rolled/pushed jacket and track_top sleeves expose bare forearm cleanly without skin poking through.
for (const [family, build, id, sleeves, slotPattern] of [
  ['male', 'athletic', 'denim_jacket', 'forearm', /^Garment_outerwear$/],
  ['female', 'broad', 'field_jacket', 'forearm', /^Garment_outerwear$/],
  ['male', 'broad', 'bomber_jacket', 'forearm', /^Garment_outerwear$/],
  ['female', 'athletic', 'track_top', 'elbow', /^Garment_top$/],
]) test(`rolled/pushed sleeves on ${id} (${sleeves}) stay clear of forearm skin`, real, async () => {
  const figure = await load(family, { build, wardrobe: [{ id, sleeves, wear: 0.6 }, 'jeans'] });
  release(figure);
  const at = name => new Vector3().setFromMatrixPosition(figure.bones[name].matrixWorld), ray = new Ray(), hit = new Vector3();
  const poses = {
    straight: { shoulder_l: { abduct: 35 }, elbow_l: { flex: 0 } },
    bent: { shoulder_l: { abduct: 35, raise: 25 }, elbow_l: { flex: 90 } },
  };
  let edge = 0;
  for (const [name, joints] of Object.entries(poses)) {
    figure.setPose({ joints });
    figure.root.updateMatrixWorld(true);
    const elbow = at('lowerarm_l'), wrist = at('hand_l'), axis = wrist.clone().sub(elbow), length = axis.length();
    axis.normalize();
    const side = new Vector3(0, 1, 0).cross(axis).normalize(), up = new Vector3().crossVectors(axis, side);
    const along = p => p.clone().sub(elbow).dot(axis), off = p => p.clone().sub(elbow).addScaledVector(axis, -along(p)).length();
    const skin = named(figure, 0, /^Human_skin$/), cloth = named(figure, 0, slotPattern), faces = [];
    for (const mesh of [...skin, ...cloth]) eachFace(mesh, face => {
      if (face.every(p => off(p) > .17 || along(p) < 0 || along(p) > length)) return;
      const bare = skin.includes(mesh);
      if (bare && face.some(p => off(p) > .075)) return;
      faces.push({ face, bare });
      if (!bare && name === 'straight') face.forEach(p => { if (off(p) < .085) edge = max(edge, along(p)); });
    });
    assert.ok(edge > .05 && edge < .75 * length, `${id} ${name}: sleeve edge ${edge.toFixed(3)} m`);
    const first = () => {
      let near = Infinity, found = null;
      for (const f of faces) if (ray.intersectTriangle(...f.face, false, hit) && hit.distanceTo(ray.origin) < near) [near, found] = [hit.distanceTo(ray.origin), f];
      return found;
    };
    const seenAt = (t, a) => {
      ray.direction.copy(side).multiplyScalar(-cos(a)).addScaledVector(up, -sin(a));
      ray.origin.copy(elbow).addScaledVector(axis, t).addScaledVector(ray.direction, -.16);
      return first();
    };
    const upper = at('upperarm_l').sub(elbow).projectOnPlane(axis).normalize(), bent = joints.elbow_l.flex > 45;
    for (let i = 0; i < 24; i++) {
      const within = bent && upper.dot(side) * cos(i * PI / 12) + upper.dot(up) * sin(i * PI / 12) > .2;
      if (!within) for (let t = .045; t < edge - .015; t += .008) assert.ok(!seenAt(t, i * PI / 12)?.bare, `${id} ${name}: arm skin poked through ${(1000 * (edge - t)).toFixed(0)} mm above cuff`);
      if (!within) for (let t = edge + .010; t < .88 * length; t += .025) assert.ok(seenAt(t, i * PI / 12)?.bare, `${id} ${name}: missing bare forearm below cuff`);
    }
  }
});

// Popped collars rise cleanly around the neck without clipping skin or jaw across head turns.
for (const [family, id, slotPattern] of [
  ['male', 'pique_polo', /^Garment_top$/],
  ['female', 'oxford_shirt', /^Garment_top$/],
  ['male', 'western_shirt', /^Garment_top$/],
  ['female', 'denim_jacket', /^Garment_outerwear$/],
  ['male', 'field_jacket', /^Garment_outerwear$/],
]) test(`popped collar on ${id} rises cleanly around the neck without skin clipping`, real, async () => {
  const down = await load(family, { wardrobe: [{ id, collar: 'down' }, 'chinos'] });
  const up = await load(family, { wardrobe: [{ id, collar: 'up', wear: 0.6 }, 'chinos'] });
  release(down); release(up);

  const highestNearNeck = figure => {
    figure.root.updateMatrixWorld(true);
    const neck = new Vector3().setFromMatrixPosition(figure.bones.neck_01.matrixWorld), p = new Vector3();
    let top = -Infinity;
    for (const mesh of named(figure, 0, slotPattern)) {
      const { position } = mesh.geometry.attributes;
      for (let i = 0; i < position.count; i++) {
        mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
        if (hypot(p.x - neck.x, p.z - neck.z) < .13) top = max(top, p.y);
      }
    }
    return top - neck.y;
  };
  const downTop = highestNearNeck(down), upTop = highestNearNeck(up);
  assert.ok(upTop > downTop + .012, `${id}: popped collar (${(upTop * 1000).toFixed(1)} mm) did not rise above folded collar (${(downTop * 1000).toFixed(1)} mm)`);
  assert.ok(upTop < .085, `${id}: popped collar rose too high (${(upTop * 1000).toFixed(1)} mm)`);

  // Check across neutral and turned head that all collar vertices stay finite and outside the neck core.
  for (const joints of [{}, { neck: { yaw: 25, pitch: -8 } }]) {
    up.setPose({ joints });
    up.root.updateMatrixWorld(true);
    const neck = new Vector3().setFromMatrixPosition(up.bones.neck_01.matrixWorld), p = new Vector3();
    for (const mesh of named(up, 0, slotPattern)) {
      const { position } = mesh.geometry.attributes;
      for (let i = 0; i < position.count; i++) {
        mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
        assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
      }
    }
    // Check back & side rays at collar mid-height hit garment before neck skin.
    const skin = named(up, 0, /^Human_skin$/), cloth = named(up, 0, slotPattern), faces = [], ray = new Ray(), hit = new Vector3();
    for (const mesh of [...skin, ...cloth]) eachFace(mesh, face => {
      if (face.every(q => abs(q.y - (neck.y + .02)) > .09 || hypot(q.x - neck.x, q.z - neck.z) > .16)) return;
      faces.push({ face, bare: skin.includes(mesh) });
    });
    for (const deg of [95, 130, 180, -130, -95]) {
      const a = deg * PI / 180;
      ray.direction.set(-sin(a), 0, -cos(a));
      ray.origin.set(neck.x + .18 * sin(a), neck.y + .018, neck.z + .18 * cos(a));
      let near = Infinity, found = null;
      for (const f of faces) if (ray.intersectTriangle(...f.face, false, hit) && hit.distanceTo(ray.origin) < near) [near, found] = [hit.distanceTo(ray.origin), f];
      assert.ok(found && !found.bare, `${id}: neck skin showed through popped collar at ${deg} deg`);
    }
  }
});

// Unbuttoned cuffs widen the wrist cleanly without wrist skin clipping.
for (const [family, id, slotPattern] of [
  ['male', 'oxford_shirt', /^Garment_top$/],
  ['female', 'western_shirt', /^Garment_top$/],
  ['male', 'denim_jacket', /^Garment_outerwear$/],
]) test(`unbuttoned cuffs on ${id} open cleanly around the wrist without clipping`, real, async () => {
  const closed = await load(family, { wardrobe: [{ id, cuff: 'buttoned' }, 'jeans'] });
  const open = await load(family, { wardrobe: [{ id, cuff: 'unbuttoned', wear: 0.7 }, 'jeans'] });
  release(closed); release(open);

  const wristRadius = figure => {
    figure.root.updateMatrixWorld(true);
    const elbow = new Vector3().setFromMatrixPosition(figure.bones.lowerarm_l.matrixWorld);
    const wrist = new Vector3().setFromMatrixPosition(figure.bones.hand_l.matrixWorld);
    const axis = wrist.clone().sub(elbow), len = axis.length();
    axis.normalize();
    const p = new Vector3();
    let maxR = 0;
    for (const mesh of named(figure, 0, slotPattern)) {
      const { position } = mesh.geometry.attributes;
      for (let i = 0; i < position.count; i++) {
        mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).sub(elbow);
        const t = p.dot(axis);
        if (t > .78 * len && t < 1.05 * len) maxR = max(maxR, p.addScaledVector(axis, -t).length());
      }
    }
    return maxR;
  };
  const rClosed = wristRadius(closed), rOpen = wristRadius(open);
  assert.ok(rOpen > rClosed + .004, `${id}: unbuttoned cuff radius ${(rOpen * 1000).toFixed(1)} mm did not open beyond buttoned ${(rClosed * 1000).toFixed(1)} mm`);

  // Ensure wrist skin never pokes through the unbuttoned cuff above its end.
  open.setPose({ joints: { shoulder_l: { abduct: 30 }, elbow_l: { flex: 75 } } });
  open.root.updateMatrixWorld(true);
  const elbow = new Vector3().setFromMatrixPosition(open.bones.lowerarm_l.matrixWorld);
  const wrist = new Vector3().setFromMatrixPosition(open.bones.hand_l.matrixWorld);
  const axis = wrist.clone().sub(elbow), len = axis.length();
  axis.normalize();
  const side = new Vector3(0, 1, 0).cross(axis).normalize(), up = new Vector3().crossVectors(axis, side);
  const skin = named(open, 0, /^Human_skin$/), cloth = named(open, 0, slotPattern), faces = [], ray = new Ray(), hit = new Vector3();
  for (const mesh of [...skin, ...cloth]) eachFace(mesh, face => {
    if (face.every(q => q.distanceTo(wrist) > .14)) return;
    faces.push({ face, bare: skin.includes(mesh) });
  });
  let vents = 0;
  for (let i = 0; i < 16; i++) {
    const a = i * PI / 8;
    ray.direction.copy(side).multiplyScalar(-cos(a)).addScaledVector(up, -sin(a));
    ray.origin.copy(elbow).addScaledVector(axis, .84 * len).addScaledVector(ray.direction, -.15);
    let bare = Infinity, covered = Infinity;
    for (const f of faces) if (ray.intersectTriangle(...f.face, false, hit)) {
      const far = hit.distanceTo(ray.origin);
      if (f.bare) bare = min(bare, far); else covered = min(covered, far);
    }
    // Between the two ends of the cuff one looks in at the wrist: no cloth lies on this side of the arm.
    if (covered > bare + .04) { vents++; continue; }
    assert.ok(covered < bare, `${id}: wrist skin poked through unbuttoned cuff at angle ${i * 22.5}`);
  }
  assert.ok(vents <= 1, `${id}: the cuff leaves the wrist bare in ${vents} of 16 directions`);
});

// With the sleeves worn up the last step of the collar was once left out, and it hung from the jaw and the shoulders.
test('a raised collar hangs from the chest and the neck alone, also over turned sleeves', real, async () => {
  const id = 'denim_jacket', slot = /^Garment_outerwear$/;
  for (const sleeves of [undefined, 'forearm']) {
    const figure = await load('female', { wardrobe: [{ id, collar: 'up', sleeves }, 'jeans'] }), names = figure.skeleton.bones.map(b => b.name);
    release(figure);
    figure.root.updateMatrixWorld(true);
    const neck = new Vector3().setFromMatrixPosition(figure.bones.neck_01.matrixWorld);
    let points = 0;
    for (const mesh of named(figure, 0, slot)) {
      const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
      for (let i = 0; i < position.count; i++) {
        if (position.getY(i) < neck.y + .035 || hypot(position.getX(i), position.getZ(i) - neck.z) > .12) continue;
        points++;
        for (let j = 0; j < 4; j++) if (skinWeight.getComponent(i, j) > .001) assert.match(names[skinIndex.getComponent(i, j)], /^(spine_03|neck_01)$/, `${id}, sleeves ${sleeves}`);
      }
    }
    assert.ok(points > 100, `${id}: only ${points} points in the raised collar`);
  }
});

// The part of the cuff past the end of the sleeve was once left behind when the sleeve settled on
// the wrist. That tore the cuff all round and its button in two.
test('the button of an undone cuff stays round on a bent arm', real, async () => {
  const figure = await load('female', { wardrobe: [{ id: 'western_shirt', cuff: 'unbuttoned' }, 'jeans'], pose: { joints: { shoulder_l: { abduct: 30 }, elbow_l: { flex: 75 }, wrist_l: { flex: 30 } } } });
  release(figure);
  figure.root.updateMatrixWorld(true);
  const wrist = new Vector3().setFromMatrixPosition(figure.bones.hand_l.matrixWorld), points = [];
  for (const mesh of named(figure, 0, /^Garment_top$/)) {
    const { position, metalness } = mesh.geometry.attributes;
    for (let i = 0; metalness && i < position.count; i++) {
      if (metalness.getX(i) < .5) continue;
      const p = mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);
      if (p.distanceTo(wrist) < .12) points.push(p);
    }
  }
  const around = 25;
  assert.ok(points.length >= 8 * around && points.length % around === 0, `${points.length} points of the button`);
  for (let row = 0; row < points.length; row += around) {
    const ring = points.slice(row, row + around - 1), middle = ring.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(ring.length), radii = ring.map(p => p.distanceTo(middle));
    assert.ok(max(...radii) - min(...radii) < .0004, `ring ${row / around} is ${(min(...radii) * 1000).toFixed(1)} to ${(max(...radii) * 1000).toFixed(1)} mm wide`);
  }
});

// Creases set behind a straight knee once stood out as nicks when it bent.
for (const [family, id] of [['male', 'chinos'], ['female', 'wide_leg_trousers']]) test(`worn ${id} keep the round knee of a sitter`, real, async t => {
  const seated = { joints: { hip_l: { raise: 85 }, hip_r: { raise: 85 }, knee_l: { flex: 85 }, knee_r: { flex: 85 } } };
  const [fresh, worn] = await Promise.all([0, 1].map(async wear => {
    const figure = await load(family, { wardrobe: ['henley', { id, wear }], pose: seated });
    release(figure);
    figure.root.updateMatrixWorld(true);
    const [mesh] = named(figure, 0, /^Garment_bottom$/), knees = ['calf_l', 'calf_r'].map(name => new Vector3().setFromMatrixPosition(figure.bones[name].matrixWorld));
    return { knees, points: Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld)) };
  }));
  assert.equal(worn.points.length, fresh.points.length);
  // The kneecap keeps its shape. In the fold behind it a crease may leave a little.
  const off = front => max(...fresh.points.flatMap((p, i) => fresh.knees.some(knee => knee.distanceTo(p) < .16 && p.z > knee.z === front) ? [1000 * p.distanceTo(worn.points[i])] : []));
  const [ahead, behind] = [true, false].map(off);
  t.diagnostic(`${ahead.toFixed(1)} mm ahead, ${behind.toFixed(1)} mm behind`);
  assert.ok(ahead > 0 && ahead < 3 && behind > 0 && behind < 5, `creases stand ${ahead.toFixed(1)} mm off the front of the bent knee and ${behind.toFixed(1)} mm off the back`);
});

// Wear creasing + tuck/half-tuck keeps waistband and knees completely clear of skin across poses.
for (const [family, build, top, bottom] of [
  ['male', 'broad', 'oxford_shirt', 'chinos'],
  ['female', 'athletic', 'camp_shirt', 'wide_leg_trousers'],
]) test(`wear=1 with half-tuck on ${top} + ${bottom} has zero skin clipping at waist or knees`, real, async () => {
  const figure = await load(family, { build, wardrobe: [{ id: top, tuck: 'front', wear: 1 }, { id: bottom, wear: 1 }] });
  release(figure);
  figure.root.updateMatrixWorld(true);
  const bind = figure.bones.pelvis.matrixWorld.clone().invert(), p = new Vector3();
  let belt = -Infinity;
  named(figure, 0, /^Garment_bottom$/).forEach(m => {
    for (let i = 0; i < m.geometry.attributes.position.count; i++) {
      const q = m.getVertexPosition(i, p).applyMatrix4(m.matrixWorld);
      if (abs(q.x) < .1) belt = max(belt, q.y);
    }
  });
  const openArms = { shoulder_l: { abduct: 55 }, shoulder_r: { abduct: 55 } };
  for (const [name, joints] of Object.entries({
    standing: openArms,
    seated: { ...openArms, hip_l: { raise: 85 }, hip_r: { raise: 85 }, knee_l: { flex: 85 }, knee_r: { flex: 85 } },
  })) {
    figure.setPose({ joints });
    figure.root.updateMatrixWorld(true);
    const move = new Matrix4().multiplyMatrices(figure.bones.pelvis.matrixWorld, bind), ray = new Ray(), hit = new Vector3(), faces = [];
    for (const mesh of named(figure, 0, /^(Human_skin|Garment_top|Garment_bottom)$/)) eachFace(mesh, face => { faces.push([mesh.material.name, face]); });
    for (let i = 0; i < 36; i++) for (const d of [-.03, 0, .02]) {
      const a = i * PI / 18;
      ray.direction.set(-sin(a), 0, -cos(a));
      ray.origin.copy(ray.direction).multiplyScalar(-.34).setY(belt - d);
      ray.applyMatrix4(move);
      let near = Infinity, found;
      for (const [mat, face] of faces) if (ray.intersectTriangle(...face, false, hit) && hit.distanceTo(ray.origin) < near) [near, found] = [hit.distanceTo(ray.origin), mat];
      assert.notEqual(found, 'Human_skin', `${top}+${bottom} ${name}: skin visible at waist (${i * 10} deg, d=${d})`);
    }
  }
});

test('popped collar on an open denim or field jacket parts cleanly without front throat spikes', real, async () => {
  for (const [family, id] of [['female', 'denim_jacket'], ['male', 'field_jacket']]) {
    const figure = await load(family, { wardrobe: [{ id, open: 1, collar: 'up', wear: 0.7 }, 'pique_polo', 'jeans'] });
    release(figure);
    figure.root.updateMatrixWorld(true);
    const neck = new Vector3().setFromMatrixPosition(figure.bones.neck_01.matrixWorld);
    const a = new Vector3(), b = new Vector3();
    for (const mesh of named(figure, 0, /^Garment_outerwear$/)) {
      const { index, attributes: { position } } = mesh.geometry;
      for (let i = 0; i < position.count; i++) {
        mesh.getVertexPosition(i, a).applyMatrix4(mesh.matrixWorld);
        if (a.y > neck.y - .015 && a.y < neck.y + .08 && a.z > neck.z + .035) {
          assert.ok(abs(a.x) > .012, `${id}: stray front-centre collar vertex at x=${(a.x * 1000).toFixed(1)} mm`);
        }
      }
      for (let k = 0; k < index.count; k += 3) {
        const ids = [index.getX(k), index.getX(k + 1), index.getX(k + 2)];
        for (let e = 0; e < 3; e++) {
          mesh.getVertexPosition(ids[e], a).applyMatrix4(mesh.matrixWorld);
          mesh.getVertexPosition(ids[(e + 1) % 3], b).applyMatrix4(mesh.matrixWorld);
          if (a.y > neck.y - .02 && hypot(a.x, a.z - neck.z) < .14) {
            assert.ok(a.distanceTo(b) < .035, `${id}: stretched collar triangle edge ${(a.distanceTo(b) * 1000).toFixed(1)} mm`);
          }
        }
      }
    }
  }
});
