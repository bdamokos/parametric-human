// Beards that have not closed. Cards with tufts would stand in them as islands,
// so the layer that draws the hair of the body draws them hair by hair.
import { Color, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { standsSingly } from '../facial-hair.mjs';
import { definePlugin } from '../plugins.mjs';
import { thinBeard } from './grow.mjs';
import { expectAdult, growHair } from './index.mjs';
import { greyOf } from './people.mjs';
import { below, beneath, shade } from './shade.mjs';

/** The plugin that draws the hairs of a beard so thin that they show one by one, or null. */
export function singleBeard({ facialHair, hair, age }) {
  const style = typeof facialHair === 'string' ? { id: facialHair } : facialHair;
  if (!style || !standsSingly(style)) return null;
  return definePlugin({
    id: 'single-beard', families: ['female', 'male'],
    install(context) {
      expectAdult(context, 'Facial hair');
      const { figure, meta } = context, white = figure.years?.grey ?? 0, color = style.color ?? hair?.color ?? '#482f25';
      const eyes = new Vector3().fromArray(meta.eyes.l).lerp(new Vector3().fromArray(meta.eyes.r), .5);
      const growth = () => thinBeard({ style, eyes, female: meta.family === 'female', grey: white ? greyOf({ area: 'face', age, grey: white }) : 0, lost: figure.hairLoss?.lost.beard ?? 0 });
      const layer = growHair(context, { grow: growth(), color, name: 'beard', most: 24000 });
      if (!layer.ready) return {};
      let back;
      return {
        get hairs() { return layer.hairs; },
        * ready() {
          yield* layer.ready();
          const body = figure.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin), grow = growth();
          back = shade(body, figure.skeleton, beneath(new Color(color)), spot => {
            const hair = grow(spot);
            return hair ? below(hair) : 0;
          });
        },
        afterPose() { layer.afterPose(); },
        dispose() {
          layer.dispose();
          back?.();
        },
      };
    },
  });
}
