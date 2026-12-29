export interface TimeWindow {
  min: number;
  max: number;
}

/**
 * Upper bound for zoom level. The actual limit is usually the minimum window
 * span below, which keeps the chart from collapsing into an empty view.
 */
export const MAX_ZOOM = 100000;

/**
 * Smallest zoom window: 30 seconds. At the 5-second polling interval this
 * still shows several readings, so the chart never goes blank.
 */
export const MIN_ZOOM_SPAN_SECONDS = 30;

export function minZoomSpan(full: TimeWindow): number {
  const fullSpan = full.max - full.min;
  return Math.max(MIN_ZOOM_SPAN_SECONDS, fullSpan / MAX_ZOOM);
}

export function maxZoomForFull(full: TimeWindow | null): number {
  if (!full) return MAX_ZOOM;

  const fullSpan = full.max - full.min;
  if (!(fullSpan > 0)) return MAX_ZOOM;

  return fullSpan / minZoomSpan(full);
}

export function clampZoom(
  zoom: TimeWindow | null,
  full: TimeWindow,
): TimeWindow | null {
  if (!zoom) return null;

  const fullSpan = full.max - full.min;
  if (!(fullSpan > 0)) return null;

  const minSpan = minZoomSpan(full);
  const zoomSpan = zoom.max - zoom.min;
  const span = Math.min(
    fullSpan,
    Math.max(
      minSpan,
      Number.isFinite(zoomSpan) && zoomSpan > 0 ? zoomSpan : fullSpan,
    ),
  );

  let min = Number.isFinite(zoom.min) ? zoom.min : full.min;
  let max = min + span;

  if (min < full.min) {
    min = full.min;
    max = min + span;
  }

  if (max > full.max) {
    max = full.max;
    min = max - span;
  }

  return { min, max };
}

/**
 * Keep an existing zoom window stable when live data updates the chart.
 * Only a window that is parked at the right (live) edge follows new readings;
 * an older window stays where the user put it and is merely clamped to the
 * rolling full window. Never drops the zoom.
 */
export function followLiveZoom(
  zoom: TimeWindow | null,
  previousFull: TimeWindow | null,
  nextFull: TimeWindow,
): TimeWindow | null {
  if (!zoom) return null;

  const span = zoom.max - zoom.min;
  let shifted = zoom;

  if (previousFull) {
    const distanceToLiveEdge = previousFull.max - zoom.max;

    if (distanceToLiveEdge <= span * 0.02) {
      const shift = nextFull.max - previousFull.max;

      if (shift > 0 && Number.isFinite(shift)) {
        shifted = { min: zoom.min + shift, max: zoom.max + shift };
      }
    }
  }

  return clampZoom(shifted, nextFull);
}

export function zoomLevelFor(
  zoom: TimeWindow | null,
  full: TimeWindow | null,
): number {
  if (!zoom || !full) return 1;

  const zoomSpan = zoom.max - zoom.min;
  if (!(zoomSpan > 0)) return 1;

  return Math.min(MAX_ZOOM, (full.max - full.min) / zoomSpan);
}
