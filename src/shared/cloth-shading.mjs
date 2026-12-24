// The light on cloth that spans two limbs.
import { Matrix4 } from 'three';

// Where a stitch goes from one limb to the next, its blend stretches and turns
// the cloth in a way that its pattern does not show. Lay the stitches out as
// they are skinned, and take a normal found there back through the blend.
export function laidOut(cloth, { skeleton, geometry: { attributes: { position: { array: p }, skinIndex: { array: joints }, skinWeight: { array: weights } } } }) {
  const used = [...new Set(joints.filter((_, k) => weights[k]))], blends = new Float64Array(12 * skeleton.bones.length), m = new Matrix4();
  const places = new Float32Array(p.length), turns = new Float32Array(3 * p.length);
  // Above the part that swings it goes from the pelvis to the thighs.
  const between = new Uint8Array(p.length / 3);
  for (const { id } of cloth) between[id] = +(Math.max(...weights.subarray(4 * id, 4 * id + 4)) < .98);
  return {
    places, between,
    lay(touched, toPattern) {
      for (const j of used) {
        const { elements: e } = m.multiplyMatrices(toPattern, skeleton.bones[j].matrixWorld).multiply(skeleton.boneInverses[j]);
        for (let c = 0, k = 12 * j; c < 16; c += 4) for (let i = c; i < c + 3; i++) blends[k++] = e[i];
      }
      for (let i = 0; i < touched.length; i++) {
        if (!touched[i]) continue;
        let a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, l = 0, X = 0, Y = 0, Z = 0;
        for (let n = 4 * i; n < 4 * i + 4; n++) {
          const w = weights[n], k = 12 * joints[n];
          if (!w) continue;
          a += w * blends[k]; b += w * blends[k + 1]; c += w * blends[k + 2];
          d += w * blends[k + 3]; e += w * blends[k + 4]; f += w * blends[k + 5];
          g += w * blends[k + 6]; h += w * blends[k + 7]; l += w * blends[k + 8];
          X += w * blends[k + 9]; Y += w * blends[k + 10]; Z += w * blends[k + 11];
        }
        const k = 3 * i, t = 9 * i, x = p[k], y = p[k + 1], z = p[k + 2];
        places[k] = a * x + d * y + g * z + X; places[k + 1] = b * x + e * y + h * z + Y; places[k + 2] = c * x + f * y + l * z + Z;
        // The inverse up to its length, which a normal has no use for.
        const A = e * l - f * h, B = f * g - d * l, C = d * h - e * g, s = Math.sign(a * A + b * B + c * C) || 1;
        turns[t] = s * A; turns[t + 1] = s * B; turns[t + 2] = s * C;
        turns[t + 3] = s * (c * h - b * l); turns[t + 4] = s * (a * l - c * g); turns[t + 5] = s * (b * g - a * h);
        turns[t + 6] = s * (b * f - c * e); turns[t + 7] = s * (c * d - a * f); turns[t + 8] = s * (a * e - b * d);
      }
    },
    back(i, sums) {
      const k = 3 * i, t = 9 * i, x = sums[k], y = sums[k + 1], z = sums[k + 2];
      sums[k] = turns[t] * x + turns[t + 1] * y + turns[t + 2] * z;
      sums[k + 1] = turns[t + 3] * x + turns[t + 4] * y + turns[t + 5] * z;
      sums[k + 2] = turns[t + 6] * x + turns[t + 7] * y + turns[t + 8] * z;
    },
  };
}

// Shade a skirt that is held in a pose, without motion. `on` takes how far, from
// 0 to 1, and `off` puts back the shading it was cut with.
export function poseShading(mesh, cloth) {
  const { index, userData: { sewnIndex }, attributes: { normal: { array: n } } } = mesh.geometry;
  const lying = laidOut(cloth, mesh), { places: q, between } = lying, all = (sewnIndex ?? index).array, near = between.slice(), faces = [];
  for (let k = 0; k < all.length; k += 3) if (between[all[k]] || between[all[k + 1]] || between[all[k + 2]]) {
    faces.push(3 * all[k], 3 * all[k + 1], 3 * all[k + 2]);
    near[all[k]] = near[all[k + 1]] = near[all[k + 2]] = 1;
  }
  const corners = Uint32Array.from(faces), ids = Uint32Array.from(between.keys().filter(i => between[i])), sums = new Float32Array(n.length), kept = new Float32Array(3 * ids.length);
  return {
    on(toPattern, share) {
      lying.lay(near, toPattern);
      sums.fill(0);
      for (let i = 0; i < corners.length; i += 3) {
        const a = corners[i], b = corners[i + 1], c = corners[i + 2];
        const ax = q[a] - q[b], ay = q[a + 1] - q[b + 1], az = q[a + 2] - q[b + 2];
        const cx = q[c] - q[b], cy = q[c + 1] - q[b + 1], cz = q[c + 2] - q[b + 2];
        const x = cy * az - cz * ay, y = cz * ax - cx * az, z = cx * ay - cy * ax;
        sums[a] += x; sums[a + 1] += y; sums[a + 2] += z;
        sums[b] += x; sums[b + 1] += y; sums[b + 2] += z;
        sums[c] += x; sums[c + 1] += y; sums[c + 2] += z;
      }
      for (let v = 0, k = 0; v < ids.length; v++, k += 3) {
        const i = 3 * ids[v];
        kept[k] = n[i]; kept[k + 1] = n[i + 1]; kept[k + 2] = n[i + 2];
        lying.back(ids[v], sums);
        const x = sums[i], y = sums[i + 1], z = sums[i + 2], to = share / (Math.sqrt(x * x + y * y + z * z) || 1);
        const X = (1 - share) * n[i] + to * x, Y = (1 - share) * n[i + 1] + to * y, Z = (1 - share) * n[i + 2] + to * z, scale = 1 / (Math.sqrt(X * X + Y * Y + Z * Z) || 1);
        n[i] = X * scale; n[i + 1] = Y * scale; n[i + 2] = Z * scale;
      }
      mesh.geometry.attributes.normal.needsUpdate = true;
    },
    off() {
      for (let v = 0, k = 0; v < ids.length; v++, k += 3) {
        const i = 3 * ids[v];
        n[i] = kept[k]; n[i + 1] = kept[k + 1]; n[i + 2] = kept[k + 2];
      }
      mesh.geometry.attributes.normal.needsUpdate = true;
    },
  };
}
