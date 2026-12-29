// Vehicles to sit in and to stand on: a car round one driver, its three-point belt
// and an electric scooter. CC0-1.0, made here from the numbers in shared/vehicle.
import * as THREE from 'three';

export { CAR, E_SCOOTER, readCar, readEScooter } from '../shared/vehicle.mjs';
export { createCar, moveCar } from './vehicle-car.mjs';
export { createEScooter, moveEScooter } from './vehicle-scooter.mjs';

// Twill of webbing: fine slanted ribs, and a thicker selvedge at both edges.
function webbing() {
  const w = 32, h = 32, data = new Uint8Array(4 * w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const edge = x < 2 || x > w - 3, fold = Math.abs(x - w / 2 + .5) * 1, rib = Math.sin((fold * 1.1 + y) * Math.PI / 4), v = 205 + 34 * rib - (edge ? 40 : 0);
    data.set([v, v, v, 255], 4 * (y * w + x));
  }
  const map = new THREE.DataTexture(data, w, h);
  map.wrapS = map.wrapT = THREE.RepeatWrapping; map.magFilter = THREE.LinearFilter; map.minFilter = THREE.LinearMipmapLinearFilter; map.generateMipmaps = true; map.anisotropy = 8; map.needsUpdate = true;
  return map;
}

// One band: an upper face, an under face and two edges, all moved by `lay`.
function strip(rows, columns, material) {
  const count = 2 * rows * columns, position = new Float32Array(3 * count), normal = new Float32Array(3 * count), uv = new Float32Array(2 * count), index = [], at = (face, i, j) => (face * rows + i) * columns + j;
  for (let i = 0; i < rows - 1; i++) {
    for (let j = 0; j < columns - 1; j++) for (const face of [0, 1]) { const q = [at(face, i, j), at(face, i, j + 1), at(face, i + 1, j + 1), at(face, i + 1, j)]; index.push(...face ? [q[0], q[1], q[2], q[0], q[2], q[3]] : [q[0], q[2], q[1], q[0], q[3], q[2]]); }
    for (const j of [0, columns - 1]) { const q = [at(0, i, j), at(1, i, j), at(1, i + 1, j), at(0, i + 1, j)]; index.push(...j ? [q[0], q[2], q[1], q[0], q[3], q[2]] : [q[0], q[1], q[2], q[0], q[2], q[3]]); }
  }
  const geometry = new THREE.BufferGeometry().setIndex(index);
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3).setUsage(THREE.DynamicDrawUsage)); geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3).setUsage(THREE.DynamicDrawUsage)); geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const mesh = new THREE.Mesh(geometry, material); mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false;
  mesh.userData.lay = ({ rows: points, normals }, thick) => {
    let long = 0;
    for (let i = 0; i < rows; i++) {
      if (i) long += points[i][columns >> 1].distanceTo(points[i - 1][columns >> 1]);
      const along = points[Math.min(rows - 1, i + 1)][columns >> 1].clone().sub(points[Math.max(0, i - 1)][columns >> 1]), across = points[i][columns - 1].clone().sub(points[i][0]), n = across.clone().cross(along).normalize();
      if (n.dot(normals[i]) < 0) n.negate();
      for (let j = 0; j < columns; j++) for (const face of [0, 1]) {
        const v = at(face, i, j), p = points[i][j].clone().addScaledVector(n, face ? 0 : thick), m = n.clone().multiplyScalar(face ? -1 : 1);
        if (!j || j === columns - 1) m.addScaledVector(across, (j ? .5 : -.5) / across.length()).normalize();
        p.toArray(position, 3 * v); m.toArray(normal, 3 * v); uv[2 * v] = j / (columns - 1); uv[2 * v + 1] = long / .047;
      }
    }
    for (const name of ['position', 'normal', 'uv']) geometry.attributes[name].needsUpdate = true;
  };
  return mesh;
}

// The belt of a car as fitSeatbelt lays it. Give moveSeatbelt what `lay()` or
// `stow()` returns; put the group into the car, or move it along with the car.
export function createSeatbelt(worn, { color = '#1d2024' } = {}) {
  const map = webbing(), web = new THREE.MeshStandardMaterial({ color, map, bumpMap: map, bumpScale: .6, roughness: .62, side: THREE.DoubleSide }), steel = new THREE.MeshStandardMaterial({ color: '#b9bdc2', metalness: .9, roughness: .3 }), plastic = new THREE.MeshStandardMaterial({ color: '#15171a', roughness: .5 });
  const root = new THREE.Group(), columns = worn.shoulder.rows[0].length;
  root.name = 'seatbelt';
  const shoulder = strip(worn.shoulder.rows.length, columns, web), lap = strip(81, columns, web), tongue = new THREE.Group();
  shoulder.name = 'shoulder'; lap.name = 'lap'; tongue.name = 'tongue';
  const cap = new THREE.Mesh(new THREE.BoxGeometry(.062, .024, .013, 4, 2, 2), plastic), plate = new THREE.Mesh(new THREE.BoxGeometry(.021, .045, .0025), steel);
  plate.position.y = -.03; cap.castShadow = plate.castShadow = true; tongue.add(cap, plate);
  root.add(shoulder, lap, tongue);
  moveSeatbelt(root, worn);
  return root;
}
export function moveSeatbelt(root, worn) {
  const get = name => root.getObjectByName(name), lap = get('lap'), tongue = get('tongue');
  get('shoulder').userData.lay(worn.shoulder, worn.thick);
  if (lap.visible = !!worn.lap) lap.userData.lay(worn.lap, worn.thick);
  const { position, up, across, stowed } = worn.tongue, y = up.clone().normalize(), z = new THREE.Vector3().crossVectors(across, y).normalize();
  // Buckled, the tongue is in the receptacle of the car.
  tongue.visible = !!stowed;
  tongue.position.copy(position); tongue.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(y.clone().cross(z), y, z));
  return root;
}
