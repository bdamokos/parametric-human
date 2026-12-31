// Loaded first (--import), it gives everything the newest release of three.js that the package accepts, in place of the oldest.
import { registerHooks } from 'node:module';

registerHooks({ resolve: (id, context, next) => next(id.replace(/^three(?=$|\/)/, 'three-next'), context) });
