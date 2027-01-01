// The proof that a packed base is the one it was made from: read it back with the
// loader of the runtime, compare it number by number, and put figures together.
import { contract } from '../contract.mjs';
import { PackError } from './config.mjs';
import { sizeOfKTX2 } from './images.mjs';

const { asset } = contract;
// Below this, in metres, a sparse target leaves a vertex where it was.
const STILL = 2e-6;

const meshesOf = base => {
  const out = new Map(), seen = new Set();
  for (const scene of base.scenes) scene.traverse(object => {
    if (!object.isMesh || seen.has(object)) return;
    seen.add(object);
    out.set(object.name, object);
  });
  return out;
};
const bonesOf = base => {
  const out = new Map();
  base.scene.traverse(object => { if (object.isBone) out.set(object.name, object); });
  return out;
};
const equal = (a, b) => a?.constructor === b?.constructor && a.length === b.length && Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;

function compareMesh(name, was, now, { gone, sparse }, fail) {
  const a = was.geometry, b = now.geometry;
  if (!equal(a.index?.array, b.index?.array)) fail(name + ' has another order of indices');
  const names = Object.keys(a.attributes).sort();
  if (names.join() !== Object.keys(b.attributes).sort().join()) fail(name + ' has other attributes');
  for (const key of names) if (!equal(a.attributes[key].array, b.attributes[key].array) || a.attributes[key].normalized !== b.attributes[key].normalized) fail(name + ' differs in ' + key);
  const before = was.morphTargetDictionary ?? {}, after = now.morphTargetDictionary ?? {}, kept = Object.keys(before).filter(target => !gone.has(target));
  if (kept.join() !== Object.keys(after).join() || Object.values(after).some((k, i) => k !== i)) fail(name + ' has the targets ' + Object.keys(after).join(', ') + ' instead of ' + kept.join(', '));
  let most = 0;
  for (const target of kept) for (const kind of ['position', 'normal']) {
    const p = a.morphAttributes[kind]?.[before[target]]?.array, q = b.morphAttributes[kind]?.[after[target]]?.array;
    if (!p !== !q || p && p.length !== q.length) fail(name + ' lost the ' + kind + ' of ' + target);
    if (!p || equal(p, q)) continue;
    let off = 0;
    for (let i = 0; i < p.length; i++) off = Math.max(off, Math.abs(p[i] - q[i]));
    if (!(off <= (sparse ? STILL : 0))) fail(name + ' moves ' + (1e6 * off).toFixed(1) + ' µm elsewhere with ' + target);
    most = Math.max(most, off);
  }
  return most;
}

function compareBones(source, base, fail) {
  const a = bonesOf(source), b = bonesOf(base);
  if ([...a.keys()].join() !== [...b.keys()].join()) fail('the joints differ');
  for (const [name, bone] of a) {
    const other = b.get(name);
    if (!equal(Float64Array.from([...bone.position, ...bone.quaternion, ...bone.scale]), Float64Array.from([...other.position, ...other.quaternion, ...other.scale])) || bone.parent?.name !== other.parent?.name) fail('joint ' + name + ' moved');
  }
  const bind = base => { const skeletons = new Set(); base.scene.traverse(({ skeleton }) => skeleton && skeletons.add(skeleton)); return [...skeletons][0]; };
  const [p, q] = [bind(source), bind(base)];
  if (p.bones.map(({ name }) => name).join() !== q.bones.map(({ name }) => name).join()) fail('the skin counts its joints in another order');
  p.boneInverses.forEach((m, i) => { if (!equal(Float64Array.from(m.elements), Float64Array.from(q.boneInverses[i].elements))) fail('the bind pose of ' + p.bones[i].name + ' differs'); });
}

/** Compare a decoded result with its decoded source. Returns the largest difference of a target in metres. */
export function compare(source, base, plan, { sparse }) {
  const wrong = [], fail = message => { wrong.push(message); }, a = meshesOf(source), b = meshesOf(base), key = asset.userDataKey;
  const was = source.scene.userData[key], now = base.scene.userData[key];
  const gone = new Set([...was.targets.identity, ...was.targets.expression, ...was.targets.pose ?? []].filter(name => ![plan.identity, plan.expression, plan.pose].some(kept => kept.includes(name))));
  let most = 0;
  for (const [name, mesh] of b) if (!a.has(name)) fail('mesh ' + name + ' is new'); else most = Math.max(most, compareMesh(name, a.get(name), mesh, { gone, sparse }, fail));
  const clothes = new Set(meshesOf({ scenes: source.scenes.filter(scene => scene !== source.scene) }).keys());
  // The parts of a mesh with several materials carry a number behind its name.
  const left = name => {
    const outfit = /^LOD[01]_outfit_([a-zA-Z]+)/.exec(name)?.[1];
    return !(outfit && plan.outfits && !plan.outfits.includes(outfit) || clothes.has(name) && !plan.clothes || plan.bare && asset.features.some(id => name === 'LOD0_' + id));
  };
  for (const name of a.keys()) if (left(name) !== b.has(name)) fail('mesh ' + name + (b.has(name) ? ' should be gone' : ' is missing'));
  compareBones(source, base, fail);
  for (const name of ['nativeHeight', 'eyes', 'landmarks', 'mouth', 'sockets', 'family', 'variant', 'stage']) if (JSON.stringify(was[name]) !== JSON.stringify(now[name])) fail('the metadata differs in ' + name);
  if (wrong.length) throw new PackError(wrong.slice(0, 5).join('; ') + (wrong.length > 5 ? ' and ' + (wrong.length - 5) + ' more' : ''));
  return most;
}

/** Compare decoded images with the pixels that went into the encoder. Returns the largest mean error of a channel. */
export function compareImages(base, pictures) {
  const textures = new Map();
  for (const scene of base.scenes) scene.traverse(({ material }) => { for (const m of [material].flat()) for (const value of Object.values(m ?? {})) if (value?.isTexture) textures.set(value.name, value.image); });
  let worst = 0;
  for (const { name, width, height, data, exact, mimeType } of pictures) {
    const now = textures.get(name);
    if (!now) throw new PackError('image ' + name + ' is missing');
    if (now.width !== width || now.height !== height) throw new PackError('image ' + name + ' has ' + now.width + ' × ' + now.height + ' pixels instead of ' + width + ' × ' + height);
    if (mimeType === 'image/ktx2') continue;
    let sum = 0, seen = 0;
    for (let i = 0; i < data.length; i++) if (i % 4 === 3 || data[i | 3]) {
      sum += Math.abs(data[i] - now.data[i]);
      seen++;
    }
    const error = sum / (seen || 1);
    if (exact ? error : error > 8) throw new PackError('image ' + name + ' differs by ' + error.toFixed(2) + ' of 255 on average');
    worst = Math.max(worst, error);
  }
  return worst;
}

/** The decoders for `loadHuman`. Pixels of KTX2 images are not read, only their size. */
export const decodersFor = ({ meshopt, sharp }) => ({
  ...meshopt && { meshopt: meshopt.decoder },
  async image(bytes, mimeType) {
    if (mimeType === 'image/ktx2') {
      const { width, height } = sizeOfKTX2(bytes);
      return { width, height, data: new Uint8Array(4 * width * height).fill(255) };
    }
    const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { width: info.width, height: info.height, data };
  },
});

/** Loads a base as its app will. Minors' code loads only for their bases. */
export async function load(path, { kind }, options) {
  if (kind === 'child') return (await import('../node/children.mjs')).loadChild(path, options);
  if (kind === 'baby') return (await import('../node/babies.mjs')).loadBaby(path, options);
  return (await import('../node/adult.mjs')).loadHuman(path, options);
}

const walking = { joints: { hip_l: { raise: 35 }, knee_l: { flex: 40 }, hip_r: { raise: -15 }, elbow_r: { flex: 30 }, head: { yaw: 20 } } };
/** Put figures together from a packed base, pose them, and look at every vertex. */
export async function assemble(base, meta, plan, registry) {
  const has = name => plan.expression.includes(name), morphs = Object.fromEntries(['blink', 'smile'].filter(has).map(name => [name, .3]));
  const check = (figure, pose) => {
    try {
      figure.setPose(pose);
      figure.root.updateMatrixWorld(true);
      for (const { name, geometry: { attributes: { position } } } of new Set(figure.lod.flat())) for (const v of position.array) if (!Number.isFinite(v)) throw new Error(name + ' has a vertex that is nowhere');
    } finally { figure.dispose(); }
  };
  if (meta.kind === 'baby') {
    const { assembleBaby } = await import('../babies/index.mjs');
    for (const outfit of plan.outfits) check(assembleBaby(base, { outfit, level: 'live' }), { morphs });
  } else if (meta.kind === 'child') {
    const { assembleChild } = await import('../children/index.mjs');
    for (const outfit of plan.outfits) check(assembleChild(base, { outfit, level: 'live' }), { ...walking, morphs });
  } else {
    const { assembleHuman } = await import('../index.mjs'), identity = plan.identity.includes('weight') ? { weight: .4 } : {};
    check(assembleHuman(base, { level: 'still', morphs: identity, wardrobe: ['basic_top', 'basic_shorts'] }, registry ? { registry } : {}), { ...walking, morphs });
  }
}
