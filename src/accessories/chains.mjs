// Chains that lie on a figure as skinned meshes and hang by gravity when it
// leans. Standing, the mesh keeps the skin weights it was fitted with. From 15
// degrees of lean it goes over to the solved chain, on a small skeleton of its
// nodes, and it goes back when the figure stands up.
import { Bone, Group, MathUtils, Matrix4, Quaternion, Skeleton, Uint16BufferAttribute, Float32BufferAttribute, BufferGeometry, Vector3 } from 'three';
import { hangingFor } from '../shared/hanging.mjs';

const { clamp, degToRad, smoothstep } = MathUtils;

// Each of the `strands` is a chain { nodes, closed, length, held, room, load,
// pendant }. Its `nodes` are { s, at, weights, raise, out }: how far along the chain, the place
// in metres of the socket, the shares of the joints that carry it on the
// standing figure, how `lift` moves it, and the way out of the skin. `room` is
// the radius in metres. `pieces` are { mesh, places, strand }, where `places` has
// `s` for each vertex, or NaN for what hangs from `pendant.node`, and `strand` the
// chain it belongs to. Parts reach this through `hangs`.
export function wearsChain(figure, { anchor, strands, pieces, turning, contacts }) {
  const record = hangingFor(figure), { bones, boneInverses } = figure.skeleton, nodes = strands.flatMap(strand => strand.nodes), n = nodes.length;
  // Where the nodes of each strand begin, and the bone of its pendant.
  let all = 0, extra = n;
  const starts = strands.map(strand => (all += strand.nodes.length) - strand.nodes.length), hooks = strands.map(({ pendant }) => pendant ? extra++ : -1);
  const into = anchor.matrixWorld.clone().invert(), upright = anchor.getWorldQuaternion(new Quaternion());
  const places = nodes.map(({ at }) => at.clone().applyMatrix4(anchor.matrixWorld));
  const lift = [0, 0], up = new Vector3(), p = new Vector3(), m = new Matrix4(), q = new Quaternion(), sum = new Quaternion(), spot = new Vector3(), stretch = new Vector3();
  const joints = [...new Set(nodes.flatMap(({ weights }) => [...weights.keys()]))], slots = new Map(joints.map((joint, k) => [joint, k]));
  const now = joints.map(() => ({ matrix: new Matrix4(), turn: new Quaternion() })), shares = nodes.map(({ weights }) => [...weights].map(([joint, w]) => [slots.get(joint), w]));

  // The nodes as the skin of the standing figure takes them.
  function shape(from, points, turns) {
    now.forEach((one, k) => {
      one.matrix.multiplyMatrices(bones[joints[k]].matrixWorld, boneInverses[joints[k]]).decompose(spot, one.turn, stretch);
      if (k && now[0].turn.dot(one.turn) < 0) one.turn.set(-one.turn.x, -one.turn.y, -one.turn.z, -one.turn.w);
    });
    for (let j = 0; j < turns.length; j++) {
      const i = from + j, { raise } = nodes[i];
      p.copy(places[i]);
      raise?.forEach((way, side) => p.addScaledVector(way, .001 * lift[side]));
      up.set(0, 0, 0);
      sum.set(0, 0, 0, 0);
      let total = 0;
      for (const [k, w] of shares[i]) {
        up.addScaledVector(spot.copy(p).applyMatrix4(now[k].matrix), w);
        const { turn } = now[k];
        sum.set(sum.x + w * turn.x, sum.y + w * turn.y, sum.z + w * turn.z, sum.w + w * turn.w);
        total += w;
      }
      up.divideScalar(total).toArray(points, 3 * j);
      turns[j].copy(sum.normalize()).multiply(upright);
    }
  }
  const lean = () => {
    up.set(0, 1, 0).applyQuaternion(q.copy(upright).invert()).applyQuaternion(anchor.getWorldQuaternion(sum));
    return Math.acos(clamp(up.y, -1, 1));
  };
  const gravity = figure.gravity;
  const followsField = gravity && (gravity.x || gravity.z || gravity.y >= 0);
  const mix = () => record.moving || followsField ? 1 : Math.max(smoothstep(lean(), degToRad(15), degToRad(30)), turning?.() ?? 0);

  // A bone for each node and one for the pendant, all in the space of the socket.
  const group = new Group(), carriers = Array.from({ length: extra }, (_, i) => Object.assign(new Bone(), { name: 'chain_node_' + i, matrixAutoUpdate: false }));
  group.name = 'hanging_chain';
  group.add(...carriers);
  let skeleton = null, bound = null, on = false;
  function bind() {
    skeleton = new Skeleton(carriers, carriers.map(() => into.clone()));
    bound = pieces.map(({ mesh, places, strand }) => {
      const source = mesh.geometry, count = source.attributes.position.count, ids = new Uint16Array(4 * count), weights = new Float32Array(4 * count);
      for (let v = 0; v < count; v++) {
        const which = strand?.[v] ?? 0, { nodes, closed, length } = strands[which], from = starts[which], n = nodes.length;
        if (Number.isNaN(places[v])) { ids[4 * v] = hooks[which]; weights[4 * v] = 1; continue; }
        let i = 0;
        while (i < n - 1 && nodes[i + 1].s <= places[v]) i++;
        const last = i === n - 1, end = last ? closed ? length : nodes[i].s + 1 : nodes[i + 1].s, f = clamp((places[v] - nodes[i].s) / (end - nodes[i].s), 0, 1);
        ids[4 * v] = from + i; ids[4 * v + 1] = from + (last ? closed ? 0 : i : i + 1);
        weights[4 * v] = 1 - f; weights[4 * v + 1] = f;
      }
      const geometry = new BufferGeometry();
      Object.assign(geometry, { name: source.name, userData: source.userData, index: source.index, morphAttributes: source.morphAttributes, morphTargetsRelative: source.morphTargetsRelative });
      geometry.attributes = { ...source.attributes, skinIndex: new Uint16BufferAttribute(ids, 4), skinWeight: new Float32BufferAttribute(weights, 4) };
      return { mesh, source, geometry };
    });
  }
  function dress(mesh, geometry, skin) {
    mesh.geometry = geometry;
    mesh.bind(skin, mesh.bindMatrix);
    mesh.updateMatrixWorld(true);
  }
  const lifted = () => {
    for (const { mesh } of pieces) {
      mesh.morphTargetInfluences?.splice(0, 2, ...on ? [0, 0] : lift);
      // A solved chain already lies on the skin of a raised arm.
      if (on) mesh.morphTargetInfluences?.fill(0, 2);
    }
  };
  function awake(active) {
    if (active === on) return;
    on = active;
    if (active && !bound) {
      bind();
      // The chain and what hangs from it were laid on the exact skin and clothes, and
      // the field of the trunk is rounder. So where they lay is where they touch.
      const [contact] = contacts;
      if (contact?.rest) {
        // Elsewhere it keeps the room that its zip, its pendant or another chain gave it.
        chains.forEach(({ body: { radius } }, k) => radius.forEach((least, i) => {
          const lay = contact.rest(places[starts[k] + i]);
          snug[starts[k] + i] = clamp(lay, -.012, least + .004);
          radius[i] = clamp(lay, least, least + .004);
        }));
        for (const { body } of drops) for (const part of body.outline) {
          p.copy(part.at).add(body.pivot).applyMatrix4(m.copy(into).invert());
          part.radius = .0004;
          part.snug = clamp(contact.rest(p), -.03, .0024);
          // The chain carries the bail. A turn of the pendant can't lift it.
          if (part.at.length() < .006) part.radius = part.snug = -.03;
        }
      }
    }
    if (active) anchor.add(group); else group.removeFromParent();
    for (const { mesh, source, geometry } of bound) active ? dress(mesh, geometry, skeleton) : dress(mesh, source, figure.skeleton);
    lifted();
  }
  const { solver } = record, snug = Float64Array.from(strands.flatMap(({ nodes, room }) => nodes.map(() => room)));
  // Each keeps clear of the ones before it.
  const chains = [];
  strands.forEach(({ nodes, closed, held, room, load }, k) => chains.push(solver.add({ kind: 'chain', stiffness: .92, beside: chains.map((chain, j) => ({ chain, gap: room + strands[j].room })), anchor, closed, held, load, contacts, mix, snug: i => snug[starts[k] + i], hold: { up: new Vector3(0, 1, 0).applyQuaternion(upright.clone().invert()),
      // The nape carries a chain. What a pendant pulls down in front swings.
      loose: i => load?.length ? smoothstep(Math.min(i, nodes.length - i) * 2 / nodes.length, .1, .8) : 0 },
    rest: nodes.map(({ at }) => at), faces: nodes.every(({ out }) => out) ? nodes.map(({ out }) => out) : undefined, radius: nodes.map(() => room),
    target: carriers.slice(starts[k], starts[k] + nodes.length), shape: (points, turns) => shape(starts[k], points, turns), awake: k ? undefined : awake })));
  const drops = strands.flatMap(({ pendant }, k) => pendant ? [solver.add({ anchor, parent: chains[k], target: carriers[hooks[k]], contacts, ...pendant })] : []);
  return {
    chains, drops,
    get awake() { return on; },
    // How far the arms and the head raise each side of the skinned chain, in mm.
    lift(values) { lift.splice(0, 2, ...values); lifted(); },
    remove() {
      awake(false);
      for (const one of [...drops, ...chains]) one.remove();
      for (const { geometry } of bound ?? []) {
        // The other buffers belong to the mesh.
        const { skinIndex, skinWeight } = geometry.attributes;
        geometry.index = null;
        geometry.attributes = { skinIndex, skinWeight };
        geometry.morphAttributes = {};
        geometry.dispose();
      }
      skeleton?.dispose();
    },
  };
}
