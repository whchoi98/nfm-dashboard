'use client';

// /search — unified entity search: one debounced query box matched against the
// topology snapshot, recent flow endpoints, and DNS names (/api/search), with
// results grouped by entity type and deep-linked to the relevant page.
import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Box, Boxes, Globe, Hash, Network, Server, type LucideIcon } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { Card, TextInput } from '@/components/ui/Controls';
import Widget from '@/components/analytics/Widget';
import PageHeader from '@/components/PageHeader';
import { LensState } from '@/app/insights/tabs/shared';
import { MIN_QUERY_LENGTH, type SearchResult, type SearchResultType } from '@/lib/search';

const DEBOUNCE_MS = 300;

const TYPE_ORDER: SearchResultType[] = ['pod', 'service', 'node', 'ip', 'subnet', 'domain'];

const TYPE_ICON: Record<SearchResultType, LucideIcon> = {
  pod: Box,
  service: Boxes,
  node: Server,
  ip: Hash,
  subnet: Network,
  domain: Globe,
};

function ResultRow({ result }: { result: SearchResult }) {
  const Icon = TYPE_ICON[result.type];
  return (
    <li>
      <Link
        href={result.href}
        className="flex items-center gap-3 px-2 py-2 transition-colors hover:bg-black/5 dark:hover:bg-white/5"
      >
        <Icon size={16} strokeWidth={1.5} className="shrink-0 text-muted" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium" title={result.label}>
            {result.label}
          </span>
          {result.sublabel ? (
            <span className="block truncate text-xs text-muted" title={result.sublabel}>
              {result.sublabel}
            </span>
          ) : null}
        </span>
      </Link>
    </li>
  );
}

function Heading() {
  const { t } = useLanguage();
  return <PageHeader page="search" title={t('search.title')} />;
}

function Search() {
  const { t } = useLanguage();
  const linked = useSearchParams().get('q');
  const [query, setQuery] = useState(linked ?? '');
  const [debounced, setDebounced] = useState((linked ?? '').trim());
  // A link to another query can arrive while the page is open (quick jump).
  const [seenLinked, setSeenLinked] = useState(linked);
  if (linked !== seenLinked) {
    setSeenLinked(linked);
    if (linked !== null) {
      setQuery(linked);
      setDebounced(linked.trim());
    }
  }
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(query.trim()), DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [query]);

  useEffect(() => {
    if (debounced.length < MIN_QUERY_LENGTH) {
      setResults(null);
      setError(null);
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    fetch(`/api/search?q=${encodeURIComponent(debounced)}`, { signal: ctrl.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<{ results: SearchResult[] }>;
      })
      .then((data) => {
        setResults(data.results ?? []);
        setError(null);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return; // superseded by a newer query
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      });
    return () => ctrl.abort();
  }, [debounced]);

  const groups = useMemo(() => {
    const byType = new Map<SearchResultType, SearchResult[]>();
    for (const r of results ?? []) {
      const list = byType.get(r.type);
      if (list) list.push(r);
      else byType.set(r.type, [r]);
    }
    return TYPE_ORDER.filter((type) => byType.has(type)).map(
      (type) => [type, byType.get(type) as SearchResult[]] as const,
    );
  }, [results]);

  const active = debounced.length >= MIN_QUERY_LENGTH;

  return (
    <div data-testid="search-page" className="flex flex-col gap-4">
      <Heading />

      <Card>
        <TextInput
          label={t('search.query')}
          value={query}
          onChange={setQuery}
          placeholder={t('search.placeholder')}
        />
      </Card>

      <LensState
        loading={active && loading && !results}
        error={active ? error : null}
        empty={!active || (results ?? []).length === 0}
        emptyLabel={t(active ? 'search.noResults' : 'search.hint')}
      >
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          {groups.map(([type, items]) => (
            <Widget
              key={type}
              title={`${t(`search.type.${type}`)} (${items.length})`}
              testId={`search-group-${type}`}
            >
              <ul className="-mx-2 divide-y divide-black/5 dark:divide-white/10">
                {items.map((r) => (
                  <ResultRow key={`${r.type}:${r.label}`} result={r} />
                ))}
              </ul>
            </Widget>
          ))}
        </div>
      </LensState>
    </div>
  );
}

// useSearchParams() requires a Suspense boundary; the fallback keeps the heading.
export default function SearchPage() {
  return (
    <Suspense fallback={<Heading />}>
      <Search />
    </Suspense>
  );
}
