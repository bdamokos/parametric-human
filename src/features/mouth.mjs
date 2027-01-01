import { createMouth } from '../mouth.mjs';
import { HALVES } from '../mouth/chart.mjs';
import { defineFeature } from '../plugins.mjs';
import { readSpeaking } from '../shared/speaking.mjs';

/** Lips that close and meet, a tongue that moves, and light and saliva in the mouth. */
export const mouth = defineFeature({
  id: 'mouth', fields: ['speaking'], applies: () => true,
  read: ({ speaking }) => void readSpeaking(speaking),
  expressions: meta => meta.mouth ? HALVES : [],
  * finish(figure) {
    const made = yield* createMouth(figure);
    if (!made) return;
    figure.mouth = made.state;
    return { dispose: made.dispose, express: (frame, { tongue, mouth }, joints) => made.pose(frame, tongue, mouth, joints) };
  },
});
