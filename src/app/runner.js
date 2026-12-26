const LIMIT = 25000;

export function createRunner(onMessage, { limit = LIMIT, open = () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }) } = {}) {
  let worker = null;
  let running = null;
  let waiting = [];
  let timer = null;
  let count = 0;

  const next = () => {
    clearTimeout(timer);
    running = waiting.shift() ?? null;
    if (!running) { onMessage({ kind: 'idle' }); return; }
    worker ??= connect();
    timer = setTimeout(() => stop('slow'), limit);
    worker.postMessage(running);
  };
  const stop = (kind) => {
    const { job, stale } = running;
    worker.terminate();
    worker = null;
    if (!stale) onMessage({ job, kind });
    next();
  };
  const connect = () => {
    const opened = open();
    opened.onmessage = ({ data }) => {
      if (data.id !== running?.id) return;
      if (data.kind === 'done') next();
      else if (!running.stale) onMessage(data);
    };
    opened.onerror = (event) => { event.preventDefault?.(); if (running) stop('crash'); };
    return opened;
  };

  return {
    run(job, details = {}) {
      count += 1;
      waiting = waiting.filter((item) => item.job !== job);
      waiting.push({ id: count, job, ...details });
      if (!running) next();
    },
    cancel() {
      waiting = [];
      if (!running) return;
      if (running.job !== 'inspect') {
        clearTimeout(timer);
        worker.terminate();
        worker = null;
        running = null;
      } else running.stale = true;
    },
  };
}
