// A short list of figures that shows every item, instead of every combination.
//
//   for (const pick of cover({ hair: allStyles, collar: ['none', 'hood', 'scarf'], pose: Object.keys(poses) },
//     { pairs: [['hair', 'collar']] })) { ...assemble once, check everything... }
//
// Every value appears at least once and every declared pair of factors in all
// its combinations. The other factors take turns, the least used value first, so
// the list is as long as the largest factor or declared pair and one new
// hairstyle adds a few figures, not one per garment, body and pose. For a pair,
// name the few worst cases of one side (the highest collar), not all items.
//
// HUMAN_SEED=<n> deals other partners. Put a combination it finds into `fixed`.
export const seed = Number(process.env.HUMAN_SEED ?? 1);

export function cover(factors, { pairs = [], fixed = [], from = seed } = {}) {
  const names = Object.keys(factors), used = new Map(names.map(name => [name, new Map(factors[name].map(value => [value, 0]))]));
  let state = from >>> 0;
  const random = () => { state = state + 0x6d2b79f5 | 0; let t = Math.imul(state ^ state >>> 15, 1 | state); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 2 ** 32; };
  for (const [a, b] of pairs) if (!factors[a] || !factors[b]) throw new Error('No factor ' + (factors[a] ? b : a));
  const open = pairs.map(([a, b]) => ({ a, b, left: factors[a].flatMap(x => factors[b].map(y => [x, y])) }));
  const rows = [], take = row => {
    for (const name of names) used.get(name).set(row[name], (used.get(name).get(row[name]) ?? 0) + 1);
    for (const pair of open) pair.left = pair.left.filter(([x, y]) => x !== row[pair.a] || y !== row[pair.b]);
    rows.push(row);
  };
  const least = name => {
    const counts = used.get(name), low = Math.min(...factors[name].map(value => counts.get(value))), choice = factors[name].filter(value => counts.get(value) === low);
    return choice[Math.floor(random() * choice.length)];
  };
  for (const row of fixed) take(Object.fromEntries(names.map(name => [name, name in row ? row[name] : least(name)])));
  while (open.some(pair => pair.left.length) || names.some(name => [...used.get(name).values()].includes(0))) {
    const row = {};
    // As many missing pairs as fit into one figure, those with most left first.
    for (const { a, b, left } of [...open].sort((p, q) => q.left.length - p.left.length)) {
      const fits = left.filter(([x, y]) => (!(a in row) || row[a] === x) && (!(b in row) || row[b] === y));
      if (fits.length) [row[a], row[b]] = fits[Math.floor(random() * fits.length)];
    }
    for (const name of names) if (!(name in row)) row[name] = least(name);
    take(row);
  }
  return rows;
}
