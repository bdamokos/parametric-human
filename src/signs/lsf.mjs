// The one-handed alphabet of French Sign Language, for a right-handed person.
// Directions are [to the hand's own side, up, forward], places in space
// [to the hand's own side, up, forward] from the breastbone, in metres.
import angles from './lsf-angles.mjs';

const shapes = {
  thumb_out: { fingers: 'closed', thumb: 'out' },
  board: { spread: 'together', thumb: 'folded' },
  bowl: { fingers: 'round', spread: 'together', thumb: 'round' },
  index_ring: { fingers: 'ring', index: 'straight', thumb: 'opposed', contacts: [{ a: 'thumb.tip', b: 'middle.tip', slide: .5, face: .4 }] },
  claw: { fingers: { mcp: 24, pip: 104, dip: 66 }, spread: 'together', thumb: 'folded', lead: ['thumb'], contacts: [{ a: 'thumb.distal.back', b: 'middle.tip', slide: .2, face: 0 }] },
  // The index finger crosses the thumb. For an F it passes in front of it, for a
  // T behind it, as the reader sees them.
  over: { spread: 'together', index: { mcp: 58, pip: 34, dip: 10, spread: 14 }, thumb: { abduct: 4, flex: -4, roll: 20, mcp: 4, ip: 4 }, contacts: [{ a: 'thumb.pad', b: 'index.middle.radial', slide: .3, face: .2 }] },
  inside: { spread: 'together', index: { mcp: 50, pip: 50, dip: 16, spread: 16 }, thumb: { abduct: 12, flex: 26, roll: 0, mcp: 0, ip: 0 }, contacts: [{ a: 'thumb.distal.back', b: 'index.middle.ulnar', slide: .3, face: .2 }] },
  point: { fingers: 'closed', index: 'straight', thumb: 'across' },
  finger: { fingers: 'closed', index: 'straight', thumb: { abduct: 6, flex: 14, roll: 6, mcp: 6, ip: 8 }, contacts: [{ a: 'thumb.pad', b: 'index.proximal.radial', slide: .3, face: .4 }] },
  horns: { fingers: 'closed', index: 'straight', pinky: 'straight', thumb: 'across' },
  two: { fingers: 'closed', index: 'straight', middle: 'straight', spread: 'together', thumb: 'across' },
  fork: { fingers: 'closed', index: { spread: 15 }, middle: { spread: -9 }, thumb: 'across' },
  little: { fingers: 'closed', pinky: 'straight', thumb: 'across' },
  key: { fingers: 'closed', index: { spread: 8 }, middle: { mcp: 74, pip: 5, dip: 3 }, thumb: 'opposed', contacts: [{ a: 'thumb.tip', b: 'middle.middle.pad', slide: .4, face: .2 }] },
  corner: { fingers: 'closed', index: 'straight', thumb: 'out' },
  round: { like: 'O' },
  crossed: { fingers: 'closed', index: { mcp: 14, pip: 2, spread: -20 }, middle: { mcp: 0, pip: 40, dip: 18, spread: 14 }, thumb: 'across', squeeze: .0045,
    via: { index: { mcp: 60, spread: -20 }, middle: { mcp: -20, pip: 0, dip: 0, spread: 14 } } },
  fist: { fingers: 'closed', thumb: 'across', contacts: [{ a: 'thumb.pad', b: 'ring.middle.back', slide: .2, face: .3 }] },
  three: { fingers: 'straight', spread: 'apart', pinky: 'closed', thumb: 'across' },
  hooks: { fingers: 'closed', index: { mcp: 14, pip: 84, dip: 52, spread: 12 }, middle: { mcp: 14, pip: 84, dip: 52, spread: -8 }, thumb: 'across' },
  shaka: { fingers: 'closed', pinky: { spread: -20 }, thumb: 'out' },
};

const at = [.1, .12, .25];
const facing = { space: at, along: [.05, 1, .05], palm: [-.15, 0, 1] };
const profile = { space: at, along: [0, 1, .1], palm: [-1, .05, .45] };
// Turned a little, so that one sees which finger passes in front of which.
const half = { space: at, along: [.05, 1, .1], palm: [-.6, 0, .8] };
const across = { space: [.06, .1, .25], along: [-1, .05, .2], palm: [-.2, 0, -1] };
const still = (shape, way = facing) => ({ strong: { shape, ...way } });

const letters = {
  A: still('thumb_out'), B: still('board'), C: still('bowl', profile), D: still('index_ring', { ...facing, palm: [-.8, 0, .7] }), E: still('claw'), F: still('over', half),
  G: still('finger'), H: still('horns'), I: still('little'),
  J: { time: .5, strong: { shape: 'shaka', ...facing, along: [.6, .8, .1], path: [{ space: [.11, .08, .25], along: [.8, .55, .1] }, { space: [.13, .05, .25], along: [.95, .25, .1] }] } },
  K: still('key', { ...half, palm: [-.8, 0, .6] }), L: still('corner'), M: still('board', across), N: still('two', across), O: still('round', profile),
  P: { time: .34, strong: { shape: 'key', space: [.08, .12, .25], along: [-.45, .15, .85], palm: [-.3, -.9, .1], path: [{ space: [.08, .09, .26], along: [-.45, -.25, .85], palm: [-.3, -.9, -.2] }] } },
  Q: still('point', { space: [.09, .13, .24], along: [-.35, -.9, .2], palm: [-.6, .1, -.8] }),
  R: still('crossed'), S: still('fist'), T: still('inside', half), U: still('two'), V: still('fork'), W: still('three'), X: still('hooks'),
  Y: still('shaka'),
  Z: { time: .7, strong: { shape: 'point', ...facing, space: [.05, .15, .27], path: [{ space: [.12, .15, .27] }, { space: [.05, .08, .27] }, { space: [.12, .08, .27] }] } },
};

export default {
  id: 'lsf', name: 'French Sign Language alphabet', locale: 'fr', mouth: { language: 'fr' }, reviewed: null,
  // The movement of double letters is from the second one.
  sources: ['https://commons.wikimedia.org/wiki/File:Alphabet_LSF.gif', 'https://www.paperblog.fr/5206996/la-dactylologie/'],
  shapes, angles, letters, slide: [.08, 0, 0],
};
