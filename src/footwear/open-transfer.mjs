import { MathUtils } from 'three';
import { unit } from './open-last.mjs';

const { lerp, smoothstep } = MathUtils;
const stepShare = .44;

export const handBuckle = style => style === 'sandal' || style === 'mary_jane' || style === 'slingback';

export function buckleControls(fasten) {
  return {
    hold: smoothstep(fasten, 0, .54) * (1 - smoothstep(fasten, .90, 1)),
    feed: smoothstep(fasten, .54, .69),
    pull: smoothstep(fasten, .69, .81),
    pin: smoothstep(fasten, .81, .90),
  };
}

function buckleAt(u, don, fasten, style) {
  const weight = smoothstep(u, 0, .28) * (1 - smoothstep(u, .85, 1));
  const grip = smoothstep(u, .22, .31) * (1 - smoothstep(u, .77, .82));
  const depart = smoothstep(u, .77, .92);
  const end = buckleControls(fasten);
  const liftEnd = style === 'sandal' ? .49 : style === 'mary_jane' ? .47 : .42;
  const feedEnd = style === 'slingback' ? .55 : .58;
  const hold = lerp(smoothstep(u, .31, liftEnd), end.hold, smoothstep(u, .785, .86));
  const feed = end.feed * smoothstep(u, liftEnd, feedEnd);
  const pull = end.pull * smoothstep(u, feedEnd, .65);
  const pin = end.pin * smoothstep(u, .68, .76);
  const latch = smoothstep(u, .65, .68);
  let phase;
  if (u < .31) phase = don ? 'reach-buckle' : 'stand-up';
  else if (u < liftEnd) phase = don ? 'lift-strap' : 'lower-strap';
  else if (u < feedEnd) phase = don ? 'thread-strap' : 'withdraw-strap';
  else if (u < .68) phase = don ? 'tension-strap' : 'slacken-strap';
  else if (u < .77) phase = don ? 'seat-pin' : 'lift-pin';
  else phase = don ? 'stand-up' : 'reach-buckle';
  return { weight, grip, depart, latch, lift: Math.max(hold, feed, pull, pin), controls: { hold, feed, pull, pin }, phase };
}

export function transferClock(u, don, manual, fasten, style) {
  if (!manual) return { travel: u, fasten };
  const sequence = don ? u : 1 - u;
  const travel = unit(don ? u / stepShare : (u - (1 - stepShare)) / stepShare);
  if (sequence < stepShare) return { travel, fasten: 0 };
  const uBuckle = (sequence - stepShare) / (1 - stepShare);
  const end = don ? 1 : fasten;
  return { travel, fasten: end * smoothstep(uBuckle, .68, .76), buckle: buckleAt(uBuckle, don, end, style) };
}

// Check each manual operation even when the caller seeks straight to the end.
export function buckleChecks(plan) {
  return [.31, .33, .415, .48, .54, .61, .67, .72, .765].map(u => {
    const time = stepShare + (1 - stepShare) * u;
    return plan.duration * (plan.action === 'don' ? time : 1 - time);
  });
}
