// What the youngest are pushed in, as plain records. No Three.js.
import { both, freeze, readerOf, sides } from './aid-records.mjs';

// The chassis that a carrycot or a child seat stands on.
const pram = {
  wheels: { fixed: { x: .27, z: -.24, r: .15 }, casters: { x: .2, z: .34, r: .1, trail: .045 }, rolling: .013 },
  solid: [...both([.235, 0, -.39], [.305, .3, -.09]), [[-.27, .12, -.27], [.27, .19, -.21]]],
  handles: { type: 'bar', x: .165, half: .24, y: 1.03, z: -.52, radius: .016, range: [.94, 1.1], fit: 'elbow' },
  lever: { x: .1, y: .162, z: -.245 },
};

export const aids = freeze({
  pram: { schema: 1, id: 'pram', label: 'Pram', mass: 13, payload: 8, com: [0, .62, .02], size: [.6, 1.1, 1.0], ...pram, model: 'pram' },
  pushchair: {
    schema: 1, id: 'pushchair', label: 'Pushchair', mass: 12, com: [0, .52, 0], size: [.6, 1.16, .95], ...pram,
    contacts: { seat: [0, .5, .02], back: [0, .72, -.165], feet: sides([.07, .275, .26]) }, seat: { width: .32 }, model: 'pushchair',
  },
});
export const readAid = readerOf(aids);
