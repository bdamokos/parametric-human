import { MathUtils, Matrix4, Vector3 } from 'three';

// A cuff is wider than the wrist in it. It drops until its upper side lies on
// the wrist, and hangs open below. A hanging arm wears it evenly all round.
const { smoothstep } = MathUtils;
const reach = .09, turns = 24, margin = .0012;
// How far the lower side goes along with the upper one.
const sag = .35, deepest = .022;

export function cuffRest({ skeleton, bones, root }, panels, { points, geometry: { attributes, index } }) {
  const p = new Vector3();
  return panels[0].data.map(({ side, elbow, axis, cuff }, n) => {
    const across = new Vector3(0, 0, 1).cross(axis).normalize(), front = new Vector3().crossVectors(axis, across);
    const near = (array, i, from, to, wide) => {
      p.fromArray(array, 3 * i).sub(elbow);
      const t = p.dot(axis);
      return t > from && t < to && p.addScaledVector(axis, -t).lengthSq() < wide * wide ? t : null;
    };
    // The free end of the sleeve in every layer, by its place around the arm.
    const patches = panels.map(({ mesh, data }) => {
      const { cut } = data[n], ids = [], places = [];
      for (let i = 0; i < cut.length / 3; i++) {
        const t = near(cut, i, cuff - reach, cuff + .018, .11);
        if (t === null) continue;
        ids.push(i);
        places.push(p.dot(across), p.dot(front), smoothstep(t, cuff - reach, cuff - .02), +(t > cuff - .022));
      }
      return { position: mesh.geometry.attributes.position, ids, places, kept: new Float32Array(3 * ids.length) };
    }).filter(({ ids }) => ids.length);
    const rim = patches.flatMap(({ ids, places }) => ids.flatMap((_, j) => places[4 * j + 3] ? [[places[4 * j], places[4 * j + 1]]] : []));
    const middle = [0, 1].map(a => .5 * (Math.min(...rim.map(q => q[a])) + Math.max(...rim.map(q => q[a]))));
    const inner = new Float64Array(turns).fill(Infinity);
    const turn = (x, y) => (Math.atan2(y, x) / (2 * Math.PI) + 1) % 1 * turns;
    for (const [x, y] of rim) {
      const c = Math.round(turn(x - middle[0], y - middle[1])) % turns;
      inner[c] = Math.min(inner[c], Math.hypot(x - middle[0], y - middle[1]));
    }
    const known = Array.from(inner.keys()).filter(c => inner[c] < Infinity);
    for (let c = 0; c < turns; c++) if (inner[c] === Infinity) {
      inner[c] = inner[known.reduce((best, k) => Math.abs((k - c + 1.5 * turns) % turns - turns / 2) < Math.abs((best - c + 1.5 * turns) % turns - turns / 2) ? k : best)];
    }
    const radius = (x, y) => { const c = turn(x, y), f = c % 1; return (1 - f) * inner[c | 0] + f * inner[((c | 0) + 1) % turns]; };
    // The rim runs straight from stitch to stitch, inside the round.
    const chord = Math.cos(Math.PI / known.length);
    for (let c = 0; c < turns; c++) inner[c] *= chord;
    // The wrist, which the hand can bend and the forearm can turn. Edges of its
    // skin that leave the cuff count up to where they do.
    const { skinIndex, skinWeight } = attributes, wrist = [], joints = new Map(), lower = skeleton.bones.indexOf(bones['lowerarm_' + side]);
    const blend = (i, share = 1) => [0, 1, 2, 3].map(k => ({ joint: skinIndex.getComponent(i, k), w: share * skinWeight.getComponent(i, k), at: new Vector3().fromArray(points, 3 * i) }))
      .filter(({ joint, w }) => w && joints.set(joint, new Matrix4()));
    const [from, to] = [cuff - .025, cuff + .008], along = new Map();
    for (let i = 0; i < points.length / 3; i++) {
      const t = near(points, i, from - .05, to + .05, .06);
      if (t === null) continue;
      along.set(i, t);
      if (t > from && t < to) wrist.push(blend(i));
    }
    for (let k = 0; k < index.count; k++) {
      const a = index.getX(k), b = index.getX(k % 3 < 2 ? k + 1 : k - 2), s = along.get(a), t = along.get(b);
      if (s < t) for (const end of [from, to]) if (s < end && t > end) wrist.push([...blend(a, (t - end) / (t - s)), ...blend(b, (end - s) / (t - s))]);
    }
    const bind = new Matrix4(), down = new Vector3(), sideways = new Vector3(), spot = new Vector3(), places = new Float64Array(2 * wrist.length);
    let resting = false;
    return {
      hang() {
        bind.multiplyMatrices(skeleton.bones[lower].matrixWorld, skeleton.boneInverses[lower]).invert();
        down.set(0, -1, 0).transformDirection(root.matrixWorld).transformDirection(bind);
        down.addScaledVector(axis, -down.dot(axis));
        const lies = smoothstep(down.length(), .08, .5);
        if (!lies || !wrist.length || !rim.length) return;
        down.normalize();
        sideways.crossVectors(axis, down);
        const [dx, dy, sx, sy] = [down.dot(across), down.dot(front), sideways.dot(across), sideways.dot(front)];
        for (const [j, m] of joints) m.multiplyMatrices(skeleton.bones[j].matrixWorld, skeleton.boneInverses[j]).premultiply(bind);
        wrist.forEach((blend, k) => {
          spot.set(0, 0, 0);
          for (const { joint, w, at } of blend) spot.addScaledVector(p.copy(at).applyMatrix4(joints.get(joint)), w);
          spot.sub(elbow);
          const x = spot.dot(across) - middle[0], y = spot.dot(front) - middle[1];
          places[2 * k] = x * dx + y * dy;
          places[2 * k + 1] = x * sx + y * sy;
        });
        const top = radius(-dx, -dy), narrow = (1 - sag) / (top + radius(dx, dy));
        // How deep the wrist is in the cloth when the upper side drops this far.
        const depth = drop => {
          let most = -Infinity;
          for (let k = 0; k < places.length; k += 2) {
            const d = (places[k] - drop * (1 - narrow * top)) / (1 - drop * narrow), s = places[k + 1] / (1 + .8 * drop * narrow);
            most = Math.max(most, Math.hypot(d, s) - radius(d * dx + s * sx, d * dy + s * sy));
          }
          return most;
        };
        const allowed = Math.max(-margin, depth(0));
        let drop = 0;
        for (let step = deepest / 2; step > .0002; step /= 2) if (depth(drop + step) <= allowed) drop += step;
        drop *= lies;
        if (drop < .0002) return;
        resting = true;
        for (const { position, ids, places, kept } of patches) {
          const a = position.array;
          for (let j = 0, e = 0, q = 0; j < ids.length; j++, e += 3, q += 4) {
            const i = 3 * ids[j], x = places[q] - middle[0], y = places[q + 1] - middle[1], w = places[q + 2];
            const u = w * drop * (1 - narrow * (x * dx + y * dy + top)), v = w * .8 * drop * narrow * (x * sx + y * sy);
            kept[e] = a[i]; kept[e + 1] = a[i + 1]; kept[e + 2] = a[i + 2];
            a[i] += u * down.x + v * sideways.x;
            a[i + 1] += u * down.y + v * sideways.y;
            a[i + 2] += u * down.z + v * sideways.z;
          }
          position.needsUpdate = true;
        }
      },
      release() {
        if (!resting) return;
        resting = false;
        for (const { position, ids, kept } of patches) {
          for (let j = 0, e = 0; j < ids.length; j++, e += 3) position.array.set(kept.subarray(e, e + 3), 3 * ids[j]);
          position.needsUpdate = true;
        }
      },
    };
  });
}
