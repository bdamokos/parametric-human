/** The four joints with the largest shares among pairs of [joint, share]. Together they make one. */
export function strongest(pairs) {
  const four = [...pairs].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = four.reduce((all, [, share]) => all + share, 0);
  return four.map(([joint, share]) => [joint, share / sum]);
}

/** On the way from one such list to another. */
export function between(from, to, t) {
  const mix = new Map(from.map(([joint, share]) => [joint, share * (1 - t)]));
  for (const [joint, share] of to) mix.set(joint, (mix.get(joint) ?? 0) + share * t);
  return strongest(mix);
}

/** Tie a vertex to the strongest of these joints. */
export function tie({ skinIndex, skinWeight }, i, pairs) {
  const four = strongest(pairs);
  for (let k = 0; k < 4; k++) {
    skinIndex.setComponent(i, k, four[k]?.[0] ?? 0);
    skinWeight.setComponent(i, k, four[k]?.[1] ?? 0);
  }
}
