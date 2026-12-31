import { expect, it, vi } from 'vitest';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('@aws-sdk/client-athena', async (original) => ({
  ...(await original<typeof import('@aws-sdk/client-athena')>()),
  AthenaClient: class { send = send; },
}));

import { GET } from './route';

const ask = (query: string) => GET(new Request(`http://x/api/history?${query}`));

it.each([
  ['from=2026-1-1&to=2026-01-02', 'date'],
  ['from=2026-01-01&to=2026-01-02&monitor=a%27b', 'monitor'],
  ['from=2026-01-01&to=2026-01-02&namespace=a%20b', 'namespace'],
  ['from=2026-01-01&to=2026-01-02&metric=NOPE%3B', 'metric'],
])('answers 400 with a code for %s and asks Athena nothing', async (query, code) => {
  const res = await ask(query);
  expect(res.status).toBe(400);
  expect((await res.json()).code).toBe(code);
  expect(send).not.toHaveBeenCalled();
});
