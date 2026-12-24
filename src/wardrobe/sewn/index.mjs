import { sewn } from './garment.mjs';

export { provideSewn, readSewn } from './garment.mjs';
export { motions } from './motions.mjs';

export const sewnTops = {
  sewn_shirt: sewn({ kind: 'shirt', weave: 'oxford', color: '#a7c7df', long: true }),
  sewn_tee: sewn({ kind: 'tee', weave: 'knit', color: '#1c5b51' }),
};
