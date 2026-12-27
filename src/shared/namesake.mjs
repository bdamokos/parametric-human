/**
 * The same material under another name, for a piece that belongs to a mesh but must not be
 * taken for it. Whatever is set on the first one, now or later, holds for this one too:
 * its values, its shader and when it has to be compiled again.
 */
export const namesake = (material, name) => Object.create(material, {
  name: { value: name, writable: true, enumerable: true },
  // Each lets go of what the renderer keeps for it.
  _listeners: { value: undefined, writable: true },
});

export const isNamesake = material => !Object.hasOwn(material, 'uuid');
