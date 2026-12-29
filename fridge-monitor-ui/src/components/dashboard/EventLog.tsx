import { useCallback, useEffect, useMemo, useState } from 'react';

import { getEvents } from '../../api/events';
import temperatureStore from '../../store';
import { alarmLabel, alarmLevel } from '../../utils/sensorStatus';

import type { AlarmEvent } from '../../types/temperature';

import './EventLog.css';

type StatusFilter = 'all' | 'open';

interface EventLogProps {
  onSelectDevice?: (deviceId: number) => void;
}

const SKELETON_ROWS = [0, 1, 2, 3, 4];

function formatMoment(iso: string): string {
  const date = new Date(iso);

  if (Number.isNaN(date.getTime())) return '—';

  return date.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDuration(event: AlarmEvent): string {
  const started = new Date(event.started_at).getTime();
  const ended = event.ended_at ? new Date(event.ended_at).getTime() : Date.now();

  if (Number.isNaN(started) || Number.isNaN(ended)) return '—';

  const minutes = Math.max(0, Math.round((ended - started) / 60000));

  if (minutes < 60) return `${minutes} мин`;

  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;

  return rest === 0 ? `${hours} ч` : `${hours} ч ${rest} мин`;
}

function eventRowClass(
  event: AlarmEvent,
  clickable: boolean,
  level: string,
): string {
  return [
    'event-log__row',
    `event-log__row--${level}`,
    event.ended_at ? '' : 'event-log__row--open',
    clickable ? 'event-log__row--clickable' : '',
  ]
    .filter(Boolean)
    .join(' ');
}

function IconBell() {
  return (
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
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}

function IconChevronDown() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function IconChevronRight() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

function IconAlert() {
  return (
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
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

function IconShieldCheck() {
  return (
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
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

function IconFilter() {
  return (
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
      <path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3Z" />
    </svg>
  );
}

function IconRefresh() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M3 12a9 9 0 0 1 15.5-6.36L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-15.5 6.36L3 16" />
      <path d="M3 21v-5h5" />
    </svg>
  );
}

export default function EventLog({ onSelectDevice }: EventLogProps) {
  const [events, setEvents] = useState<AlarmEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [deviceFilter, setDeviceFilter] = useState<number | 'all'>('all');

  const load = useCallback(async () => {
    try {
      setEvents(await getEvents({ limit: 50 }));
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();

    // The store emits on every reading, several times a second across the
    // line. Reload only when the set of open alarms actually changes,
    // otherwise the log would hammer the API for an unchanged answer.
    const signature = () =>
      temperatureStore
        .getDevices()
        .map((id) => `${id}:${temperatureStore.getAlarm(id) ?? ''}`)
        .join('|');

    let previous = signature();

    const unsubscribe = temperatureStore.changed.subscribe(() => {
      const current = signature();

      if (current === previous) return;

      previous = current;
      load();
    });

    // Keeps "for 12 min" on an open alarm from standing still.
    const timer = window.setInterval(load, 60000);

    return () => {
      unsubscribe();
      window.clearInterval(timer);
    };
  }, [load]);

  const openCount = useMemo(
    () => events.filter((event) => !event.ended_at).length,
    [events],
  );

  const criticalCount = useMemo(
    () => events.filter((event) => alarmLevel(event.kind) === 'critical').length,
    [events],
  );

  // One entry per device, even if it has several events in the loaded window.
  const cameras = useMemo(() => {
    const names = new Map<number, string>();

    for (const event of events) {
      if (!names.has(event.device_id)) {
        names.set(event.device_id, event.device_name);
      }
    }

    return [...names.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  }, [events]);

  // A device can drop out of the newest 50 events after a refresh; fall back
  // to "all cameras" so the table never looks empty for no visible reason.
  useEffect(() => {
    if (deviceFilter === 'all') return;

    if (!events.some((event) => event.device_id === deviceFilter)) {
      setDeviceFilter('all');
    }
  }, [events, deviceFilter]);

  const visibleEvents = useMemo(
    () =>
      events.filter(
        (event) =>
          (statusFilter === 'all' || !event.ended_at) &&
          (deviceFilter === 'all' || event.device_id === deviceFilter),
      ),
    [events, statusFilter, deviceFilter],
  );

  const filtersActive = statusFilter !== 'all' || deviceFilter !== 'all';

  const resetFilters = useCallback(() => {
    setStatusFilter('all');
    setDeviceFilter('all');
  }, []);

  const retry = useCallback(() => {
    setLoading(true);
    setError(false);
    load();
  }, [load]);

  const clickable = typeof onSelectDevice === 'function';

  return (
    <section className="chart-panel event-log">
      <div className="chart-panel__header event-log__header">
        <div className="event-log__heading">
          <span
            className={`event-log__icon${
              openCount > 0 ? ' event-log__icon--alert' : ''
            }`}
            aria-hidden="true"
          >
            <IconBell />
          </span>
          <div className="event-log__heading-text">
            <h3 className="chart-panel__title event-log__title">
              Журнал аварий
            </h3>
            <p className="chart-panel__subtitle event-log__subtitle">
              Что случилось, когда началось и сколько длилось
              {clickable && ' · нажмите на строку, чтобы открыть камеру'}
            </p>
          </div>
        </div>

        {!loading && !error && events.length > 0 && (
          <dl
            className="event-log__summary"
            aria-label="Сводка по журналу аварий"
          >
            <div
              className={`event-log__metric${
                openCount > 0 ? ' event-log__metric--alert' : ''
              }`}
            >
              <dt className="event-log__metric-label">
                {openCount > 0 && (
                  <span className="event-log__pulse" aria-hidden="true" />
                )}
                Открытых
              </dt>
              <dd className="event-log__metric-value">{openCount}</dd>
            </div>
            <div
              className={`event-log__metric${
                criticalCount > 0 ? ' event-log__metric--danger' : ''
              }`}
            >
              <dt className="event-log__metric-label">Критических</dt>
              <dd className="event-log__metric-value">{criticalCount}</dd>
            </div>
            <div className="event-log__metric">
              <dt className="event-log__metric-label">Всего</dt>
              <dd className="event-log__metric-value">{events.length}</dd>
            </div>
          </dl>
        )}
      </div>

      {loading && (
        <div
          className="event-log__skeleton"
          role="status"
          aria-live="polite"
        >
          <span className="event-log__sr-only">Загрузка…</span>
          <div
            className="event-log__skeleton-row event-log__skeleton-row--head"
            aria-hidden="true"
          >
            <span className="event-log__skeleton-bar" />
            <span className="event-log__skeleton-bar" />
            <span className="event-log__skeleton-bar" />
            <span className="event-log__skeleton-bar" />
            <span className="event-log__skeleton-bar" />
          </div>
          {SKELETON_ROWS.map((row) => (
            <div
              className="event-log__skeleton-row"
              key={row}
              aria-hidden="true"
            >
              <span className="event-log__skeleton-bar event-log__skeleton-bar--wide" />
              <span className="event-log__skeleton-bar event-log__skeleton-bar--pill" />
              <span className="event-log__skeleton-bar" />
              <span className="event-log__skeleton-bar event-log__skeleton-bar--short" />
              <span className="event-log__skeleton-bar event-log__skeleton-bar--short" />
            </div>
          ))}
        </div>
      )}

      {error && !loading && (
        <div className="event-log__state event-log__state--error" role="alert">
          <span className="event-log__state-icon" aria-hidden="true">
            <IconAlert />
          </span>
          <div className="event-log__state-text">
            <p className="event-log__empty">Не удалось загрузить журнал.</p>
            <p className="event-log__hint">
              Проверьте соединение с сервером и попробуйте ещё раз.
            </p>
          </div>
          <button
            type="button"
            className="event-log__action"
            onClick={retry}
          >
            <IconRefresh />
            Повторить
          </button>
        </div>
      )}

      {!loading && !error && events.length === 0 && (
        <div className="event-log__state event-log__state--empty">
          <span className="event-log__state-icon" aria-hidden="true">
            <IconShieldCheck />
          </span>
          <div className="event-log__state-text">
            <p className="event-log__empty">Аварий пока не было.</p>
            <p className="event-log__hint">
              Когда датчик выйдет за пределы нормы, запись появится здесь.
            </p>
          </div>
        </div>
      )}

      {!loading && !error && events.length > 0 && (
        <>
          <div className="event-log__toolbar">
            <div
              className="event-log__segmented"
              role="group"
              aria-label="Фильтр по состоянию"
            >
              <button
                type="button"
                className="event-log__filter-btn"
                aria-pressed={statusFilter === 'all'}
                onClick={() => setStatusFilter('all')}
              >
                Все
              </button>
              <button
                type="button"
                className="event-log__filter-btn"
                aria-pressed={statusFilter === 'open'}
                onClick={() => setStatusFilter('open')}
              >
                Только открытые
              </button>
            </div>

            <label className="event-log__camera">
              <span className="event-log__camera-label">Камера</span>
              <span className="event-log__select-wrap">
                <select
                  className="event-log__select"
                  aria-label="Фильтр по камере"
                  value={deviceFilter === 'all' ? 'all' : String(deviceFilter)}
                  onChange={(changeEvent) =>
                    setDeviceFilter(
                      changeEvent.target.value === 'all'
                        ? 'all'
                        : Number(changeEvent.target.value),
                    )
                  }
                >
                  <option value="all">Все камеры</option>
                  {cameras.map((camera) => (
                    <option key={camera.id} value={camera.id}>
                      {camera.name}
                    </option>
                  ))}
                </select>
                <span className="event-log__select-chevron" aria-hidden="true">
                  <IconChevronDown />
                </span>
              </span>
            </label>

            <div className="event-log__counts" aria-live="polite">
              <span
                className={`event-log__count event-log__count--open${
                  openCount > 0 ? ' event-log__count--alert' : ''
                }`}
              >
                {openCount > 0 && (
                  <span className="event-log__pulse" aria-hidden="true" />
                )}
                Открытых: <strong>{openCount}</strong>
              </span>
              <span className="event-log__count">
                Показано: <strong>{visibleEvents.length}</strong> из{' '}
                {events.length}
              </span>
            </div>
          </div>

          {visibleEvents.length === 0 && (
            <div className="event-log__state event-log__state--filtered">
              <span className="event-log__state-icon" aria-hidden="true">
                <IconFilter />
              </span>
              <div className="event-log__state-text">
                <p className="event-log__empty">
                  По выбранным фильтрам аварий нет.
                </p>
                <p className="event-log__hint">
                  Измените условия или сбросьте фильтры, чтобы увидеть все
                  записи.
                </p>
              </div>
              {filtersActive && (
                <button
                  type="button"
                  className="event-log__action"
                  onClick={resetFilters}
                >
                  Сбросить фильтры
                </button>
              )}
            </div>
          )}

          {visibleEvents.length > 0 && (
            <div className="event-log__scroll">
              <table className="event-log__table">
                <thead>
                  <tr>
                    <th scope="col">Камера</th>
                    <th scope="col">Что случилось</th>
                    <th scope="col">Начало</th>
                    <th scope="col">Длительность</th>
                    <th scope="col">Пик</th>
                    {clickable && (
                      <th scope="col" className="event-log__chevron-head">
                        <span className="event-log__sr-only">
                          Открыть камеру
                        </span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {visibleEvents.map((event) => {
                    const level = alarmLevel(event.kind);
                    const isOpen = !event.ended_at;

                    return (
                      <tr
                        key={event.id}
                        className={eventRowClass(event, clickable, level)}
                        tabIndex={clickable ? 0 : undefined}
                        role={clickable ? 'button' : undefined}
                        title={clickable ? 'Открыть камеру' : undefined}
                        aria-label={
                          clickable
                            ? `Открыть камеру ${event.device_name}`
                            : undefined
                        }
                        onClick={
                          clickable
                            ? () => onSelectDevice(event.device_id)
                            : undefined
                        }
                        onKeyDown={
                          clickable
                            ? (keyEvent) => {
                                if (
                                  keyEvent.key === 'Enter' ||
                                  keyEvent.key === ' '
                                ) {
                                  keyEvent.preventDefault();
                                  onSelectDevice(event.device_id);
                                }
                              }
                            : undefined
                        }
                      >
                        <td className="event-log__device" data-label="Камера">
                          <span className="event-log__device-wrap">
                            {isOpen && (
                              <span
                                className="event-log__dot"
                                aria-hidden="true"
                              />
                            )}
                            <span className="event-log__device-name">
                              {event.device_name}
                            </span>
                          </span>
                        </td>
                        <td
                          className="event-log__kind-cell"
                          data-label="Что случилось"
                        >
                          <span
                            className={`event-log__kind event-log__kind--${level}`}
                          >
                            <span
                              className="event-log__kind-dot"
                              aria-hidden="true"
                            />
                            {alarmLabel(event.kind)}
                          </span>
                        </td>
                        <td
                          className="event-log__cell event-log__time"
                          data-label="Начало"
                        >
                          {formatMoment(event.started_at)}
                        </td>
                        <td
                          className="event-log__cell event-log__duration"
                          data-label="Длительность"
                        >
                          <span className="event-log__duration-value">
                            {formatDuration(event)}
                          </span>
                          {isOpen && (
                            <span className="event-log__now">
                              <span
                                className="event-log__now-dot"
                                aria-hidden="true"
                              />
                              сейчас
                            </span>
                          )}
                        </td>
                        <td
                          className="event-log__cell event-log__peak"
                          data-label="Пик"
                        >
                          {event.peak == null ? (
                            <span className="event-log__muted">—</span>
                          ) : (
                            `${event.peak.toFixed(1)}°C`
                          )}
                        </td>
                        {clickable && (
                          <td
                            className="event-log__chevron-cell"
                            aria-hidden="true"
                          >
                            <IconChevronRight />
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
