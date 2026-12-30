'use client';

import { useSyncExternalStore } from 'react';
import { Card, PrimaryButton } from '@/components/ui/Controls';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { install, installState, subscribeInstallState } from '@/lib/install-prompt';

const textCls = 'text-sm text-ink/80 dark:text-white/80';

/** Settings: install the dashboard as an app, as far as this browser offers it. */
export default function InstallCard() {
  const { t } = useLanguage();
  // null on the server, which does not know the browser.
  const state = useSyncExternalStore(subscribeInstallState, installState, () => null);

  return (
    <Card title={t('pwa.title')} testId="install-card">
      <p className={textCls}>{t('pwa.hint')}</p>
      <div data-testid="install-state" className="mt-3 flex min-h-9 items-center">
        {state === 'available' && <PrimaryButton onClick={install}>{t('pwa.install')}</PrimaryButton>}
        {state && state !== 'available' && <p className={textCls}>{t(`pwa.${state}`)}</p>}
      </div>
    </Card>
  );
}
