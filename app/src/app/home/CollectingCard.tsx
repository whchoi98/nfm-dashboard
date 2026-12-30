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
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accentBlue text-ink">
          <Hourglass size={18} strokeWidth={1.5} aria-hidden />
        </span>
        <div>
          <p className="text-sm font-semibold">{t('common.collecting')}</p>
          <p className="text-xs text-ink/60 dark:text-white/60">{t('overview.collectingHint')}</p>
        </div>
      </div>
    </Card>
  );
}
