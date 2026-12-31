// The one-handed alphabet of German Sign Language, for a right-handed person.
// Directions are [to the hand's own side, up, forward], places in space
// [to the hand's own side, up, forward] from the breastbone, in metres.
// Shapes follow the charts of the DGS Corpus and of Wikimedia Commons. The
// letters that point sideways are drawn there as the signer sees them.
import angles from './dgs-angles.mjs';

const shapes = {
  fist: { fingers: 'closed', thumb: 'across', contacts: [{ a: 'thumb.pad', b: 'ring.middle.back', slide: .2, face: .3 }] },
  thumb_up: { like: 'A' },
  thumb_out: { fingers: 'closed', thumb: 'out' },
  board: { spread: 'together', thumb: 'folded' },
  bowl: { fingers: 'round', spread: 'together', thumb: 'round' },
  index_ring: { fingers: 'ring', index: 'straight', thumb: 'opposed', contacts: [{ a: 'thumb.tip', b: 'middle.tip', slide: .5, face: .4 }] },
  claw: { fingers: { mcp: 24, pip: 104, dip: 66 }, spread: 'together', thumb: 'folded', lead: ['thumb'], contacts: [{ a: 'thumb.distal.back', b: 'middle.tip', slide: .2, face: 0 }] },
  pinch: { like: 'F' },
  point: { fingers: 'closed', index: 'straight', thumb: 'across' },
  // The index finger points from a bent knuckle and the thumb goes up behind it: a cross.
  cross: { fingers: 'closed', index: { mcp: 88, pip: 6, spread: -6 }, thumb: { abduct: -16, flex: 8, roll: 0, mcp: 0, ip: -6 }, contacts: [{ a: 'thumb.proximal.pad', b: 'index.proximal.radial', slide: .1, face: .1 }] },
  two: { fingers: 'closed', index: 'straight', middle: 'straight', spread: 'together', thumb: 'across' },
  fork: { fingers: 'closed', index: { spread: 15 }, middle: { spread: -9 }, thumb: 'across' },
  little: { fingers: 'closed', pinky: 'straight', thumb: 'across' },
  compass: { fingers: 'closed', index: { spread: 4 }, middle: { mcp: 78, pip: 5, dip: 3 }, thumb: 'opposed', contacts: [{ a: 'thumb.tip', b: 'middle.middle.pad', slide: .4, face: .2 }] },
  // Seen half from the side, index and middle finger stand apart like a pair of
  // compasses with the thumb between them.
  stride: { fingers: 'closed', index: { mcp: 0, spread: 6 }, middle: { mcp: 46, pip: 6, dip: 3 }, thumb: { as: 'opposed', roll: 30, ip: 4 }, contacts: [{ a: 'thumb.pad', b: 'middle.proximal.radial', slide: .3, face: .3 }] },
  corner: { fingers: 'closed', index: 'straight', thumb: 'out' },
  three_over: { like: 'M' },
  two_over: { like: 'N' },
  round: { like: 'O' },
  tongs: { fingers: 'closed', index: { mcp: 14 }, thumb: { abduct: 20, flex: 14, roll: 24, mcp: 10, ip: 12 } },
  crossed: { fingers: 'closed', index: { mcp: 14, pip: 2, spread: -20 }, middle: { mcp: 0, pip: 40, dip: 18, spread: 14 }, thumb: 'across', squeeze: .0045,
    via: { index: { mcp: 60, spread: -20 }, middle: { mcp: -20, pip: 0, dip: 0, spread: 14 } } },
  open: { spread: 'apart', thumb: 'out' },
  three: { fingers: 'straight', spread: 'apart', pinky: 'closed', thumb: 'across' },
  hook: { fingers: 'closed', index: 'hooked', thumb: 'across' },
  shaka: { fingers: 'closed', pinky: { spread: -20 }, thumb: 'out' },
};

const at = [.1, .12, .25];
const facing = { space: at, along: [.05, 1, .05], palm: [-.15, 0, 1] };
const profile = { space: at, along: [0, 1, .1], palm: [-1, .05, .45] };
const half = { space: at, along: [.05, 1, .1], palm: [-.72, 0, .7] };
const sideways = { space: [.08, .1, .25], along: [-1, .08, .2], palm: [-.2, 0, -1] };
const low = by => [at[0], at[1] - by, at[2]];
const down = shape => ({ time: .34, strong: { shape, ...facing, path: [{ space: low(.045) }] } });
const still = (shape, way = facing) => ({ strong: { shape, ...way } });

const letters = {
  A: still('thumb_up'), B: still('board'), C: still('bowl', profile), D: still('index_ring'), E: still('claw'), F: still('pinch'),
  G: still('point', sideways), H: still('two', sideways), I: still('little'),
  J: { time: .5, strong: { shape: 'little', ...facing, path: [{ space: [.1, .07, .26], palm: [-.6, 0, .8] }, { space: [.085, .045, .26], palm: [-1, 0, .1], along: [-.15, 1, .1] }, { space: [.06, .06, .25], palm: [-.6, 0, -.8], along: [-.5, .85, .05] }] } },
  K: still('stride', half), L: still('corner'), M: still('three_over'), N: still('two_over'), O: still('round', profile),
  P: still('compass', { space: [.08, .1, .25], along: [-.8, .05, .6], palm: [-.35, -.9, -.2] }),
  Q: still('tongs', { space: [.09, .13, .24], along: [-.35, -.9, .2], palm: [-.75, .1, -.65] }),
  R: still('crossed'), S: still('fist'), T: still('cross', { space: at, along: [-.1, .62, .78], palm: [-.99, 0, -.13] }), U: still('two'), V: still('fork'), W: still('three'),
  X: still('hook', profile), Y: still('shaka'),
  Z: { time: .7, strong: { shape: 'point', ...facing, space: [.05, .15, .27], path: [{ space: [.12, .15, .27] }, { space: [.05, .08, .27] }, { space: [.12, .08, .27] }] } },
  Ä: down('thumb_up'), Ö: { time: .34, strong: { shape: 'round', ...profile, path: [{ space: low(.045) }] } }, Ü: down('two'), ß: { time: .34, strong: { shape: 'fist', ...facing, space: low(.045), path: [{ space: at }] } },
  SCH: { time: .45, strong: { shape: 'open', ...facing, path: [{ palm: [-.5, 0, .85] }, { palm: [.2, 0, 1] }, { palm: [-.5, 0, .85] }] } },
  CH: { time: .34, strong: { shape: 'thumb_out', ...facing, path: [{ space: [at[0] - .06, at[1], at[2]] }] } },
};

export default {
  id: 'dgs', name: 'German Sign Language alphabet', locale: 'de', reviewed: null,
  sources: ['https://www.sign-lang.uni-hamburg.de/dgs-korpus/arbeitspapiere/DGS-Korpus_AP03-2018-01v04.1_en.pdf#page=25', 'https://commons.wikimedia.org/wiki/File:German_sign_language_alphabet.svg'],
  shapes, angles, letters, slide: [.08, 0, 0],
};
