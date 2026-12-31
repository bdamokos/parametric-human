// The full figure that takes over from a member of a crowd. It gets ready out of
// sight, a few steps of cloth and hair per picture, and fades in when it moves
// as its double does. Once its clip has gone round, the cloth of that round is
// shown again for as long as the figure keeps going the same way.
import { Group, Matrix4, Quaternion, Vector3 } from 'three';
import { motionStates } from '../shared/cloth.mjs';
import { wornAs } from '../shared/worn.mjs';
import { sendAhead } from './ahead.mjs';
import { laidOver } from './cloth.mjs';
import { createDetail } from './detail.mjs';
import { createDrape } from './drape.mjs';
import { liveFace } from './face.mjs';
import { createFlow } from './flow.mjs';
import { turnFigure } from './look.mjs';
import { overClothes } from './over.mjs';
import { createRehearsal } from './rehearse.mjs';
import { createTapes } from './tape.mjs';
import { createVeil } from './veil.mjs';

const up = new Vector3(0, 1, 0), whole = new Vector3(1, 1, 1);
// Seconds in which one figure takes over from the other, at the soonest, and in
// which cloth goes from one way of moving to another. A figure begins to get
// ready at `early` of the size at which it takes over.
const fade = 1, change = .25, early = .75, fastest = 12;
// A figure is some thirty meshes, and each would go into every shadow map. Up to
// this many times the size at which it takes over, the one mesh of its double
// goes there instead.
const lent = 1.5;
// Milliseconds a picture for steps that nobody sees.
const slice = 4;
// Cloth hangs otherwise when the figure's speed in m/s or its heading runs this
// far ahead of what they were on average lately.
const sudden = .3, lately = .3;

// `moments(seconds)` lists what the member plays: { clip, at, share }, the
// newest first. `stage` is what the crowd was last drawn with, if it was. With
// `lends` the double casts the shadow until the figure fills the picture.
export function createHero(root, member, human, { clips, read, things, height, band, moments, lends = false, stage: known }) {
  const seat = new Group(), inner = new Matrix4(), spot = new Vector3(), turn = new Quaternion(), casters = [], veil = createVeil(), { bones } = human.skeleton;
  const settles = Math.max(0, ...Object.values(clips).map(clip => clip.settle ?? 0)), rate = Math.max(...Object.values(clips).map(clip => clip.steps ?? 60));
  const left = { position: human.root.position.clone(), turn: human.root.quaternion.clone() };
  let last = NaN, start = NaN, end = NaN, ran = 0, cover = 0;
  seat.name = 'Crowd_figure';
  seat.matrixAutoUpdate = false;
  seat.visible = false;
  seat.add(human.root, veil.mesh);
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
  // The skin of a hand seen from afar can wait until its fingers have turned a
  // little further: this many radians for a figure one pixel tall.
  const bends = 70, hands = human.lod.flat().filter(({ geometry }) => geometry?.userData.rounded);
  let stillness = 0;
  const cast = on => { for (const mesh of casters) mesh.castShadow = on; };
  cast(false);

  // From where a clip leaves the figure to the member's own place.
  const home = ({ clip, at }, to) => {
    if (clips[clip].home) return to.identity();
    const { place: { origin, drift, turn } } = member.person.clips[clip];
    return to.makeRotationY(turn).multiply(inner.makeTranslation(-origin[0] - drift[0] * at, 0, -origin[1] - drift[1] * at));
  };
  // What the figure plays. When its member goes on with a clip that it doesn't
  // have, it stays in its last pose until it has faded.
  let held = [];
  const has = ({ clip }) => clips[clip], plays = seconds => {
    const list = moments(seconds).filter(has), all = list.reduce((sum, { share }) => sum + share, 0);
    return held = all ? list.map(moment => ({ ...moment, share: moment.share / all })) : held.slice(0, 1).map(moment => ({ ...moment, share: 1 }));
  };
  // The entry that a clip hands to `setPose`, if it does.
  const face = liveFace(human, human.root.name || member.person.name);
  let entry = null;
  function pose({ clip, at }) {
    const before = human.entry;
    human.entry = null;
    clips[clip].pose(human, at);
    entry = human.entry;
    human.entry ??= before;
  }
  const pelvis = human.bones.pelvis ?? bones[0], from = bones.map(() => ({ position: new Vector3(), turn: new Quaternion() })), hips = [new Matrix4(), new Matrix4()];
  // Two clips at once: turn every joint part of the way, and bring the hips
  // along in the member's own space.
  function blend([now, before]) {
    pose(before);
    human.root.updateMatrixWorld(true);
    home(before, hips[0]).multiply(pelvis.matrixWorld);
    bones.forEach((bone, i) => { from[i].position.copy(bone.position); from[i].turn.copy(bone.quaternion); });
    pose(now);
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
    human.followJoints();
  }
  // Where the member was a moment before the picture: on its way from the last
  // one, or as far back as it walks in that time.
  const was = new Vector3(), ago = seconds => {
    if (!(seconds < end)) return spot.copy(member.position);
    if (seconds >= start) return spot.lerpVectors(was, member.position, (seconds - start) / (end - start));
    return spot.set(0, 0, (seconds - end) * member.person.clips[member.clip].speed * member.rate).applyAxisAngle(up, member.heading).add(member.position);
  };
  // Solvers for the feet work in world space, so pose the figure on its own.
  function rise() {
    human.root.removeFromParent();
    for (const { holder } of holders) {
      holder.removeFromParent();
      holder.matrixWorld.copy(holder.matrix);
    }
  }
  function sit() {
    seat.add(human.root);
    human.root.updateMatrixWorld(true);
    for (const { holder, thing } of holders) {
      seat.add(holder);
      holder.matrixWorld.multiplyMatrices(seat.matrixWorld, holder.matrix);
      thing.updateMatrixWorld(true);
    }
  }
  // What it rehearses instead of what its member does.
  let scene = null;
  function put(seconds, seen = true) {
    const list = (scene?.list ?? plays)(seconds);
    for (const { userData } of hands) userData.stillness = seen ? scene ? 0 : stillness : Infinity;
    rise();
    if (list.length > 1) blend(list);
    else {
      pose(list[0]);
      home(list[0], seat.matrix);
    }
    if (scene) seat.matrix.premultiply(inner.makeTranslation(0, 0, scene.way(seconds)));
    else {
      turnFigure(human.bones, member.person.looks, member.look);
      // The face once per picture, not for every step of the cloth.
      if (!(seconds < end - 1e-6)) face(seconds, member.look, entry);
      seat.matrix.premultiply(inner.makeRotationY(member.heading).setPosition(ago(seconds)));
    }
    seat.matrixWorld.multiplyMatrices(root.matrixWorld, seat.matrix);
    sit();
  }
  // How far the speed and the heading are ahead of what they were lately.
  const speed = new Vector3(), usual = new Vector3();
  let ahead = 0, facing = NaN;
  function steady(dt, anew) {
    if (anew) {
      facing = NaN;
      ahead = 0;
      speed.copy(usual);
    } else if (dt > 0) {
      spot.subVectors(member.position, was).divideScalar(dt);
      if (Number.isNaN(facing)) {
        speed.copy(spot);
        usual.copy(spot);
      } else {
        const turned = member.heading - facing;
        ahead = (ahead + Math.atan2(Math.sin(turned), Math.cos(turned))) * Math.exp(-dt / lately);
      }
      speed.lerp(spot, -Math.expm1(-dt / .1));
      usual.lerp(spot, -Math.expm1(-dt / lately));
      facing = member.heading;
    }
    return speed.distanceTo(usual) < sudden && Math.abs(ahead) < sudden;
  }

  // Cloth and hair move where the figure moves: across the scene. The solver
  // works on the meshes that show, so the light ones have tapes of their own.
  const light = () => +!!human.lod[1]?.some(mesh => mesh.visible && !human.lod[0].includes(mesh));
  // What it wears over its clothes is laid here and not by the poses of clips.
  const over = overClothes(human), layered = !read && over.any;
  if (layered) over.hold(true);
  // The bake may have worked out the cloth of every clip already.
  const names = Object.keys(clips), ready = !read && !light() && member.person.cloth && names.every(name => clips[name].baked && member.person.clips[name].cloth);
  const flow = settles ? createFlow(human, put, !ready) : null, drape = flow && ready ? createDrape(human.lod[0], member.person, names) : null;
  const detail = createDetail([human.root, ...things], human.mouth), sender = sendAhead([human.root, ...things, veil.mesh]);
  const racks = (flow || layered) && !drape && human.lod.map(meshes => Object.assign(createTapes((flow ? meshes : laidOver(meshes)).filter(mesh => mesh.isMesh && wornAs(mesh).slot !== 'feet')), { of: {} }));
  let wardrobe = racks?.[light()];
  // The cloth stays as it is or comes from the bake. Shoes bend all the same.
  const glide = seconds => { flow.step(seconds, false); motionStates.get(human)?.tread(); };
  const tapeOf = (rack, clip) => {
    const { duration, frames, loop } = member.person.clips[clip];
    return rack.of[clip] ??= rack.tape(Math.max(frames, 8 * duration), loop);
  };
  if (known) sender.load(known);
  flow?.prepare();
  // Whoever brings no cloth along works it out while nobody looks.
  const rehearsal = read || drape || !layered && !motionStates.get(human)?.dressed ? null : createRehearsal(human, {
    clips, person: member.person, flow, over, put, settles, pose, tapes: () => {
      const rack = racks?.[light()];
      return rack && { get: clip => tapeOf(rack, clip), show(tape, at) { rack.play([{ tape, at, share: 1 }]); rack.restore(); } };
    },
    alone(work) {
      rise();
      if (work()) sit();
    },
    // Out of the scene, which moves whatever is in it with every picture.
    play(what) {
      scene = what;
      if (what) seat.removeFromParent();
      else root.add(seat);
    },
  });
  // What takes much longer the first time than ever after: the look of its
  // eyes, and how far things reach that no joint moves, which the veil asks.
  if (rehearsal) {
    for (const seconds of [0, .5, 1]) face(seconds, member.look, null);
    seat.traverse(({ isMesh, isSkinnedMesh, geometry }) => { if (isMesh && !isSkinnedMesh && !geometry.boundingSphere) geometry.computeBoundingSphere(); });
  }
  const playing = seconds => [...new Set(moments(seconds).filter(has).map(({ clip }) => clip))];
  // Whether that has its cloth, or every clip if something goes over the clothes:
  // laying it takes longer than a picture has.
  const prepared = seconds => rehearsal.ready(layered ? names : playing(seconds), light());
  // The moment of the last picture, and whether the figure needs its cloth and
  // hair to catch up with it from there on.
  let clock = 0, closing = false;
  let sent = false;
  // How much of the cloth comes from tapes, and for how long it has been
  // solved while nothing changed.
  let taped = 0, since = 0;
  // How far cloth and hair have come on their way to the present.
  let run = NaN;
  // Cloth and hair have to swing for `settles` seconds before anybody sees them.
  // They start that long ago and catch up, so it doesn't take that long.
  // The last step is `laid` on the figure unless a tape shows the cloth.
  function catchUp(seconds, dt, laid) {
    hero.swung = seconds;
    if (Number.isNaN(run)) {
      flow.restart();
      flow.step(run = seconds - settles, true, 0, false);
      // Its eyes go where they look now, not all in the picture that shows it.
      face(seconds, member.look, null);
    }
    const until = performance.now() + slice;
    for (let n = 0; run < seconds && (n < 2 * dt * rate || performance.now() < until); n++) {
      run = seconds - run < 1.5 / rate ? seconds : run + 1 / rate;
      flow.step(run, true, 0, laid && run === seconds);
    }
    if (run < seconds) return;
    ran = settles;
    run = NaN;
  }
  function swap(rack) {
    if (wardrobe === rack) return;
    wardrobe.restore();
    wardrobe = rack;
    taped = since = 0;
  }
  // The moments on tapes of what it plays.
  const onTape = seconds => plays(seconds).map(({ clip, at, share }) => ({ clip, tape: tapeOf(wardrobe, clip), at: at / member.person.clips[clip].duration, share, loop: member.person.clips[clip].loop }));
  const complete = list => list.every(({ tape }) => tape.full);
  // Lay what it wears over its clothes, from tapes if they have it: that takes
  // far longer than the rest.
  function overlay(list) {
    if (!layered) return;
    if (complete(list)) wardrobe.play([], list);
    else over.lay();
  }
  function dress(seconds, dt, calm, { wait, turn, first, shown }) {
    if (racks) swap(racks[light()]);
    const late = !wait && ran < settles, known = calm && !!racks && plays(seconds).every(({ clip }) => tapeOf(wardrobe, clip).full);
    if (wait || late) {
      wardrobe?.restore();
      taped = since = 0;
      // Whoever has cloth to solve afterwards needs a turn for that, too.
      hero.waits = late && !!racks;
      if (wait) flow.reach(seconds, settles, rate);
      else if (first && (drape || turn || !Number.isNaN(run))) {
        catchUp(seconds, dt, !known);
        if (racks) hero.solved = seconds;
      }
      if (wait) ran = settles;
    }
    if (drape) {
      if (!wait && !late) glide(seconds);
      else motionStates.get(human)?.tread();
      drape.play(plays(seconds).map(({ clip, at, share }) => ({ clip, at: at / member.person.clips[clip].duration, share })));
      return;
    }
    const list = onTape(seconds), full = list.filter(({ tape }) => tape.full);
    if (wait || late && !(known && ran >= settles)) {
      if (ran >= settles) overlay(list);
      return;
    }
    const have = full.reduce((sum, { share }) => sum + share, 0), want = calm ? have : 0;
    taped = Math.min(have, cover ? taped + Math.max(-dt / change, Math.min(dt / change, want - taped)) : want);
    // Cloth that hangs still needs no more than its clip asks for.
    const solve = taped < 1 - 1e-6, pace = clips[list[0].clip].steps ?? 60, idle = since >= settles && seconds - hero.solved < 1 / pace - 1e-3;
    hero.waits = solve && !idle;
    if (!solve) {
      glide(seconds);
      ran = settles;
      since = 0;
    } else if (turn && !idle) {
      const begin = performance.now();
      wardrobe.restore();
      const swung = flow.step(seconds, true, pace);
      if (layered && !complete(list)) over.lay();
      const took = performance.now() - begin;
      hero.cost = hero.cost ? hero.cost + .2 * (took - hero.cost) : took;
      hero.solved = seconds;
      ran = swung || cover ? ran + swung : 0;
      since = calm && swung && list.length === 1 && !taped ? since + swung : 0;
      if (since >= settles && list[0].loop) list[0].tape.record(list[0].at);
    } else {
      if (shown) glide(seconds);
      return;
    }
    const above = layered && complete(list) ? list : [];
    if (taped || above.length) wardrobe.play(taped ? full.map(({ tape, at, share }) => ({ tape, at, share: taped * share / have })) : [], above);
  }

  const hero = {
    human, seat,
    // For the crowd: whether the cloth has to be solved, how many milliseconds
    // that takes, when it was last done, and whether the GPU has everything.
    waits: false, cost: 0, solved: -Infinity, swung: NaN,
    // Whether it casts its own shadow.
    casts: false,
    get sent() { return sent; },
    get shown() { return cover > 0; },
    get behind() { return !Number.isNaN(run); },
    // Milliseconds a picture takes longer with it, by the estimate of its level.
    get price() { return Object.entries(human.level?.estimate ?? { total: 8 }).reduce((sum, [part, ms]) => (part === 'motion' || part === 'total' && human.level ? sum : sum + ms), 0); },
    // Whether it still has to send what holds a picture up, and doing so.
    get large() { return sender.large; },
    load: stage => sender.load(stage),
    // Whether the cloth of what it plays is still being worked out.
    get prepares() { return !!rehearsal && !prepared(clock); },
    // Spend a few milliseconds on that, out of sight. False if there is nothing
    // to do at the moment. Clips that it doesn't play yet wait until there is
    // `time`.
    prepare(seconds, time) {
      if (!rehearsal || hero.behind || hero.waits) return false;
      return rehearsal.next(light(), playing(seconds), cover > 0 || closing, performance.now() + slice, time);
    },
    // Bring the figure to a moment and return how much of it is seen. `wait`
    // gets it ready at once, however long that takes. Otherwise it only solves
    // its cloth in its `turn`, only catches up when it is the `first` in line,
    // only sends to the GPU when it may, and fades out again when there is no
    // `room` for it.
    follow(seconds, { pixels, inView, wait, stage, turn = true, first = true, send = true, room = true }) {
      const share = Math.max(0, Math.min(1, (pixels / height - 1 + band / 2) / band)), near = pixels > early * height * (1 - band / 2) && (room || cover > 0);
      // Once it has begun to take over it goes through with it, wherever the
      // member stops, and gives way again further off.
      const target = wait ? share : +(share > (cover ? 0 : .5));
      const all = !!read || moments(seconds).every(has), able = all || cover > 0 && held.length && !wait;
      if (hero.solved > seconds) hero.solved = -Infinity;
      clock = seconds;
      closing = false;
      room &&= all;
      seat.visible = hero.waits = hero.casts = false;
      if (!near || !able || !inView) run = NaN;
      if (!near || !able) ran = cover = 0;
      if (wait && !target) cover = 0;
      if (stage && !sent && !wait) {
        if (!send) return 0;
        // Everything goes to the GPU from inside the hips of the double, too
        // small to see, best while that is far away or out of view.
        seat.matrix.makeScale(.001, .001, .001).setPosition(member.position.x, member.position.y + .5 * member.person.height, member.position.z);
        seat.updateWorldMatrix(false, true, true);
        // With its shadow, which has shaders of its own.
        cast(true);
        sent = sender.next(stage);
        cast(seat.visible = !sent);
        return 0;
      }
      if (!near || !able || !inView || wait && !target) {
        veil.draw(0, seat, human.skeleton);
        return 0;
      }
      // Folds that are missing would hold up the picture that needs them first.
      const sure = wait || cover > 0 || !rehearsal || prepared(seconds);
      if (closing = sure) rehearsal?.stop();
      const gap = seconds - last, dt = gap >= 0 && gap < 1 ? gap : 0;
      last = seconds;
      for (const { userData } of hands) userData.stillness = stillness = bends / pixels;
      if (read) {
        // Whoever moves the figure may move it about, too, and on its own: poses
        // are made in world space. The crowd says where it stands.
        // Whatever posed it in its seat, outside `read`, has shifted its root
        // against that place, and would again with every picture.
        human.root.removeFromParent();
        human.root.position.copy(left.position);
        human.root.quaternion.copy(left.turn);
        human.root.updateMatrixWorld(true);
        member.pose = read();
        left.position.copy(human.root.position);
        left.turn.copy(human.root.quaternion);
        seat.add(human.root);
        seat.matrix.compose(human.root.position, human.root.quaternion, whole).invert().premultiply(inner.makeRotationY(member.heading).setPosition(member.position));
        seat.updateWorldMatrix(false, true, true);
      } else if (flow) {
        // Somebody set down elsewhere doesn't sweep there.
        const anew = was.distanceTo(member.position) > fastest * dt + .1, calm = steady(dt, anew);
        if (anew || wait && ran < settles) flow.restart();
        if (anew && !cover) {
          run = NaN;
          ran = 0;
        }
        start = flow.follows(seconds) ? end : NaN;
        end = seconds;
        if (sure) dress(seconds, dt, calm, { wait, turn, first, shown: cover > 0 || room && target > 0 });
        was.copy(member.position);
      } else if (sure) {
        put(seconds);
        motionStates.get(human)?.tread();
        if (layered) {
          swap(racks[light()]);
          overlay(onTape(seconds));
        }
      }
      if (!wait && (!sure || ran < settles)) return 0;
      cover = wait ? target : Math.min(1, cover + (room && target ? dt : -dt) / (all ? fade : change));
      if (cover < 0) cover = 0;
      seat.visible = cover > 0;
      // Drawn at once, so there is nothing left to send ahead.
      if (seat.visible) {
        sent = true;
        sender.finish();
      }
      detail.fit(member.person.height / pixels);
      cast(hero.casts = cover >= .5 && !(lends && pixels < lent * height));
      veil.draw(1 - cover, seat, human.skeleton);
      return cover;
    },
    // Show all of it, for want of a double.
    alone() { veil.draw(0, seat, human.skeleton); },
    release() {
      rehearsal?.dispose();
      sender.finish();
      detail.dispose();
      for (const { userData } of hands) delete userData.stillness;
      wardrobe?.restore();
      drape?.free();
      if (layered) over.hold(false);
      flow?.dispose();
      for (const clip of Object.values(clips)) clip.dispose?.();
      cast(true);
      veil.draw(0, seat, human.skeleton);
      veil.dispose();
      seat.remove(human.root);
      for (const { thing, parent } of holders) parent ? parent.add(thing) : thing.removeFromParent();
      seat.removeFromParent();
      if (read) member.pose = null;
    },
  };
  return hero;
}
