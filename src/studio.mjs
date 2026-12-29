// A small lighting rig for a figure facing +Z. Position and rotate the group
// as one object. No renderer, environment texture or global scene is needed.
import { DirectionalLight, Group, HemisphereLight, MathUtils, Vector3 } from 'three';

export function createStudioLights({ shadows = true } = {}) {
  const rig = new Group();
  rig.name = 'Studio';
  function light(name, tint, power, x, y, z) {
    const lamp = new DirectionalLight(tint, power);
    lamp.name = name;
    lamp.position.set(x, y + 1, z);
    lamp.target.position.y = 1;
    rig.add(lamp, lamp.target);
    return lamp;
  }
  const key = light('Key', 0xffecdf, 2.45, -2.1, 2.4, 1.4);
  key.castShadow = shadows;
  Object.assign(key.shadow.camera, { left: -1.6, right: 1.6, bottom: -1.6, top: 1.6, near: .1, far: 7 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.mapSize.set(2048, 2048);
  // Two texels of the 3.2 m frustum. Cloth is a double-sided sheet and needs it.
  key.shadow.normalBias = .0032;
  // A lamp of some size: the shadow of the nose or the jaw ends in a few
  // millimetres of half light, not in a line across the cheek.
  key.shadow.radius = 3;
  light('Fill', 0xf3ece6, 1.1, 2, .6, 1.6);
  light('Rim', 0xe7f5ff, 2.15, 1.1, 1.35, -1.4);
  rig.add(new HemisphereLight(0xfff9f4, 0x726459, .83));
  rig.dispose = () => {
    rig.removeFromParent();
    for (const child of rig.children) child.shadow?.dispose();
  };
  return rig;
}
