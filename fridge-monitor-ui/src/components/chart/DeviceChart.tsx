import { useEffect, useRef, useState } from 'react';

import uPlot from 'uplot';

import { getDeviceHistory } from '../../api/temperatures';
import temperatureStore from '../../store';
import { buildChartAxes } from '../../utils/chartTheme';
import { parseTimestamp } from '../../utils/timestamp';

import type { HistoryPoint } from '../../api/temperatures';
import type { TemperaturePoint } from '../../types/temperature';

import './DeviceChart.css';

const HOUR_SECONDS = 3600;
const CHART_HEIGHT = 280;
const MAX_ZOOM = 1000;
const MIN_ZOOM_SPAN_SECONDS = 120;

interface TimeWindow {
  min: number;
  max: number;
}

interface AppliedWindow {
  full: TimeWindow;
  zoom: TimeWindow | null;
}

const TEMPERATURE_COLOR = '#2563eb';
const AVERAGE_COLOR = '#f59e0b';
const MIN_LIMIT_COLOR = '#0ea5e9';
const MAX_LIMIT_COLOR = '#ef4444';

type PeriodKey = '1h' | '6h' | '24h' | '7d';

interface PeriodOption {
  key: PeriodKey;
  label: string;
  hours: number;
}

const PERIODS: readonly PeriodOption[] = [
  { key: '1h', label: '1 ч', hours: 1 },
  { key: '6h', label: '6 ч', hours: 6 },
  { key: '24h', label: '24 ч', hours: 24 },
  { key: '7d', label: '7 дн', hours: 168 },
];

function periodHours(key: PeriodKey): number {
  return PERIODS.find((option) => option.key === key)?.hours ?? 1;
}

interface Props {
  deviceId: number;
  title: string;
  subtitle?: string;
  badge?: string;
  minLimit?: number | null;
  maxLimit?: number | null;
}

interface Limits {
  min: number | null;
  max: number | null;
}

function toPoints(history: HistoryPoint[]): TemperaturePoint[] {
  return history
    .map((item) => ({
      time: parseTimestamp(item.timestamp),
      temperature: item.temperature,
    }))
    .filter(
      (point) =>
        Number.isFinite(point.time) && Number.isFinite(point.temperature),
    )
    .sort((a, b) => a.time - b.time);
}

/** Merge two time-sorted lists; on equal timestamps the second one wins. */
function mergeSortedPoints(
  base: TemperaturePoint[],
  extra: TemperaturePoint[],
): TemperaturePoint[] {
  if (extra.length === 0) return base;
  if (base.length === 0) return extra;

  // Live readings normally arrive after everything already fetched.
  if (extra[0].time > base[base.length - 1].time) {
    return [...base, ...extra];
  }

  const merged: TemperaturePoint[] = [];
  let i = 0;
  let j = 0;

  while (i < base.length && j < extra.length) {
    if (base[i].time < extra[j].time) {
      merged.push(base[i]);
      i += 1;
    } else if (base[i].time > extra[j].time) {
      merged.push(extra[j]);
      j += 1;
    } else {
      merged.push(extra[j]);
      i += 1;
      j += 1;
    }
  }

  while (i < base.length) {
    merged.push(base[i]);
    i += 1;
  }

  while (j < extra.length) {
    merged.push(extra[j]);
    j += 1;
  }

  return merged;
}

/** Keep only the last `hours` ending at the newest reading. */
function clampToWindow(
  points: TemperaturePoint[],
  hours: number,
): TemperaturePoint[] {
  const last = points.at(-1);
  if (!last) return [];

  const from = last.time - hours * HOUR_SECONDS * 1000;
  const firstVisible = points.findIndex((point) => point.time >= from);

  return firstVisible <= 0 ? points : points.slice(firstVisible);
}

function toUPlotData(points: TemperaturePoint[], limits: Limits): uPlot.AlignedData {
  const count = points.length;
  const times = new Float64Array(count);
  const temperatures = new Float64Array(count);

  let sum = 0;
  points.forEach((point, index) => {
    times[index] = point.time / 1000;
    temperatures[index] = point.temperature;
    sum += point.temperature;
  });

  const mean = count > 0 ? sum / count : null;
  const average: (number | null)[] | Float64Array =
    mean === null
      ? new Array<number | null>(count).fill(null)
      : new Float64Array(count).fill(mean);

  // Only columns for limits that are actually set, so the legend and the
  // y-axis do not get empty "threshold" entries for a chamber without them.
  const columns: (Float64Array | (number | null)[])[] = [
    times,
    temperatures,
    average,
  ];

  if (limits.min != null) columns.push(new Float64Array(count).fill(limits.min));
  if (limits.max != null) columns.push(new Float64Array(count).fill(limits.max));

  return columns as uPlot.AlignedData;
}

function clampZoom(zoom: TimeWindow | null, full: TimeWindow): TimeWindow | null {
  if (!zoom) return null;

  const fullSpan = full.max - full.min;
  const minSpan = Math.max(MIN_ZOOM_SPAN_SECONDS, fullSpan / MAX_ZOOM);
  const span = Math.min(fullSpan, Math.max(minSpan, zoom.max - zoom.min));

  let min = zoom.min;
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

function applyChartData(
  chart: uPlot | null,
  allPoints: TemperaturePoint[],
  hours: number,
  limits: Limits,
  zoom: TimeWindow | null,
): AppliedWindow | null {
  if (!chart) return null;

  const visible = clampToWindow(allPoints, hours);
  chart.setData(toUPlotData(visible, limits));

  const last = visible.at(-1);
  const end = last ? last.time / 1000 : Date.now() / 1000;
  const full = { min: end - hours * HOUR_SECONDS, max: end };
  const clamped = clampZoom(zoom, full);

  chart.setScale('x', clamped ?? full);

  return { full, zoom: clamped };
}

function formatValue(_u: uPlot, value: number | null): string {
  return value == null ? '—' : `${value.toFixed(1)}°C`;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatDay(seconds: number): string {
  const date = new Date(seconds * 1000);
  return `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}`;
}

function formatMoment(seconds: number, withSeconds = false): string {
  const date = new Date(seconds * 1000);
  const base = `${formatDay(seconds)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  return withSeconds ? `${base}:${pad2(date.getSeconds())}` : base;
}

function formatRange(window: TimeWindow): string {
  const span = window.max - window.min;

  // A multi-day window is easier to read as dates; a zoomed-in one needs
  // hours, minutes and, at the deepest zoom, seconds.
  if (span >= 36 * 3600) {
    return `${formatDay(window.min)} — ${formatDay(window.max)}`;
  }

  const withSeconds = span < 600;

  if (formatDay(window.min) === formatDay(window.max)) {
    const end = new Date(window.max * 1000);
    const endTime = `${pad2(end.getHours())}:${pad2(end.getMinutes())}${
      withSeconds ? `:${pad2(end.getSeconds())}` : ''
    }`;
    return `${formatMoment(window.min, withSeconds)} — ${endTime}`;
  }

  return `${formatMoment(window.min, withSeconds)} — ${formatMoment(window.max, withSeconds)}`;
}

function formatZoomLevel(level: number): string {
  return level >= 100 ? String(Math.round(level)) : level.toFixed(1);
}

export default function DeviceChart({
  deviceId,
  title,
  subtitle,
  badge,
  minLimit = null,
  maxLimit = null,
}: Props) {
  const container = useRef<HTMLDivElement | null>(null);
  const chart = useRef<uPlot | null>(null);
  // Points returned by the API for the selected period, before live merges.
  const basePoints = useRef<TemperaturePoint[]>([]);
  // Points currently shown (base + live readings from the store).
  const points = useRef<TemperaturePoint[]>([]);
  const hoursRef = useRef<number>(periodHours('1h'));
  const limitsRef = useRef<Limits>({ min: minLimit, max: maxLimit });
  const fullWindowRef = useRef<TimeWindow | null>(null);
  const zoomWindowRef = useRef<TimeWindow | null>(null);

  const [period, setPeriod] = useState<PeriodKey>('1h');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasData, setHasData] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [fullWindow, setFullWindow] = useState<TimeWindow | null>(null);
  const [visibleWindow, setVisibleWindow] = useState<TimeWindow | null>(null);

  function syncWindows(applied: AppliedWindow | null) {
    if (!applied) return;

    fullWindowRef.current = applied.full;
    zoomWindowRef.current = applied.zoom;
    setFullWindow(applied.full);
    setVisibleWindow(applied.zoom);
    setZoomLevel(
      applied.zoom
        ? (applied.full.max - applied.full.min) /
            (applied.zoom.max - applied.zoom.min)
        : 1,
    );
  }

  function resetZoom() {
    zoomWindowRef.current = null;
    setVisibleWindow(null);
    setZoomLevel(1);

    const full = fullWindowRef.current;
    if (chart.current && full) {
      chart.current.setScale('x', full);
    }
  }

  const hours = periodHours(period);
  const activePeriodLabel =
    PERIODS.find((option) => option.key === period)?.label ?? '';

  // Keep the values read by the store subscription and the fetch effect in
  // sync with the latest props/state without re-subscribing on every change.
  useEffect(() => {
    hoursRef.current = hours;
  }, [hours]);

  useEffect(() => {
    limitsRef.current = { min: minLimit, max: maxLimit };
  }, [minLimit, maxLimit]);

  // Load history for the selected period. The store only keeps one hour, so
  // longer periods must come from the API.
  useEffect(() => {
    let cancelled = false;
    const requestedHours = periodHours(period);
    const storePoints = Array.from(temperatureStore.getHistory(deviceId));

    setLoading(true);
    setError(null);
    zoomWindowRef.current = null;
    setVisibleWindow(null);
    setZoomLevel(1);

    basePoints.current = [];
    // The store already holds the last hour, so the default view can paint
    // right away while the request refreshes it.
    points.current = requestedHours === 1 ? storePoints : [];
    setHasData(points.current.length > 0);
    syncWindows(
      applyChartData(
        chart.current,
        points.current,
        requestedHours,
        limitsRef.current,
        null,
      ),
    );

    getDeviceHistory(deviceId, requestedHours)
      .then((history) => {
        if (cancelled) return;

        const fetched = toPoints(history);
        basePoints.current = fetched;

        // Merge with the store so readings that arrived while the request was
        // in flight are not lost.
        const live = Array.from(temperatureStore.getHistory(deviceId));
        points.current = mergeSortedPoints(fetched, live);
        setHasData(points.current.length > 0);
        syncWindows(
          applyChartData(
            chart.current,
            points.current,
            requestedHours,
            limitsRef.current,
            zoomWindowRef.current,
          ),
        );
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;

        setError('Не удалось загрузить историю за выбранный период');
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [deviceId, period]);

  // Chart lifecycle: recreated when the device or its limits change. Points
  // live in refs so a limits update keeps the loaded history and period.
  useEffect(() => {
    if (!container.current) return;

    const activeLimits: Limits = { min: minLimit, max: maxLimit };

    const series: uPlot.Series[] = [
      { label: 'Время' },
      {
        label: 'Температура',
        stroke: TEMPERATURE_COLOR,
        width: 2,
        value: formatValue,
      },
      {
        label: 'Среднее',
        stroke: AVERAGE_COLOR,
        width: 2,
        dash: [6, 4],
        points: { show: false },
        value: formatValue,
      },
    ];

    if (activeLimits.min != null) {
      series.push({
        label: 'Нижний порог',
        stroke: MIN_LIMIT_COLOR,
        width: 1.5,
        dash: [4, 4],
        points: { show: false },
        value: formatValue,
      });
    }

    if (activeLimits.max != null) {
      series.push({
        label: 'Верхний порог',
        stroke: MAX_LIMIT_COLOR,
        width: 1.5,
        dash: [4, 4],
        points: { show: false },
        value: formatValue,
      });
    }

    const options: uPlot.Options = {
      width: container.current.clientWidth,
      height: CHART_HEIGHT,
      scales: {
        x: { time: true },
        y: { auto: true },
      },
      axes: buildChartAxes('°C'),
      cursor: {
        show: true,
        x: true,
        y: true,
      },
      legend: {
        show: true,
        live: true,
      },
      series,
    };

    const instance = new uPlot(
      options,
      toUPlotData([], activeLimits),
      container.current,
    );
    chart.current = instance;
    syncWindows(
      applyChartData(
        instance,
        points.current,
        hoursRef.current,
        activeLimits,
        zoomWindowRef.current,
      ),
    );

    // Trackpad pinch (Chrome sends wheel with ctrlKey) and Ctrl+wheel zoom
    // the time axis around the cursor; double click resets the zoom.
    const plotElement = container.current;

    function handleWheel(event: WheelEvent) {
      if (!event.ctrlKey && !event.metaKey) return;

      const currentChart = chart.current;
      const full = fullWindowRef.current;
      if (!currentChart || !full) return;

      event.preventDefault();

      const current = zoomWindowRef.current ?? full;
      const fullSpan = full.max - full.min;
      const sensitivity = Math.abs(event.deltaY) < 20 ? 0.015 : 0.002;
      const factor = Math.min(
        2,
        Math.max(0.5, Math.exp(event.deltaY * sensitivity)),
      );
      const minSpan = Math.max(
        MIN_ZOOM_SPAN_SECONDS,
        fullSpan / MAX_ZOOM,
      );
      const newSpan = Math.min(
        fullSpan,
        Math.max(minSpan, (current.max - current.min) * factor),
      );

      const over = plotElement.querySelector('.u-over');
      const rect = (over ?? plotElement).getBoundingClientRect();
      const fraction = Math.min(
        1,
        Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width)),
      );

      const anchor = current.min + fraction * (current.max - current.min);
      let min = anchor - fraction * newSpan;
      let max = min + newSpan;

      if (min < full.min) {
        min = full.min;
        max = min + newSpan;
      }

      if (max > full.max) {
        max = full.max;
        min = max - newSpan;
      }

      // Zooming in never resets the chart: even at the maximum zoom level
      // further pinch events simply keep the closest window.
      if (factor > 1 && newSpan >= fullSpan * 0.999) {
        zoomWindowRef.current = null;
        setVisibleWindow(null);
        setZoomLevel(1);
        currentChart.setScale('x', full);
      } else {
        const window = clampZoom({ min, max }, full) ?? { min, max };
        zoomWindowRef.current = window;
        setVisibleWindow(window);
        setZoomLevel(
          Math.min(MAX_ZOOM, fullSpan / (window.max - window.min)),
        );
        currentChart.setScale('x', window);
      }
    }

    function handleDoubleClick() {
      resetZoom();
    }

    plotElement.addEventListener('wheel', handleWheel, { passive: false });
    plotElement.addEventListener('dblclick', handleDoubleClick);

    const resizeObserver = new ResizeObserver(() => {
      if (container.current && chart.current) {
        chart.current.setSize({
          width: container.current.clientWidth,
          height: CHART_HEIGHT,
        });
      }
    });
    resizeObserver.observe(container.current);

    const unsubscribe = temperatureStore.changed.subscribe((id) => {
      if (id !== deviceId) return;

      const live = Array.from(temperatureStore.getHistory(deviceId));
      const merged = mergeSortedPoints(basePoints.current, live);
      points.current = merged;
      setHasData(merged.length > 0);

      if (chart.current) {
        // If the user is watching the live edge while zoomed, keep following
        // new readings; an older window stays fixed for inspection.
        let zoom = zoomWindowRef.current;
        const previousFull = fullWindowRef.current;
        const newest = merged.at(-1);

        if (zoom && previousFull && newest) {
          const newEnd = newest.time / 1000;
          const span = zoom.max - zoom.min;

          if (previousFull.max - zoom.max <= span * 0.02) {
            const shift = Math.max(0, newEnd - previousFull.max);
            zoom = { min: zoom.min + shift, max: zoom.max + shift };
          }
        }

        syncWindows(
          applyChartData(
            chart.current,
            merged,
            hoursRef.current,
            limitsRef.current,
            zoom,
          ),
        );
      }
    });

    return () => {
      unsubscribe();
      plotElement.removeEventListener('wheel', handleWheel);
      plotElement.removeEventListener('dblclick', handleDoubleClick);
      resizeObserver.disconnect();
      chart.current?.destroy();
      chart.current = null;
    };
  }, [deviceId, minLimit, maxLimit]);

  const showEmpty = !loading && !error && !hasData;
  const zoomed = visibleWindow != null && zoomLevel > 1.01;
  const fullSpanForZoom = fullWindow ? fullWindow.max - fullWindow.min : 0;
  const maxZoomForPeriod =
    fullSpanForZoom > 0
      ? fullSpanForZoom /
        Math.max(MIN_ZOOM_SPAN_SECONDS, fullSpanForZoom / MAX_ZOOM)
      : MAX_ZOOM;
  const atMaxZoom = zoomed && zoomLevel >= maxZoomForPeriod * 0.995;
  const shownWindow = visibleWindow ?? fullWindow;
  const rangeText = shownWindow ? formatRange(shownWindow) : '';

  let trackLeft = 0;
  let trackWidth = 100;

  if (zoomed && visibleWindow && fullWindow) {
    const fullSpan = Math.max(1, fullWindow.max - fullWindow.min);
    trackLeft = Math.min(
      100,
      Math.max(
        0,
        ((visibleWindow.min - fullWindow.min) / fullSpan) * 100,
      ),
    );
    trackWidth = Math.max(
      3,
      Math.min(100 - trackLeft, ((visibleWindow.max - visibleWindow.min) / fullSpan) * 100),
    );
  }

  return (
    <div className="chart-panel device-chart">
      <div className="chart-panel__header device-chart__header">
        <div className="device-chart__heading">
          <h3 className="chart-panel__title">{title}</h3>
          {subtitle && <p className="chart-panel__subtitle">{subtitle}</p>}
        </div>

        <div className="device-chart__controls">
          {badge && <span className="chart-panel__badge">{badge}</span>}

          <div
            className="device-chart__periods"
            role="group"
            aria-label="Период отображения"
          >
            {PERIODS.map((option) => {
              const active = option.key === period;

              return (
                <button
                  key={option.key}
                  type="button"
                  className={`device-chart__period${
                    active ? ' device-chart__period--active' : ''
                  }`}
                  aria-pressed={active}
                  onClick={() => setPeriod(option.key)}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="device-chart__meta">
        <div className="device-chart__status" aria-live="polite">
          {error ? (
            <span className="device-chart__note device-chart__note--error">
              {error}
            </span>
          ) : loading ? (
            <span className="device-chart__note">Загрузка…</span>
          ) : null}
        </div>

        {hasData && shownWindow && (
          <div
            className={`device-chart__zoom${
              zoomed ? ' device-chart__zoom--active' : ''
            }${atMaxZoom ? ' device-chart__zoom--max' : ''}`}
            title="Масштаб: сведите или разведите пальцы на тачпаде (или Ctrl + колесо). Двойной клик — сбросить."
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              focusable="false"
            >
              <circle cx="11" cy="11" r="6" />
              <path d="m20 20-3.5-3.5" />
              <path d="M11 8v6M8 11h6" />
            </svg>

            <span className="device-chart__zoom-level">
              {zoomed
                ? atMaxZoom
                  ? `Макс. ×${formatZoomLevel(maxZoomForPeriod)}`
                  : `×${formatZoomLevel(zoomLevel)}`
                : 'Весь период'}
            </span>

            <span className="device-chart__zoom-range">{rangeText}</span>

            {zoomed && (
              <>
                <span
                  className="device-chart__zoom-track"
                  aria-hidden="true"
                >
                  <span
                    className="device-chart__zoom-track-fill"
                    style={{
                      left: `${trackLeft}%`,
                      width: `${trackWidth}%`,
                    }}
                  />
                </span>

                <button
                  type="button"
                  className="device-chart__zoom-reset"
                  onClick={resetZoom}
                >
                  Сбросить
                </button>
              </>
            )}
          </div>
        )}
      </div>

      <div className="device-chart__plot">
        <div
          className="chart-panel__canvas chart-canvas device-chart__canvas"
          ref={container}
        />

        {showEmpty && (
          <div className="device-chart__empty" role="status">
            <span className="device-chart__empty-icon" aria-hidden="true">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M3 3v18h18" />
                <path d="m7 15 4-4 3 3 5-6" />
                <circle cx="11" cy="11" r="1" fill="currentColor" stroke="none" />
                <circle cx="14" cy="14" r="1" fill="currentColor" stroke="none" />
              </svg>
            </span>
            <p className="device-chart__empty-title">Показаний пока нет</p>
            <p className="device-chart__empty-hint">
              За период {activePeriodLabel} датчик не передавал данные. Возможно,
              он ещё не опрашивался или нет связи с модулем — попробуйте выбрать
              другой период.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
