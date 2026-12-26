// What holds on to the skin of a figure, also when it is put on after the figure was
// made. The assembly takes the hook of createHeld once. Without parts it does nothing.
import { finish } from './pose-grid.mjs';

const records = new WeakMap();

export function createHeld(figure) {
  const parts = [];
  let built = false, shown = 0;
  records.set(figure, {
    /** Add { ready, follow, dispose }. `ready` is a generator that runs on the finished skin. Returns its removal. */
    add(part) {
      if (built) {
        finish(part.ready());
        part.follow(shown);
      }
      parts.push(part);
      return () => {
        const i = parts.indexOf(part);
        if (i < 0) return;
        parts.splice(i, 1);
        part.dispose();
      };
    },
  });
  const follow = () => { for (const part of parts) part.follow(shown); };
  return {
    * ready() {
      built = true;
      for (const part of [...parts]) {
        yield* part.ready();
        part.follow(shown);
        yield;
      }
    },
    // The gaze and the lids may bring an expression without a new pose.
    follow,
    update() { if (built) follow(); },
    get afterPose() { return parts.length ? () => follow() : undefined; },
    setLOD(level) {
      shown = level;
      if (built) follow();
    },
    dispose() { for (const part of parts.splice(0).reverse()) part.dispose(); },
  };
}

export function holdOn(figure, part) {
  const record = records.get(figure);
  if (!record) throw new TypeError('Expected a figure from assembleHuman');
  return record.add(part);
}
