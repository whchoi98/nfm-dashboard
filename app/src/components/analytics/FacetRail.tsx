'use client';
// Reusable faceted filter rail (Datadog-CNM style): a column of radio facet
// groups with option counts. Desktop = always-open left rail; mobile = a
// collapsible top panel (toggle button) so the page never h-scrolls. A group with
// many options (namespaces) has a search. Group and
// option labels arrive pre-translated from the caller; only the panel heading
// ('facet.filters') is translated here.
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/LanguageContext';

export interface FacetOption {
  value: string;
  label: string;
  count?: number;
}

export interface FacetGroup {
  key: string;
  label: string;
  options: FacetOption[];
}

/** From this many options on a group has a search, and its list scrolls inside itself. More than the categories have. */
const SEARCH_FROM = 15;

function Facet({ group: g, value, open, onChange }: {
  group: FacetGroup; value: string;
  /** The filters were opened; on a wide screen they always are. */
  open: boolean;
  onChange: (v: string) => void;
}) {
  const { t } = useLanguage();
  const [query, setQuery] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const long = g.options.length >= SEARCH_FROM;
  const text = long ? query.trim().toLowerCase() : '';
  const found = text ? g.options.filter((o) => o.label.toLowerCase().includes(text)) : g.options;
  const shown = g.options.filter((o) => o.value === value || found.includes(o));

  // A link can choose an option far down, and most options can arrive after it. Only the list moves, never the page.
  const inView = useRef<string | null>(null);
  const known = g.options.some((o) => o.value === value);
  useEffect(() => {
    if (!known || !long || inView.current === value) return;
    const row = list.current?.querySelector<HTMLElement>('input:checked')?.parentElement;
    // The first row, or the filters are folded and nothing has a place yet.
    if (!row?.offsetTop) return;
    inView.current = value;
    list.current!.scrollTop = row.offsetTop - list.current!.clientHeight / 2;
  }, [known, long, open, value]);

  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-xs font-medium text-muted">{g.label}</legend>
      {long ? (
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label={t('facet.search', { name: g.label })}
          placeholder={t('facet.search', { name: g.label })}
          className="mb-1 h-8 w-full rounded-lg border border-black/10 bg-white px-2 text-xs text-ink outline-none focus:border-chartViolet dark:border-white/15 dark:bg-ink dark:text-white"
        />
      ) : null}
      <div ref={list} className={`flex flex-col gap-0.5 ${long ? 'relative max-h-72 overflow-y-auto' : ''}`}>
        {shown.map((o) => (
          <label
            key={o.value}
            className={`flex shrink-0 cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 text-xs ${
              value === o.value
                ? 'bg-black/5 font-medium text-ink dark:bg-white/10 dark:text-white'
                : 'text-secondary hover:bg-black/[.03] dark:hover:bg-white/5'
            }`}
          >
            <input
              type="radio"
              name={`facet-${g.key}`}
              value={o.value}
              checked={value === o.value}
              onChange={() => {
                // It is where the reader has just clicked.
                inView.current = o.value;
                onChange(o.value);
              }}
              className="h-3 w-3 shrink-0 accent-chartViolet"
            />
            <span className="min-w-0 flex-1 truncate" title={o.label}>
              {o.label}
            </span>
            {o.count != null ? (
              <span className="shrink-0 text-xs tabular-nums text-muted">
                {o.count}
              </span>
            ) : null}
          </label>
        ))}
        {found.length === 0 ? <p className="px-1.5 py-1 text-xs text-muted">{t('facet.noMatch')}</p> : null}
      </div>
    </fieldset>
  );
}

export default function FacetRail({
  facets,
  value,
  onChange,
}: {
  facets: FacetGroup[];
  value: Record<string, string>;
  onChange: (key: string, val: string) => void;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);

  return (
    <aside data-testid="facet-rail" className="ui-card">
      {/* Mobile: collapsible header; desktop: static heading. */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 text-xs font-semibold text-ink dark:text-white lg:hidden"
      >
        <span className="flex items-center gap-1.5">
          <SlidersHorizontal size={14} strokeWidth={1.5} aria-hidden />
          {t('facet.filters')}
        </span>
        <ChevronDown
          size={14}
          strokeWidth={1.5}
          aria-hidden
          className={`transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      <p className="hidden items-center gap-1.5 text-xs font-semibold lg:flex">
        <SlidersHorizontal size={14} strokeWidth={1.5} aria-hidden />
        {t('facet.filters')}
      </p>

      <div className={`${open ? 'mt-3 flex' : 'hidden'} flex-col gap-4 lg:mt-3 lg:flex`}>
        {facets.map((g) => (
          <Facet key={g.key} group={g} value={value[g.key]} open={open} onChange={(v) => onChange(g.key, v)} />
        ))}
      </div>
    </aside>
  );
}
