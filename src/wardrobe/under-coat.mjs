// A closed coat hides a top, so none is made under it. A tunic that hangs lower than
// the coat still shows there: this is its skirt alone, sewn to a bodice nobody wears.
import { Color, SkinnedMesh } from 'three';
import { contract } from '../contract.mjs';
import { worldPoint } from '../math.mjs';
import { made } from '../shared/pose-grid.mjs';
import { trimColor } from '../shared/trim.mjs';
import { tailor } from '../tailoring.mjs';
import { bodice } from './bodice.mjs';
import { layGrain } from './grain.mjs';
import { bump } from './maternity.mjs';
import { armTest, headTest, waist } from './patterns.mjs';
import { styling } from './styling-hooks.mjs';
import { textileInSteps } from './textiles.mjs';

const { abs, hypot, min, max } = Math;

// Pressed flat by the coat, it lies this close to the waist.
const pressed = .002;
// The skirt is cut for the room of the bodice, and a coat, above all one that ends at the
// belt, leaves less: draw the seam in by this much at the sides, the front and the back.
const drawn = { side: .032, front: .016, back: .036 };
function drawIn({ position }, belt, isArm) {
  let wide = 0, front = -Infinity, back = Infinity;
  for (let i = 0; i < position.count; i++) if (position.getY(i) < belt + .012 && !isArm(i)) {
    wide = max(wide, abs(position.getX(i)));
    front = max(front, position.getZ(i));
    back = min(back, position.getZ(i));
  }
  const across = 1 - drawn.side / wide, along = 1 - (drawn.front + drawn.back) / (front - back);
  for (let i = 0; i < position.count; i++) position.setXYZ(i, position.getX(i) * across, position.getY(i), back + drawn.back + (position.getZ(i) - back) * along);
}

// A short jacket slides up on somebody who sits, and one looks in at the waist of the tunic, on
// the band of the trousers. There would be more of the tunic: give the band its colour.
const seen = .045;
function dyeBand({ geometry: { attributes: { position, color } } }, belt, { r, g, b }) {
  if (!color) return;
  for (let i = 0; i < position.count; i++) if (position.getY(i) > belt - seen) color.setXYZ(i, r, g, b);
  color.needsUpdate = true;
}

export function* skirtBelow(cut, { figure, recipe, options, own }) {
  const simple = !figure.atLeast('cloth', 'woven'), spec = { ...cut, long: false, sleeve: .5, ease: pressed };
  const material = yield* textileInSteps('top', own, simple, spec.weave);
  const main = new Color(options.color ?? spec.color), trim = trimColor(main, options, spec);
  const neck = worldPoint(figure.bones.neck_01), shoulder = worldPoint(figure.bones.upperarm_l), belt = waist(figure);
  const belly = bump(figure, { ease: .021, fall: .3 }), wear = options.wear === undefined ? 0 : styling.readWear(options);
  const height = neck.y + .012 * figure.nativeHeight, skirts = [];
  for (const level of [0, 1]) {
    yield;
    const body = figure.lod[level].find(mesh => mesh.material.name === contract.asset.materials.skin), arm = armTest(figure, body), chin = headTest(figure, body);
    const ctx = { figure, recipe, options, own, body, spec, level, simple, main, trim, belt, neck, shoulder, open: 0, worn: belly ? 'relaxed' : 'none', wear, belly, dip: null, parts: false };
    // Any sleeve will do. The seams at the waist and the neck are what the pattern starts from.
    const { geometry, inset, seam, full } = yield* bodice(ctx, (p, i) => {
      if (arm(i)) return shoulder.x + .12 - abs(p.x);
      const z = p.z - neck.z, collar = height - p.y - .35 * z + .58 * max(0, hypot(p.x, z) - .065);
      return min(p.y - belt, collar > 0 && chin(i) ? -collar : collar);
    });
    yield;
    const sewn = yield* tailor(figure, geometry, inset, simple ? 1 : level, 'top', main, trim, false, { shaped: true, seam, sewn: true, whole: spec.whole });
    drawIn(geometry.attributes, belt, armTest(figure, { geometry }));
    // It is on none of the lists of the figure, and nothing draws it.
    const mesh = new SkinnedMesh(geometry, material);
    const skirt = yield* made(spec.extend({ ...ctx, geometry, mesh, inset: sewn, full }));
    yield* layGrain(figure, mesh, 'bodice');
    skirts.push(skirt);
  }
  return {
    * ready() {
      yield;
      for (const mesh of figure.lod.flat()) if (mesh.material.name === 'Garment_bottom') dyeBand(mesh, belt, main);
    },
    update() { for (const skirt of skirts) skirt.update(); },
    * drape(state, level) { yield* made(skirts[level].afterPose(state)); },
  };
}
