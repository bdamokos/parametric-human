// Portraits that combine a hairstyle with jewellery and eyewear, for the top
// of the style sheets. Each slot lists candidates in order of preference and
// takes the first one the library has.
import { library } from 'parametric-human';
import { accessoryCatalog } from '../../src/accessories.mjs';
import { hairCatalog } from '../../src/hair.mjs';

const first = (registry, ids) => ids.find(id => registry.ids().includes(id));
const label = id => [...hairCatalog, ...accessoryCatalog].find(entry => entry.id === id)?.label ?? id;
const portraits = [
  { id: 'waves', family: 'female', skinHex: '#d7aa83', outfit: 'long',
    hair: ['long_waves', 'long_layers', 'half_up', 'long'], color: '#3b2417',
    wear: [['pearl_drop', 'hoop_small', 'stud'], ['pendant', 'chain', 'pearl_strand', 'collar']],
    camera: { az: 28, el: 2, height: .44, offset: [0, -.07, -.03] } },
  { id: 'coils', family: 'female', skinHex: '#6f4630', outfit: 'tee',
    hair: ['afro', 'twist_out', 'long_curls', 'short_curls', 'bun'], color: '#17100d',
    wear: [['hoop_large', 'hoop_small', 'stud'], ['round_wire', 'cat_eye', 'glasses'], ['choker', 'layered_chains', 'chain']],
    camera: { az: -26, el: 3, height: .44, offset: [0, -.04, -.03] } },
  { id: 'braid', family: 'female', skinHex: '#c28e72', outfit: 'tee',
    hair: ['side_braid', 'twin_braids', 'crown_braid', 'low_ponytail', 'braid'], color: '#5a3a22',
    wear: [['huggie', 'ear_cuff', 'ear_climber', 'stud'], ['bar_necklace', 'chain']],
    camera: { az: 142, el: 6, height: .5, offset: [0, -.09, -.06] } },
  { id: 'frames', family: 'male', skinHex: '#b98464', outfit: 'long',
    hair: ['quiff', 'side_part', 'textured_crop', 'slick_back', 'short'], color: '#2a1c15',
    wear: [['aviator', 'browline', 'bold_acetate', 'rectangle_acetate', 'glasses']],
    camera: { az: 32, el: 1, height: .36, offset: [0, -.03, -.03] } },
  { id: 'wrist', family: 'male', skinHex: '#a9744f', outfit: 'long', pose: 'wrist',
    hair: ['textured_crop', 'crew_cut', 'short'], color: '#2a1c15',
    wear: [['saxon_watch', 'snow_dial_watch', 'gmt_watch', 'dress_watch', 'watch'], ['signet_ring', 'dome_ring', 'ring']],
    camera: { at: 'hand_l', az: 58, el: 24, height: .21, offset: [0, .02, 0] } },
  { id: 'hat', family: 'female', skinHex: '#e3c0a0', outfit: 'jacket',
    hair: ['long_layers', 'lob', 'wavy_bob', 'long'], color: '#7a5433',
    wear: [['fedora', 'beret', 'beanie', 'sun_hat'], ['knit_scarf', 'neckerchief'], ['hoop_small', 'stud']],
    camera: { az: 22, el: 2, height: .52, offset: [0, -.07, -.03] } },
];

export const heroes = portraits.map(({ hair, color, wear, camera, ...rest }) => {
  const style = first(library.hair, hair), worn = wear.map(ids => first(library.accessories, ids)).filter(Boolean);
  return {
    ...rest, hair: { id: style, color }, accessories: worn.map(id => ({ id })), ids: [style, ...worn],
    label: [style, ...worn].map(label).join(', '), camera: { width: 960, pixels: 1200, ...camera },
  };
});
