import { dinnerJacket } from './dinner.mjs';
import { dinnerTrousers } from './pants.mjs';
import { includePatterns } from './patterns.mjs';
import { oxfordShoes } from '../footwear/index.mjs';
import { eveningPump } from '../footwear/pump.mjs';

export const evening = includePatterns({
  dinner_jacket: dinnerJacket,
  dinner_trousers: dinnerTrousers,
  oxford_shoes: oxfordShoes,
  evening_pump: eveningPump,
});
