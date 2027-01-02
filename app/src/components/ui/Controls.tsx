'use client';

import { ChevronDown, type LucideIcon } from 'lucide-react';

export function Card({
  title,
  action,
  children,
  className = '',
  testId,
  wrap = false,
}: {
  title?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  testId?: string;
  /** An action that does not fit beside the title goes below it, instead of cutting the title. */
  wrap?: boolean;
}) {
  // The look is .ui-card (globals.css), which also turns a card inside a card into a divider.
  return (
    <section data-testid={testId} className={`ui-card ${className}`}>
      {title || action ? (
        <div className={`mb-3 flex items-center justify-between ${wrap ? 'flex-wrap gap-x-4 gap-y-1' : 'gap-2'}`}>
          {title ? <h2 className={`ui-section-title min-w-0 ${wrap ? '' : 'truncate'}`} title={title}>{title}</h2> : <span />}
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

const buttonCls = 'inline-flex min-h-9 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-3 text-sm font-medium sm:px-4';

/** The one action of a card or a page. While `busy` it does nothing, but it stays readable and keeps the focus. */
export function PrimaryButton({ onClick, busy, children, ref, type = 'button', testId }: {
  onClick?: () => void;
  busy?: boolean;
  children: React.ReactNode;
  ref?: React.Ref<HTMLButtonElement>;
  type?: 'button' | 'submit';
  testId?: string;
}) {
  return (
    <button
      ref={ref}
      type={type}
      data-testid={testId}
      onClick={busy ? undefined : onClick}
      aria-disabled={busy || undefined}
      className={`${buttonCls} ui-action ${
        busy ? 'cursor-default opacity-60' : 'hover:opacity-90'
      }`}
    >
      {children}
    </button>
  );
}

/** A further action beside or without a PrimaryButton: outlined. */
export function SecondaryButton(props: Omit<React.ComponentProps<'button'>, 'className'>) {
  return (
    <button
      type="button"
      {...props}
      className={`${buttonCls} ui-outline disabled:cursor-not-allowed disabled:opacity-50`}
    />
  );
}

const fieldCls =
  'ui-outline h-10 sm:h-9 max-w-full rounded-lg px-2.5 text-[13px]';

export function Select({
  label,
  value,
  onChange,
  options,
  allLabel,
  icon: Icon,
  active,
  testId,
  title,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  allLabel?: string;
  /** A filter in a toolbar has an icon and a self-describing default option. */
  icon?: LucideIcon;
  active?: boolean;
  testId?: string;
  title?: string;
}) {
  return (
    <label
      className={Icon ? 'ui-filter' : 'flex max-w-full flex-col gap-1 text-xs font-medium text-muted'}
      title={title ?? (Icon ? [label, options.find((o) => o.value === value)?.label].join(' / ') : undefined)}
      data-active={active || undefined}
    >
      {Icon ? <Icon size={16} strokeWidth={1.8} aria-hidden /> : null}
      <span className={Icon ? 'sr-only' : undefined}>{label}</span>
      <select
        aria-label={Icon ? label : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={Icon ? undefined : fieldCls}
        data-testid={testId}
      >
        {allLabel != null ? <option value="">{allLabel}</option> : null}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {Icon ? <ChevronDown size={14} aria-hidden /> : null}
    </label>
  );
}

export function TextInput({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="flex max-w-full flex-col gap-1 text-xs font-medium text-muted">
      {label}
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`${fieldCls} min-w-32`}
      />
    </label>
  );
}

export function NumberInput({
  label,
  value,
  onChange,
  min = 0,
  step = 1,
  testId,
  title,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  step?: number;
  testId?: string;
  title?: string;
}) {
  return (
    <label
      className="flex max-w-full flex-col gap-1 text-xs font-medium text-muted"
      title={title}
    >
      {label}
      <input
        type="number"
        inputMode="decimal"
        value={value}
        min={min}
        step={step}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onChange(v);
        }}
        data-testid={testId}
        className={`${fieldCls} w-20`}
      />
    </label>
  );
}

/** A few views of one thing side by side: a group of buttons with aria-pressed. */
export const switchCls = (active: boolean) => `h-full rounded-md px-3 text-xs font-medium tabular-nums ${
  active
    ? 'bg-[var(--ui-selected)] text-[var(--ui-accent)]'
    : 'text-secondary hover:bg-black/5 dark:hover:bg-white/10'
}`;
export const switchGroupCls =
  'flex h-9 items-center gap-0.5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-card)] p-0.5';
