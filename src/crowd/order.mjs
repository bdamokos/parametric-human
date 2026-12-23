// Order triangles so that neighbours follow each other and the GPU can reuse
// vertices it has just shaded, and number the vertices in that order
// (Sander, Nehab and Barczak 2007, "Fast triangle reordering").
export function tipsify(index, vertices, cache = 16) {
  const triangles = index.length / 3, live = new Uint32Array(vertices), first = new Uint32Array(vertices + 1);
  for (const v of index) first[v + 1]++;
  for (let v = 0; v < vertices; v++) { live[v] = first[v + 1]; first[v + 1] += first[v]; }
  const fan = new Uint32Array(index.length), fill = first.slice(0, vertices);
  for (let i = 0; i < index.length; i++) fan[fill[index[i]]++] = Math.floor(i / 3);
  const stamp = new Int32Array(vertices).fill(-cache - 1), done = new Uint8Array(triangles), dead = [], out = new Uint32Array(index.length);
  let now = 0, cursor = 0, n = 0;
  for (let v = 0; v >= 0;) {
    const near = [];
    for (let k = first[v]; k < first[v + 1]; k++) {
      const t = fan[k];
      if (done[t]) continue;
      done[t] = 1;
      for (let j = 0; j < 3; j++) {
        const u = index[3 * t + j];
        out[n++] = u;
        dead.push(u);
        near.push(u);
        live[u]--;
        if (now - stamp[u] > cache) stamp[u] = now++;
      }
    }
    // Go on with the neighbour that stays in the cache longest.
    let best = -1, most = -1;
    for (const u of near) if (live[u]) {
      const age = now - stamp[u], worth = age + 2 * live[u] <= cache ? age : 0;
      if (worth > most) [most, best] = [worth, u];
    }
    while (best < 0 && dead.length) { const u = dead.pop(); if (live[u]) best = u; }
    while (best < 0 && cursor < vertices) { if (live[cursor]) best = cursor; else cursor++; }
    v = best;
  }
  return out;
}
