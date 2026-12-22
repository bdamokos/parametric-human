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

const lineup = base => ({ people: ['sweatshirt', 'hoodie', 'dress', 'jacket'].map((outfit, i) => ({ base, outfit,
  skinHex: ['#cf9d7e', '#6f4733', '#e2b899', '#b07c58'][i], hair: [{ id: 'textured_crop', color: '#6b4a32' }, { id: 'afro', color: '#1f1613' },
    { id: 'bob', color: '#b98b55' }, { id: 'side_part', color: '#241a16' }][i], pose: stand((i - 1.5) * .62) })),
centre: [0, .7, 0], height: 1.6, width: 2000, pixels: 1200 });

export const scenes = {
  'outfits-7': lineup('7'),
  'outfits-10': lineup('10'),
  'beside-adult': { people: [{ ...seven, pose: stand(-.60) }, { ...adult, pose: stand(0) }, { ...ten, pose: stand(.64) }],
    centre: [0, .86, 0], height: 1.95, width: 1300, pixels: 1300 },
  'face-7': portrait(seven),
  'face-10': portrait(ten),
  'face-adult': portrait(adult),
};

const looks = [['#e2b899', 'french_bob', '#8a6038', 'dress'], ['#cf9d7e', 'textured_crop', '#6b4a32', 'sweatshirt'],
  ['#8d5b41', 'twin_braids', '#241815', 'hoodie'], ['#b98560', 'side_part', '#2a1d18', 'jacket']];
scenes.ages = { people: [...['4', '7', '10', '13'].map((base, i) => ({ base, skinHex: looks[i][0], hair: { id: looks[i][1], color: looks[i][2] }, outfit: looks[i][3],
  pose: stand([-1.12, -.62, -.06, .52][i]) })), { ...adult, pose: stand(1.16) }], centre: [0, .88, 0], height: 2, width: 2000, pixels: 1300 };
for (const [i, base] of ['4', '7', '10', '13'].entries()) scenes['portrait-' + base] = portrait({ base, skinHex: looks[i][0],
  hair: { id: looks[i][1], color: looks[i][2] }, outfit: looks[i][3] }, { height: .30 });
