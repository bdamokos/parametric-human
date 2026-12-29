// Three.js sends the listed ranges of an attribute to the graphics card, or all
// of it if none are listed. Lips, lids and breath write to one skin in the same
// frame, so each adds to what the others have asked for.
const whole = new WeakSet();

// `ranges` lists [start, count] in array elements. Without it everything counts as new.
export function upload(attribute, ranges) {
  const { updateRanges } = attribute;
  if (!ranges) {
    whole.add(attribute);
    attribute.clearUpdateRanges();
    attribute.onUpload(() => whole.delete(attribute));
  } else if (!whole.has(attribute)) for (const [start, count] of ranges) {
    const known = updateRanges.find(range => start <= range.start + range.count && range.start <= start + count);
    if (known) {
      const end = Math.max(known.start + known.count, start + count);
      known.start = Math.min(known.start, start);
      known.count = end - known.start;
    } else attribute.addUpdateRange(start, count);
  }
  attribute.needsUpdate = true;
}

// The array ranges that hold the given points, joined across small gaps.
export function ranges(ids) {
  const list = [];
  for (const id of ids.toSorted((a, b) => a - b)) {
    const last = list.at(-1);
    if (last && id - last[1] < 64) last[1] = id;
    else list.push([id, id]);
  }
  return list.map(([from, to]) => [3 * from, 3 * (to - from + 1)]);
}
