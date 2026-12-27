// Eyes that differ from each other or show how somebody feels: two colours, a
// turned eye, a drooping lid, a clouded lens, red eyes and dark circles.
import { finite } from '../math.mjs';
import { definePlugin } from '../plugins.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { darkCircles } from './conditions/circles.mjs';
import { wholeGlint } from './conditions/glint.mjs';
import { otherIris } from './conditions/iris.mjs';
import { layEye, liveEyes } from './conditions/layer.mjs';
import { cloudedLens, lensTone } from './conditions/lens.mjs';
import { soreLids } from './conditions/lidskin.mjs';
import { droop, foldLid, liftBrow } from './conditions/ptosis.mjs';
import { redden } from './conditions/redden.mjs';
import { irisTone } from './pigment.mjs';

export { redden };

/** The furthest that one eye may turn away from the other, in degrees. */
export const SQUINT = Object.freeze({ yaw: 25, pitch: 15 });

function fields(value, names, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected ' + label + ' as an object');
  for (const name of Object.keys(value)) if (!names.includes(name)) throw new RangeError('Unknown field ' + name + ' of ' + label + ', not one of ' + names.join(', '));
  return value;
}
function within(value, low, high, label) {
  if (finite(value, label) < low || value > high) throw new RangeError('Expected ' + label + ' from ' + low + ' to ' + high);
  return value;
}
function side(value, label) {
  if (value !== 'l' && value !== 'r') throw new RangeError('Expected ' + label + ".eye as 'l' or 'r', the figure's own left or right");
  return value;
}
const both = (value, label) => {
  const { l = 0, r = 0 } = typeof value === 'number' ? { l: value, r: value } : fields(value, ['l', 'r'], label);
  return { l: within(l, 0, 1, label + '.l'), r: within(r, 0, 1, label + '.r') };
};

/** Check the options and leave out whatever is at its neutral value. */
export function readConditions(options = {}) {
  const { heterochromia, strabismus, ptosis, cataract, bloodshot, circles } = fields(options, ['heterochromia', 'strabismus', 'ptosis', 'cataract', 'bloodshot', 'circles'], 'eyeConditions'), out = {};
  if (heterochromia !== undefined) {
    const { eye, irisHex, sector } = fields(heterochromia, ['eye', 'irisHex', 'sector'], 'heterochromia');
    if (typeof irisHex !== 'string' || !/^#[0-9a-f]{6}$/i.test(irisHex)) throw new TypeError('Expected heterochromia.irisHex as #rrggbb');
    out.heterochromia = { eye: side(eye, 'heterochromia'), irisHex };
    if (sector !== undefined) {
      const { at = 0, width = 60 } = fields(sector, ['at', 'width'], 'heterochromia.sector');
      out.heterochromia.sector = { at: finite(at, 'heterochromia.sector.at'), width: within(width, 0, 360, 'heterochromia.sector.width') };
      if (!width) delete out.heterochromia;
      else if (width === 360) delete out.heterochromia.sector;
    }
  }
  if (strabismus !== undefined) {
    const { eye, yaw = 0, pitch = 0 } = fields(strabismus, ['eye', 'yaw', 'pitch'], 'strabismus');
    side(eye, 'strabismus');
    within(yaw, -SQUINT.yaw, SQUINT.yaw, 'strabismus.yaw');
    within(pitch, -SQUINT.pitch, SQUINT.pitch, 'strabismus.pitch');
    if (yaw || pitch) out.strabismus = { eye, yaw, pitch };
  }
  if (ptosis !== undefined) {
    const { eye, amount = .5 } = fields(ptosis, ['eye', 'amount'], 'ptosis');
    side(eye, 'ptosis');
    if (within(amount, 0, 1, 'ptosis.amount')) out.ptosis = { eye, amount };
  }
  for (const [name, value] of Object.entries({ cataract, bloodshot })) if (value !== undefined) {
    const { l, r } = both(value, name);
    if (l || r) out[name] = { l, r };
  }
  if (circles !== undefined && within(circles, 0, 1, 'circles')) out.circles = circles;
  return out;
}

/**
 * Give an adult eyes that differ. Left and right are the figure's own.
 *
 * - `heterochromia: { eye, irisHex, sector: { at, width } }`: another colour in one iris, or in a
 *   sector of it, in degrees clockwise from the top as seen from the front.
 * - `strabismus: { eye, yaw, pitch }`: one eye turned away in degrees, yaw to the figure's left and
 *   pitch downwards, as everywhere. The other eye still meets the target.
 * - `ptosis: { eye, amount }`: a drooping upper lid.
 * - `cataract: { l, r }`: a clouded lens.
 * - `bloodshot`: red eyes, one number or `{ l, r }`.
 * - `circles`: dark skin under both eyes.
 */
export function eyeConditions(options) {
  const { heterochromia, strabismus, ptosis, cataract, bloodshot, circles } = readConditions(options);
  return definePlugin({
    id: 'eyes/conditions', needs: ['optics', 'skin'],
    // The resting lid is part of the face, so blinks and glances start from it and still close.
    recipe(recipe) {
      if (!ptosis) return recipe;
      const name = 'blink_' + ptosis.eye, had = recipe.morphs?.[name] ?? 0;
      return { ...recipe, morphs: { ...recipe.morphs, [name]: had + (1 - had) * droop(ptosis.amount) } };
    },
    install({ figure, recipe, own }) {
      adultsOnly(figure, 'eyeConditions');
      const undo = [], live = liveEyes(figure);
      if (live && (heterochromia || strabismus || ptosis || cataract || bloodshot || circles)) undo.push(layEye(live.material, wholeGlint));
      if (heterochromia || cataract) {
        const other = heterochromia && otherIris(heterochromia), tone = irisTone(recipe.irisHex);
        if (live && other) undo.push(layEye(live.material, other.layer));
        if (live && cataract) undo.push(layEye(live.material, cloudedLens(cataract)));
        // Painted eyes have one colour for the iris and one for the pupil.
        for (const mesh of new Set(figure.lod.flat())) for (const eye of ['l', 'r']) {
          const whole = other && !heterochromia.sector && heterochromia.eye === eye;
          if (whole || cataract?.[eye]) mesh.userData.tintEye?.(eye, whole ? other.tone : tone, cataract?.[eye] ? lensTone(cataract[eye]) : undefined);
        }
      }
      if (strabismus) {
        figure.squint = { ...figure.squint, [strabismus.eye]: { yaw: strabismus.yaw, pitch: strabismus.pitch } };
      }
      if (ptosis) {
        liftBrow(figure, ptosis, dispose => own({ dispose }));
        foldLid(figure, ptosis);
      }
      if (bloodshot) {
        const red = redden(figure);
        red.set(bloodshot.l, bloodshot.r);
        undo.push(red.dispose);
        soreLids(figure, bloodshot);
      }
      if (circles) undo.push(darkCircles(figure, circles));
      return { dispose: () => undo.reverse().forEach(back => back()) };
    },
  });
}
