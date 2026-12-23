// Solved cloth to show again. While a clip repeats, its cloth does so too, and
// one round of what the solver wrote into the meshes stands in for the rest.

// Samples of a full tape lie at most this far apart, in frames of its clip.
const gap = 2;

export function createTapes(meshes) {
  // `at` lists where in the arrays something moves, in the order it was found.
  const parts = meshes.map(({ geometry: { attributes: { position, normal } } }) => ({
    attributes: [position, normal].filter(Boolean), since: position.version, rest: null, known: new Uint8Array(position.count), at: new Uint32Array(0),
  }));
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
    if (found.length) part.at = Uint32Array.from([...part.at, ...found]);
  }
  const read = ({ at }, from) => from.map(array => {
    const values = new Float32Array(at.length);
    for (let k = 0; k < at.length; k++) values[k] = array[at[k]];
    return values;
  });
  // What was found later was at rest in the samples from before.
  function fill(values, part) {
    const have = values[0].length;
    if (have === part.at.length) return values;
    return values.map((old, s) => {
      const all = read(part, part.rest)[s];
      all.set(old);
      return all;
    });
  }

  return {
    get bytes() { return parts.reduce((sum, { at }) => sum + 8 * at.length, 0); },
    // A tape for a clip of so many frames. Moments on it run from 0 to 1.
    tape(frames) {
      frames = Math.max(8, Math.ceil(frames));
      const cells = [];
      let taken = [];
      return {
        full: false,
        record(at) {
          const cell = Math.min(frames - 1, Math.floor(at * frames));
          if (this.full || cells[cell]) return;
          parts.forEach(look);
          cells[cell] = { at, values: parts.map(part => read(part, part.attributes.map(({ array }) => array))) };
          taken = Object.values(cells);
          this.full = taken.every(({ at }, i) => (i + 1 < taken.length ? taken[i + 1].at : taken[0].at + 1) - at <= gap / frames);
        },
        // The two samples around a moment and how far it is between them.
        around(at) {
          const next = taken.findIndex(sample => sample.at > at), a = taken.at(next < 0 ? -1 : next - 1), b = taken[Math.max(0, next)], turn = v => v - Math.floor(v);
          for (const sample of [a, b]) sample.values = sample.values.map((values, p) => fill(values, parts[p]));
          return [a.values, b.values, a === b ? 0 : turn(at - a.at) / turn(b.at - a.at)];
        },
      };
    },
    // Show moments of tapes, each with its share. What is left of a whole goes
    // to the cloth as it lies in the meshes now.
    play(list) {
      const shows = list.map(({ tape, at, share }) => [...tape.around(at), share]);
      let left = Math.max(0, 1 - list.reduce((sum, { share }) => sum + share, 0));
      if (left < 1e-6) left = 0;
      own ??= parts.map(part => read(part, part.attributes.map(({ array }) => array)));
      parts.forEach(({ attributes, at }, p) => {
        if (at.length) attributes.forEach((attribute, s) => {
          const { array } = attribute;
          shows.forEach(([from, to, t, share], turn) => {
            const a = from[p][s], b = to[p][s], keep = turn ? 1 : left, u = share * (1 - t), v = share * t;
            for (let k = 0; k < at.length; k++) {
              const o = at[k];
              array[o] = keep * array[o] + u * a[k] + v * b[k];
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
