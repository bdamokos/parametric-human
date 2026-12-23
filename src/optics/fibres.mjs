import { Box3, BufferGeometry, Color, Float32BufferAttribute, MathUtils, MeshPhysicalMaterial, Triangle, Vector2, Vector3 } from 'three';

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
    shader.vertexShader = 'attribute float strand; uniform float viewportHeight; varying float vCover;\n' + shader.vertexShader
      .replace('#include <project_vertex>', `
        vec4 strandView = modelViewMatrix * vec4( transformed, 1.0 );
        float pixel = ( isPerspectiveMatrix( projectionMatrix ) ? - strandView.z : 1.0 ) / ( projectionMatrix[ 1 ][ 1 ] * viewportHeight );
        float wide = max( strand, 1.1 * pixel / length( modelViewMatrix[ 0 ].xyz ) );
        vCover = strand / wide;
        transformed += objectNormal * ( wide - strand );
        #include <project_vertex>`);
    shader.fragmentShader = 'varying float vCover;\n' + shader.fragmentShader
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
const WHITE = new Color(0xe9e4da), plain = [1, 1, 1];
export function whiten(strands, tint, share, seed) {
  if (!(share > 0)) return strands;
  const random = randomSource(seed), ratio = [WHITE.r / max(tint.r, .002), WHITE.g / max(tint.g, .002), WHITE.b / max(tint.b, .002)];
  for (const strand of strands) if (random() < share) {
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
  return { tone, radius: t => root * (1 - .93 * t ** 1.65) };
}

// One row of lashes on a lid. They grow in clumps whose tips lean together,
// longest over the outer third, and fan out towards the temple. Each lash is
// kept in the frame of its root, so a pose only turns it with the lid.
export function lashes(upper, random, density) {
  const strands = [], clumps = Math.round((upper ? 34 : 21) * density);
  for (let i = 0; i < clumps; i++) {
    const at = lerp(upper ? .13 : .17, .975, (i + .15 + .7 * random()) / clumps), members = upper ? 2 + Math.floor(3.4 * random()) : 1 + Math.floor(2.6 * random());
    const envelope = (.45 + .55 * smoothstep(at, .05, .55)) * (1 - .22 * smoothstep(at, .78, 1));
    const reach = (upper ? .0088 : .0049) * envelope * (.80 + .26 * random());
    const fan = lerp(-.34, .82, smoothstep(at, 0, 1.05)) + .22 * (random() - .5), lift = .16 * (random() - .5);
    const curl = upper ? 1.02 + .3 * random() : -.62 - .3 * random();
    for (let k = 0; k < members; k++) {
      const off = members === 1 ? 0 : (k / (members - 1) - .5) + .3 * (random() - .5);
      const spread = off * (upper ? .00105 : .0008), length = reach * (1 - .34 * random() ** 1.5 - .2 * Math.abs(off) * random());
      const pull = (.7 + .6 * random()) * spread / length, tilt = lift + .16 * (random() - .5);
      const lean = fan + .30 * (random() - .5), bend = curl * (.75 + .5 * random());
      strands.push({
        // Share of the way along the lid, set by the caller from `spread` metres.
        at, spread, depth: (random() - .5) * .00035,
        tone: .6 + .75 * random(), root: (upper ? .000047 : .000033) * (.75 + .45 * random()),
        path(t, p) {
          // Closed form of a curve whose rise turns steadily from root to tip.
          const start = (upper ? -.30 : .06) + tilt, a = start + bend * t;
          const forwards = (sin(a) - sin(start)) / bend, rise = (cos(start) - cos(a)) / bend;
          const side = lean * (t * (.62 + .38 * t)) - pull * t * (1.6 - .6 * t);
          return p.set(length * side, length * rise, length * forwards * (1 - .18 * lean * lean));
        },
      });
    }
  }
  return strands;
}

// All lashes in one draw. `frames` returns the place and the axes of a root:
// along the lid towards the temple, up, and out of the eye.
export function plant(add, material, strands, steps, sides, frame) {
  const stride = (steps + 1) * sides, count = strands.length * stride, index = [];
  const geometry = new BufferGeometry(), make = size => new Float32BufferAttribute(new Float32Array(count * size), size);
  const position = make(3), normal = make(3), color = make(3), strand = make(1);
  const restPosition = new Float32Array(3 * count), restNormal = new Float32Array(3 * count);
  const points = Array.from({ length: steps + 1 }, () => new Vector3()), tangent = new Vector3(), x = new Vector3(), y = new Vector3();
  strands.forEach((lash, i) => {
    const { sign, shade: [red, green, blue] = plain } = lash, first = i * stride;
    for (let k = 0; k <= steps; k++) lash.path(k / steps, points[k]);
    for (let k = 0; k <= steps; k++) {
      tangent.subVectors(points[Math.min(k + 1, steps)], points[Math.max(0, k - 1)]).normalize();
      x.set(1, 0, 0).addScaledVector(tangent, -tangent.x).normalize();
      y.crossVectors(tangent, x);
      const t = k / steps, r = lash.root * (1 - .9 * t ** 1.7), tone = lash.tone * (.8 + .5 * t);
      for (let j = 0; j < sides; j++) {
        const b = 2 * PI * j / sides, id = first + k * sides + j, next = first + k * sides + (j + 1) % sides;
        for (const [m, axis] of ['x', 'y', 'z'].entries()) {
          const n = x[axis] * cos(b) + y[axis] * sin(b);
          restNormal[3 * id + m] = n;
          restPosition[3 * id + m] = points[k][axis] + r * n;
        }
        color.setXYZ(id, tone * red, tone * green, tone * blue);
        strand.setX(id, r);
        if (!k) continue;
        if (sign > 0) index.push(id - sides, next - sides, id, next - sides, next, id);
        else index.push(id - sides, id, next - sides, next - sides, id, next);
      }
    }
  });
  geometry.setIndex(index);
  for (const [name, attribute] of Object.entries({ position, normal, color, strand })) geometry.setAttribute(name, attribute);
  const mesh = add(geometry, material, 'head');
  matchViewport(mesh);
  const axes = new Float64Array(12), p = position.array, q = normal.array;
  // `moved` tells which eyes have new lids.
  return { mesh, trace(moved) {
    for (let i = 0; i < strands.length; i++) {
      if (!moved[strands[i].e]) continue;
      frame(strands[i], axes);
      const x = axes[0], y = axes[1], z = axes[2], ax = axes[3], ay = axes[4], az = axes[5], ux = axes[6], uy = axes[7], uz = axes[8], ox = axes[9], oy = axes[10], oz = axes[11];
      for (let k = 3 * i * stride, end = k + 3 * stride; k < end; k += 3) {
        const px = restPosition[k], py = restPosition[k + 1], pz = restPosition[k + 2], nx = restNormal[k], ny = restNormal[k + 1], nz = restNormal[k + 2];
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
  return p => {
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
    return anchor(best.ids.map((id, i) => [id, share.getComponent(i)]), best.face.getNormal(new Vector3()).multiplyScalar(-.00004));
  };
}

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
  const across = u => {
    const x = lerp(start, end, u), hits = [];
    for (const e of edges) {
      const t = (x - e.x) / (e.end - e.x);
      if (t >= 0 && t <= 1) hits.push({ ...e, t, y: lerp(position.getY(e.i), position.getY(e.b), t) });
    }
    return hits.sort((a, b) => a.y - b.y);
  };
  const sample = (u, height, lift) => {
    const hits = across(u), y = lerp(hits[0].y, hits.at(-1).y, height), j = hits.findIndex(hit => hit.y >= y);
    const [a, b] = j > 0 ? [hits[j - 1], hits[j]] : [hits[0], hits.at(-1)];
    const t = b.y === a.y ? 0 : (y - a.y) / (b.y - a.y);
    const weights = [[a.i, (1 - a.t) * (1 - t)], [a.b, a.t * (1 - t)], [b.i, (1 - b.t) * t], [b.b, b.t * t]];
    const result = new Vector3();
    for (const [i, weight] of weights) result.addScaledVector(v.fromBufferAttribute(lift ? normal : position, i), weight);
    return lift ? anchor(weights, result.setLength(lift)) : root(result) ?? anchor(weights);
  };
  // The height of the card in metres.
  sample.height = u => across(u).at(-1).y - across(u)[0].y;
  return sample;
}

export function brows(mesh, sign, anchor, root, random, count) {
  // Fewer hairs are thicker, so that the brow keeps its weight.
  const sample = browChart(mesh, sign, anchor, root), thick = Math.sqrt(360 / count);
  return Array.from({ length: count }, (_, i) => {
    // The tail narrows to a few millimetres and gets sparser, never to a single line.
    const t = (i + random()) / count, u = .04 + .87 * (.78 * t + .22 * t ** 5), arch = smoothstep(u, .12, .53);
    const width = max(.56 - .24 * smoothstep(u, .5, .96), lerp(.0055, .0036, smoothstep(u, .55, .95)) / sample.height(u));
    const v = .40 + width * (random() - .5), room = .5 * width;
    const end = Math.min(.98, u + (.035 + .098 * arch) * (.65 + .52 * random()));
    const height = clamp(v + .13 * (1 - arch) + .21 * (random() - .5) + (.5 - v) * .52 * arch, min(.08, .4 - room), max(.82, .4 + room));
    const a = sample(u, v, 0);
    const b = sample((u + end) / 2, (v + height) / 2 + .045, .0009 + .00082 * random());
    const c = sample(end, height, .00028 + .00033 * random());
    return {
      ...tapered(thick * (.000028 + .000028 * random()) * (.62 + .38 * smoothstep(u, .04, .24)) * (1 - .55 * smoothstep(u, .5, .92)), .48 + random()), knots: [a, b, c],
    };
  });
}
