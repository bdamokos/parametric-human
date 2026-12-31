// Low trainers. Loft the soles, uppers and collar between the footprint
// and ankle of the fitted body, then transfer the skin once for both feet.
import { Box3, BufferGeometry, Color, Float32BufferAttribute, MathUtils, Uint16BufferAttribute, Vector3 } from 'three';
import { contract } from './contract.mjs';
import { bindGarment, fittedPositions, hideCovered, skinBlender, transferring } from './garment.mjs';
import { shoeBend } from './footwear/bend.mjs';
import { around } from './footwear/last.mjs';
import { footwearResponse } from './footwear/response-hooks.mjs';
import { worldPoint } from './math.mjs';
import { fabric } from './tailoring.mjs';

const skin = meshes => meshes.find(mesh => mesh.material.name === contract.asset.materials.skin);
const { lerp, smoothstep } = MathUtils;

function* trainers(body, ankles, upper, trim, simple) {
  // Round the shoe, and from row to row. Creases need the finer steps.
  const samples = 28, sides = simple ? 56 : 84, steps = simple ? 1 : 3;
  const points = fittedPositions(body), anchors = [], bindings = [], parts = [], pliable = [];
  const positions = [], colors = [], indices = [], uv = [];
  const tread = new Color('#3c362f'), brass = new Color('#b8ab95');
  const edge = trim.clone().multiplyScalar(.42);
  const suede = upper.clone().lerp(new Color('#897764'), .19).multiplyScalar(.62);
  const canvas = upper.clone().lerp(trim, .085).multiplyScalar(.85);
  const thread = upper.g > .4 ? new Color('#94826d') : new Color('#d8cdbb');
  const welt = new Color('#e9e1d2').lerp(trim, .13);
  // 2 for the rubber, 1 for the upper and 0 for what is sewn on to it.
  let part = 0, firm = 0;
  function vertex(p, color, binding) {
    bindings.push(binding);
    parts.push(part);
    pliable.push(1 - firm);
    positions.push(...p.toArray());
    colors.push(...color.toArray());
    // Oblique projection in bind space lets the canvas wrap over the
    // instep. A constant sample keeps the rubber and eyelets smooth.
    if (color === upper || color === canvas || color === suede) {
      uv.push((p.x + .94 * p.z) / .064, (p.y - .46 * p.z) / .064);
    } else uv.push(.5, .5);
    return positions.length / 3 - 1;
  }
  function strip(a, b, closed) {
    for (let i = 0; i < a.length - (closed ? 0 : 1); i++) {
      const j = (i + 1) % a.length;
      indices.push(a[i], a[j], b[j], a[i], b[j], b[i]);
    }
  }

  for (const ankle of ankles) {
    yield;
    const foot = new Box3(), shin = new Box3(), p = new Vector3();
    for (let i = 0; i < points.length; i += 3) {
      p.fromArray(points, i);
      if (p.x * ankle.x <= 0) continue;
      if (p.y < ankle.y) foot.expandByPoint(p);
      if (p.y > ankle.y && p.y < ankle.y + .055) shin.expandByPoint(p);
    }
    const a = foot.getCenter(new Vector3()), b = shin.getCenter(new Vector3());
    const sole = foot.getSize(new Vector3()).multiplyScalar(.5);
    const cuff = shin.getSize(new Vector3()).multiplyScalar(.5);
    // The toe box is broad. The back narrows to hold the heel.
    function profile(angle, rise, taper, scale = 1) {
      const u = Math.sin(angle), v = Math.cos(angle);
      const width = (.5 + .5 * v) * .22 + .83;
      const x = (sole.x + .011) * width * Math.sign(u) * Math.abs(u) ** .68;
      const z = (sole.z + .015) * v;
      const lift = .009 * smoothstep(v, .58, 1) + .002 * smoothstep(-v, .7, 1);
      return new Vector3(
        lerp(a.x, b.x, taper) + scale * lerp(x, (cuff.x + .012) * u, taper),
        lerp(foot.min.y, ankle.y + .03, rise) + lift * (1 - rise),
        lerp(a.z, b.z, taper) + scale * lerp(z, (cuff.z + .012) * v, taper),
      );
    }
    // Transfer weights at regular samples of the last. All layers share
    // this field, so the tongue, laces and eyelets bend together even at
    // a boundary between two nearby triangles of the original foot.
    const start = anchors.length / 3;
    const rows = [
      [.08, 0, .98], [.21, .01, .97], [.32, .045, .95], [.39, .13, .93],
      [.43, .23, .91], [.47, .35, .9], [.53, .47, .91], [.62, .61, .94],
      [.73, .75, .97], [.85, .89, .99], [.94, .97, 1], [1, 1, 1],
    ];
    for (const row of [[0, 0, 1], ...rows]) {
      for (let i = 0; i < samples; i++) anchors.push(...profile(i * 2 * Math.PI / samples, ...row).toArray());
    }
    function binding(theta, row) {
      const col = MathUtils.euclideanModulo(theta * samples / (2 * Math.PI), samples);
      const a = Math.floor(col), b = (a + 1) % samples;
      const i = Math.min(Math.floor(row), rows.length - 2), x = col - a, y = row - i;
      const k = start + (i + 1) * samples;
      return [
        [k + a, (1 - x) * (1 - y)], [k + b, x * (1 - y)],
        [k + samples + a, (1 - x) * y], [k + samples + b, x * y],
      ];
    }
    let previous;
    function ring(color, rise, taper, scale, dy = 0, row = -1, padding = 0) {
      part = row < 0 ? 2 : 1;
      const loop = Array.from({ length: sides }, (_, i) => {
        const theta = around(i, sides);
        const point = profile(theta, rise, taper, scale);
        point.y += dy;
        point.z -= padding * smoothstep(Math.cos(theta), .42, .96);
        const a = theta > Math.PI ? theta - 2 * Math.PI : theta;
        const toeCap = Math.abs(a) < 1.25 ? .65 * (1 - smoothstep(row - (3.85 - 3.46 * (a / 1.2) ** 2), -.2, .55)) : 0;
        const laceStay = .70 * (1 - smoothstep(Math.abs(a), .52, .85)) * smoothstep(row, 4.1, 4.9);
        firm = 1 - (1 - toeCap) * (1 - laceStay);
        return vertex(point, color, binding(theta, row));
      });
      firm = 0;
      if (previous) strip(previous, loop, true);
      else {
        const centre = vertex(new Vector3(a.x, foot.min.y + dy, a.z), color, binding(Math.PI, -1));
        for (let i = 0; i < sides; i++) indices.push(centre, loop[(i + 1) % sides], loop[i]);
      }
      previous = loop;
      part = 0;
    }
    // Rubber outsole and rounded foxing. Keep the tread in front and
    // behind the arch on the same plane so both take part in grounding.
    ring(tread, 0, 0, .94, -.025);
    ring(tread, 0, 0, .995, -.023);
    ring(tread, 0, 0, 1, -.019);
    ring(edge, 0, 0, .995, -.018);
    ring(trim, 0, 0, 1.01, -.016);
    ring(trim, 0, 0, 1.015, -.007);
    ring(trim, 0, 0, 1.008, -.005);
    ring(edge, 0, 0, 1.002, -.004);
    ring(welt, 0, 0, 1.01, -.003);
    ring(welt, 0, 0, 1.01, .003);
    ring(welt, 0, 0, 1, .006);
    ring(edge, 0, 0, .975, .007);

    rows.forEach((row, i) => {
      const next = rows[i + 1] ?? row;
      for (let k = 0; k < (next === row ? 1 : steps); k++) ring(i >= 10 ? suede : upper, ...row.map((v, j) => lerp(v, next[j], k / steps)), 0, i + k / steps);
    });
    // Roll the tongue inward over the instep. Keep the outside of the
    // collar in place so the same opening still works under trouser cuffs.
    ring(suede, 1.02, 1, .94, 0, 11, .004);
    ring(edge, .99, 1, .91, 0, 11, .008);
    ring(tread, .88, 1, .88, 0, 10, .007);

    // Work in angle around the shoe (zero at the toe), row up the
    // instep, and metres of relief along the local outward normal.
    function surface(theta, row) {
      const i = MathUtils.clamp(Math.floor(row), 0, rows.length - 2);
      return profile(theta, ...rows[i]).lerp(profile(theta, ...rows[i + 1]), row - i);
    }
    function frame(theta, row) {
      const p = surface(theta, row);
      const u = surface(theta + .01, row).sub(surface(theta - .01, row)).normalize();
      const n = u.clone().cross(surface(theta, row + .12).sub(surface(theta, row - .12))).normalize();
      return { p, u, n };
    }
    function raised(theta, row, height) {
      const { p, n } = frame(theta, row);
      return p.addScaledVector(n, height);
    }
    // A sewn overlay with a slight roll at the edge. Keep winding
    // consistent on the mirrored side of the shoe.
    function panel(sample, across, up, color, height, reverse = false) {
      let last;
      for (let j = 0; j <= up; j++) {
        const line = Array.from({ length: across + 1 }, (_, i) => {
          const border = !i || !j || i === across || j === up;
          const uv = sample(i / across, j / up);
          return vertex(raised(...uv, border ? height * .76 : height), color, binding(...uv));
        });
        if (reverse) line.reverse();
        if (last) strip(last, line, false);
        last = line;
      }
    }
    function stitches(curve, count, height) {
      for (let i = 0; i < count; i++) {
        const a = curve((i + .12) / count), b = curve((i + .88) / count);
        const { p, n } = frame(...a);
        p.addScaledVector(n, height);
        const q = raised(...b, height);
        const width = q.clone().sub(p).cross(n).setLength(.00043);
        const end = (point, uv) => [-1, 1].map(s => vertex(point.clone().addScaledVector(width, s), thread, binding(...uv)));
        strip(end(p, a), end(q, b), false);
      }
    }

    // Brushed toe guard and a reinforced heel counter. Leave a slim
    // margin between the topstitching and the edge of each overlay.
    const toe = (u, t) => [2.4 * (u - .5), t * (3.85 - 3.46 * (2 * u - 1) ** 2)];
    const heel = (u, t) => [Math.PI + 1.84 * (u - .5), t * (8.3 - 7.8 * (2 * u - 1) ** 2)];
    firm = .65;
    panel(toe, 28, 6, suede, .0017);
    stitches(u => toe(.02 + .96 * u, .92), 43, .0021);
    firm = 0;
    panel(heel, 24, 10, suede, .0018);
    stitches(u => heel(.015 + .97 * u, .96), 49, .0022);
    const tab = (u, t) => [Math.PI + (u - .5) * .4, .1 + t * 9.68];
    panel(tab, 6, 20, trim, .0034);
    for (const u of [.1, .9]) stitches(t => tab(u, t), 23, .0039);
    // A padded tongue beneath the eyelet strips.
    const tongue = (u, t) => [(u - .5) * 1.14, 4.12 + t * (6.86 - .34 * (2 * u - 1) ** 2)];
    panel(tongue, 16, 12, canvas, .0018);
    stitches(u => tongue(u, .96), 14, .0022);

    const eye = (s, i) => [s * (.52 + .027 * i), 4.98 + 1.03 * i];
    for (const side of [-1, 1]) {
      // The quarter runs back under the heel strip and forward along
      // the outside edge of the lacing. Fold its front edge over the tongue.
      const stay = (u, t) => [side * (.35 + .14 * t + u * (.34 + .14 * Math.sin(Math.PI * t))), 4.21 + 5.57 * t];
      firm = .70;
      panel(stay, 6, 12, suede, .0027, side < 0);
      stitches(t => stay(.91, t), 28, .003);
      firm = 0;
      const quarter = (u, t) => [
        side * lerp(.66 + .66 * (1 - t) ** 2, 2.45 + .22 * t, u),
        .12 + t * (9.67 - 1.94 * Math.sin(u * Math.PI)),
      ];
      panel(quarter, simple ? 24 : 48, 16, canvas, .0011, side < 0);
      stitches(u => quarter(u, .965), 27, .00165);
      stitches(t => quarter(.025, t), 37, .0017);

      // Rolled eyelets with recessed centres in the plane of the stay.
      for (let i = 0; i < 5; i++) {
        const { p, u, n } = frame(...eye(side, i)), anchor = binding(...eye(side, i));
        const v = n.clone().cross(u);
        let rim;
        for (const [radius, rise, color] of [
          [.0038, .0025, edge], [.0035, .0035, brass], [.0024, .0038, brass], [.00195, .0026, tread],
        ]) {
          const loop = Array.from({ length: 10 }, (_, j) => {
            const a = j * Math.PI / 5;
            return vertex(p.clone().addScaledVector(n, rise).addScaledVector(u, radius * Math.cos(a))
              .addScaledVector(v, radius * Math.sin(a)), color, anchor);
          });
          if (rim) strip(rim, loop, true);
          rim = loop;
        }
        const centre = vertex(p.clone().addScaledVector(n, .003), tread, anchor);
        rim.forEach((id, j) => indices.push(centre, id, rim[(j + 1) % rim.length]));
      }
    }

    // Flat woven laces have rounded sides. One diagonal rises over the
    // other, then both tuck inside the next pair of eyelets.
    function lace(start, end, rise) {
      let last;
      for (let i = 0; i <= 12; i++) {
        const t = i / 12;
        const uv = [lerp(start[0], end[0], t), lerp(start[1], end[1], t)];
        const { p, n } = frame(...uv), anchor = binding(...uv);
        const across = surface(...end).sub(surface(...start)).normalize().cross(n).normalize();
        const lift = lerp(rise, .002, (2 * t - 1) ** 8);
        const section = Array.from({ length: 6 }, (_, j) => {
          const angle = -j * Math.PI / 3;
          return vertex(p.clone().addScaledVector(n, lift + .00055 * Math.sin(angle))
            .addScaledVector(across, .00195 * Math.cos(angle)), trim, anchor);
        });
        if (last) strip(last, section, true);
        last = section;
      }
    }
    lace(eye(-1, 0), eye(1, 0), .0038);
    for (let i = 0; i < 4; i++) {
      lace(eye(-1, i), eye(1, i + 1), .0045);
      lace(eye(1, i), eye(-1, i + 1), .006);
    }
  }
  const last = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(anchors, 3));
  yield;
  const { attributes } = yield* transferring(last, body);
  footwearResponse.stiffen?.(attributes, body.skeleton);
  const blend = skinBlender(attributes);
  yield;
  const joints = new Uint16Array(bindings.length * 4), weights = new Float32Array(bindings.length * 4);
  bindings.forEach((binding, i) => blend(binding).forEach(([joint, weight], j) => {
    joints[4 * i + j] = joint;
    weights[4 * i + j] = weight;
  }));
  const geometry = new BufferGeometry();
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return { geometry, parts, pliable: Float32Array.from(pliable) };
}

export const shoes = {
  slots: ['feet'], options: ['color', 'trim'],
  * install({ figure, options, own }) {
    const ankles = [worldPoint(figure.bones.foot_l), worldPoint(figure.bones.foot_r)];
    const body = skin(figure.lod[0]), simple = !figure.atLeast('cloth', 'woven');
    const { geometry, parts, pliable } = yield* trainers(body, ankles, new Color(options.color ?? '#34465b'), new Color(options.trim ?? '#e6decb'), simple);
    own(geometry);
    const material = fabric('feet', own, simple);
    material.bumpScale = .00055;
    const mesh = bindGarment(figure, geometry, material);
    const bend = simple ? null : shoeBend(figure, mesh, parts, { leather: { depth: .0026, width: 1.30, ridge: .0011 }, foam: .0020, pliable });
    mesh.userData.stiff = simple;
    yield;
    const restore = figure.lod.map(meshes => {
      const mesh = skin(meshes), fitted = fittedPositions(mesh);
      return hideCovered(mesh, i => fitted[3 * i + 1] < ankles[fitted[3 * i] > 0 ? 0 : 1].y + .009);
    });
    return { ...bend, dispose: () => restore.forEach(undo => undo()) };
  },
};
