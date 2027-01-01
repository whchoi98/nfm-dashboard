import { expect, it } from 'vitest';
import { failure, NOW, report, surge } from '@/lib/report/fixture';
import { actionLink } from './action-link';

const { period } = report();
const DAY = 86_400_000;

it('leads to the network page while its last seven days have the item', () => {
  // The last bad bucket was 2026-12-27 14:55 UTC; `default` is only where the Kubernetes API is.
  expect(actionLink(failure, period, NOW)).toEqual({ page: 'network', href: '/network?namespace=shop&range=7d' });
});

it('leads to the archive with the UTC days of an older item', () => {
  expect(actionLink(failure, period, NOW + 7 * DAY)).toEqual({ page: 'history', href: '/history?from=2026-12-20&to=2026-12-27&namespace=shop' });
  // A change has no time of its own: the whole period, which begins at 15:00 UTC of the day before.
  expect(actionLink(surge, period, NOW + 7 * DAY).href).toBe('/history?from=2026-12-20&to=2026-12-27&namespace=shop');
});

it('has no namespace for ends without one', () => {
  const ends = { a: 'i:i-1', b: 'w:/agent' };
  expect(actionLink({ ...failure, ...ends }, period, NOW).href).toBe('/network?range=7d');
  expect(actionLink({ ...failure, a: 'w:default/web', b: 'x:UNCLASSIFIED' }, period, NOW).href).toBe('/network?namespace=default&range=7d');
});

it('has the cluster of the names, or else that of the report', () => {
  const named = { ...failure, a: 'w:default/kubernetes@blue', b: 'w:shop/agent@blue' };
  expect(actionLink(named, period, NOW).href).toBe('/network?namespace=shop&range=7d&cluster=blue');
  expect(actionLink(named, period, NOW + 7 * DAY).href).toBe('/history?from=2026-12-20&to=2026-12-27&namespace=shop&cluster=blue');
  expect(actionLink(failure, period, NOW, 'green').href).toBe('/network?namespace=shop&range=7d&cluster=green');
  // Two clusters at the two ends: no filter shows both.
  expect(actionLink({ ...named, b: 'w:shop/agent@green' }, period, NOW).href).toBe('/network?namespace=shop&range=7d');
});
