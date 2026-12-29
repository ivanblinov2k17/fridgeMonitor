import { useEffect, useState } from 'react';

import temperatureStore from '../../store';

import { formatTemperature } from '../../utils/temperature';

interface Props {
  deviceIds: number[];
}

function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;

  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;

  return many;
}

export default function SummaryStats({ deviceIds }: Props) {
  const [, tick] = useState(0);

  useEffect(() => {
    const unsubscribe = temperatureStore.changed.subscribe(() => {
      tick((n) => n + 1);
    });
    return unsubscribe;
  }, []);

  // Faulty sensors hold a stale number: leave them out, they count as alerts.
  const temps = deviceIds
    .filter((id) => temperatureStore.getStatus(id) === 'ok')
    .map((id) => temperatureStore.getCurrentTemperature(id))
    .filter((t): t is number => t !== undefined);

  const fleetAvg =
    temps.length > 0 ? temps.reduce((a, b) => a + b, 0) / temps.length : undefined;

  const min = temps.length > 0 ? Math.min(...temps) : undefined;
  const max = temps.length > 0 ? Math.max(...temps) : undefined;

  // Counted from the alarms the backend has open, so this agrees with the
  // cards and with the event log instead of using a target of its own.
  const alertCount = deviceIds.filter(
    (id) => temperatureStore.getAlarm(id) !== null,
  ).length;

  const normalCount = deviceIds.length - alertCount;
  const hasAlerts = alertCount > 0;
  const alertWord = plural(alertCount, 'тревога', 'тревоги', 'тревог');

  return (
    <section className="summary-stats">
      <div className="stat-card">
        <span className="stat-card__label">Датчики</span>
        <span className="stat-card__value">{deviceIds.length}</span>
        <span className="stat-card__hint">активных датчиков</span>
      </div>

      <div className="stat-card stat-card--accent">
        <span className="stat-card__label">Средняя температура</span>
        <span className="stat-card__value">{formatTemperature(fleetAvg)}</span>
        <span className="stat-card__hint">среднее сейчас</span>
      </div>

      <div className="stat-card">
        <span className="stat-card__label">Диапазон</span>
        <span className="stat-card__value stat-card__value--small">
          {min !== undefined && max !== undefined
            ? `${min.toFixed(1)} – ${max.toFixed(1)} °C`
            : '—'}
        </span>
        <span className="stat-card__hint">минимум / максимум</span>
      </div>

      <div className={`stat-card${hasAlerts ? ' stat-card--alert' : ''}`}>
        <span className="stat-card__label">Статус</span>
        <span className="stat-card__value stat-card__value--small stat-card__value--split">
          {hasAlerts ? (
            <>
              <span className="stat-card__alert">
                {alertCount} {alertWord}
              </span>
              <span className="stat-card__ok stat-card__sub">{normalCount} в норме</span>
            </>
          ) : (
            <span className="stat-card__ok">Тревог нет</span>
          )}
        </span>
        <span className="stat-card__hint">
          {hasAlerts
            ? 'Есть отклонения от порогов'
            : 'Все датчики в пределах порогов'}
        </span>
      </div>
    </section>
  );
}
