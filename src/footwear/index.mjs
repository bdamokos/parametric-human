import { Color } from 'three';
import { contract } from '../contract.mjs';
import { bindGarment, fittedPositions, hideCovered } from '../garment.mjs';
import { motionPanel } from '../shared/cloth.mjs';
import { setHeels } from '../shared/heels.mjs';
import { made } from '../shared/pose-grid.mjs';
import { includePatterns } from '../wardrobe/patterns.mjs';
import { textileInSteps } from '../wardrobe/textiles.mjs';
import { pair, shell } from './construction.mjs';
import { footwearResponse } from './response-hooks.mjs';
import { fitLast } from './last.mjs';
import { blockHeel, chelsea, derby, loafer } from './leather.mjs';
import { oxford, polish } from './oxford.mjs';
import { outsole } from './soles.mjs';
import { court, highTop, hiking, running } from './sport.mjs';

const skin = meshes => meshes.find(mesh => mesh.material.name === contract.asset.materials.skin);

function palette(spec, options) {
  const main = new Color(options.color ?? spec.color), trim = new Color(options.trim ?? spec.trim);
  const sole = new Color(spec.sole), rubber = new Color(spec.rubber ?? '#241f21');
  return {
    main, trim, sole, rubber,
    panel: main.clone().multiplyScalar(spec.contrast ?? .78),
    shade: main.clone().lerp(rubber, .26).multiplyScalar(.16),
    lining: main.clone().lerp(rubber, .48).multiplyScalar(.59),
    thread: main.clone().lerp(new Color('#ddc6a5'), spec.thread ?? .18),
    welt: sole.clone().lerp(new Color(spec.welt ?? '#ae7751'), .59),
    steel: new Color('#bdbcb2'), brass: new Color('#c89f65'),
  };
}

// Lower heels are those of flat shoes, in metres.
const RAISED = .02;
function pattern(spec, decorate) {
  return {
    slots: ['feet'], options: ['color', 'trim'],
    * install({ figure, options, own }) {
      const body = skin(figure.lod[0]), points = fittedPositions(body);
      const simple = !figure.atLeast('cloth', 'woven'), build = pair(body, simple);
      const colors = palette(spec, options);
      const lasts = ['l', 'r'].map(side => fitLast(figure, points, side, spec));
      const forget = spec.heel >= RAISED && setHeels(figure.skeleton, spec.heel);
      for (const last of lasts) {
        yield;
        const ctx = build.shoe(last, colors);
        const edge = outsole(ctx, spec, colors);
        yield;
        shell(ctx, edge, colors, spec.roll);
        yield;
        yield* made(decorate(ctx, colors));
      }
      const material = yield* textileInSteps('feet', own, simple, spec.weave ?? 'leather');
      if (spec.polished) polish(material);
      yield;
      const mesh = bindGarment(figure, own(yield* build.finish()), material);
      if (build.cords.length) motionPanel(figure, mesh, 'cords', build.cords);
      yield;
      // Creases and foam that move with the foot, from the level of woven cloth on.
      const give = simple ? null : footwearResponse.give?.(figure, mesh, build.parts, { ...spec, pliable: build.pliable(), loose: build.loose() });
      mesh.userData.stiff = !give;
      yield;
      const restore = figure.lod.map(meshes => {
        const mesh = skin(meshes), fitted = mesh === body ? points : fittedPositions(mesh);
        const depth = i => lasts[fitted[3 * i] > 0 ? 0 : 1].depth(fitted[3 * i + 1], fitted[3 * i + 2]);
        return hideCovered(mesh, i => depth(i) > 0, { tuck: i => Math.min(.004, .35 * depth(i)) });
      });
      return { ...give, dispose() { forget && forget(); for (const undo of restore) undo(); } };
    },
  };
}

export { pattern };

export const oxfordShoes = pattern({
  weave: 'calfskin', polished: true, leather: { depth: .0034, width: .88, ridge: .0018 },
  color: '#131519', trim: '#1e1e21', thread: .021,
  sole: '#231e1f', rubber: '#141315', welt: '#30292a',
  toe: .32, length: .024, ease: .0065, waist: .010, spring: .006, depth: .008,
  heel: .017, breast: .41, narrow: .84,
  cut: [-.004, .021, .010], padding: .012, roll: .0029,
}, oxford);

// Cut heights at the side, tongue and back are relative to the ankle.
// Shaft height is a share of the shin. All other lengths are in metres.
// `leather` is how the vamp creases, `foam` how far a free sole swells.
export const footwear = includePatterns({
  court_sneaker: pattern({
    foam: .0024, leather: { depth: .0028, width: 1.15, ridge: .0013 },
    style: 'court', color: '#f1ede0', trim: '#235848', sole: '#f2ead8', rubber: '#996642', welt: '#c9bca1',
    toe: .68, ease: .008, waist: .004, spring: .008, depth: .021, lug: .0018,
    cut: [.006, .027, .019], padding: .013, roll: .0056,
  }, court),
  runner: pattern({
    foam: .0042, leather: { depth: .0026, width: 1.42, ridge: .0010 },
    style: 'running', color: '#537581', trim: '#ee7041', weave: 'knit', contrast: .53,
    sole: '#ede9d8', rubber: '#293238', welt: '#728d93',
    toe: .72, ease: .011, waist: .008, spring: .016, depth: .029, lug: .0038,
    cut: [.005, .027, .022], padding: .014, roll: .006,
  }, running),
  derby: pattern({
    weave: 'calfskin', leather: { depth: .0035, width: .92, ridge: .0017 },
    color: '#80432c', trim: '#332220', sole: '#4b2c1f', thread: .125, contrast: .9,
    toe: .31, toeExtension: .009, length: .021, ease: .0075, waist: .009, spring: .0095, depth: .009, heel: .013, breast: .38,
    cut: [-.003, .023, .011], padding: .012, roll: .0034,
  }, derby),
  penny_loafer: pattern({
    leather: { depth: .0033, width: .92, ridge: .0017 },
    color: '#662d38', trim: '#451e28', sole: '#412925', thread: .21, contrast: 1.16,
    toe: .795, ease: .007, waist: .006, spring: .006, depth: .009, heel: .011, breast: .36,
    cut: [-.006, .021, .009], padding: .012, roll: .0038, throat: .011,
  }, loafer),
  chelsea_boot: pattern({
    weave: 'calfskin', leather: { depth: .0035, width: .93, ridge: .0017 },
    color: '#623b2a', trim: '#291e20', sole: '#493428', thread: .1,
    toe: .53, length: .021, ease: .008, waist: .008, spring: .007, depth: .013, heel: .016, breast: .37,
    cut: [.017, .026, .016], padding: .012, roll: .0034, shaft: .23,
  }, chelsea),
  hiking_boot: pattern({
    foam: .0026, leather: { depth: .0026, width: 1.25, ridge: .0012 },
    style: 'trail', weave: 'suede', color: '#936243', trim: '#e39843', sole: '#574942', rubber: '#282727',
    toe: .81, ease: .013, waist: .004, spring: .014, depth: .029, lug: .006,
    cut: [.018, .027, .017], padding: .016, roll: .007, shaft: .20, dip: .011,
  }, hiking),
  high_top: pattern({
    foam: .0016, leather: { depth: .0024, width: 1.32, ridge: .0011 },
    style: 'canvas', weave: 'canvas', color: '#993f36', trim: '#392831', sole: '#efe8d6', rubber: '#755039',
    toe: .72, ease: .009, waist: .003, spring: .011, depth: .022, lug: .0019, thread: .62,
    cut: [.017, .024, .015], padding: .012, roll: .004, shaft: .155, dip: .004,
  }, highTop),
  block_heel: pattern({
    leather: { depth: .0032, width: .92, ridge: .0016 },
    color: '#c1997c', trim: '#39282c', sole: '#51372b', welt: '#83563c', thread: .027,
    toe: .48, length: .017, ease: .006, waist: .011, spring: .006, depth: .008,
    heel: .024, breast: .43, narrow: .77,
    cut: [-.009, .019, .007], padding: .012, roll: .003, throat: .026,
  }, blockHeel),
});
