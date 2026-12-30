'use client';
import TabList from '@/components/ui/TabList';
import { HOME_VIEWS, type HomeView } from '@/lib/analytics/entity-ranking';
import { useLanguage } from '@/lib/i18n/LanguageContext';

export const HOME_PANEL_ID = 'home-view-panel';
export const homeTabId = (view: HomeView) => `home-tab-${view}`;

export default function ViewTabs({
  view,
  onSelect,
}: {
  view: HomeView | null;
  onSelect: (v: HomeView) => void;
}) {
  const { t } = useLanguage();
  return (
    <TabList
      items={HOME_VIEWS.map((id) => ({ id, label: t(`home.view.${id}`) }))}
      selected={view}
      onSelect={onSelect}
      label={t('home.view.label')}
      tabId={homeTabId}
      panelId={HOME_PANEL_ID}
    />
  );
}
