// A bending tube round a leg or a forearm and hand. A place on it is an angle
// (0 in front or at the palm, a quarter turn towards the figure's left), a
// distance down the limb in metres and a height above the centre line.
import { Matrix4 } from 'three';
import { Field, angleOf, clamp, gather, lerp, pose, smooth, tau, vec } from './field.mjs';

const { abs, floor, sin, cos } = Math;
export const step = .005, columns = 96;
const p = vec(), q = vec();

export class Limb {
  /**
   * `joints` are three or four names down the limb. The tube runs from `from` to
   * `to` metres, counted from the second one, and turns within `reach` metres of
   * each inner joint. `front(name)` is the direction of angle 0 at a joint of the
   * rest pose, `lead` the joint that turns each stretch, and `on` says which
   * joints carry the surfaces measured here, up to `far` metres from the line.
   */
  constructor(figure, { joints, tip, from, to, reach, front, turns, on, radius = .3, far = .25, kinds }) {
    Object.assign(this, { figure, joints, from, to, reach, turns, far });
    this.field = new Field(columns, Math.ceil((to - from) / step) + 1);
    figure.root.updateMatrixWorld(true);
    const at = name => vec().setFromMatrixPosition(figure.bones[name].matrixWorld);
    this.tip = tip && at(joints.at(-1)).add(tip).applyMatrix4(new Matrix4().copy(figure.bones[joints.at(-1)].matrixWorld).invert());
    this.fronts = turns.map(({ bone }) => front.clone().transformDirection(new Matrix4().copy(figure.bones[bone].matrixWorld).invert()));
    this.pieces = gather(figure, { centre: at(joints[1]).lerp(at(joints[2]), clamp((from + to) / 2 / at(joints[1]).distanceTo(at(joints[2])))), radius, joints: on, kind: kinds });
    const { bones } = figure.skeleton;
    this.number = Object.fromEntries(bones.map((bone, i) => [bone.name, i]));
    this.scale = at(joints[1]).distanceTo(at(joints[2]));
    this.frames = Array.from({ length: this.field.rows }, () => ({ o: vec(), down: vec(), front: vec(), left: vec() }));
    this.locate = this.locate.bind(this);
  }

  /** Take up the present pose: the centre line and all surfaces round it. */
  pose() {
    const { figure, joints, reach, frames, turns, fronts } = this;
    figure.root.updateMatrixWorld(true);
    const at = joints.map(name => vec().setFromMatrixPosition(figure.bones[name].matrixWorld));
    if (this.tip) at.push(this.tip.clone().applyMatrix4(figure.bones[joints.at(-1)].matrixWorld));
    const ways = at.slice(1).map((point, i) => point.clone().sub(at[i]).normalize());
    // The distance down the line of every joint, 0 at the second.
    const along = [-at[1].distanceTo(at[0]), 0];
    for (let i = 2; i < at.length; i++) along.push(along[i - 1] + at[i].distanceTo(at[i - 1]));
    const facing = fronts.map((way, i) => way.clone().transformDirection(figure.bones[turns[i].bone].matrixWorld));
    frames.forEach((frame, row) => {
      const s = this.from + row * step;
      let k = 0;
      while (k < ways.length - 1 && s > along[k + 1]) k++;
      frame.o.copy(at[k]).addScaledVector(ways[k], s - along[k]);
      frame.down.copy(ways[k]);
      for (let j = 1; j < ways.length; j++) {
        const r = reach[j - 1], t = (s - along[j] + r) / (2 * r);
        if (t <= 0 || t >= 1) continue;
        const a = q.copy(at[j]).addScaledVector(ways[j - 1], -r), b = p.copy(at[j]).addScaledVector(ways[j], r);
        frame.o.copy(a).multiplyScalar((1 - t) ** 2).addScaledVector(at[j], 2 * t * (1 - t)).addScaledVector(b, t * t);
        frame.down.copy(ways[j - 1]).lerp(ways[j], smooth(t)).normalize();
      }
      frame.front.copy(facing[0]);
      for (let j = 1; j < turns.length; j++) frame.front.lerp(facing[j], smooth(s, turns[j].from, turns[j].to));
      frame.front.addScaledVector(frame.down, -frame.front.dot(frame.down)).normalize();
      frame.left.crossVectors(frame.front, frame.down).normalize();
    });
    pose(this.pieces);
    this.maps = {};
    return this;
  }

  // Column, row and distance of a point.
  locate(x, y, z, out) {
    const { frames, field, far } = this;
    let best = Infinity, last = 0;
    for (let k = 0; k < frames.length; k++) {
      const { o, down } = frames[k], f = (x - o.x) * down.x + (y - o.y) * down.y + (z - o.z) * down.z;
      if (k && last >= 0 && f < 0) {
        const t = last / (last - f), a = frames[k - 1], ox = lerp(a.o.x, o.x, t), oy = lerp(a.o.y, o.y, t), oz = lerp(a.o.z, o.z, t);
        const dx = x - ox, dy = y - oy, dz = z - oz, r = Math.hypot(dx, dy, dz);
        if (r < best) {
          best = r;
          const { front, left } = t < .5 ? a : frames[k];
          out[0] = angleOf(dx * left.x + dy * left.y + dz * left.z, dx * front.x + dy * front.y + dz * front.z) / tau * columns;
          out[1] = k - 1 + t;
          out[2] = r;
        }
      }
      last = f;
    }
    if (best > far) return false;
    out[0] = field.column(out[0]);
    return true;
  }

  /** The surfaces of some kinds, furthest out or nearest in with `least`. */
  draw(kinds, least = false) {
    const key = kinds.join() + least;
    return this.maps[key] ??= this.field.draw(this.pieces.filter(({ what }) => kinds.includes(what)), this.locate, this.field.map(least ? 9 : 0), least);
  }

  row(s) { return (s - this.from) / step; }
  read(map, angle, s) { return this.field.at(map, angle / tau * columns, this.row(s)); }

  /** The point at an angle, a distance down and a height, into `out`. */
  place(angle, s, r, out) {
    const { frames } = this, v = clamp(this.row(s), 0, frames.length - 1.001), k = floor(v), t = v - k, a = frames[k], b = frames[k + 1], x = sin(angle), z = cos(angle);
    out.lerpVectors(a.o, b.o, t);
    p.lerpVectors(a.front, b.front, t).multiplyScalar(z).addScaledVector(q.lerpVectors(a.left, b.left, t), x).normalize();
    return out.addScaledVector(p, r);
  }

  /** A frame on a surface: x round the limb to the left, y up it and z out of it. */
  stand(map, angle, s, lift, turn = 0) {
    const point = this.place(angle, s, this.read(map, angle, s) + lift, vec()), e = .006;
    const across = this.place(angle + .12, s, this.read(map, angle + .12, s) + lift, vec()).sub(this.place(angle - .12, s, this.read(map, angle - .12, s) + lift, vec()));
    const up = this.place(angle, s - e, this.read(map, angle, s - e) + lift, vec()).sub(this.place(angle, s + e, this.read(map, angle, s + e) + lift, vec())).normalize();
    const out = across.cross(up).normalize(), side = up.clone().cross(out).normalize();
    const matrix = new Matrix4().makeBasis(side, up, out);
    if (turn) matrix.multiply(new Matrix4().makeRotationZ(turn));
    return matrix.setPosition(point);
  }

  // A tight wrap over what is measured, with room for the detail between cells.
  wrap(map, { passes = 14, across = 1, along = 1, gap = .001 } = {}) {
    const { field } = this, sheet = field.taut(field.fill(Float32Array.from(map)), passes, across, along);
    for (let k = 0; k < sheet.length; k++) sheet[k] += gap;
    return sheet;
  }
}

/** How thick a strip `half` wide on both sides of a line is felt at a distance. */
export const ridge = (distance, half, soft = .004) => 1 - smooth(abs(distance), half, half + soft);
