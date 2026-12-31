import { Box3, BufferGeometry, Color, Float32BufferAttribute, MathUtils, MeshPhysicalMaterial, Triangle, Vector2, Vector3 } from 'three';
import { edit } from '../shared/shader-edit.mjs';

const { lerp, smoothstep, clamp } = MathUtils;
const { PI, sin, cos, sqrt, abs, min, max } = Math;

export function randomSource(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}

// A lash is a twentieth of a millimetre thick. Once that is less than a pixel,
// draw it a pixel wide and let the skin show through in proportion, so that
// the row keeps its weight at a distance instead of breaking up. A faint hair
// must not hide the hair behind it, so none of them writes depth.
const drawing = new Vector2();
export function hairMaterial(name, color) {
  const material = new MeshPhysicalMaterial({ name, color, roughness: .5, vertexColors: true, specularIntensity: .25, transparent: true, depthWrite: false });
  const height = material.userData.viewport = { value: 1080 };
  material.onBeforeCompile = shader => {
    shader.uniforms.viewportHeight = height;
    shader.vertexShader = 'attribute float strand; uniform float viewportHeight; varying float vCover;\n' + edit('lashes', shader.vertexShader)
      .replace('#include <project_vertex>', `
        vec4 strandView = modelViewMatrix * vec4( transformed, 1.0 );
        float pixel = ( isPerspectiveMatrix( projectionMatrix ) ? - strandView.z : 1.0 ) / ( projectionMatrix[ 1 ][ 1 ] * viewportHeight );
        float wide = max( strand, 1.1 * pixel / length( modelViewMatrix[ 0 ].xyz ) );
        vCover = strand / wide;
        transformed += objectNormal * ( wide - strand );
        #include <project_vertex>`);
    shader.fragmentShader = 'varying float vCover;\n' + edit('lashes', shader.fragmentShader)
      .replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.a *= vCover;');
  };
  material.customProgramCacheKey = () => 'human-strand';
  return material;
}
export function matchViewport(mesh) {
  mesh.renderOrder = -1;
  mesh.onBeforeRender = renderer => {
    const target = renderer.getRenderTarget();
    mesh.material.userData.viewport.value = target ? target.height : renderer.getDrawingBufferSize(drawing).y;
  };
}

// Hairs that have lost their pigment. `share` of the strands turn white, the
// others keep the colour of the material. `seed` keeps the other hairs in place.
// `share` can also be a function of the strand.
export const WHITE = new Color(0xe9e4da);
const plain = [1, 1, 1];
export function whiten(strands, tint, share, seed) {
  const own = typeof share === 'function';
  if (!own && !(share > 0)) return strands;
  const random = randomSource(seed), ratio = [WHITE.r / max(tint.r, .002), WHITE.g / max(tint.g, .002), WHITE.b / max(tint.b, .002)];
  for (const strand of strands) if (random() < (own ? share(strand) : share)) {
    // The shades of dark hairs are wider apart than those of white ones.
    const level = (.55 + .3 * random()) / (strand.tone ?? 1);
    strand.shade = ratio.map(c => c * level);
  }
  return strands;
}

// Sweep short sections along each path. Transport the previous frame to
// avoid a sudden twist where the hair curls over. All strands of a kind
// share one draw, including both sides of the face.
export function sweep(add, material, paths, steps, sides) {
  const count = paths.length * (steps + 1) * sides;
  const geometry = new BufferGeometry(), index = [];
  const position = new Float32BufferAttribute(new Float32Array(count * 3), 3);
  const normal = new Float32BufferAttribute(new Float32Array(count * 3), 3);
  const color = new Float32BufferAttribute(new Float32Array(count * 3), 3);
  const ring = Float64Array.from({ length: 2 * sides }, (_, j) => (j % 2 ? sin : cos)(2 * PI * (j >> 1) / sides));
  let id = 0;
  for (const path of paths) for (let k = 0; k <= steps; k++) {
    const tone = (path.tone ?? 1) * (path.tone ? .78 + .48 * k / steps : 1);
    const [red, green, blue] = path.shade ?? plain;
    for (let j = 0; j < sides; j++) {
      const a = id + j, b = id + (j + 1) % sides;
      color.setXYZ(a, tone * red, tone * green, tone * blue);
      if (k) index.push(a - sides, b - sides, a, b - sides, b, a);
    }
    id += sides;
  }
  geometry.setIndex(index);
  geometry.userData.strands = { steps, sides };
  geometry.setAttribute('position', position);
  geometry.setAttribute('normal', normal);
  geometry.setAttribute('color', color);
  const strand = new Float32BufferAttribute(new Float32Array(count), 1);
  paths.forEach((path, i) => {
    for (let k = 0; k <= steps; k++) for (let j = 0; j < sides; j++) strand.setX((i * (steps + 1) + k) * sides + j, path.radius(k / steps));
  });
  geometry.setAttribute('strand', strand);
  matchViewport(add(geometry, material, 'head'));
  // Place each path on the curve through its three knots. Whoever moves a knot
  // marks its strand as stale.
  const stride = (steps + 1) * sides, p = position.array, q = normal.array, line = new Float64Array(3 * steps + 3);
  for (const path of paths) for (const knot of path.knots) knot.strand = path;
  const blend = Float64Array.from(Array.from({ length: steps + 1 }, (_, k) => [(1 - k / steps) ** 2, 2 * k / steps * (1 - k / steps), (k / steps) ** 2]).flat());
  return () => {
    for (let i = 0; i < paths.length; i++) {
      // Most hairs keep still while the lids or the mouth move.
      if (!paths[i].stale) continue;
      paths[i].stale = false;
      const { knots } = paths[i], a = knots[0], b = knots[1], c = knots[2];
      for (let k = 0; k <= steps; k++) {
        const u = blend[3 * k], v = blend[3 * k + 1], w = blend[3 * k + 2];
        line[3 * k] = u * a.x + v * b.x + w * c.x;
        line[3 * k + 1] = u * a.y + v * b.y + w * c.y;
        line[3 * k + 2] = u * a.z + v * b.z + w * c.z;
      }
      let x = 0, y = 0, z = 0;
      for (let k = 0, to = 3 * i * stride; k <= steps; k++) {
        const from = 3 * max(0, k - 1), next = 3 * min(steps, k + 1);
        let tx = line[next] - line[from], ty = line[next + 1] - line[from + 1], tz = line[next + 2] - line[from + 2], d = 1 / (sqrt(tx * tx + ty * ty + tz * tz) || 1);
        tx *= d; ty *= d; tz *= d;
        if (!k) {
          y = abs(ty) < .85 ? 1 : 0;
          z = 1 - y;
        }
        let sx = ty * z - tz * y, sy = tz * x - tx * z, sz = tx * y - ty * x;
        d = 1 / (sqrt(sx * sx + sy * sy + sz * sz) || 1);
        sx *= d; sy *= d; sz *= d;
        x = sy * tz - sz * ty;
        y = sz * tx - sx * tz;
        z = sx * ty - sy * tx;
        const r = strand.array[i * stride + k * sides];
        for (let j = 0; j < sides; j++, to += 3) {
          const m = ring[2 * j], n = ring[2 * j + 1], nx = m * x + n * sx, ny = m * y + n * sy, nz = m * z + n * sz;
          q[to] = nx;
          q[to + 1] = ny;
          q[to + 2] = nz;
          p[to] = line[3 * k] + r * nx;
          p[to + 1] = line[3 * k + 1] + r * ny;
          p[to + 2] = line[3 * k + 2] + r * nz;
        }
      }
    }
    position.needsUpdate = normal.needsUpdate = true;
    geometry.boundingBox = geometry.boundingSphere = null;
  };
}

function tapered(root, tone) {
  return { tone, radius: t => root * (1 - .96 * t ** 1.65) };
}

// One row of lashes on a lid. Their roots stand close together all along the
// margin, and the tears draw the tips into tufts: wide ones and narrow ones,
// some long, some straight, with a gap between one tip and the next. Lashes
// are longest over the outer third and fan out towards the temple. Each is
// kept in the frame of its root, so a pose only turns it with the lid.
export const LID = .028;                   // length of a margin, near enough to space the roots
// Wet lashes stick together in fine points of two to five, with single ones left dry between them.
// They fan out over the round eye, so to meet they lean in by `drawn` times the way their roots are apart.
function gather(strands) {
  const random = randomSource(2203), root = ({ at, spread }) => at * LID + spread;
  for (let i = 0; i < strands.length;) {
    let size = random() < .3 ? 1 : 2 + Math.floor(4 * random() ** .9);
    while (strands[i + size - 1]?.row !== strands[i].row) size--;
    const group = strands.slice(i, i + size), mean = read => group.reduce((sum, lash) => sum + read(lash), 0) / size;
    const form = Object.fromEntries(['length', 'start', 'bend', 'lean'].map(name => [name, mean(lash => lash.form[name])])), drawn = (strands[i].row % 2 ? 1.75 : 2.3) * (.78 + .3 * random());
    form.lean += .24 * (random() - .5);
    if (size > 1) for (const lash of group) lash.clump = { ...form, length: lerp(form.length, lash.form.length, .45), aside: drawn * (mean(root) - root(lash)) };
    i += size;
  }
}
function soak({ form, clump }, t, p, wet) {
  const start = lerp(form.start, clump.start, .8 * wet), bend = lerp(form.bend, clump.bend, .8 * wet), length = lerp(form.length, clump.length, wet), a = start + bend * t;
  const dry = form.length * (form.lean * t * (1.25 - .25 * t) - form.pull * t * (1.7 - .7 * t));
  // They leave the lid side by side and meet in the upper half.
  const side = lerp(dry, clump.lean * length * t * (1.25 - .25 * t) + clump.aside * smoothstep(t, 0, .85), wet);
  return p.set(side, length * (cos(start) - cos(a)) / bend, length * (1 - .18 * form.lean * form.lean) * (sin(a) - sin(start)) / bend);
}
// `fine` makes all of them shorter and thinner.
export function lashes(upper, random, density, fine = 1) {
  const strands = [], count = Math.round((upper ? 134 : 50) * density), from = upper ? .11 : .17, step = (.98 - from) / count;
  for (let i = 0; i < count;) {
    const members = min(count - i, upper ? 2 + Math.floor(7 * random() ** 1.3) : 1 + Math.floor(4 * random() ** 1.4)), at = from + step * (i + .5 * members);
    const envelope = (.42 + .58 * smoothstep(at, .05, .6)) * (1 - .25 * smoothstep(at, .84, 1));
    const reach = fine * (upper ? .0092 : .0052) * envelope * (.76 + .30 * random());
    const fan = lerp(-.34, .86, smoothstep(at, 0, 1.05)) + .34 * (random() - .5), lift = .26 * (random() - .5);
    const curl = upper ? 1.02 + .62 * random() : -.45 - .65 * random(), draw = .55 + .5 * random();
    for (let k = 0; k < members; k++, i++) {
      const spread = (k + .5 - .5 * members + .7 * (random() - .5)) * step * LID;
      // Every row has some that are still growing.
      const length = reach * (1 - .24 * random() ** 1.5) * (random() < .14 ? .45 + .3 * random() : 1);
      const pull = draw * (.75 + .5 * random()) * spread / length, tilt = lift + .14 * (random() - .5);
      const lean = fan + (random() < .1 ? .8 : .16) * (random() - .5), bend = curl * (.82 + .36 * random());
      strands.push({
        // Share of the way along the lid, set by the caller from `spread` metres.
        // The roots scatter over the edge, but none stands clear of the skin.
        at, spread, depth: (random() - .5) * .00016,
        tone: .6 + .75 * random(), root: fine * (upper ? .000052 : .000031) * (.75 + .45 * random()),
        form: { start: (upper ? -.34 : .10) + tilt, bend, lean, pull, length },
        path(t, p, wet = 0) {
          if (wet && this.clump) return soak(this, t, p, wet);
          // Closed form of a curve whose rise turns steadily from root to tip.
          // It sets out sideways first and turns up later, which bends it as
          // seen from the front too.
          const start = (upper ? -.34 : .10) + tilt, a = start + bend * t;
          const forwards = (sin(a) - sin(start)) / bend, rise = (cos(start) - cos(a)) / bend;
          const side = lean * t * (1.25 - .25 * t) - pull * t * (1.7 - .7 * t);
          return p.set(length * side, length * rise, length * forwards * (1 - .18 * lean * lean));
        },
      });
    }
  }
  return strands;
}

// All lashes in one draw. `frames` returns the place and the axes of a root:
// along the lid towards the temple, up, and out of the eye, then how much of its size a lash has.
export function plant(add, material, strands, steps, sides, frame) {
  const stride = (steps + 1) * sides, count = strands.length * stride, index = [];
  const geometry = new BufferGeometry(), make = size => new Float32BufferAttribute(new Float32Array(count * size), size);
  const position = make(3), normal = make(3), color = make(3), strand = make(1);
  const restPosition = new Float32Array(3 * count), restNormal = new Float32Array(3 * count);
  const points = Array.from({ length: steps + 1 }, () => new Vector3()), tangent = new Vector3(), x = new Vector3(), y = new Vector3();
  strands.forEach(({ sign }, i) => {
    const first = i * stride;
    for (let k = 1; k <= steps; k++) for (let j = 0; j < sides; j++) {
      const id = first + k * sides + j, next = first + k * sides + (j + 1) % sides;
      if (sign > 0) index.push(id - sides, next - sides, id, next - sides, next, id);
      else index.push(id - sides, id, next - sides, next - sides, id, next);
    }
  });
  // Shape every lash in the frame of its root. A `coat` makes them `long` and `thick`,
  // factors that a lash and the share of its length can change, and gives them a colour.
  // Tears draw them together as far as they are `soaked`.
  let coated, soaked = 0, gathered = false;
  function build() {
    const [r0, g0, b0] = material.color.toArray().map(c => max(c, .002));
    strands.forEach((lash, i) => {
      const { shade: [red, green, blue] = plain } = lash, first = i * stride, long = coated?.long(lash, i) ?? 1;
      for (let k = 0; k <= steps; k++) {
        lash.path(k / steps, points[k], soaked);
        if (coated) points[k].multiplyScalar(long);
      }
      for (let k = 0; k <= steps; k++) {
        tangent.subVectors(points[Math.min(k + 1, steps)], points[Math.max(0, k - 1)]).normalize();
        x.set(1, 0, 0).addScaledVector(tangent, -tangent.x).normalize();
        y.crossVectors(tangent, x);
        const t = k / steps, r = lash.root * (1 - .9 * t ** 1.7) * (coated?.thick(lash, i, t) ?? 1), tone = lash.tone * (.8 + .5 * t);
        for (let j = 0; j < sides; j++) {
          const b = 2 * PI * j / sides, id = first + k * sides + j;
          for (const [m, axis] of ['x', 'y', 'z'].entries()) {
            const n = x[axis] * cos(b) + y[axis] * sin(b);
            restNormal[3 * id + m] = n;
            restPosition[3 * id + m] = points[k][axis] + r * (1 + .15 * soaked) * n;
          }
          color.setXYZ(id, tone * red, tone * green, tone * blue);
          if (coated) color.setXYZ(id, ...[[red, r0], [green, g0], [blue, b0]].map(([own, base], c) => lerp(tone * own, coated.color[c] / base, coated.cover)));
          strand.setX(id, r);
        }
      }
    });
    color.needsUpdate = strand.needsUpdate = true;
  }
  build();
  geometry.setIndex(index);
  for (const [name, attribute] of Object.entries({ position, normal, color, strand })) geometry.setAttribute(name, attribute);
  const mesh = add(geometry, material, 'head');
  matchViewport(mesh);
  const axes = new Float64Array(13).fill(1), p = position.array, q = normal.array;
  // `moved` tells which eyes have new lids.
  return { mesh, trace(moved, wet = 0) {
    // Dry lashes never need to know which of them would stick together.
    if (wet && !gathered) gather(strands), gathered = true;
    if (wet !== soaked) {
      soaked = wet;
      build();
    }
    for (let i = 0; i < strands.length; i++) {
      if (!moved[strands[i].e]) continue;
      frame(strands[i], axes);
      const x = axes[0], y = axes[1], z = axes[2], ax = axes[3], ay = axes[4], az = axes[5], ux = axes[6], uy = axes[7], uz = axes[8], ox = axes[9], oy = axes[10], oz = axes[11], size = axes[12];
      for (let k = 3 * i * stride, end = k + 3 * stride; k < end; k += 3) {
        const px = size * restPosition[k], py = size * restPosition[k + 1], pz = size * restPosition[k + 2], nx = restNormal[k], ny = restNormal[k + 1], nz = restNormal[k + 2];
        p[k] = x + px * ax + py * ux + pz * ox;
        p[k + 1] = y + px * ay + py * uy + pz * oy;
        p[k + 2] = z + px * az + py * uz + pz * oz;
        q[k] = nx * ax + ny * ux + nz * ox;
        q[k + 1] = nx * ay + ny * uy + nz * oy;
        q[k + 2] = nx * az + ny * uz + nz * oz;
      }
    }
    position.needsUpdate = normal.needsUpdate = true;
    geometry.boundingBox = geometry.boundingSphere = null;
  }, coat(given) {
    coated = given;
    build();
  } };
}

// The brow card stands off the skin to avoid z-fighting. Project just the
// roots back to the face, then let the card guide the arch and the tips.
export function rootOnSkin(card, body, anchor) {
  const { index, attributes: { position } } = body.geometry;
  const patch = new Box3().setFromBufferAttribute(card.geometry.attributes.position).expandByScalar(.008);
  const point = new Vector3(), closest = new Vector3(), share = new Vector3(), faces = [];
  for (let k = 0; k < index.count; k += 3) {
    if (!patch.containsPoint(point.fromBufferAttribute(position, index.getX(k)))) continue;
    const ids = [index.getX(k), index.getX(k + 1), index.getX(k + 2)];
    const face = new Triangle(...ids.map(i => new Vector3().fromBufferAttribute(position, i)));
    if (face.getArea() > 1e-12) faces.push({ ids, face });
  }
  return (p, lift = -.00004) => {
    let best, distance = Infinity;
    for (const candidate of faces) {
      if (candidate.face.a.distanceToSquared(p) > .015 ** 2) continue;
      const d = candidate.face.closestPointToPoint(p, closest).distanceToSquared(p);
      if (d >= distance) continue;
      distance = d;
      best = candidate;
      point.copy(closest);
    }
    if (!best) return;
    best.face.getBarycoord(point, share);
    return anchor(best.ids.map((id, i) => [id, share.getComponent(i)]), best.face.getNormal(new Vector3()).multiplyScalar(lift));
  };
}

// Where hair grows on the fitted card, as shares of its height: the lower and
// the upper edge of the brow at even steps from its head to its tail.
const PATCH = {
  female: [[.22, .14, .15, .17, .22, .28, .30], [.62, .80, .85, .86, .84, .80, .72]],
  male: [[.30, .13, .11, .09, .17, .28, .32], [.62, .78, .68, .78, .70, .60, .50]],
};
const along = (row, u) => {
  const t = clamp(u, 0, 1) * (row.length - 1), i = min(row.length - 2, Math.floor(t));
  return lerp(row[i], row[i + 1], t - i);
};

// Interpolate on the fitted brow surface in the direction of growth.
// The chart is built from the card itself, independent of atlas layout. A
// height below 0 or above 1 lies on the skin beyond the edge of the card.
function browChart(mesh, sign, anchor, root) {
  const { index, attributes: { position, normal } } = mesh.geometry;
  const edges = [], xs = [], v = new Vector3();
  for (let k = 0; k < index.count; k += 3) for (let j = 0; j < 3; j++) {
    const i = index.getX(k + j), b = index.getX(k + (j + 1) % 3);
    const x = sign * position.getX(i), end = sign * position.getX(b);
    if (x > 0 && end > 0 && x !== end) {
      xs.push(x);
      edges.push({ i, b, x, end });
    }
  }
  const start = Math.min(...xs), end = Math.max(...xs);
  function column(u) {
    const x = lerp(start, end, u), hits = [];
    for (const e of edges) {
      const t = (x - e.x) / (e.end - e.x);
      if (t >= 0 && t <= 1) hits.push({ ...e, t, y: lerp(position.getY(e.i), position.getY(e.b), t) });
    }
    return hits.sort((a, b) => a.y - b.y);
  }
  return {
    width: end - start,
    tall: Array.from({ length: 33 }, (_, i) => {
      const hits = column(clamp(i / 32, .01, .99));
      return hits.at(-1).y - hits[0].y;
    }),
    sample(u, height, lift) {
      const hits = column(u), goal = lerp(hits[0].y, hits.at(-1).y, height), y = clamp(goal, hits[0].y, hits.at(-1).y), beyond = goal - y;
      const j = hits.findIndex(hit => hit.y >= y), a = hits[j - 1] ?? hits[0], b = hits[j];
      const t = b.y === a.y ? 0 : (y - a.y) / (b.y - a.y);
      const weights = [[a.i, (1 - a.t) * (1 - t)], [a.b, a.t * (1 - t)], [b.i, (1 - b.t) * t], [b.b, b.t * t]];
      const result = new Vector3();
      if (abs(beyond) > 1e-9) {
        for (const [i, weight] of weights) result.addScaledVector(v.fromBufferAttribute(position, i), weight);
        result.y += beyond;
        return root(result, lift || undefined) ?? anchor(weights);
      }
      for (const [i, weight] of weights) result.addScaledVector(v.fromBufferAttribute(lift ? normal : position, i), weight);
      return lift ? anchor(weights, result.setLength(lift)) : root(result) ?? anchor(weights);
    },
  };
}

// The hairs of one brow. At its head they stand up, further out the lower ones
// sweep up and the upper ones down until they meet, and the tail thins out hair
// by hair. `sweep` brushes them up, or flat along the arch below 0. `strays` is
// a source for the few that grow outside it: then only those are returned.
export function* brows(mesh, family, sign, anchor, root, random, usual, density, { sweep = 0, strays } = {}) {
  // Where fewer hairs are drawn they are thicker, so that the brow keeps its
  // weight. `density` makes it fuller or thinner than usual.
  const count = Math.round(usual * density);
  const { sample, width, tall } = browChart(mesh, sign, anchor, root), thick = sqrt(420 / usual), [low, high] = family === 'male' ? PATCH.male : PATCH.female;
  // Hair is as dense all over, but for a loose head and a sparse tail.
  const share = u => (.3 + .7 * smoothstep(u, .01, .16)) * (1 - .72 * smoothstep(u, .6, .95)) * (along(high, u) - along(low, u)) * along(tall, u);
  const sums = [0];
  for (let i = 0; i < 128; i++) sums.push(sums[i] + share(.02 + .94 * (i + .5) / 128));
  let slot = 0;
  const hair = i => {
    const goal = sums[128] * (i + random()) / count;
    while (slot < 127 && sums[slot + 1] < goal) slot++;
    const u = clamp(.02 + .94 * (slot + (goal - sums[slot]) / (sums[slot + 1] - sums[slot])) / 128, .02, .96);
    // Dense along the middle, single hairs at both edges.
    const w = .5 + .62 * (random() + random() - 1), v = lerp(along(low, u), along(high, u), w), edge = abs(2 * w - 1);
    const middle = smoothstep(u, .06, .42), tail = smoothstep(u, .6, .96), tilt = abs(sin(91.7 * i)) * 97 % 1;
    const lie = lerp(1.2, .30, smoothstep(u, 0, .34)) - (w - .32) * lerp(.5, 1.05, middle) + (random() < .08 ? 1 : .36) * (random() - .5);
    // A brush leaves the lowest hairs steeper than the others, and some out of line.
    const turn = sweep ? lerp(lie, sweep > 0 ? lerp(1.4, .75, u) - .45 * w + .5 * (tilt - .5) : .1 - .5 * tail, .75 * abs(sweep)) : lie;
    // Brushed up, the tips pass the edge of the brow, each as far as it is long.
    const top = sweep > 0 ? .97 + .35 * sweep : .97;
    const length = lerp(.0052, .0088, middle) * (1 - .52 * tail) * (.66 + .5 * random()), bend = .16 + .22 * random();
    const reach = (share, angle, lift) => {
      const x = clamp(u + share * length * cos(angle) / width, .01, .985);
      return sample(x, clamp(v + share * length * sin(angle) / along(tall, x), .03, top), lift);
    };
    const a = sample(u, clamp(v, .03, .97), 0), b = reach(.5, turn + bend, .0008 + .0008 * random()), c = reach(1, turn - .4 * bend, .00026 + .0004 * random());
    return {
      ...tapered(thick * (.000024 + .000026 * random()) * (1 - .35 * edge) * (1 - .38 * tail) * (.72 + .28 * middle), .5 + random()), knots: [a, b, c],
    };
  };
  // Short, thin and mostly under the arch, further apart the further out.
  const stray = () => {
    const u = lerp(.03, .93, strays()), under = strays() < .72, off = strays() ** 1.6;
    const v = under ? along(low, u) + .04 - .6 * off : along(high, u) - .04 + .3 * off;
    const turn = (under ? lerp(.95, .35, u) : lerp(.8, -.25, u)) + .9 * (strays() - .5), length = lerp(.0026, .0056, strays()) * (1 - .4 * off);
    const at = (share, lift) => sample(clamp(u + share * length * cos(turn) / width, .01, .985), v + share * length * sin(turn) / along(tall, u), lift);
    return { ...tapered(thick * lerp(.000015, .000026, strays()) * (1 - .35 * off), .75 + .9 * strays()), knots: [at(0, 0), at(.5, .0004), at(1, .0003)] };
  };
  const hairs = [];
  for (let i = 0; i < count; i++) {
    if (i % 64 === 0) yield;
    hairs.push(strays ? stray() : hair(i));
  }
  return hairs;
}
