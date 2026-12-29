// What counts as glasses, for hair and hearing devices that make room for them
// without loading the frames. The ids are those of the catalog in eyewear.mjs.
export const eyewearIds = [
  'glasses', 'round_wire', 'rectangle_acetate', 'cat_eye', 'aviator', 'browline', 'bold_acetate', 'rimless', 'glasses_chain',
];
// The parts of a frame that lie against the head, as named in its materials.
export const frameParts = ['frame', 'hardware', 'rims', 'tips'];
export const wearsGlasses = ({ accessories }) => Boolean(accessories?.some(a => eyewearIds.includes(a.id ?? a)));
