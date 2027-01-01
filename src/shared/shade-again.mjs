// Shade again only the vertices whose faces moved. These panels always have
// tightly packed xyz attributes, and the others keep their standing normals.
// `from` holds the points if they are not those of the geometry itself, `to` takes the shading elsewhere.
export function shader({ attributes: { position, normal }, index }, ids, from = position.array, to = normal.array) {
  const p = from, n = to, corners = index.array;
  const moving = new Uint8Array(position.count), touched = new Uint8Array(position.count), faces = [], shaded = [];
  for (const i of ids) moving[i] = 1;
  for (let i = 0; i < corners.length; i += 3) {
    const a = corners[i], b = corners[i + 1], c = corners[i + 2];
    if (moving[a] || moving[b] || moving[c]) touched[a] = touched[b] = touched[c] = 1;
  }
  for (let i = 0; i < corners.length; i += 3) {
    const a = corners[i], b = corners[i + 1], c = corners[i + 2];
    if (touched[a] || touched[b] || touched[c]) faces.push(3 * a, 3 * b, 3 * c);
  }
  touched.forEach((on, i) => { if (on) shaded.push(3 * i); });
  const list = Uint32Array.from(faces), own = Uint32Array.from(shaded), sums = new Float32Array(p.length);
  return Object.assign(() => {
    sums.fill(0);
    for (let i = 0; i < list.length; i += 3) {
      const a = list[i], b = list[i + 1], c = list[i + 2];
      const ax = p[a] - p[b], ay = p[a + 1] - p[b + 1], az = p[a + 2] - p[b + 2];
      const cx = p[c] - p[b], cy = p[c + 1] - p[b + 1], cz = p[c + 2] - p[b + 2];
      const x = cy * az - cz * ay, y = cz * ax - cx * az, z = cx * ay - cy * ax;
      sums[a] += x; sums[a + 1] += y; sums[a + 2] += z;
      sums[b] += x; sums[b + 1] += y; sums[b + 2] += z;
      sums[c] += x; sums[c + 1] += y; sums[c + 2] += z;
    }
    for (const i of own) {
      const x = sums[i], y = sums[i + 1], z = sums[i + 2], scale = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
      n[i] = x * scale; n[i + 1] = y * scale; n[i + 2] = z * scale;
    }
    normal.needsUpdate = true;
    return n;
  }, { shaded: own, touched, corners: new Set(Array.from(list, k => k / 3)) });
}
