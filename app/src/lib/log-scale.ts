// A logarithmic axis over whole powers of ten, for values that are far apart. Pure.
export interface LogScale {
  /** Where a value above 0 is, in percent of the axis. */
  at: (value: number) => number;
  /** Powers of ten, at most `maxTicks` of them. */
  ticks: number[];
}

/** 10 ** -2 is 0.01, but 10 ** -5 is not exactly 0.00001. */
const power = (exponent: number) => Number(`1e${exponent}`);

export function logScale(values: number[], maxTicks: number): LogScale {
  const logs = values.map(Math.log10);
  const from = Math.floor(Math.min(...logs));
  const to = Math.max(Math.ceil(Math.max(...logs)), from + 1);
  const step = Math.max(1, Math.ceil((to - from + 1) / maxTicks));
  return {
    at: (value) => ((Math.log10(value) - from) / (to - from)) * 100,
    ticks: Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => power(from + i * step)),
  };
}
