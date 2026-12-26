// The built-in clothes share the wearer's fitted surface and skin weights.
import { Color, MathUtils, Vector3 } from 'three';
import { contract } from './contract.mjs';
import { bindGarment, cutting, fittedPositions, hideCovered } from './garment.mjs';
import { fabric, tailor } from './tailoring.mjs';
import { worldPoint } from './math.mjs';
import { trimColor } from './shared/trim.mjs';
import { panelFit } from './drape.mjs';
import { sleeveFit } from './sleeves.mjs';
import { shoes } from './shoes.mjs';
import { footwear } from './footwear/index.mjs';
import { skirts } from './wardrobe/skirts.mjs';
import { coats } from './wardrobe/coats.mjs';
import { evening } from './wardrobe/evening.mjs';
import { pants } from './wardrobe/pants.mjs';
import { shirts } from './wardrobe/shirts.mjs';
import { knits } from './wardrobe/knits.mjs';
import { bared, slim } from './wardrobe/cuff-rest.mjs';
import { closeFork, hangSeat } from './wardrobe/seat-hang.mjs';
import { ankleShare, armTest, belted, coversTop, drapeFront, hasTop, headTest, includePatterns, limbLength, limbRadius, underNeck, waist, watchedWrists } from './wardrobe/patterns.mjs';

// `length` names the option for the length of the sleeves or legs, on pieces that have one.
function garment(slot, color, pattern, { trim, length = [] } = {}) {
  return {
    slots: [slot], options: ['color', ...trim ? ['trim'] : [], ...length],
    * install({ figure, recipe, options, own }) {
      // A zipped jacket covers the entire top. Avoid two independently
      // bending layers inside the elbow or shoulder.
      if (slot === 'top' && coversTop(recipe)) {
        share(options.sleeve, .74);
        return;
      }
      const main = new Color(options.color ?? color);
      const simple = !figure.atLeast('cloth', 'woven');
      const material = fabric(slot, own, simple, simple ? main : 0xffffff);
      const edging = trimColor(main, trim ? options : {}, { color, trim });
      const restore = [], fits = [[], []], arms = [[], []];
      for (const level of [0, 1]) {
        const body = figure.lod[level].find(mesh => mesh.material.name === contract.asset.materials.skin);
        const { cover, underBelt, atCollar, settle, reserve = () => 0 } = pattern(figure, body, options, recipe);
        const ease = slot === 'outerwear' ? .018 : slot === 'top' ? (trim ? .009 : .003) : .009;
        const { geometry, depth, inset } = yield* cutting(body, cover, { thickness: .008, ease });
        if (slot !== 'bottom') drapeFront(figure, geometry, inset, Boolean(trim) || belted(recipe));
        const interior = simple ? inset : yield* tailor(figure, geometry, inset, level, slot, main, edging, Boolean(trim));
        if (slot === 'bottom' && figure.meta.stage === 'adult') closeFork(figure, geometry);
        const hung = slot !== 'bottom' || figure.meta.stage !== 'adult' ? [] : [hangSeat(figure, geometry, interior)];
        const mesh = bindGarment(figure, own(geometry), material, { lod: level });
        if (slot !== 'bottom' && !simple) arms[level].push(sleeveFit(figure, mesh, interior));
        fits[level].push(...hung);
        if (!simple && settle && figure.atLeast('cloth', 'draped')) fits[level].push(panelFit(figure, mesh, interior, slot));
        const covered = i => (depth[i] > reserve(i) && !atCollar?.[i]) || underBelt?.[i];
        restore.push(hideCovered(body, covered, {
          beneath: i => atCollar?.[i] === 2,
          tuck: i => Math.max(0, Math.min(depth[i] * .5, .015)),
        }));
        slim(body, i => reserve(i) && depth[i]);
      }
      return {
        update() { for (const fit of fits.flat()) fit.update(); },
        // The seat is measured on the detailed level.
        sit() { for (const fit of fits[0]) fit.sit?.(); },
        drape(state, level) { for (const fit of fits[level]) fit.afterPose(state); },
        sleeves: {
          hang(level) { for (const fit of arms[level]) fit.afterPose(); },
          release(level) { for (const fit of arms[level]) fit.update(); },
        },
        dispose() { for (const undo of restore.reverse()) undo(); },
      };
    },
  };
}

const share = (value, fallback) => {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value <= .2 || value > 1) throw new RangeError('Expected a length above 0.2 and up to 1');
  return value;
};

function bottom(full) {
  return (figure, body, { leg }, recipe) => {
    const onArm = armTest(figure, body);
    const length = full ? limbLength(figure, 'calf_', 'foot_', ankleShare(recipe))
      : limbLength(figure, 'thigh_', 'calf_', share(leg, .6));
    const belt = waist(figure);
    // The top and bottom meet on the very same edges. A skin triangle
    // straddling this line lies under the outfit but neither part alone.
    const paired = hasTop(recipe);
    const underBelt = new Uint8Array(body.geometry.attributes.position.count);
    function cover(p, i) {
      if (onArm(i)) return -1;
      if (Math.abs(belt - p.y) < .08) underBelt[i] = 1;
      // Give the front of the short hem a little extra length where
      // the thigh meets a leaning trunk. Leave room behind the knee.
      const drop = full ? 0 : .012 * MathUtils.smoothstep(p.z, .04, .13);
      return Math.min(belt - p.y, length(p) + drop);
    }
    // At a bare waist a long triangle can straddle the belt. Tucking its
    // lower corner immediately dents the belly above the cloth, and rounding
    // the open edge can leave a gap. Keep a row of skin inside the band.
    if (!paired && figure.atLeast('skin', 'mapped')) {
      return { cover, reserve: i => underBelt[i] ? .03 : 0, settle: full };
    }
    return { cover, underBelt: paired ? underBelt : null, settle: full };
  };
}

function top(full, jacket = false) {
  return (figure, body, { sleeve }, recipe) => {
    const onArm = armTest(figure, body), chin = headTest(figure, body), watches = watchedWrists(recipe);
    // Down to the wrist, or to the watch on it.
    const long = full && ['wrist_l', 'wrist_r'].map(wrist => limbLength(figure, 'lowerarm_', 'hand_', watches.has(wrist) ? .83 : jacket ? .97 : .95));
    const length = full ? p => long[p.x > 0 ? 0 : 1](p)
      : limbLength(figure, 'upperarm_', 'lowerarm_', share(sleeve, .74));
    const hem = waist(figure), neck = worldPoint(figure.bones.neck_01);
    // A cap sleeve ends inside the armpit, where skin of the arm and of the
    // chest meet in an uneven line. Cut it round the whole arm instead. The skin
    // in there runs along the arm, a few millimetres outside of that cut: count
    // them many times over, or the hem spreads into a tab under the arm.
    const cap = !full && share(sleeve, .74) < .35 && limbRadius(figure, 'upperarm_', 'lowerarm_'), p = new Vector3();
    const girth = cap && .004 + fittedPositions(body).reduce((most, _, k, points) => k % 3 || !onArm(k / 3) || length(p.fromArray(points, k)) < -.03
      ? most : Math.max(most, cap(p)), 0);
    // Give the neck band an elliptical outline on the sloping shoulders.
    const band = p => {
      const radius = Math.hypot(p.x, p.z - neck.z);
      return neck.y + (jacket ? .02 : .012) * figure.nativeHeight - p.y - .35 * (p.z - neck.z)
        + .58 * Math.max(0, radius - .065);
    };
    // Under a full chin, or one that a bent neck brings down, it dips in front.
    const points = fittedPositions(body), q = new Vector3();
    let dip = 0;
    for (let i = 0; i < points.length / 3; i++) if (chin(i)) dip = Math.max(dip, .012 + band(q.fromArray(points, 3 * i)));
    const collar = p => band(p) - dip * MathUtils.smoothstep(p.z - neck.z, 0, .05);
    // Keep 6 mm of fitted skin under the neckline. Otherwise a coarse
    // triangle can end above the fabric when the neck turns.
    const atCollar = new Uint8Array(body.geometry.attributes.position.count);
    // Loose skin hangs far outside of that cut all along the arm. There the way along the arm alone decides.
    const loose = (recipe.bodyFat?.loose_arms ?? 0) + (figure.years?.skin.arms ?? 0) > .1;
    function cover(p, i) {
      if (onArm(i) && (!cap || loose)) return length(p);
      const end = cap ? Math.max(length(p), 20 * (cap(p) - girth)) : Infinity;
      if (onArm(i)) return end;
      let depth = collar(p);
      if (depth > 0 && chin(i)) depth = -depth;
      atCollar[i] = depth <= .006 ? 1 : depth <= underNeck(p.z - neck.z) ? 2 : 0;
      return Math.min(p.y - hem, depth, end);
    }
    return { cover, atCollar, settle: !jacket, reserve: i => full && onArm(i) ? bared : 0 };
  };
}

export const basics = {
  wardrobe: includePatterns({
    shoes,
    basic_shorts: garment('bottom', '#2f3b4c', bottom(false), { length: ['leg'] }),
    basic_top: garment('top', '#8fa3b5', top(false), { length: ['sleeve'] }),
    long_sleeve: garment('top', '#90402e', top(true), { trim: '#382932' }),
    trousers: garment('bottom', '#24334c', bottom(true), { trim: '#172135' }),
    jacket: garment('outerwear', '#1d5052', top(true, true), { trim: '#0e2931' }),
    ...shirts, ...knits, ...coats, ...pants, ...skirts, ...footwear, ...evening,
  }),
};
