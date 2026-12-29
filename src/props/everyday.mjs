// MIT code · CC0 1.0 procedural geometry. Local origin on the table, +Z away from the reader.
import { expectOptions } from '../shared/options.mjs';
import { DETAIL, builder, dress } from './parts.mjs';
import { flask, coffee } from './everyday-drinks.mjs';
import { notebook, laptop } from './everyday-desk.mjs';
import { createObjectProp, OBJECTS } from './objects.mjs';
import { diningObject } from './dining.mjs';

const looks = {
  enamel: ['#107575', .38, .14], steel: ['#ccd0cc', .29, .72], lid: ['#303338', .42],
  kraft: ['#b77942', .95], ink: ['#12161c', .45], paper: ['#fff6dc', .84],
  cloth: ['#304562', .85], foil: ['#ffbc60', .38, .28], ribbon: ['#bc482b', .73],
  edge: ['#dac5a0', .9], alloy: ['#98a3b2', .36, .65],
  keys: ['#38404c', .5], screen: ['#c96448', .24], sea: ['#225164', .24],
};

function carry(massKg, parts, handle, offset = [0, .06, 0]) {
  return { massKg, parts, handles: [handle], motion: { type: 'path', held: true,
    poses: [{ offset, seconds: .65 }, { offset: [0, 0, 0], seconds: .65 }] } };
}

function panel(half, mass, hand, extra = []) {
  const part = { id: 'board', half, center: [0, half[1], 0] };
  const grip = x => ({ part: part.id, style: 'grip', point: [x, half[1], -half[2]], normal: [0, 0, -1] });
  const x = half[0] < .1 ? 0 : hand === 'right' ? -.087 : .087;
  const object = carry(mass, [part, ...extra], grip(x), [0, 0, -.03]);
  if (x) object.handles.push(grip(-x));
  return object;
}

const items = {
  flask: [flask, () => carry(.56, [{ id: 'body', type: 'cylinder', radius: .033, height: .16, center: [0, .08, 0] }],
    { part: 'body', style: 'wrap' })],
  coffee: [coffee, () => diningObject('takeaway')],
  notebook: [notebook, hand => panel([.0705, .0104, .105], .34, hand)],
  laptop: [laptop, hand => panel([.153, .0054, .1055], 1.18, hand, [{ id: 'display', half: [.153, .095, .032], center: [0, .108, .131] }])],
};

export function createEveryday(name, options = {}) {
  if (!Object.hasOwn(items, name)) throw RangeError('Unknown prop ' + name);
  expectOptions(options, ['level', 'colors', 'hand'], 'option for ' + name);
  const { level = 'live', colors = {}, hand = 'right' } = options;
  if (!Object.hasOwn(DETAIL, level)) throw RangeError('Unknown level ' + level);
  if (!['left', 'right'].includes(hand)) throw RangeError('Expected left or right hand');
  expectOptions(colors, Object.keys(looks), 'colour');
  const [make, describe] = items[name], b = builder(DETAIL[level]);
  make(b);
  const materials = dress(colors, Object.fromEntries(Object.entries(looks).map(([key, [color, roughness, metalness = 0]]) =>
    [key, { color, roughness, metalness }])));
  const root = b.group(materials, name);
  if (name === 'notebook') {
    const pen = createObjectProp({ parts: OBJECTS.pen.parts }, { segments: b.detail.round }).root;
    pen.rotation.x = Math.PI / 2;
    pen.position.set(-.033, .0264, -.044);
    root.add(pen);
  }
  return {
    root, object: describe(hand),
    apply({ moving }) {
      root.position.fromArray(moving.position);
      root.quaternion.fromArray(moving.rotation);
    },
    dispose() {
      root.removeFromParent();
      root.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); });
    },
  };
}
