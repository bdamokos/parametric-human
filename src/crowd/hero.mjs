// The full figure that takes over from a member of a crowd. It gets ready out of
// sight, one step of cloth and hair per picture, and fades in when it moves as
// its double does.
import { Group, Matrix4, Quaternion, Vector3 } from 'three';
import { sendAhead } from './ahead.mjs';
import { createFlow } from './flow.mjs';

const up = new Vector3(0, 1, 0), whole = new Vector3(1, 1, 1);
// Seconds of the fade when the member is close already, and how far from the
// size at which it starts the figure begins to get ready.
const fadeIn = .25, early = .75, fastest = 12;

// `moments(seconds)` lists what the member plays: { clip, at, share }, the
// newest first. `stage` is what the crowd was last drawn with, if it was.
export function createHero(root, member, human, { clips, read, things, height, band, moments, stage: known }) {
  const seat = new Group(), inner = new Matrix4(), spot = new Vector3(), turn = new Quaternion(), casters = [], { bones } = human.skeleton;
  const settles = Math.max(0, ...Object.values(clips).map(clip => clip.settle ?? 0)), rate = Math.max(...Object.values(clips).map(clip => clip.steps ?? 60));
  let last = NaN, start = NaN, end = NaN, ran = 0, cover = 0;
  seat.name = 'Crowd_figure';
  seat.matrixAutoUpdate = false;
  seat.visible = false;
  seat.add(human.root);
  root.add(seat);
  // Things that a clip moves on its own keep the space they stand in.
  const holders = things.filter(thing => { let o = thing; while (o && o !== human.root) o = o.parent; return !o; }).map(thing => {
    const holder = new Group(), { parent } = thing;
    parent?.updateWorldMatrix(true, false);
    if (parent) holder.matrix.copy(parent.matrixWorld);
    holder.matrixAutoUpdate = false;
    seat.add(holder.add(thing));
    return { holder, thing, parent };
  });
  for (const o of [human.root, ...things]) o.traverse(object => { if (object.castShadow) casters.push(object); });
  const cast = on => { for (const mesh of casters) mesh.castShadow = on; };
  cast(false);

  // From where a clip leaves the figure to the member's own place.
  const home = ({ clip, at }, to) => {
    const { place: { origin, drift, turn } } = member.person.clips[clip];
    return to.makeRotationY(turn).multiply(inner.makeTranslation(-origin[0] - drift[0] * at, 0, -origin[1] - drift[1] * at));
  };
  const pelvis = human.bones.pelvis ?? bones[0], from = bones.map(() => ({ position: new Vector3(), turn: new Quaternion() })), hips = [new Matrix4(), new Matrix4()];
  // Two clips at once: turn every joint part of the way, and bring the hips
  // along in the member's own space.
  function blend([now, before]) {
    clips[before.clip].pose(human, before.at);
    human.root.updateMatrixWorld(true);
    home(before, hips[0]).multiply(pelvis.matrixWorld);
    bones.forEach((bone, i) => { from[i].position.copy(bone.position); from[i].turn.copy(bone.quaternion); });
    clips[now.clip].pose(human, now.at);
    human.root.updateMatrixWorld(true);
    home(now, seat.matrix);
    hips[1].multiplyMatrices(seat.matrix, pelvis.matrixWorld).decompose(spot, turn, new Vector3());
    const [place, facing] = [spot.clone(), turn.clone()];
    hips[0].decompose(spot, turn, new Vector3());
    bones.forEach((bone, i) => {
      bone.position.lerpVectors(from[i].position, bone.position, now.share);
      bone.quaternion.slerp(from[i].turn, 1 - now.share);
    });
    hips[0].compose(spot.lerp(place, now.share), turn.slerp(facing, now.share), whole);
    inner.multiplyMatrices(seat.matrix, pelvis.parent.matrixWorld).invert().multiply(hips[0]).decompose(pelvis.position, pelvis.quaternion, new Vector3());
  }
  // Where the member was a moment before the picture: on its way from the last
  // one, or as far back as it walks in that time.
  const was = new Vector3(), ago = seconds => {
    if (!(seconds < end)) return spot.copy(member.position);
    if (seconds >= start) return spot.lerpVectors(was, member.position, (seconds - start) / (end - start));
    return spot.set(0, 0, (seconds - end) * member.person.clips[member.clip].speed * member.rate).applyAxisAngle(up, member.heading).add(member.position);
  };
  function put(seconds) {
    const list = moments(seconds);
    // Solvers for the feet work in world space, so pose the figure on its own.
    human.root.removeFromParent();
    for (const { holder } of holders) {
      holder.removeFromParent();
      holder.matrixWorld.copy(holder.matrix);
    }
    if (list.length > 1) blend(list);
    else {
      clips[list[0].clip].pose(human, list[0].at);
      home(list[0], seat.matrix);
    }
    seat.add(human.root);
    seat.matrix.premultiply(inner.makeRotationY(member.heading).setPosition(ago(seconds)));
    seat.matrixWorld.multiplyMatrices(root.matrixWorld, seat.matrix);
    human.root.updateMatrixWorld(true);
    for (const { holder, thing } of holders) {
      seat.add(holder);
      holder.matrixWorld.multiplyMatrices(seat.matrixWorld, holder.matrix);
      thing.updateMatrixWorld(true);
    }
  }
  let sent = false;
  // Cloth and hair move where the figure moves: across the scene.
  const flow = settles ? createFlow(human, put) : null, ahead = sendAhead([human.root, ...things], known);
  flow?.prepare();

  return {
    human, seat,
    // Bring the figure to a moment and return how much of it is seen. `wait`
    // gets it ready at once, however long that takes.
    follow(seconds, { pixels, inView, wait, stage }) {
      const target = Math.max(0, Math.min(1, (pixels / height - 1 + band / 2) / band)), near = pixels > early * height * (1 - band / 2);
      const able = read || moments(seconds).every(({ clip }) => clips[clip]);
      seat.visible = false;
      if (!near || !able) ran = cover = 0;
      if (!near || !able || !inView || wait && !target) return 0;
      const gap = seconds - last, dt = gap >= 0 && gap < 1 ? gap : 0;
      last = seconds;
      if (read) member.pose = read();
      else if (flow) {
        // Somebody set down elsewhere doesn't sweep there.
        if (was.distanceTo(member.position) > fastest * dt + .1 || wait && ran < settles) flow.restart();
        start = flow.follows(seconds) ? end : NaN;
        end = seconds;
        if (wait) {
          flow.reach(seconds, settles, rate);
          ran = settles;
        } else {
          flow.step(seconds);
          ran += dt;
        }
        was.copy(member.position);
      } else put(seconds);
      if (wait || !stage && ran >= settles) sent = true;
      if (sent) ahead.finish();
      else sent = !!stage && ahead.next(stage);
      if (!sent) {
        cast(seat.visible = !!stage);
        return 0;
      }
      if (ran >= settles - 1e-6) cover = wait ? target : Math.min(target, cover + dt / fadeIn);
      seat.visible = cover > 0;
      cast(cover >= .5);
      return cover;
    },
    release() {
      ahead.finish();
      flow?.dispose();
      for (const clip of Object.values(clips)) clip.dispose?.();
      cast(true);
      seat.remove(human.root);
      for (const { thing, parent } of holders) parent ? parent.add(thing) : thing.removeFromParent();
      seat.removeFromParent();
      if (read) member.pose = null;
    },
  };
}
