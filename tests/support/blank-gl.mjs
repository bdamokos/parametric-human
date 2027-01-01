// A graphics context that draws nothing, so that three.js can say in Node which shaders a picture needs.
export function blankCanvas() {
  const numbers = new Map(), number = name => { if (!numbers.has(name)) numbers.set(name, 50000 + numbers.size); return numbers.get(name); };
  const known = {
    getContextAttributes: () => ({ alpha: false, antialias: true, depth: true, stencil: false }), getSupportedExtensions: () => [],
    getExtension: name => name === 'KHR_parallel_shader_compile' ? { COMPLETION_STATUS_KHR: 37297 } : /^(EXT_color_buffer_float|OES_texture_float_linear|EXT_color_buffer_half_float)$/.test(name) ? {} : null,
    getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
    getParameter(value) {
      const name = [...numbers].find(([, n]) => n === value)?.[0] ?? '';
      return /BOX|VIEWPORT$/.test(name) ? [0, 0, 720, 1000] : name === 'VERSION' ? 'WebGL 2.0' : /SHADING/.test(name) ? 'WebGL GLSL ES 3.00' : /MAX_(COMBINED_)?TEXTURE_IMAGE/.test(name) ? 32 : /MAX/.test(name) ? 4096 : 0;
    },
    isContextLost: () => false, getError: () => 0, getProgramInfoLog: () => '', getShaderInfoLog: () => '', getShaderParameter: () => true,
    getProgramParameter: (program, what) => what === number('ACTIVE_UNIFORMS') || what === number('ACTIVE_ATTRIBUTES') ? 0 : true,
    checkFramebufferStatus: () => number('FRAMEBUFFER_COMPLETE'), getUniformBlockIndex: () => 0,
  };
  // Constants are numbers, whatever makes something gives an object, and the rest does nothing.
  const context = new Proxy(known, { get: (own, name) => name in own || typeof name !== 'string' ? own[name] : /^[A-Z][A-Z0-9_]*$/.test(name) ? number(name) : own[name] = /^(create|fence)/.test(name) ? () => ({}) : () => {} });
  const canvas = { width: 720, height: 1000, style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => context };
  return { canvas, context };
}
