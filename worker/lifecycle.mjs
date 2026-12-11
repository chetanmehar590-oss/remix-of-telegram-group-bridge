export async function withTrackedTask(id, setCurrent, run) {
  setCurrent(id);
  try { return await run(); } finally { setCurrent(null); }
}
export async function drainWorker(isBusy, { clock = Date.now, wait = ms => new Promise(resolve => setTimeout(resolve, ms)), timeout = 120000 } = {}) {
  const until = clock() + timeout;
  while (isBusy()) {
    if (clock() >= until) throw new Error('Delivery queues did not drain; restore aborted');
    await wait(100);
  }
}
