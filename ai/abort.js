import { setTimeout as wait } from 'node:timers/promises';

export function throwIfAborted(signal) {
  if (signal?.aborted) throw Object.assign(new Error('Поиск остановлен. Сохранённые лиды и очередь доступны для следующего запуска.'), { name: 'AbortError', code: 'HUNT_CANCELLED' });
}
export async function pause(ms, signal) {
  throwIfAborted(signal);
  try { await wait(ms, undefined, { signal }); } catch (error) { throwIfAborted(signal); throw error; }
}
export function requestSignal(signal, timeout) {
  return signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout);
}
export async function awaitWithSignal(promise, signal) {
  throwIfAborted(signal);
  if (!signal) return promise;
  let onAbort;
  const aborted = new Promise((_, reject) => {
    onAbort = () => { try { throwIfAborted(signal); } catch (error) { reject(error); } };
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try { return await Promise.race([promise, aborted]); }
  finally { signal.removeEventListener('abort', onAbort); }
}
