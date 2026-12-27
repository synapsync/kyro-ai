// Runs hidden tests on a fixed number of threads. score() blocks its thread on
// subprocesses, so each worker handles one test at a time.
import os from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { score } from './scoring.mjs';
import { settleAll } from './common.mjs';

const role = 'kyro-score-pool';

if (!isMainThread && workerData === role) {
  parentPort.on('message', ({ ticket, stage, work, sandbox }) => {
    parentPort.postMessage(score(ticket, stage, work, { sandbox }));
  });
}

// Leaves headroom: oversubscribed hosts would push tests into their timeouts.
export const defaultWorkers = () => Math.max(1, Math.min(8, Math.floor((os.availableParallelism?.() ?? os.cpus().length) / 2)));

export function createScorePool(size = defaultWorkers()) {
  const queue = [];
  const idle = [];
  const workers = new Set();
  const pending = new Set();
  let failure;
  const fail = error => {
    failure ??= error;
    for (const job of queue.splice(0)) job.reject(failure);
  };
  const dispatch = () => {
    while (queue.length && idle.length) {
      const worker = idle.pop();
      worker.job = queue.shift();
      worker.postMessage(worker.job.message);
    }
  };
  for (let i = 0; i < size; i++) {
    const worker = new Worker(new URL(import.meta.url), { workerData: role });
    worker.on('message', tests => {
      worker.job.resolve(tests);
      worker.job = undefined;
      idle.push(worker);
      dispatch();
    });
    worker.on('error', error => { worker.job?.reject(error); worker.job = undefined; fail(error); });
    worker.on('exit', code => {
      workers.delete(worker);
      const error = new Error(`Scoring worker exited with code ${code}`);
      worker.job?.reject(error);
      if (!workers.size) fail(error);
    });
    workers.add(worker);
    idle.push(worker);
  }
  const run = message => {
    const job = new Promise((resolve, reject) => {
      if (failure) return reject(failure);
      queue.push({ message, resolve, reject });
      dispatch();
    });
    const settled = job.catch(() => {}).finally(() => pending.delete(settled));
    pending.add(settled);
    return job;
  };
  return {
    size,
    // Same result shape and order as score(), one job per hidden test.
    async score(ticket, stage, work, { sandbox }) {
      // A job holds exactly one test: a stage's earlier tests are jobs too, not part of every job.
      const results = await settleAll([...stage.hiddenTests, ...stage.earlierTests ?? []].map(test =>
        run({ ticket, stage: { ...stage, hiddenTests: [test], earlierTests: [] }, work, sandbox })));
      return results.flat();
    },
    // Running tests finish first: a terminated worker cannot remove its workspace.
    async close() {
      while (pending.size) await Promise.all(pending);
      await Promise.all([...workers].map(worker => worker.terminate()));
    },
  };
}
