// How deep a figure and its clothes reach into a bicycle, part by part, in metres.
// Hands and forearms are left out: they hold it. So is what `except` says of a part and
// what is on it.
import { Vector3 } from 'three';
import { steered } from '../../src/shared/bicycle.mjs';

const v = (x, y, z) => new Vector3(x, y, z), up = v(0, 0, 0), X = v(1, 0, 0);
function rods({ bike, joints: j }, steer) {
  const turn = p => steered(j, p, steer), { headBottom, headTop, seatTube, saddlePost, bend, low, top, grip } = j, crank = v(0, 0, 0), fork = headBottom.clone().addScaledVector(j.axis, -.02);
  const out = { 'seat tube': [crank, seatTube, .02], 'saddle post': [seatTube, saddlePost, .013], 'head tube': [headTop, headBottom, .024], stem: [turn(headTop), turn(grip.clone().add(v(0, -.049, .001))), .013] };
  // The low tube is drawn with its bend rounded, which takes it up to 15 mm above the corner.
  if (bend) {
    const [from, to] = [crank, headBottom].map(end => bend.clone().lerp(end, Math.min(.16 / bend.distanceTo(end), .45))), round = [0, .25, .5, .75, 1].map(t => from.clone().lerp(bend, t).lerp(bend.clone().lerp(to, t), t));
    [crank, ...round].forEach((a, i) => { out['low tube ' + i] = [a, round[i] ?? headBottom, .027]; });
  }
  else Object.assign(out, { 'top tube': [low, top, .018], 'down tube': [crank, headBottom, .022] });
  for (const k of [1, -1]) Object.assign(out, { ['fork ' + k]: [turn(fork.clone().setX(k * .04)), turn(bike.front.clone().setX(k * .058)), .012], ['stay ' + k]: [bike.rear.clone().setX(k * .063), seatTube, .011] });
  return out;
}

export function bicycleRoom(human, ride, state, { every = 1, except = () => false } = {}) {
  const { bike, joints } = ride, { bones } = human.skeleton, parts = Object.entries(rods(ride, state.steer)), into = state.orientation.clone().invert(), hits = {}, p = v(), d = v(), hub = steered(joints, bike.front, state.steer);
  const note = (part, on, deep) => { if (deep > (hits[part]?.deep ?? 0) && !except(part, on)) hits[part] = { deep, on }; };
  for (const mesh of human.lod[0]) {
    const { position, skinIndex } = mesh.geometry.attributes;
    if (!mesh.visible || !skinIndex) continue; // a helmet is rigid and never comes near
    for (let i = 0; i < position.count; i += every) {
      const bone = bones[skinIndex.getX(i)].name;
      if (/^(hand|thumb|index|middle|ring|pinky|lowerarm)/.test(bone)) continue;
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).sub(state.origin).applyQuaternion(into);
      const on = `${mesh.material.name} at ${bone}`;
      for (const [part, [a, b, r]] of parts) { d.subVectors(b, a); const u = Math.min(1, Math.max(0, up.subVectors(p, a).dot(d) / d.lengthSq())); note(part, on, r - p.distanceTo(d.multiplyScalar(u).add(a))); }
      const { x, y, z } = d.subVectors(p, bike.saddle), half = z > -.021 ? .036 : .036 + .043 * Math.min(1, (-.021 - z) / .05);
      // It is so thin that its underside would be the nearest way out for a leg right through it.
      if (y > -.09) note('saddle', on, Math.min(-y, half - Math.abs(x), .135 - z, z + .14));
      note('rear wheel', on, Math.min(bike.wheelRadius + .012 - Math.hypot(p.y - bike.rear.y, p.z - bike.rear.z), .024 - Math.abs(p.x)));
      const own = d.subVectors(p, hub).applyAxisAngle(joints.axis, state.steer); note('front wheel', on, Math.min(bike.wheelRadius + .012 - Math.hypot(own.y, own.z), .024 - Math.abs(own.x)));
      for (const side of ['left', 'right']) { const own = d.subVectors(p, state.pedals[side]).applyAxisAngle(X, state.pedalPitch[side]); note(side + ' pedal', on, Math.min(.0435 - Math.abs(own.x), .0375 - Math.abs(own.z), -own.y - .001, own.y + .018)); }
    }
  }
  return hits;
}
