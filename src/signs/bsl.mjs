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
  // Its thumb stays behind the hand, clear of the thumb that it passes.
  sweep: { spread: 'together', thumb: { abduct: -24, flex: -4, roll: 0, mcp: 0, ip: 0 } },
  palm: { spread: 'natural', thumb: 'out' },
  two: { fingers: 'closed', index: 'straight', middle: 'straight', spread: 'together', thumb: 'across' },
  three: { fingers: 'closed', index: 'straight', middle: 'straight', ring: 'straight', spread: 'together', thumb: 'tucked' },
  fork: { fingers: 'closed', index: { spread: 20 }, middle: { spread: -14 }, thumb: 'across' },
  fan: { index: { spread: 18 }, middle: { spread: 4 }, ring: { spread: -8 }, pinky: { spread: -16 }, thumb: 'forward' },
  fist: { fingers: 'closed', thumb: 'across' },
  hook: { fingers: 'closed', index: 'hooked', thumb: 'across' },
  little: { fingers: 'closed', pinky: { mcp: 34, pip: 74, dip: 44, spread: 0 }, thumb: 'across' },
  hang: { fingers: 'closed', index: { mcp: 26, pip: 50, dip: 30 }, thumb: 'across' },
  corner: { spread: 'together', thumb: 'forward' },
  offer: { spread: 'apart', thumb: 'out', pinky: { mcp: 40, pip: 72, dip: 42, spread: -24 } },
  curve: { fingers: 'closed', index: 'round', thumb: 'round' },
  clasp: { fingers: 'closed', index: { mcp: 48, pip: 52, dip: 28 }, thumb: 'round' },
  // A closed ring of thumb and index below fingers that fan out, so that it can be seen into.
  loop: { fingers: { mcp: 8, pip: 20, dip: 8, spread: 0 }, ring: { mcp: -6, pip: 16, dip: 6, spread: -4 }, pinky: { mcp: -14, pip: 14, dip: 6, spread: -12 }, index: 'ring', thumb: 'opposed', contacts: [{ a: 'thumb.tip', b: 'index.tip', slide: .5, face: .4 }] },
  ring: { fingers: { mcp: 14, pip: 20, dip: 8 }, spread: 'natural', index: 'ring', thumb: 'opposed', contacts: [{ a: 'thumb.tip', b: 'index.tip', slide: .5, face: .4 }] },
};

// The base hand, ready for a fingertip, for the palm and on edge.
const vowels = { shape: 'open', space: [.05, -.02, .25], along: [-.72, .6, .35], palm: [-.35, .1, -.93] };
const palm = { shape: 'palm', space: [.05, -.03, .24], along: [0, .85, .5], palm: [-.85, -.25, .45] };
const upright = { shape: 'point', space: [.04, -.03, .25], along: [.05, 1, .15], palm: [-1, .05, 0] };

// A fingertip on a fingertip.
const tip = (place, along = [-.85, -.2, .3]) => ({ shape: 'point', place, patch: 'index.tip', along, palm: [-.1, -.9, .1], slide: .8 });

const letters = {
  A: { weak: vowels, strong: tip('thumb.tip', [-.7, -.65, .1]) },
  B: { weak: { shape: 'loop', space: [.05, .05, .27], along: [-.1, .98, 0], palm: [-.9, -.1, .4] },
    strong: { shape: 'loop', place: 'thumb.tip', patch: 'thumb.tip', lie: [{ patch: 'index.tip', weight: 4 }], along: [-.1, .98, 0], palm: [-.9, -.1, .4], turn: 14 } },
  C: { strong: { shape: 'curve', space: [.12, .02, .25], along: [-.62, .74, .25], palm: [-.76, -.65, 0] } },
  D: { weak: upright, strong: { shape: 'clasp', place: 'index.distal.pad', patch: 'index.tip', lie: [{ patch: 'thumb.tip', weight: 8 }], along: [-.28, .95, 0], palm: [-.92, -.22, .3], turn: 14, loose: 1.6 } },
  E: { weak: vowels, strong: tip('index.tip') },
  F: { weak: { shape: 'two', space: [.02, -.03, .25], along: [-.42, .62, .66], palm: [-.2, -.75, .6] },
    strong: { shape: 'two', place: 'middle.middle.back', patch: 'middle.middle.pad', lie: [{ patch: 'index.middle.pad', weight: 1 }], along: [-.62, .55, .55], palm: [0, -.75, .66], turn: 14 } },
  G: { weak: { shape: 'fist', space: [.02, -.05, .25], along: [-.72, 0, .7], palm: [-.7, 0, -.72] },
    strong: { shape: 'fist', place: 'index.proximal.radial', patch: 'pinky.proximal.ulnar', along: [-.72, 0, .7], palm: [-.7, 0, -.72], slide: .3, press: .0003, turn: 14 } },
  H: { weak: palm, time: .42, strong: { shape: 'sweep', place: 'palm@.35,0', patch: 'middle.middle.pad', lie: ['index', 'middle', 'ring'].map(digit => ({ patch: digit + '.distal.pad', weight: 1 })), along: [-.62, .6, .5], turn: 8,
    path: [{ place: 'palm@.62,0' }, { place: 'middle.proximal.pad' }, { place: 'middle.middle.pad' }] } },
  I: { weak: vowels, strong: tip('middle.tip') },
  J: { weak: vowels, time: .6, strong: { ...tip('middle.tip'), path: [{ place: 'middle.middle.pad' }, { place: 'middle.proximal.pad' }, { place: 'palm@.95,0' }, { place: 'palm@.68,0' }, { place: 'palm@.42,.1' }, { place: 'palm@.38,.45' }, { place: 'palm@.45,.8' }, { place: 'thumb.proximal.pad' }, { place: 'thumb.distal.pad' }, { place: 'thumb.tip' }] } },
  K: { weak: upright, strong: { shape: 'hook', place: 'index.middle.pad', patch: 'index.middle.back', along: [-.95, .2, .2], palm: [-.1, -1, 0], turn: 14 } },
  L: { weak: palm, strong: { shape: 'point', place: 'palm@.62,-.05', patch: 'index.middle.pad', lie: [{ patch: 'index.distal.pad', weight: 2 }], along: [-.62, .6, .5], turn: 14 } },
  M: { weak: palm, strong: { shape: 'three', place: 'palm@.62,-.05', patch: 'middle.middle.pad', lie: ['index', 'middle', 'ring'].map(digit => ({ patch: digit + '.distal.pad', weight: 2 })), along: [-.62, .6, .5], turn: 14 } },
  N: { weak: palm, strong: { shape: 'two', place: 'palm@.62,-.05', patch: 'middle.middle.pad', lie: ['index', 'middle'].map(digit => ({ patch: digit + '.distal.pad', weight: 3 })), along: [-.62, .6, .5], turn: 14, loose: 2 } },
  O: { weak: vowels, strong: tip('ring.tip') },
  P: { weak: upright, strong: { shape: 'ring', place: 'index.tip', patch: 'index.distal.back', along: [-.6, .75, .25], palm: [-.7, -.6, .3], slide: 1, turn: 14 } },
  Q: { weak: { shape: 'ring', space: [.03, 0, .25], along: [-.6, .75, .2], palm: [-.75, -.6, 0] },
    strong: { shape: 'hang', place: 'thumb.distal.radial', patch: 'index.distal.pad', along: [-.35, .85, .35], palm: [-.7, -.6, .2], turn: 14 } },
  R: { weak: palm, strong: { shape: 'hook', place: 'palm@.55,0', patch: 'index.middle.ulnar', along: [-.62, .6, .5], palm: [-.6, -.8, .1], turn: 18 } },
  S: { weak: { shape: 'offer', space: [.05, -.03, .25], along: [0, .87, .17], palm: [-.91, -.06, -.03] },
    strong: { shape: 'little', place: 'pinky.proximal.pad', patch: 'pinky.middle.pad', along: [-.87, .28, 0], palm: [.27, -1, .21], turn: 18 } },
  T: { weak: palm, strong: { shape: 'point', place: 'palm@.6,-1.1', patch: 'index.tip', along: [-.5, .8, .3], palm: [-.6, -.65, .4], turn: 18 } },
  U: { weak: vowels, strong: tip('pinky.tip') },
  V: { weak: palm, lift: .02, strong: { shape: 'fork', place: 'palm@.62,-.05', patch: 'middle.middle.pad', lie: ['index', 'middle'].map(digit => ({ patch: digit + '.distal.pad', weight: 3 })), along: [-.62, .6, .5], turn: 14, loose: 2 } },
  W: { weak: { shape: 'fan', space: [.03, -.05, .25], along: [-.55, .8, .25], palm: [-.8, -.55, 0] },
    strong: { shape: 'fan', place: 'index.middle.radial', patch: 'index.middle.ulnar', way: [.55, -.8, 0], along: [-.55, .8, .25], palm: [-.8, -.55, 0], turn: 14 } },
  X: { weak: { shape: 'point', space: [.03, -.03, .25], along: [-.55, .8, .25], palm: [-.8, -.55, 0] },
    strong: { shape: 'point', place: 'index.middle.radial', patch: 'index.middle.ulnar', along: [-.55, .8, .25], palm: [-.8, -.55, 0], turn: 14 } },
  Y: { weak: { shape: 'corner', space: [.03, -.03, .26], along: [.05, 1, .15], palm: [-.8, 0, .6] },
    strong: { shape: 'point', place: 'palm@.8,1.1', patch: 'index.distal.pad', along: [-.3, .95, .2], palm: [-.2, -.1, 1], turn: 18 } },
  Z: { weak: { shape: 'flat', space: [.03, -.06, .25], along: [.05, 1, .15], palm: [-.92, -.1, .35] },
    strong: { shape: 'flat', place: 'palm', patch: 'middle.tip', lie: [{ patch: 'index.tip', weight: .6 }, { patch: 'ring.tip', weight: .6 }], along: [-.95, 0, -.3], palm: [-.2, -.4, -.9], turn: 14 } },
};

export default {
  id: 'bsl', name: 'British Sign Language alphabet', locale: 'en-GB', mouth: { language: 'en' }, reviewed: null,
  sources: [bda, signature], shapes, angles, letters,
};
