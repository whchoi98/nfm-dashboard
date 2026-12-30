'use client';

import { useMemo } from 'react';
import { Sparkline } from 'ztd-charts';

/** Decorative trend line; the number it belongs to is shown as text next to it. */
export default function ZtdSparkline({
  values,
  color,
  width = 96,
  height = 40,
}: {
  values: number[];
  color?: string;
  width?: number;
  height?: number;
}) {
  // The library has no per-series color, so the chart's accent token is overridden.
  const theme = useMemo(() => (color ? { accent: color } : undefined), [color]);
  if (values.length < 2) return null;

  return (
    // The library makes every chart focusable; `inert` keeps this one out of the tab order.
    <div aria-hidden inert style={{ width, height }}>
      <Sparkline
        data={values.map((y, x) => ({ x, y }))}
        variant="line"
        width={width}
        height={height}
        theme={theme}
        showValue={false}
        mark="none"
        tooltip={false}
        animate={false}
        // Fixed, so the server and the first browser render agree whatever the OS setting.
        reducedMotion
      />
    </div>
  );
}
