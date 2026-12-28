import { basics } from '../basics.mjs';
import { createLibrary } from './create.mjs';

// Wardrobe catalogues can register here without loading hair or accessories.
export const library = createLibrary(basics);
