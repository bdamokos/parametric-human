// Sine, cosine and arctangent that give the same bits in every JavaScript
// engine. The built-in ones may differ in the last digit, which is enough to
// make two machines disagree about a frame. Only +, −, ×, ÷ and √ here, which
// IEEE 754 fixes exactly. Within 1e-15 of the true value for |x| < 1e5.
const halfPi = 1.5707963267948966, high = 1.5707963109016418, low = 1.5893254773528196e-8;

function sineOf(x) {
  const y = x * x;
  let sum = 0;
  for (let k = 17; k > 1; k -= 2) sum = y * (1 - sum) / (k * (k - 1));
  return x * (1 - sum);
}
function cosineOf(x) {
  const y = x * x;
  let sum = 0;
  for (let k = 18; k > 1; k -= 2) sum = y * (1 - sum) / (k * (k - 1));
  return 1 - sum;
}
function quarter(x, shift) {
  const n = Math.floor(x / halfPi + .5), r = x - n * high - n * low, turn = (((n + shift) % 4) + 4) % 4;
  const value = turn % 2 ? cosineOf(r) : sineOf(r);
  return turn > 1 ? -value : value;
}
export const sin = x => quarter(x, 0);
export const cos = x => quarter(x, 1);

export function atan2(y, x) {
  if (!x && !y) return 0;
  const a = Math.abs(x), b = Math.abs(y);
  // Halve the angle twice, then a short series.
  let t = Math.min(a, b) / Math.max(a, b);
  for (let i = 0; i < 2; i++) t = t / (1 + Math.sqrt(1 + t * t));
  const s = t * t;
  let sum = 0;
  for (let k = 23; k > 0; k -= 2) sum = 1 / k - s * sum;
  let angle = 4 * t * sum;
  if (b > a) angle = halfPi - angle;
  if (x < 0) angle = 2 * halfPi - angle;
  return y < 0 ? -angle : angle;
}
export const length = (...v) => Math.sqrt(v.reduce((sum, x) => sum + x * x, 0));
