import { layGrain } from './grain.mjs';
import { Color, MathUtils, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { bindGarment, fittedPositions, hideCovered } from '../garment.mjs';
import { worldPoint } from '../math.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { tailor } from '../tailoring.mjs';
import { adornedWrists, armTest, castWrists, headTest, has, coversTop, hasCoat, limbLength, underNeck, waist } from './patterns.mjs';
import { seatedRise } from './pants-block.mjs';
import { bodice } from './bodice.mjs';
import { readCut } from './cut.mjs';
import { jersey } from './foundation.mjs';
import { sleeveData } from './sleeve-pattern.mjs';
import { fitCuffs } from './cuff-fit.mjs';
import { bared, cuffRest, slim } from './cuff-rest.mjs';
import { elbowDrape, elbowFit, sleeveProfile } from './elbow-fit.mjs';
import { rollRoom } from './roll-room.mjs';
import { sleeveFabric } from './sleeve-fabric.mjs';
import { shoulderFit } from './shoulder-fit.mjs';
import { shoulderCloth } from './shoulder-shell.mjs';
import { trunkFit } from './trunk-fit.mjs';
import { styling } from './styling-hooks.mjs';
import { collarEdge } from './coat-lapel.mjs';
import { motionPanel, motionPanels } from '../shared/cloth.mjs';
import { trimPockets } from '../shared/pocket-cloth.mjs';
import { hangingOf } from '../shared/pocket-aside.mjs';
import { declareStays } from '../shared/stays.mjs';
import { flapLining } from './pockets.mjs';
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
    slots: [slot], options: ['color', 'trim', 'cut', 'maternity', 'wear', ...cut.weave === 'oxford' ? ['buttoned'] : cut.magnetic ? ['buttons'] : [], ...cut.worn ? ['sleeves'] : [], ...cut.waist ? ['tuck'] : [], ...cut.fastening ? ['open'] : [], ...cut.popCollar ? ['collar'] : [], ...cut.buttonCuff ? ['cuff'] : []],
    install: Object.assign(function* ({ figure, recipe, options, own }) {
      if (cut.adult || cut.magnetic) adultsOnly(figure, 'This garment');
      const styled = options.open || options.sleeves !== undefined || options.tuck !== undefined || options.collar !== undefined || options.cuff !== undefined || options.wear !== undefined;
      if (styled) {
        adultsOnly(figure, 'Wardrobe styling');
        if (!styling.wornUp) throw new RangeError('Call enableWardrobeStyling() from parametric-human/wardrobe/styling');
      }
      if (options.collar !== undefined) styling.readCollar(options);
      if (options.cuff !== undefined) styling.readCuff(options);
      const wear = options.wear !== undefined ? styling.readWear(options) : 0;
      const spec = styled ? styling.unbuttonedCuff(styling.tucked(styling.wornUp(cut, options), options), options) : cut;
      const { long, sleeve = .74, vee = 0 } = spec;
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
      const firstPanel = motionPanels(figure).length, levels = [], arms = [[], []], rooms = [[], []], cuffs = [[], []];
      let web, trunk, net, parted;
      const adorned = adornedWrists(recipe), shortCuff = long && !spec.up && sleeve <= .6;
      for (const level of [0, 1]) {
        yield;
        const body = figure.lod[level].find(mesh => mesh.material.name === contract.asset.materials.skin), whole = (open && body.geometry.userData.fullIndex || body.geometry.index).array.slice();
        const arm = armTest(figure, body), chin = headTest(figure, body), atNeck = new Uint8Array(body.geometry.attributes.position.count);
        // Inside a deep opening one sees the skin at the front, `throat` metres further down.
        const ahead = z => spec.throat ? MathUtils.smoothstep(z, 0, .03) : 0;
        function cover(p, i) {
          if (arm(i)) return length(p);
          const z = p.z - neck.z;
          const plunge = opening * Math.max(0, 1 - Math.abs(p.x) / (spec.veeWidth ?? .075)) * MathUtils.smoothstep(z, .01, .048);
          let collar = height - p.y - .35 * z + .58 * Math.max(0, Math.hypot(p.x, z) - .065) - plunge;
          if (collar > 0 && chin(i)) collar = -collar;
          // The sides of a V are steep: the same way under the cloth is a longer way down.
          const steep = plunge > 0 ? Math.hypot(1, opening / (spec.veeWidth ?? .075)) : 1;
          atNeck[i] = collar <= .006 ? 1 : collar <= underNeck(z) * steep + (spec.throat ?? 0) * ahead(z) ? 2 : 0;
          return Math.min(p.y - belt + (dip ? dip(p) : 0), collar);
        }
        const ctx = { figure, recipe, options, own, body, spec, level, simple, main, trim, belt, neck, shoulder, rise, open, worn, wear, belly, dip, parts: Boolean(parts) };
        const { geometry, depth, inset, seam, rings, full } = yield* bodice(ctx, cover);
        own(geometry);
        yield;
        Object.assign(ctx, { geometry, inset, full });
        if (spec.shape) {
          spec.shape(ctx);
          geometry.computeVertexNormals();
        }
        // The plain net before any colour is cut into it.
        if (level) net = { attributes: geometry.clone().attributes, index: geometry.index.array.slice(), inset: inset.slice(), rings, seam: spec.setIn && seam };
        // Cut the placket separately for each pattern, omitting the fixed
        // centre zip used by the foundation jacket.
        const yoke = spec.yoke && (p => spec.yoke(p, ctx));
        yield;
        const sewn = yield* tailor(figure, geometry, inset, simple ? 1 : level, 'top', main, trim, Boolean(long), { shaped: true, yoke, seam, sewn: Boolean(spec.extend || spec.tucked || spec.whole), collared: spec.collared, whole: spec.whole });
        if (!level && !simple) figure.chest?.print?.lay(geometry, sewn, spec.thin);
        const interior = parts ? slit(geometry, sewn, belt + parts.top * (shoulder.y - belt)) : sewn;
        if (wear) styling.wearUpper(ctx, geometry, { inset: interior, belt, long, rolled: Boolean(spec.up), weave: spec.weave, tucked: Boolean(spec.tucked || spec.half), slot });
        yield;
        const mesh = bindGarment(figure, geometry, material, { lod: level });
        if (open && !level) parted = { top: neckOpening({ geometry, inset: interior, neck }), rim: collarEdge({ geometry, inset: interior, neck }) };
        yield;
        const tail = yield* made(spec.extend?.({ ...ctx, mesh, inset: interior }));
        if (tail) fits[level].push(tail);
        yield;
        if (seatedTuck) ctx.belt -= .017;
        const facings = [];
        const details = spec.decorate && (yield* sew({ ...ctx, mesh, inset: interior, tail: tail?.mesh, facings }, spec.decorate));
        if (details) yield* made(spec.finishDetails?.(details, ctx));
        if (parts) yield* openFront({ ...ctx, mesh, inset: interior }, { mesh, details, tail: tail && { mesh: tail.mesh, ...tail.front } }, { ...parts, top: belt + parts.top * (shoulder.y - belt) });
        if (details) trimPockets(figure, slot, level, details);
        declareStays(figure, { level, shells: [{ mesh, faces: Infinity },
          ...tail ? [hangingOf(figure).find(piece => piece.mesh === tail.mesh) ?? { mesh: tail.mesh, faces: Infinity }] : [],
          ...details ? [{ mesh: details, faces: 0 }] : []] });
        yield;
        yield* layGrain(figure, mesh, 'bodice');
        if (motion.length) {
          motionPanel(figure, mesh, 'sleeve', motion);
          if (details) motionPanel(figure, details, 'sleeve', motion);
        }
        const lining = facings.length ? flapLining(details, facings) : null;
        const stays = spec.stays?.(ctx, mesh, details);
        levels.push({ mesh, tail, body, details, lining, stays, skin: fittedPositions(body), whole });
        const { position } = body.geometry.attributes;
        // A watch or bracelet draws the cuff up. At mid-forearm the
        // narrow opening needs less lining, clear of the closing crook.
        const reserve = i => spec.up ? spec.up.lined : shortCuff ? .025
          : adorned.has(position.getX(i) > 0 ? 'wrist_l' : 'wrist_r') ? bared + .060 : bared;
        // What the gap of an open coat shows is left to the clothes beneath.
        const bare = i => open && position.getZ(i) > neck.z && Math.abs(position.getX(i)) < .7 * shoulder.x && !arm(i);
        // The skin seen in a deep opening stays closer to its place.
        const share = i => atNeck[i] === 2 ? MathUtils.lerp(.5, .3, ahead(body.geometry.attributes.position.getZ(i) - neck.z)) : .5;
        yield;
        restore.push(hideCovered(body, i => depth[i] > (long && arm(i) ? reserve(i) : 0) && !atNeck[i] && !bare(i), {
          beneath: i => atNeck[i] === 2,
          // A coarse triangle at the wrist can reach all the way to the crook, and
          // one at a short sleeve into the armpit. Tuck its covered end deeper.
          // Skin that runs on under a neckline as far as a full upper chest
          // or a broad shoulder would come through the cloth there.
          tuck: i => Math.min(depth[i] * share(i), atNeck[i] === 2 || !arm(i) && body.geometry.attributes.position.getY(i) > shoulder.y - .12 ? .04
            : (level || shortCuff) && arm(i) ? .028 : .015),
        }));
        // A sleeve worn up is close all round, and one looks into its end.
        if (long) slim(body, i => arm(i) ? depth[i] - (spec.up ? .015 : 0) : 0);
      }
      if (open) restore.push(...styling.wearOpen(figure, levels, { options, open, spec, belt, neck, shoulder, ...parted }));
      if (spec.structured) for (const mesh of figure.lod.flat()) if (mesh.material.name === material.name) mesh.userData.structured = true;
      let panels = motionPanels(figure).slice(firstPanel).filter(p => p.kind === 'sleeve');
      const sleeves = {
        * hang(level) {
          // Again in the same pose, they start from the cloth as cut.
          sleeves.release(level);
          levels[level].stays?.take();
          web.hang(level);
          yield;
          levels[level].stays?.press();
          for (const room of rooms[level]) room.hang();
          for (const arm of arms[level]) {
            arm.hang(web.raised(level, arm.side));
            yield;
          }
          web.clear(level, side => arms[level].find(arm => arm.side === side)?.divide());
          for (const cuff of cuffs[level]) {
            yield;
            cuff.hang();
          }
          levels[level].lining?.lay();
        },
        release(level) {
          levels[level].lining?.release();
          for (const cuff of cuffs[level]) cuff.release();
          for (const arm of arms[level]) arm.release();
          for (const room of rooms[level]) room.release();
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
        const drawn = panels.length && adorned.size ? fitCuffs(figure, panels) : {};
        const [, { body, skin, whole }] = levels, { attributes } = body.geometry;
        // A top that lies pressed under an open coat makes no folds of its own at the shoulder.
        web = slot === 'top' && hasCoat(recipe) && !coversTop(recipe) ? { hang() {}, release() {}, ask() {}, clear() {}, raised: () => 0, *ahead() {} } : yield* shoulderFit(figure, { cut: net, belt: seatedTuck ? belt + .05 : belt, long, grips: !spec.extend && (spec.whole ? .30 : .06), lifted: spec.lifted, fabric: shoulderCloth(spec), levels: figure.lod.map(level => level.filter(m => m.material.name === material.name)),
          skin: { points: skin, normals: attributes.normal.array, attributes, index: whole } });
        yield;
        // The shell of the first level sets one drape for all layers. The sleeves
        // of a top under an open coat are not drawn at all.
        const drapes = {};
        for (const arm of slot === 'top' && hasCoat(recipe) ? [] : motion) {
          const { mesh } = levels[0], profile = sleeveProfile(mesh, mesh.geometry.attributes.position.array, arm);
          yield;
          if (profile && spec.up) styling.thicken(profile, arm, spec.up);
          if (profile) drapes[arm.side] = elbowDrape(figure, arm, profile, sleeveFabric(spec));
        }
        for (const panel of panels) {
          yield;
          const level = Number(!figure.lod[0].includes(panel.mesh));
          const room = figure.meta.stage === 'adult' ? rollRoom(figure, panel.mesh, { holds: true }) : undefined;
          panel.data = elbowFit(panel, drapes, level, room);
          arms[level].push(...panel.data);
          if (room) rooms[level].push(room);
        }
        for (const [level, { body, skin }] of long && !spec.up ? levels.entries() : []) {
          const layers = panels.filter(panel => figure.lod[level].includes(panel.mesh));
          yield;
          if (layers.length) cuffs[level] = yield* cuffRest(figure, layers, { points: skin, geometry: body.geometry, drawn, band: spec.cuffBand });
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
        * drape(state, level) {
          trunk?.release(level);
          for (const fit of fits[level]) {
            yield* made(fit.afterPose(state));
            yield;
          }
          if (trunk) yield* trunk.hang(level);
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
