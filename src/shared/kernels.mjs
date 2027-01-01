// The cloth solvers with their inner loops in WebAssembly, made from kernels/*.blood. A
// solver puts its arrays into the memory of a module and then calls the loops there, on
// the same arrays and with the same result to the last bit.
//
// A page gets this file through crew.mjs, when it first computes cloth.
import * as solvers from './kernel-solvers.mjs';

// What the solvers in kernel-solvers.mjs and their workers use. It needs nothing from
// outside, because its source is part of what a worker is made of.
export function kernelWork(module) {
  const F = Float64Array, U = Uint32Array, I = Int32Array, f = list => F.from(list), g = list => Float32Array.from(list);
  // What to copy from where, and how many bytes it takes. Each array starts at a multiple of 16.
  const plan = lists => lists.map(list => {
    const [Type, from] = ArrayBuffer.isView(list) ? [list.constructor, list] : list, length = from.length ?? from;
    return { Type, from, length, bytes: Type.BYTES_PER_ELEMENT * length + 15 & -16 };
  });
  const sum = plans => plans.reduce((all, { bytes }) => all + bytes, 0);
  // A module with some bytes for arrays. `put` takes a list of arrays to copy, as they are
  // or as [Type, array], or [Type, length] for empty ones. The memory is new, so those hold
  // zeros. It hands back the functions, the arrays in the memory of the module, and where
  // each is, as two numbers for a call. Without the memory for it there is nothing.
  function room(size) {
    try {
      const { exports: e } = new WebAssembly.Instance(module);
      e.__wasm_call_ctors();
      let at = e.blood_alloc(size, 16) >>> 0;
      const end = at + size;
      return at ? { e, put(lists) {
        const plans = plan(lists), spots = [];
        return at + sum(plans) > end ? null : { e, spots, arrays: plans.map(({ Type, from, length, bytes }) => {
          const array = new Type(e.memory.buffer, at, length);
          if (from.length) array.set(from);
          spots.push([at, length]);
          at += bytes;
          return array;
        }) };
      } } : null;
    } catch { return null; }
  }
  const arena = lists => room(sum(plan(lists)))?.put(lists) ?? null;
  // Lists of different lengths as one, and where each begins.
  function lined(lists) {
    const starts = new U(lists.length + 1);
    lists.forEach((list, n) => { starts[n + 1] = starts[n] + list.length; });
    return [starts, U.from(lists.flat())];
  }

  // What `make` puts into the memory of a module for a key, until nobody has asked for
  // anything for ten seconds. All of them take no more than 96 MB, which is enough for one
  // figure in a jacket. Beyond that, what has not been used for longest goes earlier. What
  // is gone is made again when somebody asks for it.
  const kept = new Map(), most = 3 << 25, sizeOf = own => own?.e.memory.buffer.byteLength ?? 0;
  let full = 0, rest;
  function drop(key) { full -= sizeOf(kept.get(key)); kept.delete(key); }
  // Work that pauses takes it out and gives it back at its end. Meanwhile whoever else asks gets
  // one of their own, and what is never given back is simply gone.
  function take(key, make) {
    const own = kept.get(key) ?? make();
    drop(key);
    return own;
  }
  function give(key, own) {
    drop(key);
    kept.set(key, own); full += sizeOf(own);
    for (const old of kept.keys()) if (full > most && old !== key) drop(old);
    clearTimeout(rest);
    rest = setTimeout(() => { kept.clear(); full = 0; }, 1e4);
    rest.unref?.();
    return own;
  }
  // For work that is done before anything else can ask.
  function keep(key, make) {
    const own = take(key, make);
    return own ? give(key, own) : null;
  }

  return { room, arena, lined, keep, take, give,
    // Cloth on a lap, all of it. `steps` are numbers of lap-solver.mjs.
    lap({ ring, pattern, free, skin, own, slide, lead, wefts, cols, close, ends, links: { band, limits } }, { tubes, bent, limbs, places, raise, flex, gravity: [x, y, z], weight = 1, ahead: [a, b, c], seat, begin, whole }, { rate, bends, falls, smooths, finish }) {
      const count = pattern.length, size = count / 3, slots = size + wefts.length / 2, { up, ahead, height, edge, wide, round, floor, hips } = seat ?? { up: [], ahead: [] };
      const scene = [raise, flex, x, y, z, weight, a, b, c, Math.max(0, -(y * b + z * c)), Math.exp(-5 / rate), close, +!!seat, ...[up[1], up[2], ahead[1], ahead[2], height, edge, wide, round, floor, hips].map(v => v ?? 0), cols, +!!begin];
      const made = arena([[U, ring], ...[pattern, free, skin, own, slide, lead].map(list => [F, list]), [U, wefts], [U, ends], ...[band, limits, tubes.reach, tubes.info, bent.reach, bent.info, limbs, places, begin ?? [], scene,
        count, count, count, count, count, begin ? places.length : places.length / (bends + 1), 3 * slots].map(list => [F, list]), [I, slots], [I, size], [I, 4096], [I, size]]);
      if (!made) return null;
      const all = made.spots.flat(), first = begin ? bends + (whole ? 0 : smooths) : 0;
      let begins = 1;
      const run = (k, end, last) => { made.e.lap_run(...all, k, end, begins, last); begins = 0; };
      return { first, steps: begin && !whole ? first + finish : bends + falls, advance: k => run(k, k + 1, 0), press() { run(0, 0, 1); return made.arrays[19].slice(); } };
    },
    // Cloth on a bent trunk, all of it, from where it lies at first.
    trunk({ points, skin, body, free, ends, limits, rows, room, run, heavy, ground }, matrices, home, { rate, bends, falls }) {
      const count = points.length, own = [F, count], band = F.from(ends, (_, i) => limits[6 * (i >> 1) + i % 2] ** 2 * (i % 2 ? 1 - 1e-15 : 1 + 1e-15));
      const made = arena([f(points), f(skin), f(body.points), f(body.skin), f(free), U.from(ends), band, f(limits), f(room), f(run), f(matrices), F.of(ground, 5 / rate ** 2, Math.exp(-6 / rate), 1.2 / rate, +(ground > -Infinity)),
        home, home, home, own, own, own, own, I.from({ length: count / 3 }, (_, j) => j)]);
      if (!made) return null;
      const { e, arrays, spots } = made, all = spots.flat();
      return { steps: bends + falls, advance(k) { e.trunk_run(...all, rows, k, k + 1, 0, 0); }, press() { e.trunk_run(...all, rows, 0, 0, heavy, 1); return arrays[12].slice(); } };
    },
    // Some of the stitches of a mesh on that. It stays until all are laid.
    lay(net, part, { shape, turned }, matrices, out, begin, end) {
      const { rest, lit, off, node, fade, owner, weight } = part;
      const own = keep(out, () => arena([f(net.points), f(net.flat), f(net.free), g(rest), g(lit), f(off), I.from(node), f(fade), Uint8Array.from(owner), g(weight), f(shape), g(turned), f(matrices), [Float32Array, out.length]]));
      if (!own) return null;
      own.e.trunk_bake(...own.spots.flat(), net.rows, net.calmed, begin, end);
      out.set(own.arrays[13].subarray(6 * begin, 6 * end), 6 * begin);
      if (end === fade.length) drop(out);
      return out;
    },
    // The stitches of all faces that pass through another. The pairs of faces stay in the
    // memory of the module, as many as `had` numbers, for the next look.
    tangled(P, index) {
      for (let room = 8 * index.length / 3; ; room *= 2) {
        const sheet = keep(index, () => {
          const faces = index.length / 3, made = arena([[F, P.length], U.from(index), [F, P.length], [Uint8Array, faces], [F, 6 * faces], [I, 8192], [I, room], [U, room], [I, faces], [U, room], [U, room]]);
          return made && { ...made, list: made.spots.flat(), room, had: 0, before: 0 };
        });
        if (!sheet) return null;
        room = sheet.room;
        sheet.arrays[0].set(P);
        const had = sheet.e.tangle_moved(...sheet.list, sheet.had, sheet.before) >>> 0;
        if (had === 0xffffffff) { drop(index); continue; }
        sheet.had = had; sheet.before = 1;
        const out = new Set(), met = sheet.arrays[9];
        for (let k = 0; k < had; k++) for (let j = 0; j < 3; j++) out.add(index[3 * met[k] + j]);
        return out;
      }
    },
  };
}

// How far each stitch of a part goes from its skinned place, and how its normal turns, as
// `bake` in shoulder-fit.mjs does it.
function bakery({ arena, keep }, skinned) {
  const F = Float64Array, U = Uint32Array;
  return function bakePart(folds, part, solved, plain, joints, points, heights, { skins, kept } = {}) {
    const net = solved.shape.length, size = 3 * part.ids.length, f = (list, length = size) => list ? F.from(list) : [F, length];
    const fast = keep(part, () => {
      const carry = part.mesh && skinned(part.mesh.geometry.attributes, part.ids), own = carry?.own ?? { starts: new U(1), link: [], share: new F(0), table: new F(0) };
      const made = arena([U.from(part.starts), U.from(part.near), f(part.w), f(part.place), f(part.flush), f(part.held), f(part.fade), f(part.drop, size / 3), f(part.band, size / 3), f(part.shade), f(part.points), f(part.light), part.drags ?? [Float32Array, 0],
        own.starts, U.from(own.link), own.share, own.table, [F, size / 3], ...Array(9).fill([F, net]), [F, size], [F, size], [F, size], [F, size], [F, folds], [Float32Array, 2 * size]]);
      return made && { ...made, carry };
    });
    if (!fast) return null;
    const { e, arrays, spots } = fast, [Starts, Near, W, Place, Flush, Held, Fade, Drop, Band, Shade, Points, Light, Drags, CarryAt, Link, Share, Table, Kept, Shape, A, B, N, Shape0, A0, B0, N0, Cut, Now, Then, Own, Lit, Heights, Out] = spots;
    if (kept) arrays[17].set(kept); else arrays[17].fill(0);
    [solved.shape, solved.A, solved.B, solved.N, plain.shape, plain.A, plain.B, plain.N, points].forEach((list, n) => arrays[18 + n].set(list));
    e.fit_lay(...Starts, ...Near, ...W, ...Place, ...Flush, ...Kept, ...Shape, ...A, ...B, ...N, ...Now);
    e.fit_lay(...Starts, ...Near, ...W, ...Place, ...Flush, ...Kept, ...Shape0, ...A0, ...B0, ...N0, ...Then);
    if (skins) { arrays[29].set(skins); arrays[30].set(arrays[11]); } else {
      fast.carry.set(joints, arrays[16]);
      e.shell_skin(...CarryAt, ...Link, ...Share, ...Table, ...Points, ...Own, 0);
      e.shell_skin(...CarryAt, ...Link, ...Share, ...Table, ...Light, ...Lit, 1);
    }
    if (heights) arrays[31].set(heights);
    e.fit_bake(...Starts, ...Near, ...W, ...Flush, ...Kept, ...Held, ...Fade, ...Drop, ...Band, ...Shade, ...Points, ...Drags, Heights[0], heights ? Heights[1] : 0, ...Now, ...Then, ...Own, ...Lit, ...Shape, ...A, ...N, ...Shape0, ...Cut, ...Out);
    return { out: arrays[32].slice(), own: skins ?? arrays[29].slice() };
  };
}

// All of them, for the page and for its workers. It fails where there is no WebAssembly or a policy refuses it.
export async function begin(tell) {
  const url = new URL('./kernels.wasm', import.meta.url);
  const module = await WebAssembly.compile(await (url.protocol === 'file:' ? process.getBuiltinModule('node:fs/promises').readFile(url) : (await fetch(url)).arrayBuffer()));
  const kernels = kernelWork(module), made = {};
  for (const [name, work] of Object.entries(solvers)) Object.assign(made, work(kernels), { [name]: { work, base: kernelWork, module, able: true } });
  tell(Object.assign(made, { bakePart: bakery(kernels, made.skinned) }));
}
