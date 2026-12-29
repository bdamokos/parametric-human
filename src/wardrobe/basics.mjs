// Plain clothes cut from the wearer's own surface, with its skin weights.
import { Color, MathUtils, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { bindGarment, cutting, fittedPositions, hideCovered } from '../garment.mjs';
import { fabric, tailor } from '../tailoring.mjs';
import { worldPoint } from '../math.mjs';
import { ahead, bump, clings, dip, dipBelow, hemDrop, maternity, panelCut, ruche } from './maternity.mjs';
import { lapShapes } from '../shared/seated.mjs';
import { trimColor } from '../shared/trim.mjs';
import { panelFit } from '../drape.mjs';
import { sleeveFit } from '../sleeves.mjs';
import { shoes } from '../shoes.mjs';
import { highFront } from './high-front.mjs';
import { readCut } from './cut.mjs';
import { straighten } from './cut-basics.mjs';
import { bared, slim } from './cuff-rest.mjs';
import { closeFork, hangSeat } from './seat-hang.mjs';
import { plainLap } from './plain-lap.mjs';
import { evenHem } from './even-hem.mjs';
import { ankleShare, armTest, belted, castWrists, coversTop, drapeFront, hasTop, headTest, includePatterns, limbLength, limbRadius, outsideThigh, underNeck, waist, watchedWrists } from './patterns.mjs';

// Fit folds to the finished outfit, including the layers over each garment.
function later(make) {
  let fit;
  return { update: () => (fit ??= make()).update(), afterPose: state => (fit ??= make()).afterPose(state) };
}

// `length` names the option for the length of the sleeves or legs, on pieces that have one.
function garment(slot, color, pattern, { trim, length = [] } = {}) {
  return {
    slots: [slot], options: ['color', 'cut', 'maternity', ...trim ? ['trim'] : [], ...length],
    install: Object.assign(function* ({ figure, recipe, options, own }) {
      const straight = readCut(options) === 'straight', worn = maternity(figure, slot, options.maternity);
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
        const { cover, underBelt, atCollar, settle, hangs, panel, reserve = () => 0 } = pattern(figure, body, options, recipe, worn);
        const ease = slot === 'outerwear' ? .018 : slot === 'top' ? (trim ? .009 : .003) : .009;
        const { geometry, depth, inset } = yield* cutting(body, cover, { thickness: .008, ease });
        if (slot !== 'bottom') drapeFront(figure, geometry, inset, Boolean(trim) || belted(recipe), slot === 'top' ? clings(figure) : 0);
        if (straight) straighten(figure, geometry, inset, slot);
        if (slot !== 'bottom' && figure.pregnancy > 0) {
          // Smoothing also draws the flanks in. Lay them back on the belly.
          const belly = bump(figure, { ease: slot === 'outerwear' ? .018 : .006, fall: slot === 'outerwear' ? .6 : .8 }), { position } = geometry.attributes;
          const under = slot === 'top' && figure.lod[level].filter(mesh => mesh.material.name === 'Garment_bottom');
          const waistband = under?.length ? bump(figure, { ease: .005, fall: .8, over: under, around: 1 }) : null;
          const sleeve = armTest(figure, { geometry }), p = new Vector3();
          for (let i = 0; i < position.count; i++) if (!sleeve(i)) {
            p.fromBufferAttribute(position, i);
            const share = MathUtils.smoothstep(inset[i], 0, .03), over = hangs?.(p) ?? 0, out = over && Math.sqrt(over) * hangs.over(p);
            belly.clear(p, out, Math.max(share, over));
            if (slot === 'top' && worn !== 'none') {
              const loose = worn === 'relaxed' ? .008 : 0, gather = worn === 'ruched' ? ruche(belly.angle(p), p.y) : 0;
              belly.span(p, loose + share * gather + out, Math.max(share, over));
            }
            if (over) waistband?.clear(p, 0, over);
            position.setXYZ(i, p.x, p.y, p.z);
          }
          geometry.computeVertexNormals();
        }
        const interior = simple ? inset : yield* tailor(figure, geometry, inset, level, slot, main, edging, Boolean(trim), panel && { panel });
        if (slot === 'bottom' && figure.meta.stage === 'adult') closeFork(figure, geometry);
        if (slot === 'top' && !simple) evenHem(figure.skeleton, geometry, interior);
        // The front of the waist: the hems of the legs go with one thigh each, and at the back the shirt hangs from the hips.
        if (slot === 'bottom' && !simple) {
          const { position } = geometry.attributes, low = waist(figure) - .08;
          evenHem(figure.skeleton, geometry, interior.map((d, i) => position.getY(i) > low ? d : 1), worldPoint(figure.bones.thigh_l).z - .02);
        }
        // Plain cloth stays as it was cut. A figure of a crowd moves its joints alone, and would sit in what hangs on someone who stands.
        const hung = simple || slot !== 'bottom' || figure.meta.stage !== 'adult' ? [] : [hangSeat(figure, geometry, interior)];
        const mesh = bindGarment(figure, own(geometry), material, { lod: level });
        // A coat lies on the lap as the cloth is drawn there, not as it hangs on someone who stands.
        for (const part of hung) {
          lapShapes.set(mesh, part.lap);
          if (!(figure.pregnancy > 0)) part.settleOn(plainLap(figure, body, mesh, length.length > 0, recipe));
        }
        if (slot !== 'bottom' && !simple) arms[level].push(later(() => sleeveFit(figure, mesh, interior)));
        fits[level].push(...hung);
        if (!simple && settle && figure.atLeast('cloth', 'draped')) fits[level].push(later(() => panelFit(figure, mesh, interior, slot)));
        if (slot === 'bottom') yield* highFront(figure, recipe, body, level, material, main, own);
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
    }, { dye: color }),
  };
}

const share = (value, fallback) => {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value <= .2 || value > 1) throw new RangeError('Expected a length above 0.2 and up to 1');
  return value;
};

function bottom(full) {
  return (figure, body, { leg }, recipe, worn) => {
    const onArm = armTest(figure, body);
    const length = full ? limbLength(figure, 'calf_', 'foot_', ankleShare(recipe))
      : limbLength(figure, 'thigh_', 'calf_', share(leg, .6));
    const belt = waist(figure);
    // The top and bottom meet on the very same edges. A skin triangle
    // straddling this line lies under the outfit but neither part alone.
    const paired = hasTop(recipe), low = dip(figure, worn);
    const underBelt = new Uint8Array(body.geometry.attributes.position.count), kept = full || figure.meta.stage !== 'adult' ? null : new Float32Array(underBelt.length), hip = worldPoint(figure.bones.thigh_l);
    function cover(p, i) {
      if (onArm(i)) return -1;
      const edge = low ? belt - low(p) : belt;
      if (Math.abs(edge - p.y) < .08) underBelt[i] = 1;
      // The lap of a sitter who leans far forward, or who has a fold at the belly, sinks into the front of the thigh further up.
      else if (kept) kept[i] = MathUtils.lerp(.09, .035, MathUtils.smoothstep(p.z - hip.z, .03, .08)) * outsideThigh(p.x, p.z, hip);
      // Give the front of the short hem a little extra length where
      // the thigh meets a leaning trunk. Leave room behind the knee.
      const drop = full ? 0 : .012 * MathUtils.smoothstep(p.z, .04, .13);
      return Math.min(edge - p.y, length(p) + drop);
    }
    const panel = panelCut(figure, worn, full ? .030 : .016);
    // At a bare waist a long triangle can straddle the belt. Tucking its
    // lower corner immediately dents the belly above the cloth, and rounding
    // the open edge can leave a gap. Keep a row of skin inside the band.
    if (!paired && figure.atLeast('skin', 'mapped')) {
      return { cover, reserve: i => underBelt[i] ? .03 : kept?.[i] ?? 0, settle: full, panel };
    }
    return { cover, underBelt: paired ? underBelt : null, reserve: i => kept?.[i] ?? 0, settle: full, panel };
  };
}

function top(full, jacket = false) {
  return (figure, body, { sleeve }, recipe, worn) => {
    const onArm = armTest(figure, body), chin = headTest(figure, body), watches = watchedWrists(recipe), casts = castWrists(recipe);
    // Down to the wrist, or to the watch on it. Over a cast it is pushed up above the elbow.
    const long = full && ['wrist_l', 'wrist_r'].map(wrist => casts.has(wrist) ? limbLength(figure, 'upperarm_', 'lowerarm_', .8) : limbLength(figure, 'lowerarm_', 'hand_', watches.has(wrist) ? .83 : jacket ? .97 : .95));
    const length = full ? p => long[p.x > 0 ? 0 : 1](p)
      : limbLength(figure, 'upperarm_', 'lowerarm_', share(sleeve, .74));
    const hem = waist(figure), low = dipBelow(figure, recipe), neck = worldPoint(figure.bones.neck_01);
    // Over a bump the hem hangs down over the waistband, most of all in front.
    const longer = p => .45 + .55 * ahead(figure, p);
    const drop = jacket || worn === 'none' ? 0 : hemDrop(figure) * (low ? 1.2 : 2.5), edge = p => hem - (low ? low(p) : 0);
    // A band below the bump has its button and fly there, one over it is flat.
    const hangs = drop && Object.assign(p => Math.min(1, hemDrop(figure) / .035) * longer(p) * (1 - MathUtils.smoothstep(p.y - edge(p), .01, .06)), { over: p => low ? .021 + .017 * MathUtils.smoothstep(p.y - edge(p), -.032, -.004) : .013 });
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
      return Math.min(p.y - hem + (low ? low(p) : 0) + (drop && drop * longer(p)), depth, end);
    }
    return { cover, atCollar, settle: !jacket, hangs: hangs || undefined, reserve: i => full && onArm(i) ? bared : 0 };
  };
}

export const basics = includePatterns({
  shoes,
  basic_shorts: garment('bottom', '#2f3b4c', bottom(false), { length: ['leg'] }),
  basic_top: garment('top', '#8fa3b5', top(false), { length: ['sleeve'] }),
  long_sleeve: garment('top', '#90402e', top(true), { trim: '#382932' }),
  trousers: garment('bottom', '#24334c', bottom(true), { trim: '#172135' }),
  jacket: garment('outerwear', '#1d5052', top(true, true), { trim: '#0e2931' }),
});
