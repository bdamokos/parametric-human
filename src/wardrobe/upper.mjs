import { layGrain } from './grain.mjs';
import { Color, MathUtils, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { bindGarment, fittedPositions, hideCovered } from '../garment.mjs';
import { worldPoint } from '../math.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { tailor } from '../tailoring.mjs';
import { armTest, castWrists, headTest, has, coversTop, hasCoat, limbLength, underNeck, waist, watchedWrists } from './patterns.mjs';
import { seatedRise } from './pants-block.mjs';
import { bodice } from './bodice.mjs';
import { readCut } from './cut.mjs';
import { jersey } from './foundation.mjs';
import { sleeveData } from './sleeve-pattern.mjs';
import { fitCuffs } from './cuff-fit.mjs';
import { bared, cuffRest, slim } from './cuff-rest.mjs';
import { elbowDrape, elbowFit, sleeveProfile } from './elbow-fit.mjs';
import { tucked } from './shirt-tuck.mjs';
import { sleeveFabric } from './sleeve-fabric.mjs';
import { thicken, wornUp } from './rolled-sleeve.mjs';
import { shoulderFit } from './shoulder-fit.mjs';
import { shoulderCloth } from './shoulder-shell.mjs';
import { trunkFit } from './trunk-fit.mjs';
import { hangOpen, within } from './worn-open.mjs';
import { collarEdge } from './coat-lapel.mjs';
import { overlapSide } from './coat-details.mjs';
import { motionPanel, motionPanels } from '../shared/cloth.mjs';
import { trimPockets } from '../shared/pocket-cloth.mjs';
import { bump, dipBelow, gathered, maternity } from './maternity.mjs';
import { finish, made } from '../shared/pose-grid.mjs';
import { openFront, slit } from './open-front.mjs';
import { trimColor } from '../shared/trim.mjs';
import { sew } from './notions.mjs';
import { opening as neckOpening } from './shirt-collars.mjs';
import { textileInSteps } from './textiles.mjs';

// The shell keeps the same sewn waist as the foundation pieces. Each
// pattern can reshape it before refinement and add trims after cutting.
export function upper(cut) {
  const { slot = 'top' } = cut;
  return {
    slots: [slot], options: ['color', 'trim', 'cut', 'maternity', ...cut.weave === 'oxford' ? ['buttoned'] : cut.magnetic ? ['buttons'] : [], ...cut.worn ? ['sleeves'] : [], ...cut.waist ? ['tuck'] : [], ...cut.fastening ? ['open'] : []],
    install: Object.assign(function* ({ figure, recipe, options, own }) {
      if (cut.adult || cut.magnetic) adultsOnly(figure, 'This garment');
      if (options.open && cut.fastening) adultsOnly(figure, 'Open outerwear');
      const spec = tucked(wornUp(cut, options), options), { long, sleeve = .74, vee = 0 } = spec;
      if (spec.weave === 'oxford' && options.buttoned !== undefined && typeof options.buttoned !== 'boolean') {
        throw new TypeError('Expected a boolean for oxford_shirt.buttoned');
      }
      if (spec.magnetic && options.buttons !== undefined && typeof options.buttons !== 'boolean') {
        throw new TypeError('Expected a boolean for magnetic_shirt.buttons');
      }
      readCut(options);
      const asked = maternity(figure, slot, options.maternity, { usual: spec.waistRise ? 'empire' : jersey(spec) || !spec.extend ? 'ruched' : 'relaxed', opens: Boolean(spec.opens) });
      // Closed with `open`, it keeps the room for the belly.
      const worn = asked === 'open' && options.open != null ? 'relaxed' : asked;
      if (spec.half && worn !== 'none') throw new RangeError("Expected tuck 'in' or 'out' over a pregnant belly");
      const parts = worn === 'open' && spec.opens;
      if (slot === 'top' && coversTop(recipe)) return;
      // Both sleeves are rolled above the elbow over a forearm cast.
      if (long && slot !== 'outerwear' && castWrists(recipe).size) return yield* upper({ ...spec, long: false, ribbed: false, rolled: true, sleeve: .8 }).install({ figure, recipe, options, own });
      // A tucked top ends at the skin, one that hangs out goes over the waistband.
      const hung = Boolean(spec.extend), loose = worn === 'relaxed' || worn === 'open' ? .006 : 0;
      // A ribbed hem draws in below the belly.
      const belly = bump(figure, slot === 'outerwear' ? { ease: .034 + loose, fall: .3 } : { ease: (hung ? .021 : .010) + loose, fall: worn === 'empire' ? gathered(figure) : spec.snug ? .75 : worn === 'relaxed' ? .3 : .55 });
      const dip = hung || spec.waistRise ? null : dipBelow(figure, recipe);
      const simple = !figure.atLeast('cloth', 'woven');
      const open = Number(options.open ?? 0);
      if (!(open >= 0 && open <= 1)) throw new RangeError('Expected `open` as true, false or a share from 0 to 1');
      if (spec.fastening?.whole && open % 1) throw new RangeError('Expected `open` as true or false for a double-breasted coat');
      if (open && worn !== 'none') throw new RangeError("Expected `open` as false or 0 over a pregnant belly. `maternity: 'open'` parts the fronts of a coat there");
      if (open && !figure.lod[0].some(m => m.material.name === 'Garment_top')) throw new RangeError('Expected a garment for the top slot to wear under an open coat');
      const material = yield* textileInSteps(slot, own, simple, spec.weave);
      const main = new Color(options.color ?? spec.color);
      // Ribs and turned edges of the same yarn are a tone of its colour.
      const trim = trimColor(main, options, spec);
      const neck = worldPoint(figure.bones.neck_01), shoulder = worldPoint(figure.bones.upperarm_l);
      const belt = waist(figure) + (spec.waistRise ?? 0);
      // A buttoned Oxford reaches the stand across the entire chest.
      // Cut away the throat only when its two foreparts are open.
      const opening = spec.weave === 'oxford' && (options.buttoned ?? true) ? 0 : vee;
      const height = neck.y + .012 * figure.nativeHeight + (spec.neck ?? 0);
      const length = long ? limbLength(figure, 'lowerarm_', 'hand_', sleeve)
        : limbLength(figure, 'upperarm_', 'lowerarm_', sleeve);
      const seatedTuck = spec.tucked && has(recipe, 'seated_trousers');
      const hip = seatedTuck && worldPoint(figure.bones.thigh_l);
      const rise = seatedTuck && (z => seatedRise(z - hip.z));
      const restore = [], fits = [[], []], motion = sleeveData(figure, spec);
      const firstPanel = motionPanels(figure).length, levels = [], arms = [[], []], cuffs = [[], []];
      let web, trunk, net, parted;
      const watches = watchedWrists(recipe);
      for (const level of [0, 1]) {
        yield;
        const body = figure.lod[level].find(mesh => mesh.material.name === contract.asset.materials.skin), whole = (open && body.geometry.userData.fullIndex || body.geometry.index).array.slice();
        const arm = armTest(figure, body), chin = headTest(figure, body), atNeck = new Uint8Array(body.geometry.attributes.position.count);
        function cover(p, i) {
          if (arm(i)) return length(p);
          const z = p.z - neck.z;
          const plunge = opening * Math.max(0, 1 - Math.abs(p.x) / (spec.veeWidth ?? .075)) * MathUtils.smoothstep(z, .01, .048);
          let collar = height - p.y - .35 * z + .58 * Math.max(0, Math.hypot(p.x, z) - .065) - plunge;
          if (collar > 0 && chin(i)) collar = -collar;
          // The sides of a V are steep: the same way under the cloth is a longer way down.
          const steep = plunge > 0 ? Math.hypot(1, opening / (spec.veeWidth ?? .075)) : 1;
          atNeck[i] = collar <= .006 ? 1 : collar <= underNeck(z) * steep ? 2 : 0;
          return Math.min(p.y - belt + (dip ? dip(p) : 0), collar);
        }
        const ctx = { figure, recipe, options, own, body, spec, level, simple, main, trim, belt, neck, shoulder, rise, open, worn, belly, dip, parts: Boolean(parts) };
        const { geometry, depth, inset, seam, full } = yield* bodice(ctx, cover);
        own(geometry);
        yield;
        Object.assign(ctx, { geometry, inset, full });
        if (spec.shape) {
          spec.shape(ctx);
          geometry.computeVertexNormals();
        }
        // The plain net before any colour is cut into it.
        if (level) net = { attributes: geometry.clone().attributes, index: geometry.index.array.slice(), inset: inset.slice() };
        // Cut the placket separately for each pattern, omitting the fixed
        // centre zip used by the foundation jacket.
        const yoke = spec.yoke && (p => spec.yoke(p, ctx));
        yield;
        const sewn = yield* tailor(figure, geometry, inset, simple ? 1 : level, 'top', main, trim, Boolean(long), { shaped: true, yoke, seam, sewn: Boolean(spec.extend || spec.tucked), collared: spec.collared });
        const interior = parts ? slit(geometry, sewn, belt + parts.top * (shoulder.y - belt)) : sewn;
        yield;
        const mesh = bindGarment(figure, geometry, material, { lod: level });
        if (open && !level) parted = { top: neckOpening({ geometry, inset: interior, neck }), rim: collarEdge({ geometry, inset: interior, neck }) };
        yield;
        const tail = yield* made(spec.extend?.({ ...ctx, mesh, inset: interior }));
        if (tail) fits[level].push(tail);
        yield;
        if (seatedTuck) ctx.belt -= .017;
        const details = spec.decorate && (yield* sew({ ...ctx, mesh, inset: interior, tail: tail?.mesh }, spec.decorate));
        if (details) yield* made(spec.finishDetails?.(details, ctx));
        if (parts) yield* openFront({ ...ctx, mesh, inset: interior }, { mesh, details, tail: tail && { mesh: tail.mesh, ...tail.front } }, { ...parts, top: belt + parts.top * (shoulder.y - belt) });
        if (details) trimPockets(figure, slot, level, details);
        yield;
        yield* layGrain(figure, mesh, 'bodice');
        if (motion.length) {
          motionPanel(figure, mesh, 'sleeve', motion);
          if (details) motionPanel(figure, details, 'sleeve', motion);
        }
        levels.push({ mesh, tail, body, details, skin: fittedPositions(body), whole });
        // One can look a long way into a cuff. A watch draws it back further.
        // One worn up lies close, and the skin under it ends below the crook.
        const reserve = i => spec.up ? spec.up.lined : watches.has(body.geometry.attributes.position.getX(i) > 0 ? 'wrist_l' : 'wrist_r')
          ? bared + .060 : bared;
        // What the gap of an open coat shows is left to the clothes beneath.
        const { position } = body.geometry.attributes;
        const bare = i => open && position.getZ(i) > neck.z && Math.abs(position.getX(i)) < .7 * shoulder.x && !arm(i);
        yield;
        restore.push(hideCovered(body, i => depth[i] > (long && arm(i) ? reserve(i) : 0) && !atNeck[i] && !bare(i), {
          beneath: i => atNeck[i] === 2,
          // A coarse triangle at the wrist can reach all the way to
          // the crook. Tuck its covered end deeper under a long sleeve.
          // Skin that runs on under a neckline as far as a full upper chest
          // or a broad shoulder would come through the cloth there.
          tuck: i => Math.min(depth[i] * .5, atNeck[i] === 2 || !arm(i) && body.geometry.attributes.position.getY(i) > shoulder.y - .12 ? .04
            : level && long && arm(i) ? .028 : .015),
        }));
        // A sleeve worn up is close all round, and one looks into its end.
        if (long) slim(body, i => arm(i) ? depth[i] - (spec.up ? .015 : 0) : 0);
      }
      if (open) restore.push(...wearOpen(figure, levels, { options, open, spec, belt, neck, shoulder, ...parted }));
      if (spec.structured) for (const mesh of figure.lod.flat()) if (mesh.material.name === material.name) mesh.userData.structured = true;
      let panels = motionPanels(figure).slice(firstPanel).filter(p => p.kind === 'sleeve');
      const sleeves = {
        hang(level) {
          // Again in the same pose, they start from the cloth as cut.
          sleeves.release(level);
          web.hang(level);
          for (const arm of arms[level]) arm.hang(web.raised(level, arm.side));
          web.clear(level, side => arms[level].find(arm => arm.side === side)?.divide());
          for (const cuff of cuffs[level]) cuff.hang();
        },
        release(level) {
          for (const cuff of cuffs[level]) cuff.release();
          for (const arm of arms[level]) arm.release();
          web.release(level);
        },
        *ahead(level) {
          for (const arm of arms[level]) yield* arm.ahead();
          yield* web.ahead(level);
        },
      };
      // Fit the folds to the finished clothes, once.
      function* fit() {
        if (!panels) return;
        const drawn = panels.length && watches.size ? fitCuffs(figure, panels) : {};
        const [, { body, skin, whole }] = levels, { attributes } = body.geometry;
        web = yield* shoulderFit(figure, { cut: net, belt: seatedTuck ? belt + .05 : belt, grips: !spec.extend, lifted: spec.lifted, fabric: shoulderCloth(spec), levels: figure.lod.map(level => level.filter(m => m.material.name === material.name)),
          skin: { points: skin, normals: attributes.normal.array, attributes, index: whole } });
        yield;
        // The shell of the first level sets one drape for all layers. The sleeves
        // of a top under an open coat are not drawn at all.
        const drapes = {};
        for (const arm of slot === 'top' && hasCoat(recipe) ? [] : motion) {
          const { mesh } = levels[0], profile = sleeveProfile(mesh, mesh.geometry.attributes.position.array, arm);
          yield;
          if (profile && spec.up) thicken(profile, arm, spec.up);
          if (profile) drapes[arm.side] = elbowDrape(figure, arm, profile, sleeveFabric(spec));
        }
        for (const panel of panels) {
          yield;
          const level = Number(!figure.lod[0].includes(panel.mesh));
          panel.data = elbowFit(panel, drapes, level);
          arms[level].push(...panel.data);
        }
        for (const [level, { body, skin }] of long && !spec.up ? levels.entries() : []) {
          const layers = panels.filter(panel => figure.lod[level].includes(panel.mesh));
          yield;
          if (layers.length) cuffs[level] = yield* cuffRest(figure, layers, { points: skin, geometry: body.geometry, drawn });
        }
        yield;
        panels = null;
        // The trunk bends below the seam of a dress, in its skirt.
        const outer = slot === 'outerwear';
        if (!spec.waistRise && (outer || !coversTop(recipe))) {
          const own = figure.lod.map(level => level.filter(m => m.material.name === material.name));
          trunk = yield* trunkFit(figure, own, {
            belt, top: belt + .23, half: spec.half, grips: spec.weave === 'cashmere' ? .045 : spec.extend ? 0 : seatedTuck ? .075 : .012,
            stiff: outer ? .3 : spec.weave === 'oxford' ? .06 : .12, calmed: outer ? 0 : .5, heavy: outer ? 3 : 0, shares: Object.values(contract.pose.trunkShares),
            beneath: figure.lod[0].filter(m => ['Human_skin', 'Garment_bottom', outer && 'Garment_top'].includes(m.material.name)),
          });
        }
      }
      return {
        fit,
        update() {
          finish(fit());
          for (const level of [0, 1]) trunk?.release(level);
          for (const fit of fits.flat()) fit.update();
        },
        drape(state, level) {
          trunk?.release(level);
          for (const fit of fits[level]) fit.afterPose(state);
          trunk?.hang(level);
        },
        sleeves,
        // Ask for the folds of the present pose without laying them.
        ask(level) {
          trunk?.ask(level);
          web.ask(level);
          for (const arm of arms[level]) arm.ask();
        },
        ahead: level => trunk?.ahead(level) ?? [],
        dispose() { for (const undo of restore.reverse()) undo(); },
      };
    }, { dye: cut.color }),
  };
}

// A knit that is worn on its own while it is fastened, and over another top when
// its front is undone.
export function layered(spec, over) {
  const alone = upper(spec), open = upper({ ...spec, ...over, slot: 'outerwear' });
  return {
    ...open, slots: alone.slots, worn: ({ open }) => [Number(open ?? 0) ? 'outerwear' : 'top'],
    install: Object.assign(context => (Number(context.options.open ?? 0) ? open : alone).install(context), { dye: spec.color }),
  };
}

// Part the fronts over the top beneath, press that flat under them and leave
// out what they keep covered.
function wearOpen(figure, levels, { options, open, spec, belt, neck, shoulder, top, rim }) {
  const { line, edge } = spec.fastening, sy = (neck.y - belt) / .47, sx = shoulder.x / .18;
  const beneath = level => figure.lod[level].filter(m => m.material.name === 'Garment_top');
  const { inside, room, press, hem } = hangOpen(figure, levels, { foot: open < 1 ? top - open * (top - belt) : null, top, belt, shoulder, line: y => sx * line((y - belt) / sy, overlapSide({ figure, options })), edge: edge && (y => sx * edge((y - belt) / sy)),
    beneath: [...figure.lod[0].filter(m => ['Human_skin', 'Garment_bottom'].includes(m.material.name)), ...beneath(0)] });
  const p = new Vector3(), undo = [];
  for (const level of [0, 1]) for (const mesh of beneath(level)) {
    const arm = armTest(figure, mesh), { position } = mesh.geometry.attributes;
    undo.push(hideCovered(mesh, i => {
      if (arm(i)) return true;
      p.fromBufferAttribute(position, i);
      // One can look further in where the coat stands off. It lies close on the
      // upper chest, where a raised arm draws the one layer through the other.
      const look = MathUtils.lerp((edge ? .050 : .022) + 1.3 * Math.max(0, room(p)), .026, MathUtils.smoothstep(p.y, shoulder.y - .14, shoulder.y - .05));
      if (p.y < top - .03) return p.y > Math.min(belt, hem) + .06 && inside(p) > look;
      const seam = rim(Math.atan2(p.x, p.z - neck.z), 0, 0);
      return p.y < seam.y && inside(p) > .030 && Math.hypot(p.x, p.z - neck.z) > Math.hypot(seam.x, seam.z - neck.z) + .012;
    }));
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i);
      const share = MathUtils.smoothstep(inside(p), edge ? -.035 : -.012, edge ? -.012 : .006) * MathUtils.smoothstep(p.y, belt + .02, belt + .08);
      if (!share || arm(i)) continue;
      const above = MathUtils.smoothstep(p.y, top - .02, top + .01);
      // Deeper in it lies further back, so that it stays under a coat that moves.
      const deep = .028 * MathUtils.smoothstep(inside(p), -.002, .035);
      if (above < 1) press(p, (edge ? .019 : .017) + deep, share * (1 - above));
      if (above) {
        // Around the neck it stays inside the collar of the coat.
        // From there the coat runs down the chest or out to the shoulder.
        const z = p.z - neck.z, d = Math.hypot(p.x, z), turn = Math.atan2(p.x, z), seam = rim(turn, 0, 0);
        const slope = MathUtils.lerp(.3, 1.6, MathUtils.smoothstep(Math.abs(turn), .4, 1.2));
        const limit = Math.hypot(seam.x, seam.z - neck.z) - .008 - deep + slope * Math.max(0, seam.y - .008 - p.y);
        const to = MathUtils.lerp(d, within(d, limit), share * above * (1 - MathUtils.smoothstep(p.y, seam.y + .022, seam.y + .045))) / d;
        p.x *= to;
        p.z = neck.z + z * to;
      }
      position.setXYZ(i, p.x, p.y, p.z);
    }
  }
  return undo;
}
