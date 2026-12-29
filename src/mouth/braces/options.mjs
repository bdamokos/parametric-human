// What braces can be made of, as plain JSON.
const CHOICES = { jaws: ['both', 'upper', 'lower'], brackets: ['metal', 'ceramic'], wire: ['steel', 'niti', 'tooth'], elastics: [null, 'class2', 'class3'] };
export const bracesDefaults = Object.freeze({ jaws: 'both', brackets: 'metal', ties: null, wire: null, bands: true, elastics: null });

/** Complete the options of braces and refuse wrong ones. `ties` becomes a list of colours, or is `steel` or `clear`. */
export function readBraces(given = {}) {
  if (given === null || typeof given !== 'object' || Array.isArray(given)) throw new TypeError('Expected the options of braces as an object');
  for (const name of Object.keys(given)) if (!Object.hasOwn(bracesDefaults, name)) throw new RangeError('Unknown option braces.' + name + ', not one of ' + Object.keys(bracesDefaults).join(', '));
  const options = { ...bracesDefaults, ...Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)) };
  // Whoever chooses ceramic takes a pale wire too.
  options.wire ??= options.brackets === 'ceramic' ? 'tooth' : 'niti';
  for (const [name, choices] of Object.entries(CHOICES)) {
    if (!choices.includes(options[name])) throw new RangeError('Expected braces.' + name + ' as one of ' + choices.filter(Boolean).join(', '));
  }
  if (typeof options.bands !== 'boolean') throw new TypeError('Expected braces.bands as true or false');
  // Grey rings go with steel, and clear ones with ceramic.
  options.ties ??= options.brackets === 'ceramic' ? 'clear' : '#8d9299';
  if (!['steel', 'clear'].includes(options.ties)) {
    options.ties = [options.ties].flat();
    if (!options.ties.length || options.ties.some(color => typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color))) {
      throw new TypeError('Expected braces.ties as #rrggbb, a list of such colours, clear or steel');
    }
  }
  return options;
}
