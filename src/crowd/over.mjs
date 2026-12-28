// What a figure wears over its clothes, such as a lab coat. It lies on them in
// one pose, takes a while to lay, and has to be laid again once the bones have
// moved without setPose().
import { motionStates } from '../shared/cloth.mjs';
import { finish } from '../shared/pose-grid.mjs';

export const overClothes = human => ({
  get any() { return !!motionStates.get(human)?.over; },
  lay() { finish(this.laying()); },
  // The same in short steps. The figure has to keep still until the last.
  * laying() {
    const state = motionStates.get(human);
    yield* state?.over?.laying(state.level()) ?? [];
  },
  // Whether it stays as it is when setPose() is called.
  hold(on) {
    const over = motionStates.get(human)?.over;
    if (over) over.held = on;
  },
  // Pose the figure without it.
  bare(work) {
    this.hold(true);
    try { return work(); } finally { this.hold(false); }
  },
});
