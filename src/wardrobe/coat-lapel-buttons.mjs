import { Color, MathUtils, Ray, Vector3 } from 'three';
import { worldPoint } from '../math.mjs';
import { stayed } from '../shared/stays.mjs';
import { overlapSide, shade } from './coat-details.mjs';

const { cos, sin, PI } = Math;
const { lerp } = MathUtils;
const horn = new Color('#503529'), pearl = new Color('#eee8da');

// Local offsets run across the fabric, up it and out of it.
// Purl on both sides of the slit turns the corner around the keyhole.
export function buttonhole({ grid, level, simple }, at, dye, length, width = .004, worked = false) {
  const rows = worked || (!level && !simple) ? 24 : 10;
  const roll = [0, .32, .42, .16, .08, .16, .42, .32, 0];
  const shadeAt = [.62, 1.21, 1.04, .32, .14, .32, 1.04, 1.21, .62];
  grid(rows, 8, (u, v) => {
    const eye = Math.exp(-(((u - .91) / .086) ** 2));
    const taper = .3 + .7 * Math.min(1, u * 18, (1 - u) * 12);
    const x = length * (u - .5);
    // Keep the bound edges clear of the wound thread on both cuts.
    const shank = worked ? .0022 * Math.sign(v - .5) * (1 - MathUtils.smoothstep(Math.abs(x), .004, .010)) : 0;
    return at(x, shank + width * (v - .5) * taper * (1 + .48 * eye), .00045 + width * roll[8 * v]);
  }, (u, v) => shade(dye, !u || u === 1 ? .86 : shadeAt[8 * v] * (1 + .1 * cos(PI * rows * u))),
  worked ? { skip: (i, j) => i > 1 && i < rows && (j === 4 || j === 5) } : undefined);
}

// A turned rim, recessed centre and thread through the four eyes. Use
// the local tangent plane so even a steep placket carries a round button.
export const sewButton = (ctx, ...given) => stayed(ctx.grid, 0, () => turnButton(ctx, ...given));
function turnButton({ grid, level, simple, vertexCount }, at, radius, kind = 'horn', phase = 0) {
  const shell = kind === 'pearl', base = shell ? pearl : horn;
  const fine = !level && !simple;
  const right = at(radius, 0, 0).sub(at(-radius, 0, 0)).normalize();
  const up = at(0, radius, 0).sub(at(0, -radius, 0)).normalize();
  const normal = right.clone().cross(up).normalize();
  if (normal.dot(at(0, 0, .002).sub(at(0, 0, 0))) < 0) normal.negate();
  up.projectOnPlane(right).normalize();
  const centre = at(0, 0, 0).addScaledVector(normal, .00055 + radius * .21);
  const point = (x, y, z) => centre.clone().addScaledVector(right, radius * x)
    .addScaledVector(up, radius * y).addScaledVector(normal, radius * z);
  if (!shell) {
    // Leave room under the button for the thickness of the overlap.
    // Wound thread forms the shank between its underside and the cloth.
    grid(fine ? 10 : 6, 3, (u, v) => {
      const r = .21 + .07 * (v - .5) ** 2, a = 2 * PI * u;
      return point(r * cos(a), r * sin(a), lerp(kind === 'cuff' ? -.36 : -.87, -.17, v));
    }, (_, v) => shade(horn, .56 + .18 * sin(PI * v)));
  }
  const disc = vertexCount?.();
  const profile = [
    [.002, -.20, .42], [.75, -.20, .5], [.94, -.16, .83], [1, -.08, .88],
    [1, .105, 1], [.96, .18, 1.16], [.83, .20, 1.3], [.74, .17, .86],
    [.69, .09, .66], [.56, .052, .85], [.002, .052, .96],
  ];
  const size = fine ? radius > .008 ? 32 : 20 : 12;
  const row = v => profile[Math.round(v * (profile.length - 1))];
  grid(size, profile.length - 1, (u, v) => {
    const [r, h] = row(v), a = u * 2 * PI;
    return point(r * cos(a), r * sin(a), h);
  }, (u, v) => {
    const [r, , light] = row(v), a = u * 2 * PI + phase;
    const vein = sin(5 * r * cos(a) + 2.4 * r * sin(a * 2)) + .52 * sin(13 * r * cos(a + .13));
    return shade(base, light * (1 + (shell ? .036 : .28) * vein));
  }, { metalness: shell ? .15 : .09 });
  if (!fine) return disc;
  const thread = shell ? new Color('#c1b399') : new Color('#86634b');
  const turn = (x, y, z) => point(x * cos(phase) - y * sin(phase), y * cos(phase) + x * sin(phase), z);
  for (const x of [-.23, .23]) {
    for (const y of [-.23, .23]) {
      grid(8, 2, (u, v) => {
        const r = [.004, .115, .16][2 * v];
        return turn(x + r * cos(2 * PI * u), y + r * sin(2 * PI * u), v === .5 ? .115 : .063);
      }, (_, v) => shade(base, v === 1 ? .84 : .055));
    }
    grid(4, 6, (u, v) => turn(x + .087 * (u - .5), .46 * (v - .5),
      .046 + (.049 + .056 * sin(PI * u)) * sin(PI * v) ** .42), u => shade(thread, .68 + .43 * sin(PI * u)));
  }
  return disc;
}

// Stamped brass shank button. A raised cord around the rim protects the
// anchor relief, with a darker patina in the recessed field.
// On a coat worn open the hole stays with one front and the button with the other.
export function navalButton(ctx, face, x, y, brass) {
  const { grid, band, level, simple, main } = ctx;
  const hand = overlapSide(ctx), parted = ctx.open === 1;
  if (x * hand < 0) ctx.on(parted && hand, () => {
    buttonhole(ctx, (a, b, h) => face((parted ? 0 : x) + hand * (.010 - a), y + b, .0028 + h * .62), main, .027, .003);
  });
  ctx.on(parted && Math.sign(x), () => stayed(grid, 0, () => stamped({ grid, band, level, simple }, face, x, y, brass, hand)));
}

function stamped({ grid, band, level, simple }, face, x, y, brass, hand) {
  const centre = face(x, y, x * hand < 0 ? .0065 : .004);
  const right = face(x + .01, y, 0).sub(face(x - .01, y, 0)).normalize();
  const up = face(x, y + .01, 0).sub(face(x, y - .01, 0)).projectOnPlane(right).normalize();
  const normal = right.clone().cross(up), detail = { metalness: .81 };
  const p = (a, b, h) => centre.clone().addScaledVector(right, .001 * a)
    .addScaledVector(up, .001 * b).addScaledVector(normal, .001 * h);
  const rim = [[.01, -4], [4, -4], [5, -2.6], [11, -2.2], [12, -1.3],
    [12, .5], [11.4, 1.8], [10.6, 2.2], [9.5, 1.25], [7, 1.67], [.01, 2]];
  grid(level ? 16 : 36, 10, (u, v) => {
    const [r, h] = rim[Math.round(10 * v)];
    return p(r * cos(2 * PI * u), r * sin(2 * PI * u), h);
  }, (_, v) => shade(brass, v < .5 ? .58 : v === .7 ? 1.28 : v >= .8 ? .79 : 1), detail);
  if (level || simple) return;
  const line = path => band(path.map(([a, b]) => p(a, b, 2.25)), .0007, brass, detail);
  line([[0, -6.5], [0, 3.5]]);
  line([[-3.4, 1.7], [3.4, 1.7]]);
  line([[-6.3, -2], [-5.1, -4.1], [0, -6.5], [5.1, -4.1], [6.3, -2]]);
  line(Array.from({ length: 11 }, (_, i) => [1.65 * cos(PI * i / 5), 5 + 1.65 * sin(PI * i / 5)]));
}

// Trace the cut sleeve in a cylindrical frame. A screen-space projection
// would land on the wrong side of the forearm when the wrist turns.
export function cuff({ geometry, figure }, sign, reach) {
  const side = sign > 0 ? 'l' : 'r';
  const elbow = worldPoint(figure.bones['lowerarm_' + side]);
  const hand = worldPoint(figure.bones['hand_' + side]);
  const rim = elbow.clone().lerp(hand, reach);
  const along = hand.sub(elbow).normalize();
  const out = new Vector3(sign, 0, 0).projectOnPlane(along).normalize();
  const front = along.clone().cross(out).multiplyScalar(sign);
  const { position } = geometry.attributes, index = geometry.index.array;
  const nearby = new Map(), p = new Vector3(), bins = new Map();
  const bin = d => Math.floor(d / .009);
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    if (p.distanceToSquared(rim) < .155 ** 2) nearby.set(i, p.clone());
  }
  // Only test triangles that cross this station along the sleeve.
  const station = v => bin(p.subVectors(rim, v).dot(along));
  for (let i = 0; i < index.length; i += 3) {
    const a = nearby.get(index[i]), b = nearby.get(index[i + 1]), c = nearby.get(index[i + 2]);
    if (!a || !b || !c) continue;
    const cells = [station(a), station(b), station(c)];
    for (let k = Math.min(...cells); k <= Math.max(...cells); k++) {
      if (!bins.has(k)) bins.set(k, []);
      bins.get(k).push([a, b, c]);
    }
  }
  const ray = new Ray();
  return (angle, distance, lift = 0) => {
    const d = Math.max(.004, distance);
    ray.origin.copy(rim).addScaledVector(along, -d);
    ray.direction.copy(out).multiplyScalar(cos(angle)).addScaledVector(front, sin(angle));
    let radius = Infinity;
    for (const [a, b, c] of bins.get(bin(d)) ?? []) {
      if (ray.intersectTriangle(a, b, c, false, p)) radius = Math.min(radius, p.distanceTo(ray.origin));
    }
    if (!Number.isFinite(radius)) radius = .045;
    return rim.clone().addScaledVector(along, -distance).addScaledVector(ray.direction, radius + lift);
  };
}

export function sleeveVent(ctx, at) {
  const { grid, main } = ctx;
  grid(5, 14, (u, v) => at(.44 + u * .15, lerp(.003, .099, v), .00065 + .00075 * sin(PI * u)),
    u => shade(main, u === 0 ? .39 : u < .5 ? 1.13 : .93));
  for (let i = 0; i < 4; i++) {
    const along = .021 + i * .0147;
    // A close-sewn cuff button sits flush on a single layer. The wound
    // shank used on the chest would leave daylight beneath this rim.
    const surface = (x, y, h) => at(.73 + x / .05, along + y, h);
    buttonhole(ctx, (x, y, h) => surface(x + .001, y, .00017 + .65 * h), main, .0155, .002);
    sewButton(ctx, (x, y, h) => surface(x, y, h - .0005), .0067, 'cuff', .32 * i + .21);
  }
}
