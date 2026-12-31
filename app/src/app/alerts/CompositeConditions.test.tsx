import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { CompositeConditions } from './page';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import type { CompositeRow } from '@/lib/analytics/composite-conditions';

// No vitest globals / jest-dom in this repo — clean up explicitly and assert
// via plain DOM (.toBeTruthy() / .textContent), matching ResolverCompare /
// AnomalyDetailPanel.
afterEach(cleanup);

const wrap = (rows: CompositeRow[], compared?: boolean) =>
  render(
    <LanguageProvider>
      <CompositeConditions rows={rows} compared={compared} />
    </LanguageProvider>,
  );

describe('CompositeConditions', () => {
  it('renders a flagged row with its conditions as text and one mark for the severity', () => {
    const rows: CompositeRow[] = [
      {
        key: 'ecommerce/cart-svc',
        label: 'ecommerce/cart-svc',
        conditions: ['retrans', 'volumeDrop'],
        severity: 'critical',
        retransRate: 25,
        volumeDeltaPct: -80,
      },
    ];
    wrap(rows);
    const list = screen.getByTestId('alerts-composite-list');
    expect(list).toBeTruthy();
    expect(screen.getByText('ecommerce/cart-svc')).toBeTruthy();
    expect(screen.getByText('재전송 25.0/GB')).toBeTruthy();
    expect(screen.getByText('전송량 80% 감소')).toBeTruthy();
    // The only pill of the row is the severity, with its word and an icon.
    const pills = [...list.querySelectorAll('.rounded-full')];
    expect(pills.map((p) => p.textContent)).toEqual(['위험']);
    expect(pills[0].querySelector('svg')).not.toBeNull();
  });

  it('renders a warn-severity row with its own text label', () => {
    const rows: CompositeRow[] = [
      { key: 'ns/svc', label: 'ns/svc', conditions: ['retrans', 'volumeDrop'], severity: 'warn',
        retransRate: 12, volumeDeltaPct: -55 },
    ];
    wrap(rows);
    expect(screen.getByText('주의')).toBeTruthy(); // alerts.severity.warn (ko)
  });

  it('says that nothing was compared instead of "none"', () => {
    wrap([], false);
    expect(screen.getByText('비교할 데이터가 부족합니다')).toBeTruthy();
    expect(screen.queryByText('복합 조건에 해당하는 대상이 없습니다')).toBeNull();
  });

  it('renders the empty-state when rows is empty', () => {
    wrap([]);
    expect(screen.getByTestId('alerts-composite-empty')).toBeTruthy();
    expect(screen.getByText('복합 조건에 해당하는 대상이 없습니다')).toBeTruthy();
    expect(screen.queryByTestId('alerts-composite-list')).toBeNull();
  });
});
