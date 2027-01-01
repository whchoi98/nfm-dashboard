'use client';
// Traffic change per service: one bar per service, then the same rows as text with links.
import Link from 'next/link';
import ChangeBars from '@/components/charts/ztd/ChangeBars';
import type { Mover } from '@/lib/analytics/movers';
import { formatBytes, formatNumber } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { isIpAddress } from '@/lib/overview-metrics';
import { topologyHref } from './links';

/** `namespace/name` as /topology can find it; null for a name without a namespace or an address. */
export function moverFocus(key: string): string | null {
  const [namespace, name] = key.split('/');
  return namespace && name && !isIpAddress(name) ? key : null;
}

export default function ServiceChanges({
  movers,
  cluster,
  onSelect,
}: {
  movers: Mover[];
  /** The chosen cluster or 'all'. */
  cluster: string;
  onSelect?: (label: string) => void;
}) {
  const { t } = useLanguage();
  const change = (m: Mover) => {
    if (m.deltaPct == null) return t('insights.movers.new');
    if (m.direction === 'flat') return t('insights.movers.flat');
    const key = m.direction === 'up' ? 'insights.movers.up' : 'insights.movers.down';
    return t(key, { pct: formatNumber(Math.abs(m.deltaPct)) });
  };

  return (
    <div data-testid="service-changes">
      <ChangeBars
        rows={movers.map((m) => ({ label: m.key, prior: m.prior, current: m.current }))}
        format={formatBytes}
        onSelect={onSelect}
      />
      <ul className="mt-2 flex flex-col text-[13px]">
        {movers.map((m) => (
          <li key={m.key} className="border-t border-[var(--ui-border-soft)] py-1.5">
            {moverFocus(m.key) ? (
              <Link href={topologyHref(m.key, cluster)} title={m.label} className="block truncate font-medium underline-offset-2 hover:underline">
                {m.label}
              </Link>
            ) : (
              <span title={m.label} className="block truncate font-medium">{m.label}</span>
            )}
            <span className="flex flex-wrap gap-x-3 text-xs tabular-nums text-muted">
              <span>{t('home.change.prior', { v: formatBytes(m.prior) })}</span>
              <span>{t('home.change.current', { v: formatBytes(m.current) })}</span>
              <span>{change(m)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
