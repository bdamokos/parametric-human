// MIT code · CC0 1.0 procedural geometry. Light models for the records in
// shared/wheeled.mjs, in metres, with wheels and forks that turn.
import { BufferGeometry, CatmullRomCurve3, Color, CylinderGeometry, Float32BufferAttribute, Group, LatheGeometry,
  Mesh, MeshStandardMaterial, Quaternion, SphereGeometry, TubeGeometry, Vector2, Vector3 } from 'three';
import { readThing } from '../shared/wheeled.mjs';

export { readThing, wheeledThings } from '../shared/wheeled.mjs';

const v = (x, y, z) => new Vector3(x, y, z);
const X = v(1, 0, 0), Y = v(0, 1, 0);
const DETAIL = { film: { round: 24, tube: 14, bend: 10, spokes: true }, high: { round: 18, tube: 10, bend: 7, spokes: true },
  low: { round: 9, tube: 6, bend: 4, spokes: false } };

// Geometry gathers per material and becomes one mesh each.
function builder(detail) {
  const parts = {};
  const put = (material, geometry) => {
    (parts[material] ??= []).push(geometry.index ? geometry.toNonIndexed() : geometry);
    return geometry;
  };
  const d = {
    put, detail,
    // A tube through points, its corners rounded to `fillet`.
    tube(material, points, r, { fillet = .05, closed = false } = {}) {
      const list = points.map(p => p.isVector3 ? p : v(...p)), path = [];
      list.forEach((p, i) => {
        const a = list[i - 1], b = list[i + 1];
        if (!a || !b) return path.push(p);
        const f = Math.min(fillet, p.distanceTo(a) * .45, p.distanceTo(b) * .45);
        const from = p.clone().lerp(a, f / p.distanceTo(a)), to = p.clone().lerp(b, f / p.distanceTo(b));
        for (let k = 0; k <= detail.bend; k++) {
          const t = k / detail.bend;
          path.push(from.clone().lerp(p, t).lerp(p.clone().lerp(to, t), t));
        }
      });
      const curve = new CatmullRomCurve3(path, closed, 'centripetal');
      put(material, new TubeGeometry(curve, Math.max(2, path.length * 2), r, detail.tube, closed));
      if (!closed) for (const p of [path[0], path.at(-1)]) d.ball(material, p, r);
    },
    rod(material, a, b, r, r2 = r) {
      const from = v(...a), to = v(...b), g = new CylinderGeometry(r2, r, from.distanceTo(to), detail.tube);
      g.applyQuaternion(new Quaternion().setFromUnitVectors(Y, to.clone().sub(from).normalize()));
      const c = from.lerp(to, .5);
      put(material, g.translate(c.x, c.y, c.z));
    },
    ball(material, p, r, squash = [1, 1, 1]) {
      const g = new SphereGeometry(r, detail.tube, Math.ceil(detail.tube / 2)).scale(...squash);
      put(material, g.translate(p.x, p.y, p.z));
    },
    // Turned about the X axis: [distance from the middle plane, radius] pairs.
    lathe(material, profile, centre = [0, 0, 0], round = 2 * detail.round) {
      const g = new LatheGeometry(profile.map(([x, r]) => new Vector2(r, x)), round).rotateZ(-Math.PI / 2);
      put(material, g.translate(...centre));
    },
    // Skin over rings of equal length. Faces look outwards when the rings run
    // anticlockwise seen from the end.
    loft(material, rings, { close = true, both = false } = {}) {
      const p = [], n = rings[0].length, last = close ? n : n - 1;
      for (let i = 1; i < rings.length; i++) for (let j = 0; j < last; j++) {
        const k = (j + 1) % n, quad = [rings[i - 1][j], rings[i - 1][k], rings[i][k], rings[i][j]];
        for (const m of [0, 1, 2, 0, 2, 3]) p.push(quad[m].x, quad[m].y, quad[m].z);
        if (both) for (const m of [0, 2, 1, 0, 3, 2]) p.push(quad[m].x, quad[m].y, quad[m].z);
      }
      const g = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(p, 3));
      smoothNormals(g);
      put(material, g);
    },
    group(materials, name) {
      const group = new Group();
      group.name = name;
      for (const [key, list] of Object.entries(parts)) {
        const count = list.reduce((sum, g) => sum + g.attributes.position.count, 0), g = new BufferGeometry();
        for (const key of ['position', 'normal']) {
          const data = new Float32Array(count * 3);
          let at = 0;
          for (const part of list) { data.set(part.attributes[key].array, at); at += part.attributes[key].array.length; }
          g.setAttribute(key, new Float32BufferAttribute(data, 3));
        }
        list.forEach(part => part.dispose());
        const mesh = new Mesh(g, materials[key]);
        mesh.name = name + '_' + key;
        mesh.castShadow = mesh.receiveShadow = true;
        group.add(mesh);
      }
      return group;
    },
  };
  return d;
}

// Average the normals of coincident corners that turn by less than 50°.
function smoothNormals(g) {
  g.computeVertexNormals();
  const p = g.attributes.position, n = g.attributes.normal, seen = new Map(), key = i => [p.getX(i), p.getY(i), p.getZ(i)].map(x => Math.round(x * 1e4)).join();
  for (let i = 0; i < p.count; i++) { const k = key(i); if (!seen.has(k)) seen.set(k, []); seen.get(k).push(v().fromBufferAttribute(n, i)); }
  const own = v(), sum = v();
  for (let i = 0; i < p.count; i++) {
    own.fromBufferAttribute(n, i); sum.set(0, 0, 0);
    for (const m of seen.get(key(i))) if (m.dot(own) > .64) sum.add(m);
    sum.normalize(); n.setXYZ(i, sum.x, sum.y, sum.z);
  }
}

// A flat rounded outline: superellipse of half sizes a and b.
const outline = (count, a, b, power, place) => Array.from({ length: count }, (_, i) => {
  const t = -2 * Math.PI * i / count, c = Math.cos(t), s = Math.sin(t), e = 2 / power;
  return place(a * Math.sign(c) * Math.abs(c) ** e, b * Math.sign(s) * Math.abs(s) ** e);
});

const looks = {
  frame: { color: '#2b2e33', roughness: .38, metalness: .55 }, metal: { color: '#b9bdc2', roughness: .3, metalness: .9 },
  tyre: { color: '#1d1e20', roughness: .92 }, plastic: { color: '#26282c', roughness: .6 }, grip: { color: '#4a3527', roughness: .72 },
  fabric: { color: '#55636b', roughness: .95 }, lining: { color: '#c9c2b4', roughness: .95 }, mark: { color: '#c8ccd0', roughness: .4 },
};

function wheel(detail, r, width, materials, name) {
  const b = builder(detail), w = width / 2, hub = Math.min(.028, .2 * r);
  b.lathe('tyre', [[-w * .7, r - .9 * width], [-w, r - .5 * width], [-w * .8, r - .14 * width], [-w * .3, r], [w * .3, r], [w * .8, r - .14 * width], [w, r - .5 * width], [w * .7, r - .9 * width]]);
  b.lathe('plastic', [[-w * .7, r - .9 * width], [-w * .75, r - 1.3 * width], [w * .75, r - 1.3 * width], [w * .7, r - .9 * width]]);
  b.lathe('plastic', [[-w * 1.15, 0], [-w * 1.15, hub * .8], [-w * .9, hub], [w * .9, hub], [w * 1.15, hub * .8], [w * 1.15, 0]]);
  const arms = detail.spokes ? 5 : 3, rim = r - 1.2 * width;
  for (let i = 0; i < arms; i++) {
    const a = 2 * Math.PI * i / arms, u = .16;
    for (const s of detail.spokes ? [-1, 1] : [0]) {
      const p = [0, hub * .7 * Math.cos(a), hub * .7 * Math.sin(a)], q = [0, rim * Math.cos(a + s * u), rim * Math.sin(a + s * u)];
      b.rod('plastic', p, q, .3 * width, .24 * width);
    }
  }
  if (detail.spokes) b.lathe('mark', [[-w * 1.17, 0], [-w * 1.17, hub * .45], [w * 1.17, hub * .45], [w * 1.17, 0]]);
  return b.group(materials, name);
}

// The carrycot or seat sits on the same folding chassis.
function chassis(b, thing) {
  const { fixed, casters, handles } = thing, h = handles.half, bar = [handles.y, handles.z];
  const up = .16, pivot = [.60, -.06];
  for (const k of [-1, 1]) {
    const x = k * (casters.x - .005), rear = k * (fixed.x - .045);
    // Handle, long side tube and front leg in one line, rear leg crossing it.
    b.tube('frame', [[k * (h + .02), bar[0] - .06, bar[1] + .015], [x * 1.16, pivot[0], pivot[1]], [x, casters.r * 2 + .075, casters.z]], .0125);
    b.tube('frame', [[x * 1.13, pivot[0] - .06, pivot[1] + .055], [rear, fixed.r + .012, fixed.z]], .0125);
    b.ball('plastic', v(x * 1.16, pivot[0], pivot[1]), .032, [.55, 1, 1]);
    b.rod('plastic', [rear - k * .012, fixed.r, fixed.z], [rear + k * .03, fixed.r, fixed.z], .021);
    // Brake pedal side by side with the wheel.
    b.rod('plastic', [rear - k * .03, fixed.r + .02, fixed.z - .015], [rear - k * .03, fixed.r + .035, fixed.z - .075], .010, .008);
  }
  b.rod('frame', [-fixed.x + .05, fixed.r, fixed.z], [fixed.x - .05, fixed.r, fixed.z], .012);
  b.rod('frame', [-casters.x, .36, casters.z - .13], [casters.x, .36, casters.z - .13], .010);
  // Shopping basket: a sagging net of fabric.
  const n = 28, basket = [];
  for (const [y, a, l] of [[.36, .19, .23], [.30, .185, .22], [.24, .17, .2], [.215, .13, .16], [.21, .02, .03]])
    basket.push(outline(n, a, l, 4, (x, z) => v(x, y, z + .03)));
  b.loft('fabric', basket, { both: true });
  // The bar: a wrapped grip with bare ends.
  const r = handles.radius;
  b.tube('frame', [[-(h + .02), bar[0] - .06, bar[1] + .015], [-(h + .015), bar[0], bar[1]], [h + .015, bar[0], bar[1]], [h + .02, bar[0] - .06, bar[1] + .015]], r * .82, { fillet: .045 });
  b.rod('grip', [-h + .03, bar[0], bar[1]], [h - .03, bar[0], bar[1]], r);
  return up;
}

function carrycot(b) {
  const n = 40, y0 = .63, l = .40, w = .185, mid = .02;
  const body = [];
  for (const [y, k] of [[0, .02], [0, .6], [.004, .8], [.02, .92], [.07, .97], [.15, 1], [.215, 1.02], [.225, 1], [.215, .965]])
    body.push(outline(n, w * k, l * (1 - .55 * (1 - k)), 3.2, (x, z) => v(x, y0 + y, z + mid)));
  b.loft('fabric', body);
  // Apron: domed over the foot end, buttoned under the hood.
  const apron = [];
  for (const [t, up] of [[1.005, .205], [.99, .232], [.9, .252], [.7, .272], [.4, .286], [.02, .29]])
    apron.push(outline(n, w * t, l * t, 3, (x, z) => v(x, y0 + up, z + mid)));
  b.loft('fabric', apron);
  // Hood over the far half: ribs that the cloth sinks between.
  const pivot = v(0, y0 + .2, mid + .06), ribs = 4, steps = 5, arch = 18, hood = [];
  for (let i = 0; i <= ribs * steps; i++) {
    const t = i / (ribs * steps), a = -.12 + t * 1.62, sink = 1 - .035 * Math.sin(Math.PI * (i % steps) / steps);
    hood.push(Array.from({ length: arch + 1 }, (_, j) => {
      const u = Math.PI * j / arch, r = .30 * sink * Math.sin(u) ** .55;
      return v((w + .006) * Math.cos(u) * (1 - .10 * Math.abs(Math.cos(a - .7)) * Math.sin(u)), pivot.y + r * Math.cos(a), pivot.z + r * Math.sin(a) * 1.12);
    }));
  }
  b.loft('fabric', hood, { close: false, both: true });
  for (const i of [0, 2, 4]) b.tube('lining', hood[i * steps].map(p => p.clone()), .004);
  for (const k of [-1, 1]) b.ball('plastic', v(k * (w + .008), pivot.y, pivot.z), .02, [.5, 1, 1]);
}

function childSeat(b, thing) {
  const [, y, z] = thing.seat.position, w = thing.seat.width / 2;
  // A padded shell: backrest, seat and leg rest in one sweep.
  const line = [[.47, -.27], [.36, -.235], [.22, -.19], [.08, -.145], [.015, -.115], [-.005, -.04], [0, .06], [-.005, .13], [-.04, .16], [-.13, .185], [-.22, .20]];
  for (const [material, off, narrow] of [['fabric', -.024, 1], ['lining', 0, .86]]) {
    const rows = line.map(([dy, dz], i) => {
      const a = line[Math.max(0, i - 1)], c = line[Math.min(line.length - 1, i + 1)], t = Math.hypot(c[0] - a[0], c[1] - a[1]);
      const ny = -(c[1] - a[1]) / t, nz = (c[0] - a[0]) / t, s = Math.sign(ny * 1 + nz * -1 || 1);
      return Array.from({ length: 13 }, (_, j) => {
        const u = j / 6 - 1, wing = .055 * Math.abs(u) ** 4 * (i < 7 ? 1 : .3), o = off + wing;
        return v(-u * w * narrow, y + dy + Math.abs(ny) * o * (ny * s < 0 ? -1 : 1), z + dz + Math.abs(nz) * o);
      });
    });
    b.loft(material, rows, { close: false, both: true });
  }
  b.rod('plastic', [-w * .8, y - .24, z + .24], [w * .8, y - .24, z + .24], .014);
  // Front rail and hood.
  b.tube('grip', [[-w - .01, y + .10, z - .08], [-w - .005, y + .2, z + .17], [w + .005, y + .2, z + .17], [w + .01, y + .10, z - .08]], .013, { fillet: .07 });
  const hood = [], arch = 16, ribs = 3, steps = 5;
  for (let i = 0; i <= ribs * steps; i++) {
    const a = -1.05 + 1.35 * i / (ribs * steps), sink = 1 - .04 * Math.sin(Math.PI * (i % steps) / steps);
    hood.push(Array.from({ length: arch + 1 }, (_, j) => {
      const u = Math.PI * j / arch, r = .26 * sink * Math.sin(u) ** .5;
      return v((w + .012) * Math.cos(u), y + .34 + r * Math.cos(a), z - .16 + r * Math.sin(a));
    }));
  }
  b.loft('fabric', hood, { close: false, both: true });
}

function rollatorFrame(b, thing) {
  const { fixed, casters, handles, seat } = thing, y = seat.position[1], post = [.0, handles.z + .075];
  for (const k of [-1, 1]) {
    const x = k * (handles.x + .0), rear = k * (fixed.x - .03), front = k * (casters.x);
    // Side frame: the post runs down to the front fork, a rear leg to the axle.
    b.tube('frame', [[x, handles.y - .10, post[1] + .015], [x, .56, post[1] + .05], [front, casters.r * 2 + .06, casters.z]], .016);
    b.tube('frame', [[x, .60, post[1] + .045], [rear, .34, fixed.z + .05], [rear, fixed.r + .01, fixed.z]], .016);
    b.tube('metal', [[x, handles.y - .16, post[1] + .024], [x, handles.y, post[1]], [x, handles.y, handles.z - .045]], .0125, { fillet: .04 });
    b.rod('plastic', [x, handles.y - .15, post[1] + .022], [x, handles.y - .09, post[1] + .013], .0205);
    b.ball('plastic', v(x + k * .024, handles.y - .12, post[1] + .018), .014);
    // Grip, thicker under the palm, and the brake lever below it.
    const g = [[0, .012], [.004, .0165], [.03, .0155], [.07, .0172], [.105, .0165], [.112, .012], [.114, 0]];
    const grip = new LatheGeometry(g.map(([d, r]) => new Vector2(r, d)), 2 * b.detail.tube).rotateX(-Math.PI / 2);
    b.put('plastic', grip.translate(x, handles.y, handles.z + .06));
    b.tube('tyre', [[x, handles.y - .02, handles.z + .09], [x + k * .012, handles.y - .10, post[1] + .05], [x + k * .012, .45, post[1] + .02], [rear + k * .01, .25, fixed.z + .03]], .003, { fillet: .06 });
    b.rod('plastic', [rear - k * .008, fixed.r, fixed.z], [rear + k * .02, fixed.r, fixed.z], .017);
    b.rod('frame', [x, y - .03, .02], [x, y - .03, .2], .010);
  }
  for (const z of [.02, .2]) b.rod('frame', [-handles.x, y - .03, z], [handles.x, y - .03, z], .010);
  b.tube('frame', [[-handles.x, .46, post[1] + .12], [0, .40, post[1] + .15], [handles.x, .46, post[1] + .12]], .0125, { fillet: .2 });
  const n = 32, pad = [];
  for (const [dy, k] of [[-.02, .9], [-.012, 1], [.004, 1], [.012, .94], [.015, .7], [.014, .02]]) pad.push(outline(n, .195 * k, .115 * k, 4, (x, z) => v(x, y + dy, z + .11)));
  b.loft('plastic', pad);
  // Back strap and a bag in front of the seat.
  b.tube('fabric', [[-handles.x, handles.y - .13, post[1] + .02], [-handles.x * .86, handles.y - .12, .15], [0, handles.y - .12, .21], [handles.x * .86, handles.y - .12, .15], [handles.x, handles.y - .13, post[1] + .02]], .014, { fillet: .12 });
  const bag = [];
  for (const [yy, k] of [[.50, .9], [.49, 1], [.36, 1.02], [.26, .95], [.235, .8], [.23, .05]]) bag.push(outline(n, .16 * k, .055 * k, 3.5, (x, z) => v(x, yy, z + .2)));
  b.loft('fabric', bag, { both: true });
}

// One brake lever, about its pivot under the front of the grip.
function brakeLever(detail, materials, name) {
  const b = builder(detail);
  b.tube('metal', [[0, 0, 0], [0, -.027, -.035], [0, -.042, -.115], [0, -.036, -.14]], .0045, { fillet: .02 });
  b.ball('plastic', v(0, 0, 0), .009);
  return b.group(materials, name);
}

// `id` is a name or a record. Pass the record of a plan, so that the handles
// stand at the height set for its user.
// Returns a group whose origin matches the record. `userData.roll(wheels)`
// takes the wheels of a sampled push and turns them, `userData.squeeze(amount)`
// moves the brake levers.
export function createWheeledThing(id, { quality = 'high', colors = {} } = {}) {
  const thing = readThing(id), detail = DETAIL[quality], name = thing.model;
  if (!detail) throw RangeError('Unknown quality ' + quality);
  if (!name) throw RangeError('This thing has no light model');
  const materials = {};
  for (const [key, look] of Object.entries(looks)) {
    materials[key] = new MeshStandardMaterial({ ...look, color: new Color(colors[key] ?? look.color) });
    materials[key].name = 'Thing_' + key;
  }
  const b = builder(detail);
  if (name === 'rollator') rollatorFrame(b, thing);
  else { chassis(b, thing); if (name === 'pram') carrycot(b); else childSeat(b, thing); }
  const root = b.group(materials, name), turning = {}, { fixed, casters } = thing;
  for (const [side, k] of [['left', 1], ['right', -1]]) {
    const w = wheel(detail, fixed.r, name === 'rollator' ? .026 : .042, materials, 'fixed_' + side);
    w.position.set(k * fixed.x, fixed.r, fixed.z);
    root.add(w);
    turning['fixed_' + side] = { wheel: w };
    const fork = builder(detail), r = casters.r, top = 2 * r + .03;
    for (const s of [-1, 1]) fork.tube('plastic', [[s * .012, top, 0], [s * .024, top - .02, -.006], [s * .024, r, -casters.trail]], .008, { fillet: .02 });
    fork.rod('plastic', [0, top - .012, 0], [0, top + .05, 0], .017);
    const swivel = fork.group(materials, 'fork_' + side), c = wheel(detail, r, name === 'rollator' ? .026 : .032, materials, 'caster_' + side);
    c.position.set(0, r, -casters.trail);
    swivel.add(c);
    swivel.position.set(k * casters.x, 0, casters.z);
    root.add(swivel);
    turning['caster_' + side] = { wheel: c, fork: swivel };
  }
  const levers = [];
  if (thing.brake === 'hand') for (const k of [1, -1]) {
    const lever = brakeLever(detail, materials, 'brake_' + (k > 0 ? 'left' : 'right'));
    lever.position.set(k * thing.handles.x, thing.handles.y - .02, thing.handles.z + .085);
    root.add(lever);
    levers.push(lever);
  }
  // From 0, let go, to 1, squeezed.
  root.userData.squeeze = amount => levers.forEach(l => { l.rotation.x = .13 * amount; });
  root.userData.materials = materials;
  root.userData.roll = wheels => {
    for (const [key, { spin, steer }] of Object.entries(wheels)) {
      const part = turning[key];
      if (!part) continue;
      part.wheel.quaternion.setFromAxisAngle(X, spin);
      part.fork?.quaternion.setFromAxisAngle(Y, -steer);
    }
  };
  root.userData.dispose = () => {
    root.traverse(o => o.geometry?.dispose());
    Object.values(materials).forEach(m => m.dispose());
  };
  return root;
}
