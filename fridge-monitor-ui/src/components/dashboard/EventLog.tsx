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

function eventRowClass(event: AlarmEvent, clickable: boolean): string {
  return [
    'event-log__row',
    event.ended_at ? '' : 'event-log__row--open',
    clickable ? 'event-log__row--clickable' : '',
  ]
    .filter(Boolean)
    .join(' ');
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
        <div>
          <h3 className="chart-panel__title">Журнал аварий</h3>
          <p className="chart-panel__subtitle event-log__subtitle">
            Что случилось, когда началось и сколько длилось
            {clickable && ' · нажмите на строку, чтобы открыть камеру'}
          </p>
        </div>
      </div>

      {loading && (
        <div className="event-log__state" role="status">
          <p className="event-log__empty">Загрузка…</p>
        </div>
      )}

      {error && !loading && (
        <div className="event-log__state event-log__state--error" role="alert">
          <p className="event-log__empty">Не удалось загрузить журнал.</p>
          <button
            type="button"
            className="event-log__action"
            onClick={retry}
          >
            Повторить
          </button>
        </div>
      )}

      {!loading && !error && events.length === 0 && (
        <div className="event-log__state">
          <p className="event-log__empty">Аварий пока не было.</p>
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
            </label>

            <div className="event-log__counts" aria-live="polite">
              <span
                className={`event-log__count event-log__count--open${
                  openCount > 0 ? ' event-log__count--alert' : ''
                }`}
              >
                Открытых: {openCount}
              </span>
              <span className="event-log__count">
                Показано: {visibleEvents.length} из {events.length}
              </span>
            </div>
          </div>

          {visibleEvents.length === 0 && (
            <div className="event-log__state">
              <p className="event-log__empty">
                По выбранным фильтрам аварий нет.
              </p>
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
                  </tr>
                </thead>
                <tbody>
                  {visibleEvents.map((event) => (
                    <tr
                      key={event.id}
                      className={eventRowClass(event, clickable)}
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
                      <td className="event-log__device">
                        {!event.ended_at && (
                          <span
                            className="event-log__dot"
                            aria-hidden="true"
                          />
                        )}
                        {event.device_name}
                      </td>
                      <td>
                        <span
                          className={`event-log__kind event-log__kind--${alarmLevel(event.kind)}`}
                        >
                          {alarmLabel(event.kind)}
                        </span>
                      </td>
                      <td>{formatMoment(event.started_at)}</td>
                      <td>
                        {formatDuration(event)}
                        {!event.ended_at && (
                          <span className="event-log__now"> · сейчас</span>
                        )}
                      </td>
                      <td>
                        {event.peak == null
                          ? '—'
                          : `${event.peak.toFixed(1)}°C`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
