// Solved cloth to show again. While a clip repeats, its cloth does so too, and
// one round of what the solver wrote into the meshes stands in for the rest.

import { finish } from '../shared/pose-grid.mjs';
import { laidOver } from './cloth.mjs';

// Samples of a full tape lie at most this far apart, in frames of its clip.
const gap = 2;
// They are kept as how far something has moved from rest, up to two metres
// either way in steps of a sixteenth of a millimetre.
const grain = 2 ** -14, most = 32767;

//
// What a figure wears over its clothes follows from its pose alone, so it can come
// from a tape while the clothes below do not.
export function createTapes(meshes) {
  // `at` lists where in the arrays something moves, in the order it was found.
  const over = new Set(laidOver(meshes)), parts = meshes.map(mesh => {
    const { position, normal } = mesh.geometry.attributes;
    return { over: over.has(mesh), attributes: [position, normal].filter(Boolean), since: position.version, rest: null, known: new Uint8Array(position.count), at: new Uint32Array(0) };
  });
  for (const part of parts) part.rest = part.attributes.map(({ array }) => array.slice());
  // What the solver left in the meshes while something else is shown there.
  let own = null;

  function look(part) {
    const { attributes: [{ array: p, version }, normals], rest: [r, m], known } = part, n = normals?.array, found = [];
    if (version === part.since) return;
    for (let i = 0, o = 0; i < known.length; i++, o += 3) if (!known[i] && (p[o] !== r[o] || p[o + 1] !== r[o + 1] || p[o + 2] !== r[o + 2] || n && (n[o] !== m[o] || n[o + 1] !== m[o + 1]))) {
      known[i] = 1;
      found.push(o, o + 1, o + 2);
    }
    if (!found.length) return;
    const at = new Uint32Array(part.at.length + found.length);
    at.set(part.at);
    at.set(found, part.at.length);
    part.at = at;
  }
  const read = ({ at }, from) => from.map(array => {
    const values = new Float32Array(at.length);
    for (let k = 0; k < at.length; k++) values[k] = array[at[k]];
    return values;
  });
  // A sample of a part: how far everything in it that moves is from rest. What
  // is found later was at rest here.
  const sample = ({ at, attributes, rest }) => attributes.map(({ array }, s) => {
    const values = new Int16Array(at.length), from = rest[s];
    for (let k = 0; k < at.length; k++) values[k] = Math.max(-most, Math.min(most, Math.round((array[at[k]] - from[at[k]]) / grain)));
    return values;
  });

  return {
    get bytes() { return parts.reduce((sum, { at }) => sum + 4 * at.length, 0); },
    // A tape for a clip of so many frames. Moments on it run from 0 to 1, where a
    // `loop` goes on at 0.
    tape(frames, loop = true) {
      frames = Math.max(8, Math.ceil(frames));
      const cells = [];
      let taken = [];
      return {
        frames,
        full: false,
        record(at) { finish(this.recording(at)); },
        // The same in short steps.
        * recording(at) {
          const cell = Math.min(frames - 1, Math.floor(at * frames)), values = [];
          if (this.full || cells[cell]) return;
          for (const part of parts) {
            look(part);
            values.push(sample(part));
            yield;
          }
          cells[cell] = { at, values };
          taken = Object.values(cells);
          this.full = taken.every(({ at }, i) => (i + 1 < taken.length ? taken[i + 1].at : loop ? taken[0].at + 1 : 1) - at <= gap / frames);
        },
        // The two samples around a moment and how far it is between them.
        around(at) {
          const next = taken.findIndex(sample => sample.at > at), a = taken.at(next < 0 ? -1 : next - 1), b = next < 0 && !loop ? a : taken[Math.max(0, next)], turn = v => v - Math.floor(v);
          return [a.values, b.values, a === b ? 0 : turn(at - a.at) / turn(b.at - a.at)];
        },
      };
    },
    // Show moments of tapes, each with its share. What is left of a whole goes
    // to the cloth as it lies in the meshes now. What is worn over it has an
    // `over` of its own.
    play(list, over = list) {
      const [below, above] = [list, over].map(list => {
        const left = Math.max(0, 1 - list.reduce((sum, { share }) => sum + share, 0));
        return { shows: list.map(({ tape, at, share }) => [...tape.around(at), share]), left: left < 1e-6 ? 0 : left };
      });
      own ??= parts.map(part => read(part, part.attributes.map(({ array }) => array)));
      parts.forEach(({ attributes, at, rest, over }, p) => {
        const { shows, left } = over ? above : below;
        if (at.length && shows.length) attributes.forEach((attribute, s) => {
          const { array } = attribute, still = rest[s];
          shows.forEach(([from, to, t, share], turn) => {
            const a = from[p][s], b = to[p][s], known = Math.min(a.length, b.length), keep = turn ? 1 : left, u = share * (1 - t) * grain, v = share * t * grain;
            for (let k = 0; k < known; k++) {
              const o = at[k];
              array[o] = keep * array[o] + share * still[o] + u * a[k] + v * b[k];
            }
            for (let k = known; k < at.length; k++) {
              const o = at[k];
              array[o] = keep * array[o] + share * still[o] + u * (a[k] ?? 0) + v * (b[k] ?? 0);
            }
          });
          attribute.needsUpdate = true;
        });
      });
    },
    // The solver goes on from its own cloth. Call this before every step.
    restore() {
      own?.forEach((values, p) => values.forEach((from, s) => {
        const { attributes, at } = parts[p], { array } = attributes[s];
        for (let k = 0; k < at.length; k++) array[at[k]] = from[k];
        if (at.length) attributes[s].needsUpdate = true;
      }));
      own = null;
    },
  };
}
