// MIT code · CC0 1.0 procedural geometry and surface grain.
import {
  BufferAttribute, BufferGeometry, Color, DataTexture, DoubleSide, DynamicDrawUsage,
  Group, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshStandardMaterial, RepeatWrapping, Vector3,
} from 'three';

import { bendMesh } from './open-bend.mjs';

const { cos, sin, PI } = Math;

// Tileable relief. A knit has interlocking loops, grain has short ridges
// at several angles. Neither consumes any of the figure's random stream.
function relief(knit) {
  const size = 96, data = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const x = i * 2 * PI / size, y = j * 2 * PI / size;
    const h = knit
      ? .55 * cos(8 * x + 1.8 * cos(8 * y)) + .35 * sin(16 * y + cos(8 * x)) + .1 * sin(40 * x)
      : .36 * sin(7 * x + 14 * y + 3 * sin(4 * x - 5 * y)) + .35 * cos(17 * x - 8 * y + 2 * cos(9 * y))
        + .29 * sin(25 * x + 19 * y + 2 * cos(8 * x + 12 * y));
    const k = 4 * (j * size + i);
    data[k] = data[k + 1] = data[k + 2] = 128 + 126 * h;
    data[k + 3] = 255;
  }
  const map = new DataTexture(data, size, size);
  map.name = knit ? 'Loop knit' : 'Pebble grain';
  map.wrapS = map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = map.needsUpdate = true;
  return map;
}

export function workshop(name) {
  const root = new Group(), resources = [], built = new Set();
  root.name = name;
  function material(label, color, roughness, metalness = 0, grain = 0) {
    const mat = new MeshStandardMaterial({ color, roughness, metalness, side: DoubleSide, vertexColors: true });
    mat.name = label;
    if (grain) {
      mat.bumpMap = relief(grain > .1);
      mat.bumpScale = grain;
      resources.push(mat.bumpMap);
    }
    resources.push(mat);
    return mat;
  }
  function mount(label, geometry, mat, parent = root) {
    if (!geometry.hasAttribute('color')) {
      const colors = new Float32Array(geometry.attributes.position.count * 3);
      geometry.setAttribute('color', new BufferAttribute(colors.fill(1), 3));
    }
    const mesh = new Mesh(geometry, mat);
    mesh.name = label;
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    resources.push(geometry);
    return mesh;
  }

  // Open panels have a lining and a cut edge. The first sampled surface
  // is the *inside* of the leather, so adding thickness never reduces fit.
  function grid(label, mat, nx, ny, { depth = 0, wrap = false, dye, reverse = false, skip, width = 1, height = 1 } = {}) {
    const stride = nx + (wrap ? 0 : 1), count = stride * (ny + 1), vertices = depth ? 2 * count : count;
    const geo = new BufferGeometry(), indices = [];
    function attribute(name, size, dynamic) {
      const attr = new BufferAttribute(new Float32Array(size * vertices), size);
      if (dynamic) attr.setUsage(DynamicDrawUsage);
      geo.setAttribute(name, attr);
      return attr;
    }
    const position = attribute('position', 3, true), normal = attribute('normal', 3, true);
    const color = attribute('color', 3), uv = attribute('uv', 2);
    function quad(a, b, c, d) {
      if (reverse) indices.push(a, c, b, c, a, d);
      else indices.push(a, b, c, c, d, a);
    }
    const white = new Color();
    for (let j = 0; j <= ny; j++) for (let i = 0; i < stride; i++) {
      const k = j * stride + i, u = i / nx, v = j / ny;
      const tint = dye ? dye(u, v, i, j) : white;
      for (let l = k; l < vertices; l += count) {
        const s = l === k ? 1 : .52;
        color.setXYZ(l, s * tint.r, s * tint.g, s * tint.b);
        uv.setXY(l, u * width, v * height);
      }
      if (i === nx || j === ny || skip?.(i, j)) continue;
      const a = k, b = k + stride, d = j * stride + (i + 1) % stride, c = d + stride;
      quad(a, b, c, d);
      if (!depth) continue;
      quad(d + count, c + count, b + count, a + count);
      if (i === 0 && !wrap) quad(b, a, a + count, b + count);
      if (i === nx - 1 && !wrap) quad(d, c, c + count, d + count);
      if (j === 0) quad(a, d, d + count, a + count);
      if (j === ny - 1) quad(c, b, b + count, c + count);
    }
    geo.setIndex(indices);
    const mesh = mount(label, geo, mat);
    const p = new Vector3(), a = new Vector3(), b = new Vector3(), n = new Vector3();
    function delta(out, start, end) {
      out.fromBufferAttribute(position, end).sub(p.fromBufferAttribute(position, start));
    }
    const bent = bend => {
      bendMesh(geo, bend);
      geo.computeBoundingSphere();
      if (geo.boundingBox) geo.computeBoundingBox();
    };
    function update(write) {
      built.add(bent);
      for (let j = 0; j <= ny; j++) for (let i = 0; i < stride; i++) {
        write(p, i / nx, j / ny, i, j);
        position.setXYZ(i + j * stride, p.x, p.y, p.z);
      }
      if (depth) {
        // Keep the outside normals independent from the turned edges,
        // especially along a thin strap with just a few rows of vertices.
        for (let j = 0; j <= ny; j++) for (let i = 0; i < stride; i++) {
          const k = i + j * stride;
          delta(a, i ? k - 1 : k, i === nx ? k : k + 1);
          delta(b, j ? k - stride : k, j === ny ? k : k + stride);
          n.crossVectors(b, a).normalize();
          if (reverse) n.negate();
          normal.setXYZ(k, n.x, n.y, n.z);
          normal.setXYZ(k + count, -n.x, -n.y, -n.z);
        }
        for (let k = 0; k < count; k++) {
          p.fromBufferAttribute(position, k);
          position.setXYZ(k + count, p.x, p.y, p.z);
          p.addScaledVector(n.fromBufferAttribute(normal, k), depth);
          position.setXYZ(k, p.x, p.y, p.z);
        }
        normal.needsUpdate = true;
      } else geo.computeVertexNormals();
      position.needsUpdate = true;
      geo.computeBoundingSphere();
      if (geo.boundingBox) geo.computeBoundingBox();
    }
    function read(out, attribute, u, v) {
      const x = u * nx, y = v * ny, i = Math.min(nx - 1, Math.floor(x)), j = Math.min(ny - 1, Math.floor(y));
      const k = j * stride + i, l = j * stride + (i + 1) % stride;
      out.fromBufferAttribute(attribute, k).lerp(a.fromBufferAttribute(attribute, l), x - i);
      b.fromBufferAttribute(attribute, k + stride).lerp(a.fromBufferAttribute(attribute, l + stride), x - i);
      return out.lerp(b, y - j);
    }
    function at(out, u, v, lift = 0, axis = n) {
      read(axis, normal, u, v).normalize();
      return read(out, position, u, v).addScaledVector(axis, lift);
    }
    return { mesh, update, at };
  }

  // Round binding and separate stitches use the panel's own normals and
  // follow every bend. The space between stitches is an actual break.
  function seam(panel, label, mat, path, count, radius, stitched = false) {
    const steps = stitched ? 3 * count - 1 : count;
    const strip = grid(label, mat, stitched ? 4 : 8, steps, {
      wrap: true, skip: (_, j) => stitched && j % 3 === 2,
    });
    const centres = Array.from({ length: steps + 1 }, () => new Vector3());
    const axes = centres.map(() => new Vector3());
    const along = new Vector3(), across = new Vector3();
    function write(p, u, v, i, j) {
      if (!i) {
        along.subVectors(centres[Math.min(steps, j + 1)], centres[Math.max(0, j - 1)]).normalize();
        across.crossVectors(along, axes[j]).normalize();
        axes[j].crossVectors(across, along);
      }
      const r = stitched && j % 3 !== 1 ? .57 * radius : radius;
      p.copy(centres[j]).addScaledVector(axes[j], r * cos(2 * PI * u)).addScaledVector(across, -r * sin(2 * PI * u));
    }
    const uv = centres.map((_, j) => {
      const t = stitched ? (Math.floor(j / 3) + .1 + .4 * (j % 3)) / count : j / count;
      return path(t);
    });
    return () => {
      for (let j = 0; j <= steps; j++) {
        const [u, v] = uv[j];
        panel.at(centres[j], u, v, stitched ? radius * .28 : 0, axes[j]);
      }
      strip.update(write);
    };
  }
  // Bend whatever has been built since the last time. The `bend` goes to each part once.
  function settle(bend) {
    if (bend) for (const part of built) part(bend);
    built.clear();
  }
  return { root, material, grid, mount, seam, built, settle, dispose() {
    for (const resource of resources) resource.dispose();
    resources.length = 0;
    root.removeFromParent();
  } };
}
