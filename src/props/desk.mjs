// MIT code · CC0 1.0 procedural geometry. A plain desk with a keyboard, a mouse
// and a monitor for somebody who sits at it. The world of a figure at rest: +Z
// is away from the sitter, who sits at the origin, +X to their left. Metres.
import { BoxGeometry, BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute, Group, InstancedMesh, Matrix4, Mesh,
  MeshStandardMaterial, Object3D } from 'three';
import { expectNumbers, expectOptions } from '../shared/options.mjs';

// Keys are 19.05 mm apart (ISO 9241-410), each row shifted against the last.
const UNIT = .01905, CAP = .0165, LIP = .0045;
// Rows from the far one to the near one: where they start and what is on them,
// a name or [name, width] in units.
const ROWS = [
  [['escape', 1], [null, 1], 'f1', 'f2', 'f3', 'f4', [null, .5], 'f5', 'f6', 'f7', 'f8', [null, .5], 'f9', 'f10', 'f11', 'f12'],
  ['`', ...'1234567890-=', ['backspace', 2]],
  [['tab', 1.5], ...'qwertyuiop[]', ['\\', 1.5]],
  [['caps', 1.75], ...'asdfghjkl;\'', ['enter', 2.25]],
  [['shift', 2.25], ...'zxcvbnm,./', ['shift right', 2.75]],
  [['control', 1.25], ['option', 1.25], ['command', 1.25], [' ', 6.25], ['command right', 1.25], ['option right', 1.25], ['menu', 1.25], ['control right', 1.25]],
];
// The middle between G and H, in units from the left edge. It lies in front of the sitter.
const MIDDLE = 6.75, WIDE = 15;

const THICK = .025;

// What cloth meets of a desk with these measures, for prepareClothOver: its board. Once
// somebody sits it comes down on the lap, so that loose cloth ends up below it.
export function deskSolids({ height = .73, edge = .3, width = 1.4, depth = .7 } = {}) {
  expectNumbers({ height, edge, width, depth }, 'a desk');
  return [{ box: { at: [0, height - THICK / 2, edge + depth / 2], size: [width, THICK, depth] }, comes: [0, .6, 0] }];
}

// Where every key is, by name: the middle of its top, its width and its row.
function layKeys({ x, z, height, slope }) {
  const keys = {};
  ROWS.forEach((row, r) => {
    let from = 0;
    for (const item of row) {
      const [name, width] = Array.isArray(item) ? item : [item, 1], away = (3 - r) * UNIT;
      if (name) keys[name] = { at: [x - (from + width / 2 - MIDDLE) * UNIT, height + away * slope, z + away], width: width * UNIT, row: r };
      from += width;
    }
  });
  return keys;
}

// A key cap: a block that narrows to the top, 1 by 1 by 1 with its top at 0.
function capShape() {
  const g = new BoxGeometry(1, 1, 1), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setXYZ(i, .88 * p.getX(i), p.getY(i), .86 * p.getZ(i) + .02);
  g.translate(0, -.5, 0).computeVertexNormals();
  return g;
}

// The hull of the mouse, half of a body with |x/a|^n + |y/b|^n + |z/c|^n = 1.
function hull({ size: [a, b, c], round: n }) {
  const points = [], index = [], rings = 18, turns = 48, e = 2 / n, pow = v => Math.sign(v) * Math.abs(v) ** e;
  for (let i = 0; i <= rings; i++) for (let k = 0; k <= turns; k++) {
    const up = i / rings * Math.PI / 2, round = k / turns * 2 * Math.PI;
    points.push(a * pow(Math.cos(up)) * pow(Math.sin(round)), b * pow(Math.sin(up)), c * pow(Math.cos(up)) * pow(Math.cos(round)));
  }
  for (let i = 0; i < rings; i++) for (let k = 0; k < turns; k++) {
    const p = i * (turns + 1) + k, q = p + turns + 1;
    index.push(p, p + 1, q, p + 1, q + 1, q);
  }
  const g = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(points, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}
// How high the hull is over a place on the table.
const heightOf = ({ size: [a, b, c], round: n }, x, z) => b * Math.max(0, 1 - Math.abs(x / a) ** n - Math.abs(z / c) ** n) ** (1 / n);

// The seam between the two buttons and the one behind them, a thin band just off the hull.
function seams(mouse) {
  const [a, , c] = mouse.size, points = [], index = [], half = .0005;
  const line = (list, [sx, sz]) => {
    const from = points.length / 3;
    for (const [x, z] of list) for (const s of [-1, 1]) points.push(x + s * half * sx, heightOf(mouse, x + s * half * sx, z + s * half * sz) + .0002, z + s * half * sz);
    for (let i = 0; i + 1 < list.length; i++) { const k = from + 2 * i; index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2, k, k + 2, k + 1, k + 1, k + 2, k + 3); }
  };
  const along = (from, to, f) => Array.from({ length: 25 }, (_, i) => f(from + (to - from) * i / 24));
  line(along(.12 * c, .985 * c, z => [0, z]), [1, 0]);
  line(along(-.97 * a, .97 * a, x => [x, .12 * c]), [0, 1]);
  const g = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(points, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

// `edge` is where the near edge of the table top is and `height` how high its top.
// `mouse` is the side it lies on, for that hand. `eyes` is about how high the eyes of
// the sitter are: the top of the monitor goes there. False leaves a thing out.
// Returns a Group with `layout`, which planDeskWork takes, and `show`, which puts
// keys and mouse where such a plan has them.
export function createDesk({ height = .73, edge = .3, width = 1.4, depth = .7, keyboard = true, mouse = 'right', monitor = true, eyes = height + .47, color = '#b08d64', ...unknown } = {}) {
  expectOptions(unknown, ['height', 'edge', 'width', 'depth', 'keyboard', 'mouse', 'monitor', 'eyes', 'color'], 'option of a desk');
  expectNumbers({ height, edge, width, depth, eyes }, 'a desk');
  if (!(height > .5 && height < 1.3 && width > .6 && depth > .4)) throw new RangeError('Expected a desk from 0.5 to 1.3 m high, wider than 0.6 m and deeper than 0.4 m');
  if (mouse && mouse !== 'left' && mouse !== 'right') throw new RangeError("Expected mouse as 'left', 'right' or false");
  const desk = new Group(), finish = (color, roughness = .6, more) => new MeshStandardMaterial({ color, roughness, ...more });
  desk.name = 'desk';
  const add = (geometry, material, x, y, z, parent = desk) => {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  const thick = THICK, wood = finish(color, .55), metal = finish('#3b3e42', .45), dark = finish('#26282b', .55), pale = finish('#d9dadb', .5);
  add(new BoxGeometry(width, thick, depth), wood, 0, height - thick / 2, edge + depth / 2);
  for (const sx of [-1, 1]) {
    for (const z of [edge + .08, edge + depth - .05]) add(new BoxGeometry(.045, height - thick, .045), metal, sx * (width / 2 - .05), (height - thick) / 2, z);
    add(new BoxGeometry(.03, .03, depth - .17), metal, sx * (width / 2 - .05), height - thick - .02, edge + depth / 2 + .015);
  }
  const layout = { desk: { height, edge, width, depth, thickness: thick } };

  let press = () => {};
  if (keyboard) {
    const slope = .07, home = edge + .165, base = height + .0165, near = home - 2.5 * UNIT, far = home + 3.55 * UNIT, half = WIDE * UNIT / 2 + .004, x = (MIDDLE - WIDE / 2) * UNIT;
    const keys = layKeys({ x: 0, z: home, height: base, slope });
    layout.keyboard = { keys, travel: .0025 };
    // A flat case, a little higher at the far end.
    const case_ = add(new BoxGeometry(2 * half, .008, far - near), pale, x, base - LIP - .0035 + slope * (near + far - 2 * home) / 2, (near + far) / 2);
    case_.rotation.x = -Math.atan(slope);
    for (const sx of [-1, 1]) add(new BoxGeometry(.03, .012, .008), pale, x + sx * (half - .03), height + .006, far - .01);
    const names = Object.keys(keys), caps = new InstancedMesh(capShape(), finish('#ffffff', .6), names.length), at = new Object3D(), tint = new Color();
    caps.name = 'keys';
    caps.castShadow = caps.receiveShadow = true;
    names.forEach((name, i) => caps.setColorAt(i, tint.set(name.length > 1 ? '#8b9095' : '#33373c')));
    press = (pressed = {}) => {
      names.forEach((name, i) => {
        const { at: [x, y, z], width } = keys[name];
        at.position.set(x, y - layout.keyboard.travel * (pressed[name] ?? 0), z);
        at.rotation.x = -Math.atan(slope);
        at.scale.set(width - UNIT + CAP, LIP + .002, CAP);
        at.updateMatrix();
        caps.setMatrixAt(i, at.matrix);
      });
      caps.instanceMatrix.needsUpdate = true;
    };
    press();
    desk.add(caps);
  }

  let body;
  if (mouse) {
    const side = mouse === 'left' ? 1 : -1;
    layout.mouse = { side: mouse, position: [side * (side > 0 ? .235 : .27), height, edge + .19], size: [.031, .036, .056], round: 2.5 };
    body = new Group();
    body.name = 'mouse';
    add(hull(layout.mouse), dark, 0, 0, 0, body);
    add(seams(layout.mouse), finish('#0d0e0f', .9), 0, 0, 0, body);
    const wheel = add(new CylinderGeometry(.0085, .0085, .006, 20).rotateZ(Math.PI / 2), finish('#6c7176', .7), 0, heightOf(layout.mouse, 0, .031) - .0055, .031, body);
    wheel.name = 'wheel';
    desk.add(body);
  }

  if (monitor) {
    const wide = .56, high = .325, tilt = .09, z = edge + Math.min(.52, depth - .14), y = Math.max(height + .09 + high / 2, eyes - high / 2);
    layout.monitor = { position: [0, y, z], width: wide, height: high, tilt };
    const screen = new Group();
    screen.position.set(0, y, z);
    screen.rotation.x = tilt;
    add(new BoxGeometry(wide + .014, high + .014, .022), dark, 0, 0, .0125, screen);
    add(new BoxGeometry(.16, .16, .02), dark, 0, 0, .033, screen);
    const glass = add(new BoxGeometry(wide, high, .001), finish('#e9eef2', .35, { emissive: '#dfe7ee', emissiveIntensity: .45 }), 0, 0, .0008, screen);
    glass.castShadow = false;
    // A page of text, so that it is plain which way the monitor faces.
    const ink = finish('#7d8a96', .8), lines = new InstancedMesh(new BoxGeometry(1, 1, .0004), ink, 13), m = new Matrix4();
    for (let i = 0; i < 13; i++) {
      const long = (i % 5 === 4 ? .17 : .33 + .02 * ((i * 7) % 3)) * wide / .56;
      lines.setMatrixAt(i, m.makeScale(long, i ? .005 : .011, 1).setPosition(.2 - long / 2, high * (.4 - .062 * i), 0));
    }
    screen.add(lines);
    desk.add(screen);
    add(new BoxGeometry(.05, y - height, .014), metal, 0, (y + height) / 2, z + .052);
    add(new BoxGeometry(.22, .01, .17), metal, 0, height + .005, z + .04);
  }

  desk.layout = layout;
  // `keys` says how far each key that is down is pressed, from 0 to 1, and `mouse`
  // is { position, yaw }.
  desk.show = ({ keys, mouse: at } = {}) => {
    press(keys);
    if (!body) return;
    body.position.fromArray(at?.position ?? layout.mouse.position);
    body.rotation.y = at?.yaw ?? 0;
  };
  desk.dispose = () => desk.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); if (o.isInstancedMesh) o.dispose(); });
  desk.show();
  return desk;
}
