import { BufferGeometry, Float32BufferAttribute, Mesh, Object3D } from 'three';

export async function earthPhysics(root, options = {}) {
  const { syntheticHuman } = await import(new URL('tests/support/synthetic.mjs', root));
  const { assessLoad, assessPush, createChainSolver, createClothSim, createHangingSolver, solveSoftTissue, solveChestMotion } =
    await import(new URL('src/solvers/index.mjs', root));

  const geometry = new BufferGeometry()
    .setAttribute('position', new Float32BufferAttribute([-.1, 0, 0, .1, 0, 0, -.1, 0, .2, .1, 0, .2], 3))
    .setIndex([0, 2, 1, 1, 2, 3]);
  const sheet = new Mesh(geometry);
  const cloth = createClothSim(sheet, { pins: [0, 1], ...options });
  cloth.settle(24);
  const panel = { points: Array.from(geometry.attributes.position.array), normals: Array.from(geometry.attributes.normal.array) };
  sheet.material.dispose();
  geometry.dispose();

  const hair = createChainSolver([{ points: [[0, 0, 0], [.05, -.10, 0], [.11, -.20, 0]], shape: 20 }], options);
  hair.settle();
  const strand = Array.from(hair.positions);

  const anchor = new Object3D(), pendant = new Object3D();
  anchor.add(pendant);
  const hanging = createHangingSolver(options);
  hanging.add({ anchor, target: pendant, length: .05 });
  hanging.settle();
  anchor.position.x = .015;
  for (let frame = 0; frame < 8; frame++) hanging.update(1 / 60);
  const jewellery = { position: pendant.position.toArray(), rotation: pendant.quaternion.toArray() };

  const { scene } = syntheticHuman(), { skeleton } = scene.getObjectByName('LOD0_body');
  const acceleration = [.32, -.21, 1.15], swing = { frequency: 2, damping: .5 };
  const soft = solveSoftTissue(skeleton, { acceleration, ...options });
  const chest = solveChestMotion(skeleton, { acceleration, swing, ...options });
  const tissue = { offset: soft.offset.toArray(), load: chest.load.toArray() };

  const motion = { type: 'linear', start: [0, 0, 0], end: [0, 0, 1] };
  const carry = end => assessLoad({ motion: { ...motion, end }, load: { massKg: 2 }, ...options }).at(.5).gravity;
  const push = assessPush({ thing: 'wheelchair', slope: 3, ...options });
  const loads = [carry([0, 0, 1]), carry([0, .5, 1]), push.force];
  return { panel, strand, jewellery, tissue, loads };
}

export async function earthWalk(root, options = {}) {
  const { syntheticHuman } = await import(new URL('tests/support/synthetic.mjs', root));
  const { assembleHuman } = await import(new URL('src/index.mjs', root));
  const { evaluateLocomotionPose, planFootsteps } = await import(new URL('src/solvers/index.mjs', root));
  const human = assembleHuman(syntheticHuman(), { level: 'crowd', wardrobe: ['basic_top', 'trousers'] });
  try {
    const { skeleton } = human;
    const plan = planFootsteps({ skeleton, targetPos: { x: .6, z: 5 }, variability: 0, ...options });
    const points = plan.steps.slice(1, 7).flatMap(({ land }) => [-.06, -.02, 0, .02, .06].map(offset => land + offset));
    const positions = [], angles = [], contacts = [];
    for (const t of points) {
      const { pelvis, pelvisYaw, feet } = evaluateLocomotionPose(skeleton, plan, t);
      positions.push(...pelvis);
      angles.push(pelvisYaw);
      for (const side of ['left', 'right']) {
        const { pitch, ankle, kneeFlex, toeBend, planted } = feet[side];
        positions.push(...ankle);
        angles.push(pitch, kneeFlex, toeBend);
        contacts.push(planted);
      }
    }
    return { duration: plan.duration, speed: plan.speed, positions, angles, contacts };
  } finally {
    human.dispose();
  }
}
