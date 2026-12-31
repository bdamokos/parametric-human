// Loaded first (--import), it gives the modules of the library as `scripts/pack.mjs` ships them.
import { registerHooks } from 'node:module';
import { lean } from '../../scripts/pack.mjs';

const source = new URL('../../src/', import.meta.url).href;
registerHooks({
  load(url, context, next) {
    const module = next(url, context);
    return url.startsWith(source) && url.endsWith('.mjs') ? { ...module, source: lean(String(module.source)) } : module;
  },
});
