import { useEffect, useRef, useState } from 'react';

import { deleteDevice } from '../../api/devices';

import type { Device } from '../../types/temperature';

interface Props {
  device: Device;
  onCancel: () => void;
  onDeleted: (deviceId: number) => void;
}

export default function ConfirmDeleteDialog({ device, onCancel, onDeleted }: Props) {
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const onCancelRef = useRef(onCancel);
  const busyRef = useRef(busy);

  useEffect(() => {
    onCancelRef.current = onCancel;
  }, [onCancel]);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement as HTMLElement | null;

    document.body.style.overflow = 'hidden';
    cancelRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !busyRef.current) onCancelRef.current();
    }

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
      previousFocus?.focus?.();
    };
  }, []);

  async function confirm() {
    if (!acknowledged || busy) return;

    setBusy(true);
    setError(null);

    try {
      await deleteDevice(device.id);
      onDeleted(device.id);
    } catch {
      setError('Не удалось удалить датчик. Проверьте соединение с сервером.');
      setBusy(false);
    }
  }

  return (
    <div
      className="device-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-device-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <section className="device-dialog__panel device-dialog__panel--confirm">
        <header className="device-dialog__bar">
          <div className="device-dialog__heading">
            <span className="device-dialog__eyebrow device-dialog__eyebrow--danger">
              Опасное действие
            </span>
            <h2 className="device-dialog__name" id="delete-device-title">
              Удалить датчик «{device.name}»?
            </h2>
          </div>

          <button
            ref={cancelRef}
            type="button"
            className="device-dialog__close"
            onClick={onCancel}
            disabled={busy}
            aria-label="Отмена"
          >
            ×
          </button>
        </header>

        <div className="confirm-dialog__body">
          <p className="confirm-dialog__text">
            Будут удалены сам датчик, вся его история показаний, журнал аварий и
            очередь уведомлений. Восстановить эти данные после удаления нельзя.
          </p>

          <label className="confirm-dialog__check">
            <input
              type="checkbox"
              checked={acknowledged}
              disabled={busy}
              onChange={(event) => setAcknowledged(event.target.checked)}
            />
            <span>
              Понимаю, что история датчика «{device.name}» будет удалена
              безвозвратно
            </span>
          </label>

          {error && (
            <p className="device-form__error" role="alert">
              {error}
            </p>
          )}

          <div className="device-form__actions">
            <button
              type="button"
              className="device-form__cancel"
              onClick={onCancel}
              disabled={busy}
            >
              Отмена
            </button>
            <button
              type="button"
              className="device-form__danger"
              onClick={confirm}
              disabled={!acknowledged || busy}
            >
              {busy ? 'Удаление…' : 'Удалить навсегда'}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
