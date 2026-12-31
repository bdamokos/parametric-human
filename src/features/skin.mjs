import { contract } from '../contract.mjs';
import { fittedPositions } from '../garment.mjs';
import { releaseShared, shareGeometry } from '../geometry.mjs';
import { defineFeature } from '../plugins.mjs';
import { movingArmShaft } from '../shared/arm-shaft.mjs';
import { passCover, whatIsLeft } from '../shared/own-geometry.mjs';
import { shoulderGirdle } from '../shared/shoulder-girdle.mjs';
import { installSkin, personOf, skinTraits } from '../skin.mjs';
import { askPatches } from '../skin/extra.mjs';
import { tattooing } from '../skin/ink.mjs';
import { isAdultMark } from '../skin/marks.mjs';
import { living } from '../skin/tone.mjs';

/** Pores, lines, blood, marks and veins in the skin. */
export const skin = defineFeature({
  id: 'skin', fields: ['skin'], applies: () => true,
  read: {
    marks({ skin, age }, { adult }) {
      const mark = (Array.isArray(skin?.marks) ? skin.marks : []).find(mark => isAdultMark(mark?.id));
      if (mark && (!adult || age < contract.chest.adultFrom)) throw new RangeError(mark.id + ' is for adult figures');
    },
    skin({ skin, age }, facts) {
      const { adult, meta, given } = facts;
      if (!adult && skin?.cellulite) throw new RangeError('Body fat, buttocks and cellulite are for adult figures');
      // Freckles and moles follow from the person, whoever dresses them.
      const traits = skinTraits(skin, personOf(given));
      tattooing.adults(traits.tattoos, meta.stage, age);
      facts.living = living;
      return { traits };
    },
  },
  surface: {
    // The skin of a free upper arm rolls with the shaft. This is ready before the
    // hooks of the other features and goes last, so clothes that changed
    // this copy have undone that by then. The skin that clothes hid before is
    // back as well.
    * arms(figure, { adult }) {
      if (!adult || figure.level.parts.motion === 'joints') return;
      const undo = [];
      return {
        // Garments take their fit from the bind surface, so this waits for them.
        * ready() {
          for (const mesh of figure.lod.flat()) {
            if (mesh.material.name !== contract.asset.materials.skin) continue;
            const source = mesh.geometry, shaft = movingArmShaft(source.attributes, figure.skeleton, fittedPositions(mesh));
            if (!shaft) continue;
            const geometry = mesh.geometry = shareGeometry(source);
            geometry.setAttribute('skinIndex', shaft.joints);
            geometry.setAttribute('skinWeight', shaft.weights);
            passCover(source.attributes, geometry.attributes);
            const release = shoulderGirdle(figure.skeleton).fitShaft(shaft.update);
            undo.push(() => {
              release();
              if (mesh.geometry === geometry) mesh.geometry = whatIsLeft(source);
              releaseShared(geometry, source);
            });
            yield;
          }
        },
        dispose() { for (const back of undo.reverse()) back(); },
      };
    },
    * skin(figure, { meta, identity, years, recipe, plugins, paints }, { traits }) {
      const patches = askPatches(plugins.filter(plugin => plugin.skin), { figure, recipe, meta });
      const surface = yield* installSkin(figure, {
        traits, identity, years, patches, sore: paints.length ? (mesh, skin) => paints.flatMap(paint => paint(mesh, skin)) : undefined,
        paint: tone => plugins.flatMap(plugin => plugin.paint?.({ figure, recipe, tone }) ?? []),
      });
      if (surface) figure.skin = surface;
      return surface;
    },
  },
  seal: figure => figure.skin?.seal?.(),
});
