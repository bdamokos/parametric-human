// MIT code · original procedural geometry dedicated to the public domain (CC0 1.0).
import { CylinderGeometry, Group, Mesh, MeshStandardMaterial, Object3D, SphereGeometry } from 'three';

// Metres. The origin is at the centre of the grip. The shaft points down -Y.
export function createWhiteCane({ length, fit } = {}) {
  const gripTop = .082, gripRadius = .014, tipRadius = .014;
  if (fit) {
    const fitted = Math.hypot(fit.height - tipRadius, fit.run) + gripTop + tipRadius;
    length ??= fitted;
    if (!Number.isFinite(length) || Math.abs(length - fitted) > fit.adjustment)
      throw new RangeError('White cane length is outside this adult’s fit range');
  }
  length ??= 1.26;
  if (!Number.isFinite(length) || length < .75 || length > 1.85)
    throw new RangeError('Expected a white cane length between 0.75 and 1.85 m');
  const reach = length - gripTop - tipRadius;
  const cane = new Group();
  cane.name = 'White mobility cane';
  function material(color, roughness, metalness = 0) {
    return new MeshStandardMaterial({ color, roughness, metalness });
  }
  const rubber = material(0x28272a, .86);
  const texture = material(0x38373b, .93);
  const enamel = material(0xfaf8f1, .34, .12);
  const reflector = material(0xc42232, .36, .12);
  const metal = material(0x858b92, .36, .62);
  const nylon = material(0xeee9df, .49);
  function mesh(name, geometry, material, y) {
    const part = new Mesh(geometry, material);
    part.name = name;
    part.position.y = y;
    part.castShadow = true;
    cane.add(part);
    return part;
  }
  function tube(name, bottom, top, upperRadius, lowerRadius, material) {
    return mesh(name, new CylinderGeometry(upperRadius, lowerRadius, top - bottom, 24),
      material, (top + bottom) / 2);
  }

  tube('Rubber grip', -.070, .071, gripRadius, gripRadius, rubber);
  tube('Grip end cap', .070, gripTop, .0127, .0144, rubber);
  for (let i = 0; i < 15; i++) {
    const y = -.064 + i * .009;
    tube('Grip rib', y, y + .0013, .01415, .01415, texture);
  }
  const joint = -.070 - .44 * (reach - .070);
  tube('White upper shaft', joint, -.070, .0066, .0066, enamel);
  tube('Anodised telescoping collar', joint - .010, joint + .011, .0081, .0076, metal);
  tube('Lower shaft', -reach + .015, joint, .0049, .0049, enamel);
  tube('Red visibility band', -reach + .022, -reach + .160, .00505, .00505, reflector);
  tube('Tip ferrule', -reach + .008, -reach + .025, .0063, .0079, metal);
  mesh('Rounded nylon tip', new SphereGeometry(tipRadius, 24, 16), nylon, -reach);

  for (const [name, y] of [['grip', 0], ['tip-center', -reach]]) {
    const marker = new Object3D();
    marker.name = name;
    marker.position.y = y;
    cane.add(marker);
  }
  cane.userData = { length, reach, gripRadius, tipRadius, dispose() {
    cane.removeFromParent();
    cane.traverse(part => part.geometry?.dispose());
    for (const finish of [rubber, texture, enamel, reflector, metal, nylon]) finish.dispose();
  } };
  return cane;
}
