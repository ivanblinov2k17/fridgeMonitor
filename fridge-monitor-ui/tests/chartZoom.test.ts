import { describe, expect, it } from 'vitest';

import {
  MAX_ZOOM,
  MIN_ZOOM_SPAN_SECONDS,
  clampZoom,
  followLiveZoom,
  maxZoomForFull,
  zoomLevelFor,
} from '../src/utils/chartZoom';

const HOUR = 3600;

describe('chartZoom', () => {
  it('clamps the smallest window to 30 seconds and never collapses to zero', () => {
    const full = { min: 1000, max: 1000 + HOUR };

    const zoom = clampZoom({ min: 2000, max: 2000 + 1 }, full);

    expect(zoom).not.toBeNull();
    expect(zoom!.max - zoom!.min).toBe(MIN_ZOOM_SPAN_SECONDS);
    expect(zoomLevelFor(zoom, full)).toBeCloseTo(120);
  });

  it('allows a deeper zoom on a week-long period', () => {
    const full = { min: 0, max: 168 * HOUR };
    const zoom = clampZoom({ min: 500000, max: 500000 + 1 }, full);

    expect(zoom).not.toBeNull();
    expect(zoom!.max - zoom!.min).toBe(MIN_ZOOM_SPAN_SECONDS);
    expect(zoomLevelFor(zoom, full)).toBeCloseTo((168 * HOUR) / MIN_ZOOM_SPAN_SECONDS);
    expect(maxZoomForFull(full)).toBeLessThanOrEqual(MAX_ZOOM);
  });

  it('keeps the zoom window within the full period', () => {
    const full = { min: 100, max: 100 + HOUR };
    const before = clampZoom({ min: -500, max: -499 }, full);
    const after = clampZoom({ min: full.max + 490, max: full.max + 500 }, full);

    expect(before!.min).toBe(full.min);
    expect(before!.max - before!.min).toBe(MIN_ZOOM_SPAN_SECONDS);
    expect(after!.max).toBe(full.max);
    expect(after!.max - after!.min).toBe(MIN_ZOOM_SPAN_SECONDS);
  });

  it('does not zoom deeper than the available data', () => {
    const full = { min: 1000, max: 1005 };
    const zoom = clampZoom({ min: 1001, max: 1002 }, full);

    expect(zoom).toEqual(full);
    expect(zoomLevelFor(zoom, full)).toBe(1);
  });

  it('follows a new point at the live edge without resetting zoom', () => {
    const hours = 1;
    const previousEnd = 100000;
    const previousFull = { min: previousEnd - hours * HOUR, max: previousEnd };
    const zoom = clampZoom({ min: previousEnd - 30, max: previousEnd }, previousFull)!;
    const nextEnd = previousEnd + 5;
    const nextFull = { min: nextEnd - hours * HOUR, max: nextEnd };

    const followed = followLiveZoom(zoom, previousFull, nextFull)!;

    expect(followed.max - followed.min).toBe(30);
    expect(followed.max).toBe(nextEnd);
    expect(zoomLevelFor(followed, nextFull)).toBeCloseTo(120);
  });

  it('keeps an older zoom window fixed while the live period rolls', () => {
    const hours = 1;
    const previousEnd = 100000;
    const previousFull = { min: previousEnd - hours * HOUR, max: previousEnd };
    const zoom = clampZoom({ min: previousEnd - 1800 - 30, max: previousEnd - 1800 }, previousFull)!;
    const nextEnd = previousEnd + 5;
    const nextFull = { min: nextEnd - hours * HOUR, max: nextEnd };

    const followed = followLiveZoom(zoom, previousFull, nextFull)!;

    expect(followed).toEqual(zoom);
  });

  it('never loses zoom when the rolling window reaches the left edge', () => {
    const hours = 1;
    const previousEnd = 100000;
    const previousFull = { min: previousEnd - hours * HOUR, max: previousEnd };
    // Window parked right at the left edge of the full period.
    const zoom = { min: previousFull.min, max: previousFull.min + 30 };
    const nextEnd = previousEnd + 5;
    const nextFull = { min: nextEnd - hours * HOUR, max: nextEnd };

    const followed = followLiveZoom(zoom, previousFull, nextFull)!;

    expect(followed).not.toBeNull();
    expect(followed.max - followed.min).toBe(30);
    expect(followed.min).toBeGreaterThanOrEqual(nextFull.min);
    expect(followed.max).toBeLessThanOrEqual(nextFull.max);
  });
});
