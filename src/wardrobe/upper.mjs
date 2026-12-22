import { garmentGrain } from './grain.mjs';
import { Color, MathUtils } from 'three';
import { contract } from '../contract.mjs';
import { bindGarment, fittedPositions, hideCovered } from '../garment.mjs';
import { worldPoint } from '../math.mjs';
import { tailor } from '../tailoring.mjs';
import { armTest, headTest, coversTop, limbLength, waist } from './patterns.mjs';
import { bodice } from './bodice.mjs';
import { sleeveData } from './sleeve-pattern.mjs';
import { fitCuffs } from './cuff-fit.mjs';
import { elbowDrape, elbowFit, sleeveProfile } from './elbow-fit.mjs';
import { posedLayer, posedPatch } from './posed-patch.mjs';
import { shoulderFit } from './shoulder-fit.mjs';
import { motionPanel, motionPanels } from '../shared/cloth.mjs';
import { sew } from './notions.mjs';
import { textile } from './textiles.mjs';

// The shell keeps the same sewn waist as the foundation pieces. Each
// pattern can reshape it before refinement and add trims after cutting.
export function upper(spec) {
  const { slot = 'top', long, sleeve = .74, vee = 0 } = spec;
  return {
    slots: [slot],
    install({ figure, recipe, options, own }) {
      if (spec.weave === 'oxford' && options.buttoned !== undefined && typeof options.buttoned !== 'boolean') {
        throw new TypeError('Expected a boolean for oxford_shirt.buttoned');
      }
      if (slot === 'top' && coversTop(recipe)) return;
      const simple = figure.detail.cloth === 'simple';
      const material = textile(slot, own, simple, spec.weave);
      const main = new Color(options.color ?? spec.color);
      const edge = options.trim ?? spec.trim, trim = edge == null ? main.clone().multiplyScalar(.84) : new Color(edge);
      const neck = worldPoint(figure.bones.neck_01), shoulder = worldPoint(figure.bones.upperarm_l);
      const belt = waist(figure) + (spec.waistRise ?? 0);
      // A buttoned Oxford reaches the stand across the entire chest.
      // Cut away the throat only when its two foreparts are open.
      const opening = spec.weave === 'oxford' && (options.buttoned ?? true) ? 0 : vee;
      const height = neck.y + .012 * figure.nativeHeight + (spec.neck ?? 0);
      // On a neck that leans further forward the opening tilts with it.
      const crown = worldPoint(figure.bones.head).sub(neck), tilt = .35 + Math.max(0, crown.z / crown.y - .4);
      const length = long ? limbLength(figure, 'lowerarm_', 'hand_', sleeve)
        : limbLength(figure, 'upperarm_', 'lowerarm_', sleeve);
      const restore = [], fits = [], motion = sleeveData(figure, spec);
      const firstPanel = motionPanels(figure).length, levels = [], layers = new Map(), arms = [];
      let web;
      const watches = new Set((recipe.accessories ?? []).filter(a => /watch$|^fitness_band$/.test(a.id ?? a))
        .map(a => a.socket ?? 'wrist_l'));
      for (const level of [0, 1]) {
        const body = figure.lod[level].find(mesh => mesh.material.name === contract.asset.materials.skin);
        const arm = armTest(figure, body), chin = headTest(figure, body), atNeck = new Uint8Array(body.geometry.attributes.position.count);
        function cover(p, i) {
          if (arm(i)) return length(p);
          const z = p.z - neck.z;
          const plunge = opening * Math.max(0, 1 - Math.abs(p.x) / (spec.veeWidth ?? .075)) * MathUtils.smoothstep(z, .01, .048);
          let collar = height - p.y - tilt * z + .58 * Math.max(0, Math.hypot(p.x, z) - .065) - plunge;
          if (collar > 0 && chin(i)) collar = -collar;
          atNeck[i] = collar <= .006;
          return Math.min(p.y - belt, collar);
        }
        const ctx = { figure, recipe, options, own, body, spec, level, simple, main, trim, belt, neck, shoulder };
        const { geometry, depth, inset, seam } = bodice(ctx, cover);
        own(geometry);
        Object.assign(ctx, { geometry, inset });
        if (spec.shape) {
          spec.shape(ctx);
          geometry.computeVertexNormals();
        }
        // Cut the placket separately for each pattern, omitting the fixed
        // centre zip used by the foundation jacket.
        const yoke = spec.yoke && (p => spec.yoke(p, ctx));
        const interior = tailor(figure, geometry, inset, simple ? 1 : level, 'top', main, trim, Boolean(long), { shaped: true, yoke, seam, sewn: Boolean(spec.extend) });
        const mesh = bindGarment(figure, geometry, material, { lod: level });
        if (spec.extend) fits.push(spec.extend({ ...ctx, mesh, inset: interior }));
        const details = spec.decorate && sew({ ...ctx, mesh, inset: interior }, spec.decorate);
        if (details) spec.finishDetails?.(details, ctx);
        garmentGrain(figure, mesh, 'bodice');
        if (motion.length) {
          motionPanel(figure, mesh, 'sleeve', motion);
          if (details) motionPanel(figure, details, 'sleeve', motion);
        }
        levels.push({ mesh, body, details, skin: fittedPositions(body) });
        const reserve = i => watches.has(body.geometry.attributes.position.getX(i) > 0 ? 'wrist_l' : 'wrist_r')
          ? .059 : .021;
        restore.push(hideCovered(body, i => depth[i] > (long && arm(i) ? reserve(i) : 0) && !atNeck[i], {
          // A coarse triangle at the wrist can reach all the way to
          // the crook. Tuck its covered end deeper under a long sleeve.
          tuck: i => Math.min(depth[i] * .5, level && long && arm(i) ? .028 : .015),
        }));
      }
      let sleeves = motionPanels(figure).slice(firstPanel).filter(p => p.kind === 'sleeve');
      let draped = false;
      const release = () => {
        for (const arm of arms) arm.release();
        web.release();
        for (const layer of layers.values()) layer.release();
      };
      return {
        update() {
          if (sleeves) {
            if (sleeves.length && watches.size) fitCuffs(figure, sleeves);
            const layer = mesh => {
              if (!layers.has(mesh)) layers.set(mesh, { fits: [], ...posedLayer(mesh, posedPatch(mesh)) });
              return layers.get(mesh);
            };
            const [fine, coarse] = levels, { geometry } = coarse.body, on = mesh => mesh && { mesh, surface: layer(mesh).surface };
            web = shoulderFit(figure, { ...on(coarse.mesh), trim: on(coarse.details), fine: { ...on(fine.mesh), trim: on(fine.details) },
              skin: { points: coarse.skin, normals: geometry.attributes.normal.array, attributes: geometry.attributes, surface: posedPatch(coarse.body) } });
            // The shell of the first level sets one drape for all layers.
            const drapes = {};
            for (const arm of motion) {
              const { mesh } = levels[0], profile = sleeveProfile(mesh, mesh.geometry.attributes.position.array, arm);
              if (profile) drapes[arm.side] = elbowDrape(figure, arm, profile);
            }
            for (const panel of sleeves) {
              const { fits, surface } = layer(panel.mesh);
              panel.data = elbowFit(panel, surface, drapes);
              arms.push(...panel.data);
              fits.push(...panel.data);
            }
            sleeves = null;
          }
          release();
          draped = false;
          for (const fit of fits) fit.update();
        },
        afterPose(state) {
          // Run again in the same pose, the hook starts from the cloth as cut.
          if (draped) release();
          draped = true;
          for (const fit of fits) fit.afterPose(state);
          web.hang();
          for (const arm of arms) arm.press(true);
          for (const [mesh, { fits, shade }] of layers) shade([...web.moved(mesh), ...fits.flatMap(arm => arm.moved ?? [])]);
        },
        dispose() { for (const undo of restore.reverse()) undo(); },
      };
    },
  };
}
