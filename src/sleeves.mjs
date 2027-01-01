// Relax a raised sleeve in its posed shape. Work only on the cloth around
// the shoulder. Keep the two sewn edges and the opposite arm fixed.
import { MathUtils, Vector3 } from 'three';
import { fittedPositions, posedWriter, triangleGrid } from './garment.mjs';
import { RAISED } from './shared/raised-arm.mjs';
import { worldPoint } from './math.mjs';
import { posedPatch } from './wardrobe/posed-patch.mjs';
import { foldRelaxation } from './wardrobe/fold-relax.mjs';
import { armTest } from './wardrobe/patterns.mjs';
import { raglanSeam } from './wardrobe/sleeve-pattern.mjs';

export function sleeveFit(figure, mesh, depth, { long = false, jacket = false, passes = 24, skin } = {}) {
  const { bones } = figure, { geometry } = mesh;
  const { position } = geometry.attributes;
  const anchors = ['l', 'r'].map(s => worldPoint(bones['upperarm_' + s]));
  const upper = long && ['l', 'r'].map((s, i) => {
    const along = worldPoint(bones['lowerarm_' + s]).sub(anchors[i]);
    return along.divideScalar(along.lengthSq());
  });
  const onArm = long && armTest(figure, mesh), relative = new Vector3();
  function cap(p, i, side) {
    if (!long || !onArm(i)) return 1;
    const station = relative.copy(p).sub(anchors[side]).dot(upper[side]);
    return 1 - MathUtils.smoothstep(station, jacket ? .37 : .24, .58);
  }
  const original = position.array.slice(), normals = geometry.attributes.normal.array.slice();
  const surface = posedPatch(mesh);
  let active = false, patch;
  // The cloth around each shoulder is lit in its posed shape: the blend of
  // chest and raised arm there turns the normals of the pattern astray.
  function shading(side) {
    const ids = [], share = [];
    for (let i = 0; i < position.count; i++) {
      if (original[3 * i] > 0 !== !side) continue;
      const k = 3 * i, { x, y, z } = anchors[side];
      const near = 1 - MathUtils.smoothstep(Math.hypot(original[k] - x, original[k + 1] - y, original[k + 2] - z), .2, .26);
      if (near) { ids.push(i); share.push(near); }
    }
    return surface.around(ids, share);
  }
  function prepare() {
    const p = new Vector3(), points = new Map(), index = geometry.index.array;
    for (let i = 0; i < position.count; i++) {
      p.fromArray(original, 3 * i);
      const side = p.x > 0 ? 0 : 1, distance = p.distanceTo(anchors[side]);
      // Keep the narrow raglan stitches on their cut line. Averaging the
      // unequal triangles either side spreads the thread into a broad band.
      // The stitching tapers out at the armpit, where the cloth moves freely.
      const free = jacket ? Math.max(MathUtils.smoothstep(Math.abs(raglanSeam(p, anchors[0])), .006, .032),
        MathUtils.smoothstep(anchors[0].y - p.y, .046, .085)) : 1;
      const strength = free * cap(p, i, side) * MathUtils.smoothstep(depth[i], .011, .055) *
        (1 - MathUtils.smoothstep(distance, .088, .202)) * MathUtils.smoothstep(Math.abs(p.x), .037, .106);
      // At rest the canvas ends at the ribbed band round the neck.
      const canvas = .18 * MathUtils.smoothstep(depth[i], .035, .065);
      if (strength) points.set(i, { i, side, strength, canvas, neighbours: new Set(), p: new Vector3(), next: new Vector3() });
    }
    const border = new Map();
    for (let k = 0; k < index.length; k += 3) for (let j = 0; j < 3; j++) {
      const current = points.get(index[k + j]);
      if (!current) continue;
      for (let a = 1; a < 3; a++) {
        const id = index[k + (j + a) % 3];
        if (!points.has(id) && !border.has(id)) border.set(id, new Vector3());
        current.neighbours.add(points.get(id)?.p ?? border.get(id));
      }
    }
    const folds = [0, 1].map(side => {
      const joint = anchors[side], ids = [], shares = new Map();
      for (let i = 0; i < position.count; i++) {
        p.fromArray(original, 3 * i);
        const weight = (1 - MathUtils.smoothstep(p.distanceTo(joint), .12, .20))
          * MathUtils.smoothstep(p.x * Math.sign(joint.x), .04, .09);
        if (weight) { ids.push(i); shares.set(i, weight); }
      }
      return foldRelaxation(mesh, ids, i => shares.get(i), .020, surface);
    });
    return { points: [...points.values()], border, light: [0, 1].map(shading), hems: [0, 1].map(hem), folds };
  }
  // A sleeve cut off near the shoulder ends where the skin divides between
  // chest, blade and arm, and each point of its hem takes its own share.
  // Give every point there the place its neighbours would carry it to, with
  // the shape of a raised arm in it, and keep it outside the skin it lay on.
  function hem(side) {
    const { x, y, z } = anchors[side], ids = [], amount = [], held = [], starts = [0], to = [], share = [];
    const at = i => original.subarray(3 * i, 3 * i + 3), near = [];
    for (let i = 0; i < position.count; i++) {
      const [a, b, c] = at(i), distance = Math.hypot(a - x, b - y, c - z);
      if (distance < (skin ? .32 : .24) && a * Math.sign(x) > .6 * Math.abs(x) && depth[i] < .09) near.push(i);
      const weight = (1 - MathUtils.smoothstep(distance, .17, .2)) * (1 - MathUtils.smoothstep(depth[i], .02, .06))
        * MathUtils.smoothstep(a * Math.sign(x), .6 * Math.abs(x), .8 * Math.abs(x));
      // Farther down the hem goes with the upper arm alone, and only has to stay off the skin.
      const hold = skin && depth[i] < .06 && a * Math.sign(x) > .8 * Math.abs(x) ? 1 - MathUtils.smoothstep(distance, .26, .3) : 0;
      if (weight || hold) { ids.push(i); amount.push(weight); held.push(weight ? 1 : hold); }
    }
    for (const i of ids) {
      const [a, b, c] = at(i), first = share.length;
      let sum = 0;
      for (const j of near) {
        const [d, e, f] = at(j), w = 1 - ((a - d) ** 2 + (b - e) ** 2 + (c - f) ** 2) / .022 ** 2;
        if (w > 0) { to.push(j); sum += share[share.push(w * w) - 1]; }
      }
      for (let k = first; k < share.length; k++) share[k] /= sum;
      starts.push(share.length);
    }
    return ids.length ? { ids, amount, starts, to, share, points: new Set([...to]), P: new Float64Array(3 * position.count), next: new Float64Array(3 * ids.length), clear: skin ? keepOff(ids, held, starts, to, share) : null } : null;
  }
  // Each point of the hem stays as far outside the skin under it as on a hanging arm,
  // 2 to 3 mm: behind a full arm the cut can lie a little inside the skin. Its
  // neighbours share the way out, so that the hem stays even.
  function keepOff(ids, held, starts, to, share) {
    // The arms may be up already when the first pose asks for this.
    const { geometry, morphTargetDictionary: names = {} } = skin, morphTargetInfluences = skin.morphTargetInfluences?.slice() ?? [];
    for (const name of Object.values(RAISED)) if (names[name] !== undefined) morphTargetInfluences[names[name]] = 0;
    const nearest = triangleGrid(geometry, fittedPositions({ geometry, morphTargetInfluences }), (geometry.userData.fullIndex ?? geometry.index).array, .025);
    const p = new Vector3(), q = new Vector3(), n = new Vector3(), at = new Map(), order = new Map(ids.map((i, k) => [i, k])), push = new Float64Array(3 * ids.length);
    const under = ids.map(i => {
      const hit = nearest(p.fromArray(original, 3 * i), .03), gap = hit ? hit.triangle.getNormal(n).dot(p.sub(hit.point)) : -1;
      if (gap < -.006) return null;
      const corners = hit.ids.map(k => at.get(k) ?? at.set(k, new Vector3()).get(k));
      return { room: MathUtils.clamp(gap, .002, .003), corners, part: hit.triangle.getBarycoord(hit.point, new Vector3()).toArray() };
    });
    // How far point k of the hem at P is short of its room, and in `n` the way out.
    const short = ({ room, corners: [a, b, c], part }, P, k) => {
      n.subVectors(b, a).cross(q.subVectors(c, a)).normalize();
      q.fromArray(P, k).addScaledVector(a, -part[0]).addScaledVector(b, -part[1]).addScaledVector(c, -part[2]);
      return MathUtils.clamp(room - q.dot(n), 0, .02);
    };
    return (P, much) => {
      // Skin that goes on beneath the sleeve is drawn thinner there. Measure from its true place.
      const { attributes, morphAttributes, userData } = skin.geometry, place = userData.fullPosition ?? attributes.position;
      for (const [i, corner] of at) {
        corner.fromBufferAttribute(place, i);
        skin.morphTargetInfluences?.forEach((share, m) => { if (share) corner.addScaledVector(q.fromBufferAttribute(morphAttributes.position[m], i), share); });
        skin.applyBoneTransform(i, corner);
      }
      const out = k => under[k] ? n.multiplyScalar(much * held[k] * short(under[k], P, 3 * ids[k])) : n.setScalar(0);
      for (let pass = 0; pass < 3; pass++) {
        ids.forEach((_, k) => out(k).toArray(push, 3 * k));
        ids.forEach((i, k) => {
          for (let m = starts[k]; m < starts[k + 1]; m++) {
            const j = order.get(to[m]);
            if (j !== undefined) for (let c = 0; c < 3; c++) P[3 * i + c] += share[m] * push[3 * j + c];
          }
        });
      }
    };
  }
  function evenHem({ ids, amount, starts, to, share, points, P, next, clear }, open) {
    const o = new Float64Array(3), cut = k => original[k] + (skin ? surface.added(k) : 0);
    for (const i of points) surface.read(i, P, 3 * i);
    for (let pass = 0; pass < 3; pass++) {
      for (let n = 0; n < ids.length; n++) {
        const i = ids[n], w = amount[n] * open;
        o.fill(0);
        let x = 0, y = 0, z = 0;
        for (let k = starts[n]; k < starts[n + 1]; k++) {
          const j = to[k];
          surface.rotate(j, cut(3 * i) - cut(3 * j), cut(3 * i + 1) - cut(3 * j + 1), cut(3 * i + 2) - cut(3 * j + 2), o, 0);
          x += share[k] * (P[3 * j] + o[0]); y += share[k] * (P[3 * j + 1] + o[1]); z += share[k] * (P[3 * j + 2] + o[2]);
        }
        next[3 * n] = MathUtils.lerp(P[3 * i], x, w); next[3 * n + 1] = MathUtils.lerp(P[3 * i + 1], y, w); next[3 * n + 2] = MathUtils.lerp(P[3 * i + 2], z, w);
      }
      for (let n = 0; n < ids.length; n++) for (let c = 0; c < 3; c++) P[3 * ids[n] + c] = next[3 * n + c];
    }
    clear?.(P, MathUtils.smoothstep(open, 0, .25));
    for (const i of ids) surface.write(i, P[3 * i], P[3 * i + 1], P[3 * i + 2]);
  }
  const axis = new Vector3();
  return {
    update() {
      if (!active) return;
      position.array.set(original);
      geometry.attributes.normal.array.set(normals);
      position.needsUpdate = geometry.attributes.normal.needsUpdate = true;
      active = false;
    },
    afterPose() {
      const up = worldPoint(bones.neck_01).sub(worldPoint(bones.spine_01)).normalize();
      const rise = ['l', 'r'].map(s => {
        axis.copy(worldPoint(bones['lowerarm_' + s])).sub(worldPoint(bones['upperarm_' + s])).normalize();
        return up.dot(axis);
      });
      const open = rise.map(r => MathUtils.smoothstep(r, -.8, -.3));
      // Canvas rounds the shoulder even at rest and bridges the armpit
      // as soon as the arm starts to lift.
      const lift = jacket ? open.map(w => .18 + .82 * w) : rise.map(r => MathUtils.smoothstep(r, .32, .94));
      if (!jacket && !open[0] && !open[1]) return;
      patch ??= prepare();
      const { points, border, light, hems, folds } = patch;
      const cut = side => open[side] && hems[side];
      if (!lift[0] && !lift[1] && !cut(0) && !cut(1)) return;
      active = true;
      for (const [i, p] of border) mesh.getVertexPosition(i, p);
      for (const { i, p } of points) mesh.getVertexPosition(i, p);
      // A stretched panel bridges the crease between the deltoid and
      // chest. The relaxation distance decays at the edges of the patch.
      for (let pass = 0; pass < passes; pass++) {
        for (const { p, next, neighbours, strength, canvas, side } of points) {
          if (!lift[side]) continue;
          const pull = jacket ? MathUtils.lerp(canvas, 1, open[side]) : lift[side];
          next.setScalar(0);
          for (const q of neighbours) next.add(q);
          next.divideScalar(neighbours.size).lerp(p, 1 - .5 * strength * pull);
        }
        for (const { p, next, side } of points) if (lift[side]) p.copy(next);
      }
      const write = posedWriter(mesh);
      for (const { i, p, side } of points) if (lift[side]) write(i, p, .04);
      surface.refresh();
      for (const side of [0, 1]) if (cut(side)) evenHem(hems[side], open[side]);
      position.needsUpdate = true;
      for (const side of [0, 1]) if (lift[side]) surface.shade(light[side], lift[side]);
      for (const side of [0, 1]) folds[side](jacket ? open[side] : MathUtils.smoothstep(rise[side], .16, .68));
    },
  };
}
