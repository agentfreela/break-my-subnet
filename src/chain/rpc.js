export const ENDPOINTS = Object.freeze([
  'https://entrypoint-finney.opentensor.ai',
  'https://bittensor-finney.api.onfinality.io/public',
  'https://archive.chain.opentensor.ai',
]);

export const ARCHIVE = 'https://archive.chain.opentensor.ai';

export class ChainError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ChainError';
  }
}

export function createClient({ endpoints = ENDPOINTS, timeout = 12000, retries = 0, pause = 5000, send = (...args) => fetch(...args) } = {}) {
  let id = 0;
  let current = 0;

  async function ask(url, method, params) {
    id += 1;
    const response = await send(url, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(timeout),
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    });
    if (!response.ok) throw new ChainError(`${new URL(url).host} answered with status ${response.status}.`);
    const { result, error } = await response.json();
    if (error) throw new ChainError(`${new URL(url).host} refused ${method}: ${error.message}`);
    return result;
  }

  return {
    async call(method, params = []) {
      let last = null;
      for (let turn = 0; turn < endpoints.length * (retries + 1); turn += 1) {
        if (turn > 0 && turn % endpoints.length === 0) await new Promise((done) => { setTimeout(done, pause); });
        const index = (current + turn) % endpoints.length;
        try {
          const result = await ask(endpoints[index], method, params);
          current = index;
          return result;
        } catch (error) {
          last = error;
        }
      }
      throw last instanceof ChainError ? last : new ChainError('No Bittensor node answered. Check the connection and try again.');
    },
    get endpoint() { return endpoints[current]; },
  };
}
