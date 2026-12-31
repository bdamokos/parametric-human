// A closed coat hides a top, so none is made under it. A tunic that hangs lower than
// the coat still shows there: this is its skirt alone, sewn to a bodice nobody wears.
import { BufferAttribute, BufferGeometry, Color, SkinnedMesh } from 'three';
import { contract } from '../contract.mjs';
import { bindGarment } from '../garment.mjs';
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

// A short jacket slides up on somebody who sits, and the trousers would show between the two.
// The foot of the bodice stays there, close to the body, and goes with the back. It
// reaches down behind the waist of the skirt, over the band of the trousers.
const foot = { height: .07, close: .985, down: .03, out: .012 };
function footOf({ attributes, index: { array } }, belt, isArm) {
  const { position } = attributes, low = i => position.getY(i) < belt + foot.height && !isArm(i);
  const from = [], at = new Map(), index = [], open = new Map();
  const place = (i, below) => {
    const key = below ? ~i : i;
    if (!at.has(key)) at.set(key, from.push(i) - 1);
    return at.get(key);
  };
  for (let k = 0; k < array.length; k += 3) {
    const face = array.subarray(k, k + 3);
    if (!face.every(low)) continue;
    index.push(...Array.from(face, i => place(i)));
    for (let j = 0; j < 3; j++) {
      const a = face[j], b = face[(j + 1) % 3];
      if (!open.delete(b + '/' + a)) open.set(a + '/' + b, [a, b]);
    }
  }
  for (const [a, b] of open.values()) if (max(position.getY(a), position.getY(b)) < belt + .004) {
    index.push(place(b), place(a), place(a, true), place(b), place(a, true), place(b, true));
  }
  const band = new BufferGeometry().setIndex(index);
  for (const [name, { array, itemSize, normalized }] of Object.entries(attributes)) {
    const own = new array.constructor(from.length * itemSize);
    from.forEach((i, n) => own.set(array.subarray(i * itemSize, (i + 1) * itemSize), n * itemSize));
    band.setAttribute(name, new BufferAttribute(own, itemSize, normalized));
  }
  const { position: p, normal } = band.attributes;
  for (let i = 0; i < p.count; i++) p.setX(i, foot.close * p.getX(i));
  for (const [key, i] of at) if (key < 0) {
    const x = normal.getX(i), z = normal.getZ(i), out = foot.out / (hypot(x, z) || 1);
    p.setXYZ(i, p.getX(i) + out * x, p.getY(i) - foot.down, p.getZ(i) + out * z);
  }
  return band;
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
    const isArm = armTest(figure, { geometry }), band = bindGarment(figure, own(footOf(geometry, belt, isArm)), material, { lod: level });
    yield* layGrain(figure, band, 'bodice');
    band.userData.sewn = true;
    drawIn(geometry.attributes, belt, isArm);
    // It is on none of the lists of the figure, and nothing draws it.
    const mesh = new SkinnedMesh(geometry, material);
    const skirt = yield* made(spec.extend({ ...ctx, geometry, mesh, inset: sewn, full }));
    yield* layGrain(figure, mesh, 'bodice');
    skirts.push(skirt);
  }
  return {
    update() { for (const skirt of skirts) skirt.update(); },
    * drape(state, level) { yield* made(skirts[level].afterPose(state)); },
  };
}
