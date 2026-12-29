import { defineFeature } from '../plugins.mjs';
import { createPoseBridge } from '../pose-bridge.mjs';

export const poser = defineFeature({
  id: 'poser',
  applies: ({ adult }) => adult,
  poseBridge(figure, fitted) {
    // Pose a copy of the joints while the figure and its clothes stay in place.
    figure.createPoser = copy => createPoseBridge({ lod: [[]], nativeHeight: figure.nativeHeight, ...copy }, fitted);
  },
});
