// Coats worn open in a crowd: a double shows the clothes between the fronts.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman, library } from 'parametric-human';
import { bakePerson, crowdLevels, standClip, walkClip } from 'parametric-human/crowd';
import { loadHuman } from 'parametric-human/node';
import { enableWardrobeStyling } from 'parametric-human/wardrobe/styling';
import { decodeBlocks } from '../src/crowd/atlas.mjs';
import { createRays } from '../src/crowd/rays.mjs';
import { gather } from '../src/crowd/soup.mjs';

enableWardrobeStyling();
const step = .01, folder = process.env.HUMAN_BASES;

// The clips of a crowd without the run-up that swings the cloth, in a few frames.
const brief = make => human => { const { duration, pose } = make(human); return { duration, frames: 3, pose }; };

// The points of a double in one frame of a clip.
function placed({ position: P, joints: J, weights: W }, { data, frames }, f) {
  const size = data.length / frames, out = new Float32Array(P.length);
  for (let v = 0; v < P.length / 3; v++) for (let k = 0; k < 4; k++) {
    const w = W[4 * v + k] / 255, m = f * size + 12 * J[4 * v + k];
    if (w) for (let r = 0; r < 3; r++) out[3 * v + r] += w * (data[m + 4 * r] * P[3 * v] + data[m + 4 * r + 1] * P[3 * v + 1] + data[m + 4 * r + 2] * P[3 * v + 2] + data[m + 4 * r + 3]);
  }
  return out;
}

// Whether a triangle shows its outer side in the direction s, c. The other side
// of a double is not drawn.
function turned({ position: P, index }, t, s, c) {
  const [a, b, d] = [0, 1, 2].map(k => 3 * index[3 * t + k]), ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[d] - P[a], vy = P[d + 1] - P[a + 1], vz = P[d + 2] - P[a + 2];
  return (uy * vz - uz * vy) * s + (ux * vy - uy * vx) * c > 0;
}

// Tells whether a double has the colour of the coat, a clear red. The seams of
// jeans are copper.
function paint({ index, uv, texels, color: [blocks] }) {
  const image = decodeBlocks(blocks, texels, 3);
  return ({ triangle, u, v }) => {
    const [a, b, c] = [0, 1, 2].map(k => 2 * index[3 * triangle + k]), [x, y] = [0, 1].map(k => Math.min(texels - 1, Math.floor(((1 - u - v) * uv[a + k] + u * uv[b + k] + v * uv[c + k]) / 65535 * texels))), at = 4 * (y * texels + x);
    return image[at] > 2 * image[at + 1];
  };
}

// cm² of the chest and hips, seen from the front half, where the double shows
// the coat instead of the clothes under it, or the sky instead of the figure.
function missing(human, soup, double, isCoat, back) {
  const at = name => human.bones[name].matrixWorld.elements, low = at('pelvis')[13] - .1, high = at('neck_01')[13] - .04, middle = at('pelvis')[12] - back[0], full = createRays({ position: soup.position.map((v, i) => v - back[i % 3]), index: soup.index }), drawn = createRays(double);
  const clothes = soup.parts.map(({ name }) => /^Garment_(top|bottom)/.test(name)), worst = { hole: 0, turn: 0 };
  for (const turn of [-40, -20, 0, 20, 40]) {
    const c = Math.cos(turn * Math.PI / 180), s = Math.sin(turn * Math.PI / 180), rows = [];
    for (let y = low; y < high; y += step) rows.push(Array.from({ length: 29 }, (_, i) => {
      const x = (i - 14) * step, from = [middle + x * c + 2 * s, y, -x * s + 2 * c], look = (rays, accept) => rays.cast(...from, -s, 0, -c, 3, accept), hit = look(full), any = !!hit, cloth = any && clothes[soup.part[hit.triangle]], over = look(drawn, k => turned(double, k, s, c));
      return { any, cloth, own: !over ? 'sky' : isCoat(over) ? 'coat' : 'cloth' };
    }));
    let hole = 0;
    for (let j = 1; j < rows.length - 1; j++) for (let i = 1; i < 28; i++) {
      const { own } = rows[j][i], near = [-1, 0, 1].flatMap(dy => [-1, 0, 1].map(dx => rows[j + dy][i + dx]));
      if (near.every(n => n.any) && own === 'sky' || near.every(n => n.cloth) && own === 'coat') hole += step * step * 1e4;
    }
    if (hole > worst.hole) Object.assign(worst, { hole, turn });
  }
  return worst;
}

// cm² of the double, seen from all around, that stick out more than 2 cm beside
// the figure.
function beside(human, soup, double, back) {
  const wide = .02, middle = human.bones.pelvis.matrixWorld.elements[12] - back[0], depth = human.bones.pelvis.matrixWorld.elements[14] - back[2], high = human.bones.head.matrixWorld.elements[13], full = createRays({ position: soup.position.map((v, i) => v - back[i % 3]), index: soup.index }), drawn = createRays(double), worst = { scrap: 0, side: 0 };
  for (let side = 0; side < 360; side += 45) {
    const c = Math.cos(side * Math.PI / 180), s = Math.sin(side * Math.PI / 180), rows = [];
    for (let y = .2; y < high; y += wide) rows.push(Array.from({ length: 51 }, (_, i) => {
      const x = (i - 25) * wide, from = [middle + x * c + 2 * s, y, depth - x * s + 2 * c], look = (rays, accept) => !!rays.cast(...from, -s, 0, -c, 4, accept);
      return { any: look(full), own: look(drawn, k => turned(double, k, s, c)) };
    }));
    let scrap = 0;
    for (let j = 1; j < rows.length - 1; j++) for (let i = 1; i < 50; i++) if (rows[j][i].own && [-1, 0, 1].every(dy => [-1, 0, 1].every(dx => !rows[j + dy][i + dx].any))) scrap += wide * wide * 1e4;
    if (scrap > worst.scrap) Object.assign(worst, { scrap, side });
  }
  return worst;
}

// Fails when the bake takes the way between two fronts for solid, because few
// lines of sight find it, and leaves out the shirt and trousers behind it. With a
// coarser texture than a crowd has, the edge of the coat alone would fill the limit.
for (const [family, legs] of [['female', ['a_line_skirt', 'jeans']], ['male', ['chinos']]]) for (const coat of library.wardrobe.ids().filter(id => library.wardrobe.get(id).options.includes('open'))) {
  test(`the double of a ${family} figure in an open ${coat} shows the clothes between the fronts`, { skip: !existsSync(join(folder ?? '', family + '_base.glb')) }, async () => {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    for (const leg of legs) {
      const human = assembleHuman(base, { hair: 'short', wardrobe: [{ id: 'basic_top', color: '#18a018' }, { id: leg, color: '#18a018' }, { id: coat, color: '#c01818', trim: '#c01818', open: true }, 'derby'], level: 'live' });
      const clips = { walk: brief(walkClip), stand: brief(standClip) }, person = bakePerson(human, { levels: crowdLevels.slice(0, 1), clips }), { position, index, joints, weights } = person.levels[0], isCoat = paint(person.levels[0]), holes = [];
      for (const [name, make] of Object.entries(clips)) for (let f = 0, clip = make(human); f < clip.frames; f++) {
        const t = clip.duration * f / clip.frames, { origin, drift } = person.clips[name].place;
        clip.pose(human, t);
        human.root.updateMatrixWorld(true);
        holes.push({ name, ...missing(human, gather(human), { position: placed({ position, joints, weights }, person.clips[name], f), index }, isCoat, [origin[0] + drift[0] * t, 0, origin[1] + drift[1] * t]) });
      }
      human.dispose();
      const { hole, turn, name } = holes.reduce((a, b) => (b.hole > a.hole ? b : a));
      assert.ok(hole < 6, `${hole.toFixed(0)} cm² missing over the ${leg}, ${turn} degrees from the front in the ${name} clip`);
    }
  });
}

// Fails when the bake keeps much of what closes the way from the shirt to the
// coat. That lies on no cloth, follows the wrong joints and sticks out of the
// figure. It takes the fine grid of a close level and clothes that have swung.
// At the usual level it fails when the trousers under a coat are opened as far up
// as the coat is, and a flap of the body beneath them stays beside the thigh.
const close = [{ triangles: 14000, texels: 256, reach: .015, samples: 1, size: .005 }];
for (const [coat, leg, levels, most, where] of [['peacoat', 'a_line_skirt', close, 12, ''], ['cardigan', 'jeans', close, 12, ''], ['cardigan', 'jeans', crowdLevels.slice(0, 1), 4, ' at the usual level']]) {
  test(`nothing sticks out of the double of a figure in an open ${coat} over ${leg}${where}`, { skip: !existsSync(join(folder ?? '', 'female_base.glb')) }, async () => {
    const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { age: 34, hair: 'chignon', wardrobe: ['basic_top', leg, { id: coat, open: true }, 'derby'], level: 'live' });
    const stand = human => ({ ...standClip(human), frames: 2 }), person = bakePerson(human, { levels, clips: { walk: brief(walkClip), stand } }), { position, index, joints, weights } = person.levels[0], { origin } = person.clips.stand.place;
    standClip(human).pose(human, 0);
    human.root.updateMatrixWorld(true);
    const { scrap, side } = beside(human, gather(human), { position: placed({ position, joints, weights }, person.clips.stand, 0), index }, [origin[0], 0, origin[1]]);
    human.dispose();
    assert.ok(scrap < most, `${scrap.toFixed(0)} cm² beside the figure, seen from ${side} degrees`);
  });
}
