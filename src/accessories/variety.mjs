// MIT code · CC0 1.0 procedural geometry. Register each choice in the caller's library.
import { bowTie } from './knit-bow.mjs';
import { readers } from './half-moon.mjs';
import { clawClip } from './claw-clip.mjs';

export const variety = { half_moon: readers, knit_bow: bowTie, claw_clip: clawClip };
