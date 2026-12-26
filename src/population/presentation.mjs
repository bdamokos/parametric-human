// How somebody dresses and wears their hair, whichever body they have.
export const PRESENTATIONS = Object.freeze(['feminine', 'masculine', 'neutral']);
const unknown = value => new RangeError('Unknown presentation ' + value + ', not one of ' + PRESENTATIONS.join(', '));

export const usualFor = sex => sex === 'female' ? 'feminine' : 'masculine';

export function checkPresentation(value) {
  if (!PRESENTATIONS.includes(value)) throw unknown(value);
  return value;
}

/** One presentation for everybody, or `{ feminine: .5, neutral: .2 }`, of which only the ratio counts. */
export function checkPresentations(value) {
  if (value === null || typeof value !== 'object') return { [checkPresentation(value)]: 1 };
  const shares = Object.entries(value);
  shares.forEach(([name]) => checkPresentation(name));
  if (!(shares.every(([, share]) => share >= 0 && share < Infinity) && shares.some(([, share]) => share > 0))) throw new TypeError('Expected shares of ' + PRESENTATIONS.join(', '));
  return Object.fromEntries(PRESENTATIONS.map(name => [name, value[name] ?? 0]));
}

export function drawPresentation(shares, u) {
  const list = Object.entries(shares).filter(([, share]) => share > 0);
  let left = u * list.reduce((sum, [, share]) => sum + share, 0);
  return (list.find(([, share]) => (left -= share) < 0) ?? list.at(-1))[0];
}
