import { singleBeard } from '../body-hair/beard.mjs';
import { bodyHair as grow } from '../body-hair/index.mjs';
import { defineFeature } from '../plugins.mjs';

/** Hair on the body of an adult, what a razor leaves of it, and beards that are so thin that each hair shows. */
export const bodyHair = defineFeature({
  id: 'body-hair', fields: ['bodyHair', 'shaving'], needs: ['skin'],
  applies: ({ adult }) => adult, refuse: 'Body hair and shaving are for adult figures',
  plugins: recipe => [grow(recipe), singleBeard(recipe)].filter(Boolean),
});
