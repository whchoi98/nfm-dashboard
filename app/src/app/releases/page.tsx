'use client';

// /releases: what changed in each version, from CHANGELOG.md. The version in the
// top bar leads here; `?v=` names another version than the running one.
import { Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import Markdown from '@/components/Markdown';
import PageHeader from '@/components/PageHeader';
import { Card, Select } from '@/components/ui/Controls';
import { LensState } from '@/app/insights/tabs/shared';
import { formatDate } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { Release, Releases } from '@/lib/releases';
import { usePolling } from '@/lib/use-polling';
import { APP_VERSION } from '@/lib/version';

/** The answer belongs to the image, so it changes only with a new version of the page itself. */
const ONCE_A_DAY = 86_400_000;

const hrefOf = (version: string) => `/releases?v=${version}`;
/** Midnight of the reader, so the calendar day is the same in every time zone. */
const dayOf = (release: Release) => `${release.date}T00:00:00`;

function VersionList({ releases, selected }: { releases: Release[]; selected: Release }) {
  const { t, lang } = useLanguage();
  return (
    <nav aria-label={t('releases.versions')} className="sticky top-[4.5rem] hidden max-h-[calc(100vh-5.5rem)] flex-col gap-0.5 overflow-y-auto lg:flex">
      {releases.map((release) => {
        const active = release === selected;
        return (
          <Link
            key={release.version}
            href={hrefOf(release.version)}
            aria-current={active ? 'true' : undefined}
            className={`flex flex-col rounded-card px-3 py-2 text-sm transition-colors ${
              active
                ? 'bg-surface font-medium text-ink dark:bg-white/10 dark:text-white'
                : 'text-muted hover:bg-surface/60 hover:text-ink dark:hover:bg-white/5 dark:hover:text-white'
            }`}
          >
            <span className="flex items-baseline justify-between gap-2 tabular-nums">
              v{release.version}
              {release.version === APP_VERSION ? <span className="text-xs font-medium">{t('releases.running')}</span> : null}
            </span>
            <span className="text-xs font-normal text-muted tabular-nums">{formatDate(dayOf(release), lang)}</span>
          </Link>
        );
      })}
    </nav>
  );
}

function ReleaseCard({ release }: { release: Release }) {
  const { t, lang } = useLanguage();
  return (
    <Card testId="release">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="ui-section-title tabular-nums">v{release.version}</h2>
        <time dateTime={release.date} className="text-sm text-muted tabular-nums">{formatDate(dayOf(release), lang)}</time>
        {release.version === APP_VERSION ? <span className="text-sm font-medium">{t('releases.running')}</span> : null}
      </div>
      <div className="mt-4 flex max-w-3xl flex-col gap-5 text-sm">
        {release.intro ? <Markdown>{release.intro}</Markdown> : null}
        {release.changes.map(({ kind, text }) => (
          <section key={kind} className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">{t(`releases.kind.${kind}`)}</h3>
            <Markdown>{text}</Markdown>
          </section>
        ))}
      </div>
    </Card>
  );
}

function ReleasesView() {
  const { t, lang } = useLanguage();
  const router = useRouter();
  const wanted = useSearchParams().get('v');
  const { data, error, loading } = usePolling<Releases>('/api/releases', ONCE_A_DAY);

  // An answer that is on the page stays there when a later refresh fails.
  if (!data) {
    return (
      <Card>
        {error
          ? <p role="alert" className="flex h-32 items-center justify-center px-4 text-center text-sm text-muted">{t('releases.failed')}</p>
          : <LensState loading={loading} error={null}>{null}</LensState>}
      </Card>
    );
  }
  const releases = data[lang];
  const known = releases.find((r) => r.version === wanted);
  const selected = known ?? releases.find((r) => r.version === APP_VERSION) ?? releases[0];

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[13rem_minmax(0,1fr)]">
      <VersionList releases={releases} selected={selected} />
      <div className="lg:hidden">
        <Select
          label={t('releases.versions')}
          value={selected.version}
          onChange={(version) => router.push(hrefOf(version))}
          options={releases.map((r) => ({
            value: r.version,
            label: `v${r.version} (${r.version === APP_VERSION ? t('releases.running') : formatDate(dayOf(r), lang)})`,
          }))}
        />
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        {wanted && !known ? <p role="status" className="text-sm text-muted">{t('releases.unknown', { version: wanted })}</p> : null}
        <ReleaseCard release={selected} />
      </div>
    </div>
  );
}

export default function ReleasesPage() {
  const { t } = useLanguage();
  return (
    <div data-testid="releases-page" className="flex flex-col gap-4">
      <PageHeader page="releases" title={t('releases.title')} />
      {/* useSearchParams requires a Suspense boundary during prerender. */}
      <Suspense>
        <ReleasesView />
      </Suspense>
    </div>
  );
}
