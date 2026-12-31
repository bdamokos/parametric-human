// Service aprons in canvas: from the waist, or with a bib and a neck strap. The
// waist ties run round the back into a bow.
import { Color, CylinderGeometry, Matrix4, MeshStandardMaterial } from 'three';
import { textileInSteps } from '../wardrobe/textiles.mjs';
import { clothOn, clamp, columns, hang, lerp, smooth, step, tau, vec } from './form.mjs';
import { along, curve, place, stand, taut } from './sew.mjs';
import { frame, turned } from './notions.mjs';

const { abs, cos, max, min, sin, PI } = Math;
const quarter = columns / 4, half = columns / 2;

export const apron = bib => function* ({ figure, form, work, options, own }) {
  const simple = !figure.atLeast('cloth', 'woven'), color = new Color(options.color ?? (bib ? '#2f3b46' : '#1f2226')), tie = new Color(options.trim ?? (bib ? '#7a4a2a' : color));
  const cloth = work.finish('cloth', yield* textileInSteps('apron', own, simple, 'canvas'), { kind: 'fabric' });
  const band = work.finish('ties', yield* textileInSteps('ties', own, simple, bib ? 'leather' : 'canvas'), { kind: bib ? 'leather' : 'fabric' });
  const steel = work.finish('rivets', new MeshStandardMaterial({ roughness: .3, metalness: .9 })), thread = work.finish('thread', new MeshStandardMaterial({ roughness: .8 }), { kind: 'fabric' });
  const seam = color.clone().lerp(new Color('#e6dcc8'), .45), brass = new Color('#b98d4f');
  const nu = 44, nv = 62, body = work.panel(cloth, nu, nv, { color, size: [.72, .8], thick: .0014 });
  const hems = [0, 1, 2, 3].map(() => work.tape(cloth, 60, { color: color.clone().multiplyScalar(.93), thick: .0011, spans: 2, length: .7 }));
  const lines = [0, 1, 2, 3].map(() => work.tape(thread, 60, { color: seam, thick: .0005, spans: 1 }));
  const pocket = work.panel(cloth, 26, 14, { color: color.clone().multiplyScalar(.97), size: [.36, .2], thick: .0014 });
  const pocketHem = work.tape(cloth, 40, { color: color.clone().multiplyScalar(.92), thick: .001, spans: 2, length: .36 });
  work.closes = true;
  work.lap = [body, ...hems, pocket, pocketHem];
  const pocketLines = [0, 1, 2].map(() => work.tape(thread, 40, { color: seam, thick: .0005, spans: 1 }));
  const waistband = bib ? null : work.tape(cloth, 80, { color: color.clone().multiplyScalar(.94), thick: .0016, spans: 3, length: .72 });
  const ties = [1, -1].map(() => work.tape(band, 50, { color: tie, thick: .0014, spans: 2, length: .5, under: true }));
  const knot = work.solid(band, [new CylinderGeometry(9, 9, 24, 14, 3).scale(1, 1, .62)], null, { color: tie });
  const loops = [1, -1].map(() => work.tape(band, 30, { color: tie, thick: .0014, spans: 2, length: .26, under: true })), ends = [1, -1].map(() => work.tape(band, 18, { color: tie, thick: .0014, spans: 2, length: .26, under: true }));
  const straps = bib ? [1, -1].map(() => work.tape(band, 70, { color: tie, thick: .0018, spans: 2, length: .6, under: true })) : [];
  const studs = (bib ? [0, 1, 2, 3] : []).map(() => work.solid(steel, [turned([[4.4, 0], [4.2, 1], [2.6, 1.7], [.01, 1.9]], 16)], null, { color: brass }));
  const slide = bib ? work.solid(steel, [frame(26, 14, 2.4, 2, { r: 2 })], null, { color: brass }) : null;
  yield;
  let length;
  return function* fit() {
    const { body: tube, hip, flexed, neck, at } = form, down = min(form.waist - .035, -form.local(at.spine_01).y - .012), waist = tube.level(down, true), chest = form.local(at.spine_03).y;
    const seated = smooth(flexed, .6, 1.2);
    length ??= hip - down + (bib ? .98 : .72) * at.thigh_l.distanceTo(at.calf_l);
    const flute = (u, v) => {
      const a = u / columns * tau, low = smooth(v, waist + 14, waist + 60) * (1 - .7 * seated);
      return low * (.004 + .0045 * sin(9 * a + .7) + .003 * sin(17 * a + 2.1)) + (1 - smooth(abs(v - waist - 6), 2, 14)) * .0016 * (1 + sin(38 * a));
    };
    const map = yield* hang(tube, { ease: .005, fall: .13, soft: 7, cinch: waist, lift: flute }), skin = yield* clothOn(tube, map), out = [0, 0, 0], p = vec();
    const locate = q => { form.world(...q, p); tube.locate(p.x, p.y, p.z, false, out); return [out[0] > half ? out[0] - columns : out[0], out[1]]; };
    // Half the width of the cloth in metres, down from its top.
    const top = bib ? locate([0, chest + .055, .14])[1] : waist, side = bib ? .3 : .31;
    const share = bib ? .36 : 0;
    const row = (u, t) => (t < share ? lerp(top, waist, t / share) : skin.below(u, waist, (t - share) / (1 - share) * length));
    const wide = t => (t >= share ? side * (1 + .06 * (t - share)) : lerp(.125, side, smooth(t / share, .28, 1.12) / smooth(1, .28, 1.12)));
    const reach = [1, -1].map(way => Array.from({ length: nv + 1 }, (_, j) => skin.beside(0, clamp(row(0, j / nv), 0, tube.rows - 1), way * wide(j / nv))));
    for (const line of reach) for (let pass = 0; pass < 4 + 40 * seated; pass++) for (let j = 1; j < nv; j++) line[j] = .25 * line[j - 1] + .5 * line[j] + .25 * line[j + 1];
    const edge = (k, t) => { const x = clamp(t, 0, 1) * nv, j = min(nv - 1, Math.floor(x)); return lerp(reach[k][j], reach[k][j + 1], x - j); };
    const spot = (s, t) => { const u = lerp(edge(1, t), edge(0, t), s); return [u, row(u, t)]; };
    body.lay((s, t, a, b) => { place(skin, ...spot(s, t), .0016, a, b); });
    const run = (n, f) => Array.from({ length: n }, (_, i) => f(i / (n - 1)));
    const rims = [s => spot(s, .012), t => spot(.985, t), s => spot(s, .985), t => spot(.015, t)], inner = [s => spot(lerp(.02, .98, s), .026), t => spot(.965, lerp(.02, .975, t)), s => spot(lerp(.03, .97, s), .966), t => spot(.035, lerp(.02, .975, t))];
    yield;
    rims.forEach((line, k) => { hems[k].lay(along(skin, run(60, line), .0095, .0017)); lines[k].lay(along(skin, run(60, inner[k]), .0005, .002)); });
    // One wide pocket, sewn down the middle.
    const high = share + (1 - share) * (bib ? .1 : .14), low = high + (1 - share) * .3, hold = (s, t) => { const v = lerp(high, low, t), w = (bib ? .165 : .19) / max(.1, wide(v)); return spot(.5 + (s - .5) * w, v); };
    pocket.lay((s, t, a, b) => { place(skin, ...hold(s, t), .0034 + .004 * sin(PI * s) * (1 - t) ** 2 * (1 - .8 * (1 - abs(2 * s - 1))), a, b); });
    pocketHem.lay(along(skin, run(40, s => hold(s, .06)), .011, .0044));
    pocketLines[0].lay(along(skin, run(40, s => hold(s, .135)), .0005, .0052));
    pocketLines[1].lay(along(skin, run(40, t => hold(.5, lerp(.01, .99, t))), .0006, .0052));
    pocketLines[2].lay(along(skin, run(40, s => hold(lerp(.02, .98, s), .97)), .0005, .0038));
    waistband?.lay(along(skin, run(80, s => { const u = lerp(edge(1, 0), edge(0, 0), s); return [u, waist + 2.2]; }), .019, .0022));
    // Ties round the back, a bow with two loops and two ends.
    yield;
    const tight = yield* clothOn(tube, yield* hang(tube, { ease: .0022, fall: .25, soft: 4, cinch: waist }));
    ties.forEach((strip, k) => {
      const way = k ? -1 : 1, from = edge(k, share + .008);
      strip.lay(along(tight, run(50, t => [lerp(from - way * 1.2, way * half, t), waist + 1.5 + 1.6 * sin(PI * t)]), bib ? .0085 : .012, .003));
    });
    const mid = stand(tight, half, waist + 1.5, .007), basis = [vec(), vec(), vec()], heart = vec();
    mid.extractBasis(...basis);
    heart.setFromMatrixPosition(mid);
    knot.lay(mid);
    const w = bib ? .0085 : .012, far = q => { form.body.locate(q.x, q.y, q.z, false, out); return tight.radius(out[0], out[1]) - out[2]; };
    const hung = (knots, n, h) => {
      const points = curve(knots, n).map(([x, y, z]) => {
        const q = heart.clone().addScaledVector(basis[0], x).addScaledVector(basis[1], y).addScaledVector(basis[2], z), sink = far(q) + .004;
        return sink > 0 ? q.addScaledVector(basis[2], sink) : q;
      });
      return points.map((q, i) => {
        const t = points[min(n - 1, i + 1)].clone().sub(points[max(0, i - 1)]).normalize(), across = basis[2].clone().cross(t);
        // The loop turns over at its far end, so keep one side of the strap up.
        across.copy(basis[1]).addScaledVector(t, -basis[1].dot(t));
        if (across.length() < .35) across.copy(basis[0]).addScaledVector(t, -basis[0].dot(t));
        across.normalize();
        return { p: q, along: t, across, out: across.clone().cross(t).negate(), half: h };
      });
    };
    loops.forEach((strip, k) => { const x = k ? -1 : 1; strip.lay(hung([[0, 0, .003], [x * .03, .006, .016], [x * .066, -.004, .017], [x * .083, -.016, .008], [x * .064, -.017, .001], [x * .03, -.008, 0], [0, 0, 0]], 30, w)); });
    ends.forEach((strip, k) => {
      const x = k ? -1 : 1, frames = hung([[0, -.002, .002], [x * .014, -.04, .005], [x * .027, -.1, .003], [x * .032, -.17 - .02 * k, .002]], 18, w);
      for (const f of frames) { f.across.copy(basis[0]).addScaledVector(f.along, -basis[0].dot(f.along)).normalize(); f.out.copy(f.along).cross(f.across).negate(); if (f.out.dot(basis[2]) < 0) f.out.negate(); }
      strip.lay(frames);
    });
    if (bib) {
      yield;
      // The straps go down between the chest and the arms.
      yield* form.bridge({ rows: tube.rows, top: tube.top, map: tube.chest });
      const over = yield* clothOn(tube, yield* hang(tube, { ease: .003, fall: .9, soft: 9, map: tube.chest }));
      // One line from corner to corner, drawn tight behind the neck, which is off
      // the middle when the trunk leans over one hip, so that the
      // two halves of the strap meet without a point.
      const halves = straps.map((_, k) => {
        const way = k ? -1 : 1, corner = form.local(skin.point(...spot(k ? .09 : .91, .075)));
        let last = way * 20;
        return curve([corner.toArray(), [neck.x + way * .098, lerp(corner.y, neck.y - .03, .55), .1], [neck.x + way * .095, neck.y - .01, neck.z + .005], [neck.x + way * .066, neck.y + .002, neck.z - .074], [neck.x + way * .036, neck.y - .004, neck.z - .092], [neck.x, neck.y - .006, neck.z - .098]], 70)
          .map((q, i) => {
            let [u, v] = locate(q);
            // A shoulder that rolls forward would carry the strap out with it.
            // Walk back over the cloth to where a strap may lie.
            const most = way * q[0] + lerp(.037, .022, smooth(i / 69, .25, .36));
            for (let pass = 0; pass < 6; pass++) {
              const here = form.local(over.point(u, v));
              if (way * here.x < most + .001) break;
              [u, v] = locate([way * most, here.y, here.z]);
            }
            u -= columns * Math.round((u - last) / columns);
            last = u;
            return [u, v];
          });
      });
      const frames = taut(along(over, [...halves[0], ...halves[1].toReversed().slice(1).map(([u, v]) => [u + columns, v])], .0105), 90);
      straps.forEach((strip, k) => {
        const own = (k ? frames.slice(69).toReversed() : frames.slice(0, 70)).map(({ p: q, out: n, along: t, across, half: h }) => ({ p: q.clone().addScaledVector(n, .0036), out: n, along: k ? t.clone().negate() : t, across: k ? across.clone().negate() : across, half: h }));
        strip.lay(own);
        for (const j of [0, 1]) studs[2 * k + j].lay(stand(skin, ...spot(k ? .09 : .91, j ? .02 : .055), .0052));
        if (!k) { const { p: q, along: t, out: n } = own[15]; slide.lay(new Matrix4().makeBasis(t.clone().cross(n), t, n).setPosition(q.clone().addScaledVector(n, .0018))); }
      });
    }
    const [l, r] = [edge(1, .5), edge(0, .5)];
    form.cover({ map }, (u, v) => { const x = u > half ? u - columns : u; return v > top && v < row(x, 1) && x > l && x < r; });
  };
};
