import {
  BufferGeometry, Color, Float32BufferAttribute, MeshPhysicalMaterial, Vector3,
} from 'three';
import { releaseShared, shareGeometry } from '../geometry.mjs';
import { irisTexture } from './pigment.mjs';

const { cos, sin, sqrt, hypot, PI } = Math;

// The imported pupil is bracketed by two close latitude rings. Stretch
// the two radial intervals independently, keeping the limbus fixed. This
// also moves the intermediate ring clear of the largest pupil.
function paintedPupil(geometry, eyes, points) {
  const { position, normal } = geometry.attributes;
  const centre = new Vector3(), r = eyes.radius, boundary = sin(eyes.irisAngle);
  const rest = sin(.45 * eyes.irisAngle) / boundary;
  const moving = [];
  for (const [i, v] of points.entries()) {
    if (v.z <= cos(.98 * eyes.irisAngle)) continue;
    const d = hypot(v.x, v.y);
    if (d < .001) continue;
    moving.push({ i, x: v.x / d, y: v.y / d, t: d / boundary, origin: position.getX(i) > 0 ? eyes.l : eyes.r });
  }
  if (!moving.length) return;
  const p = position.clone(), n = normal?.clone();
  geometry.setAttribute('position', p);
  if (n) geometry.setAttribute('normal', n);
  return size => {
    for (const { i, x, y, t, origin } of moving) {
      // Translate the narrow transition as a pair so its midpoint stays
      // at the requested radius even at the ends of the control range.
      const ratio = Math.abs(t - rest) < .01 ? size + t - rest
        : t < rest ? t * size / rest : size + (t - rest) * (1 - size) / (1 - rest);
      const d = boundary * ratio, z = sqrt(1 - d * d);
      centre.fromArray(origin);
      p.setXYZ(i, centre.x + r * x * d, centre.y + r * y * d, centre.z + r * z);
      n?.setXYZ(i, x * d, y * d, z);
    }
    p.needsUpdate = true;
    if (n) n.needsUpdate = true;
  };
}

// Extract the actual polygon at the inner edge of the sclera. The aperture
// is an index change only. All skin weights and identity deltas stay intact.
function aperture(geometry, points, eyes) {
  const cut = cos(.98 * eyes.irisAngle), indices = [], rim = new Set();
  const ids = geometry.index.array;
  for (let i = 0; i < ids.length; i += 3) {
    const a = ids[i], b = ids[i + 1], c = ids[i + 2];
    if (Math.max(points[a].z, points[b].z, points[c].z) <= cut) {
      indices.push(a, b, c);
    } else {
      for (const id of [a, b, c]) if (points[id].z <= cut && geometry.attributes.position.getX(id) > 0) rim.add(id);
    }
  }
  // A UV seam may split a coincident point into two vertices.
  const sorted = [...rim].map(i => points[i]).sort((a, b) => Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x));
  const polygon = sorted.filter((p, i) => p.distanceTo(sorted[(i + 1) % sorted.length]) > .001);
  if (polygon.length < 8) return;
  geometry.setIndex(indices);
  return polygon;
}

// Revolve profiles in eye-local metres. Only the final ring follows the
// polygonal outline of the opening. The pigment behind it stays circular.
function disc(rim, radius, subdivisions, rows) {
  const geometry = new BufferGeometry(), index = [], uv = [], samples = [];
  const count = rim.length * subdivisions, stride = count + 1;
  const first = Math.atan2(rim[0].y, rim[0].x);
  for (let j = 0; j <= count; j++) {
    const u = j / count, angle = first + 2 * PI * u;
    const k = Math.floor(j / subdivisions);
    const edge = rim[k % rim.length].clone().lerp(rim[(k + 1) % rim.length], j / subdivisions - k).multiplyScalar(radius);
    samples.push({ x: cos(angle), y: sin(angle), edge });
  }
  uv.push(.5, 0);
  for (let i = 0; i < rows.length; i++) for (let j = 0; j <= count; j++) {
    uv.push(j / count, rows[i]);
    if (j === count) continue;
    const b = 1 + i * stride + j, a = b - stride;
    if (i) index.push(a, b, a + 1, a + 1, b, b + 1);
    else index.push(0, b, b + 1);
  }
  const position = new Float32BufferAttribute(new Float32Array(uv.length / 2 * 3), 3);
  geometry.setIndex(index);
  geometry.setAttribute('position', position);
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  function shape(centre, profile) {
    position.setXYZ(0, 0, 0, centre);
    let id = 1;
    for (let i = 0; i < rows.length; i++) {
      const [r, z] = profile(rows[i], i);
      for (const { x, y, edge } of samples) {
        if (i === rows.length - 1) position.setXYZ(id++, edge.x, edge.y, edge.z);
        else position.setXYZ(id++, x * r, y * r, z);
      }
    }
    position.needsUpdate = true;
    geometry.computeVertexNormals();
    // Average normals at the duplicated angular texture seam.
    const n = geometry.attributes.normal, v = new Vector3(), w = new Vector3();
    for (let a = 1; a < position.count; a += stride) {
      v.fromBufferAttribute(n, a).add(w.fromBufferAttribute(n, a + count)).normalize();
      for (const k of [a, a + count]) n.setXYZ(k, v.x, v.y, v.z);
    }
    geometry.boundingBox = geometry.boundingSphere = null;
  }
  return { geometry, shape, stride };
}

function chamber(rim, eyes, studio, tint) {
  const { radius: r, irisAngle } = eyes, iris = r * sin(irisAngle);
  const subdivisions = studio ? 4 : 2, steps = studio ? 20 : 12;
  const front = disc(rim, r, subdivisions, Array.from({ length: steps }, (_, i) => (i + 1) / steps));
  // Steepen the optical axis, then blend back into the globe at the
  // limbus. All corrections go inwards from the swept sphere.
  front.shape(r, t => {
    const d = iris * t;
    return [d, sqrt(r * r - d * d) - .00094 * t * t * (1 - t * t) ** 2];
  });

  const base = r * cos(irisAngle) - .00034;
  const rows = [0, .005, .08, .19, .29, .36, .51, .68, .84, .93, 1, 1];
  const back = disc(rim, r, subdivisions, rows);
  const color = [0, 0, 0];
  for (const [i, t] of rows.entries()) {
    const scale = i === 0 ? 0 : t === 1 ? .75 : 1.98;
    for (let j = 0; j < back.stride; j++) color.push(scale * tint.r, scale * tint.g, scale * tint.b);
  }
  back.geometry.setAttribute('color', new Float32BufferAttribute(color, 3));
  function dilate(size) {
    back.shape(base - .00063, t => {
      const d = iris * (size + (1 - size) * t);
      // A recessed pupil, raised collarette and a dark return to the shell.
      const z = base - .00016 * (1 - t) ** 2 + .00008 * Math.exp(-100 * (t - .29) ** 2);
      return [d, z];
    });
  }
  return { cornea: front.geometry, iris: back.geometry, dilate };
}

export function fitGlobe(figure, recipe, mesh, detailed, { add, own, release, environment }) {
  const { eyes } = figure.meta, source = mesh.geometry;
  const geometry = mesh.geometry = shareGeometry(source);
  release(() => {
    mesh.geometry = source;
    releaseShared(geometry, source);
  });
  const { position } = source.attributes;
  const left = new Vector3(...eyes.l), right = new Vector3(...eyes.r);
  const points = Array.from({ length: position.count }, (_, i) =>
    new Vector3().fromBufferAttribute(position, i).sub(position.getX(i) > 0 ? left : right).normalize());
  const rim = detailed && aperture(geometry, points, eyes);
  if (!rim) return paintedPupil(geometry, eyes, points);

  const tint = recipe.irisHex ? new Color(recipe.irisHex) : new Color(.13, .07, .035);
  const layer = chamber(rim, eyes, figure.atLeast('eyes', 'fine'), tint);
  const iris = own(new MeshPhysicalMaterial({
    name: 'Human_iris', map: own(irisTexture()), vertexColors: true, roughness: .76, specularIntensity: .06,
  }));
  const clear = own(new MeshPhysicalMaterial({
    name: 'Human_cornea', transmission: 1, thickness: .002, ior: 1.376, roughness: .055, envMap: environment(),
  }));
  for (const side of ['l', 'r']) {
    const bone = 'eye_' + side;
    const pigment = add(layer.iris, iris, bone);
    // Offset the pigment by a whole number of polygon edges, keeping
    // the seal while breaking up the symmetry of the two eyes.
    if (side === 'r') pigment.rotateZ(2 * PI * Math.round(rim.length * .37) / rim.length);
    add(layer.cornea, clear, bone);
  }
  return layer.dilate;
}
