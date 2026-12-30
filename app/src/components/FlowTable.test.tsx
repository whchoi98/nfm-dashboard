import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import type { FlowEdge } from '@/lib/types';
import FlowTable, { CategoryChip, endpointLabel } from './FlowTable';

afterEach(cleanup);
const show = (ui: React.ReactNode) => render(<LanguageProvider>{ui}</LanguageProvider>);

describe('endpointLabel', () => {
  it('names an endpoint by pod, service, instance or address, whichever has a text', () => {
    expect(endpointLabel({ podName: 'api-1', podNamespace: 'shop' })).toBe('shop/api-1');
    expect(endpointLabel({ podName: '', serviceName: '', instanceId: '', ip: '10.0.0.7' })).toBe('10.0.0.7');
    expect(endpointLabel({ serviceName: '', instanceId: 'i-0a' })).toBe('i-0a');
    expect(endpointLabel({ serviceName: '' })).toBe('—');
  });
});

it('writes a category as a dot and its name, not as a pill', () => {
  show(<CategoryChip category="INTER_AZ" />);
  const chip = screen.getByText('AZ 간');
  expect(chip.className).not.toMatch(/\bbg-|\bpx-|rounded/);
  expect((chip.firstElementChild as HTMLElement).style.backgroundColor).not.toBe('');
});

it('shows a name that is cut in the table in full on hover', () => {
  const podName = 'a'.repeat(60);
  const flow = {
    a: { podNamespace: 'shop', podName }, b: { ip: '10.0.0.7' }, category: 'INTER_AZ',
    metric: 'DATA_TRANSFERRED', value: 1, bucket: '2026-12-30T01:00:00Z', edgeHash: 'h', monitor: 'm',
  } as unknown as FlowEdge;
  show(<FlowTable flows={[flow]} />);
  const cell = within(screen.getByRole('table')).getByText(`shop/${podName}`);
  expect(cell.className).toContain('truncate');
  expect(cell.title).toBe(`shop/${podName}`);
});
