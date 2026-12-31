import { BoxGeometry, Group, Mesh, MeshStandardMaterial, PlaneGeometry } from 'three';

import { createAid } from './aids-adult.mjs';

// Widths and heights in metres, and what is drawn on the glass: from the left
// and from the top as shares of the screen, as on a web page.
const KINDS = {
  ticket: { size: [.3, .44], height: 1.27, seated: 1.06, tilt: 8, column: [.56, 1.78], body: '#2d5f73',
    strip: { top: .2, tall: .24, wide: .42, gap: .06, count: 7 },
    keys: [{ id: 'single', at: [.27, .57], size: [.42, .12] }, { id: 'return', at: [.73, .57], size: [.42, .12] },
      { id: 'day', at: [.27, .72], size: [.42, .12] }, { id: 'week', at: [.73, .72], size: [.42, .12] },
      { id: 'cancel', at: [.2, .91], size: [.28, .1], color: '#a9443c' }, { id: 'pay', at: [.68, .91], size: [.52, .1], color: '#2f8f5b' }] },
  cash: { size: [.31, .235], height: 1.17, seated: 1, tilt: 32, column: [.52, 1.6], body: '#39444d',
    strip: { top: .36, tall: .24, wide: .24, gap: .04, count: 9 },
    keys: [{ id: 'balance', at: [.17, .2], size: [.28, .17] }, { id: 'statement', at: [.5, .2], size: [.28, .17] }, { id: 'pin', at: [.83, .2], size: [.28, .17] },
      { id: 'cancel', at: [.17, .85], size: [.28, .17], color: '#a9443c' }, { id: 'confirm', at: [.77, .85], size: [.4, .17], color: '#2f8f5b' }] },
};
const SEAT_ROOM = Object.freeze({ under: .74, deep: .34 });

/**
 * A ticket or cash machine with a touchscreen. The origin is on the floor under
 * the middle of the glass, the glass faces −Z and +X is the left of whoever
 * stands before it. `tilt` leans the glass back, from 0, upright, to 75 degrees.
 * For a wheelchair the column stands back at the height of the knees.
 */
export function createTerminalProps({ kind = 'ticket', stance = 'standing', tilt, height, size, texture } = {}) {
  const own = Object.hasOwn(KINDS, kind) && KINDS[kind];
  if (!own) throw RangeError('Unknown terminal ' + kind + '. Expected ticket or cash');
  if (!['standing', 'wheelchair'].includes(stance)) throw RangeError('Expected standing or wheelchair');
  const seated = stance === 'wheelchair', [w, h] = size ?? own.size;
  tilt ??= own.tilt;
  height ??= seated ? own.seated : own.height;
  if (!(tilt >= 0 && tilt <= 75)) throw RangeError('Expected a tilt from 0 to 75 degrees');
  if (!(height >= .7 && height <= 1.7)) throw RangeError('Expected the middle of the screen from 0.7 to 1.7 m above the floor');
  if (!(w >= .12 && w <= .8 && h >= .12 && h <= .8)) throw RangeError('Expected a screen of 0.12 to 0.8 m each way');
  if (texture != null && !texture.isTexture) throw TypeError('Expected a Three.js texture');
  const slope = tilt * Math.PI / 180, root = new Group(), screen = new Group(), materials = new Map(), solids = [];
  root.name = kind + ' machine';
  screen.name = 'screen';
  screen.position.y = height;
  screen.rotation.x = slope;
  root.add(screen);
  const paint = (color, more) => {
    const key = color + JSON.stringify(more ?? '');
    if (!materials.has(key)) materials.set(key, new MeshStandardMaterial({ color, roughness: .5, ...more }));
    return materials.get(key);
  };
  function box(name, color, [bw, bh, bd], [x, y, z], parent = root) {
    const mesh = new Mesh(new BoxGeometry(bw, bh, bd), paint(color));
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    solids.push(mesh);
    return mesh;
  }
  // The column begins behind the upper edge of the glass, so a screen that lies
  // back stands out like a desk.
  const [wide, tall] = own.column, front = h / 2 * Math.sin(slope) + .012, deep = .3, low = height - h / 2 * Math.cos(slope) - .05;
  const frame = .022, thick = .05;
  box('housing', '#1d262b', [w + 2 * frame, h + 2 * frame, thick], [0, 0, thick / 2 + .0016], screen);
  const room = seated ? SEAT_ROOM.deep : 0, under = seated ? Math.min(SEAT_ROOM.under, low) : 0;
  box('column', own.body, [wide, tall - under, deep + room], [0, under + (tall - under) / 2, front + (deep + room) / 2]);
  if (seated) box('foot', own.body, [wide, under, deep], [0, under / 2, front + room + deep / 2]);
  box('sign', '#e8b23e', [wide - .06, .13, .02], [0, tall - .11, front - .008]);
  if (kind === 'cash') {
    box('slot', '#11181c', [.1, .012, .016], [-.17, Math.min(tall - .3, height + h / 2 * Math.cos(slope) + .09), front - .006]);
    box('drawer', '#8d989e', [.24, .05, .02], [0, Math.max(under + .04, low - .06), front - .008]);
  } else box('tray', '#11181c', [.22, .1, .016], [0, Math.max(under + .07, low - .16), front - .006]);

  // Flat pictures under the glass. The glass itself is the plane z = 0.
  const glass = new Mesh(new PlaneGeometry(w, h).rotateY(Math.PI), new MeshStandardMaterial({ color: texture ? '#000000' : '#dfe8ea', emissive: '#ffffff', emissiveMap: texture ?? null, emissiveIntensity: texture ? .9 : .18, roughness: .22 }));
  glass.name = 'glass';
  glass.position.z = .0008;
  screen.add(glass);
  const flat = (color, depth) => {
    const mesh = new Mesh(new PlaneGeometry(1, 1).rotateY(Math.PI), new MeshStandardMaterial({ color, roughness: .3 }));
    mesh.position.z = depth;
    screen.add(mesh);
    return mesh;
  };
  // From left to right and from top to bottom, cut off at the edges of the glass.
  function lay(mesh, left, top, right, bottom) {
    [left, right] = [Math.max(0, left), Math.min(1, right)];
    mesh.visible = right - left > .002;
    if (!mesh.visible) return;
    mesh.position.x = (.5 - (left + right) / 2) * w;
    mesh.position.y = (.5 - (top + bottom) / 2) * h;
    mesh.scale.set((right - left) * w, (bottom - top) * h, 1);
  }
  const keys = [], cards = [], { strip } = own;
  if (!texture) {
    lay(flat('#22485a', .0006), 0, 0, 1, kind === 'ticket' ? .11 : .07);
    lay(flat('#c4d2d6', .0006), 0, strip.top - .02, 1, strip.top + strip.tall + .02);
    for (const { id, at: [u, y], size: [kw, kh], color = '#4c7f94' } of own.keys) {
      const mesh = flat(color, .0003), line = flat('#f3f7f8', .0002);
      lay(mesh, u - kw / 2, y - kh / 2, u + kw / 2, y + kh / 2);
      lay(line, u - kw * .3, y - .008, u + kw * .3, y + .008);
      keys.push({ id, mesh, left: u - kw / 2, right: u + kw / 2, top: y - kh / 2, bottom: y + kh / 2 });
    }
    for (let i = 0; i < strip.count; i++) cards.push([flat(['#f4f1e6', '#e3eef4', '#efe3ea'][i % 3], .0003), flat(['#b98a2e', '#3a7ca0', '#9a4c74'][i % 3], .0002)]);
  }
  const chair = seated ? createAid('wheelchair') : null;
  let disposed = false;
  function update({ touch = null, scroll = 0 } = {}) {
    const pitch = strip.wide + strip.gap, round = strip.count * pitch;
    cards.forEach(([card, mark], i) => {
      const left = strip.gap + (((i * pitch + scroll + pitch) % round) + round) % round - pitch;
      lay(card, left, strip.top, left + strip.wide, strip.top + strip.tall);
      lay(mark, left + .02, strip.top + .02, left + strip.wide - .02, strip.top + .3 * strip.tall);
      mark.visible &&= card.visible;
    });
    for (const { id, mesh, left, right, top, bottom } of keys) {
      const on = touch?.type === 'tap' && touch.u > left && touch.u < right && touch.v > top && touch.v < bottom;
      mesh.material.emissive.set(on ? '#ffd27a' : '#000000');
      mesh.userData.pressed = on;
      if (on) touch.key = id;
    }
  }
  update();
  return { kind, stance, tilt, height, width: w, tall: h, root, screen, glass, chair, solids, get disposed() { return disposed; }, update,
    dispose() {
      if (disposed) return;
      disposed = true;
      root.removeFromParent();
      root.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); });
      if (chair) {
        chair.removeFromParent();
        chair.userData.dispose();
      }
    } };
}
