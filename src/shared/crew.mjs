// Workers for long sums. A crew is made from the source of one function that
// needs nothing from outside and returns `solve`, which takes plain data to a
// typed array. So there is no file for a bundler or a page to find. Where
// workers can't start, or fail, a crew hands nothing back, and whoever sent the
// work does it.
const most = 4, linger = 3000;

function start(source, heard, failed) {
  const threads = globalThis.process?.getBuiltinModule?.('node:worker_threads');
  if (threads) {
    const worker = new threads.Worker(source, { eval: true, execArgv: [] });
    worker.on('message', heard);
    worker.on('error', failed);
    // A program ends when its own work is done.
    return { post(data) { worker.ref(); worker.postMessage(data); }, rest() { worker.unref(); }, stop() { worker.terminate(); } };
  }
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' })), worker = new Worker(url);
  worker.onmessage = ({ data }) => heard(data);
  worker.onerror = event => { event.preventDefault?.(); failed(); };
  return { post(data) { worker.postMessage(data); }, rest() {}, stop() { worker.terminate(); URL.revokeObjectURL(url); } };
}

export function crewOf(work) {
  // Some bundlers mark functions with their names.
  const source = () => `const __name = f => f, { solve } = (${work})(), port = typeof require === 'function' ? require('node:worker_threads').parentPort : self;
port.onmessage = ({ data }) => { const out = solve(data); port.postMessage(out, [out.buffer]); };`;
  const members = [], queue = [];
  let idle, able = true;
  function dismiss() {
    for (const { worker } of members.splice(0)) worker.stop();
  }
  function end(job, result) {
    job.result = result;
    job.done = true;
    job.tell();
  }
  function fail() {
    able = false;
    const left = [...members.flatMap(({ job }) => job ?? []), ...queue.splice(0)];
    dismiss();
    for (const job of left) end(job, null);
  }
  function hire() {
    const member = { job: null, worker: start(source(), out => {
      const { job } = member;
      member.job = null;
      member.worker.rest();
      if (job) end(job, out);
      next();
    }, fail) };
    members.push(member);
    return member;
  }
  function next() {
    clearTimeout(idle);
    while (queue.length) {
      const member = members.find(({ job }) => !job) ?? (members.length < Math.min(most, (globalThis.navigator?.hardwareConcurrency ?? 1) - 1) ? hire() : null);
      if (!member) return;
      member.job = queue.shift();
      member.worker.post(member.job.data);
    }
    if (members.every(({ job }) => !job)) {
      idle = setTimeout(dismiss, linger);
      idle.unref?.();
    }
  }
  return {
    // A job, or nothing where there are no workers. `settled` is a promise that
    // it is done. Without a result the work is still to do.
    send(data) {
      if (!able || !((globalThis.navigator?.hardwareConcurrency ?? 1) > 1)) return null;
      const job = { data, done: false, result: null };
      job.settled = new Promise(resolve => { job.tell = resolve; });
      // Whoever can't wait does it, and tells the others who wait for it.
      job.drop = () => {
        if (queue.includes(job)) queue.splice(queue.indexOf(job), 1);
        end(job, null);
      };
      queue.push(job);
      try { next(); } catch { fail(); }
      return job;
    },
  };
}
