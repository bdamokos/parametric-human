// The joints of a figure at evenly spaced moments of a clip. Solving a pose
// takes longer than a picture should, so a clip is solved once, and every joint
// turns part of the way from one moment to the next.
import { Matrix4, Quaternion, Vector3 } from 'three';

// Compare the style after recipe resolution. The colour and the level of
// detail can change without replacing the silhouette during a handover.
export function hairStyle(human) {
  const hair = human.recipe?.hair;
  return typeof hair === 'string' ? hair : hair?.id ?? null;
}

export const snap = joints => joints.map(({ position, quaternion }) => ({ at: position.clone(), turn: quaternion.clone() }));
export const mix = (joints, a, b, share) => joints.forEach(({ position, quaternion }, j) => {
  position.lerpVectors(a[j].at, b[j].at, share);
  quaternion.slerpQuaternions(a[j].turn, b[j].turn, share);
});
// Where something lies in the world, or in the space that `to` leads to.
export function lying(world, to) {
  const at = new Vector3(), turn = new Quaternion();
  new Matrix4().multiplyMatrices(to, world).decompose(at, turn, new Vector3());
  return { at, turn };
}

// A joint that keeps still is kept once.
function pack(rows, size, Kind) {
  const moving = Array.from({ length: rows[0].length / size }, (_, j) => j).filter(j => rows.some(row => row.slice(size * j, size * j + size).some((v, k) => Math.abs(v - rows[0][size * j + k]) > (Kind === Int16Array ? 1 : 1e-5))));
  return { first: Kind.from(rows[0]), moving: Uint16Array.from(moving), data: Kind.from(rows.flatMap(row => moving.flatMap(j => row.slice(size * j, size * j + size)))) };
}
function unpack({ first, moving, data }, size, f) {
  const row = Array.from(first);
  moving.forEach((j, i) => { for (let k = 0; k < size; k++) row[size * j + k] = data[size * (f * moving.length + i) + k]; });
  return row;
}
export const packKeys = list => ({
  count: list.length,
  turns: pack(list.map(keys => keys.flatMap(({ turn }) => turn.toArray().map(v => Math.round(32767 * v)))), 4, Int16Array),
  places: pack(list.map(keys => keys.flatMap(({ at }) => at.toArray())), 3, Float32Array),
});
const unpackKeys = ({ count, turns, places }) => Array.from({ length: count }, (_, f) => {
  const turn = unpack(turns, 4, f), at = unpack(places, 3, f);
  return Array.from({ length: at.length / 3 }, (_, j) => ({ at: new Vector3().fromArray(at, 3 * j), turn: new Quaternion().fromArray(turn, 4 * j).normalize() }));
});

// The clips that somebody was baked with, for the full figure. Figure and
// things lie in the member's own space, so there is no `place` to go from.
export function bakedClips({ name: who, bones: names, clips }, { root, skeleton }, things) {
  const kept = Object.entries(clips).filter(([, { keys }]) => keys);
  if (!kept.length) return {};
  const bones = names.map(name => {
    const bone = skeleton.bones.find(each => each.name === name);
    if (!bone) throw new RangeError(`The figure has no joint ${name}. Assemble the recipe that ${who} was baked from`);
    return bone;
  }), joints = [...bones, root, ...things], inner = new Matrix4(), one = new Vector3(1, 1, 1);
  return Object.fromEntries(kept.map(([name, { duration, loop, settle, steps, keys }]) => {
    const list = unpackKeys(keys), spans = loop ? list.length : list.length - 1;
    if (list[0].length !== joints.length) throw new RangeError(`${who} was baked with ${list[0].length - bones.length - 1} \`things\``);
    return [name, {
      settle, steps, home: true, baked: true,
      pose(_, t) {
        const f = t / duration * spans, i = Math.min(spans - 1, Math.floor(f));
        mix(joints, list[i], list[(i + 1) % list.length], f - i);
        for (const thing of things) if (thing.parent) {
          thing.parent.updateWorldMatrix(true, false);
          const { at, turn } = lying(inner.compose(thing.position, thing.quaternion, one), thing.parent.matrixWorld.clone().invert());
          thing.position.copy(at);
          thing.quaternion.copy(turn);
        }
      },
    }];
  }));
}
