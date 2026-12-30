import { MathUtils } from 'three';
import { finish } from '../shared/pose-grid.mjs';
import { posedPatch } from './posed-patch.mjs';
import { around, tangled } from './shoulder-shell.mjs';

// The solves of neighbouring poses can each have clear cloth while their
// blend crosses. Let slack run out of the crossed stitches in the posed mesh.
// The bound on travel keeps nearby seams on the cut that supports them.
// Folds that only just touch need little, and a full pull would make the cloth
// jump as they meet. Start gently, and pull harder and wider while they still cross.
export function foldRelaxation(mesh, ids, weight, limit, surface = posedPatch(mesh)) {
  const { position } = mesh.geometry.attributes;
  const index = (mesh.geometry.userData.sewnIndex ?? mesh.geometry.index).array;
  const selected = new Set(ids), groups = [], place = new Int32Array(position.count).fill(-1), shared = new Map(), faces = [];
  function add(i) {
    if (place[i] >= 0) return place[i];
    const key = position.array.subarray(3 * i, 3 * i + 3).map(v => Math.round(v * 1e5)).join();
    if (!shared.has(key)) {
      shared.set(key, groups.length);
      groups.push([]);
    }
    const v = shared.get(key);
    groups[v].push(i);
    return place[i] = v;
  }
  for (let k = 0; k < index.length; k += 3) {
    const a = index[k], b = index[k + 1], c = index[k + 2];
    if (!selected.has(a) && !selected.has(b) && !selected.has(c)) continue;
    const u = add(a), v = add(b), w = add(c);
    if (u !== v && v !== w && w !== u) faces.push(u, v, w);
  }
  const links = around(faces, groups.length);
  const freedom = Float32Array.from(groups, group => Math.min(...group.map(i => selected.has(i) ? weight(i) : 0)));
  const lit = groups.flatMap((group, i) => freedom[i] ? group : []);
  const shading = surface.around(lit, lit.map(i => freedom[place[i]]));
  const start = new Float64Array(3 * groups.length), now = start.slice(), next = start.slice();
  const loose = new Float32Array(groups.length), wider = loose.slice();
  // One pass that draws the loose stitches towards the middle of their neighbours.
  function draw(amount, pull) {
    for (let i = 0; i < links.length; i++) {
      const free = amount * freedom[i] * loose[i], k = 3 * i, ring = links[i];
      if (!free || !ring.length) continue;
      let x = 0, y = 0, z = 0;
      for (const j of ring) { x += now[3 * j]; y += now[3 * j + 1]; z += now[3 * j + 2]; }
      x = MathUtils.lerp(now[k], x / ring.length, pull * free) - start[k];
      y = MathUtils.lerp(now[k + 1], y / ring.length, pull * free) - start[k + 1];
      z = MathUtils.lerp(now[k + 2], z / ring.length, pull * free) - start[k + 2];
      const keep = Math.min(1, limit * free / (Math.hypot(x, y, z) || 1));
      next[k] = start[k] + keep * x;
      next[k + 1] = start[k + 1] + keep * y;
      next[k + 2] = start[k + 2] + keep * z;
    }
    for (let i = 0; i < links.length; i++) if (loose[i] && freedom[i]) {
      const k = 3 * i;
      now[k] = next[k]; now[k + 1] = next[k + 1]; now[k + 2] = next[k + 2];
    }
  }
  return (amount, lined = false) => {
    if (!amount || !lit.length) return;
    surface.refresh();
    groups.forEach(([i], v) => surface.read(i, start, 3 * v));
    now.set(start);
    // A lining spreads the pull over the whole bend before single
    // stitches give way where the cloth still crosses.
    let moved = lined;
    if (lined) {
      loose.fill(1);
      for (let pass = 0; pass < 6; pass++) draw(amount, .65);
    }
    for (let attempt = 0; attempt < 16; attempt++) {
      const pull = Math.min(.65, .15 + .05 * attempt), rings = Math.min(3, 1 + (attempt >> 2));
      loose.fill(0);
      for (const i of finish(tangled(now, faces))) if (freedom[i]) loose[i] = 1;
      if (!loose.includes(1)) break;
      moved = true;
      for (let ring = 0; ring < rings; ring++) {
        wider.set(loose);
        for (let i = 0; i < links.length; i++) for (const j of links[i]) {
          wider[i] = Math.max(wider[i], .62 * loose[j]);
        }
        loose.set(wider);
      }
      draw(amount, pull);
    }
    if (!moved) return;
    for (const i of lit) {
      const k = 3 * place[i];
      if (now[k] !== start[k] || now[k + 1] !== start[k + 1] || now[k + 2] !== start[k + 2]) {
        surface.write(i, now[k], now[k + 1], now[k + 2]);
      }
    }
    position.needsUpdate = true;
    surface.shade(shading, amount);
  };
}
