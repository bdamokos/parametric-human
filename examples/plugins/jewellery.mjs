import { definePlugin } from 'parametric-human/plugin';

// A recipe plugin. Reuse the measured attachments and let explicit recipe
// choices take priority when both would put jewellery on the same socket.
export function jewellery({ metal = '#e0b478', stone = '#197e81', side = 'l' } = {}) {
  if (!['l', 'r'].includes(side)) throw new RangeError('Expected side l or r');
  return definePlugin({
    id: 'jewellery',
    recipe(recipe) {
      const accessories = [...(recipe.accessories ?? [])];
      const defaults = { stud: 'ear_l', bracelet: 'wrist_l', watch: 'wrist_l', ring: 'finger_ring_l' };
      const occupied = new Set(accessories.map(p => typeof p === 'string' ? defaults[p] : p.socket ?? defaults[p.id]));
      function add(id, socket, color) {
        if (!occupied.has(socket)) accessories.push({ id, socket, color });
      }
      add('stud', 'ear_l', stone);
      add('stud', 'ear_r', stone);
      add('ring', 'finger_ring_' + side, metal);
      add('bracelet', 'wrist_' + side, stone);
      return { ...recipe, accessories };
    },
  });
}
