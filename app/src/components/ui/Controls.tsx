'use client';

// Small shared SnowUI-styled primitives: flat card, labeled select, text input.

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

/** The one action of a card or a page. While `busy` it does nothing, but it stays readable and keeps the focus. */
export function PrimaryButton({ onClick, busy, children, ref }: {
  onClick: () => void;
  busy?: boolean;
  children: React.ReactNode;
  ref?: React.Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={ref}
      type="button"
      onClick={busy ? undefined : onClick}
      aria-disabled={busy || undefined}
      className={`min-h-9 rounded-lg bg-ink px-4 text-sm font-medium text-white dark:bg-white dark:text-ink ${
        busy ? 'cursor-default opacity-60' : 'hover:opacity-90'
      }`}
    >
      {children}
    </button>
  );
}

const fieldCls =
  'h-9 max-w-full rounded-lg border border-black/10 bg-white px-2.5 text-xs text-ink outline-none focus:border-chartViolet dark:border-white/15 dark:bg-ink dark:text-white';

export function Select({
  label,
  value,
  onChange,
  options,
  allLabel,
  testId,
  title,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  allLabel?: string;
  testId?: string;
  title?: string;
}) {
  return (
    <label className="flex max-w-full flex-col gap-1 text-xs font-medium text-muted" title={title}>
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className={fieldCls} data-testid={testId}>
        {allLabel != null ? <option value="">{allLabel}</option> : null}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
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
