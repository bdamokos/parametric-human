// Throws for a name in `options` that is not one of `legal`, and lists those.
export function expectOptions(options, legal, what) {
  const other = Object.keys(options).find(name => !legal.includes(name));
  if (other) throw new RangeError(`Unknown ${what} ${other}. Expected ${legal.join(', ')}`);
}

// Throws for a value in `options` that is given and is not a finite number.
export function expectNumbers(options, what) {
  for (const [name, value] of Object.entries(options)) if (value !== undefined && !Number.isFinite(value)) throw new TypeError(`Expected a number for the ${name} of ${what}`);
}
