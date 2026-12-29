import { useEffect, useRef, useState } from 'react';

import { updateDevice } from '../../api/devices';
import DeviceChart from '../chart/DeviceChart';
import LimitsPanel from '../dashboard/LimitsPanel';
import temperatureStore from '../../store';
import { alarmLabel, alarmLevel, faultLevel, isFault, statusLabel } from '../../utils/sensorStatus';
import { formatTemperature } from '../../utils/temperature';

import type { Device } from '../../types/temperature';

interface Props {
  device: Device;
  onSaved: (device: Device) => void;
  onClose: () => void;
  onRequestDelete?: (device: Device) => void;
}

export default function ChamberDetail({
  device,
  onSaved,
  onClose,
  onRequestDelete,
}: Props) {
  const [, tick] = useState(0);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(device.name);
  const [location, setLocation] = useState(device.location);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  const editingRef = useRef(editing);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    editingRef.current = editing;
  }, [editing]);

  useEffect(() => {
    setName(device.name);
    setLocation(device.location);
    setEditing(false);
    setEditError(null);
  }, [device.id]);

  useEffect(() => {
    const unsubscribe = temperatureStore.changed.subscribe((id) => {
      if (id === device.id) tick((n) => n + 1);
    });

    return unsubscribe;
  }, [device.id]);

  // The dialog is opened from either tab, so it owns the page while open:
  // Escape and a click on the dimmed area close it, and the background does
  // not scroll underneath.
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement as HTMLElement | null;

    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;

      if (editingRef.current) {
        setEditing(false);
        setEditError(null);
      } else {
        onCloseRef.current();
      }
    }

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
      previousFocus?.focus?.();
    };
  }, []);

  function startEdit() {
    setName(device.name);
    setLocation(device.location);
    setEditError(null);
    setEditing(true);
    window.requestAnimationFrame(() => {
      nameInputRef.current?.focus();
      nameInputRef.current?.select();
    });
  }

  function cancelEdit() {
    setEditing(false);
    setEditError(null);
    setName(device.name);
    setLocation(device.location);
  }

  async function saveInfo(event: React.FormEvent) {
    event.preventDefault();

    const trimmedName = name.trim();

    if (!trimmedName) {
      setEditError('Введите название');
      return;
    }

    setSaving(true);
    setEditError(null);

    try {
      const updated = await updateDevice(device.id, {
        name: trimmedName,
        location: location.trim() || 'Без помещения',
      });
      onSaved(updated);
      setEditing(false);
    } catch {
      setEditError('Не удалось сохранить');
    } finally {
      setSaving(false);
    }
  }

  const temp = temperatureStore.getCurrentTemperature(device.id);
  const sensorStatus = temperatureStore.getStatus(device.id);
  const alarm = temperatureStore.getAlarm(device.id);

  const level = isFault(sensorStatus) && !alarm
    ? faultLevel(sensorStatus)
    : alarmLevel(alarm);

  const statusText = alarm
    ? alarmLabel(alarm)
    : isFault(sensorStatus)
      ? statusLabel(sensorStatus)
      : 'В норме';

  const meta = [
    device.location,
    device.unit != null ? `модуль ${device.unit}, вход ${device.channel}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div
      className="device-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby={editing ? undefined : 'device-dialog-title'}
      aria-label={editing ? 'Редактирование датчика' : undefined}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="device-dialog__panel">
        <header className="device-dialog__bar">
          {editing ? (
            <form className="device-dialog__name-form" onSubmit={saveInfo}>
              <span className="device-dialog__eyebrow">Редактирование датчика</span>

              <div className="device-dialog__name-fields">
                <label className="device-dialog__name-field">
                  <span>Название</span>
                  <input
                    ref={nameInputRef}
                    type="text"
                    value={name}
                    maxLength={100}
                    placeholder="Например, ХК №20"
                    disabled={saving}
                    onChange={(event) => {
                      setName(event.target.value);
                      setEditError(null);
                    }}
                  />
                </label>

                <label className="device-dialog__name-field">
                  <span>Расположение</span>
                  <input
                    type="text"
                    value={location}
                    maxLength={100}
                    placeholder="Например, Цех"
                    disabled={saving}
                    onChange={(event) => setLocation(event.target.value)}
                  />
                </label>
              </div>

              <div className="device-dialog__name-actions">
                <button
                  type="submit"
                  className="device-dialog__name-save"
                  disabled={saving || !name.trim()}
                >
                  {saving ? 'Сохранение…' : 'Сохранить'}
                </button>
                <button
                  type="button"
                  className="device-dialog__name-cancel"
                  onClick={cancelEdit}
                  disabled={saving}
                >
                  Отмена
                </button>
                {editError && (
                  <span className="device-dialog__name-error" role="alert">
                    {editError}
                  </span>
                )}
              </div>
            </form>
          ) : (
            <div className="device-dialog__heading">
              <span className="device-dialog__eyebrow">Холодильная камера</span>
              <div className="device-dialog__title-row">
                <h2 className="device-dialog__name" id="device-dialog-title">
                  {device.name}
                </h2>
                <button
                  type="button"
                  className="device-dialog__edit-btn"
                  onClick={startEdit}
                  aria-label="Редактировать название и расположение"
                  title="Редактировать название и расположение"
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
                    <path d="M12 20h9" />
                    <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
                  </svg>
                </button>
              </div>
              {meta && <p className="device-dialog__where">{meta}</p>}
            </div>
          )}

          <div className="device-dialog__now">
            <span className={`device-dialog__temp device-dialog__temp--${level}`}>
              {isFault(sensorStatus) && !alarm
                ? statusLabel(sensorStatus)
                : formatTemperature(temp)}
            </span>

            <span className={`device-dialog__status device-dialog__status--${level}`}>
              {statusText}
            </span>
          </div>

          <button
            ref={closeRef}
            type="button"
            className="device-dialog__close"
            onClick={onClose}
            aria-label="Закрыть карточку"
          >
            ×
          </button>
        </header>

        <div className="device-dialog__body">
          <DeviceChart
            deviceId={device.id}
            title="Температура"
            subtitle="Показания датчика и среднее значение"
            minLimit={device.min_temp ?? null}
            maxLimit={device.max_temp ?? null}
          />

          <LimitsPanel device={device} onSaved={onSaved} />

          {onRequestDelete && (
            <div className="device-dialog__danger">
              <div>
                <p className="device-dialog__danger-title">Удаление датчика</p>
                <p className="device-dialog__danger-hint">
                  Датчик, его история показаний и журнал аварий будут удалены
                  безвозвратно. Доступно только в режиме администратора.
                </p>
              </div>
              <button
                type="button"
                className="device-dialog__delete"
                onClick={() => onRequestDelete(device)}
              >
                Удалить датчик
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
