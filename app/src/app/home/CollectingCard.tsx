'use client';
import { Hourglass } from 'lucide-react';
import { Card } from '@/components/ui/Controls';
import { useLanguage } from '@/lib/i18n/LanguageContext';

/** Shown until the collector has completed its first cycle. */
export default function CollectingCard() {
  const { t } = useLanguage();
  return (
    <Card>
      <div className="flex items-center gap-3">
        <Hourglass size={16} strokeWidth={1.5} className="shrink-0 text-muted" aria-hidden />
        <div>
          <p className="text-sm font-semibold">{t('common.collecting')}</p>
          <p className="text-xs text-muted">{t('overview.collectingHint')}</p>
        </div>
      </div>
    </Card>
  );
}
