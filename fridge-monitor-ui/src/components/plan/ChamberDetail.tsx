import { useEffect, useRef, useState } from 'react';

import DeviceChart from '../chart/DeviceChart';
import DeviceInfoPanel from '../dashboard/DeviceInfoPanel';
import LimitsPanel from '../dashboard/LimitsPanel';
import temperatureStore from '../../store';
import { alarmLabel, alarmLevel, faultLevel, isFault, statusLabel } from '../../utils/sensorStatus';
import { formatTemperature } from '../../utils/temperature';

import type { Device } from '../../types/temperature';

interface Props {
  device: Device;
  onSaved: (device: Device) => void;
  onClose: () => void;
  onRequestDelete: (device: Device) => void;
}

export default function ChamberDetail({
  device,
  onSaved,
  onClose,
  onRequestDelete,
}: Props) {
  const [, tick] = useState(0);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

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
      if (event.key === 'Escape') onCloseRef.current();
    }

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
      previousFocus?.focus?.();
    };
  }, []);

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
      aria-labelledby="device-dialog-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="device-dialog__panel">
        <header className="device-dialog__bar">
          <div className="device-dialog__heading">
            <span className="device-dialog__eyebrow">Холодильная камера</span>
            <h2 className="device-dialog__name" id="device-dialog-title">
              {device.name}
            </h2>
            {meta && <p className="device-dialog__where">{meta}</p>}
          </div>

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

          <DeviceInfoPanel device={device} onSaved={onSaved} />

          <LimitsPanel device={device} onSaved={onSaved} />

          <div className="device-dialog__danger">
            <div>
              <p className="device-dialog__danger-title">Удаление датчика</p>
              <p className="device-dialog__danger-hint">
                Датчик, его история показаний и журнал аварий будут удалены
                безвозвратно.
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
        </div>
      </section>
    </div>
  );
}
