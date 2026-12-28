// A woven neck strap with a swivel clip and a badge card in a clear holder.
import { Color, Matrix4, MeshPhysicalMaterial, MeshStandardMaterial } from 'three';
import { textileInSteps } from '../wardrobe/textiles.mjs';
import { clothOn, columns, hang, lerp, smooth, vec } from './form.mjs';
import { along, curve, taut } from './sew.mjs';
import { at, frame, plate, turned } from './notions.mjs';

const { abs, max, min } = Math;

export function* lanyard({ figure, form, work, options, own }) {
  const simple = !figure.atLeast('cloth', 'woven'), color = new Color(options.color ?? '#1f4f9c'), tone = new Color(options.trim ?? color.clone().multiplyScalar(.9));
  const web = work.finish('strap', yield* textileInSteps('strap', own, simple, 'satin'), { kind: 'fabric' });
  const steel = work.finish('clip', new MeshStandardMaterial({ roughness: .28, metalness: .95 })), card = work.finish('card', new MeshStandardMaterial({ roughness: .42 }));
  const clear = work.finish('holder', new MeshPhysicalMaterial({ color: '#f4f8fa', roughness: .12, transparent: true, opacity: .16, depthWrite: false }), { kind: 'lens' });
  const straps = [1, -1].map(way => ({ way, tape: work.tape(web, 90, { color, thick: .0011, spans: 3, length: .45, under: true }) }));
  const joint = work.solid(steel, [plate(17, 9, 4.4, { r: 1.5 }).translate(0, 0, -1)], null, { color: new Color('#b7bbbe') });
  const metal = new Color('#c2c6c9'), W = 54, H = 86, ink = new Color('#2b2f36');
  // The card hangs from the joint: y runs down from it.
  const group = [
    work.solid(steel, [turned([[3.2, 0], [3.2, 7], [2, 9], [.01, 9]], 14).rotateX(Math.PI / 2).translate(0, -4, 1.6), frame(5, 15, 1.7, 1.8, { r: 2.4 }).translate(0, -22, .8), plate(14, 4, 1, { r: 1 }).translate(0, -31, 1.2)], null, { color: metal }),
    work.solid(card, [plate(W, H, 1, { r: 3.2, bevel: .25 }).translate(0, -36 - H / 2, 0)], null, { color: new Color('#f5f6f4') }),
    work.solid(card, [plate(W - 1, 19, .16, { r: 2.6, bevel: .05 }).translate(0, -46.5, 1)], null, { color: tone }),
    work.solid(card, [plate(25, 31, .16, { r: 1, bevel: .05 }).translate(0, -75, 1)], null, { color: new Color('#c9d5de') }),
    work.solid(card, [turned([[5.6, 0], [5.6, .1]], 20).scale(1, 1.22, 1).translate(0, -71, 1.16), plate(17, 9, .1, { r: 4, bevel: .03 }).translate(0, -85.8, 1.16)], null, { color: new Color('#59636e') }),
    work.solid(card, [[34, 2.6, -97], [24, 1.8, -102.5], [28, 1.8, -106.5]].map(([w, h, y]) => plate(w, h, .1, { r: .6, bevel: .03 }).translate(0, y, 1)), null, { color: ink }),
    work.solid(card, [-1, 1].map(s => plate(s < 0 ? 13 : 9, 1.6, .1, { r: .6, bevel: .03 }).translate(s * 6, -51, 1.17)), null, { color: new Color('#ffffff') }),
    work.solid(clear, [plate(W + 7, H + 12, 2.6, { r: 4.5, bevel: .7 }).translate(0, -34 - H / 2, -.8)], null, { color: new Color('#ffffff') }),
  ];
  yield;
  return function* fit() {
    const { body, neck } = form, map = yield* hang(body, { ease: .0025, fall: .5, soft: 5 }), cloth = yield* clothOn(body, map), out = [0, 0, 0], p = vec(), n1 = vec();
    const locate = q => { form.world(...q, p); body.locate(p.x, p.y, p.z, false, out); return [out[0], out[1]]; };
    const chest = form.local(form.at.spine_03).y, end = [0, chest - .1, .14], under = form.collared, back = under ? [0, neck.y - .012, neck.z - .11] : [0, neck.y - .012, neck.z - .095];
    for (const { way, tape } of straps) {
      // From behind the neck, over the shoulder beside the collar or under it, to the joint.
      const line = curve([back, ...under ? [[way * .074, neck.y - .012, neck.z - .088], [way * .102, neck.y - .02, neck.z - .012], [way * .1, neck.y - .07, neck.z + .062]] : [[way * .062, neck.y + .002, neck.z - .078], [way * .09, neck.y - .006, neck.z - .012], [way * .08, neck.y - .055, neck.z + .055]],
        [way * .05, lerp(neck.y - .055, end[1], .42), .11], [way * .025, lerp(neck.y - .055, end[1], .72), .13], [way * .004, end[1] + .004, .14]], 90);
      let last = way > 0 ? columns / 2 : -columns / 2;
      const places = line.map(q => { let [u, v] = locate(q); u -= columns * Math.round((u - last) / columns); last = u; return [u, v]; });
      const frames = taut(along(cloth, places, .0076));
      for (const { p, out } of frames) p.addScaledVector(out, .0016 + (way < 0 ? .0004 : 0));
      // Above the notch of the lapels it runs between the coat and its collar.
      if (under) {
        const [corner, up] = under.notch[way > 0 ? 0 : 1];
        for (const f of frames) f.cross = (x, a, b) => {
          a.copy(f.p).addScaledVector(f.across, x * f.half);
          b.copy(f.out);
          const w = smooth(p.subVectors(a, corner).dot(up), -.001, .003);
          if (!w) return;
          body.locate(a.x, a.y, a.z, false, out);
          a.lerp(under.skin.point(out[0], out[1], p).addScaledVector(under.skin.normal(out[0], out[1], n1), .0028), w);
        };
      }
      tape.lay(frames);
      yield;
    }
    // The badge hangs straight down and lies on the chest or the belly below.
    const [u, v] = locate(end), top = cloth.point(u, v), n = cloth.normal(u, v), x = body.left.clone(), down = vec(0, -1, 0);
    top.addScaledVector(n, .003);
    const ahead = vec().crossVectors(x, vec(0, 1, 0)).normalize();
    x.crossVectors(vec(0, 1, 0), ahead).normalize();
    let swing = -.2;
    const q = vec();
    for (let du = -14; du <= 14; du += 2) for (let row = Math.floor(v) - 1; row < min(cloth.rows, v + 24); row++) {
      cloth.point(u + du, row, q).sub(top);
      const drop = q.dot(down), stand = q.dot(ahead);
      if (abs(q.dot(x)) < .032 && drop > .015 && drop < .135) swing = max(swing, Math.atan2(stand + .002, drop));
    }
    const m = new Matrix4().makeBasis(x, vec(0, 1, 0), ahead).multiply(new Matrix4().makeRotationX(-swing)).setPosition(top);
    joint.lay(new Matrix4().makeBasis(x, vec(0, 1, 0), ahead).multiply(new Matrix4().makeRotationX(-.5 * swing)).setPosition(top));
    for (const piece of group) piece.lay(m);
  };
}
