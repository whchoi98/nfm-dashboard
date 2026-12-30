'use client';
import { useRef, type KeyboardEvent } from 'react';

/** Buttons that choose what the panel `panelId` shows. The arrow keys wrap around. */
export default function TabList<T extends string>({ items, selected, onSelect, label, tabId, panelId }: {
  items: readonly { id: T; label: string }[];
  /** null while the choice is not known yet. */
  selected: T | null;
  onSelect: (id: T) => void;
  label: string;
  tabId: (id: T) => string;
  panelId: string;
}) {
  const tabs = useRef<Partial<Record<T, HTMLButtonElement | null>>>({});

  const onKeyDown = (e: KeyboardEvent, index: number) => {
    const last = items.length - 1;
    const target =
      e.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
      : e.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? last
      : null;
    if (target === null) return;
    e.preventDefault();
    const next = items[target].id;
    onSelect(next);
    tabs.current[next]?.focus();
  };

  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap gap-2">
      {items.map((item, i) => {
        const isSelected = item.id === selected;
        return (
          <button
            key={item.id}
            ref={(el) => { tabs.current[item.id] = el; }}
            type="button"
            role="tab"
            id={tabId(item.id)}
            aria-selected={isSelected}
            aria-controls={panelId}
            tabIndex={isSelected || (selected === null && i === 0) ? 0 : -1}
            onClick={() => onSelect(item.id)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={`min-h-9 rounded-lg border px-4 py-1.5 text-sm font-medium ${
              isSelected
                ? 'border-transparent bg-ink text-white dark:bg-white dark:text-ink'
                : 'border-black/10 text-ink/70 hover:bg-black/5 dark:border-white/15 dark:text-white/70 dark:hover:bg-white/10'
            }`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
