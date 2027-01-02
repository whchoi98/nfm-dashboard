'use client';

import { useLanguage } from '@/lib/i18n/LanguageContext';

/** The pages with a title and a sentence (`pageintro.<page>`). All but `releases` have a menu entry; that one opens from the version in the top bar. */
export const PAGE_KEYS = [
  'overview', 'system', 'clusters', 'topology', 'network', 'flows', 'paths', 'insights', 'workload', 'monitors',
  'history', 'alerts', 'incidents', 'anomalies', 'diagnose', 'agents', 'cost', 'reports', 'search', 'settings', 'releases',
] as const;
export type PageKey = (typeof PAGE_KEYS)[number];

/** One plain sentence under the page title: what this page shows. Pages use it through PageHeader. */
export default function PageIntro({ page }: { page: PageKey }) {
  const { t } = useLanguage();
  return (
    <p data-testid="page-intro" data-page={page} className="text-sm text-muted break-keep [overflow-wrap:anywhere]">
      {t(`pageintro.${page}`)}
    </p>
  );
}
