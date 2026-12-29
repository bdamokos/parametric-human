# Testing

| Command | When | What it runs |
| --- | --- | --- |
| `npm test` | while you work | quick checks that need no built base, in about three minutes on four cores the first time and one to two after a small edit |
| `npm run test:changed` | before you hand work over | what your edit can break, the most telling tests first, for up to five minutes |
| `npm run test:all` | before a merge to `main` and before a release | everything that has not already passed on the same code |
| `npm run test:speed` | after work on the cost of a frame or of assembly, and before a release | the budgets in milliseconds, on a quiet machine |

The last three also check the built figures: [build the bases](building.md) and add `-- --bases build`, or set `HUMAN_BASES`. Words after `--` pick test files by name: `npm test -- shoes optics` runs all of those, slow checks included. `node --test tests/shoes.test.mjs` works as usual. A file with many built figures needs less memory with `node --import ./scripts/test/release.mjs --test …`: Node itself keeps every figure that a test disposes in `t.after` until the file ends.

## A pass counts until its code changes

Each test file runs with a small recorder. It notes the functions that ran, the constants and imports they lead to, and the files they read, bases included. The runner keeps this with the pass and skips the test while all of it is the same. An edit to one collar reruns the figures that wear it. An edit to a comment, or a new function nobody calls yet, reruns nothing.

- A pass counts only for the same Node version, processor type, packages, recorder and `HUMAN_*` settings.
- Failures are never kept. Neither are tests that start another process or import a module by a computed name.
- All exported modules are loaded first, so a broken one stops the run.
- `--fresh` ignores earlier passes and runs every test.
- `node scripts/test.mjs audit` checks the bookkeeping itself. It repeats the tests that would be skipped, with every function throwing that their earlier pass did not enter. They must still pass.

Passes are stored in `~/.cache/parametric-human-tests` and shared by all checkouts on the machine. `HUMAN_TEST_CACHE` moves them. Deleting the folder is safe.

This relies on modules without side effects, as `package.json` promises: a module may prepare its own constants when it loads, but must not register itself elsewhere or change another module.

## What `test:changed` tells you

It compares with the commit where your branch left `main`, or the branch named with `--since`. It takes the changed functions and constants, rarest first, and runs the cheapest test for each. Then come the tests that use most of the changed modules for their time. At the end it lists

- changed functions that no test entered: write a check, or say why none is needed;
- items of the library that look different from `main`: every hairstyle, garment, accessory and phone, the body, four poses and a sample of people, each with what changed (shape and by how much, triangles, material, texture). Nothing is stored for this; both versions are built on the synthetic figure and compared number by number. With bases, the skin, eyes and mouth of a built figure are compared too, at rest, speaking, blinking and seated, and a man and a child at rest. A name you did not expect is a side effect, and an edit that should change nothing must say that everything looks the same. `node scripts/test.mjs looks` runs this part alone;
- affected tests that did not fit into the time. `--minutes 10` gives it more.

## What a page loads

`node scripts/bundles.mjs` bundles the pages of `tests/bundles` as an app would and prints their sizes. Each has a budget in `tests/bundles/budgets.json`. A page that grows past it, or shrinks by more than five per cent, needs a new one in the same change: `node scripts/bundles.mjs --record`. It also builds every entry of the package on its own.

`tests/zones.test.mjs` reads the imports without a bundler and tells who may import whom.

## Nothing is left out in silence

`test:changed` and `test:all` name what they skipped and why, such as `3 skipped: Set BLENDER to the Blender executable`. Give every `skip` its reason as text. A test with `{ todo: 'planSitToStand: the elbow jumps by 11 mm' }` may fail until someone repairs that. For a single case inside a test, add a line to `tests/support/known.mjs`. The summary lists all of them under `known faults`, and a full run without failures names the lines of that file that no longer show, so that they can go.

A test that runs once for each figure in the folder does not exist when the figure is missing. So the runner knows what a build makes (two adults, five children, four teenagers and a baby) and says which are not there. `test:all` then ends with an error, even if nothing failed. It also lists slow tests that `tests/timings.json` knows and the run did not meet: renamed, removed, or lost by accident.

A test process that hangs is stopped together with the programs it started, named, and counted as failed; the rest goes on. It counts as hung when no test finishes for three times the expected time of its part and for at least five minutes, longer on a busy machine. `HUMAN_PATIENCE` sets another minimum in seconds. Tests start Blender through `runBlender` in `tests/support/blender.mjs`, which closes its input and gives it a time limit.

## Splitting a full run

`npm run test:all -- --shards 12 --via ./run-shard` starts `./run-shard <folder>` once for every 20 minutes of work, at most twelve times. The script runs `node scripts/test.mjs run <folder>` on the same commit wherever it likes and brings `results.gz` back into the folder, or ends with code 75 if it cannot start. It needs all figures of the bases folder; a machine with other ones refuses to run.

`--split <folder>` writes the plans and stops, for machines that this one can't start. Each of them runs `node scripts/test.mjs run <folder>/shard-3`. Once their folders are back, `--from <folder>` joins the results and keeps the passes. It runs whatever has no result here, and never repeats a test that failed.

`npm run test:all -- --record` updates `tests/timings.json`, which holds the seconds and memory of each file and its slow tests. It decides the split. The full run also lists files that have grown by more than 30 seconds and by half.

`npm test` has the tests under half a second and, of the others, those that enter the most new functions for their time. It always has those that match `RULES` in `scripts/test.mjs`: tests that hold one rule for everything of a kind, such as `continuity` or the attach test of each catalogue. `npm test -- --fresh --record` chooses them again. A new test belongs to `npm test` until timings say it is slow.

## On GitHub

[The workflow](../.github/workflows/tests.yml) builds all figures and the aids from public downloads and keeps them until something changes that they are built from.

| When | What runs |
| --- | --- |
| push to `main`, or tag `v*` | what the change can break; all other tests passed before on the same code |
| pull request | every test, on its newest state; if it changes documents alone, as on `main` |
| by hand with **Run every test** | every test |
| by hand with **Run every test with the wide sweeps** | every test, on more bodies, clothes and poses: `HUMAN_SWEEP=1` |

The passes of `main` go from one run to the next. Without them every test runs, and so it does after a change to the builder, the runner, the packages or the Node version. A tag reads them too, so tag a release when the run of its commit on `main` has finished: the tag then repeats only the tests whose passes are never kept. Up to sixteen machines share the work, one for every 20 minutes of it. The page of a run ends with the summary: what ran, which commits the other passes come from, and what was skipped and why. The command beside a failure repeats it on your own build.

## Writing a test

**Name the fault.** A test is worth its time if you can say what would look or behave wrong without it, and if it fails when you put that fault in. Try it once. A test that repeats a table from the code catches nothing.

**Look at a figure once.** Assembling and posing cost far more than checking. Assemble a figure, then check everything that applies to it: clearance, contact, finite geometry, budgets.

**Never sweep a product.** Hair × clothes × bodies × poses multiplies with every list. Use `cover` from `tests/support/cover.mjs`:

```js
import { library } from 'parametric-human';
import { cover } from './support/cover.mjs';

const figures = cover({
  hair: library.hair.ids(),                      // every item appears
  collar: ['none', 'hood', 'scarf'],             // the few worst cases, not all garments
  body: ['lean', 'broad'], pose: ['standing', 'seated'], level: [0, 1],
}, { pairs: [['hair', 'collar']] });             // every style with every collar
```

Every value and every declared pair appears; the other factors take turns. The list is as long as the largest list or pair, so one new hairstyle adds three figures here, whatever the number of bodies and poses. `HUMAN_SEED=7` deals other partners. If that finds a fault, add the figure to `fixed`.

**Compare with a rule, not a snapshot.** Good rules hold for every item: the same second gives the same pose in any order, a small step in time moves nothing far, left mirrors right, a level of detail keeps the outline.

**Give every movement the same check.** `smooth` from `tests/support/continuity.mjs` takes any function of time and finds seconds that depend on what was shown before, jumps of any size within a frame, and speeds no body reaches. It reads the joints of the figure, place and turn, because an elbow can jump while the hand stays on its path. `tests/continuity.test.mjs` has a line per solver. It goes through all exports that could move something and fails until a new one is checked or named with a reason. `tests/continuity-tasks.test.mjs` gives the planners chairs, routes and errands drawn at random; `HUMAN_SEED=7` draws others.

**Limit work by counting it.** Seconds depend on the machine, so `workOf` from `tests/support/work.mjs` counts the vector and triangle operations a call makes. The attach test of every hairstyle and accessory has a limit on them. A search that visits every triangle for every vertex exceeds it several times over. A budget that has to be in milliseconds belongs in `tests/speed/`. Only `npm run test:speed` runs that folder: one file at a time, every time anew, with a second try after a failure. `spent` from `work.mjs` reads the processor time of the test and `slowness` how fast the core is.

**Put it on together.** Accessories that ignore one another go on one figure: seven necklaces, one assembly.

**Keep limits.** A limit states what someone could see or feel. If a test is slow, take fewer and worse cases, not a wider limit.

**Compare big arrays with a loop.** `assert.deepEqual` on a failing vertex array can use gigabytes. Dispose of figures, and keep subtests from holding on to them.
