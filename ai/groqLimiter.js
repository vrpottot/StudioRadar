import { pause, throwIfAborted } from './abort.js';

/** Serialize calls and pace output tokens separately for each API key/model. */
export function createGroqLimiter({ now = Date.now, sleep = pause } = {}) {
  const states = new Map();
  const stateFor = key => {
    if (!states.has(key)) states.set(key, { queue: Promise.resolve(), nextAt: 0 });
    return states.get(key);
  };
  return {
    async run(key, operation) {
      const state = stateFor(key), previous = state.queue;
      let release;
      state.queue = new Promise(resolve => { release = resolve; });
      await previous;
      try { return await operation(); } finally { release(); }
    },
    async wait(key, onProgress, deadline = Infinity, signal) {
      throwIfAborted(signal);
      const delay = Math.max(0, stateFor(key).nextAt - now());
      if (!delay) return;
      if (now() + delay >= deadline) throw new Error('Groq: ожидание минутного лимита превысило время запроса');
      onProgress?.(`Groq: пауза ${Math.ceil(delay / 1000)} с для соблюдения минутного лимита токенов. Поиск продолжится автоматически.`);
      // Short waits allow shutdown and progress reporting to remain responsive.
      for (let remaining = delay; remaining > 0; remaining -= 60000) await sleep(Math.min(remaining, 60000), signal);
    },
    record(key, tokens, tokensPerMinute) {
      if (!Number.isFinite(tokens) || tokens <= 0) return;
      const state = stateFor(key);
      state.nextAt = now() + Math.ceil(tokens * 60000 / tokensPerMinute) + 1000;
    }
  };
}

export const groqLimiter = createGroqLimiter();
