import { SkinnedMesh } from 'three';
import { contract } from '../contract.mjs';
import { ownPoints } from '../geometry.mjs';
import { library as standardLibrary } from '../library/default.mjs';
import { worldPoint } from '../math.mjs';
import { isAdult } from '../shared/pose-names.mjs';
import { waist } from '../wardrobe/patterns.mjs';
import { legwearMaterial, stretchOf } from './material.mjs';
import { kneeFold } from './knee.mjs';
import { compressBand, fittedShell } from './shell.mjs';

const designs = {
  sheer_tights: { denier: 18, color: '#231e24', band: .024 },
  opaque_tights: { denier: 100, color: '#232028', band: .027 },
  thigh_high_stockings: { denier: 25, color: '#241f25', band: .032, top: 'thigh', compress: true },
  knee_high_stockings: { denier: 45, color: '#272531', band: .024, top: 'calf', compress: true },
  footless_tights: { denier: 70, color: '#2a2831', band: .024, footless: true },
  leggings: { denier: 120, color: '#282635', band: .037, footless: true, ankleRise: .058 },
};

function cutLines(figure, pattern) {
  const size = figure.nativeHeight / 1.7;
  return ['l', 'r'].map((suffix, side) => {
    const hip = worldPoint(figure.bones['thigh_' + suffix]), knee = worldPoint(figure.bones['calf_' + suffix]);
    const ankle = worldPoint(figure.bones['foot_' + suffix]);
    const centre = pattern.top === 'thigh' ? hip.clone().lerp(knee, .51)
      : pattern.top === 'calf' ? knee.clone().lerp(ankle, .13) : null;
    const top = centre?.y ?? waist(figure) - .009 * size;
    const hem = pattern.footless ? ankle.y + (pattern.ankleRise ?? .037) * size : -Infinity;
    const rows = [hem, ...(pattern.footless ? [hem + .007, hem + .019] : []),
      top - pattern.band - .002, top - pattern.band + .001, top - pattern.band + .004, top - .006, top - .0015, top];
    return { top, hem, hip, knee, ankle, side, suffix, centre, rows };
  });
}

function part(id, pattern) {
  return Object.freeze({
    slots: Object.freeze(['legwear']),
    options: Object.freeze(['denier', 'color', 'sheen']),
    install({ figure, recipe, meta, options, own, addMesh }) {
      if (!isAdult(figure) || meta.kind !== 'body' || meta.stage !== 'adult' || (recipe.age ?? 18) < 18 || (meta.age ?? 18) < 18) {
        throw new RangeError('Legwear requires an adult base and an age of at least 18');
      }
      const { material, denier } = legwearMaterial(id, options, pattern);
      own(material);
      const legs = cutLines(figure, pattern), layers = [], onFootFit = new Map(), refitToes = [];
      return {
        * ready() {
          for (const [level, meshes] of figure.lod.entries()) {
            const body = meshes.find(mesh => mesh.material.name === contract.asset.materials.skin);
            const bottoms = pattern.compress ? meshes.filter(mesh => [mesh.material].flat().some(m => m.name === 'Garment_bottom')) : [];
            const shod = meshes.some(mesh => [mesh.material].flat().some(m => m.name === 'Garment_feet'));
            const nails = meshes.find(mesh => mesh.name.endsWith('_toenails'));
            const shell = fittedShell(body, pattern, legs, bottoms, shod, nails, denier);
            const relief = pattern.compress && compressBand(body, shell, legs);
            const coversKnee = pattern.top !== 'calf';
            if (relief || coversKnee) ownPoints(body, release => own({ dispose: release }));
            if (relief) Object.assign(body.geometry.attributes, relief);
            const mesh = new SkinnedMesh(own(shell.geometry), material);
            mesh.name = 'LOD' + level + '_' + id;
            mesh.userData.garment = 'wardrobe/' + id;
            if (shell.fitToes) mesh.userData.joinedToes = true;
            mesh.receiveShadow = true;
            mesh.frustumCulled = false;
            addMesh(mesh, { lod: level });
            mesh.visible = body.visible;
            const fold = kneeFold(mesh, legs, coversKnee ? { mesh: body, stitches: shell.stitches } : null);
            const stretch = stretchOf(figure, mesh, denier, shell.welt);
            const redraw = () => {
              mesh.geometry.attributes.position.needsUpdate = true;
              mesh.geometry.computeVertexNormals();
            };
            onFootFit.set(body, (before, after) => {
              const returned = shell.restoreFeet();
              shell.readFootFit(before, after);
              if (shell.deformFeet(mesh) || returned) redraw();
              stretch();
            });
            if (shell.fitToes) {
              const refit = () => {
                if (!shell.fitToes(mesh)) return;
                redraw();
                stretch();
              };
              refitToes.push(refit);
              if (nails) onFootFit.set(nails, refit);
            }
            layers.push(() => {
              const returned = shell.restoreFeet();
              const restored = fold.reset(), seated = shell.shapeSeat(), bent = fold.apply();
              if (shell.deformFeet(mesh) || returned || restored || seated || bent) redraw();
              stretch();
            });
            yield;
          }
        },
        posed() {
          for (const update of layers) update();
        },
        followFootFit(body, before, after) {
          if (!figure.disposed) onFootFit.get(body)?.(before, after);
        },
        followToePost(side, post) {
          legs[side === 'left' ? 0 : 1].post = post;
          for (const refit of refitToes) refit();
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
