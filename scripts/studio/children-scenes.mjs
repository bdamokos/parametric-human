// The scenes that children-capture.mjs freezes. Metres, y up, z towards the viewer.
import { Vector3 } from 'three';

const eyes = f => f.bones.eye_l.getWorldPosition(new Vector3()).lerp(f.bones.eye_r.getWorldPosition(new Vector3()), .5);
const stand = (x, extra = {}) => ({ surfaceY: 0, morphs: { smile: .22 }, root: { x, ...extra.root }, ...extra.pose });
const adult = { base: 'female', skinHex: '#c79071', hair: { id: 'lob', color: '#4b2f25' },
  wardrobe: [{ id: 'varsity_sweatshirt' }, { id: 'jeans' }, { id: 'court_sneaker' }] };
const seven = { base: '7', skinHex: '#cf9d7e', hair: { id: 'textured_crop', color: '#6b4a32' } };
const ten = { base: '10', skinHex: '#8d5b41', hair: { id: 'twin_braids', color: '#241815' },
  colors: { top: '#c7843f', trim: '#b87835', bottom: '#5b6470' } };

const portrait = (person, more = {}) => ({ people: [{ ...person, pose: stand(0) }], centre: ([f]) => eyes(f).add(new Vector3(0, -.03, -.03)),
  height: .36, width: 700, pixels: 800, el: 0, az: 18, ...more });

export const scenes = {
  'beside-adult': { people: [{ ...seven, pose: stand(-.60) }, { ...adult, pose: stand(0) }, { ...ten, pose: stand(.64) }],
    centre: [0, .86, 0], height: 1.95, width: 1300, pixels: 1300 },
  'face-7': portrait(seven),
  'face-10': portrait(ten),
  'face-adult': portrait(adult),
};
