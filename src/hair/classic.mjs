// The six original styles: a crop, a bob, long hair, and three tied styles.
import { CatmullRomCurve3, MathUtils } from 'three';
import { strandCards } from '../strands.mjs';
import { cap, defineStyle, gather, lock, tau, v } from './kit.mjs';

const { sin, cos, PI } = Math, { lerp, smoothstep } = MathUtils;
const ties = { bun: .73, braid: -.12, ponytail: .32 };

// Side part with an asymmetric swept crest, falling away at the temples.
export function crop(hair, { centre, offset }, low) {
  for (let i = 0; i < 10; i++) {
    const x = (i - 4.5) / 6, lift = 1 - x * x;
    const root = hair.cards ? .55 - .085 * x * x : .48 - .20 * x * x;
    const curve = new CatmullRomCurve3([
      offset(v(x, root, .84), 6),
      offset(v(x + .01, .62 - .12 * x * x, .78), 12 + 10 * lift),
      offset(v(x + .29, .79 - .12 * x, .50), 14 + 14 * lift),
      offset(v(1.3 * x + .24, .98, -.02), 11 + 12 * lift),
      offset(v(1.45 * x, .82, -.44), 10 + 5 * lift),
      offset(v(x, .74, -.72), 8),
    ]);
    lock(hair, low, t => curve.getPoint(t), 28, p => p.clone().sub(centre), t => {
      const taper = .4 + .6 * sin(t * PI);
      if (hair.cards) return [15 * taper, (7 + 1.6 * sin(i * 2)) * taper];
      return [14 * taper, (9 + 1.7 * sin(i * 2)) * taper];
    });
  }
}

export function loose(hair, fit, low, long) {
  const { centre, radii, offset } = fit;
  // Stagger the tips. The front locks curl in at the jaw. Longer lengths
  // sweep behind the shoulders before falling down the back.
  for (const side of [-1, 1]) for (let j = 0; j < (long ? 14 : 13); j++) {
    const i = !long || j < 3 ? j : j === 3 ? 2.5 : j - 1;
    const u = i / 12, phase = i * 2.3 + side;
    const angle = lerp(.89, PI - .05, u), x = side * sin(angle), z = cos(angle);
    const part = lerp(hair.cards ? .855 : .82, -.68, u);
    const root = v(-.08 + (hair.cards ? side * .018 : 0), Math.sqrt(1 - part * part), part);
    const end = v(x, .05, z);
    const flowing = long && i >= 3;
    if (flowing) end.z -= .23 * (1 - u);
    const length = (flowing ? 160 + 113 * smoothstep(u, .22, .58) : 69 - 33 * u) + 7 * sin(phase);
    const curve = [];
    for (let step = 0; step <= 5; step++) {
      const f = step / 5;
      const d = root.clone().lerp(end, f);
      d.y += .10 * sin(PI * f);
      curve.push(offset(d, 9 + 17 * sin(PI * f * .64) + 2 * cos(phase)));
    }
    const width = radii.x + 32, depth = radii.z + 24;
    if (flowing) {
      const across = (1 - smoothstep(u, .22, 1.1)) * side;
      curve.push(v(across * 112, 11, lerp(-50, -134, u)));
      curve.push(v(across * 116, -33, lerp(-82, -145, u)));
      curve.push(v(across * 119, -74, lerp(-123, -155, u)));
      // Allow for the spread of the tips over the shoulder blades.
      curve.push(v(across * 114 + 7 * cos(phase), -length + 60, (hair.cards ? -170 : -160) + 10 * sin(phase)));
      curve.push(v(across * 108, -length, (hair.cards ? -181 : -164) + 12 * cos(phase)));
    } else if (i === 2.5) {
      curve.push(v(side * width, 25, 14));
      curve.push(v(side * (width + 4), -15, -21));
      curve.push(v(side * (width + 10), -52, -82));
    } else {
      curve.push(v(x * width, 15, z * depth));
      curve.push(v(x * (width - 1), -26, z * depth));
      curve.push(v(x * (width - 15), -length, z * (depth - 16)));
    }
    const path = new CatmullRomCurve3(curve);
    lock(hair, low, t => path.getPoint(t), long ? 44 : 34, p => p.clone().sub(centre).setY(Math.max(0, p.y - centre.y)),
      t => {
        if (hair.cards) {
          const fan = .23 + .77 * smoothstep(t, 0, .22);
          const tip = smoothstep(t, long ? .70 : .86, 1);
          return [(i === 0 ? 14 : 16) * fan * (1 - .13 * tip), (7.5 + 1.4 * sin(phase)) * fan * (1 - .38 * tip)];
        }
        const taper = (.30 + .70 * smoothstep(t, 0, .26)) * (1 - smoothstep(t, long ? .75 : .88, 1.05));
        return [(i === 0 ? 13 : 16) * taper, (8 + 1.4 * sin(phase)) * taper];
      }, 18, flowing ? 34 : 18, side + '/' + (j >> 1));
  }
}

export function updo(hair, fit, low) {
  const knot = fit.offset(v(0, .73, -.68), hair.cards ? 48 : 41);
  for (let i = 0; i < 11; i++) {
    const path = t => {
      const a = tau * i / 11 + 2.6 * t, r = 6 + 34 * sin(PI * t);
      const h = 66 * (t - .5);
      return knot.clone().add(v(r * cos(a), .68 * r * sin(a) + .73 * h, .73 * r * sin(a) - .68 * h));
    };
    lock(hair, low, path, 34, p => p.clone().sub(knot), t => [14 * sin(PI * t) + 5, 9]);
  }
}

export function tail(hair, fit, low, braid) {
  const anchor = fit.offset(braid ? v(0, -.12, -1) : v(0, .32, -.95), 7);
  const n = braid ? 3 : 9;
  for (let i = 0; i < n; i++) {
    const phase = i * tau / n;
    const path = t => {
      const a = phase + 21 * t;
      const spread = 4 + 19 * sin(PI * t) + (hair.cards ? 13 * smoothstep(t, .56, 1) : 0);
      const x = braid ? 14 * sin(a) * (1 - smoothstep(t, .80, .99)) : spread * sin(phase + 2.4 * t);
      const y = braid ? -269 * t : -(231 + 24 * cos(phase)) * t ** 1.65;
      const z = braid ? 7 * sin(2 * a) * (1 - smoothstep(t, .80, .99)) : spread * cos(phase + 2.4 * t);
      const root = hair.cards ? .12 + .88 * smoothstep(t, 0, .055) : 1;
      const fall = (braid ? 83 : 103) * (1 - (1 - t) ** (braid ? 6 : 3.4));
      return anchor.clone().add(v(x + 13 * sin(5 * t), y, root * z - fall));
    };
    lock(hair, low, path, braid ? 116 : 40, () => v(0, 0, 1),
      t => {
        const r = (braid ? 10 : 14) * (1 - (hair.cards ? .49 : 1) * smoothstep(t, .81, 1.08));
        const gathered = hair.cards ? r * (.22 + .78 * smoothstep(t, 0, .055)) : r;
        return [gathered, gathered];
      }, 18, braid ? 10 : 25, 'tail');
  }
  if (hair.cards) {
    // Loop a small darker hair wrap around the tie.
    const n = low ? 10 : 28;
    const axis = braid ? v(0, -1, 0) : v(0, -.34, -.94);
    const centre = anchor.clone().add(braid ? v(-13, -253, -83) : v(1.7, -2, -23));
    const across = v(1, 0, 0), up = across.clone().cross(axis);
    const radius = braid ? 11 : 22;
    hair.follow(hair.guides.length - 1, braid ? .94 : .07);
    for (let j = 0; j <= 10; j++) {
      const t = j / 10, edge = j === 0 || j === 10;
      const r = radius * (.87 + .13 * smoothstep(sin(t * PI), 0, .6)) + .5 * cos(6 * PI * t);
      hair.row(edge ? 1 : n, angle => {
        const p = centre.clone().addScaledVector(axis, (t - .5) * 11);
        return edge ? p : p.addScaledVector(across, r * sin(angle)).addScaledVector(up, r * cos(angle));
      }, j === 0, a => .25 + .08 * cos(13 * a + j));
    }
    hair.follow(-1);
  }
}

// The cards of the lengths continue the crown's sequence of strands, as on
// a single surface.
function continued() {
  let random;
  return (studio, low) => {
    const cards = strandCards(studio, low, random);
    random = random ? undefined : cards.random;
    return cards;
  };
}

function style(id) {
  const spec = id in ties ? { axis: ties[id], tied: true } : { crest: id === 'short', parted: id !== 'short' };
  // A bob rides on the head alone. Its ends are free to move all the same.
  const bob = id === 'bob' && { weight: () => 0, cards: continued() };
  return defineStyle(id, ({ crown, lengths, fit, low }) => {
    cap(crown, fit, spec, low);
    if (id in ties) gather(crown, fit, low, ties[id]);
    if (id === 'short') crop(crown, fit, low);
    if (id === 'bun') updo(crown, fit, low);
    if (id === 'bob' || id === 'long') loose(lengths, fit, low, id === 'long');
    if (id === 'braid' || id === 'ponytail') tail(lengths, fit, low, id === 'braid');
  }, { structure: id === 'ponytail' ? 'tail' : id === 'braid' ? 'braid' : 'straight', ...bob });
}

export const styles = Object.fromEntries(['short', 'bob', 'ponytail', 'braid', 'bun', 'long'].map(id => [id, style(id)]));
export const catalog = [
  { id: 'short', label: 'Side-part crop', group: 'short', family: 'male', color: '#382321' },
  { id: 'bob', label: 'Chin bob', group: 'medium', family: 'female', color: '#6d4630' },
  { id: 'ponytail', label: 'High ponytail', group: 'updo', family: 'female', color: '#392528' },
  { id: 'braid', label: 'Low braid', group: 'braids', family: 'female', color: '#74502f' },
  { id: 'bun', label: 'High bun', group: 'updo', family: 'female', color: '#241e23' },
  { id: 'long', label: 'Long, swept back', group: 'long', family: 'female', color: '#4b2f25' },
];
