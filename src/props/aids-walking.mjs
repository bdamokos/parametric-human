// MIT code · CC0 1.0 procedural geometry. Light models of a walking stick,
// crutches and a pickup walker at the size that `fitAid` found. Metres.
import { Quaternion } from 'three';
import { builder, dress, hole, mouldedGrip, v } from './parts.mjs';

const degree = Math.PI / 180;
const looks = { wood: { color: '#6b4226', roughness: .42 }, rubber: { color: '#26272a', roughness: .9 }, pad: { color: '#8d8a84', roughness: .92 },
  aluminium: { color: '#b3b6b9', roughness: .44, metalness: .88 } };

// A rubber foot that widens to the floor.
function ferrule(b, [x, y, z], to, r, shaft) {
  const base = v(x, y, z), dir = v(...to).sub(base).normalize(), on = d => base.clone().addScaledVector(dir, d).toArray();
  b.rod('rubber', on(0), on(.012), r, r * .96);
  b.rod('rubber', on(.012), on(.05), r * .9, shaft * 1.25);
}

function stick(b, { length: L, shaft, grip }, { r: tip }) {
  const top = [0, L - .055, .048], at = t => [0, t * top[1], t * top[2]];
  ferrule(b, [0, 0, 0], top, tip, shaft);
  b.rod('wood', at(.03), top, shaft * .92, shaft * 1.12);
  b.rod('metal', at(.975), at(.995), shaft * 1.3);
  b.tube('wood', [at(.985), [0, L + .001, .05], [0, L + .001, -.028], [0, L - .017, -.06]], grip.radius, { fillet: .034 });
}

// Tubes of an adjustable leg: the inner one has holes, the outer a spring button.
function telescope(b, a, c, share, r) {
  const from = v(...a), to = v(...c), on = t => from.clone().lerp(to, t).toArray();
  b.rod('metal', on(.03), on(share + .06), r * .86);
  b.rod('frame', on(share), c, r);
  b.rod('plastic', on(share - .012), on(share + .012), r * 1.22);
  b.ball('plastic', v(...on(share + .05)).add(v(r, 0, 0)), r * .4);
}

function forearmCrutch(b, { length: L, shaft: r, grip, cuff }, { r: tip }, k) {
  const [cx, cy, cz] = cuff.centre, x = k * cx, R = cuff.radius, a = cuff.angle * degree, back = R + r + .002;
  // The tube runs behind the forearm, as steep as it.
  const up = [0, Math.cos(a), -Math.sin(a)], away = [0, -Math.sin(a), -Math.cos(a)], high = [x * .6, cy + away[1] * back + up[1] * .02, cz + away[2] * back + up[2] * .02];
  const elbow = [0, L - .012, high[2] + (high[1] - L) * Math.tan(a)];
  ferrule(b, [0, 0, 0], elbow, tip, r);
  telescope(b, [0, 0, 0], elbow, .52, r);
  b.tube('frame', [[0, elbow[1] * .96, elbow[2] * .96], elbow, high], r, { fillet: .03 });
  b.rod('plastic', [0, L, elbow[2] - r], [0, L, elbow[2] + .03], r * 1.35, grip.radius);
  b.rod('grip', [0, L, elbow[2] + .02], [0, L, .058], grip.radius);
  b.ball('grip', v(0, L, .058), grip.radius * 1.12, [1, 1, .6]);
  // An open cuff that flares a little at both ends.
  const n = 26, tall = 6;
  for (const out of [.0035, 0]) {
    const skin = [];
    for (let i = 0; i <= n; i++) {
      const t = -118 * degree + 236 * degree * i / n;
      skin.push(Array.from({ length: tall + 1 }, (_, j) => {
        const h = (j / tall - .5) * .05, end = Math.max(0, Math.abs(t) - 95 * degree) * .06, q = R + out + 1.6 * h * h + end, px = Math.sin(t) * q, pz = Math.cos(t) * q;
        return v(x + px, cy + up[1] * h + away[1] * pz, cz + up[2] * h + away[2] * pz);
      }));
    }
    b.loft('plastic', skin, { close: false, both: true });
  }
  b.rod('plastic', [high[0], high[1] - up[1] * .045, high[2] - up[2] * .045], high, r * 1.3);
}

function axillaryCrutch(b, { length: L, shaft: r, grip, pad }, { r: tip }) {
  const P = pad.height, half = grip.length / 2 + r, fork = L - .30;
  ferrule(b, [0, 0, 0], [0, 1, 0], tip, r);
  telescope(b, [0, 0, 0], [0, fork + .05, 0], .55, r);
  for (const k of [-1, 1]) {
    b.tube('frame', [[0, fork - .02, 0], [0, fork + .03, k * .012], [0, L - .06, k * half], [0, L + .05, k * half], [0, P - .02, k * (half + .012)]], r * .8, { fillet: .06 });
    b.rod('plastic', [0, L, k * half], [0, L, k * (half - .012)], grip.radius * 1.15);
  }
  b.rod('metal', [0, fork + .02, -.014], [0, fork + .02, .014], r * .9);
  b.rod('grip', [0, L, -half], [0, L, half], grip.radius);
  b.tube('pad', [[0, P - .034, -half - .034], [0, P - .017, -half * .55], [0, P - .017, half * .55], [0, P - .034, half + .034]], .0195, { fillet: .05 });
}

// The foot of a leg that leans: the sole lies flat on the floor, and the skirt
// above it turns towards the leg.
function flatFoot(b, base, dir, r, shaft) {
  const lean = new Quaternion().setFromUnitVectors(v(0, 1, 0), dir);
  b.loft('rubber', [[0, .02], [0, 1.16], [.0012, 1.26], [.009, 1.30], [.0165, 1.26], [.0205, 1.10], [.026, 1.03], [.046, .96], [.049, .90], [.0495, shaft / r]].map(([h, k]) => Array.from({ length: 20 }, (_, i) => {
    const a = -2 * Math.PI * i / 20, ring = v(k * r * Math.cos(a), 0, k * r * Math.sin(a)), turned = ring.clone().applyQuaternion(lean), t = Math.min(1, h / .02);
    return ring.lerp(turned, t).add(base).addScaledVector(dir, h / dir.y);
  })));
}

// A plastic socket on a leg takes the end of a brace that goes `to` a point.
function socket(b, p, leg, to, r, half = .024) {
  const way = v(...to).sub(p).normalize(), on = (dir, d) => p.clone().addScaledVector(dir, d).toArray();
  b.rod('plastic', on(leg, -half), on(leg, half), r * 1.2);
  for (const k of [-1, 1]) b.rod('plastic', on(leg, k * half), on(leg, k * (half + .0025)), r * 1.2, r * 1.06);
  b.rod('plastic', p.toArray(), on(way, .044), r * 1.16, r * 1.08);
  b.rod('plastic', on(way, .044), on(way, .0465), r * 1.08, r * .95);
  b.ball('aluminium', v(...on(way, -r * 1.16)), .0042, [1, 1, 1]);
}

function walker(b, { length: L, shaft: r, grip }, { r: tip, at: stand }) {
  const { close } = b.detail, x = grip.x, z = stand.map(p => p[2]), legs = { x: stand[0][0], front: Math.max(...z), rear: Math.min(...z) }, slides = .29;
  const at = t => { const z = legs.front + (.088 - legs.front) * t, a = legs.x * .97 + (x - legs.x * .97) * t; return [[-a, L * t, z], [a, L * t, z]]; };
  const bow = [[-x * .4, L * .8, legs.front * .5 + .02], [x * .4, L * .8, legs.front * .5 + .02]];
  for (const k of [-1, 1]) {
    const feet = [[k * legs.x, close ? 0 : .003, legs.rear], [k * legs.x * .97, close ? 0 : .004, legs.front]], top = [[k * x, L, -.088], [k * x, L, .088]];
    const on = (i, t) => feet[i].map((q, j) => q + (top[i][j] - q) * t);
    b.tube('aluminium', [on(0, close ? slides : .02 / L), top[0], top[1], on(1, close ? slides : .02 / L)], r, { fillet: .05 });
    b.rod('aluminium', on(0, .42), on(1, .42), r * .8);
    if (close) {
      mouldedGrip(b, 'plastic', [k * x, L, 0], grip.radius, 2 * .062);
      for (const i of [0, 1]) {
        const leg = v(...top[i]).sub(v(...feet[i])).normalize(), up = t => v(...on(i, t)), out = v(k, 0, 0).addScaledVector(leg, -k * leg.x).normalize();
        flatFoot(b, up(0), leg, tip, r * .86);
        // The leg slides in the frame. A button stands in one of its holes.
        b.rod('aluminium', on(i, .03), on(i, slides + .05), r * .86);
        b.rod('plastic', on(i, slides - .008), on(i, slides + .014), r * 1.2);
        b.rod('plastic', on(i, slides - .012), on(i, slides - .008), r * .98, r * 1.2);
        for (let n = 0; n < 6; n++) hole(b, up(.105 + n * .028), leg, out, r * .86, .0034);
        hole(b, up(slides + .038), leg, out, r, .0044);
        b.ball('aluminium', up(slides + .038).addScaledVector(out, r - .0008), .0036);
        socket(b, up(.42), leg, on(1 - i, .42), r);
      }
      const front = v(...top[1]).sub(v(...feet[1])).normalize(), side = k < 0 ? 0 : 1;
      socket(b, v(...at(.5)[side]), front, at(.5)[1 - side], r);
      socket(b, v(...at(.8)[side]), front, bow[side], r);
    } else {
      for (const i of [0, 1]) { ferrule(b, feet[i], top[i], tip, r); b.rod('frame', on(i, .04), on(i, .17), r * .84); b.ball('plastic', v(...on(i, .2)).add(v(k * r, 0, 0)), r * .4); }
      b.rod('grip', [k * x, L, -.066], [k * x, L, .066], grip.radius);
      b.ball('plastic', v(...on(1, .8)), r * 1.5);
      b.ball('plastic', v(...on(1, .5)), r * 1.4);
    }
  }
  b.rod('aluminium', ...at(.5), r * .9);
  b.tube('aluminium', [at(.8)[0], ...bow, at(.8)[1]], r * .95);
}

const models = { stick, crutches: forearmCrutch, axillary_crutches: axillaryCrutch, walker };

export function createWalkingAid({ model, support, feet }, { side, detail, colors }) {
  if (!(support.length > 0)) throw RangeError('Fit the aid to a person first');
  const b = builder(detail), materials = dress(colors, looks);
  models[model](b, support, feet, side === 'left' ? 1 : -1);
  const root = b.group(materials, model);
  root.userData.materials = materials;
  return root;
}

export const walking = { stick: createWalkingAid, crutches: createWalkingAid, axillary_crutches: createWalkingAid, walker: createWalkingAid };
