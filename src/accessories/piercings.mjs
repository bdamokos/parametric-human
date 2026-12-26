// Everyday piercings of the ear, the face and the navel, for adults. Each is a place that
// is measured on the figure, with hardware for `pierces`. Sizes are in millimetres.
import { Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { adultsOnly, pierces } from './pierces.mjs';
import { createSites } from './piercing-sites.mjs';

const clear = '#f7fafc';
// [place, hardware, more for pierces]. `size` in a recipe replaces the ball of a stud, the
// diameter of a ring and the length of a bar.
const PIECES = {
  helix_stud: ['helix', { kind: 'stud', ball: 3, gem: clear, back: true }], helix_ring: ['helix', { kind: 'ring', gauge: 1, diameter: [6, 8] }, { swing: [4, 12] }],
  tragus_stud: ['tragus', { kind: 'stud', ball: 2.5 }], conch_stud: ['conch', { kind: 'stud', ball: 4, flat: true }], lobe_stud: ['lobe', { kind: 'stud', ball: 3, gem: clear, back: true }],
  nostril_stud: ['nostril', { kind: 'stud', ball: 2, gem: clear }], nostril_ring: ['nostril', { kind: 'ring', gauge: .8, diameter: [6, 9] }, { swing: [3, 15] }],
  // A septum ring turns about both holes, so it swings back and forth and hardly to the side.
  septum_ring: ['septum', { kind: 'clicker', gauge: 1.2, diameter: [9, 14] }, { swing: [6, 40] }], septum_horseshoe: ['septum', { kind: 'horseshoe', gauge: 1.2, diameter: [9, 14], ball: 3 }, { swing: [6, 40] }],
  eyebrow_barbell: ['eyebrow', { kind: 'curved_barbell', gauge: 1.2, ball: 3 }],
  lip_stud: ['lip', { kind: 'stud', ball: 3 }], lip_ring: ['lip', { kind: 'ring', gauge: .9, diameter: [8, 12] }, { rest: 'hug' }],
  navel_barbell: ['navel', { kind: 'curved_barbell', gauge: 1.6, ball: [4, 5], gem: clear }],
};
const both = name => [name + '_l', name + '_r'], SOCKETS = { septum: ['septum'], navel: ['navel'], lobe: both('ear'), lip: ['lip', ...both('lip')] };

// The measured face and ears of a skin, which the pieces on it share.
const measured = new WeakMap();
function sitesOf(figure, skin) {
  if (!measured.has(skin)) measured.set(skin, createSites(figure, skin));
  return measured.get(skin);
}

function piercing(id, [place, usual, more]) {
  const lobe = place === 'lobe', ring = /ring$/.test(usual.kind);
  function specOf(figure, socket, { size, hole = 2, metal, color, gem = usual.gem }) {
    if (size !== undefined && !(size >= 1 && size <= 20)) throw new RangeError('Expected the size of ' + id + ' from 1 to 20 millimetres');
    if (lobe && ![1, 2, 3].includes(hole)) throw new RangeError('Expected hole 1, 2 or 3 of the lobe');
    const side = socket.endsWith('_r') ? -1 : socket.endsWith('_l') ? 1 : 0, ear = 'ear_' + (side < 0 ? 'r' : 'l');
    // Read now, because the joints may have moved when the skin is ready.
    const middle = figure.meta.landmarks?.[ear] && figure.socket(ear).getWorldPosition(new Vector3());
    const main = size === undefined ? {} : usual.diameter ? { diameter: size } : usual.kind === 'stud' ? { ball: size } : { length: size };
    return {
      name: id + '@' + socket, ...more, hardware: { ...usual, ...main, metal: metal ?? color ?? 'titanium', gem },
      site: ({ skin }) => ({ ...sitesOf(figure, skin)[place](side, { ring, hole }, middle), bone: contract.sockets[socket].bone }),
    };
  }
  return {
    sockets: SOCKETS[place] ?? both(place), options: ['color', 'metal', 'gem', 'size', ...lobe ? ['hole'] : []],
    paint({ figure, socket, options, tone }) {
      adultsOnly(figure);
      // The hollow of a navel comes later and draws the skin above it down.
      return pierces.paint({ figure, tone }, { ...specOf(figure, socket, options), ...place === 'navel' && { reach: .012 } });
    },
    install({ figure, socket, options }) {
      adultsOnly(figure);
      return pierces(figure, specOf(figure, socket, options));
    },
  };
}

export const parts = Object.fromEntries(Object.entries(PIECES).map(([id, piece]) => [id, piercing(id, piece)]));

const ear = { at: 'ear_l', offset: [0, .025, 0], az: 72, height: .1 };
const entry = (id, label, family, at, az = 25, height = .09) => ({ id, label, group: 'piercings', family, shot: typeof at === 'string' ? { at, az, height } : at });
export const catalog = [
  entry('helix_stud', 'Helix stud', 'female', ear), entry('helix_ring', 'Helix ring', 'female', ear),
  entry('tragus_stud', 'Tragus stud', 'female', ear), entry('conch_stud', 'Conch disc', 'male', ear), entry('lobe_stud', 'Upper lobe stud', 'female', ear),
  entry('nostril_stud', 'Nostril stud', 'female', 'nostril_l'), entry('nostril_ring', 'Nostril ring', 'female', 'nostril_l'),
  entry('septum_ring', 'Septum clicker', 'female', 'septum', 10), entry('septum_horseshoe', 'Septum horseshoe', 'male', 'septum', 10),
  entry('eyebrow_barbell', 'Eyebrow barbell', 'male', 'eyebrow_l'), entry('lip_stud', 'Labret stud', 'male', 'lip', 15), entry('lip_ring', 'Lip ring', 'female', 'lip_l'),
  entry('navel_barbell', 'Navel barbell', 'female', 'navel', 15, .16),
];
