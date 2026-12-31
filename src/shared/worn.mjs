// What a mesh is to all that touches it: skin, a garment, workwear, a scarf or a bag.
// Straps, hair, hands and hoses ask here instead of reading the names of materials,
// so that a new kind of layer has to say only once what it is.

// From the skin outwards. What goes on later within a layer lies further out.
export const SKIN = 0, LEGWEAR = 1, UNDERWEAR = 2, BOTTOM = 3, TOP = 4, OUTERWEAR = 5, WORKWEAR = 6, WRAP = 8, CARRIED = 9;
const layers = { legwear: LEGWEAR, underwear: UNDERWEAR, swimwear: UNDERWEAR, bottom: BOTTOM, feet: BOTTOM, outerwear: OUTERWEAR };
const skin = { kind: 'skin', layer: SKIN, slot: null }, other = { kind: null, layer: null, slot: null }, garments = {};

// Finishes that give under a hand, as accessories name them in their materials.
const soft = new Set(['fabric', 'knit', 'felt', 'leather']);
export const gives = ({ userData }) => soft.has(userData?.finish);

// Whoever makes a mesh that is worn, but is no `Garment_`, says what it is: its kind
// ('cloth', 'strap' or 'hard'), its layer, and the slot it takes or its own name.
// `closes` names what shuts off the pockets beneath. The record goes along when the
// mesh is copied.
export function wear(mesh, { layer, slot, closes = null, kind = gives(mesh.material) ? 'cloth' : 'hard' }) {
  mesh.userData.worn = { kind, layer, slot, closes };
  return mesh;
}

export function wornAs({ material, userData }) {
  if (userData?.worn) return userData.worn;
  const name = material?.name ?? '';
  if (name === 'Human_skin') return skin;
  if (!name.startsWith('Garment_')) return other;
  const [slot] = name.slice(8).split('_');
  return garments[slot] ??= { kind: slot === 'feet' ? 'shoe' : 'cloth', layer: layers[slot] ?? TOP, slot };
}

export const isSkin = mesh => wornAs(mesh).layer === SKIN;
// Clothes of every layer up to workwear, without shoes, scarves and bags.
export const isCloth = mesh => { const { kind, layer } = wornAs(mesh); return kind === 'cloth' && layer <= WORKWEAR; };
// Skin, clothes and shoes: what a scarf, a strap or long hair comes to lie on.
export const isDressed = mesh => { const { layer } = wornAs(mesh); return layer !== null && layer <= WORKWEAR; };
// What long hair falls over: those, a scarf, and the straps of a bag. The bag itself
// hangs over the hair.
export const liesUnderHair = mesh => { const { kind, layer } = wornAs(mesh); return layer !== null && (layer <= WRAP || kind === 'strap'); };
export const isWorkwear = mesh => wornAs(mesh).layer === WORKWEAR;
// Which of these slots a mesh takes. A lab coat is outerwear, as a jacket is.
export const takes = (mesh, ...slots) => slots.includes(wornAs(mesh).slot);
// The skin keeps its shape in the space of the skeleton. Clothes settle in each pose.
export const settles = mesh => isDressed(mesh) && !isSkin(mesh);

// What shuts off the pockets of a figure, or null.
export const closedBy = figure => figure.lod[0].map(mesh => wornAs(mesh).closes).find(Boolean) ?? null;
