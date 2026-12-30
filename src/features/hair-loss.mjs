import { hairAfter, readHairLoss } from '../hair/loss.mjs';
import { defineFeature } from '../plugins.mjs';

const lost = (object, loss) => loss?.lost[/_(brows|lashes)$/.exec(object.name)?.[1]] ?? 0;

/** Hair that has fallen out, on the scalp, the face and the body. */
export const hairLoss = defineFeature({
  id: 'hair-loss', fields: ['hairLoss'], applies: () => true,
  read(recipe) {
    const loss = readHairLoss(recipe.hairLoss);
    if (loss) recipe.hair = hairAfter(recipe.hair, loss);
    return { loss };
  },
  leave: (object, { loss }) => lost(object, loss) > .97,
  dress(object, material, { loss }) {
    const bare = lost(object, loss);
    if (bare) material.opacity *= 1 - bare;
  },
  slots: ({ loss }) => ({ hairLoss: loss }),
});
