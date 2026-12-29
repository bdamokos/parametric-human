import { finite } from '../math.mjs';

// The walk of somebody from 13.5 to 18. Pace and steps go from a child's to an
// adult's in proportion to age, and the steps even out by 18.
const share = x => Math.min(1, Math.max(0, x));
const EVEN = [[13.5, 2.5], [14, 2.1], [15, 1.7], [16, 1.4], [17, 1.2], [18, 1]];
export function teenGait(age) {
  finite(age, 'age');
  const k = Math.max(1, EVEN.findIndex(([at], i) => at >= age || i === EVEN.length - 1));
  const [[a, low], [b, high]] = [EVEN[k - 1], EVEN[k]];
  return { profile: age >= 18 ? 'adult' : +share((age - 13.5) / 4.5).toFixed(3), variability: +(low + (high - low) * share((age - a) / (b - a))).toFixed(2) };
}

// The same for a figure in a plan. Past 13 they settle down as they grow up.
export const teenManner = age => ({ gait: { ...teenGait(age), restlessness: Math.max(1.2, 3 - .45 * (age - 13)) } });
