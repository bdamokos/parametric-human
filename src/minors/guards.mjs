// What nobody under age gets, whatever a pose or a recipe asks for.
export function refuseMakeup(entry, whom) {
  if (entry.makeup !== undefined) throw new RangeError('Makeup is for adults, not for ' + whom);
}
