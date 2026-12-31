// Loaded first (--import), it gives everything release 188 of three.js in place of the usual one.
import { registerHooks } from 'node:module';

registerHooks({ resolve: (id, context, next) => next(id.replace(/^three(?=$|\/)/, 'three-188'), context) });
