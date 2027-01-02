// Workers for long sums, a few for all solvers together. A crew is made from the
// source of one function that needs nothing from outside and returns `solve`,
// which takes plain data and hands plain data back. It may also return `open`, for
// data that go on: that gives back a function which takes each piece, and at last
// nothing for the result. So there is no file for a bundler or a page to find. Where
// workers can't start, or a crew fails, it hands nothing back, and whoever sent the
// work does it.
import { hurried } from './pose-grid.mjs';

const most = 8, linger = 3000;
const works = [], members = [], queue = [];
let idle;
const cores = () => globalThis.navigator?.hardwareConcurrency ?? 1;

function start(source, heard, failed) {
  const threads = globalThis.process?.getBuiltinModule?.('node:worker_threads');
  if (threads) {
    const worker = new threads.Worker(source, { eval: true, execArgv: [] });
    worker.on('message', heard);
    // One that runs out of memory or is stopped from outside may only leave.
    for (const event of ['error', 'messageerror', 'exit']) worker.on(event, failed);
    // A program ends when its own work is done.
    return { post(data) { worker.ref(); worker.postMessage(data); }, rest() { worker.unref(); }, stop() { worker.terminate(); } };
  }
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' })), worker = new Worker(url);
  worker.onmessage = ({ data }) => heard(data);
  worker.onerror = event => { event.preventDefault?.(); failed(event); };
  worker.onmessageerror = failed;
  return { post(data) { worker.postMessage(data); }, rest() {}, stop() { worker.terminate(); URL.revokeObjectURL(url); } };
}

function end(job, result) {
  job.result = result;
  job.done = true;
  job.post = () => {};
  job.tell();
}
function dismiss(member) {
  members.splice(members.indexOf(member), 1);
  member.worker.stop();
}
// A crew that can't do its work is not asked again. An error in the work itself has a
// message, most likely from a bundler that changed the function: nobody would notice, as the
// shapes are right and only late. A page that allows no workers gives none.
function fail(kind, message) {
  if (message && works[kind].able) console.warn(`parametric-human: a worker failed (${message}). The page does its work, which takes longer. Keep your bundler from changing these functions.`);
  works[kind].able = false;
  for (const job of queue.filter(job => job.kind === kind)) {
    queue.splice(queue.indexOf(job), 1);
    end(job, null);
  }
}
// Every worker knows the work of all crews there are. Some bundlers mark
// functions with their names.
function hire() {
  const source = `const __name = f => f, port = globalThis.process?.getBuiltinModule?.('node:worker_threads').parentPort ?? self, solvers = [];
const works = [${works.map(({ work, base }) => `module => (${work})(${base ? `(${base})(module)` : ''})`).join(',\n')}];
const solver = (kind, module) => solvers[kind] ??= works[kind](module);
let take;
port.onmessage = ({ data: { kind, module, data, open, piece, last } }) => {
  if (open) take = solver(kind, module).open(data);
  else if (piece) take(piece);
  else if (last) { if (take) port.postMessage(last === 'lost' ? null : take()); take = null; }
  else port.postMessage(solver(kind, module).solve(data));
};`;
  const member = { job: null, knows: works.length, worker: start(source, out => {
    const { job } = member;
    member.job = null;
    member.worker.rest();
    if (job) end(job, out);
    next();
  }, why => {
    // It may fail more than once, or leave because it was dismissed.
    if (!members.includes(member)) return;
    const { job } = member;
    dismiss(member);
    if (job) {
      fail(job.kind, why?.message);
      end(job, null);
    }
    next();
  }) };
  members.push(member);
  return member;
}
function next() {
  clearTimeout(idle);
  while (queue.length) {
    const { kind, data } = queue[0], free = members.filter(({ job }) => !job);
    let member = free.find(({ knows }) => knows > kind);
    if (!member) {
      if (members.length >= Math.min(most, Math.max(1, cores() - 2))) {
        if (!free.length) return;
        dismiss(free[0]);
      }
      try { member = hire(); } catch {
        fail(kind);
        continue;
      }
    }
    const { open, mail } = member.job = queue.shift();
    member.worker.post({ kind, data, open, module: works[kind].module });
    member.job.post = message => member.worker.post(message);
    mail.forEach(member.job.post);
  }
  if (members.every(({ job }) => !job)) {
    idle = setTimeout(() => { while (members.length) dismiss(members[0]); }, linger);
    idle.unref?.();
  }
}

// The cloth solvers also exist with their inner loops in WebAssembly, which gives the
// same shapes sooner. Whoever first asks with its `own` solvers has those loaded, and gets
// its own back meanwhile. So does a page that can't have them.
let asked, made;
export function faster(own) {
  asked ??= Promise.resolve().then(() => import('./kernels.mjs')).then(({ begin }) => begin(solvers => { made = solvers; })).catch(() => {});
  return made ?? own;
}

// Work may be built on that of another function, which it is then given. If it has a faster
// twin by this `name`, that one does it as soon as it is there.
export function crewOf(work, base, name) {
  let kind = works.push({ work, base, able: true }) - 1;
  const crew = {
    // A job, or nothing where there are no workers. `settled` is a promise that
    // it is done. Without a result the work is still to do.
    // The data of an `open` one go on in what it is told to `post`: each a `piece`, and
    // then word that it was the `last`.
    send(data, open = false) {
      const fast = faster(works)[name];
      if (fast) kind = fast.kind ??= works.push(fast) - 1;
      if (!works[kind].able || !(cores() > 1)) return null;
      const job = { kind, data, open, mail: [], done: false, result: null };
      job.post = message => { job.mail.push(message); };
      job.settled = new Promise(resolve => { job.tell = resolve; });
      // Whoever can't wait does it, and tells the others who wait for it.
      job.drop = () => {
        if (queue.includes(job)) queue.splice(queue.indexOf(job), 1);
        else if (open) job.post({ last: 'lost' });
        end(job, null);
      };
      queue.push(job);
      next();
      return job;
    },
    // The same in short steps, for a solver that is a generator. It hands back
    // nothing when there are no workers or whoever wants the result can't wait.
    // With `pieces` the data go on: that gives each piece to the worker, which goes over
    // it at once. `beside` is what there is to do here until the worker is done.
    * ask(data, pieces, beside) {
      const job = hurried() ? null : crew.send(data, Boolean(pieces));
      let through = false;
      try {
        if (pieces) {
          yield* pieces(piece => job?.post({ piece }));
          job?.post({ last: true });
        }
        if (beside) yield* beside();
        through = true;
      } finally { if (!through) job?.drop(); }
      if (!job) return null;
      if (!job.done) yield job.settled;
      if (!job.done) job.drop();
      return job.result;
    },
  };
  return crew;
}
