'use client';

// Quick jump (Ctrl/Cmd+K): finds menus and network entities from any page.
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Box, Boxes, Globe, Hash, Network, Search, Server, X, type LucideIcon } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { MIN_QUERY_LENGTH, type SearchResult, type SearchResultType } from '@/lib/search';
import { NAV_ITEMS } from './nav';

const DEBOUNCE_MS = 300;

const TYPE_ICON: Record<SearchResultType, LucideIcon> = {
  pod: Box,
  service: Boxes,
  node: Server,
  ip: Hash,
  subnet: Network,
  domain: Globe,
};

interface Option {
  id: string;
  href: string;
  label: string;
  detail: string;
  icon: LucideIcon;
}

/** Ctrl+K or Cmd+K. A Korean input source reports a Hangul key, so fall back to the physical one. */
function isShortcut(e: KeyboardEvent): boolean {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return false;
  return /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === 'k' : e.code === 'KeyK';
}

export default function QuickJump({ open, onOpen, onClose }: {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isShortcut(e) || document.querySelector('dialog[open]')) return;
      e.preventDefault(); // the browser would open its own search
      onOpen();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onOpen]);

  // Mounted only while open, so each opening starts from an empty query.
  return open ? <QuickJumpDialog onClose={onClose} /> : null;
}

/** Entity matches for `query`; a response counts only for the query that asked for it. */
function useEntitySearch(query: string) {
  const [answer, setAnswer] = useState<{ query: string; results: SearchResult[]; failed: boolean } | null>(null);
  const searching = query.length >= MIN_QUERY_LENGTH;

  useEffect(() => {
    // An answer for an earlier query must not come back when the same text is typed again.
    setAnswer(null);
    if (!searching) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: ctrl.signal })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json() as Promise<{ results: SearchResult[] }>;
        })
        .then((data) => {
          if (!ctrl.signal.aborted) setAnswer({ query, results: data.results ?? [], failed: false });
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setAnswer({ query, results: [], failed: true });
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [query, searching]);

  const current = searching && answer?.query === query ? answer : null;
  return {
    results: current?.results ?? [],
    failed: current?.failed ?? false,
    loading: searching && !current,
  };
}

function QuickJumpDialog({ onClose }: { onClose: () => void }) {
  const { t } = useLanguage();
  const router = useRouter();
  const [value, setValue] = useState('');
  const [index, setIndex] = useState(0);
  const query = value.trim();
  const { results, failed, loading } = useEntitySearch(query);

  const needle = query.toLowerCase();
  const options: Option[] = [
    ...NAV_ITEMS.map((item) => ({
      id: `quick-jump-menu-${item.key}`,
      href: item.href,
      label: t(item.key),
      detail: t('quickjump.menu'),
      icon: item.icon,
    })).filter((o) => o.label.toLowerCase().includes(needle)),
    ...results.map((r) => ({
      id: `quick-jump-${r.type}-${r.label}`,
      href: r.href,
      label: r.label,
      detail: [t(`search.type.${r.type}`), r.sublabel].filter(Boolean).join(', '),
      icon: TYPE_ICON[r.type],
    })),
  ];
  const active = Math.min(index, options.length - 1);
  const activeId = options[active]?.id;

  const choose = (option: Option) => {
    onClose();
    router.push(option.href);
  };

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const previous = document.activeElement;
    inputRef.current?.focus();
    return () => {
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    // Before the composition check: the browser would open its own search mid-syllable.
    if (isShortcut(e)) {
      e.preventDefault();
      return;
    }
    // Other keys of an IME composition belong to the input method, not to the dialog.
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Tab') {
      // The input and the close button are the only stops.
      e.preventDefault();
      (e.target === inputRef.current ? closeRef : inputRef).current?.focus();
    } else if (e.target !== inputRef.current) {
      return;
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (options.length === 0) return;
      const next = (active + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      setIndex(next);
      document.getElementById(options[next].id)?.scrollIntoView?.({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      // Also keeps the key from clicking the element that gets the focus back.
      e.preventDefault();
      if (options[active]) choose(options[active]);
    }
  };

  // A native listener, not onKeyDown: Next.js mounts React on `document`, where stopping a
  // synthetic event cannot keep the key from the chat's listener on that same node.
  const onKeyDownRef = useRef(onKeyDown);
  useEffect(() => {
    onKeyDownRef.current = onKeyDown;
  });
  useEffect(() => {
    const dialog = dialogRef.current!;
    const listener = (e: KeyboardEvent) => {
      e.stopPropagation();
      onKeyDownRef.current(e);
    };
    dialog.addEventListener('keydown', listener);
    return () => dialog.removeEventListener('keydown', listener);
  }, []);

  const note = failed
    ? t(options.length > 0 ? 'quickjump.searchFailed' : 'quickjump.searchFailedNoMatch')
    : loading
      ? t('common.loading')
      : options.length === 0 ? t('search.noResults') : null;

  return (
    <div
      data-testid="quick-jump-backdrop"
      className="fixed inset-0 z-[70] flex items-start justify-center bg-black/35 px-3 pt-16 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('quickjump.title')}
        // Focusable, so a click on an empty area keeps the focus (and the keys) inside;
        // the focus then goes back to the input, which handles arrows, Enter and typing.
        tabIndex={-1}
        onFocus={(e) => {
          if (e.target === e.currentTarget) inputRef.current?.focus();
        }}
        className="flex max-h-[70dvh] w-full max-w-xl flex-col overflow-hidden rounded-card border border-[var(--ui-border)] bg-[var(--ui-card)] shadow-xl outline-none"
      >
        <div className="flex items-center gap-1 border-b border-[var(--ui-border)] p-2 pl-5">
          <Search size={18} className="text-[var(--ui-accent)]" aria-hidden />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded={options.length > 0}
            aria-controls="quick-jump-list"
            aria-activedescendant={activeId}
            aria-autocomplete="list"
            aria-label={t('quickjump.title')}
            autoComplete="off"
            spellCheck={false}
            placeholder={t('quickjump.placeholder')}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setIndex(0);
            }}
            // 16px on small screens: iOS zooms the page into smaller inputs.
            className="h-11 min-w-0 flex-1 rounded-lg bg-transparent px-2 text-base outline-none sm:text-sm"
          />
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            title={t('common.close')}
            aria-label={t('common.close')}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-card text-muted hover:bg-surface hover:text-ink dark:hover:bg-white/10 dark:hover:text-white"
          >
            <X size={16} strokeWidth={1.5} aria-hidden />
          </button>
        </div>
        <ul id="quick-jump-list" role="listbox" aria-label={t('quickjump.title')} className="min-h-0 overflow-y-auto overscroll-contain p-2">
          {options.map((option, i) => (
            <li
              key={option.id}
              id={option.id}
              role="option"
              aria-selected={i === active}
              // Keep the focus in the input.
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => setIndex(i)}
              onClick={() => choose(option)}
              className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 py-1.5 ${
                i === active ? 'bg-[var(--ui-selected)] text-[var(--ui-accent)]' : ''
              }`}
            >
              <option.icon size={16} strokeWidth={1.5} className="shrink-0" aria-hidden />
              {/* Keep room for a long entity name when its detail wraps. */}
              <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
                <span className="block truncate text-sm font-medium" title={option.label}>
                  {option.label}
                </span>
                <span className="block truncate text-xs text-muted">{option.detail}</span>
              </span>
            </li>
          ))}
        </ul>
        <div className="hidden gap-4 border-t border-[var(--ui-border)] px-5 py-3 text-xs text-muted sm:flex">
          {([['↑ ↓', 'quickjump.move'], ['Enter', 'quickjump.open'], ['Esc', 'quickjump.close']] as const).map(([key, label]) => (
            <span key={key} className="flex items-center gap-1.5">
              <kbd className="rounded border border-[var(--ui-border)] bg-[var(--ui-canvas)] px-1 font-sans">{key}</kbd>
              {t(label)}
            </span>
          ))}
        </div>
        <div role="status">
          {note && <p className="px-5 pb-3 text-xs text-muted">{note}</p>}
        </div>
      </div>
    </div>
  );
}
