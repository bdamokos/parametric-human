import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Ray, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { registerAdaptive } from 'parametric-human/wardrobe/adaptive';
import { enableWardrobeStyling } from 'parametric-human/wardrobe/styling';
import { staysOf } from '../src/shared/stays.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { release } from './support/release.mjs';

enableWardrobeStyling();
registerAdaptive();
const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value }), arms = { ...both('shoulder', { abduct: 12 }), ...both('elbow', { flex: 10 }) };
const seated = { ...both('hip', { raise: 88, abduct: 7 }), ...both('knee', { flex: 88 }), ...both('shoulder', { abduct: 14, raise: 18 }), ...both('elbow', { flex: 45 }) };
const poses = {
  'arms down': { joints: arms }, 'an arm lifted': { joints: { ...arms, shoulder_r: { abduct: 90 } } },
  seated: { seat: true, surfaceY: .45, joints: seated }, 'seated leaning forward': { seat: true, surfaceY: .45, joints: { ...seated, spine: { lean: 25 } } },
};
const outfits = {
  peacoat: ['oxford_shirt', 'peacoat', 'trousers'], 'jacket with two zips': ['basic_top', 'easy_jacket', 'trousers'], 'denim jacket worn open': ['pique_polo', { id: 'denim_jacket', open: true }, 'trousers'],
  // The folds of the waist and the lap used to notch the front edges of this one.
  'peacoat worn open': ['oxford_shirt', { id: 'peacoat', open: true }, 'trousers'],
  'cardigan worn open': ['basic_top', { id: 'cardigan', open: true }, 'jeans'],
};
const clothes = figure => figure.lod[0].filter(mesh => mesh.isSkinnedMesh && mesh.material.name?.startsWith('Garment_'));
const spot = new Vector3();
function posed(mesh) {
  const { count } = mesh.geometry.attributes.position, out = new Float64Array(3 * count);
  for (let i = 0; i < count; i++) mesh.getVertexPosition(i, spot).toArray(out, 3 * i);
  return out;
}
const apart = (p, i, j) => Math.hypot(p[3 * i] - p[3 * j], p[3 * i + 1] - p[3 * j + 1], p[3 * i + 2] - p[3 * j + 2]);

const rest = figure => new Map(clothes(figure).map(mesh => [mesh, mesh.geometry.attributes.position.array.slice()]));

// Each button and each flap in the pattern, with its stitches that are drawn. Of a broad
// piece with a tape along its edge only the tape is stiff.
function pieces(figure) {
  const cut = rest(figure);
  return clothes(figure).flatMap(mesh => staysOf(mesh).map(stay => {
    const used = new Set(mesh.geometry.index.array), ids = [];
    for (let i = stay.first; i < stay.end; i++) if (used.has(i) && (!stay.edge || stay.edge(i - stay.first))) ids.push(i);
    return { ...stay, mesh, ids, cut: cut.get(mesh) };
  })).filter(({ ids }) => ids.length > 3);
}

// How far the cloth of a piece strays from a flat map of the pattern: near each stitch it
// takes the best linear map of what lies within 2 cm, and measures what that leaves.
function crumpled({ ids, cut }, p) {
  let worst = 0;
  const every = Math.max(1, Math.floor(ids.length / 60));
  for (let n = 0; n < ids.length; n += every) {
    const near = ids.filter(i => apart(cut, ids[n], i) < .02), rows = near.map(i => [1, cut[3 * i], cut[3 * i + 1], cut[3 * i + 2]]);
    if (near.length < 12) continue;
    const mid = [1, 2, 3].map(k => rows.reduce((sum, r) => sum + r[k], 0) / rows.length);
    for (const r of rows) for (let k = 1; k < 4; k++) r[k] = 50 * (r[k] - mid[k - 1]);
    let sum = 0;
    for (let c = 0; c < 3; c++) {
      const m = Array.from({ length: 4 }, (_, a) => Array.from({ length: 5 }, (_, b) => rows.reduce((t, r, i) => t + r[a] * (b < 4 ? r[b] : p[3 * near[i] + c]), a === b ? 1e-4 : 0)));
      for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) if (a !== b) { const f = m[b][a] / m[a][a]; for (let k = a; k < 5; k++) m[b][k] -= f * m[a][k]; }
      rows.forEach((r, i) => { sum += (p[3 * near[i] + c] - r.reduce((t, v, a) => t + v * m[a][4] / m[a][a], 0)) ** 2; });
    }
    worst = Math.max(worst, Math.sqrt(sum / near.length));
  }
  return worst;
}

const folder = process.env.HUMAN_BASES, bases = [['synthetic', () => syntheticHuman()]];
for (const file of folder ? await readdir(folder) : []) if (/^(fe)?male_base\.glb$/.test(file)) {
  let base;
  bases.push([file, async () => base ??= await loadHuman(join(folder, file))]);
}
for (const [name, base] of bases) for (const [outfit, wardrobe] of Object.entries(outfits)) {
  const dressed = async (morphs = {}) => {
    const figure = assembleHuman(await base(), { level: 'live', wardrobe, morphs });
    release(figure);
    figure.setLOD(0);
    return figure;
  };

  // A fold through a button used to squash it into an oval, or tilt half of it into the coat.
  if (!outfit.endsWith('zips')) test(`${name} ${outfit}: buttons keep their shape`, async () => {
    const figure = await dressed(), buttons = pieces(figure).filter(({ rigid }) => rigid);
    assert.ok(buttons.length > 2, 'expected buttons');
    for (const [label, pose] of Object.entries(poses)) {
      figure.setPose(pose);
      const now = new Map(clothes(figure).map(mesh => [mesh, posed(mesh)]));
      for (const { mesh, ids, cut } of buttons) {
        const p = now.get(mesh), far = ids.reduce((best, i) => apart(cut, ids[0], i) > apart(cut, ids[0], best) ? i : best, ids[0]), size = apart(cut, ids[0], far);
        // Its stitches may still give way to the lap of a seated figure, by half a millimetre.
        for (const i of ids) for (const j of [ids[0], far]) assert.ok(Math.abs(apart(p, i, j) - apart(cut, i, j)) < .05 * size + 5e-4, `${label}: a button of ${(1000 * size).toFixed(1)} mm gives way by ${(1000 * (apart(p, i, j) - apart(cut, i, j))).toFixed(1)} mm`);
      }
    }
  });

  // A button took its height from the mean of the cloth round it. In the crease of a lap that
  // is lower than the cloth beside it, and only the anchor on the lowest buttons showed.
  if (outfit.startsWith('peacoat')) test(`${name} ${outfit}: the buttons lie on the cloth of a lap`, async () => {
    const figure = await dressed(), buttons = pieces(figure).filter(({ rigid }) => rigid), sewn = new Set(buttons.map(({ mesh }) => mesh)), ray = new Ray(), hit = new Vector3();
    const own = new Map([...sewn].map(mesh => [mesh, new Set(buttons.filter(button => button.mesh === mesh).flatMap(({ ids }) => ids))]));
    // Three stitches of the rim tell how a button lies.
    for (const button of buttons) {
      const { ids, cut } = button, far = i => ids.reduce((best, j) => apart(cut, i, j) > apart(cut, i, best) ? j : best, ids[0]), a = far(ids[0]), b = far(a);
      button.rim = [a, b, ids.reduce((best, i) => Math.min(apart(cut, a, i), apart(cut, b, i)) > Math.min(apart(cut, a, best), apart(cut, b, best)) ? i : best, ids[0])];
    }
    const look = now => {
      const faces = [...sewn].flatMap(mesh => { const p = now.get(mesh), { array } = mesh.geometry.index, list = []; for (let k = 0; k < array.length; k += 3) { const ids = [array[k], array[k + 1], array[k + 2]]; if (!ids.some(i => own.get(mesh).has(i))) list.push(ids.map(i => new Vector3().fromArray(p, 3 * i))); } return list; });
      return buttons.map(({ mesh, ids, rim, cut }) => {
        const p = now.get(mesh), at = i => new Vector3().fromArray(p, 3 * i), side = q => { const [a, b, c] = rim.map(i => new Vector3().fromArray(q, 3 * i)); return b.sub(a).cross(c.sub(a)).normalize(); };
        const out = side(p).multiplyScalar(Math.sign(side(cut).z)), middle = at(rim[0]).add(at(rim[1])).multiplyScalar(.5), near = faces.filter(face => face.some(v => v.distanceTo(middle) < .06));
        const cloth = (from, way, most) => { ray.set(from, way); return near.reduce((least, face) => ray.intersectTriangle(...face, false, hit) ? Math.min(least, hit.distanceTo(from)) : least, most); };
        const down = out.clone().negate();
        return { over: ids.filter(i => cloth(at(i), out, .006) < .006).length / ids.length, under: Math.min(...ids.map(i => cloth(at(i), down, .04))) };
      });
    };
    const pattern = look(new Map([...sewn].map(mesh => [mesh, rest(figure).get(mesh)])));
    figure.setPose(poses.seated);
    look(new Map([...sewn].map(mesh => [mesh, posed(mesh)]))).forEach(({ over, under }, n) => {
      assert.ok(over < pattern[n].over + .35, `cloth lies over ${(100 * over).toFixed()} % of button ${n}, and over ${(100 * pattern[n].over).toFixed()} % in the pattern`);
      assert.ok(under < pattern[n].under + .003, `button ${n} floats ${(1000 * under).toFixed(1)} mm over the cloth, and ${(1000 * pattern[n].under).toFixed(1)} mm in the pattern`);
    });
  });

  // The front that carries on under the other has no coat beneath its buttons. They took
  // their place from the nearest cloth, and one lay 2 cm beside the band with its back up.
  if (/^(denim|cardigan).*open$/.test(outfit)) test(`${name} ${outfit}: a button stays on its band or flap`, async () => {
    const figure = await dressed(), all = pieces(figure), bands = all.filter(({ rigid }) => !rigid), on = [];
    for (const button of all) if (button.rigid) {
      const middle = [0, 1, 2].map(k => button.ids.reduce((sum, i) => sum + button.cut[3 * i + k], 0) / button.ids.length);
      const near = bands.flatMap(({ cut, ids, mesh }) => ids.map(i => ({ mesh, i, d: Math.hypot(...middle.map((v, k) => v - cut[3 * i + k])) }))).sort((a, b) => a.d - b.d)[0];
      if (near.d < .01) on.push({ button, near });
    }
    assert.ok(on.length > 1, 'expected a button on a band or a flap');
    for (const [label, pose] of Object.entries(poses)) {
      figure.setPose(pose);
      const now = new Map(clothes(figure).map(mesh => [mesh, posed(mesh)]));
      for (const { button, near } of on) {
        const p = now.get(button.mesh), q = now.get(near.mesh), d = Math.hypot(...[0, 1, 2].map(k => button.ids.reduce((sum, i) => sum + p[3 * i + k], 0) / button.ids.length - q[3 * near.i + k]));
        assert.ok(Math.abs(d - near.d) < .004, `${label}: a button is ${(1000 * d).toFixed(1)} mm from the place it was sewn to, and ${(1000 * near.d).toFixed(1)} mm in the pattern`);
      }
    }
  });

  // The folds of a leaning trunk used to run through flaps, bands and zips as if these
  // were as soft as the coat, so that a flap curled and a zip bent sharply.
  test(`${name} ${outfit}: flaps, bands and zips stay smooth over the folds`, async () => {
    const figure = await dressed(), stiff = pieces(figure).filter(({ rigid }) => !rigid);
    assert.ok(stiff.length, 'expected a flap, a band or a zip');
    for (const [label, pose] of Object.entries(poses)) {
      figure.setPose(pose);
      const now = new Map(clothes(figure).map(mesh => [mesh, posed(mesh)]));
      for (const piece of stiff) {
        const before = crumpled(piece, piece.cut), mm = 1000 * (crumpled(piece, now.get(piece.mesh)) - before);
        assert.ok(mm < 3, `${label}: a piece ${piece.ids.length} stitches long is crumpled by ${mm.toFixed(1)} mm`);
      }
    }
  });

  // A band is sewn on while the coat is still closed, and then parted with it. Taken as
  // one piece it drew both fronts of an open coat together again.
  test(`${name} ${outfit}: the cloth around a piece stays where the coat hangs`, async () => {
    const figure = await dressed(), open = outfit.endsWith('open'), cut = rest(figure);
    figure.setPose(poses['arms down']);
    for (const mesh of clothes(figure)) if (mesh.material.name === 'Garment_outerwear') {
      const now = mesh.geometry.attributes.position.array, was = cut.get(mesh), used = new Set(mesh.geometry.index.array);
      let sum = 0, most = 0;
      for (const i of used) { const far = Math.hypot(now[3 * i] - was[3 * i], now[3 * i + 1] - was[3 * i + 1], now[3 * i + 2] - was[3 * i + 2]); sum += far; most = Math.max(most, far); }
      assert.ok(most < (open ? .02 : .004), `${mesh.name}: a stitch moved ${(1000 * most).toFixed(1)} mm`);
    }
  });

  // The net of a seated coat once took the nearest edge in the gap. One row then changed
  // sides, sewed both fronts together at the waist, and the coat hung shut over the lap. A
  // short jacket ends above the lap and never did.
  if (/^(peacoat|cardigan).*open$/.test(outfit)) test(`${name} ${outfit}: the fronts part over a lap at least as far as they do standing`, async () => {
    const figure = await dressed(), p = new Vector3(), hip = new Vector3();
    const gap = pose => {
      figure.setPose(pose);
      figure.root.updateMatrixWorld(true);
      figure.bones.spine_01.getWorldPosition(hip);
      const least = [Infinity, Infinity];
      for (const mesh of clothes(figure)) if (mesh.material.name === 'Garment_outerwear') for (const i of new Set(mesh.geometry.index.array)) {
        mesh.localToWorld(mesh.getVertexPosition(i, p)).sub(hip);
        if (p.z > .06 && p.y > .02 && p.y < .08) least[+(p.x < 0)] = Math.min(least[+(p.x < 0)], Math.abs(p.x));
      }
      return least[0] + least[1];
    };
    const standing = gap(poses['arms down']), sitting = gap(poses.seated);
    assert.ok(sitting > .95 * standing, `the fronts are ${(1000 * sitting).toFixed()} mm apart on a chair and ${(1000 * standing).toFixed()} mm standing`);
  });

  // The tails took their height from the closed coat as soon as a hip moved. Those of an open
  // one hang up to 3 cm lower and jumped there with the first step.
  if (/^(peacoat|cardigan).*open$/.test(outfit)) test(`${name} ${outfit}: the tails do not jump with the first step`, async () => {
    const figure = await dressed(), { joints } = poses['arms down'];
    figure.setPose({ joints });
    const before = clothes(figure).map(posed);
    figure.setPose({ joints: { ...joints, hip_l: { raise: .05 } } });
    clothes(figure).map(posed).forEach((now, m) => {
      let most = 0;
      for (const i of new Set(clothes(figure)[m].geometry.index.array)) most = Math.max(most, Math.hypot(...[0, 1, 2].map(c => now[3 * i + c] - before[m][3 * i + c])));
      assert.ok(most < .002, `a stitch goes ${(1000 * most).toFixed(1)} mm for a twentieth of a degree`);
    });
  });

  // The band of the chest ended a centimetre or two beside that of the skirt. On a full
  // body it ended as far in front of it, and that of the skirt flared and folded over.
  if (outfit.startsWith('cardigan')) for (const weight of name === 'synthetic' ? [0] : [0, -.6, .9]) test(`${name} ${outfit}: the bands of the chest and of the skirt meet at the waist, at a weight of ${weight}`, async () => {
    const figure = await dressed(weight ? { weight } : {}), bands = pieces(figure).filter(({ rigid }) => !rigid).map(({ ids, cut }) => { const ys = ids.map(i => cut[3 * i + 1]); return { ids, cut, low: Math.min(...ys), high: Math.max(...ys) }; }).filter(({ low, high }) => high - low > .15);
    const waist = Math.min(...bands.map(({ high }) => high)), isSkirt = ({ high }) => high < waist + .01;
    // The free edge of a band where it ends at the waist.
    const tip = (list, side) => list.flatMap(({ ids, cut, low, high }) => ids.filter(i => Math.abs(cut[3 * i + 1] - (high < waist + .01 ? high : low)) < .004 && side * cut[3 * i] > 0).map(i => [cut[3 * i], cut[3 * i + 2]])).reduce((a, b) => side * b[0] < side * a[0] ? b : a);
    for (const side of [1, -1]) {
      const skirt = tip(bands.filter(isSkirt), side), chest = tip(bands.filter(band => !isSkirt(band) && Math.abs(band.low - waist) < .015), side), gap = Math.hypot(skirt[0] - chest[0], skirt[1] - chest[1]);
      assert.ok(gap < .008, `${side > 0 ? 'left' : 'right'}: the free edges are ${(1000 * gap).toFixed(1)} mm apart`);
    }
  });

  // The stays start from the settled clothes. A figure that remembered the pose before
  // would drift, and a clip would look different each time it runs.
  test(`${name} ${outfit}: the same pose looks the same after any other`, async () => {
    const figure = await dressed(), list = Object.values(poses), first = list.map(pose => { figure.setPose(pose); return clothes(figure).map(posed); });
    for (const n of [2, 0, 3, 1]) {
      figure.setPose(list[n]);
      clothes(figure).forEach((mesh, m) => {
        const now = posed(mesh);
        assert.ok(now.every((v, k) => Math.abs(v - first[n][m][k]) < 1e-5), Object.keys(poses)[n] + ': ' + mesh.name + ' remembers the pose before');
      });
    }
  });
}
