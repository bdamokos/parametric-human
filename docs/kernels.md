# Compiled loops

Cloth that folds, falls or lies on a chair is solved in some long loops. They exist twice: in JavaScript, and compiled to WebAssembly in `src/shared/kernels.wasm`. In Chrome and Node both give the same shape to the last bit, so a page may run either.

There is nothing to set up. The first garment that is solved has the compiled loops loaded, 46 KB with gzip and another 32 KB for the solvers that call them. Nobody waits for them: the page and its workers begin in JavaScript, and what starts after the loops have arrived uses them. Each piece of work ends in the version in which it began, so a plan that was under way comes out the same.

## On a page

- **No WebAssembly.** If the browser has none, a file does not arrive, or a policy refuses it, JavaScript does all the work with the same result.
- **Security policy.** A page with a `script-src` policy lets the loops run with `'wasm-unsafe-eval'`. Without that word everything works in JavaScript and takes longer.
- **Bundlers.** A bundler makes a separate file of the solvers that call the loops, and a page loads it when it first needs cloth. They come with a dynamic `import()`, the module as `new URL('./kernels.wasm', import.meta.url)`. Vite and webpack take care of both. With esbuild, switch on `splitting` and put `kernels.wasm` next to the bundle.
- **Memory.** While clothes move the loops need memory of their own: about 75 MB for a figure in a jacket that raises its arms, at most 96 MB for a page and as much for each worker. Ten seconds after the last move it is free again.

## Changing a solver

The solvers are `lap-solver.mjs` and `cloth-net.mjs` in `src/shared/`, `trunk-solver.mjs` and `shoulder-shell.mjs` in `src/wardrobe/`. A line that begins with `//|` in them belongs to the compiled loops: it is a comment in JavaScript, and `scripts/kernels.mjs` switches it on in the copy that a page loads later. After any change in one of the four, write that copy anew. This needs no compiler.

```sh
node scripts/kernels.mjs --solvers                          # writes src/shared/kernel-solvers.mjs
HUMAN_BASES=build node --test tests/kernels.test.mjs        # compares both on dressed people
```

## Changing a loop

The sources are in [`kernels/`](../kernels), in [Blood](https://github.com/anomalyco/blood). Each names the file whose loops it holds, and its sums stand in the same order as there: folds magnify the last digit, and another order would lay them elsewhere. Change both together.

You need Blood 0.0.28, and Clang and LLD 18 as in Ubuntu 24.04, as `blood`, `clang` and `wasm-ld` on the `PATH`. Another Clang makes a module that works but has other bytes. Whoever installs the package needs none of them.

```sh
node scripts/kernels.mjs --build                            # makes the module, kernels/built.json and the solvers
```

The workflow for the tests builds the module again with these versions and fails if other bytes come out. `node scripts/kernels.mjs` alone checks without a compiler that everything belongs to its sources.

`Math.exp` and its like differ in the last digit from one browser to another. A loop that needs one leaves it to JavaScript, as the nets in `src/shared/cloth-net.mjs` do. `hypot` in `kernels/lap.blood` is the one of Chrome and Node. In Firefox and Safari the two versions may therefore differ in the last digit.
