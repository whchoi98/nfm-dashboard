import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS, parseSettings } from './settings';

describe('parseSettings', () => {
  it('returns defaults for null (no stored value)', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
  });

  it('returns defaults for invalid JSON', () => {
    expect(parseSettings('{not json')).toEqual(DEFAULT_SETTINGS);
  });

  it('returns defaults for non-object JSON (array / scalar)', () => {
    expect(parseSettings('[1,2]')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('42')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('null')).toEqual(DEFAULT_SETTINGS);
  });

  it('parses a fully valid payload', () => {
    const stored = {
      defaultRange: '24h',
      retransThreshold: 20,
      timeoutThreshold: 2,
      anomalySigma: 2.5,
    };
    expect(parseSettings(JSON.stringify(stored))).toEqual(stored);
  });

  it('merges a partial payload over defaults', () => {
    expect(parseSettings(JSON.stringify({ anomalySigma: 4 }))).toEqual({
      ...DEFAULT_SETTINGS,
      anomalySigma: 4,
    });
  });

  it('ignores out-of-type or invalid values per field', () => {
    const stored = {
      defaultRange: '2h', // not a TimeRange
      retransThreshold: 'high', // not a number
      timeoutThreshold: null,
      anomalySigma: 2, // valid — kept
    };
    expect(parseSettings(JSON.stringify(stored))).toEqual({ ...DEFAULT_SETTINGS, anomalySigma: 2 });
  });

  it('takes no threshold of 0 or below, which everything would exceed', () => {
    expect(parseSettings(JSON.stringify({ retransThreshold: 0, timeoutThreshold: -1, anomalySigma: 0.5 })))
      .toEqual({ ...DEFAULT_SETTINGS, anomalySigma: 0.5 });
  });

  it('drops what an older version stored', () => {
    expect(parseSettings(JSON.stringify({ costPerGb: 0.05, monitorFilter: 'monitor-a' }))).toEqual(DEFAULT_SETTINGS);
  });

  it('has the documented defaults', () => {
    expect(DEFAULT_SETTINGS).toEqual({
      defaultRange: '1h',
      retransThreshold: 10,
      timeoutThreshold: 5,
      anomalySigma: 3,
    });
  });
});
