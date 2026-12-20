// Both models wear the same colourway. Keep the featured piece in its
// registered colours so it can be matched directly to the detail plate.
import { sections, describe } from './wardrobe-catalog.mjs';

export const views = ['female', 'male'];
// Offset from the neck pivot to the visible surface in model space.
// The fastening pair holds the camera, body and jacket fixed.
export const studies = [
  { id: 'front', look: 'A', family: 'male', at: [0, -.044, .103], az: 0, span: .274, title: 'Oxford   /   spread' },
  { id: 'profile', look: 'A', family: 'male', at: [.013, -.044, .093], az: 49, span: .274, title: 'Oxford   /   collar roll' },
  { id: 'open', look: 'A', family: 'male', at: [.013, -.070, .113], az: 14, span: .23, title: 'Oxford   /   unfastened' },
  { id: 'closed', look: 'A', family: 'male', at: [.013, -.070, .113], az: 14, span: .23, title: 'Oxford   /   fastened' },
  { id: 'lapel', look: 'A', family: 'female', at: [.083, -.148, .155], az: 27, span: .142, title: 'Hopsack   /   lapel roll' },
  { id: 'hood', look: 'B', family: 'male', at: [.011, -.073, .125], az: 9, span: .208, title: 'Cashmere   /   folded hood' },
  { id: 'knot', look: 'C', family: 'female', at: [.105, -.390, .128], az: 28, span: .195, title: 'Crêpe   /   sash' },
  { id: 'tie', look: 'D', family: 'male', at: [.009, -.065, .136], az: 12, span: .238, title: 'Black tie   /   silk and cotton' },
];
export const width = 660, pixels = 1400;
export const hands = { left: { type: 'relaxed', amount: .83 }, right: { type: 'relaxed', amount: .74 } };

const dye = (id, color, trim) => ({ id, color, trim });
const cream = dye('chinos', '#e3d6b8', '#b7a481');
const ink = dye('jeans', '#283647', '#837866');
const slate = dye('pleated_trousers', '#384457', '#212d40');
const bone = dye('contrast_v_neck', '#e3dcca', '#493f44');
const chalk = dye('oxford_shirt', '#eee9d9', '#c4bfae');
const flax = dye('bermuda_shorts', '#d2ba92', '#af906a');

// Each key is the piece named in the caption.
const outfits = {
  dinner_jacket: ['dinner_jacket', 'dinner_trousers', 'oxford_shoes'],
  dinner_trousers: [chalk, 'dinner_trousers', 'oxford_shoes'],
  oxford_shoes: ['blazer', slate, 'oxford_shoes'],
  evening_pump: [chalk, dye('pencil_skirt', '#38303d', '#2a2029'), 'evening_pump'],
  basic_top: [{ id: 'basic_top', sleeve: .52 }, 'cargo_pants', 'high_top'],
  long_sleeve: ['long_sleeve', cream, 'penny_loafer'],
  jacket: ['jacket', 'joggers', 'runner'],
  basic_shorts: ['breton', 'basic_shorts', 'court_sneaker'],
  trousers: ['camp_shirt', 'trousers', 'derby'],
  shoes: ['varsity_sweatshirt', cream, 'shoes'],

  contrast_v_neck: ['contrast_v_neck', 'bermuda_shorts', 'court_sneaker'],
  henley: ['henley', 'jeans', 'chelsea_boot'],
  pique_polo: ['pique_polo', 'chinos', 'penny_loafer'],
  oxford_shirt: ['oxford_shirt', slate, 'derby'],
  pintuck_blouse: ['pintuck_blouse', 'wide_leg_trousers', 'block_heel'],
  camp_shirt: ['camp_shirt', flax, 'court_sneaker'],
  western_shirt: ['western_shirt', cream, 'chelsea_boot'],
  breton: ['breton', 'jeans', 'court_sneaker'],

  cable_sweater: ['cable_sweater', ink, 'chelsea_boot'],
  rib_turtleneck: ['rib_turtleneck', 'pleated_trousers', 'penny_loafer'],
  cardigan: ['cardigan', cream, 'derby'],
  hoodie: ['hoodie', ink, 'court_sneaker'],
  varsity_sweatshirt: ['varsity_sweatshirt', 'jeans', 'high_top'],
  track_top: ['track_top', dye('track_shorts', '#35546b', '#56aea3'), 'runner'],
  athletic_jersey: ['athletic_jersey', dye('basic_shorts', '#eee3c5'), 'court_sneaker'],

  blazer: ['blazer', chalk, 'wide_leg_trousers', 'penny_loafer'],
  peacoat: ['peacoat', 'chinos', 'chelsea_boot'],
  denim_jacket: ['denim_jacket', 'cargo_pants', 'court_sneaker'],
  bomber_jacket: ['bomber_jacket', ink, 'high_top'],
  field_jacket: ['field_jacket', 'jeans', 'hiking_boot'],
  biker_jacket: ['biker_jacket', dye('jeans', '#788da4', '#b3946b'), 'chelsea_boot'],
  puffer_jacket: ['puffer_jacket', slate, 'hiking_boot'],

  jeans: [bone, 'jeans', 'high_top'],
  pleated_trousers: [chalk, 'pleated_trousers', 'derby'],
  chinos: ['pique_polo', 'chinos', 'court_sneaker'],
  wide_leg_trousers: ['rib_turtleneck', 'wide_leg_trousers', 'block_heel'],
  joggers: [dye('hoodie', '#ba7862', '#7b463c'), 'joggers', 'runner'],
  cargo_pants: [dye('henley', '#dfc9a7', '#917050'), 'cargo_pants', 'hiking_boot'],
  bermuda_shorts: ['camp_shirt', 'bermuda_shorts', 'penny_loafer'],
  track_shorts: [dye('athletic_jersey', '#f4e3bf', '#803648'), 'track_shorts', 'runner'],

  pencil_skirt: ['oxford_shirt', 'pencil_skirt', 'block_heel'],
  pleated_skirt: ['cable_sweater', 'pleated_skirt', 'penny_loafer'],
  a_line_skirt: [dye('rib_turtleneck', '#21374b', '#142539'), 'a_line_skirt', 'chelsea_boot'],
  maxi_skirt: [bone, 'maxi_skirt', 'block_heel'],
  wrap_dress: ['wrap_dress', 'evening_pump'],
  shirt_dress: ['shirt_dress', 'penny_loafer'],
  shift_dress: ['shift_dress', 'court_sneaker'],

  court_sneaker: ['pique_polo', flax, 'court_sneaker'],
  runner: [dye('track_top', '#2e5162', '#de7848'), 'basic_shorts', 'runner'],
  derby: ['oxford_shirt', 'chinos', 'derby'],
  penny_loafer: ['cardigan', slate, 'penny_loafer'],
  chelsea_boot: ['blazer', cream, 'chelsea_boot'],
  hiking_boot: ['field_jacket', 'cargo_pants', 'hiking_boot'],
  high_top: ['breton', 'bermuda_shorts', 'high_top'],
  block_heel: ['pintuck_blouse', slate, 'block_heel'],
};

const model = (skinHex, id, color, irisHex, morphs) => ({ skinHex, hair: { id, color }, irisHex, morphs });
const cast = {
  female: [
    model('#cc9577', 'bob', '#743d26', '#547471', { face_narrow: .22 }),
    model('#89533d', 'bun', '#241e25', '#4b3127', { face_soft: .44 }),
    model('#dda982', 'ponytail', '#39241e', '#514133', { face_narrow: .56 }),
    model('#b37759', 'short', '#261c1e', '#65432c', { adult_age: .45 }),
    model('#deaa8d', 'bun', '#794b2a', '#45616f', { face_soft: .42 }),
    model('#985d45', 'ponytail', '#352125', '#56392c', { face_narrow: .27 }),
  ],
  male: [
    model('#996349', 'short', '#291f1d', '#564539', { face_narrow: .3 }),
    model('#da9d7c', 'short', '#693a24', '#527472', { adult_age: .28 }),
    model('#774330', 'short', '#201920', '#4e3827', { face_soft: .43 }),
    model('#d5a580', 'bun', '#392722', '#625441', { face_narrow: .58 }),
    model('#b5795a', 'short', '#4a3027', '#584c33', { face_soft: .52 }),
    model('#c19273', 'short', '#70635a', '#576577', { adult_age: .72 }),
  ],
};

function standing(family, i, section, az, outfit) {
  const first = family === 'female', footwear = section === 'footwear';
  const includes = (...ids) => outfit.some(piece => ids.includes(piece.id ?? piece));
  // Keep the exposed forearm clear of the waist. Allow for the
  // pocket bags on the longer coats and trousers when the hand swings.
  const short = includes('contrast_v_neck', 'athletic_jersey', 'camp_shirt', 'pique_polo', 'basic_top');
  const bulky = includes('field_jacket', 'peacoat', 'wide_leg_trousers', 'cardigan', 'track_shorts');
  const lowBand = includes('joggers');
  const twist = first ? [2, -4, 3, -2, -3, 5][i] : [5, 3, -2, 6, -4, 4][i];
  // Step the far shoe forward in the steeper three-quarter views, so
  // neither toe hides the other heel in projection.
  const rightForward = footwear ? !first : (i % 2 === 0) === first;
  const stride = lowBand ? 4 : footwear ? 6 : [7, 5, 6, 8, 4, 7][i];
  const joints = {
    head: { yaw: Math.round(az * .65) - twist, tilt: first ? -2 : 1, pitch: 2 },
    spine: { twist, side: rightForward ? -2 : 2, lean: i % 2 ? 1 : -1 },
  };
  for (const side of ['l', 'r']) {
    const forward = rightForward === (side === 'r');
    // Let the arm swing back opposite the advancing knee. Take the
    // tilt out of the hanging arm so the cuff clears the high hip.
    const lift = short ? 13 : bulky || lowBand ? 12 : (first ? 9 : 7) + (section === 'skirts' ? 2 : 0);
    const tilt = joints.spine.side * (side === 'l' ? 1 : -1);
    const raise = forward ? stride : -stride + 2;
    const flex = forward ? 6 : 2;
    const abduct = short || lowBand ? lift + Number(forward) : lift + tilt + Number(forward);
    joints['shoulder_' + side] = { abduct, raise: forward ? (short ? -7 : -13) : -2 };
    joints['elbow_' + side] = { flex: forward ? 15 : 20 + 4 * (i % 3) };
    joints['wrist_' + side] = { abduct: -4, flex: -6, twist: forward ? 51 : 42 };
    joints['hip_' + side] = { abduct: lowBand ? 2 : forward ? 0 : 3, twist: forward ? 12 : 4, raise };
    joints['knee_' + side] = { flex };
    joints['ankle_' + side] = { flex: raise - flex };
  }
  return { surfaceY: 0, joints, morphs: { expr_smile_duchenne: [.38, .56, .28, .47, .31, .49][i] } };
}

function style(id, number, family, section) {
  const first = family === 'female', footwear = section === 'footwear';
  const i = (number + 4) % cast[family].length;
  const az = footwear ? (first ? -26 : 46) : (first ? [-12, -6, -16, -9, -19, -5] : [25, 34, 24, 32, 21, 36])[i];
  const pose = standing(family, i, section, az, outfits[id]);
  const recipe = { quality: 'studio', ...cast[family][i], wardrobe: outfits[id], pose };
  // Keep the ends above standing and rolled collars.
  if (recipe.hair.id === 'bob' && ['rib_turtleneck', 'pique_polo'].some(top => recipe.wardrobe.includes(top))) {
    recipe.hair = { ...recipe.hair, id: 'bun' };
  }
  return { recipe, camera: { az, el: footwear ? 5 : 3 } };
}

let number = 0;
export const looks = sections.flatMap(section => section.ids.map(id => {
  const recipes = {}, cameras = {};
  number++;
  if (!outfits[id]?.some(piece => (piece.id ?? piece) === id)) throw new Error('Missing featured piece ' + id);
  for (const family of views) {
    const { recipe, camera } = style(id, number, family, section.id);
    recipes[family] = recipe;
    cameras[family] = camera;
  }
  return { number, ...describe(id), section: section.id, back: id === section.back, recipes, cameras };
}));

// Use the very same posed figures as the paired sheets. A higher camera
// shows the inside of a returned edge, even where a flap covers the opening.
for (const [id, piece, family, at, az, el, span, title] of [
  ['patch', 'oxford_shirt', 'male', [.074, -.193, .126], 27, 38, .165, 'Oxford   /   turned opening'],
  ['flap', 'denim_jacket', 'female', [.077, -.175, .165], 34, 15, .175, 'Denim   /   flap and snap'],
  ['scoop', 'wide_leg_trousers', 'female', [.156, -.595, .096], 36, 20, .24, 'Linen   /   scoop pocket'],
  ['bellows', 'cargo_pants', 'male', [.184, -.822, -.003], 75, 4, .258, 'Cargo   /   bellows pocket'],
]) {
  const { number } = looks.find(item => item.id === piece);
  studies.push({ id, look: String(number).padStart(2, '0'), piece, family, at, az, el, span, title });
}

// Keep the full and detail frames of each hero outfit on a single pose.
// Azimuth is relative to the model. The wrap crosses to the model's left.
const heroOutfits = [
  { id: 'A', wardrobe: [chalk, 'blazer', 'pleated_trousers', dye('derby', '#4b2b21', '#241e1b')],
    angles: [[-18, -12], [30, 18]], modelIndex: 1, belowWaist: .29 },
  { id: 'B', wardrobe: ['hoodie', 'jeans', 'court_sneaker'],
    angles: [[-19, -14], [21, 10]], modelIndex: 4, belowWaist: .195 },
  { id: 'C', wardrobe: outfits.wrap_dress,
    angles: [[23, 16]], modelIndex: 0, belowWaist: .21 },
  { id: 'D', wardrobe: outfits.dinner_jacket, angles: [[-14, -8], [17, 7]], modelIndex: 2, belowWaist: .29 },
];

export const heroes = heroOutfits.map(({ id, wardrobe, angles, modelIndex, belowWaist }) => {
  const recipes = {}, cameras = {};
  angles.forEach(([az, detailAz], j) => {
    const family = views[j];
    const pose = standing(family, modelIndex, id === 'C' ? 'skirts' : 'tops', az, wardrobe);
    const { head, spine } = pose.joints;
    head.yaw = Math.round(az * .73) - spine.twist;
    pose.eyes = { yaw: az - spine.twist - head.yaw, pitch: 3 };
    const build = id === 'B' ? 'athletic' : 'lean';
    const styling = { ...cast[family][modelIndex] };
    if (id === 'C') styling.hair = { id: 'bun', color: '#362021' };
    if (id === 'A') pose.joints.head.pitch = 1;
    recipes[family] = { quality: 'studio', build, ...styling, wardrobe, pose };
    cameras[family] = { az, el: 3, width: 800, pixels: 1700, detailAz, belowWaist };
  });
  return { id, recipes, cameras };
});

export function studyRecipe(id) {
  const { look, family, piece } = studies.find(study => study.id === id);
  if (piece) return structuredClone(looks.find(item => item.id === piece).recipes[family]);
  const recipe = structuredClone(heroes.find(hero => hero.id === look).recipes[family]);
  if (look === 'A') recipe.wardrobe.find(p => p.id === 'oxford_shirt').buttoned = id !== 'open';
  if (id === 'front' || id === 'profile') recipe.wardrobe = recipe.wardrobe.filter(p => (p.id ?? p) !== 'blazer');
  return recipe;
}
