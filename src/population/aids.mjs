// Who uses a walking stick, a rollator or a wheelchair, and who pushes a pram.
// Shares by age and sex. Sources and limits: docs/anthropometry.md.
import aidData from './aid-data.mjs';
import { normalPoint, normalShare } from './math.mjs';

// Aids for walking, from the greatest need to the least, then things people push.
const walking = ['power_chair', 'scooter', 'wheelchair', 'rollator', 'crutches', 'stick'];
const pushing = ['pram', 'trolley'];
export const AIDS = Object.freeze([...walking, ...pushing]);

// Parents of a child under three are out with the pram one time in six.
// That makes 1% of all adults, between the counts of 0.5% and 1.7% on streets.
const out = 1 / 6;
export const aidTables = Object.freeze(Object.fromEntries(Object.entries(aidData.rates).map(([id, rates]) =>
  [id, Object.freeze({ ...rates, pram: side => side.children?.map(v => v * out) ?? 0, pushed: aidData.pushed })])));

// Shares of one table for one person: { stick: .04, rollator: .01, … }.
export function sharesOf(table, side, sex, age, atAge) {
  const shares = {};
  for (const [name, entry] of Object.entries(table)) {
    if (name !== 'pushed' && !AIDS.includes(name)) throw new RangeError('Unknown aid ' + name + '. Expected ' + AIDS.join(', '));
    const own = typeof entry === 'function' ? entry(side) : entry?.[sex] ?? entry, share = Array.isArray(own) || typeof own === 'number' ? atAge(own, age) : NaN;
    if (!(share >= 0 && share <= 1)) throw new TypeError('Expected ' + name + ' as a share from 0 to 1, or a list of shares at the ages ' + aidData.ages.join(', '));
    shares[name] = share;
  }
  return shares;
}

// `pace` places somebody from 0, the slowest walker, to 1. Slow walkers are the
// likelier ones to have an aid, and the slowest to have a chair.
export function drawAid(shares, pace, random) {
  const u = [random(), random(), random()], { link } = aidData;
  const need = normalShare(Math.sqrt(1 - link * link) * normalPoint(u[0]) - link * normalPoint(pace));
  let limit = 1;
  for (const type of walking) {
    limit -= shares[type] ?? 0;
    if (need >= limit) return type === 'wheelchair' ? { type, pushed: u[2] < (shares.pushed ?? 0) } : { type };
  }
  let rest = u[1] * Math.max(limit, 1e-9);
  for (const type of pushing) if ((rest -= shares[type] ?? 0) < 0) return { type };
}
