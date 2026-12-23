// Part origins lie at the base centre of a vessel or the working end of a tool.
// The hand uses the dimensions below for contact even when a client supplies
// more detailed meshes for the table setting.
const steel = { color: '#b7bdc3', metalness: .8 };
const glass = { color: '#c4e6ed', opacity: .31, thickness: .002 };
const juice = { color: '#da7f27', fill: .79 };
const cylinder = (id, radius, height, y, extra = {}) => ({ id, type: 'cylinder', radius, height, center: [0, y, 0], ...extra });
const box = (id, half, center, extra = {}) => ({ id, half, center, ...extra });

function vessel(name, sign) {
  const mug = name === 'mug', bottle = name === 'bottle', coffee = name === 'takeaway';
  const rim = bottle ? 'neck' : coffee ? 'lid' : 'cup';
  const height = bottle ? .156 : coffee ? .132 : mug ? .14 : .124;
  const radius = bottle ? .031 : mug ? .038 : .033;
  const cup = cylinder('cup', radius, height, height / 2, mug ? {
    color: '#135c6a', thickness: .003, liquid: { color: '#40241a', fill: .78 },
  } : coffee ? { color: '#e5d3b0', bands: [[-.01, .068, '#986639']] } : { ...glass, liquid: juice });
  const parts = [cup];
  let handle = { part: 'cup', style: 'wrap', offset: -.005 };
  if (bottle) {
    parts.push(cylinder('collar', .024, .015, height + .0075, glass),
      cylinder('neck', .014, .039, height + .0345, { ...glass, bands: [[.012, .005, '#3c7c95']] }));
  }
  if (coffee) parts.push(cylinder('lid', .035, .012, height + .006, { color: '#333433' }));
  if (mug) {
    // The pinch sits high on the mug. Leave room under it for three
    // trailing fingers and the heel of the hand when setting it down.
    const x = .062 * sign, y = height - .046;
    parts.push(box('handle', [.025, .004, .009], [x, y + .033, 0], { color: cup.color }),
      box('loop', [.005, .029, .006], [.082 * sign, y, 0], { color: cup.color }),
      box('foot', [.025, .004, .009], [x, y - .033, 0], { color: cup.color }));
    handle = { part: 'loop', style: 'loop' };
  }
  return { massKg: mug ? .44 : bottle ? .39 : .29, parts, handles: [handle],
    motion: { type: 'sip', rim, tiltDeg: bottle ? 67 : mug ? 44 : 53, after: .67 } };
}

function cutlery(name) {
  const knife = name === 'cut', spoon = name === 'spoon', food = name === 'snack';
  const parts = [], handles = [];
  if (food) {
    parts.push(cylinder('roll', .019, .096, .068, { color: '#d28a3f', bands: [[0, .046, '#ebd6b7']] }));
    handles.push({ part: 'roll', style: 'wrap', offset: .009 });
  } else {
    parts.push(cylinder('shaft', .0055, .156, .119, { ...steel, bands: [[.064, .005, '#5e6158']] }));
    handles.push({ part: 'shaft', style: 'tripod', offset: -.016 });
    if (knife) {
      parts.push(box('blade', [.001, .042, .009], [0, .042, 0], steel));
      parts[0].center[1] += .04;
    } else if (spoon) {
      parts.push(box('bowl', [.013, .021, .002], [0, .021, 0], { ...steel, bowl: true }));
    } else {
      parts.push(box('neck', [.011, .005, .0014], [0, .037, 0], steel));
      for (let i = 0; i < 4; i++) parts.push(box('tine' + i, [.0013, .016, .001], [(i - 1.5) * .006, .016, 0], steel));
    }
  }
  if (knife) {
    const fork = cutlery('fork');
    for (const p of fork.parts) if (!p.morsel) parts.push({ ...p, fixed: true, id: 'pin_' + p.id });
    handles.push({ ...fork.handles[0], part: 'pin_shaft' });
  } else {
    parts.push(box('bite', food ? [.016, .012, .015] : [.009, .009, .005],
      food ? [0, .126, 0] : [0, .012, -.006], { color: food ? '#d28a3f' : '#dc812b', morsel: true }));
  }
  return { parts, handles, massKg: .074, motion: { type: knife ? 'cut' : 'bite', held: true, handheld: food } };
}

export function diningObject(name, hand = 'right') {
  if (hand !== 'left' && hand !== 'right') throw RangeError('Expected left or right hand');
  if (['mug', 'glass', 'bottle', 'takeaway'].includes(name)) return vessel(name, hand === 'right' ? -1 : 1);
  if (['fork', 'spoon', 'cut', 'snack'].includes(name)) return cutlery(name);
  throw RangeError('Unknown dining object ' + name);
}
