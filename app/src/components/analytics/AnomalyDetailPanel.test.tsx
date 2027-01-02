import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import AnomalyDetailPanel from './AnomalyDetailPanel';
import { clickAnalyze } from '@/components/chat/test-click';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import type { Anomaly } from '@/lib/analytics/anomalies';
import { anomalyTargets } from '@/lib/analytics/target-groups';

// No vitest globals in this repo, so testing-library's auto-cleanup does not
// run between tests — clean up explicitly (matches FacetRail/FilterBar tests).
afterEach(cleanup);

const retrans: Anomaly = {
  key: 'ecommerce/cart-svc', label: 'ecommerce/cart-svc', kind: 'retrans',
  metric: 'RETRANSMISSIONS', value: 12.3, baseline: 10, severity: 'critical',
};

const renderPanel = (anomaly: Anomaly | Anomaly[], onClose = vi.fn(), cluster = 'all') => {
  render(
    <LanguageProvider>
      <AnomalyDetailPanel target={anomalyTargets([anomaly].flat())[0]} cluster={cluster} onClose={onClose} />
    </LanguageProvider>,
  );
  return onClose;
};

describe('AnomalyDetailPanel', () => {
  it('renders the entity, metric, current-vs-baseline and overshoot', () => {
    renderPanel(retrans);
    expect(screen.getByTestId('anomaly-detail')).toBeTruthy();
    // Focus management: opening the dialog moves focus to the close button
    // so keyboard/screen-reader focus enters the panel.
    expect(document.activeElement).toBe(screen.getByTestId('anomaly-detail-close'));
    expect(screen.getByText('ecommerce/cart-svc')).toBeTruthy();
    // Metric renders TRANSLATED (ko). Scope to the metric row's value <dd> via
    // its "지표" <dt> label — the kind badge also renders "재전송"
    // (anomalies.kind.retrans), so a bare getByText('재전송') is ambiguous.
    expect(screen.getByText('지표').nextElementSibling?.textContent).toBe('재전송'); // metric.RETRANSMISSIONS (ko)
    expect(screen.getByText('12.3/GB')).toBeTruthy(); // current
    expect(screen.getByText('10.0/GB')).toBeTruthy(); // baseline
    expect(screen.getByText('×1.2')).toBeTruthy();    // overshoot value/baseline
  });

  it('sits above the mobile tab bar (z-50)', () => {
    renderPanel(retrans);
    const panel = screen.getByTestId('anomaly-detail');
    expect(panel.className).toContain('z-[55]');
    expect(panel.previousElementSibling!.className).toContain('z-[55]');
  });

  it('builds deep-link hrefs to topology (focus) and network (namespace)', () => {
    renderPanel(retrans);
    expect(screen.getByTestId('anomaly-link-topology').getAttribute('href')).toBe(
      '/topology?focus=ecommerce%2Fcart-svc');
    expect(screen.getByTestId('anomaly-link-network').getAttribute('href')).toBe(
      '/network?ns=ecommerce');
  });

  it('calls onClose on the close button and on Escape', () => {
    const onClose = renderPanel(retrans);
    fireEvent.click(screen.getByTestId('anomaly-detail-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

it('leads to the chosen cluster', () => {
  renderPanel(retrans, vi.fn(), 'blue');
  expect(screen.getByTestId('anomaly-link-topology').getAttribute('href')).toBe('/topology?focus=ecommerce%2Fcart-svc&cluster=blue');
  expect(screen.getByTestId('anomaly-link-network').getAttribute('href')).toBe('/network?ns=ecommerce&cluster=blue');
});

it('an address without a namespace is not sent to /network or /topology as one', () => {
  renderPanel({ ...retrans, key: '10.0.0.1', label: '10.0.0.1' });
  expect(screen.getByTestId('anomaly-link-network').getAttribute('href')).toBe('/network');
  expect(screen.getByTestId('anomaly-link-topology').getAttribute('href')).toBe('/topology');
});

it('asks the chat about its target with what was measured, and stays open while Escape closes the chat', () => {
  const onClose = renderPanel(retrans);
  expect(clickAnalyze()).toMatchObject({ send: true, question: expect.stringMatching(/ecommerce\/cart-svc.*12\.3\/GB/),
    hint: { kind: 'workload', focus: ['ecommerce/cart-svc'] } });
  const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
  escape.preventDefault(); // what the chat does with it
  window.dispatchEvent(escape);
  expect(onClose).not.toHaveBeenCalled();
});

it('shows every signal of the target, what a rate is made of, and asks the chat about all of them', () => {
  renderPanel([{ ...retrans, events: 5, bytes: 1.9e6 }, { ...retrans, kind: 'spike', metric: 'DATA_TRANSFERRED', value: 120e6, baseline: 24e6, severity: 'warn' }]);
  const panel = screen.getByTestId('anomaly-detail');
  expect(screen.getAllByText('지표').map((e) => e.nextElementSibling?.textContent)).toEqual(['재전송', '데이터 전송량']);
  expect(screen.getByText('발생').nextElementSibling?.textContent).toBe('1.9 MB에 5건');
  expect(panel.textContent).toContain('120 MB');
  expect(clickAnalyze()).toMatchObject({ question: expect.stringMatching(/12\.3\/GB.*120 MB/) });
});
