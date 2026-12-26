// Clothes, hairstyles, facial hair and accessories that a recipe can name. Each part is a
// small plugin with a place on the body. The registries are open, so other
// packages add parts in the same way as the built-in ones.
import { accessories } from './accessories.mjs';
import { basics } from './basics.mjs';
import { singleBeard } from './body-hair/beard.mjs';
import { bodyHair } from './body-hair/index.mjs';
import { facialHair } from './facial-hair.mjs';
import { hair } from './hair.mjs';
import { contract } from './contract.mjs';
import { definePlugin } from './plugins.mjs';
import { expectNames } from './shared/pose-names.mjs';

const { wardrobeSlots } = contract.library;

// `options` lists what a recipe may set on a part next to its id.
function createRegistry(kind, check) {
  const parts = new Map();
  const registry = {
    register(id, part) {
      if (!/^[a-z][a-z0-9_]*$/.test(id)) throw new TypeError('Invalid ' + kind + ' id ' + id);
      if (parts.has(id)) throw new RangeError(kind + ' ' + id + ' already exists');
      const { families = null, targets, options = [], install, ...rest } = part;
      if (typeof install !== 'function') throw new TypeError(kind + ' ' + id + ' needs an install function');
      if (!Array.isArray(options)) throw new TypeError('Expected the options of ' + kind + ' ' + id + ' as a list of names');
      parts.set(id, Object.freeze({ id, families, targets, options: Object.freeze([...options]), install, ...check(rest, kind + ' ' + id) }));
      return registry;
    },
    has: id => parts.has(id),
    ids: () => [...parts.keys()],
    get(id) {
      if (!parts.has(id)) throw new RangeError('Unknown ' + kind + ' ' + id);
      return parts.get(id);
    },
  };
  return Object.freeze(registry);
}

function only(rest, allowed, label) {
  const extra = Object.keys(rest).filter(name => !allowed.includes(name));
  if (extra.length) throw new RangeError('Unknown field ' + extra[0] + ' in ' + label);
}

function subset(list, allowed, label) {
  if (!Array.isArray(list) || !list.length || list.some(name => !allowed.includes(name))) {
    throw new RangeError('Expected ' + label + ' from ' + allowed.join(', '));
  }
  return Object.freeze([...list]);
}

// 'id' or { id, ...options }
function choice(value) {
  const { id, ...options } = typeof value === 'string' ? { id: value } : value ?? {};
  if (typeof id !== 'string') throw new TypeError('Expected a part id or { id, ...options }');
  return { id, options };
}

function list(value, name) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new TypeError('Expected ' + name + ' as a list');
  return value.map(choice);
}

export function createLibrary({ wardrobe = {}, hair = {}, facialHair = {}, accessories = {} } = {}) {
  const library = {
    // `worn` tells which slots a garment takes with these options, if not always the same.
    wardrobe: createRegistry('garment', ({ slots, worn, ...rest }, label) => {
      only(rest, [], label);
      return { slots: subset(slots, wardrobeSlots, label + ' slots'), worn };
    }),
    hair: createRegistry('hairstyle', (rest, label) => only(rest, [], label)),
    facialHair: createRegistry('facial hair style', (rest, label) => only(rest, [], label)),
    accessories: createRegistry('accessory', ({ sockets, paint, ...rest }, label) => {
      only(rest, [], label);
      return { paint, sockets: subset(sockets, Object.keys(contract.sockets), label + ' sockets') };
    }),
    // The plugins for one recipe, in the order in which they go on.
    resolve(recipe) {
      const plugins = [], taken = new Map();
      const add = (id, part, options, extra = {}, place) => {
        expectNames(options, extra.socket ? ['socket', ...part.options] : part.options, part.id);
        plugins.push(definePlugin({
          id, families: part.families, targets: part.targets,
          // What it leaves on the skin, asked for while the skin is made.
          ...part.paint && { paint: context => part.paint({ ...context, ...extra, options }) },
          install: context => part.install({
            ...context, ...extra, options,
            addMesh(mesh, settings = {}) {
              const placed = mesh.isSkinnedMesh || settings.bone || settings.socket;
              return context.addMesh(mesh, { ...placed ? {} : place, ...settings });
            },
          }),
        }));
      };
      // Over a belly the top is laid on the waistband, so what has one goes on
      // before it. A coat worn open is fitted over the clothes that its gap shows.
      const late = ({ id, options }) => options.open ? 2 : +(recipe.pregnancy > 0 && library.wardrobe.get(id).slots.join() !== 'bottom');
      const worn = [...list(recipe.wardrobe, 'wardrobe')].sort((a, b) => late(a) - late(b));
      for (const { id, options } of worn) {
        const part = library.wardrobe.get(id);
        for (const slot of part.worn?.(options) ?? part.slots) {
          if (taken.has(slot)) throw new RangeError('Garments ' + taken.get(slot) + ' and ' + id + ' both use slot ' + slot);
          taken.set(slot, id);
        }
        add('wardrobe/' + id, part, options);
      }
      if (recipe.hair != null) {
        const { id, options } = choice(recipe.hair);
        add('hair/' + id, library.hair.get(id), options, {}, { bone: 'head' });
      }
      if (recipe.facialHair != null) {
        const { id, options } = choice(recipe.facialHair);
        add('facial-hair', library.facialHair.get(id), options);
      }
      for (const { id, options: { socket, ...options } } of list(recipe.accessories, 'accessories')) {
        const part = library.accessories.get(id), name = socket ?? part.sockets[0];
        if (!part.sockets.includes(name)) throw new RangeError('Accessory ' + id + ' does not fit socket ' + name);
        // A second hole beside the first is a place of its own.
        const hole = part.options.includes('hole') ? '#' + (options.hole ?? 2) : '';
        add('accessories/' + id + '@' + name + hole, part, options, { socket: name }, { socket: name });
      }
      for (const grown of [bodyHair(recipe), singleBeard(recipe)]) if (grown) plugins.push(grown);
      return plugins;
    },
  };
  for (const [kind, parts] of Object.entries({ wardrobe, hair, facialHair, accessories })) {
    for (const [id, part] of Object.entries(parts)) library[kind].register(id, part);
  }
  return Object.freeze(library);
}

// The default library, with the built-in parts. Register more here, or pass
// assembleHuman a separate one made with createLibrary.
export const library = createLibrary({ ...basics, accessories, hair, facialHair });
