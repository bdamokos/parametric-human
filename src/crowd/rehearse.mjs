// Works out the cloth of a figure before anybody sees it: the folds of every
// clip, and one round of each that repeats, or of all if the figure wears
// something `over` its clothes, which is then shown from a tape. A
// little of that per picture, while the double stands in for the figure.
import { motionStates } from '../shared/cloth.mjs';

// `clips` are those the figure can play, as the crowd has them in `person`.
// `alone(work)` runs something with the figure out of its seat, where it goes
// back to once that returns true. `play(scene)` has it do what `scene` says, away
// from everybody, and not what its member does, and `put(seconds)` puts it where
// it is in there. `tapes()` are those
// of the level on display, without any if nothing swings, and `show(tape, at)`
// has the cloth lie as it does there for a moment.
export function createRehearsal(human, { clips, person, flow, over, put, settles, tapes, pose, alone, play }) {
  const state = motionStates.get(human), done = new Map(), looks = new Set();
  // What is under way, and whether the figure has to be left alone for it.
  let task = null, busy = false, until = null, heard = true;

  // Every moment of the clip that the double was recorded at.
  function* folds(clip, level) {
    const { duration, frames, loop } = person.clips[clip], spans = loop ? frames : Math.max(1, frames - 1);
    const poses = Array.from({ length: spans + !loop }, (_, f) => () => pose({ clip, at: Math.min(duration * f / spans, duration * (1 - 1e-6)) }));
    yield* state.ahead(level, poses, { still: true, known: looks.has(level) });
    looks.add(level);
  }
  // The clip as somebody goes through it who walks straight on: a run-up, and
  // then once round. Without a `flow` nothing swings.
  function* round(clip, tape) {
    const { duration, loop, speed = 0 } = person.clips[clip], { steps: pace = 60 } = clips[clip], samples = Math.floor(tape.frames / 2) + (loop ? 1 : 2), spans = loop ? samples : samples - 1;
    play({ list: t => [{ clip, at: loop ? t - Math.floor(t / duration) * duration : Math.max(0, Math.min(duration * (1 - 1e-6), t)), share: 1 }], way: t => t * speed });
    flow?.restart();
    for (let n = flow ? Math.ceil(settles * pace) : 0; n; n--) {
      flow.swing(-n / pace);
      yield;
    }
    const gap = duration / spans, parts = flow ? Math.ceil(gap * Math.max(5, pace) - 1e-6) : 1;
    for (let k = 0; k < samples; k++) {
      if (k) for (let n = 1; n < parts; n++) {
        flow.swing((k - 1 + n / parts) * gap);
        yield;
      }
      busy = true;
      if (flow) yield* flow.laying(k * gap);
      else put(k * gap);
      yield* over.laying();
      yield* tape.recording(Math.min(k / spans, 1 - 1e-6));
      busy = false;
      yield;
    }
    // Code runs slowly the first few times, so have those over with, too.
    for (const at of [.2, .4, .6, .8]) {
      tapes().show(tape, at);
      yield;
    }
  }

  const begun = level => { if (!done.has(level)) done.set(level, { folds: new Set(), rounds: new Set() }); return done.get(level); };
  const goes = clip => tapes() && (person.clips[clip].loop || over.any);
  // What to do next: the clip that plays now comes first, and the others only
  // once there is `time`.
  function next(level, now, shown, time) {
    const { folds: folded, rounds } = begun(level), names = Object.keys(clips).sort((a, b) => now.includes(b) - now.includes(a));
    const fold = clip => !folded.has(clip) && (!shown || looks.has(level) && clips[clip].baked) && { level, clip, kind: 'folds', begin: () => folds(clip, level) };
    const turn = clip => !shown && goes(clip) && !rounds.has(clip) && { level, clip, kind: 'rounds', begin: () => round(clip, tapes().get(clip)) };
    for (const some of [names.filter(name => now.includes(name)), time ? names : []]) for (const kind of [fold, turn]) for (const clip of some) {
      const found = kind(clip);
      if (found) return found;
    }
    return null;
  }
  function step() {
    const { value, done: over } = state.quietly(() => (task.work ??= task.begin()).next());
    if (over) {
      if (task.kind === 'rounds') play(null);
      begun(task.level)[task.kind].add(task.clip);
      task = null;
    } else if (value) {
      const own = until = value.then(() => { if (until === own) until = null; });
      heard = false;
      setTimeout(() => { heard = true; });
      return false;
    }
    return true;
  }
  // Folds pose the figure and give it back at the end of a turn, or of a look
  // that takes more than one. A round keeps it.
  function go(work) {
    if (task.kind === 'rounds') work();
    else alone(() => {
      try { work(); } finally { busy = !state.quietly(state.back); }
      return !busy;
    });
  }
  const settle = () => { while (busy) go(step); };
  function stop() {
    settle();
    if (task?.kind === 'rounds') {
      play(null);
      flow?.restart();
      task = null;
    }
  }
  state.pause = settle;

  return {
    // Whether these clips can be shown.
    ready(names, level) {
      const { folds: folded, rounds } = begun(level);
      return names.every(clip => folded.has(clip) && (!goes(clip) || rounds.has(clip)));
    },
    // Go on until `end`, for a step at least. False if there is nothing to do right now.
    // `names` are the clips that play now, and nothing but folds goes on for a
    // figure that is `shown`. The other clips wait until there is `time`.
    next(level, names, shown, end, time = true) {
      // Pictures made one after the other in a plain loop would never hear from
      // a worker, so there it goes on by itself.
      if (until && heard) return false;
      until = null;
      if (task && (task.level !== level || shown && task.kind === 'rounds')) stop();
      if (task && task.level !== level) task = null;
      if (task && !time && !names.includes(task.clip) && !busy) return false;
      task ??= next(level, names, shown, time);
      if (!task) return false;
      go(() => { while (step() && task && performance.now() < end); });
      return true;
    },
    stop,
    dispose() {
      stop();
      state.pause = () => {};
    },
  };
}
