// Keeps the flows of all ranges in memory, so that nobody waits for the first read of a collection (ADR-022).
import { readAhead } from './ddb';

const EVERY_MS = 20_000; // finds a new collection soon; without one a round only asks for its time

/** Reads ahead now and after every collection. Returns how to stop it. */
export function keepReadingAhead(): () => void {
  let running = false;
  let ready = false;
  let lastError = '';
  const round = async () => {
    if (running) return;
    running = true;
    const start = Date.now();
    try {
      const parts = await readAhead();
      if (!ready) console.log(JSON.stringify({ event: 'read_ahead', parts, ms: Date.now() - start }));
      ready = true;
      lastError = '';
    } catch (e) {
      // The pages still read for themselves, so this is no reason to fail; the next round goes on.
      const message = e instanceof Error ? e.message : String(e);
      if (message !== lastError) console.error('[read-ahead]', message);
      lastError = message;
    } finally {
      running = false;
    }
  };
  void round();
  const timer = setInterval(() => { void round(); }, EVERY_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}
