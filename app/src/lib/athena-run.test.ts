import { expect, it, vi } from 'vitest';
import { runSql } from './athena';

const send = vi.hoisted(() => vi.fn());
vi.mock('@aws-sdk/client-athena', async (original) => ({
  ...(await original<object>()),
  AthenaClient: class { send = send; },
}));

it('asks for an earlier result only when the caller allows it', async () => {
  send.mockImplementation(async (command: { constructor: { name: string } }) => ({
    StartQueryExecutionCommand: { QueryExecutionId: 'q' },
    GetQueryExecutionCommand: { QueryExecution: { Status: { State: 'SUCCEEDED' } } },
    GetQueryResultsCommand: { ResultSet: { ResultSetMetadata: { ColumnInfo: [{ Name: 'n' }] }, Rows: [{ Data: [{ VarCharValue: 'n' }] }, { Data: [{ VarCharValue: '7' }] }] } },
  })[command.constructor.name]);
  expect((await runSql('SELECT 7 n', { reuseMinutes: 60 })).rows).toEqual([['7']]);
  expect(send.mock.calls[0][0].input).toMatchObject({
    QueryString: 'SELECT 7 n',
    ResultReuseConfiguration: { ResultReuseByAgeConfiguration: { Enabled: true, MaxAgeInMinutes: 60 } },
  });
  send.mockClear();
  await runSql('SELECT 7 n');
  expect(send.mock.calls[0][0].input).not.toHaveProperty('ResultReuseConfiguration');
});
