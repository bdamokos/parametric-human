// Crying: eyes that fill, tears that run down the face and skin that reddens.
import { eyeShape } from '../optics/anatomy.mjs';
import { finite } from '../math.mjs';
import { wholeGlint } from '../optics/conditions/glint.mjs';
import { layEye, liveEyes } from '../optics/conditions/layer.mjs';
import { redden } from '../optics/conditions/redden.mjs';
import { definePlugin } from '../plugins.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { skinFields } from '../skin/fields.mjs';
import { noseTip, tearPaths } from './path.mjs';
import { dry, planTracks, readTears } from './plan.mjs';
import { flush, tearLayer, tearUniforms } from './shader.mjs';

export { readTears };

/**
 * A figure that can cry. The `tears` entry of a pose says how much, from 0 to 1 in
 * `level`. `seed` varies the way that the tears take over the skin.
 */
export const crying = (options = {}) => {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('Expected the options of crying as an object');
  const { seed = 1, ...rest } = options;
  for (const name of Object.keys(rest)) throw new RangeError('Unknown option ' + name + ' for crying, which takes seed');
  if (!Number.isInteger(finite(seed, 'seed')) || seed < 0) throw new RangeError('Expected seed as a whole number from 0');
  return definePlugin({
    id: 'crying', needs: ['skin', 'optics'],
    install({ figure }) {
      adultsOnly(figure, 'Crying');
      const body = figure.lod[0].find(mesh => mesh.name === 'LOD0_body' && skinFields(mesh).place), { eyes } = figure.meta;
      const rich = body && eyes && figure.skin?.extend, weights = rich && [...body.morphTargetInfluences];
      const eyesRed = redden(figure), live = liveEyes(figure);
      let uniforms, lengths = null, release;
      // Full eyes mirror a window as one soft pane, unless another plugin has seen to that.
      function mirror(wet) {
        if (wet && !release && live && !live.material.userData.layers.includes(wholeGlint)) release = layEye(live.material, wholeGlint);
        if (!wet) release = release?.();
      }
      // Nothing is added to the skin until the first tear.
      function begin() {
        uniforms = tearUniforms();
        uniforms.tearEye.value.set(...eyes.l, 0);
        uniforms.tearNose.value.copy(noseTip(body, eyes));
        uniforms.tearFair.value = Math.max(0, 1 - Math.max(0, figure.skin.tone.melanin - .25) / 1.2);
        uniforms.tearBlood.value.fromArray(flush(figure.skin.tone.melanin));
        const paths = tearPaths(body, weights, eyes, eyeShape(eyes).radius, seed);
        lengths = paths?.map(({ length }) => length) ?? [0, 0, 0, 0];
        paths?.forEach(({ points }, k) => points.forEach((p, j) => uniforms.tearPath.value[k * points.length + j].set(p.x, p.y, p.z, p.width)));
        figure.skin.extend({ ...tearLayer(uniforms), prepare(mesh, zones, material) {
          // Any clear coat at all brings its code. The shader sets how much there is.
          material.clearcoat ||= 1e-4;
        } });
      }
      return {
        update(entry) {
          const state = readTears(entry.tears);
          figure.welling = state.pool;
          mirror(!dry(state));
          eyesRed.set(.8 * state.redness);
          if (!rich || !uniforms && dry(state)) return;
          if (!uniforms) begin();
          uniforms.tearEye.value.w = state.redness;
          planTracks(state, lengths, seed).forEach(({ reach, width, at, size, end, whole, start }, k) => {
            uniforms.tearRun.value[k].set(reach, width, end, reach > 0 ? lengths[k] : 0);
            uniforms.tearDrop.value[k].set(at, size, whole, start);
          });
          return { tears: state };
        },
        dispose() {
          delete figure.welling;
          mirror(false);
          eyesRed.dispose();
        },
      };
    },
  });
};
