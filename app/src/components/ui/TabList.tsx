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
    <div role="tablist" aria-label={label} className="ui-tabs text-sm">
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
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
