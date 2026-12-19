// Procedural combs, locks and plaits. Patterns use millimetres in the fitted
// head socket. Only the free ends that reach the shoulders need a skin.
import {
  BufferGeometry, CatmullRomCurve3, Float32BufferAttribute, MathUtils, Mesh,
  MeshStandardMaterial, SkinnedMesh, Uint16BufferAttribute, Vector3,
} from 'three';
import { contract } from './contract.mjs';
import { fittedPositions } from './garment.mjs';
import { worldPoint } from './math.mjs';
import { strandCards, strandMaterial } from './strands.mjs';

const { sin, cos, abs, PI } = Math, { lerp, smoothstep } = MathUtils;
const v = (x, y, z) => new Vector3(x, y, z);
const tau = PI * 2;
const ties = { bun: .73, braid: -.12, ponytail: .32 };

// A convex envelope of the scalp. Work in a unit ball first, so that a
// support plane at the temples doesn't widen the crown. Leave the ears and
// brow out of the fit. Use the same envelope for both levels of detail.
function scalp(figure) {
  const origin = worldPoint(figure.socket('head'));
  const eye = worldPoint(figure.bones.eye_l).sub(origin).multiplyScalar(1000);
  const centre = v(0, eye.y + 16, -2);
  const body = figure.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin);
  const points = fittedPositions(body), crown = [], radii = v(0, 0, 0);
  for (let k = 0; k < points.length; k += 3) {
    const p = v().fromArray(points, k).sub(origin).multiplyScalar(1000).sub(centre);
    if (p.y < -76 || (p.y < -5 && p.z > -22)) continue;
    if (p.y > 0) radii.x = Math.max(radii.x, abs(p.x));
    radii.y = Math.max(radii.y, p.y);
    radii.z = Math.max(radii.z, -p.z);
    crown.push(p);
  }
  for (const p of crown) p.divide(radii);
  function offset(direction, distance) {
    const d = direction.clone().normalize();
    let support = 0;
    for (const p of crown) support = Math.max(support, d.dot(p));
    const normal = d.clone().divide(radii).normalize();
    return d.multiply(radii).multiplyScalar(support).add(centre).addScaledVector(normal, distance);
  }
  return { origin, centre, radii, offset };
}

// Rows form circular sections from root to tip. At either end a single
// vertex closes the section without a ring of zero-area triangles.
function surface(cards) {
  const positions = [], triangles = [], colors = [];
  let previous;
  function row(count, point, first = false, shade = () => .77) {
    const start = positions.length / 3;
    for (let i = 0; i < count; i++) {
      const angle = tau * i / count, value = shade(angle);
      point(angle).toArray(positions, positions.length);
      colors.push(value, value, value);
    }
    if (!first) {
      const n = start - previous;
      for (let i = 0; i < Math.max(n, count); i++) {
        const a = previous + i % n, b = previous + (i + 1) % n;
        const c = start + i % count, d = start + (i + 1) % count;
        if (n > 1) triangles.push(a, b, c);
        if (count > 1) triangles.push(b, d, c);
      }
    }
    previous = start;
  }

  return { row, positions, triangles, colors, cards };
}

function geometry({ positions, triangles, colors, uv }, figure, origin, skin) {
  const g = new BufferGeometry().setIndex(triangles);
  const indices = [], weights = [];
  const head = figure.skeleton.bones.indexOf(figure.bones.head);
  const back = figure.skeleton.bones.indexOf(figure.bones.spine_03);
  for (let i = 0; i < positions.length; i += 3) {
    if (skin) {
      // Side locks stay with the jaw. Behind the neck, hand the weight
      // over to the upper spine before the tips reach the shoulders.
      const backShare = smoothstep(-positions[i + 2], 0, 100);
      const w = smoothstep(-positions[i + 1], 38 - backShare * 38, 169 - backShare * 18);
      indices.push(head, back, 0, 0);
      weights.push(1 - w, w, 0, 0);
    }
    const p = v().fromArray(positions, i).multiplyScalar(.001);
    if (skin) p.add(origin);
    p.toArray(positions, i);
  }
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  if (skin) {
    g.setAttribute('skinIndex', new Uint16BufferAttribute(indices, 4));
    g.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
  }
  if (uv) g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

// Elevations around the brow, temples, ear cut-outs and nape.
const outline = [
  [0, .45], [.44, .51], [.68, .47], [.88, .30], [1.01, .21],
  [1.10, -.21], [1.16, -.22], [1.25, .02], [1.47, .05],
  [1.66, .05], [1.87, -.04], [2, -.24], [2.13, -.48],
  [2.37, -.60], [2.71, -.54], [PI, -.44],
];
function elevation(angle) {
  const a = Math.min(angle, tau - angle);
  const k = outline.findIndex(([end]) => a <= end);
  if (!k) return outline[0][1];
  const [start, y] = outline[k - 1], [end, next] = outline[k];
  return lerp(y, next, smoothstep(a, start, end));
}

// Average neighbouring samples around the corners of the sideburns.
// Adjacent cards can then fan out over the ear without folding back.
function hairlineHeight(angle) {
  const at = delta => elevation(MathUtils.euclideanModulo(angle + delta, tau));
  return .4 * at(0) + .2 * (at(-.05) + at(.05)) + .1 * (at(-.10) + at(.10));
}

function cap({ row, cards }, { centre, offset }, style, low) {
  const short = style === 'short';
  const axis = ties[style] ?? .62;
  const depth = Math.sqrt(1 - axis * axis);
  const count = low ? 80 : cards ? 96 : 192, rows = low ? 20 : cards ? 25 : 54;
  // Flow lines converge on the tie. Vary their spacing and phase along a
  // lock so that the surface doesn't read as concentric lathe rings.
  function point(angle, t, edge = 1) {
    const end = cards ? hairlineHeight(angle) : elevation(angle) + .012 * sin(13 * angle) + .008 * sin(25 * angle);
    const base = 1.48 - .47 * cos(angle);
    const arc = t * base + smoothstep(t, .57, 1) * (Math.acos(end) - base);
    const d = v(sin(arc) * sin(angle), cos(arc), sin(arc) * cos(angle));
    const x = d.x + (short ? .38 * d.y : 0), y = d.y * depth + d.z * axis;
    const a = Math.atan2(x, y) + .11 * d.z + .025 * sin(5 * d.y + 2 * d.x);
    const wave = 27 * a + .8 * sin(7 * a) + .33 * sin(11 * a - d.z);
    const ridges = smoothstep(x * x + y * y, .02, .30) * (1 - .7 * smoothstep(abs(d.x), .76, .93)) *
      (.98 * cos(wave) + .58 * cos(15 * a + 1.5 * d.x) - (low ? 0 : .39 * cos(2 * wave)));
    const lift = short ? 12 * smoothstep(d.y, .35, .9) * smoothstep(d.z, -.5, .4) : 0;
    const volume = 6 + 4 * d.y + lift + (cards ? .34 : 1) * ridges;
    const nape = smoothstep(-d.z, .63, .85) * smoothstep(-d.y, .16, .40);
    return offset(d, 3.2 + 3 * nape + edge * (.36 + .64 * smoothstep(1 - t, 0, .12)) * volume);
  }
  const parted = style === 'long' || style === 'bob';
  // Recess the opaque backing behind the strands, especially at the
  // forehead where the first few rows of the comb are still translucent.
  const edge = cards ? .86 : 1, loft = cards ? .19 : 1;
  row(1, () => point(0, 0, loft), true);
  for (let k = 1; k <= rows; k++) row(count, angle => point(tau - angle, edge * k / rows, loft));
  row(count, angle => point(tau - angle, edge, 0));
  if (!cards) return;
  // Continue the comb from the nape into the tie. Avoid laying a vertical
  // strip across the locks sweeping back from the temples.
  function comb(angle, t) {
    if (parted) return point(angle, .91 * t, .7);
    if (!(style in ties)) return point(angle, t);
    const h = hairlineHeight(angle), r = Math.sqrt(1 - h * h);
    const root = v(r * sin(angle), h, r * cos(angle));
    const d = root.lerp(v(0, axis, -depth), 1 - t);
    d.y += .29 * sin(PI * t) * smoothstep(cos(angle), -.55, .28);
    d.x += .09 * sin(angle) * sin(PI * t);
    d.normalize();
    const temple = smoothstep(abs(d.x), .76, .9);
    const distance = 4.8 + 4 * temple + smoothstep(1 - t, -.025, .13) * (6 + 4 * d.y);
    return offset(d, distance);
  }
  cards.hairline(comb, centre);
}

// Sweep a fluted elliptical section along a centreline. The radial vector
// points away from the head, keeping a broad ribbon flat against the scalp.
function lock({ row, cards }, low, path, steps, radial, size, sides = 18, feather = 0) {
  const count = cards ? (low ? 5 : 7) : low ? 8 : sides;
  const n = low ? Math.ceil(steps / 2) : steps, frames = [];
  // Subtle differences between neighbouring locks and darker fine grooves.
  const tone = .96 + .09 * cos(.37 * path(.4).x);
  let previous;
  for (let i = 0; i <= n; i++) {
    const t = i / n, p = path(t), [width, thickness] = size(t);
    const tangent = path(Math.min(t + .001, 1)).sub(path(Math.max(t - .001, 0))).normalize();
    const side = tangent.clone().cross(radial(p, t)).normalize();
    if (previous && previous.dot(side) < 0) side.negate();
    previous = side;
    const out = side.clone().cross(tangent);
    if (cards) {
      // Carry the translucent ends beyond their backing, so a lock
      // separates into strands at the bottom instead of a solid spike.
      const centre = feather ? p.clone().addScaledVector(tangent, feather * smoothstep(t, .76, 1)) : p;
      frames.push({ p: centre, side, out, width, thickness });
      if (i % 2 && i !== n) continue;
    }
    row(i === 0 || i === n ? 1 : count, angle => {
      if (i === 0 || i === n) return p;
      const relief = cards ? .73 * (1 - smoothstep(t, .81, 1)) : low ? 1 : 1 + .064 * cos(11 * sin(angle) + t * 1.6);
      return p.clone().addScaledVector(side, width * sin(angle) * (cards ? relief : 1)).addScaledVector(out, thickness * cos(angle) * relief);
    }, i === 0, angle => tone + .13 * cos(11 * sin(angle) + t * 1.6) - .21 * (1 - smoothstep(t, 0, .23)));
  }
  cards?.lock(frames);
}

// Side part with an asymmetric swept crest, falling away at the temples.
function crop(hair, { centre, offset }, low) {
  for (let i = 0; i < 10; i++) {
    const x = (i - 4.5) / 6, lift = 1 - x * x;
    const root = hair.cards ? .55 - .085 * x * x : .48 - .20 * x * x;
    const curve = new CatmullRomCurve3([
      offset(v(x, root, .84), 6),
      offset(v(x + .01, .62 - .12 * x * x, .78), 12 + 10 * lift),
      offset(v(x + .29, .79 - .12 * x, .50), 14 + 14 * lift),
      offset(v(1.3 * x + .24, .98, -.02), 11 + 12 * lift),
      offset(v(1.45 * x, .82, -.44), 10 + 5 * lift),
      offset(v(x, .74, -.72), 8),
    ]);
    lock(hair, low, t => curve.getPoint(t), 28, p => p.clone().sub(centre), t => {
      const taper = .4 + .6 * sin(t * PI);
      if (hair.cards) return [15 * taper, (7 + 1.6 * sin(i * 2)) * taper];
      return [14 * taper, (9 + 1.7 * sin(i * 2)) * taper];
    });
  }
}

function loose(hair, fit, low, long) {
  const { centre, radii, offset } = fit;
  // Stagger the tips. The front locks curl in at the jaw. Longer lengths
  // sweep behind the shoulders before falling down the back.
  for (const side of [-1, 1]) for (let j = 0; j < (long ? 14 : 13); j++) {
    const i = !long || j < 3 ? j : j === 3 ? 2.5 : j - 1;
    const u = i / 12, phase = i * 2.3 + side;
    const angle = lerp(.89, PI - .05, u), x = side * sin(angle), z = cos(angle);
    const part = lerp(hair.cards ? .855 : .82, -.68, u);
    const root = v(-.08 + (hair.cards ? side * .018 : 0), Math.sqrt(1 - part * part), part);
    const end = v(x, .05, z);
    const flowing = long && i >= 3;
    if (flowing) end.z -= .23 * (1 - u);
    const length = (flowing ? 160 + 113 * smoothstep(u, .22, .58) : 69 - 33 * u) + 7 * sin(phase);
    const curve = [];
    for (let step = 0; step <= 5; step++) {
      const f = step / 5;
      const d = root.clone().lerp(end, f);
      d.y += .10 * sin(PI * f);
      curve.push(offset(d, 9 + 17 * sin(PI * f * .64) + 2 * cos(phase)));
    }
    const width = radii.x + 32, depth = radii.z + 24;
    if (flowing) {
      const across = (1 - smoothstep(u, .22, 1.1)) * side;
      curve.push(v(across * 112, 11, lerp(-50, -134, u)));
      curve.push(v(across * 116, -33, lerp(-82, -145, u)));
      curve.push(v(across * 119, -74, lerp(-123, -155, u)));
      // Allow for the spread of the tips over the shoulder blades.
      curve.push(v(across * 114 + 7 * cos(phase), -length + 60, (hair.cards ? -170 : -160) + 10 * sin(phase)));
      curve.push(v(across * 108, -length, (hair.cards ? -181 : -164) + 12 * cos(phase)));
    } else if (i === 2.5) {
      curve.push(v(side * width, 25, 14));
      curve.push(v(side * (width + 4), -15, -21));
      curve.push(v(side * (width + 10), -52, -82));
    } else {
      curve.push(v(x * width, 15, z * depth));
      curve.push(v(x * (width - 1), -26, z * depth));
      curve.push(v(x * (width - 15), -length, z * (depth - 16)));
    }
    const path = new CatmullRomCurve3(curve);
    lock(hair, low, t => path.getPoint(t), long ? 44 : 34, p => p.clone().sub(centre).setY(Math.max(0, p.y - centre.y)),
      t => {
        if (hair.cards) {
          const fan = .23 + .77 * smoothstep(t, 0, .22);
          const tip = smoothstep(t, long ? .70 : .86, 1);
          return [(i === 0 ? 14 : 16) * fan * (1 - .13 * tip), (7.5 + 1.4 * sin(phase)) * fan * (1 - .38 * tip)];
        }
        const taper = (.30 + .70 * smoothstep(t, 0, .26)) * (1 - smoothstep(t, long ? .75 : .88, 1.05));
        return [(i === 0 ? 13 : 16) * taper, (8 + 1.4 * sin(phase)) * taper];
      }, 18, flowing ? 34 : 18);
  }
}

// Separate ribbons comb the loose edges into the knot or tie.
function gather(hair, { centre, offset }, low, axis) {
  const tie = v(0, axis, -Math.sqrt(1 - axis * axis));
  const reach = hair.cards ? 14 : 10;
  for (let i = -reach; i <= reach; i++) {
    const angle = i * .225;
    const h = hair.cards ? hairlineHeight(angle) + .045 : Math.max(.12, elevation(abs(angle)) + .025);
    const root = v(sin(angle) * Math.sqrt(1 - h * h), h, cos(angle) * Math.sqrt(1 - h * h));
    const curve = [];
    for (let j = 0; j <= 10; j++) {
      const t = j / 10;
      const d = root.clone().lerp(tie, t);
      d.y += (.38 - .012 * abs(i)) * sin(PI * t) * (hair.cards ? smoothstep(cos(angle), -.55, .28) : 1);
      d.x += (.12 * sin(angle) + .04 * cos(angle)) * sin(PI * t);
      d.normalize();
      const clearance = hair.cards ? 5.3 + smoothstep(-d.y, .03, .42) * 4 : 4.3;
      curve.push(offset(d, clearance + smoothstep(t, 0, .22) * (1.7 + 4 * d.y) + (4 + 1.5 * sin(i * 3.6)) * sin(PI * t)));
    }
    const path = new CatmullRomCurve3(curve);
    lock(hair, low, t => path.getPoint(t), 28, p => p.clone().sub(centre),
      t => [1 + (4 + 6 * smoothstep(t, 0, .15)) * (1 - t ** 3), 1.5 + 3.5 * sin(PI * t)], 12);
  }
}

function updo(hair, fit, low) {
  const knot = fit.offset(v(0, .73, -.68), hair.cards ? 48 : 41);
  for (let i = 0; i < 11; i++) {
    const path = t => {
      const a = tau * i / 11 + 2.6 * t, r = 6 + 34 * sin(PI * t);
      const h = 66 * (t - .5);
      return knot.clone().add(v(r * cos(a), .68 * r * sin(a) + .73 * h, .73 * r * sin(a) - .68 * h));
    };
    lock(hair, low, path, 34, p => p.clone().sub(knot), t => [14 * sin(PI * t) + 5, 9]);
  }
}

function tail(hair, fit, low, braid) {
  const anchor = fit.offset(braid ? v(0, -.12, -1) : v(0, .32, -.95), 7);
  const n = braid ? 3 : 9;
  for (let i = 0; i < n; i++) {
    const phase = i * tau / n;
    const path = t => {
      const a = phase + 21 * t;
      const spread = 4 + 19 * sin(PI * t) + (hair.cards ? 13 * smoothstep(t, .56, 1) : 0);
      const x = braid ? 14 * sin(a) * (1 - smoothstep(t, .80, .99)) : spread * sin(phase + 2.4 * t);
      const y = braid ? -269 * t : -(231 + 24 * cos(phase)) * t ** 1.65;
      const z = braid ? 7 * sin(2 * a) * (1 - smoothstep(t, .80, .99)) : spread * cos(phase + 2.4 * t);
      const root = hair.cards ? .12 + .88 * smoothstep(t, 0, .055) : 1;
      const fall = (braid ? 83 : 103) * (1 - (1 - t) ** (braid ? 6 : 3.4));
      return anchor.clone().add(v(x + 13 * sin(5 * t), y, root * z - fall));
    };
    lock(hair, low, path, braid ? 116 : 40, () => v(0, 0, 1),
      t => {
        const r = (braid ? 10 : 14) * (1 - (hair.cards ? .49 : 1) * smoothstep(t, .81, 1.08));
        const gathered = hair.cards ? r * (.22 + .78 * smoothstep(t, 0, .055)) : r;
        return [gathered, gathered];
      }, 18, braid ? 10 : 25);
  }
  if (hair.cards) {
    // Loop a small darker hair wrap around the tie.
    const n = low ? 10 : 28;
    const axis = braid ? v(0, -1, 0) : v(0, -.34, -.94);
    const centre = anchor.clone().add(braid ? v(-13, -253, -83) : v(1.7, -2, -23));
    const across = v(1, 0, 0), up = across.clone().cross(axis);
    const radius = braid ? 11 : 22;
    for (let j = 0; j <= 10; j++) {
      const t = j / 10, edge = j === 0 || j === 10;
      const r = radius * (.87 + .13 * smoothstep(sin(t * PI), 0, .6)) + .5 * cos(6 * PI * t);
      hair.row(edge ? 1 : n, angle => {
        const p = centre.clone().addScaledVector(axis, (t - .5) * 11);
        return edge ? p : p.addScaledVector(across, r * sin(angle)).addScaledVector(up, r * cos(angle));
      }, j === 0, a => .25 + .08 * cos(13 * a + j));
    }
  }
}

function style(id) {
  return {
    families: ['female', 'male'],
    install({ figure, options, addMesh, own }) {
      const fit = scalp(figure);
      const color = options.color ?? '#4d3025', studio = figure.quality === 'studio';
      const detailed = (figure.detail?.hair ?? (figure.quality === 'low' ? 'solid' : 'cards')) === 'cards';
      const material = own(new MeshStandardMaterial({ name: 'Hair_' + id, color, vertexColors: true, roughness: .86 }));
      const strands = detailed && strandMaterial(id, color, studio, own, figure.meta.appearance?.hairSample);
      for (const lod of [0, 1]) {
        const low = lod === 1;
        const create = () => surface(detailed ? strandCards(studio, low) : null);
        const crown = create(), lengths = create();
        cap(crown, fit, id, low);
        if (id in ties) gather(crown, fit, low, ties[id]);
        if (id === 'short') crop(crown, fit, low);
        if (id === 'bun') updo(crown, fit, low);
        if (id === 'bob' || id === 'long') loose(id === 'bob' ? crown : lengths, fit, low, id === 'long');
        if (id === 'braid' || id === 'ponytail') tail(lengths, fit, low, id === 'braid');
        function mount(part, skin, mat = material) {
          const g = own(geometry(part, figure, fit.origin, skin));
          const mesh = skin ? new SkinnedMesh(g, mat) : new Mesh(g, mat);
          mesh.name = 'LOD' + lod + '_hair_' + id + (skin ? '_lengths' : '') + (part.uv ? '_cards' : '');
          mesh.castShadow = mesh.receiveShadow = true;
          mesh.frustumCulled = false;
          mesh.userData.contact = false;
          addMesh(mesh, skin ? { lod } : { socket: 'head', lod });
          if (part.cards) mount(part.cards, skin, strands);
        }
        mount(crown, false);
        if (['long', 'braid', 'ponytail'].includes(id)) mount(lengths, true);
      }
    },
  };
}

export const hair = Object.fromEntries(['short', 'bob', 'ponytail', 'braid', 'bun', 'long'].map(id => [id, style(id)]));
