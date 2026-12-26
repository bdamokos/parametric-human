// Part origins lie at the base centre of a vessel or the working end of a tool.
// The hand uses the dimensions below for contact even when a client supplies
// more detailed meshes for the table setting.
import { flatware } from './flatware.mjs';
const glass = { color: '#c4e6ed', opacity: .31, thickness: .002 };
const juice = { color: '#da7f27', fill: .79 };
const cylinder = (id, radius, height, y, extra = {}) => ({ id, type: 'cylinder', radius, height, center: [0, y, 0], ...extra });
const box = (id, half, center, extra = {}) => ({ id, half, center, ...extra });

function vessel(name, sign) {
  const mug = name === 'mug', bottle = name === 'bottle', coffee = name === 'takeaway';
  const rim = bottle ? 'neck' : coffee ? 'lid' : 'cup';
  const height = bottle ? .156 : coffee ? .132 : mug ? .116 : .124;
  const radius = bottle ? .031 : mug ? .040 : .033;
  const cup = cylinder('cup', radius, height, height / 2, mug ? {
    color: '#135c6a', thickness: .003, liquid: { color: '#40241a', fill: .78 },
  } : coffee ? { color: '#e5d3b0', bands: [[-.01, .068, '#986639']] } : { ...glass, liquid: { ...juice } });
  const parts = [cup];
  let handle = { part: 'cup', style: 'wrap', offset: -.005 };
  if (bottle) {
    parts.push(cylinder('collar', .024, .015, height + .0075, glass),
      cylinder('neck', .014, .039, height + .0345, { ...glass, bands: [[.012, .005, '#3c7c95']] }));
  }
  if (coffee) parts.push(cylinder('lid', .035, .012, height + .006, { color: '#333433' }));
  if (mug) {
    const x = .062 * sign, y = height / 2;
    const ceramic = { color: cup.color, cornerRadius: .0036 };
    parts.push(box('handle', [.024, .004, .008], [x, y + .046, 0], ceramic),
      box('loop', [.006, .046, .008], [.080 * sign, y, 0], ceramic),
      box('foot', [.024, .004, .008], [x, y - .046, 0], ceramic));
    handle = { part: 'loop', style: 'loop', thumbRest: 'handle' };
  }
  return { massKg: mug ? .58 : bottle ? .39 : .29, parts, handles: [handle],
    // A sip from a tall glass takes less out of it, so the elbow stays down.
    motion: { type: 'sip', rim, tiltDeg: bottle ? 67 : mug ? 44 : 43, after: name === 'glass' ? .755 : .67 } };
}

function handheld(name) {
  const stick = name === 'breadstick';
  const id = stick ? name : 'roll', height = stick ? .174 : .150;
  const part = cylinder(id, stick ? .0075 : .0135, height, height / 2,
    { color: stick ? '#d5a35b' : '#bf8142', bite: stick ? .021 : .024 });
  return { massKg: stick ? .018 : .074, parts: [part],
    handles: [{ part: id, style: 'pinch', offset: stick ? -.040 : -.029 }],
    motion: { type: 'bite', held: true, handheld: true } };
}

function cutlery(name) {
  const knife = name === 'cut';
  const parts = flatware(knife ? 'knife' : name);
  const handles = [{ part: 'shaft', style: knife ? 'cutting' : 'scoop' }];
  if (knife) {
    // The index finger presses the back of the fork. Turn the curved
    // tines down without turning the hand over into a scooping grip.
    for (const p of flatware('fork')) {
      const [x, y, z] = p.center;
      parts.push({ ...p, fixed: true, id: 'pin_' + p.id, center: [-x, y, -z], yaw: 180 });
    }
    handles.push({ part: 'pin_shaft', style: 'cutting' });
  }
  const bowl = name === 'spoon';
  const course = { bowl, sliced: name === 'fork', servings: 3, width: .024,
    // Half extents of one mouthful. It has to pass between the teeth whole.
    ...!bowl && { piece: name === 'fork' ? [.0105, .007, .0105] : [.012, .009, .012] } };
  parts.push(box('bite', bowl ? [.011, .012, .0045] : [.012, .012, .009], [0, .013, bowl ? -.002 : 0],
    { color: bowl ? '#dc812b' : '#d27a4b', morsel: true, fixed: knife }));
  const motion = knife ? { type: 'cut', held: true, seconds: 2.4, course }
    : { type: 'bite', held: true, handheld: false, course };
  return { parts, handles, massKg: .074, motion };
}

export function diningObject(name, hand = 'right') {
  if (hand !== 'left' && hand !== 'right') throw RangeError('Expected left or right hand');
  if (['mug', 'glass', 'bottle', 'takeaway'].includes(name)) return vessel(name, hand === 'right' ? -1 : 1);
  if (['snack', 'breadstick'].includes(name)) return handheld(name);
  if (['fork', 'spoon', 'cut'].includes(name)) return cutlery(name);
  throw RangeError('Unknown dining object ' + name);
}
