import { useEffect, useState } from 'react';

import { updateDevice } from '../../api/devices';

import type { Device } from '../../types/temperature';

interface Props {
  device: Device;
  onSaved: (device: Device) => void;
}

export default function DeviceInfoPanel({ device, onSaved }: Props) {
  const [name, setName] = useState(device.name);
  const [location, setLocation] = useState(device.location);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setName(device.name);
    setLocation(device.location);
    setError(null);
    setSaved(false);
  }, [device.id, device.name, device.location]);

  async function save(event: React.FormEvent) {
    event.preventDefault();

    const trimmedName = name.trim();
    const trimmedLocation = location.trim();

    if (!trimmedName) {
      setError('Название не может быть пустым');
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const updated = await updateDevice(device.id, {
        name: trimmedName,
        location: trimmedLocation || 'Без помещения',
      });
      onSaved(updated);
      setSaved(true);
    } catch {
      setError('Не удалось сохранить. Сервер недоступен?');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="chart-panel limits-panel device-info" onSubmit={save}>
      <div className="chart-panel__header">
        <div>
          <h3 className="chart-panel__title">Название и расположение</h3>
          <p className="chart-panel__subtitle">
            Так датчик подписан в журнале аварий, сводке и экспорте.
          </p>
        </div>
      </div>

      <div className="limits-panel__row">
        <label className="limits-panel__field device-info__field">
          <span>Название</span>
          <input
            type="text"
            value={name}
            maxLength={100}
            disabled={saving}
            onChange={(event) => {
              setName(event.target.value);
              setSaved(false);
            }}
          />
        </label>

        <label className="limits-panel__field device-info__field">
          <span>Расположение</span>
          <input
            type="text"
            value={location}
            maxLength={100}
            disabled={saving}
            onChange={(event) => {
              setLocation(event.target.value);
              setSaved(false);
            }}
          />
        </label>

        <button type="submit" className="limits-panel__save" disabled={saving}>
          {saving ? 'Сохранение…' : 'Сохранить'}
        </button>
      </div>

      {error && <p className="limits-panel__error">{error}</p>}
      {saved && !error && <p className="limits-panel__saved">Сохранено</p>}
    </form>
  );
}
