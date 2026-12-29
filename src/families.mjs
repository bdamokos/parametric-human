import { contract } from './contract.mjs';

function definition(id, value) {
  const { stage, variants, defaultVariant, identity } = value ?? {};
  if (!/^[a-z][a-z0-9_]*$/.test(id)) throw new TypeError('Invalid family id ' + id);
  if (stage !== 'adult') throw new RangeError('Family ' + id + ' needs stage adult');
  if (!variants?.[defaultVariant]) throw new RangeError('Family ' + id + ' needs its default variant');
  if (!Array.isArray(identity)) throw new TypeError('Family ' + id + ' needs a list of identity targets');
  for (const [name, variant] of Object.entries(variants)) {
    if (!(variant.nativeHeight > 0)) throw new RangeError('Variant ' + id + '/' + name + ' needs a nativeHeight');
  }
  return Object.freeze({ id, ...structuredClone(value) });
}

// An open registry. Later body families only add entries here and an asset.
export function createFamilyRegistry(definitions = {}) {
  const entries = new Map();
  const registry = {
    register(id, value) {
      if (entries.has(id)) throw new RangeError('Family ' + id + ' already exists');
      entries.set(id, definition(id, value));
      return registry;
    },
    has: id => entries.has(id),
    ids: () => [...entries.keys()],
    get(id) {
      if (!entries.has(id)) throw new RangeError('Unknown family ' + id);
      return entries.get(id);
    },
    variant(id, name) {
      const family = registry.get(id), key = name ?? family.defaultVariant;
      if (!Object.hasOwn(family.variants, key)) throw new RangeError('Unknown variant ' + id + '/' + key);
      return { id: key, ...family.variants[key] };
    },
  };
  for (const [id, value] of Object.entries(definitions)) registry.register(id, value);
  return Object.freeze(registry);
}

export const families = createFamilyRegistry(contract.families);

// What the shape of a figure says to the modules that all figures share, beside its
// measurements. An assembler may bring values of its own, as `figure.form`.
export const adultForm = Object.freeze({
  // The hairline from the brow to the temples as [angle, elevation], for all hair and for
  // clipped hair. Without them it is the one of the hairstyles.
  hairline: null, clippedLine: null,
  // Whether the traits of a face are scaled to the distance between the eyes.
  faceScaled: false,
  // How far `eye_opening` moves the upper and the lower lid, down to a slit and up from
  // rest, in millimetres. `gap` closes eyes that a tall face pulls open.
  lids: Object.freeze({ gap: 1, upper: Object.freeze([.85, .7]), lower: Object.freeze([.7, .35]) }),
  // How much further the ends of the traits reach than their middle says: the tilt of the
  // eyes in degrees, the lift of the upper and the drop of the lower lid of a wide open
  // eye, and how far a full eye stands out and a deep one lies back, in millimetres. With
  // `temple` that runs out slowly towards the side of the face. `root` is how far in front of
  // the middle of the eye the lowest root of the nose lies.
  eyeEnds: Object.freeze({ tilt: 3, open: Object.freeze([.7, .35]), depth: Object.freeze([1.2, 1.5]), temple: 1, root: 18 }),
  // Whether the skin of the lids makes folds of its own.
  lidsFolded: true,
  // Whether the lower lip has two lobes, with a small hollow beside the corners.
  lipsLobed: true,
  // Whether ear lobes end round, or as the base has them.
  lobesRound: true,
  // Whether the cheeks and the lower lids bunch up into folds in a broad laugh.
  laughFolds: true,
  // Whether there is room between the teeth.
  teethSpaced: false,
  // `clear` eyes have a whiter white and less shade. `lidsScaled` fits lids to a smaller eye.
  eyesClear: false, lidsScaled: false,
  // Number and size of the lashes as a share, and their colour, if the hair has no say in it.
  lashes: Object.freeze({ share: 1, color: null }),
  // Low, flat lips. The tone around the eyes, by age if not given. The share of the shade
  // in hollows, and the size of the down on the skin. How much paler and shinier the
  // skin of the scalp is.
  skin: Object.freeze({ flatLips: false, eyeTone: null, hollow: 1, down: 1, scalp: 1 }),
  // Whether clothes come in one piece, already fitted to each other.
  clothesFitted: false,
  // Moves the face before all else, as `settle(parts, meta, identity, release)`.
  settle: null,
});
