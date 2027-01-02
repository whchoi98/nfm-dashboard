'use client';
// The tooltip of a chart that is drawn here and not by Recharts.
import ChartTooltip, { type TooltipRow } from './ChartTooltip';

/** At `x` and `y` percent of the nearest positioned parent, on the side where there is room. */
export default function HoverTip({ x, y, above = false, title, rows, testId }: {
  x: number;
  y: number;
  /** Above `y` instead of below it. */
  above?: boolean;
  title?: string;
  rows: TooltipRow[];
  testId?: string;
}) {
  return (
    <div
      data-testid={testId}
      className="pointer-events-none absolute z-10 my-1 w-max max-w-64"
      style={{ ...(x <= 50 ? { left: `${x}%` } : { right: `${100 - x}%` }), ...(above ? { bottom: `${100 - y}%` } : { top: `${y}%` }) }}
    >
      <ChartTooltip title={title} rows={rows} />
    </div>
  );
}
