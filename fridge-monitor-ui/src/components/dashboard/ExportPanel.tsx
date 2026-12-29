import { useState } from 'react';

import { API_BASE_URL } from '../../config';

import type { Device } from '../../types/temperature';

interface Props {
  devices: Device[];
}

const STEPS = [
  { value: 0, label: 'Каждое измерение' },
  { value: 60, label: 'Среднее за 1 мин' },
  { value: 300, label: 'Среднее за 5 мин' },
  { value: 900, label: 'Среднее за 15 мин' },
  { value: 1800, label: 'Среднее за 30 мин' },
  { value: 3600, label: 'Среднее за 1 ч' },
];

const PRESETS = [
  { label: 'Последние 24 ч', hours: 24 },
  { label: '7 дней', hours: 24 * 7 },
  { label: '30 дней', hours: 24 * 30 },
];

// <input type="datetime-local"> works in local time without a zone.
function toLocalInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');

  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

function rangeEndingNow(hours: number) {
  const end = new Date();
  const start = new Date(end.getTime() - hours * 3600 * 1000);

  return { start: toLocalInput(start), end: toLocalInput(end) };
}

function fileNameFrom(disposition: string | null): string {
  const match = disposition?.match(/filename="([^"]+)"/);
  return match ? match[1] : 'temperatures.csv';
}

export default function ExportPanel({ devices }: Props) {
  const [range, setRange] = useState(() => rangeEndingNow(24));
  const [step, setStep] = useState(300);
  const [deviceId, setDeviceId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    const start = new Date(range.start);
    const end = new Date(range.end);

    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      setError('Укажите обе даты.');
      return;
    }

    if (end <= start) {
      setError('Дата окончания должна быть позже даты начала.');
      return;
    }

    const params = new URLSearchParams({
      start: start.toISOString(),
      end: end.toISOString(),
      step: String(step),
      // Times in the file are written in this browser's zone.
      tz_offset: String(-start.getTimezoneOffset()),
    });

    if (deviceId) params.set('device_id', deviceId);

    setBusy(true);
    setError(null);

    try {
      const response = await fetch(`${API_BASE_URL}/export/temperatures.csv?${params}`);

      if (!response.ok) {
        const body = await response.json().catch(() => null);
        setError(body?.detail ?? `Не удалось выполнить экспорт (${response.status}).`);
        return;
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);

      const link = document.createElement('a');
      link.href = url;
      link.download = fileNameFrom(response.headers.get('Content-Disposition'));
      document.body.appendChild(link);
      link.click();
      link.remove();

      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError('Нет связи с сервером.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="chart-panel export-panel">
      <div className="chart-panel__header">
        <div>
          <h3 className="chart-panel__title">Экспорт</h3>
          <p className="chart-panel__subtitle">
            Таблица температур за период, открывается в Excel
          </p>
        </div>
      </div>

      <div className="export-panel__presets">
        {PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            className="export-panel__preset"
            onClick={() => setRange(rangeEndingNow(preset.hours))}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="export-panel__fields">
        <label className="export-panel__field">
          <span>С</span>
          <input
            type="datetime-local"
            value={range.start}
            onChange={(e) => setRange({ ...range, start: e.target.value })}
          />
        </label>

        <label className="export-panel__field">
          <span>По</span>
          <input
            type="datetime-local"
            value={range.end}
            onChange={(e) => setRange({ ...range, end: e.target.value })}
          />
        </label>

        <label className="export-panel__field">
          <span>Значения</span>
          <select value={step} onChange={(e) => setStep(Number(e.target.value))}>
            {STEPS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>

        <label className="export-panel__field">
          <span>Датчики</span>
          <select value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
            <option value="">Все датчики</option>
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} · {d.location}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          className="export-panel__download"
          onClick={download}
          disabled={busy}
        >
          {busy ? 'Подготовка…' : 'Скачать CSV'}
        </button>
      </div>

      {error && <p className="export-panel__error">{error}</p>}
    </section>
  );
}
