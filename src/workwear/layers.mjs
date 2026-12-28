// The layers that go over the clothes.
import { finish } from '../shared/pose-grid.mjs';
import { wornLevels } from '../shared/cloth.mjs';
import { formOf, vec, wornBy } from './form.mjs';
import { Work } from './sew.mjs';
import { apron } from './apron.mjs';
import { belt } from './belt.mjs';
import { coat } from './coat.mjs';
import { lanyard } from './lanyard.mjs';
import { vest } from './vest.mjs';

// Hands settle before afterPose. Lay the panels up to the last layer on
// the lap without writing this intermediate pose back to the meshes.
function lapPanels(form, last) {
  const panels = [], q = vec(), n = vec();
  for (const layer of form.layers) {
    layer.fit(form.enter(layer), { contact: true });
    for (const part of layer.lap ?? []) {
      const { p, n: normals, count } = part;
      const panel = part.contact ??= { faces: part.index, ids: Uint32Array.from({ length: count }, (_, i) => i),
        points: new Float32Array(p.length), flat: new Float64Array(p.length) };
      // Allow a couple of millimetres for folds moving as the arms settle.
      for (let i = 0; i < p.length; i += 3) {
        q.fromArray(p, i).addScaledVector(n.fromArray(normals, i), .0022)
          .applyMatrix4(form.figure.root.matrixWorld).toArray(panel.points, i);
      }
      panels.push(panel);
    }
    if (layer === last) break;
  }
  return panels;
}

// A layer for the library. `design(kit)` makes the pieces and returns fit(form),
// which lays them on the wearer in the present pose.
export function layer(id, place, design, options = []) {
  return {
    ...place, options: ['color', ...options],
    * install({ figure, options, own, socket }) {
      const form = yield* formOf(figure), work = new Work(form, id, own, socket), key = {};
      const undo = [], fit = yield* design({ figure, form, work, options, own, undo });
      yield;
      fit(form.enter(key));
      yield;
      work.build(figure);
      key.fit = fit;
      key.lap = work.lap;
      if (key.lap) wornLevels.get(figure.skeleton).lap = () => lapPanels(form, key);
      key.refit = function* () {
        yield* formOf(figure);
        form.enter(key);
        yield;
        fit(form);
        yield;
        work.write();
      };
      return {
        contact: true,
        afterPose: key.refit,
        dispose() {
          form.leave(key);
          for (const back of undo) back();
        },
      };
    },
  };
}

// Fit every layer again, after bones have been moved without setPose().
export function fitWorkwear(human) {
  for (const { refit } of wornBy(human)) finish(refit());
  return human;
}

export const layers = {
  wardrobe: {
    lab_coat: layer('lab_coat', { slots: ['outerwear'] }, coat, ['cut', 'closed', 'length']),
  },
  accessories: {
    hi_vis_vest: layer('hi_vis_vest', { sockets: ['chest'] }, vest, ['trim', 'closure']),
    bib_apron: layer('bib_apron', { sockets: ['chest'] }, apron(true), ['trim']),
    waist_apron: layer('waist_apron', { sockets: ['waist'] }, apron(false), ['trim']),
    utility_belt: layer('utility_belt', { sockets: ['waist'] }, belt, ['trim']),
    id_lanyard: layer('id_lanyard', { sockets: ['neck'] }, lanyard, ['trim']),
  },
};
