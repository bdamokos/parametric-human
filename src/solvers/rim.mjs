// The origin of the chart is in the mouth. The seam of the lips is the
// unit circle. Use the centre of each lip, after jaw motion and expression.
import { Quaternion, Vector3 } from 'three';
import { clamp, DEG, finite, positive } from './vectors.mjs';

export function lipReader(human) {
  const mesh = human.lod[0].find(m => m.material.name === 'Human_skin');
  const chart = mesh?.geometry.attributes.uv1;
  if (!chart) throw TypeError('This action requires a fitted lip chart');
  const ids = [[], []];
  for (let i = 0; i < chart.count; i++) {
    const x = (chart.getX(i) - .5) * 4, y = (.5 - chart.getY(i)) * 4;
    const r = Math.hypot(x, y);
    if (r >= .985 && r <= 1.15 && Math.abs(x) < .32) ids[Number(y < 0)].push(i);
  }
  if (ids.some(a => !a.length)) throw RangeError('Missing lip samples');
  const point = new Vector3(), turn = new Quaternion();
  // Straight into the mouth between the teeth, in the frame of the head.
  const { head } = human.bones, { skeleton } = mesh, { tilt } = human.meta.mouth;
  const inwards = new Vector3(0, Math.sin(tilt), -Math.cos(tilt))
    .applyQuaternion(new Quaternion().setFromRotationMatrix(skeleton.boneInverses[skeleton.bones.indexOf(head)]));
  return () => {
    const [upper, lower] = ids.map(row => {
      const centre = new Vector3();
      for (const i of row) centre.add(mesh.getVertexPosition(i, point));
      return centre.divideScalar(row.length).applyMatrix4(mesh.matrixWorld);
    });
    return { upper, lower, inward: inwards.clone().applyQuaternion(head.getWorldQuaternion(turn)) };
  };
}

const X = new Vector3(1, 0, 0);
export function sipPath(motion, parts, weight, ease) {
  const rim = parts.find(p => p.id === motion.rim);
  if (!rim || rim.type !== 'cylinder' || rim.horizontal || rim.fixed)
    throw RangeError('Expected an upright moving rim');
  const fill = rim.liquid?.fill ?? .78;
  const after = finite(motion.after ?? fill - .11, 'after');
  if (after < 0 || fill > 1 || after >= fill) throw RangeError('Expected a falling fill level');
  // Give a full vessel more time to accelerate. The lighter return
  // travels lower and extends towards the table sooner.
  const lift = 1.06 + .9 * weight + .24 * fill;
  const pause = .20;
  const drink = positive(motion.seconds ?? .84 + Math.min(1.25, 4 * (fill - after)) + .23 * fill + pause, 'seconds');
  const down = .96 + .75 * weight + .18 * after, duration = lift + drink + down;
  const hold = Math.min(pause, .17 * drink);
  const back = Math.min(.60, .44 * (drink - hold));
  const peak = drink - back - hold;
  const firstSwallow = lift + Math.max(0, peak - .06);
  const tilt = DEG * finite(motion.tiltDeg ?? 53, 'tiltDeg');
  if (tilt <= 0 || tilt >= Math.PI / 2) throw RangeError('Expected a tilt between 0 and 90 degrees');
  // For an open cylinder, bring the liquid to the low lip as the glass
  // arrives. Holding it upright until then can exhaust wrist deviation.
  const wall = rim.thickness ?? 0;
  const arrival = rim.liquid
    ? Math.min(tilt, Math.atan2((1 - fill) * (rim.height - wall), rim.radius - wall))
    : .44 * tilt;
  // A nearly empty glass approaches at a steep angle. Raise the chin
  // before the far rim reaches the nose. Keep half the extra lift at peak tilt.
  const chin = Math.max(0, arrival / DEG - 43);
  const edge = new Vector3().fromArray(rim.center ?? [0, 0, 0]);
  edge.y += rim.height / 2;
  edge.z -= rim.radius;
  return {
    duration, checkpoints: [0, lift * .5, lift, lift + .5 * drink, lift + drink, duration - down * .5, duration],
    at(t) {
      const approach = ease(t / lift) * ease((duration - t) / down);
      const u = clamp((t - lift) / drink, 0, 1);
      // Start tipping a full glass on the way in. As the liquid level
      // drops, lower the base first and let the chin follow it.
      const early = .20 * ease((fill - .55) / .33);
      const rise = .52 * ease((t - lift + early) / (.64 * peak + early)) + .48 * ease((t - lift) / peak);
      // Let the throat move while the base hangs at its highest point.
      // Short authored sips reserve a proportion of their contact time.
      const remaining = lift + drink - t;
      const tip = rise * ease(remaining / back);
      const headTip = rise * ease((remaining + .19) / back);
      const swallow = ease((u - .59) / .13) * ease((.94 - u) / .17);
      // The lower lip receives the rim first. Narrow the opening as
      // liquid reaches it, then keep the lips together on withdrawal.
      const receive = ease((t / lift - .65) / .28) * (1 - ease((t - lift - .02) / .22));
      // The lips shape themselves to the rim and let go with it. Then
      // they press together and the rest of the mouthful goes down.
      const since = t - lift - drink;
      const rounded = ease((t - lift + .24) / .24) * (1 - ease((since + .03) / .15));
      const pressed = ease((since - .02) / .16) * (1 - ease((since - .72) / .34));
      const shut = ease((since + .02) / .12) * (1 - ease((since - 1.2) / .3));
      const gulp = span => Math.sin(Math.PI * clamp(span / .66, 0, 1)) ** 2;
      const larynx = Math.max(gulp(t - firstSwallow), .85 * gulp(since - .34));
      const ready = ease(t / (lift * .82)) * ease((duration - t) / (down * .82));
      const pitch = -arrival * approach - (tilt - arrival) * tip;
      const rotation = new Quaternion().setFromAxisAngle(X, pitch);
      const arc = t <= lift ? new Vector3(0, .068, 0) : new Vector3(0, .033, .021);
      return {
        approach, ready, tip, headTip, chin, rotation, edge, swallow, receive, rounded, pressed, shut, larynx,
        settled: ease(u / .7),
        fill: fill + (after - fill) * ease((u - .14) / .58),
        offset: arc.multiplyScalar(4 * approach * (1 - approach)),
      };
    },
  };
}

export function sipping(entry, move) {
  const { ready, tip, headTip, chin, swallow, receive, rounded, pressed, shut, larynx, settled } = move;
  entry.gaze.headWeight *= 1 - ready;
  // Follow the vessel during pickup. Near the mouth look down over
  // the rim without converging on a target just below the eyes.
  entry.gaze.weight *= 1 - ready;
  entry.eyes = { yaw: 0, pitch: ready * (19 + 6 * tip) };
  const nod = 3.5 * (1 - Math.min(1, chin / 12));
  entry.joints.head = { ...entry.joints.head, pitch: ready * (9 - headTip * (22 - nod) - chin * (1 - .5 * headTip)) + 3.2 * larynx * pressed };
  // Lean in to meet the glass, then hand it back from an upright seat.
  entry.joints.spine.lean += 6 * ready * (1 - .65 * settled) - 6 * headTip + .9 * swallow;
  // Keep the corners together as the lower lip settles under the rim.
  const seal = Math.max(ready * move.approach * (1 - .38 * receive) * (.72 + .26 * swallow), shut);
  entry.tongue = { ...entry.tongue, velar: .85 * swallow };
  entry.mouth = { ...entry.mouth, swallow: larynx };
  entry.morphs = { ...entry.morphs, blink: .30 * ready + .25 * tip + .20 * swallow,
    jaw_open: .075 * rounded + .10 * receive, expr_lower_lip_depress: .10 * receive,
    expr_lip_part: .12 * receive, expr_lip_funnel: .13 * rounded, expr_lip_pucker: .13 * rounded + .16 * pressed,
    expr_lip_seal: seal, expr_lip_press: .08 * rounded + .10 * swallow + .24 * pressed };
}

// Pivot about the low edge throughout the sip, even while the head moves.
export function meetRim(p, move, lips) {
  const { lower } = lips();
  const centre = lower.sub(move.edge.clone().applyQuaternion(move.rotation));
  p.sub(move.offset).lerp(centre, move.approach).add(move.offset);
}
