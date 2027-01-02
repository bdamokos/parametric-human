// MIT code · CC0 1.0 procedural geometry. A supermarket trolley for planPush(): its
// record, a light model with a wire basket, and what lies in it. Metres.
import { BoxGeometry, BufferGeometry, CylinderGeometry, Float32BufferAttribute, Mesh, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { freeze, readerOf } from '../shared/aid-records.mjs';
import { modelsOf, moveAid } from './aid-model.mjs';
import { slab } from './aids-seated.mjs';
import { DETAIL } from './parts.mjs';
import { onWheels } from './wheeled.mjs';

export { moveAid };

// The rear wheels keep straight and the front ones swivel. Half the width and the
// height of the basket, at its rear and at its nose.
const BASKET = freeze({ rear: { x: .255, z: -.34, low: .42, high: .93 }, nose: { x: .19, z: .47, low: .52, high: .84 } });

export const shoppingTrolley = freeze({
  schema: 1, id: 'shopping_trolley', label: 'Shopping trolley', mass: 21, payload: 12, com: [0, .56, .02], size: [.57, 1.04, 1.02],
  wheels: { fixed: { x: .24, z: -.33, r: .0625 }, casters: { x: .165, z: .37, r: .0625, trail: .038 }, rolling: .014 },
  handles: { type: 'bar', x: .185, half: .26, y: 1.02, z: -.5, radius: .015, elbow: 55, pace: .82 },
  solid: [[[-.27, .06, -.4], [.27, .24, -.26]], [[-.22, .1, -.26], [.22, .24, .44]]],
  model: 'shopping_trolley',
});

const mix = (a, b, t) => a + (b - a) * t;
// A point of the basket: `along` from the rear to the nose, `across` from -1 to 1, `up` from the floor to the rim.
const spot = (along, across, up) => {
  const { rear, nose } = BASKET, low = mix(rear.low, nose.low, along), high = mix(rear.high, nose.high, along), narrow = .82 + .18 * up;
  return [across * narrow * mix(rear.x, nose.x, along), mix(low, high, up), mix(rear.z, nose.z, along) - .05 * (1 - up) * along];
};

// Straight wires as square bars, all in one geometry.
function wires(b, list, r) {
  const p = [], n = [], way = new Vector3(), side = new Vector3(), over = new Vector3();
  for (const [a, c] of list) {
    way.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]).normalize();
    side.set(0, 1, 0).cross(way);
    if (side.lengthSq() < .01) side.set(1, 0, 0);
    side.normalize(); over.copy(way).cross(side);
    for (const [s, o] of [[side, over], [over, side.clone().negate()], [side.clone().negate(), over.clone().negate()], [over.clone().negate(), side]]) {
      const at = (e, k) => e.map((q, i) => q + r * (s.getComponent(i) + k * o.getComponent(i)));
      for (const q of [at(a, -1), at(a, 1), at(c, 1), at(a, -1), at(c, 1), at(c, -1)]) { p.push(...q); n.push(s.x, s.y, s.z); }
    }
  }
  // Counted anticlockwise from outside.
  const g = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(p, 3)).setAttribute('normal', new Float32BufferAttribute(n, 3));
  const q = g.attributes.position, u = new Vector3(), v = new Vector3(), w = new Vector3(), o = new Vector3();
  for (let i = 0; i < q.count; i += 3) {
    u.fromBufferAttribute(q, i); v.fromBufferAttribute(q, i + 1); w.fromBufferAttribute(q, i + 2); o.fromBufferAttribute(g.attributes.normal, i);
    if (v.clone().sub(u).cross(w.clone().sub(u)).dot(o) < 0) { q.setXYZ(i + 1, w.x, w.y, w.z); q.setXYZ(i + 2, v.x, v.y, v.z); }
  }
  b.put('metal', g);
}

function frame(b, thing) {
  const { handles, wheels: { fixed, casters } } = thing, rough = !b.detail.spokes, count = n => rough ? Math.ceil(n / 2) : n, list = [];
  const steps = n => Array.from({ length: n + 1 }, (_, i) => i / n);
  // The mesh: hoops round three sides, uprights on them and bars along the floor.
  for (const u of steps(count(9))) for (const [a, c] of [[[0, -1], [1, -1]], [[1, -1], [1, 1]], [[1, 1], [0, 1]], [[0, 1], [0, -1]]]) list.push([spot(a[0], a[1], u), spot(c[0], c[1], u)]);
  for (const t of steps(count(20))) { for (const k of [-1, 1]) list.push([spot(t, k, 0), spot(t, k, 1)]); list.push([spot(t, -1, 0), spot(t, 1, 0)]); }
  for (const t of steps(count(10))) { const k = 2 * t - 1; for (const end of [0, 1]) list.push([spot(end, k, 0), spot(end, k, 1)]); list.push([spot(0, k, 0), spot(1, k, 0)]); }
  wires(b, list, rough ? .0024 : .0017);
  b.tube('metal', [spot(0, -1, 1), spot(1, -1, 1), spot(1, 1, 1), spot(0, 1, 1)], .006, { fillet: .03 });
  b.tube('metal', [spot(0, -1, 1), spot(0, 1, 1)], .006);
  for (const k of [-1, 1]) {
    // One bent tube on each side: from the bar down the back of the basket to the
    // rear wheel and forwards to the fork at the front.
    b.tube('metal', [[k * (handles.half + .008), handles.y, handles.z], [k * .262, .9, BASKET.rear.z - .012], [k * .222, .36, -.33], [k * .205, .2, -.27], [k * casters.x, .19, casters.z - .03], [k * casters.x, .19, casters.z]], .0115, { fillet: .06 });
    b.rod('metal', [k * .212, .23, -.3], [k * (fixed.x - .02), fixed.r, fixed.z], .010);
    b.rod('metal', [k * (fixed.x - .022), fixed.r, fixed.z], [k * (fixed.x + .016), fixed.r, fixed.z], .006);
    b.tube('metal', [[k * .175, .2, .3], [k * .172, .4, .37], spot(.93, k * .95, 0)], .009, { fillet: .04 });
    b.ball('plastic', new Vector3(k * (handles.half + .004), handles.y, handles.z), .021);
  }
  for (const [z, x] of [[-.27, .205], [.06, .186], [casters.z - .03, casters.x]]) b.rod('metal', [-x, .19, z], [x, .19, z], .008);
  b.rod('grip', [-handles.half, handles.y, handles.z], [handles.half, handles.y, handles.z], handles.radius);
  // The box of the coin lock, beside the right hand.
  slab(b, 'plastic', [-.07, handles.y - .006, handles.z + .012], [.034, .020, .024], { power: 6 });
}

// Groceries as [kind, along, across, turn], from the floor of the basket. The last one
// lies on the loaf, so far above the floor.
const goods = freeze([['carton', .82, -.42, .1], ['milk', .80, .30, 0], ['milk', .80, .72, .2], ['box', .52, -.38, 1.5], ['tin', .56, .30, 0], ['tin', .56, .72, 0], ['tin', .43, .50, 0], ['loaf', .24, -.30, .3], ['carton', .22, .58, 1.4], ['bottle', .36, -.86, 0], ['box', .17, -.35, 1.5, .11]]);
const sizes = freeze({ carton: [.19, .27, .065], milk: [.07, .20, .07], box: [.16, .10, .22], tin: [.075, .11, .075], loaf: [.12, .11, .26], bottle: [.08, .28, .08] });
const tints = freeze({ carton: '#c5752b', milk: '#e8ecef', box: '#7d9a4a', tin: '#a83a32', loaf: '#b98a55', bottle: '#4d7f8d' });

function fill(root, load, { round }) {
  const { materials } = root.userData, up = new Vector3(0, 1, 0), slope = Math.atan2(BASKET.nose.low - BASKET.rear.low, BASKET.nose.z - BASKET.rear.z);
  for (const [kind, along, across, turn, lies = .004] of goods.slice(0, Math.round(load / 1.1))) {
    const [w, h, d] = sizes[kind], key = 'goods_' + kind, [x, y, z] = spot(along, across * .72, 0);
    materials[key] ??= new MeshStandardMaterial({ name: 'Thing_' + key, color: tints[kind], roughness: .6 });
    const mesh = new Mesh(kind === 'tin' || kind === 'bottle' ? new CylinderGeometry(w / 2, w / 2, h, round) : new BoxGeometry(w, h, d), materials[key]);
    mesh.quaternion.setFromAxisAngle(new Vector3(1, 0, 0), -slope).multiply(new Quaternion().setFromAxisAngle(up, turn));
    mesh.position.set(x, y + lies, z).addScaledVector(up.clone().applyQuaternion(mesh.quaternion), h / 2);
    mesh.name = key;
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
  }
}

const build = modelsOf(readerOf({ shopping_trolley: shoppingTrolley }), { shopping_trolley: onWheels({ tyres: [.03, .03], hard: true, frame }) });

/**
 * The model for `plan.thing`, or for the record above. `load` in kilograms puts
 * groceries in the basket. Move it with moveAid().
 */
export function createShoppingTrolley(thing = shoppingTrolley, { load = thing.payload ?? 0, level = 'live', colors = {}, wear, seed } = {}) {
  if (!(load >= 0 && load <= 200)) throw RangeError('Expected a load from 0 to 200 kg');
  const root = build(thing, { level, colors: { grip: '#b3262c', ...colors }, wear, seed });
  fill(root, load, DETAIL[level]);
  return root;
}
