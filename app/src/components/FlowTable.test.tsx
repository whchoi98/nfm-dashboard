import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import type { FlowEdge } from '@/lib/types';
import * as csv from '@/lib/csv';
import FlowTable, { CategoryChip, endpointLabel } from './FlowTable';

afterEach(cleanup);
const show = (ui: React.ReactNode) => render(<LanguageProvider>{ui}</LanguageProvider>);

describe('endpointLabel', () => {
  it('names an endpoint by pod, service, instance or address, whichever has a text', () => {
    expect(endpointLabel({ podName: 'api-1', podNamespace: 'shop' })).toBe('shop/api-1');
    expect(endpointLabel({ podName: '', serviceName: '', instanceId: '', ip: '10.0.0.7' })).toBe('10.0.0.7');
    expect(endpointLabel({ serviceName: '', instanceId: 'i-0a' })).toBe('i-0a');
    expect(endpointLabel({ serviceName: '' })).toBe('—');
    expect(endpointLabel({ podName: 'api-1', podNamespace: 'shop', cluster: 'blue' })).toBe('shop/api-1@blue');
    expect(endpointLabel({ serviceName: 'api', cluster: 'blue' })).toBe('api@blue');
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

it('names what a flow goes through in words', () => {
  const flow = {
    a: { ip: '10.0.0.1' }, b: { ip: '10.0.0.7' }, category: 'INTER_AZ', metric: 'DATA_TRANSFERRED', value: 1,
    bucket: '2026-12-30T01:00:00Z', edgeHash: 'h', monitor: 'm',
    traversedConstructs: [{ componentType: 'AWS::EC2::VPCEndpoint', componentId: 'vpce-1', serviceName: 'com.amazonaws.ap-northeast-2.s3' }],
  } as unknown as FlowEdge;
  show(<FlowTable flows={[flow]} />);
  fireEvent.click(within(screen.getByRole('table')).getByText('10.0.0.1'));
  const [part] = within(screen.getByTestId('flow-traversed')).getAllByRole('listitem');
  expect(part.textContent).toBe('VPC 엔드포인트s3 (vpce-1)');
});

it('shows 50 flows and 50 more with every click; the sorting and the file have all of them', () => {
  const flows = Array.from({ length: 120 }, (_, i) => ({
    a: { ip: `10.0.0.${i}` }, b: { ip: '10.0.1.1' }, category: 'INTER_AZ', metric: 'DATA_TRANSFERRED', value: i,
    bucket: '2026-12-30T01:00:00Z', edgeHash: `h${i}`, monitor: 'm',
  })) as unknown as FlowEdge[];
  const save = vi.spyOn(csv, 'downloadText').mockImplementation(() => {});
  show(<FlowTable flows={flows} />);
  const table = screen.getByRole('table');
  const rows = () => within(table).getAllByRole('row').slice(1);
  expect(rows()).toHaveLength(50);
  expect(rows()[0].textContent).toContain('10.0.0.119');
  expect(screen.getByText('120개 중 50개 표시')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '50개 더 보기' }));
  expect(rows()).toHaveLength(100);
  fireEvent.click(screen.getByRole('button', { name: '20개 더 보기' }));
  expect(rows()).toHaveLength(120);
  expect(screen.queryByRole('button', { name: /더 보기/ })).toBeNull();
  fireEvent.click(within(table).getByTestId('sort-header-value'));
  expect(rows()[0].textContent).toContain('10.0.0.0');
  fireEvent.click(screen.getByTestId('flow-export-csv'));
  expect(save.mock.calls[0][1].trim().split('\n')).toHaveLength(121);
  save.mockRestore();
});

it('keeps the heads of a long table in view (globals.css), and has no count for a short one', () => {
  const flow = { a: { ip: '1' }, b: { ip: '2' }, category: 'INTER_AZ', metric: 'TIMEOUTS', value: 1, bucket: 'b', edgeHash: 'h', monitor: 'm' } as unknown as FlowEdge;
  show(<FlowTable flows={[flow]} />);
  expect(screen.getByRole('table').closest('.ui-long-table')).not.toBeNull();
  expect(screen.queryByText(/개 표시/)).toBeNull();
});
