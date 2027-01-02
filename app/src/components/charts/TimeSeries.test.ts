import { expect, it } from 'vitest';
import { timeAt } from './TimeSeries';

const flows = ['2027-01-02T05:25:00Z', '2027-01-02T05:30:00Z', '2027-01-02T05:35:00Z'];

it('finds the time of this chart that another chart has under the pointer', () => {
  // The same instant in another spelling.
  expect(timeAt(flows, '2027-01-02T05:30:00.000Z')).toBe(flows[1]);
  // CloudWatch counts its five minutes from the minute of the question, so they end in between.
  expect(timeAt(flows, '2027-01-02T05:29:00.000Z')).toBe(flows[1]);
});

it('finds none where this chart has no value near it', () => {
  expect(timeAt(flows, '2027-01-02T05:41:00.000Z')).toBeNull();
  expect(timeAt(flows, null)).toBeNull();
  expect(timeAt([], flows[0])).toBeNull();
  expect(timeAt([flows[0]], flows[0])).toBe(flows[0]);
  expect(timeAt([flows[0]], flows[1])).toBeNull();
});
