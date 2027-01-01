import * as garment from '../garment.mjs';

// What a page cuts belongs on the resting body. The shape of a raised arm is part of the pose
// and comes on top later, so it is off while the skin is read.
const atRest = (work, body) => (...given) => {
  const { morphTargetDictionary: names, morphTargetInfluences: now } = given[body], held = now?.slice();
  for (const name in names) if (name.startsWith('raised_')) now[names[name]] = 0;
  try { return work(...given); } finally { held?.forEach((share, m) => { now[m] = share; }); }
};

export const fittedPositions = atRest(garment.fittedPositions, 0), cutGarment = atRest(garment.cutGarment, 0), transferSkin = atRest(garment.transferSkin, 1);
