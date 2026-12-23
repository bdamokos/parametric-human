export function checkObjectOptions(options, names) {
  if (!options || typeof options !== 'object' || Array.isArray(options))
    throw TypeError('Expected an options object with ' + names.join(', '));
  for (const key of Object.keys(options))
    if (!names.includes(key)) throw RangeError('Unknown option ' + key + '. Expected ' + names.join(', '));
}
