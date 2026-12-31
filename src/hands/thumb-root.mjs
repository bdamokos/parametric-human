// The skin over the root of the thumb. The metacarpal turns deep inside the ball
// of the thumb, and skin that went all the way with it would push a shelf out
// over the wrist. The skin of the palm is tied down at the crease of the wrist
// instead and lets go of it little by little towards the thumb knuckle.
import { BufferAttribute, Matrix4, Vector3 } from 'three';
import { ofBase, plain, shareGeometry } from '../geometry.mjs';
import { keepCover } from '../shared/own-geometry.mjs';

// Lengths as shares of the way from the wrist to the middle knuckle, which is
// 85 mm on the base of a woman. Along the hand, the skin is tied down up to the
// first and free from the second; the same out of the palm, from the joint.
const ALONG = [.165, .64], OUT = [-.025, .305];
const ease = ([a, b], x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const made = new WeakMap();
/** Gives a mesh of skin, once for each base, the shares that keep the ball of its thumbs on the wrist. */
export function tieThumbs(mesh) {
  const source = mesh.geometry;
  if (!made.has(source)) {
    const skin = tied(mesh), geometry = skin ? shareGeometry(source) : source;
    if (skin) {
      Object.assign(geometry.attributes, skin);
      ofBase.add(geometry);
      source.addEventListener('dispose', () => geometry.dispose());
    }
    made.set(source, geometry);
  }
  mesh.geometry = made.get(source);
}

function tied({ geometry: { attributes: { position, skinIndex, skinWeight } }, bindMatrix, skeleton: { bones, boneInverses } }) {
  const joints = Uint16Array.from(plain(skinIndex)), shares = Float32Array.from(plain(skinWeight)), lent = new Float32Array(position.count), lenders = new Map(), size = skinIndex.itemSize, p = new Vector3();
  let any = false;
  for (const side of ['l', 'r']) {
    const at = name => bones.findIndex(bone => bone.name === name + '_' + side), hand = at('hand'), thumb = at('thumb_01'), [middle, index, pinky] = ['middle_01', 'index_01', 'pinky_01'].map(at);
    if ([hand, thumb, middle, index, pinky].includes(-1)) continue;
    lenders.set(hand, thumb);
    const toHand = boneInverses[hand], place = bone => new Vector3().setFromMatrixPosition(new Matrix4().multiplyMatrices(toHand, boneInverses[bone].clone().invert()));
    const along = place(middle), length = along.length(), root = place(thumb), out = place(index).sub(place(pinky));
    along.normalize();
    out.crossVectors(along, out).normalize().multiplyScalar(side === 'l' ? 1 : -1);
    const inHand = new Matrix4().multiplyMatrices(toHand, bindMatrix);
    for (let i = 0; i < position.count; i++) {
      let own = -1, base = -1, free = -1;
      for (let k = size * i; k < size * (i + 1); k++) {
        if (joints[k] === thumb && shares[k] > 0) own = k;
        if (joints[k] === hand && shares[k] > 0) base = k;
        if (!shares[k]) free = k;
      }
      if (base < 0) base = free;
      if (own < 0 || base < 0) continue;
      p.fromBufferAttribute(position, i).applyMatrix4(inHand);
      const loose = ease(ALONG, p.dot(along) / length), over = ease(OUT, p.sub(root).dot(out) / length), held = shares[own] * over * (1 - loose);
      if (!held) continue;
      shares[own] -= held;
      shares[base] += held;
      joints[base] = hand;
      lent[i] = held;
      any = true;
    }
  }
  if (!any) return null;
  const skin = { skinIndex: new BufferAttribute(joints, size), skinWeight: new BufferAttribute(shares, size) };
  keepCover(skin, lent, lenders);
  return skin;
}
