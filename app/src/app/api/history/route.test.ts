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
  ['from=2026-01-01&to=2026-01-02&cluster=gone', 'cluster'],
])('answers 400 with a code for %s and asks Athena nothing', async (query, code) => {
  const res = await ask(query);
  expect(res.status).toBe(400);
  expect((await res.json()).code).toBe(code);
  expect(send).not.toHaveBeenCalled();
});

it('leaves the port empty where the archive has 0 for "no port", and only there', async () => {
  const row = (...values: string[]) => ({ Data: values.map((VarCharValue) => ({ VarCharValue })) });
  const names = ['value', 'target_port'];
  send.mockResolvedValueOnce({ QueryExecutionId: 'q' })
    .mockResolvedValueOnce({ QueryExecution: { Status: { State: 'SUCCEEDED' } } })
    .mockResolvedValueOnce({ ResultSet: { ResultSetMetadata: { ColumnInfo: names.map((Name) => ({ Name })) },
      Rows: [row(...names), row('0', '0'), row('5', '443')] } });
  const res = await ask('from=2026-01-01&to=2026-01-02');
  expect((await res.json()).rows).toEqual([['0', ''], ['5', '443']]);
});

it('reads the monitors of the chosen cluster', async () => {
  vi.stubEnv('MONITORS', 'nfm-eks-blue=blue,nfm-eks-green=green,nfm-vpc-all=');
  const sql = async (query: string) => {
    send.mockReset().mockRejectedValueOnce(new Error('enough'));
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    await ask(`from=2026-01-01&to=2026-01-02${query}`);
    return send.mock.calls[0][0].input.QueryString as string;
  };
  expect(await sql('&cluster=blue')).toContain("monitor IN ('nfm-eks-blue')");
  expect(await sql('&cluster=all')).not.toContain('monitor IN');
  vi.unstubAllEnvs();
});
