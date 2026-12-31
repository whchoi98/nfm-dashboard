import { afterEach, describe, expect, it, vi } from 'vitest';

const keepReadingAhead = vi.fn();
vi.mock('./lib/flow-read-ahead', () => ({ keepReadingAhead: () => keepReadingAhead() }));
const { register } = await import('./instrumentation');

afterEach(() => { vi.unstubAllEnvs(); keepReadingAhead.mockReset(); });
const start = async (env: Record<string, string>) => {
  for (const [k, v] of Object.entries({ NODE_ENV: 'production', NEXT_RUNTIME: 'nodejs', NEXT_PHASE: '', ...env })) vi.stubEnv(k, v);
  await register();
  return keepReadingAhead.mock.calls.length;
};

describe('start of the server', () => {
  it('reads ahead in production', async () => { expect(await start({})).toBe(1); });
  it('does not on the development server, during the build or in the edge runtime', async () => {
    expect(await start({ NODE_ENV: 'development' })).toBe(0);
    expect(await start({ NEXT_PHASE: 'phase-production-build' })).toBe(0);
    expect(await start({ NEXT_RUNTIME: 'edge' })).toBe(0);
  });
});
