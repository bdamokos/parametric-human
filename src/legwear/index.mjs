import { MathUtils, SkinnedMesh } from 'three';
import { contract } from '../contract.mjs';
import { ownPoints } from '../geometry.mjs';
import { ownBelow } from '../shared/own-geometry.mjs';
import { library as standardLibrary } from '../library/default.mjs';
import { worldPoint } from '../math.mjs';
import { isAdult } from '../shared/grown.mjs';
import { legsOf } from '../shared/seated.mjs';
import { waist } from '../wardrobe/patterns.mjs';
import { legwearMaterial, stretchOf } from './material.mjs';
import { followCuts, followCalf } from './cut.mjs';
import { kneeFold } from './knee.mjs';
import { onToes } from './lean.mjs';
import { levelBand } from './level.mjs';
import { compressBand, fittedShell, reliefOf } from './shell.mjs';

const designs = {
  sheer_tights: { denier: 18, color: '#231e24', band: .024 },
  opaque_tights: { denier: 100, color: '#232028', band: .027 },
  thigh_high_stockings: { denier: 25, color: '#241f25', band: .032, top: 'thigh', compress: true },
  knee_high_stockings: { denier: 45, color: '#272531', band: .024, top: 'calf', compress: true },
  footless_tights: { denier: 70, color: '#2a2831', band: .024, footless: true },
  leggings: { denier: 120, color: '#282635', band: .037, footless: true, ankleRise: .058 },
};

// `under` a top with nothing else over them, tights and leggings reach up behind its hem, as they do on a wearer.
// They would end on the bare skin just below it.
function cutLines(figure, pattern, under) {
  const size = figure.nativeHeight / 1.7;
  return ['l', 'r'].map((suffix, side) => {
    const hip = worldPoint(figure.bones['thigh_' + suffix]), knee = worldPoint(figure.bones['calf_' + suffix]);
    const ankle = worldPoint(figure.bones['foot_' + suffix]);
    // Below the swelling under the kneecap, where the skin goes along with the shin alone.
    // Any higher up a bent knee draws the band out of its plane.
    const centre = pattern.top === 'thigh' ? hip.clone().lerp(knee, .51)
      : pattern.top === 'calf' ? knee.clone().lerp(ankle, .22) : null;
    const top = centre?.y ?? waist(figure) + (under ? pattern.band + .014 : -.009) * size;
    const hem = pattern.footless ? ankle.y + (pattern.ankleRise ?? .037) * size : -Infinity;
    // An elastic edge runs across its bone. The legs of the base stand apart, so that a level cut would slant on a
    // leg that stands straight.
    const [from, to, at] = pattern.top === 'thigh' ? [hip, knee, centre] : [knee, ankle, centre ?? ankle];
    const up = from.clone().sub(to).normalize(), height = at.y, ends = pattern.footless ? [ankle.y + .12, ankle.y + .2] : null;
    const level = p => MathUtils.lerp(height + (p.x - at.x) * up.x + (p.y - height) * up.y + (p.z - at.z) * up.z, p.y,
      centre ? 0 : ends ? MathUtils.smoothstep(p.y, ...ends) : 1);
    const rows = [hem, ...(pattern.footless ? [hem + .007, hem + .019] : []),
      top - pattern.band - .002, top - pattern.band + .001, top - pattern.band + .004, top - .006, top - .0015, top];
    return { waist: waist(figure), top, hem, hip, knee, ankle, side, suffix, centre, axis: up, on: edge => at.clone().addScaledVector(up, edge - height), level, rows };
  });
}

// The elastic edges of a leg, with the bone that each sits on.
const ringsOf = ({ top, hem, suffix, axis, on }, { band, footless, top: ends }) => [
  ...(ends ? [{ suffix, bone: ends + '_', centre: on(top), axis, band }] : []),
  ...(footless ? [{ suffix, bone: 'calf_', centre: on(hem), axis: axis.clone().negate(), band: .019 }] : []),
];

function part(id, pattern) {
  return Object.freeze({
    slots: Object.freeze(['legwear']),
    options: Object.freeze(['denier', 'color', 'sheen']),
    install({ figure, recipe, meta, options, own, addMesh }) {
      if (!isAdult(figure) || meta.kind !== 'body' || (recipe.age ?? 18) < 18 || (meta.age ?? 18) < 18) {
        throw new RangeError('Legwear requires an adult base and an age of at least 18');
      }
      const { material, denier } = legwearMaterial(id, options, pattern);
      own(material);
      const layers = [], onFootFit = new Map();
      return {
        fitsKneeSkin: pattern.top !== 'calf',
        * ready() {
          const wears = name => figure.lod[0].some(mesh => [mesh.material].flat().some(m => m.name === 'Garment_' + name));
          const under = !pattern.top && !wears('bottom') && (wears('top') || wears('outerwear')), legs = cutLines(figure, pattern, under);
          const { frames, joints } = legsOf(figure, 0), [raise, flex] = pattern.top ? [0, 0] : [85, 90];
          const balls = pattern.footless ? [] : ['ball_l', 'ball_r'].map(name => ({ bone: figure.bones[name], joint: worldPoint(figure.bones[name]) }));
          const bent = onToes(figure.skeleton.bones, joints(frames(raise, flex)), balls);
          for (const [level, meshes] of figure.lod.entries()) {
            const body = meshes.find(mesh => mesh.material.name === contract.asset.materials.skin);
            const made = name => meshes.filter(mesh => [mesh.material].flat().some(m => m.name === 'Garment_' + name));
            const shod = made('feet').length > 0, hasNails = meshes.some(mesh => mesh.name.endsWith('_toenails'));
            const shell = fittedShell(body, pattern, legs, made('bottom'), { shod, hasNails, bent, balls, under: under ? waist(figure) : undefined });
            if (!shell) continue;
            const relief = pattern.compress && compressBand(body, shell, legs);
            const coversKnee = this.fitsKneeSkin;
            if (relief || coversKnee) ownBelow(body, mesh => ownPoints(mesh, release => own({ dispose: release })));
            if (relief) Object.assign(body.geometry.attributes, relief);
            const mesh = new SkinnedMesh(own(shell.geometry), material);
            mesh.name = 'LOD' + level + '_' + id;
            mesh.userData.garment = 'wardrobe/' + id;
            mesh.receiveShadow = true;
            mesh.frustumCulled = false;
            addMesh(mesh, { lod: level });
            mesh.visible = body.visible;
            const fold = coversKnee ? kneeFold(mesh, legs, { mesh: body, stitches: shell.stitches }) : followCalf(mesh, body, shell);
            const cuts = followCuts(mesh, body, shell.cuts);
            const ring = levelBand(mesh, legs.flatMap(leg => ringsOf(leg, pattern)), relief && reliefOf);
            const stretch = stretchOf(figure, mesh, denier, shell.welt);
            const redraw = () => {
              mesh.geometry.attributes.position.needsUpdate = true;
              mesh.geometry.computeVertexNormals();
            };
            let laying = false;
            onFootFit.set(body, (before, after) => {
              // A knee that bends far shapes the skin while the knit is being laid, which ends with the feet anyway.
              if (laying) { shell.readFootFit(before, after); return; }
              const returned = shell.restoreFeet(), freed = [ring.reset(), cuts.reset()].some(Boolean);
              shell.readFootFit(before, after);
              const laid = [cuts.apply(), ring.apply()].some(Boolean);
              if (shell.deformFeet() || returned) redraw();
              else if (freed || laid) mesh.geometry.attributes.position.needsUpdate = true;
              stretch();
            });
            layers.push(() => {
              laying = true;
              const returned = shell.restoreFeet();
              const freed = [ring.reset(), cuts.reset()].some(Boolean), restored = fold.reset(), seated = shell.shapeSeat(), bent = fold.apply(), laid = [cuts.apply(), ring.apply()].some(Boolean);
              laying = false;
              if (shell.deformFeet() || returned || restored || seated || bent) redraw();
              else if (freed || laid) mesh.geometry.attributes.position.needsUpdate = true;
              stretch();
            });
            yield;
          }
        },
        posed() {
          for (const update of layers) update();
        },
        followFootFit(body, before, after) {
          onFootFit.get(body)?.(before, after);
        },
      };
    },
  });
}

export const legwear = Object.freeze(Object.fromEntries(Object.entries(designs).map(([id, pattern]) => [id, part(id, pattern)])));

/** Add the catalogue to the standard wardrobe or to a caller's library. */
export function registerLegwear(library = standardLibrary) {
  const { wardrobe } = library, entries = Object.entries(legwear);
  for (const [id, design] of entries) {
    if (wardrobe.has(id) && wardrobe.get(id).install !== design.install) throw new RangeError('Garment ' + id + ' already exists');
  }
  for (const [id, design] of entries) if (!wardrobe.has(id)) wardrobe.register(id, design);
  return library;
}
