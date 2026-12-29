// Lay out one sheet in material coordinates. The two corners of a lap cloth
// and the crease of a gathered sheet stay on their respective finger pads.
import { Vector3 } from 'three';
import { ACROSS, DOWN, GRIP, count, offset } from '../shared/napkin.mjs';
import { smoothstep as ease } from './vectors.mjs';

const { sin, cos, PI, abs } = Math, v = (...a) => new Vector3(...a);
const mix = (a, b, t) => a + (b - a) * t;
const buffer = () => new Float32Array(count * 3);

// The folded width is a concertina with two reversals, the visible wings
// turning out together. As the corners come down the hem swings forward,
// landing first beyond the knees and drawing back with the hands.
export function spread({ frame, lap, left, right, open, land, release, wave, scale, paper }) {
  const { rows, near, far, half, high } = lap, { origin, turn } = frame;
  const back = turn.clone().invert(), local = p => p.clone().sub(origin).applyQuaternion(back);
  const a = local(right), b = local(left), positions = buffer(), p = v();
  for (let j = 0; j <= DOWN; j++) {
    const y = j / DOWN, settle = ease(land * (1 + y * .48)), angle = settle * PI / 2;
    const laid = mix(settle, 1, release), trail = sin(PI * y);
    const length = (far - near) * mix(.65, 1, open);
    for (let i = 0; i <= ACROSS; i++) {
      const x = i / ACROSS, side = 2 * x - 1;
      const folded = x < 1 / 3 ? 3 * x : x < 2 / 3 ? 2 - 3 * x : 3 * x - 2;
      const width = mix(folded, x, open);
      p.lerpVectors(a, b, width);
      const crease = paper ? abs(sin(4 * PI * x)) - .5 : sin(6 * PI * x + .6 * y);
      const sag = 4 * x * (1 - x) * (.013 + .028 * (1 - open));
      const ripple = (.008 * sin(5 * PI * x + 1.6 * y) + .003 * crease) * (y + sin(PI * x));
      p.y -= length * y * cos(angle) + scale * (sag + wave * trail * .025);
      p.z += length * y * sin(angle) + scale * (ripple + .019 * (1 - open) * (x - width) + .032 * sin(PI * open) * sin(2 * PI * x) + wave * .033 * y);
      // The centre comes down under gravity even as the fingers keep the
      // corners lifted. The last little tents collapse on release.
      const tent = Math.exp(-5 * (1 - abs(side) + y));
      const contact = laid * (1 - tent * (1 - release));
      p.x = mix(p.x, side * half, contact);
      p.z = mix(p.z, mix(near, far, y), contact);
      p.y = mix(p.y, rows[j][i] + scale * (.0025 * (1 + crease) + .002 * sin(9 * x + 5 * y)), contact);
      p.y = Math.max(p.y, high(p.x, p.z) + .0045 * scale);
      p.applyQuaternion(turn).add(origin).toArray(positions, offset(i, j));
    }
  }
  return positions;
}

// The short flap doubles back over the pads. Its working edge follows the
// lips, nostrils or lower lid. The loose end hangs down on the other side of
// the pinch. As it is folded away the bottom edge turns up into the hand.
export function gathered({ grip, turn, scale, kind, contact, fold, sway, box, pull, across, normal, down, wipe }) {
  const tissue = kind === 'tissue', paper = kind === 'paper_napkin', positions = buffer();
  const p = v(), free = v(), slot = v(), dir = v(0, 0, 1).applyQuaternion(turn);
  const bunch = tissue ? contact.reach : 0;
  const width = tissue ? .056 - .013 * bunch : .065, length = tissue ? .111 - .033 * bunch : .139;
  for (let j = 0; j <= DOWN; j++) {
    const y = (j - GRIP) / (DOWN - GRIP), flap = Math.max(0, -3 * y), end = Math.max(0, y);
    for (let i = 0; i <= ACROSS; i++) {
      const x = 2 * i / ACROSS - 1, at = offset(i, j);
      const furrow = paper ? abs(sin(PI * 3 * x)) - .5 : sin(10 * x + 2 * y) + .4 * cos(18 * x - 4 * y);
      const crinkle = tissue ? .0016 * sin(22 * x - 9 * y) * cos(6 * x + 16 * y) : 0;
      const wide = .023 + end * (width - .023) - .014 * fold * end;
      const depth = (.006 * furrow + crinkle) * (abs(x) + end)
        + .011 * bunch * end * sin(5 * x + 7 * y);
      const corner = sin(PI * end) * fold;
      p.copy(grip).addScaledVector(across, x * wide * scale);
      p.addScaledVector(normal, scale * (depth + .019 * corner + .009 * x * x));
      if (flap) {
        const edge = contact.edge(x, flap);
        if (contact.face) {
          // Carry the width of the grip through the start of the crease.
          edge.addScaledVector(across, x * wide * scale * (1 - ease(flap / .6)));
          p.copy(edge).addScaledVector(normal, scale * depth * (1 - ease(flap / .6)));
        } else p.lerp(edge, flap).addScaledVector(normal, .008 * scale * sin(PI * flap) * (1 + .35 * furrow));
      } else if (wipe) {
        // Turn over the palm and towards the heel before draping down.
        // Leave the short flap to run over the pads in the other direction.
        const reach = 1 - Math.exp(-5 * end);
        const rest = .036 * reach + .012 * end, hang = length * end * (1 - .66 * fold * end);
        p.addScaledVector(down, scale * mix(hang, rest, contact.reach));
        p.addScaledVector(normal, -scale * end * (.026 + .059 * contact.reach));
      } else {
        const drop = length * end * (1 - .66 * fold * end) + .009 * bunch * end * sin(6 * x + 4 * y);
        p.addScaledVector(down, scale * (drop + end * (.009 * sin(5 * x + 1) - .01 * x * x)));
        p.addScaledVector(dir, scale * end * (.025 + .04 * sway));
      }
      if (box && pull < 1) {
        // Only the part between the slot and the pinch is visible at first.
        // Release each row as it clears the opening, with no topology swap.
        const exposed = .36 + 1.12 * pull, t = Math.min(1, end / exposed);
        slot.copy(grip).lerp(box.position, t).addScaledVector(across, x * (.018 + .035 * t));
        slot.addScaledVector(dir, (.003 * furrow + crinkle) * (abs(x) + t));
        if (flap) slot.y += flap * scale * (.024 + .012 * sin(4 * x));
        if (end > exposed) slot.y -= .032 * (end - exposed);
        free.copy(slot).lerp(p, ease((pull - .48) / .52));
        p.copy(free);
      }
      contact.keep?.(p);
      p.toArray(positions, at);
    }
  }
  return positions;
}
