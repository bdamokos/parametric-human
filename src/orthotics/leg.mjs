// An ankle-foot orthosis and a hinged knee brace.
import { Color, CylinderGeometry } from 'three';
import { frameOf, loop, mergeParts } from './solids.mjs';
import { clamp, lerp, smooth, tau, vec } from './field.mjs';
import { fabrics } from './fabrics.mjs';
import { covering, createPress, gathers, over, ring, strap, wrapAngle } from './laying.mjs';
import { Limb, ridge } from './limb.mjs';
import { Work } from './work.mjs';
import { choose, colour, orthosis } from './part.mjs';

const { abs, max, min, PI, sqrt } = Math;

function legOf(figure, side, from, to) {
  const name = joint => joint + '_' + side;
  return new Limb(figure, {
    joints: ['thigh', 'calf', 'foot'].map(name), tip: vec(0, -.11, .004), from, to, reach: [.09, .035], front: vec(0, 0, 1), radius: .34,
    turns: [{ bone: name('thigh') }, { bone: name('calf'), from: -.05, to: .05 }],
    on: joint => /^(thigh|calf|foot|ball)/.test(joint) && joint.endsWith(name('')),
  });
}
const wearsSkirt = figure => /skirt|dress/.test(JSON.stringify(figure.recipe?.wardrobe ?? ''));
const shinOf = figure => vec().setFromMatrixPosition(figure.bones.calf_l.matrixWorld).distanceTo(vec().setFromMatrixPosition(figure.bones.foot_l.matrixWorld));

// ---- Ankle-foot orthosis -------------------------------------------------

const shells = { carbon: { color: '#4a4d52', roughness: .34 }, polymer: { color: '#eceae4', roughness: .42 } };

function* ankleFoot({ figure, options, own, addMesh, socket, sides }) {
  const material = choose(options.material ?? 'carbon', Object.keys(shells), 'material'), { color, roughness } = shells[material], tint = colour(options.color, color);
  const { sock = material === 'polymer' ? '#59616b' : '#a9b0b9', over: outside = false } = options, work = new Work(figure, 'ankle_foot_orthosis', { own, addMesh, socket });
  work.finish('shell', { color: tint, roughness, tile: .013, kind: 'enamel', envMapIntensity: 1.1, ...material === 'carbon' ? { map: fabrics.twill() } : {} });
  work.finish('strap', { color: '#1d1f22', roughness: .9, tile: .016, kind: 'fabric', bumpMap: fabrics.loops(), bumpScale: .6 });
  work.finish('pad', { color: '#3a3d42', roughness: .95, tile: .012, kind: 'fabric', bumpMap: fabrics.jersey(), bumpScale: .5 });
  work.finish('metal', { color: '#b9bec4', roughness: .28, metalness: .9 });
  if (sock) work.finish('sock', { color: colour(sock === true ? undefined : sock, '#a9b0b9'), roughness: .95, tile: .022, kind: 'knit', bumpMap: fabrics.rib(), bumpScale: 1.2 });
  const legs = [], { press, lift: release } = createPress(figure);
  for (const side of sides) {
    yield;
    const shin = shinOf(figure), limb = legOf(figure, side, outside ? -.08 : .02, shin + .085), way = side === 'l' ? 1 : -1;
    legs.push({
      side, limb, shin, way,
      shell: work.sheet('shell', 40, 64, { thick: .0032, size: [.26, .4] }),
      sock: sock && !outside && work.sheet('sock', 64, 44, { thick: .0012, round: true, size: [.3, .36] }),
      band: work.sheet('strap', 56, 6, { size: [.26, .042] }),
      back: work.sheet('strap', 34, 6, { size: [.15, .038] }),
      pad: work.sheet('pad', 40, 8, { size: [.2, .055] }),
      rivets: [0, 1].map(() => work.solid('metal', new CylinderGeometry(.0045, .0052, .0018, 20).rotateX(PI / 2))),
      ring: work.solid('metal', mergeParts([loop(.0225, .0065, .0014)])),
      cuff: work.sheet('pad', 40, 3, { size: [.26, .014] }),
    });
  }
  return () => {
    release();
    for (const { side, limb, shin, way, ...parts } of legs) {
      limb.pose();
      const { number } = limb, skin = s => [number['calf_' + side], number['foot_' + side], smooth(s, shin - .03, shin + .035)];
      if (outside) {
        // The strap holds the trouser leg tight. In front of the shin it hangs loose again down to the shoe.
        const held = gathers(.13 * shin, shin + .08, .24 * shin);
        press(limb, limb.draw(['skin']), ['bottom'], (angle, s) => {
          const { tight, share } = held(angle, s), loose = smooth(abs(wrapAngle(angle)), 1.75, .7) * smooth(s / shin, .34, .62);
          return { tight: tight + .004 * loose * (1 + .7 * Math.sin(95 * s + 2.2 * Math.sin(2 * angle))), share: max(share, lerp(.42, .92, smooth(s / shin, .74, .95)) * loose) };
        });
      }
      const body = limb.draw(outside ? ['skin', 'bottom'] : ['skin']), base = limb.wrap(body, { passes: 16, gap: .0012 });
      // It lies in the shoe and, unless it goes over them, under the trousers.
      const { hidden, clear, hide } = covering(limb, body, [...outside ? [] : [{ kinds: ['bottom'], depth: .014 }], { kinds: ['feet'], depth: -.016, room: outside }]);
      const high = .15 * shin, low = shin + .07;
      // The shell clasps the calf, narrows above the ankle and widens round the heel.
      const half = s => { const x = s / shin; return 1.72 - .62 * smooth(x, .36, .58) + .3 * smooth(x, .8, .97); };
      const top = angle => high + .012 * (1 - smooth(abs(wrapAngle(angle - PI)), 0, 1.1)) + .016 * smooth(abs(wrapAngle(angle - PI)), 1.35, 1.75);
      const ribs = s => .0024 * smooth(s / shin, .55, .7) * (1 - smooth(s / shin, 1.02, 1.12));
      const shaped = clear(base, .0052);
      const shellAt = (s, t) => { const rough = lerp(high, low, t), angle = PI + (2 * s - 1) * half(rough); return [angle, lerp(top(angle), low, t)]; };
      const shellLift = (angle, s) => .0048 + ribs(s) * (ridge(abs(wrapAngle(angle - PI)) - .78 * half(s), .05, .12)) + .003 * (1 - smooth(s, high, high + .02));
      parts.shell.lay((s, t, p) => {
        const [angle, at] = shellAt(s, t);
        limb.place(angle, at, limb.read(shaped, angle, at) + shellLift(angle, at), p);
      }, (s, t) => skin(shellAt(s, t)[1]));
      hide(parts.shell, (s, t) => shellAt(s, t)[0], (s, t) => shellAt(s, t)[1]);
      if (parts.sock) {
        const edge = .1 * shin;
        parts.sock.lay(ring(limb, base, .0008, edge, shin + .06, .0012), (s, t) => skin(lerp(edge, shin + .06, t)));
        hide(parts.sock, s => -PI + tau * s, (s, t) => lerp(edge, shin + .06, t));
      }
      const at = .245 * shin, edge = half(at), under = (angle, s) => (abs(wrapAngle(angle - PI)) < half(s) ? .0052 : .001 + .0045 * ridge(s - at, .025, .004));
      const laid = clear(over(limb, base, under, 5), .003);
      const start = -PI + edge, finish = PI - edge, along = fixed => () => skin(fixed), slide = (from, to) => s => lerp(from, to, s);
      parts.pad.lay(strap(limb, shaped, .0052, [start + .1, finish - .1], at, .056, { thick: .004 }), along(at));
      hide(parts.pad, slide(start + .1, finish - .1), () => at);
      const span = [start - .34, finish + .12];
      parts.band.lay(strap(limb, laid, .0022, span, at, .042), along(at));
      hide(parts.band, slide(...span), () => at);
      const fold = way > 0 ? [-.35, finish + .1] : [start - .1, .35];
      parts.back.lay(strap(limb, laid, .0044, fold, at, .038, { end: way > 0 ? -1 : 1 }), along(at));
      hide(parts.back, slide(...fold), () => at);
      parts.rivets.forEach((rivet, i) => rivet.lay(limb.stand(laid, way > 0 ? start - .2 : finish + .2, at + (i ? .011 : -.011), .0026), skin(at)));
      parts.ring.lay(limb.stand(laid, way > 0 ? finish + .1 : start - .1, at, .0032), skin(at));
      if (hidden(finish, at)) for (const piece of [...parts.rivets, parts.ring]) piece.shown = []; else for (const piece of [...parts.rivets, parts.ring]) piece.shown = null;
      const rim = s => { const angle = PI + (2 * s - 1) * (half(high) - .02); return [angle, top(angle)]; };
      parts.cuff.lay((s, t, p) => {
        const [angle, from] = rim(s), down = from + lerp(-.0045, .009, t);
        limb.place(angle, down, limb.read(shaped, angle, down) + .0032, p);
        return .0034;
      }, s => skin(rim(s)[1]));
      hide(parts.cuff, s => rim(s)[0], s => rim(s)[1]);
    }
    work.finishUp();
  };
}

// ---- Hinged knee brace ---------------------------------------------------

function* knee({ figure, options, own, addMesh, socket, sides }) {
  const tint = colour(options.color, '#2c2f35'), accent = colour(options.trim, '#6d747d'), work = new Work(figure, 'hinged_knee_brace', { own, addMesh, socket });
  const { over: outside = null } = options;
  if (outside !== null && typeof outside !== 'boolean') throw new TypeError('Expected over as true or false');
  work.finish('sleeve', { color: tint, roughness: .92, tile: .014, kind: 'fabric', bumpMap: fabrics.jersey(), bumpScale: .5 });
  work.finish('binding', { color: accent, roughness: .85, tile: .01, kind: 'fabric', bumpMap: fabrics.webbing(), bumpScale: .5 });
  work.finish('strap', { color: '#17181b', roughness: .92, tile: .016, kind: 'fabric', bumpMap: fabrics.loops(), bumpScale: .6 });
  work.finish('metal', { color: '#a9afb6', roughness: .34, metalness: .92 });
  work.finish('plastic', { color: '#1b1c1f', roughness: .45 });
  const legs = [], white = new Color(1, 1, 1), { press, lift: release } = createPress(figure);
  for (const side of sides) {
    yield;
    const k = shinOf(figure) / .416, limb = legOf(figure, side, -.33 * k, .33 * k);
    const hinge = () => ({
      bars: [0, 1].map(() => work.sheet('metal', 6, 26, { thick: .0026, size: [.015, .13], turned: false })),
      disc: work.solid('plastic', new CylinderGeometry(.0205, .0215, .0065, 40).rotateX(PI / 2)),
      plate: work.solid('metal', mergeParts([new CylinderGeometry(.0165, .0172, .0016, 40).rotateX(PI / 2), ...[-1, 1].map(i => new CylinderGeometry(.0034, .0036, .0024, 20).rotateX(PI / 2).translate(0, .0078 * i, .001))])),
      cushion: work.solid('sleeve', new CylinderGeometry(.027, .031, .006, 40).rotateX(PI / 2)),
    });
    legs.push({
      side, limb, k,
      upper: work.sheet('sleeve', 96, 34, { thick: .0036, round: true, size: [.42, .16] }),
      lower: work.sheet('sleeve', 96, 34, { thick: .0036, round: true, size: [.38, .16] }),
      edges: [0, 1].map(() => work.sheet('binding', 96, 3, { thick: .0044, round: true, size: [.4, .011] })),
      eye: work.cord('binding', 61, { radius: .0042, flat: .7, sides: 10, color: white }),
      hinges: [hinge(), hinge()],
      straps: [0, 1, 2, 3].map(() => ({ band: work.sheet('strap', 96, 6, { round: true, size: [.42, .036] }), tab: work.sheet('strap', 30, 6, { size: [.12, .034] }), patch: work.sheet('binding', 8, 5, { size: [.022, .03] }),
        loop: work.solid('plastic', loop(.0212, .0065, .0022)) })),
    });
  }
  return () => {
    release();
    for (const { side, limb, k, upper, lower, edges, eye, hinges, straps } of legs) {
      limb.pose();
      const { number, field } = limb, skin = s => [number['thigh_' + side], number['calf_' + side], smooth(s, -.05, .05)];
      // Over close trousers. Under wide ones, and under a skirt, only what they leave bare is drawn.
      const bare = limb.draw(['skin']), far = limb.draw(['bottom']);
      let slack = 0, cells = 0, all = 0;
      for (let v = Math.ceil(limb.row(-.16 * k)); v < limb.row(.16 * k); v++) for (let u = 0; u < field.columns; u++, all++) {
        const i = v * field.columns + u;
        if (far[i]) { slack += max(0, far[i] - bare[i]); cells++; }
      }
      const onTop = !wearsSkirt(figure) && cells > .9 * all && (outside ?? slack / cells < .05);
      if (onTop) press(limb, bare, ['bottom'], gathers(-.158 * k, .158 * k, .15 * k));
      // One can look up under the hem of shorts, so only trousers down over the calf hide it.
      const body = onTop ? limb.draw(['skin', 'bottom']) : bare, { hidden: covered, clear, hide } = covering(limb, body, onTop ? [] : [{ kinds: ['bottom'], depth: .3 * k }]);
      const { bones } = figure, [hip, joint, ankle] = ['thigh_', 'calf_', 'foot_'].map(name => vec().setFromMatrixPosition(bones[name + side].matrixWorld));
      // Folds in the hollow of a bent knee need room.
      const flex = clamp(1 - joint.clone().sub(hip).normalize().dot(ankle.clone().sub(joint).normalize()));
      const base = clear(over(limb, limb.wrap(body, { passes: 18, gap: .0012 }), (angle, s) => .014 * flex * smooth(abs(angle), 1.5, 2.4) * (1 - smooth(abs(s), .018 * k, .06 * k)), 0), .006);
      const reach = .165 * k, middle = -.014 * k, wide = .6, tall = .036 * k, turn = s => -PI + tau * s;
      const open = angle => (abs(angle) < wide ? tall * sqrt(1 - (angle / wide) ** 2) : 0), lift = .0045;
      upper.lay(ring(limb, base, lift, -reach, angle => middle - open(angle)), (s, t) => skin(lerp(-reach, middle - open(turn(s)), t)));
      lower.lay(ring(limb, base, lift, angle => middle + open(angle), reach), (s, t) => skin(lerp(middle + open(turn(s)), reach, t)));
      hide(upper, turn, (s, t) => lerp(-reach, middle, t));
      hide(lower, turn, (s, t) => lerp(middle, reach, t));
      edges.forEach((edge, i) => {
        const at = i ? reach : -reach, [from, to] = i ? [at - .009, at + .0012] : [at - .0012, at + .009];
        edge.lay(ring(limb, base, lift + .0006, from, to), () => skin(at));
        hide(edge, turn, () => at);
      });
      const eyeAt = t => [wide * Math.sin(tau * t), middle - tall * Math.cos(tau * t)];
      const points = Array.from({ length: 61 }, (_, i) => { const [angle, s] = eyeAt(i / 60); return limb.place(angle, s, limb.read(base, angle, s) + lift - .0006, vec()); });
      const ways = points.map((_, i) => { const [angle, s] = eyeAt(i / 60); return limb.place(angle, s, 1, vec()).sub(limb.place(angle, s, 0, vec())); });
      eye.lay(points, t => skin(eyeAt(t)[1]), i => ways[i]);
      eye.shown = covered(0, middle) ? [] : null;

      const ways2 = [hip.clone().sub(joint).normalize(), ankle.clone().sub(joint).normalize()], frame = limb.frames[Math.round(limb.row(0))];
      const pivot = joint.clone().addScaledVector(frame.front, -.006), out = [0, 0, 0], point = vec();
      // What the straps go over: the sleeve and the bars, which stand off it where the leg is hollow.
      const beneath = over(limb, base, () => lift, 0);
      hinges.forEach(({ bars, disc, plate, cushion }, i) => {
        const way = i ? -1 : 1, lateral = frame.left.clone().multiplyScalar(way);
        // How far out the outside of the sleeve lies at a point of the plane of the hinge.
        const reachOf = (from, height) => {
          let x = .055 * k;
          for (let n = 0; n < 4; n++) {
            point.copy(from).addScaledVector(lateral, x);
            if (limb.locate(point.x, point.y, point.z, out) === false) return x;
            x += field.at(base, out[0], out[1]) + height - out[2];
          }
          return x;
        };
        const stack = reachOf(pivot, lift + .005);
        bars.forEach((bar, j) => {
          const along = ways2[j], long = .132 * k, across = vec().crossVectors(along, lateral).normalize().multiplyScalar(j ? -1 : 1), n = 27, depth = [];
          for (let m = 0; m < n; m++) depth.push(reachOf(pivot.clone().addScaledVector(along, long * m / (n - 1)), lift + .0036));
          depth[0] = max(depth[0], stack);
          for (let pass = 0; pass < 30; pass++) for (let m = 1; m < n - 1; m++) depth[m] = max(depth[m], .5 * (depth[m - 1] + depth[m + 1]));
          // Rows run away from the hinge on the shin and towards it on the thigh.
          bar.lay((s, t, p) => {
            const share = j ? t : 1 - t, end = clamp((1 - share) * long / .0075), half = .0075 * sqrt(max(.05, 1 - (1 - end) ** 2)), f = share * (n - 1), m = min(n - 2, Math.floor(f));
            p.copy(pivot).addScaledVector(along, share * long).addScaledVector(lateral, lerp(depth[m], depth[m + 1], f - m)).addScaledVector(across, way * (2 * s - 1) * half * (j ? 1 : 1));
          }, () => (j ? [number['calf_' + side], number['calf_' + side], 0] : [number['thigh_' + side], number['thigh_' + side], 0]));
          bar.shown = covered(way * PI / 2, j ? .07 * k : -.07 * k) ? [] : null;
          for (let m = 0; m <= 4 * (n - 1); m++) for (let i = -2; i <= 2; i++) {
            const f = m / 4, from = min(n - 2, Math.floor(f));
            point.copy(pivot).addScaledVector(along, f / (n - 1) * long).addScaledVector(lateral, lerp(depth[from], depth[from + 1], f - from) + .0030).addScaledVector(across, .0045 * i);
            if (limb.locate(point.x, point.y, point.z, out) === false) continue;
            const v = Math.round(out[1]), at = v * field.columns + field.column(Math.round(out[0]));
            if (v >= 0 && v < field.rows) beneath[at] = max(beneath[at], out[2]);
          }
        });
        const matrix = frameOf(lateral, ways2[0].clone().sub(ways2[1]).normalize()), stand = height => matrix.clone().setPosition(pivot.clone().addScaledVector(lateral, stack + height));
        const mid = skin(0);
        cushion.lay(stand(-.0062), mid);
        disc.lay(stand(.0006), mid);
        plate.lay(stand(.0046), mid);
        for (const part of [disc, plate, cushion]) part.shown = covered(way * PI / 2, 0) ? [] : null;
      });
      const laid = field.taut(beneath, 7, 1, .5);
      straps.forEach(({ band, tab, patch, loop: buckle }, i) => {
        const at = [-.127, -.074, .062, .118][i] * k, width = i % 3 ? .034 : .038, sideOf = i % 2 ? 1 : -1;
        band.lay(ring(limb, laid, .0018, at - width / 2, at + width / 2, .0017), () => skin(at));
        hide(band, turn, () => at);
        const span = sideOf > 0 ? [-.55, .95] : [-.95, .55];
        tab.lay(strap(limb, laid, .0036, span, at, width - .003, { end: -sideOf }), () => skin(at));
        hide(tab, s => lerp(...span, s), () => at);
        const mark = sideOf > 0 ? [-.4, -.12] : [.12, .4];
        patch.lay(strap(limb, laid, .0043, mark, at, width - .011, { thick: .001 }), () => skin(at));
        hide(patch, s => lerp(...mark, s), () => at);
        buckle.lay(limb.stand(laid, sideOf * .97, at, .0046), skin(at));
        buckle.shown = covered(sideOf * .97, at) ? [] : null;
      });
    }
    work.finishUp();
  };
}

export const legParts = {
  ankle_foot_orthosis: orthosis(ankleFoot, ['side', 'material', 'sock', 'over']),
  hinged_knee_brace: orthosis(knee, ['side', 'trim', 'over']),
};
