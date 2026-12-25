// The British two-handed manual alphabet, as signed by a right-handed person.
// Directions are [to the hand's own side, up, forward], places in space
// [to the hand's own side, up, forward] from the breastbone, in metres.
// Contacts follow the charts of the British Deaf Association and Signature,
// read from the signer's own point of view, as they are drawn.
import angles from './bsl-angles.mjs';

const bda = 'https://bda.org.uk/wp-content/uploads/2023/04/BSL-Fingerspelling-Chart.pdf';
const signature = 'https://www.signature.org.uk/docs/Signature_Fingerspelling_Chart.pdf';

const shapes = {
  point: { fingers: 'closed', index: 'straight', thumb: 'across' },
  open: { spread: 'apart', thumb: 'out' },
  flat: { spread: 'together', thumb: 'beside' },
  palm: { spread: 'natural', thumb: 'out' },
  two: { fingers: 'closed', index: 'straight', middle: 'straight', spread: 'together', thumb: 'across' },
  three: { fingers: 'closed', index: 'straight', middle: 'straight', ring: 'straight', spread: 'together', thumb: 'tucked' },
  fork: { fingers: 'closed', index: { spread: 15 }, middle: { spread: -9 }, thumb: 'across' },
  fan: { index: { spread: 20 }, middle: { spread: 4 }, ring: { spread: -12 }, pinky: { spread: -28 }, thumb: 'forward' },
  fist: { fingers: 'closed', thumb: 'across' },
  hook: { fingers: 'closed', index: 'hooked', thumb: 'across' },
  little: { fingers: 'closed', pinky: { mcp: 36, pip: 56, dip: 30, spread: 0 }, thumb: 'across' },
  hang: { fingers: 'closed', index: { mcp: 26, pip: 50, dip: 30 }, thumb: 'across' },
  corner: { spread: 'together', thumb: 'forward' },
  offer: { spread: 'apart', thumb: 'out', pinky: { mcp: 34, pip: 34, dip: 16, spread: -24 } },
  curve: { fingers: 'closed', index: 'round', thumb: 'round' },
  clasp: { fingers: 'closed', index: { mcp: 48, pip: 52, dip: 28 }, thumb: 'round' },
  ring: { fingers: { bend: 'round', mcp: 52 }, index: 'ring', thumb: 'opposed', contacts: [{ a: 'thumb.tip', b: 'index.tip', slide: .5, face: .4 }] },
  bent: { fingers: { bend: 'straight', mcp: 24 }, spread: 'together', thumb: 'beside' },
};

// The base hand, ready for a fingertip, for the palm and on edge.
const vowels = { shape: 'open', space: [0, .07, .26], along: [.32, .8, .5], palm: [-.72, .42, -.55] };
const palm = { shape: 'palm', space: [.01, .03, .26], along: [-.3, .5, .8], palm: [-.62, .55, -.55] };
const upright = { shape: 'point', space: [.04, .08, .25], along: [.05, 1, .15], palm: [-1, .05, 0] };

// A fingertip on a fingertip.
const tip = place => ({ shape: 'point', place, patch: 'index.tip', along: [-.62, .62, .48], palm: [-.1, -.6, .8], slide: .8 });

const letters = {
  A: { weak: vowels, strong: tip('thumb.tip') },
  B: { weak: { shape: 'ring', space: [.05, .06, .26], along: [-.6, .75, .2], palm: [-.75, -.6, 0] },
    strong: { shape: 'ring', place: 'thumb.tip', patch: 'thumb.tip', along: [-.6, .75, .2], palm: [-.75, -.5, -.35], turn: 14 } },
  C: { strong: { shape: 'curve', space: [.16, .09, .25], along: [-.62, .74, .25], palm: [-.76, -.65, 0] } },
  D: { weak: upright, strong: { shape: 'clasp', place: 'index.distal.pad', patch: 'index.tip', lie: [{ patch: 'thumb.tip', weight: 8 }], along: [-.28, .95, 0], palm: [-.92, -.22, .3], turn: 14, loose: 1.6 } },
  E: { weak: vowels, strong: tip('index.tip') },
  F: { weak: { shape: 'two', space: [.02, .04, .26], along: [-.42, .62, .66], palm: [-.2, -.75, .6] },
    strong: { shape: 'two', place: 'middle.middle.back', patch: 'middle.middle.pad', lie: [{ patch: 'index.middle.pad', weight: 1 }], along: [-.62, .55, .55], palm: [0, -.75, .66], turn: 14 } },
  G: { weak: { shape: 'fist', space: [.02, .02, .26], along: [-.72, 0, .7], palm: [-.7, 0, -.72] },
    strong: { shape: 'fist', place: 'index.proximal.radial', patch: 'pinky.proximal.ulnar', along: [-.72, 0, .7], palm: [-.7, 0, -.72], slide: .3, press: .0003, turn: 14 } },
  H: { weak: palm, time: .42, strong: { shape: 'flat', place: 'palm@.35,0', patch: 'middle.middle.pad', lie: ['index', 'middle', 'ring'].map(digit => ({ patch: digit + '.distal.pad', weight: 1 })), along: [-.62, .6, .5], turn: 8,
    path: [{ place: 'palm@.62,0' }, { place: 'palm@.95,0' }, { place: 'middle.proximal.pad' }, { place: 'middle.middle.pad' }] } },
  I: { weak: vowels, strong: tip('middle.tip') },
  J: { weak: vowels, time: .6, strong: { ...tip('middle.tip'), path: [{ place: 'middle.middle.pad' }, { place: 'middle.proximal.pad' }, { place: 'palm@.95,0' }, { place: 'palm@.68,0' }, { place: 'palm@.42,.1' }, { place: 'palm@.38,.45' }, { place: 'palm@.45,.8' }, { place: 'thumb.proximal.pad' }, { place: 'thumb.distal.pad' }, { place: 'thumb.tip' }] } },
  K: { weak: upright, strong: { shape: 'hook', place: 'index.middle.pad', patch: 'index.middle.back', along: [-.95, .2, .2], palm: [-.1, -1, 0], turn: 14 } },
  L: { weak: palm, strong: { shape: 'point', place: 'palm@.62,-.05', patch: 'index.middle.pad', lie: [{ patch: 'index.distal.pad', weight: 2 }], along: [-.62, .6, .5], turn: 14 } },
  M: { weak: palm, strong: { shape: 'three', place: 'palm@.62,-.05', patch: 'middle.middle.pad', lie: ['index', 'middle', 'ring'].map(digit => ({ patch: digit + '.distal.pad', weight: 2 })), along: [-.62, .6, .5], turn: 14 } },
  N: { weak: palm, strong: { shape: 'two', place: 'palm@.62,-.05', patch: 'middle.middle.pad', lie: ['index', 'middle'].map(digit => ({ patch: digit + '.distal.pad', weight: 2 })), along: [-.62, .6, .5], turn: 14 } },
  O: { weak: vowels, strong: tip('ring.tip') },
  P: { weak: upright, strong: { shape: 'ring', place: 'index.tip', patch: 'index.distal.back', along: [-.6, .75, .25], palm: [-.7, -.6, .3], slide: 1, turn: 14 } },
  Q: { weak: { shape: 'ring', space: [.03, .06, .26], along: [-.6, .75, .2], palm: [-.75, -.6, 0] },
    strong: { shape: 'hang', place: 'thumb.distal.radial', patch: 'index.middle.pad', along: [-.35, .85, .35], palm: [-.7, -.6, .2], turn: 14 } },
  R: { weak: palm, strong: { shape: 'hook', place: 'palm@.55,0', patch: 'index.middle.ulnar', along: [-.62, .6, .5], palm: [-.6, -.8, .1], turn: 18 } },
  S: { weak: { ...palm, shape: 'offer' },
    strong: { shape: 'little', place: 'pinky.distal.pad', patch: 'pinky.middle.pad', along: [-.5, .75, .4], palm: [0, -1, .1], turn: 18 } },
  T: { weak: palm, strong: { shape: 'point', place: 'palm@.3,-1.15', patch: 'index.tip', along: [-.5, .75, .45], palm: [-.6, -.65, .4], turn: 18 } },
  U: { weak: vowels, strong: tip('pinky.tip') },
  V: { weak: palm, strong: { shape: 'fork', place: 'palm@.62,-.05', patch: 'middle.middle.pad', lie: ['index', 'middle'].map(digit => ({ patch: digit + '.distal.pad', weight: 2 })), along: [-.62, .6, .5], turn: 14 } },
  W: { weak: { shape: 'fan', space: [.03, .04, .26], along: [-.55, .8, .25], palm: [-.8, -.55, 0] },
    strong: { shape: 'fan', place: 'index.middle.radial', patch: 'index.middle.ulnar', way: [.55, -.8, 0], along: [-.55, .8, .25], palm: [-.8, -.55, 0], turn: 14 } },
  X: { weak: { shape: 'point', space: [.03, .05, .26], along: [-.55, .8, .25], palm: [-.8, -.55, 0] },
    strong: { shape: 'point', place: 'index.middle.radial', patch: 'index.middle.ulnar', along: [-.55, .8, .25], palm: [-.8, -.55, 0], turn: 14 } },
  Y: { weak: { shape: 'corner', space: [.03, .06, .26], along: [.05, 1, .15], palm: [-.9, 0, -.42] },
    strong: { shape: 'point', place: 'palm@.8,1.1', patch: 'index.distal.pad', along: [-.3, .95, .2], palm: [-.2, -.1, 1], turn: 18 } },
  Z: { weak: { shape: 'flat', space: [.03, .06, .26], along: [.05, 1, .15], palm: [-1, .05, 0] },
    strong: { shape: 'bent', place: 'palm', patch: 'middle.tip', lie: [{ patch: 'index.tip', weight: .6 }, { patch: 'ring.tip', weight: .6 }], along: [-1, .1, .1], palm: [0, -1, .1], turn: 14 } },
};

export default {
  id: 'bsl', name: 'British Sign Language alphabet', locale: 'en-GB', mouth: { language: 'en' }, reviewed: null,
  sources: [bda, signature], shapes, angles, letters,
};
