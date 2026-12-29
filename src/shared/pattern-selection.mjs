// Which of the built-in clothes a recipe wears, for pieces that make room for others.
//
// Recipes retain the caller's names and options. Only the installers
// that actually cut these patterns can cover another garment or change
// its fit. A custom registry may reuse an ID or rename a built-in piece.
const names = new WeakMap(), selections = new WeakMap();
export const namePattern = (install, id) => { names.set(install, id); };
export function selectPatterns(recipe, registry) {
  const selection = new Map();
  for (const part of recipe.wardrobe ?? []) {
    const id = names.get(registry?.get(part.id ?? part).install);
    if (id) selection.set(id, part);
  }
  selections.set(recipe, selection);
}
export const selected = (recipe, id) => selections.get(recipe)?.get(id);
export const has = (recipe, ...ids) => ids.some(id => selected(recipe, id) !== undefined);
