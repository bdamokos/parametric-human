import { library } from 'parametric-human';
import { skirts } from '../../src/wardrobe/skirts.mjs';
import { footwear } from '../../src/footwear/index.mjs';
import { coats } from '../../src/wardrobe/coats.mjs';
import { evening } from '../../src/wardrobe/evening.mjs';
import { pants } from '../../src/wardrobe/pants.mjs';
import { shirts } from '../../src/wardrobe/shirts.mjs';
import { knits } from '../../src/wardrobe/knits.mjs';

export const sections = [
  { id: 'foundations', name: 'Foundations', width: 720, pixels: 780,
    ids: ['basic_top', 'long_sleeve', 'jacket', 'basic_shorts', 'trousers', 'shoes'] },
  { id: 'shirts', name: 'Shirts and tops', width: 720, pixels: 740, ids: Object.keys(shirts) },
  { id: 'knits', name: 'Knitwear and sport', width: 720, pixels: 740, ids: Object.keys(knits), back: 'hoodie' },
  { id: 'outerwear', name: 'Outerwear', width: 720, pixels: 740, ids: Object.keys(coats), back: 'denim_jacket' },
  { id: 'pants', name: 'Trousers and shorts', width: 520, pixels: 820, ids: Object.keys(pants) },
  { id: 'skirts', name: 'Skirts and dresses', width: 610, pixels: 880, ids: Object.keys(skirts), back: 'wrap_dress' },
  { id: 'footwear', name: 'Footwear', width: 820, pixels: 580, ids: Object.keys(footwear) },
  { id: 'evening', name: 'Evening wear', width: 720, pixels: 850, ids: Object.keys(evening) },
];

const labels = {
  evening_pump: 'Evening pumps', oxford_shoes: 'Wholecut Oxfords',
  a_line_skirt: 'A-line skirt', chelsea_boot: 'Chelsea boots', derby: 'Derby shoes', penny_loafer: 'Penny loafers',
  runner: 'Running shoes', high_top: 'Canvas high-tops', block_heel: 'Block heels', hiking_boot: 'Hiking boots',
  contrast_v_neck: 'Contrast V-neck', pique_polo: 'Piqué polo', oxford_shirt: 'Oxford shirt',
  breton: 'Breton stripes', rib_turtleneck: 'Ribbed turtleneck', wide_leg_trousers: 'Wide-leg trousers',
  cable_sweater: 'Cable-knit sweater',
  basic_top: 'Crew tee', long_sleeve: 'Long-sleeve crew', jacket: 'Track jacket',
  basic_shorts: 'Everyday shorts', trousers: 'Tapered trousers', shoes: 'Lace-up trainers',
};

export function describe(id) {
  const label = labels[id] ?? id.replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());
  return { id, label, slots: library.wardrobe.get(id).slots };
}
