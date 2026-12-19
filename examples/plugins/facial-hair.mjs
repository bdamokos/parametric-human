// A close trim made of tapered, opaque strips. Each root keeps the same
// barycentric coordinates on its skin triangle through every expression.
import {
  BufferGeometry, DoubleSide, DynamicDrawUsage, Float32BufferAttribute, MathUtils,
  Matrix4, Mesh, MeshStandardMaterial, Triangle, Vector3,
} from 'three';
import { contract, definePlugin } from 'parametric-human';

const { smoothstep } = MathUtils;

// Millimetres from the midpoint of the template eyes, measured down and
// forwards. Lay out the trim before fitting so it moves with the expression.
function groom(point, normal, female, random) {
  const x = Math.abs(point.x), down = -point.y + (female ? 4 : 0), z = point.z - (female ? 6 : 0);
  const side = Math.sign(point.x);
  // Exclude the insides of the mouth and nose, ears and neck.
  if (down < -9 || down > 124 || z < -54 || x > 72 ||
    normal.x * side + normal.z - normal.y < .45) return;
  const moustache = x < 30 && down < 70;
  let edge;
  if (moustache) {
    // Split at the philtrum. The upper and lower outlines sweep down to
    // meet the beard a few millimetres beyond each corner of the mouth.
    if (z < 29 - .47 * x) return;
    edge = Math.min(down - (49 + .016 * x * x), 60 + .014 * x * x - down, x + .6, 32 - x);
  } else {
    const cheek = 62 + .6 * (z - 10) - 35 * smoothstep(-z, 20, 42);
    const chin = 95 - 8 * (1 - smoothstep(x, 2, 14)) - 32 * smoothstep(x, 13, 31);
    edge = Math.min(down - cheek, x < 31 ? down - chin : Infinity,
      123 - .009 * x * x - down, z + 24 + .48 * x, z + 52 - 6 * (1 - smoothstep(down, 0, 25)));
  }
  const growth = smoothstep(edge, moustache ? -1.5 : -3.2, moustache ? 2 : 5);
  if (random() >= growth) return;

  // Comb outwards on the lip, inwards along the jaw and under the chin.
  const length = moustache ? 8.5 : 6 + 4 * smoothstep(down, 68, 105);
  const sweep = moustache ? .22 + .44 * smoothstep(x, 0, 8) - .56 * smoothstep(x, 18, 30)
    : -.25 * smoothstep(x, 0, 40);
  return {
    flow: new Vector3(side * sweep + .58 * (random() - .5), -1, -.28 + .48 * (random() - .5)),
    length: .001 * length * (.74 + .51 * random()) * (.42 + .58 * growth),
    lift: .24 + .32 * random(),
    width: (.56 + .75 * random()) * (.24 + .76 * growth),
    tone: .55 + .96 * random(),
  };
}

function scatter(body, { eyes, family }, low) {
  const { index, attributes: { position } } = body.geometry;
  const centre = new Vector3().fromArray(eyes.l).lerp(new Vector3().fromArray(eyes.r), .5);
  const face = new Triangle(), p = new Vector3(), normal = new Vector3();
  const corners = new Map(), patches = [];
  const point = i => new Vector3().fromBufferAttribute(position, i).sub(centre).multiplyScalar(1000);
  function corner(i) {
    if (!corners.has(i)) corners.set(i, new Vector3());
    return corners.get(i);
  }
  // Keep the sample pattern repeatable and unique to this mesh.
  let seed = 937;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
    if (position.getY(a) < centre.y - .15 || position.getY(a) > centre.y + .03) continue;
    face.set(point(a), point(b), point(c));
    face.getNormal(normal);
    // Sample by area, including fractional counts on small lip triangles.
    const count = Math.floor(face.getArea() * (low ? .46 : .97) + random()), strands = [];
    for (let j = 0; j < count; j++) {
      const t = Math.sqrt(random()), u = 1 - t, v = random() * t, w = t - v;
      p.copy(face.a).multiplyScalar(u).addScaledVector(face.b, v).addScaledVector(face.c, w);
      const strand = groom(p, normal, family === 'female', random);
      if (!strand) continue;
      strands.push({ u, v, w, ...strand });
    }
    if (strands.length) patches.push({ a: corner(a), b: corner(b), c: corner(c), strands });
  }
  return { corners, patches };
}

function bindTrim(mesh, body, meta, lod) {
  const { corners, patches } = scatter(body, meta, lod === 1);
  const { geometry } = mesh, colors = [], indices = [];
  // Two triangles meeting at the widest part of each curved lock. The
  // lighter mesh tapers straight from the broad root to the tip.
  const radius = lod ? .0012 : .00067;
  const values = lod ? [.53, .53, 1.37] : [.51, .94, 1.14, 1.37];
  for (const { strands } of patches) for (const { tone } of strands) {
    const i = colors.length / 3;
    for (const factor of values) colors.push(tone * factor, tone * factor, tone * factor);
    if (lod) indices.push(i, i + 1, i + 2);
    else indices.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
  }
  const position = new Float32BufferAttribute(colors.length, 3).setUsage(DynamicDrawUsage);
  const normals = new Float32BufferAttribute(colors.length, 3).setUsage(DynamicDrawUsage);
  geometry.setIndex(indices).setAttribute('position', position).setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setAttribute('normal', normals);
  const toHead = new Matrix4(), root = new Vector3(), normal = new Vector3();
  const along = new Vector3(), across = new Vector3(), point = new Vector3(), out = new Vector3();
  const moved = new Set();
  let at;
  function vertex(t, side, height) {
    point.copy(root).addScaledVector(along, t).addScaledVector(across, side).addScaledVector(normal, height);
    position.setXYZ(at, point.x, point.y, point.z);
    normals.setXYZ(at, out.x, out.y, out.z);
    at++;
  }
  return () => {
    // Skin each shared corner once, then work in the mesh frame to avoid
    // applying the head transform twice. Ignore roundoff during rigid turns.
    toHead.copy(mesh.matrixWorld).invert().multiply(body.matrixWorld);
    moved.clear();
    for (const [i, p] of corners) {
      body.getVertexPosition(i, point).applyMatrix4(toHead);
      if (p.distanceToSquared(point) > 1e-20) moved.add(p.copy(point));
    }
    if (!moved.size) return;
    at = 0;
    for (const { a, b, c, strands } of patches) {
      if (!moved.has(a) && !moved.has(b) && !moved.has(c)) {
        at += strands.length * values.length;
        continue;
      }
      Triangle.getNormal(a, b, c, normal);
      for (const { u, v, w, flow, length, lift, width } of strands) {
        root.copy(a).multiplyScalar(u).addScaledVector(b, v).addScaledVector(c, w);
        across.crossVectors(flow, normal).setLength(radius * width);
        along.crossVectors(normal, across).setLength(length);
        out.copy(normal).addScaledVector(along, -lift / length).normalize();
        const height = length * lift;
        if (lod) {
          vertex(0, -1, 0);
          vertex(0, 1, 0);
        } else {
          vertex(0, 0, 0);
          vertex(.37, -1, .61 * height);
          vertex(.37, 1, .61 * height);
        }
        vertex(1, 0, height);
      }
    }
    position.needsUpdate = normals.needsUpdate = true;
    geometry.boundingBox = geometry.boundingSphere = null;
  };
}

function trim({ figure, meta, own, addMesh }, material, lod) {
  const body = figure.lod[lod].find(mesh => mesh.material.name === contract.asset.materials.skin);
  const mesh = new Mesh(own(new BufferGeometry()), material);
  mesh.name = 'LOD' + lod + '_facial_hair';
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  addMesh(mesh, { bone: 'head', lod, space: 'fitted' });

  // The first pose runs after optional skin subdivision. Bind to the final
  // triangles, then reuse the same roots for the rest of the animation.
  let update;
  return () => {
    update ??= bindTrim(mesh, body, meta, lod);
    update();
  };
}

export function facialHair(options = {}) {
  const { color = '#482f25' } = options;
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) throw new TypeError('Expected facial hair color as #rrggbb');
  return definePlugin({
    id: 'facial-hair',
    families: ['male', 'female'],
    install(context) {
      const material = context.own(new MeshStandardMaterial({
        name: 'Facial_hair', color, vertexColors: true, roughness: .69, side: DoubleSide,
      }));
      const trims = [0, 1].map(lod => trim(context, material, lod));
      return { afterPose() { for (const update of trims) update(); } };
    },
  });
}
