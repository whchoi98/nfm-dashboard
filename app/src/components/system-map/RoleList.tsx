'use client';
// What each part of the drawing is for, the same for every flow.
import { Card } from '@/components/ui/Controls';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { ICON_PX, ROLE_GROUPS, type NodeId } from '@/lib/system-map/map';
import { ICONS } from './icons';
import { nodeName } from './segment';

function PartIcon({ id }: { id: NodeId }) {
  const Icon = ICONS[id];
  return typeof Icon === 'string'
    ? <img src={`/aws-icons/${Icon}.svg`} alt="" width={ICON_PX} height={ICON_PX} loading="lazy" className="shrink-0" />
    : <Icon width={ICON_PX} height={ICON_PX} strokeWidth={1.5} className="shrink-0" aria-hidden />;
}

export function RoleList() {
  const { t } = useLanguage();
  return (
    <Card testId="component-roles" title={t('system.roles.title')}>
      <div className="flex flex-col gap-6">
        {ROLE_GROUPS.map(({ id, labelKey, nodes }) => (
          <section key={id} aria-labelledby={`system-roles-${id}`}>
            <h3 id={`system-roles-${id}`} className="mb-3 border-b border-[var(--ui-border)] pb-2 text-sm font-semibold">
              {t(labelKey)}
            </h3>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-4 md:grid-cols-2 xl:grid-cols-3">
              {nodes.map((node) => (
                <div key={node}>
                  <dt className="flex items-center gap-2 text-sm font-medium"><PartIcon id={node} />{nodeName(t, node)}</dt>
                  <dd className="mt-1 text-sm text-secondary">{t(`system.role.${node}`)}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Card>
  );
}
