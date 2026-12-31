// Locks that slide over each other show no dark patches.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { MathUtils, Matrix4, ShaderLib, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createHairPhysics } from 'parametric-human/solvers/hair-physics';
import { hairView } from './support/hair-view.mjs';
import { relaxed } from './support/worn.mjs';

// The limits of the fade as the graphics card gets them.
function fade(material) {
  const shader = { uniforms: {}, vertexShader: ShaderLib.physical.vertexShader, fragmentShader: ShaderLib.physical.fragmentShader };
  material.onBeforeCompile(shader);
  const [, near, far] = shader.vertexShader.match(/hairGone = hairLoose \* smoothstep\( ([\d.]+), ([\d.]+), distance/), [, floor] = shader.vertexShader.match(/hairBare = mix\( vOpen, max\( vOpen, ([\d.]+) \), hairGone/);
  return [near, far, floor, shader.uniforms.hairLoose.value].map(Number);
}

// The share of the strands in sight that are drawn as if they lay deep in the hair.
function dark(human, turn) {
  const { head } = human.bones, { bones, boneInverses } = human.skeleton, place = new Vector3(), styled = new Vector3();
  const back = new Matrix4().multiplyMatrices(boneInverses[bones.indexOf(head)].clone().invert(), head.matrixWorld.clone().invert());
  const shade = mesh => {
    const { position, strand } = mesh.geometry.attributes;
    if (!strand) return () => 1;
    if (!mesh.isSkinnedMesh) return i => strand.getW(i);
    const [near, far, floor, loose] = fade(mesh.material), shown = Array.from({ length: position.count }, (_, i) => {
      const moved = mesh.getVertexPosition(i, place).applyMatrix4(mesh.matrixWorld).applyMatrix4(back).distanceTo(styled.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix)), open = strand.getW(i);
      return MathUtils.lerp(open, Math.max(open, floor), loose * MathUtils.smoothstep(moved, near, far));
    });
    return i => shown[i];
  };
  const strands = [...hairView(human, turn, { shade, pixel: .003 }).values()].filter(seen => !seen.backing);
  return strands.filter(seen => seen.tone < .36).length / strands.length;
}

const folder = process.env.HUMAN_BASES;
for (const file of folder ? (await readdir(folder)).filter(name => /^(fe)?male_base\.glb$/.test(name)) : []) {
  // Fails when a lock that the head has laid bare keeps the shade it had under
  // the others: bowed or turned hair is then full of dark patches.
  test(file + ' long hair shows no dark locks when the head bows or turns', async () => {
    const base = await loadHuman(join(folder, file));
    for (const hair of ['long_layers', 'long_straight', 'long_waves']) {
      const human = assembleHuman(base, { wardrobe: ['oxford_shirt', 'jeans'], hair, level: 'live' }), physics = createHairPhysics(human);
      for (const [pose, head] of Object.entries({ bowed: { pitch: 30 }, turned: { yaw: 45 } })) {
        human.setPose({ joints: { ...relaxed, head } });
        physics.settle();
        human.root.updateMatrixWorld(true);
        const share = dark(human, 2.7);
        assert.ok(share < .06, hair + ', ' + pose + ': ' + (100 * share).toFixed(1) + '% of the hair in sight is dark');
      }
      physics.dispose();
      human.dispose();
    }
  });

  // Fails when a tail fades like loose locks: all of it then lights up in each
  // swing, though its strands lie as deep in it as before.
  test(file + ' ponytail and braid keep their shade in a swing', async () => {
    const base = await loadHuman(join(folder, file));
    for (const hair of ['ponytail', 'braid']) {
      const human = assembleHuman(base, { hair, level: 'live' }), physics = createHairPhysics(human);
      const tail = human.lod[0].find(mesh => mesh.isSkinnedMesh && mesh.geometry.attributes.strand);
      assert.equal(fade(tail.material)[3], 0, hair);
      physics.dispose();
      human.dispose();
    }
  });
}
