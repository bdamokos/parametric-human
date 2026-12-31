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
  // Whether the normal of a lock that has left its place turns away from the head.
  const turns = /vNormal = mix\( vNormal, [^;]*hairOut[^;]*, hairGone \* \( 1\.0 - vOpen \) \);/.test(shader.vertexShader);
  const [, near, far] = shader.vertexShader.match(/hairGone = hairLoose \* smoothstep\( ([\d.]+), ([\d.]+), distance/), [, floor] = shader.vertexShader.match(/hairBare = mix\( vOpen, max\( vOpen, ([\d.]+) \), hairGone/);
  return { near: +near, far: +far, floor: +floor, loose: +shader.uniforms.hairLoose.value, turns };
}

// The strands in sight with the tone that `look` gives a vertex: from how open it lay
// in the hair, how far it has gone from there (0 to 1), and what the shader does then.
function strandsInSight(human, turn, look) {
  const { head } = human.bones, { bones, boneInverses } = human.skeleton, place = new Vector3(), styled = new Vector3();
  const back = new Matrix4().multiplyMatrices(boneInverses[bones.indexOf(head)].clone().invert(), head.matrixWorld.clone().invert());
  const shade = mesh => {
    const { position, strand } = mesh.geometry.attributes;
    if (!strand || !mesh.isSkinnedMesh) return () => 1;
    const { near, far, loose, ...how } = fade(mesh.material), shown = Array.from({ length: position.count }, (_, i) => {
      const moved = mesh.getVertexPosition(i, place).applyMatrix4(mesh.matrixWorld).applyMatrix4(back).distanceTo(styled.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix));
      return look(strand.getW(i), loose * MathUtils.smoothstep(moved, near, far), how, mesh, i);
    });
    return i => shown[i];
  };
  return [...hairView(human, turn, { shade, pixel: .003 }).values()].filter(seen => !seen.backing);
}
// The share of the strands in sight that are drawn as if they lay deep in the hair.
function dark(human, turn) {
  const strands = strandsInSight(human, turn, (open, gone, { floor }) => MathUtils.lerp(open, Math.max(open, floor), gone));
  return strands.filter(seen => seen.tone < .36).length / strands.length;
}
// Of the locks behind the head that were laid bare: the share lit as if it faced to the side.
function sideways(human, turn) {
  const view = new Vector3(Math.sin(turn), 0, Math.cos(turn)), at = new Vector3(), normal = new Vector3(), out = new Vector3(), middle = human.bones.head.getWorldPosition(new Vector3()), other = 1e3;
  const bare = strandsInSight(human, turn, (open, gone, { turns }, mesh, i) => {
    const { position, normal: normals } = mesh.geometry.attributes;
    out.copy(mesh.getVertexPosition(i, at)).applyMatrix4(mesh.matrixWorld).sub(middle).setY(0).normalize();
    if (gone < .5 || open > .5 || out.dot(view) < .6) return other;
    at.fromBufferAttribute(position, i);
    normal.fromBufferAttribute(normals, i).multiplyScalar(1e-3).add(at);
    normal.copy(mesh.applyBoneTransform(i, normal)).sub(mesh.applyBoneTransform(i, at)).transformDirection(mesh.matrixWorld);
    if (turns) normal.lerp(out, gone * (1 - open));
    return normal.addScaledVector(view, Math.max(0, 1 - normal.length())).normalize().dot(view);
  }).filter(({ tone }) => tone <= 1);
  assert.ok(bare.length > 500);
  // The inside of a lock is lit like its outside.
  return bare.filter(({ tone }) => Math.abs(tone) < .35).length / bare.length;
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

  // Fails when a lock that hung in the hollow over a hood keeps the normals it had
  // there after the head has laid it bare: it is black next to the locks beside it.
  test(file + ' long hair over a hood is lit from where it shows when the head bows', async () => {
    const base = await loadHuman(join(folder, file)), human = assembleHuman(base, { wardrobe: ['hoodie', 'jeans'], hair: file.startsWith('f') ? 'long_straight' : 'long', level: 'live' });
    const physics = createHairPhysics(human);
    human.setPose({ joints: { ...relaxed, head: { pitch: 30 } } });
    physics.settle();
    human.root.updateMatrixWorld(true);
    const share = Math.max(...[Math.PI, 3.5].map(turn => sideways(human, turn)));
    assert.ok(share < .01, (100 * share).toFixed(1) + '% of the locks laid bare face to the side');
    physics.dispose();
    human.dispose();
  });

  // Fails when a tail fades like loose locks: all of it then lights up in each
  // swing, though its strands lie as deep in it as before.
  test(file + ' ponytail and braid keep their shade in a swing', async () => {
    const base = await loadHuman(join(folder, file));
    for (const hair of ['ponytail', 'braid']) {
      const human = assembleHuman(base, { hair, level: 'live' }), physics = createHairPhysics(human);
      const tail = human.lod[0].find(mesh => mesh.isSkinnedMesh && mesh.geometry.attributes.strand);
      assert.equal(fade(tail.material).loose, 0, hair);
      physics.dispose();
      human.dispose();
    }
  });
}
