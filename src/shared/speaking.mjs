// How one person speaks, whatever they say: 1 is a typical speaker, and 0 a
// mouth that opens alike on both sides. Sources: docs/speech.md.
export const SPEAKING = Object.freeze({
  jaw: Object.freeze([.6, 1.6]), lips: Object.freeze([.7, 1.4]), round: Object.freeze([.6, 1.6]),
  teeth: Object.freeze([.5, 2]), side: Object.freeze([-1, 1]), brows: Object.freeze([.4, 2.2]), tempo: Object.freeze([.85, 1.2]),
});
const TYPICAL = Object.freeze({ jaw: 1, lips: 1, round: 1, teeth: 1, side: 0, brows: 1, tempo: 1 });

// { jaw: 1.3 } checked, with a typical speaker for what is missing.
export function readSpeaking(value = {}) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected speaking as an object');
  for (const [name, v] of Object.entries(value)) {
    if (!Object.hasOwn(SPEAKING, name)) throw new RangeError('Unknown speaking habit ' + name + ', only ' + Object.keys(SPEAKING).join(', '));
    const [low, high] = SPEAKING[name];
    if (!(typeof v === 'number' && v >= low && v <= high)) throw new RangeError('Expected speaking ' + name + ' from ' + low + ' to ' + high);
  }
  return { ...TYPICAL, ...value };
}
