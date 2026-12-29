import { useEffect, useState } from 'react';

import { getSettings, setPollInterval } from '../../api/settings';

import type { AppSettings } from '../../api/settings';

function describeInterval(seconds: number): string {
  return seconds === 1 ? 'каждую секунду' : `каждые ${seconds} с`;
}

export default function SettingsPanel() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    getSettings()
      .then((loaded) => {
        if (!cancelled) setSettings(loaded);
      })
      .catch(() => {
        if (!cancelled) setError('Не удалось загрузить настройки.');
      });

    return () => {
      cancelled = true;
    };
  }, []);

  async function change(seconds: number) {
    setSaving(true);
    setError(null);

    try {
      setSettings(await setPollInterval(seconds));
    } catch {
      setError('Не удалось сохранить. Проверьте связь с сервером.');
    } finally {
      setSaving(false);
    }
  }

  const bucketMinutes = settings ? Math.round(settings.rollup_bucket_seconds / 60) : 0;

  return (
    <section className="chart-panel settings-panel">
      <div className="chart-panel__header">
        <div>
          <h3 className="chart-panel__title">Опрос датчиков</h3>
          <p className="chart-panel__subtitle">
            Как часто считываются показания всех датчиков. Изменение вступит в силу
            при следующем опросе.
          </p>
        </div>
      </div>

      {!settings && !error && <p className="settings-panel__hint">Загрузка…</p>}

      {settings && (
        <>
          <div className="settings-panel__choices">
            {settings.poll_interval_choices.map((seconds) => (
              <button
                key={seconds}
                type="button"
                className={`settings-panel__choice${
                  seconds === settings.poll_interval_seconds
                    ? ' settings-panel__choice--active'
                    : ''
                }`}
                disabled={saving}
                onClick={() => change(seconds)}
              >
                {seconds} с
              </button>
            ))}
          </div>

          <p className="settings-panel__hint">
            Сейчас датчики опрашиваются {describeInterval(settings.poll_interval_seconds)}.
            Исходные показания хранятся {settings.raw_retention_days} дн., затем
            сводятся в интервалы по {bucketMinutes} мин с минимальным, средним и
            максимальным значением — они хранятся бессрочно.
          </p>
        </>
      )}

      {error && <p className="settings-panel__error">{error}</p>}
    </section>
  );
}
