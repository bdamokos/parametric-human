import { assembleHuman } from 'parametric-human';
import { syntheticHuman } from '../support/synthetic.mjs';

const figure = assembleHuman(syntheticHuman(), {
  wardrobe: ['breton'],
  hair: 'short',
  accessories: ['glasses'],
});

const materials = [];
figure.root.traverse(({ material }) => {
  if (material?.name) materials.push(material.name);
});
figure.dispose();
console.log(JSON.stringify(materials));
