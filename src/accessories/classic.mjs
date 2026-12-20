// The six original parts: glasses, a stud, a collar, a bracelet, a watch and a ring.
import { BoxGeometry, CylinderGeometry, SphereGeometry } from 'three';
import { band, bezel, disc, gold, ink, part, point, sea, section, tau, tube } from './kit.mjs';

function glasses({ local, surfaces, color = ink, finish }) {
  const eye = local('eye_l').lerp(local('eye_r'), .5);
  let front = eye.z + 24, temple = 65, ear = eye.y, nose = eye.z + 21;
  for (const { vertices } of surfaces) for (const { x, y, z } of vertices) {
    if (Math.abs(y - eye.y) < 17 && Math.abs(x) < 45 && (y > eye.y - 8 || Math.abs(x) > 9)) {
      front = Math.max(front, z);
    }
    if (Math.abs(y - eye.y) < 7 && Math.abs(x) < 13) nose = Math.max(nose, z);
    if (Math.abs(y - eye.y - 9) < 12 && z > 16 && z < 64) temple = Math.max(temple, Math.abs(x));
  }
  // The arms have to clear both the side of the skull and the upper ear.
  for (const { vertices } of surfaces) for (const { x, y, z } of vertices) {
    if (z > -25 && z < 18 && y < eye.y + 18 && Math.abs(x) > temple + 3) ear = Math.max(ear, y);
  }
  front += 6;
  temple += 6.5;
  const level = Math.max(eye.y + 6, ear + 3.2);
  const frame = [], pins = [];
  const curve = t => Math.sign(t) * Math.abs(t) ** .76;
  for (const s of [-1, 1]) {
    const rim = Array.from({ length: 32 }, (_, i) => {
      const u = curve(Math.cos(tau * i / 32)), v = curve(Math.sin(tau * i / 32));
      return point(s * (36 + 26 * u + 2 * v), eye.y - 2 + 20 * v + 1.8 * u, front - 4 * (u + 1));
    });
    frame.push(tube(rim, 2.25, true));
    frame.push(tube([
      point(s * 60, eye.y + 9, front - 7), point(s * 66, eye.y + 9, front - 9),
      point(s * 71, eye.y + 9, front - 18), point(s * temple, level, 42),
      point(s * temple, level, -9), point(s * temple, level - 3, -21), point(s * temple, level - 17, -33),
    ], 2.1));
    frame.push(new SphereGeometry(2.1, 12, 8).translate(s * temple, level - 17, -33));
    pins.push(tube([point(s * 10, eye.y + 2, front), point(s * 10, eye.y + 1, nose + 2.7)], .85));
    frame.push(new SphereGeometry(2.3, 16, 10).scale(.9, 1.8, 1.2).translate(s * 10, eye.y, nose + 2.7));
    for (const dx of [0, 3]) pins.push(new SphereGeometry(1, 12, 8).translate(s * (62 + dx), eye.y + 9, front - 5.8 - dx * .32));
  }
  frame.push(tube([point(-11, eye.y + 3, front), point(0, eye.y + 7, front + 1), point(11, eye.y + 3, front)], 2));
  finish('frame', color, frame);
  finish('rivets', gold, pins, .82);
}

function stud({ side, color = sea, finish }) {
  const tilt = g => g.rotateY(side * .91);
  finish('setting', gold, [
    tilt(disc(.6, 11)), tilt(disc(4.6, 1.5).translate(0, 0, 5.7)), tilt(bezel(4.1, .7).translate(0, 0, 6.5)),
  ], .84);
  finish('stone', color, [tilt(new SphereGeometry(3.8, 24, 16).scale(1, 1, .58).translate(0, 0, 7))], .2, .18);
}

function ring({ surfaces, color = gold, finish }) {
  const outline = section(surfaces, 2, 3.4, .72, 0, 25);
  finish('band', color, [band(outline, 3.4, .86)], .86, .23);
}

function bracelet({ surfaces, color = sea, finish }) {
  const outline = section(surfaces, -5, 10, 3);
  finish('cuff', color, [band(outline, 9, 2.4)]);
  finish('edges', gold, [-4, 4].map(y => tube(outline(2.2, y), .9, true)), .83);
}

function collar({ surfaces, recipe, color = ink, finish }) {
  // A high jacket neckline brings the band nearer the jaw.
  const jacket = surfaces.some(s => s.material === 'Garment_outerwear');
  // Allow the shirt to move under the band as the head turns.
  const shirt = surfaces.some(s => s.material === 'Garment_top');
  // The two jacket patterns have different front slopes. Place the band
  // above the slider, then measure its circumference on the fitted yoke.
  const cut = recipe.family === 'female' ? [-4, 10, 9, .34, 111] : [-10, 10, 9, .40, 105];
  const outline = jacket ? section(surfaces, ...cut) : section(surfaces, -21, 10, shirt ? 10 : 8, .39, 105);
  const front = outline(3).reduce((a, b) => a.z > b.z ? a : b);
  const { y, z } = front;
  // Angle the pendant out from its bail if the chest or a shirt rises
  // towards its lower edge. Leave room for the setting and neck rotation.
  let pitch = 0;
  for (const { vertices } of surfaces) for (const p of vertices) {
    const drop = y - p.y;
    if (drop > 7 && drop < 30 && Math.abs(p.x) < 28) pitch = Math.max(pitch, Math.atan2(p.z + 11 - z, drop));
  }
  const hang = (shape, drop) => shape.translate(0, -drop, 0).rotateX(-pitch).translate(0, y, z);
  finish('ribbon', color, [band(outline, 8, 2)]);
  finish('setting', gold, [
    tube(outline(2, 0), .65, true),
    hang(bezel(3, 1), 4), hang(bezel(8, 1.5), 15),
  ], .85);
  finish('stone', sea, [hang(new SphereGeometry(7, 24, 16).scale(1, 1, .45), 15)], .23, .18);
}

function watch({ surfaces, side, color = '#713e31', finish }) {
  const outline = section(surfaces, -9, 18, 3);
  finish('strap', color, [band(outline, 18, 2.6)], .02, .58);
  const depth = Math.max(...outline(2.6).map(p => -side * p.x));
  finish('stitching', '#dbb484', [-7.3, 7.3].map(y => tube(outline(2.55, y), .32, true)), .08, .68);
  const place = shape => shape.translate(0, 0, depth).rotateY(-side * tau / 4).translate(0, -9, 0);
  const bezelParts = [disc(17.6, 5).translate(0, 0, 1.8), bezel(16.6, 1.2).translate(0, 0, 4.4),
    new CylinderGeometry(2, 2, 2.5, 24).translate(0, 18, 2), disc(1.2, 1).translate(0, 0, 5.7)];
  for (const x of [-15, 15]) for (const y of [-8, 8]) {
    bezelParts.push(new BoxGeometry(6.5, 2.4, 3.8).translate(x, y, .8));
  }
  for (let i = 0; i < 12; i++) {
    bezelParts.push(new BoxGeometry(i % 3 ? .7 : 1.4, 2.8, .35).translate(0, 13, 4.9).rotateZ(i * tau / 12));
  }
  for (const [length, angle] of [[9, 2], [12, -2]]) {
    bezelParts.push(new BoxGeometry(1.3, length + 2, .4).translate(0, length / 2 - 1, 5.3).rotateZ(angle * tau / 12 + tau / 4));
  }
  finish('case', gold, bezelParts.map(place), .8, .24);
  finish('dial', '#143649', [place(disc(15.7, .6).translate(0, 0, 4.45))]);
  finish('seconds', '#ef7359', [place(new BoxGeometry(.45, 17, .3).translate(0, 5, 5.7).rotateZ(2.8))]);
}

export const parts = {
  glasses: part('glasses', ['head'], glasses),
  stud: part('stud', ['ear_l', 'ear_r'], stud),
  collar: part('collar', ['neck'], collar),
  bracelet: part('bracelet', ['wrist_l', 'wrist_r'], bracelet),
  watch: part('watch', ['wrist_l', 'wrist_r'], watch),
  ring: part('ring', ['ring', 'index', 'middle', 'pinky', 'thumb'].flatMap(f => ['finger_' + f + '_l', 'finger_' + f + '_r']), ring),
};
// Each family that rebuilt one of these parts lists it in its own catalog.
export const catalog = [];
