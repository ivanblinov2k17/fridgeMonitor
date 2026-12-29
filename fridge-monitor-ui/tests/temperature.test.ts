import { describe, expect, it } from 'vitest';

import { formatTemperature, getTempStatus } from '../src/utils/temperature';

describe('formatTemperature', () => {
  it('shows zero as a real reading, not as missing', () => {
    expect(formatTemperature(0)).toBe('0.0°C');
  });

  it('formats positive and negative readings with one decimal', () => {
    expect(formatTemperature(2.4)).toBe('2.4°C');
    expect(formatTemperature(-18.26)).toBe('-18.3°C');
    expect(formatTemperature(-30)).toBe('-30.0°C');
  });

  it('shows a dash only for missing or invalid values', () => {
    expect(formatTemperature(undefined)).toBe('—');
    expect(formatTemperature(Number.NaN)).toBe('—');
    expect(formatTemperature(Number.POSITIVE_INFINITY)).toBe('—');
  });
});

describe('getTempStatus', () => {
  it('treats zero as a reading rather than unknown', () => {
    expect(getTempStatus(0)).not.toBe('unknown');
  });

  it('keeps the existing status bands', () => {
    expect(getTempStatus(undefined)).toBe('unknown');
    expect(getTempStatus(4)).toBe('normal');
    expect(getTempStatus(7)).toBe('warning');
    expect(getTempStatus(10)).toBe('critical');
    expect(getTempStatus(-20)).toBe('critical');
  });
});
