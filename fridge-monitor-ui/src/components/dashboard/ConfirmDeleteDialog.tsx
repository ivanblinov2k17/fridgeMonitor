import { useEffect, useRef, useState } from 'react';
import axios from 'axios';

import { deleteDevice } from '../../api/devices';

import type { Device } from '../../types/temperature';

interface Props {
  device: Device;
  onCancel: () => void;
  onDeleted: (deviceId: number) => void;
  // Supplied by the secret admin page after it has verified the password,
  // so the admin does not have to type it again for every deletion.
  knownPassword?: string;
}

export default function ConfirmDeleteDialog({
  device,
  onCancel,
  onDeleted,
  knownPassword,
}: Props) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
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
    if (knownPassword) {
      confirmRef.current?.focus();
    } else {
      passwordRef.current?.focus();
    }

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

  async function confirm(event: React.FormEvent) {
    event.preventDefault();

    const effectivePassword = knownPassword ?? password;

    if (!effectivePassword || busy) return;

    setBusy(true);
    setError(null);

    try {
      await deleteDevice(device.id, effectivePassword);
      onDeleted(device.id);
    } catch (caught) {
      const detail =
        axios.isAxiosError(caught) && typeof caught.response?.data?.detail === 'string'
          ? caught.response.data.detail
          : null;

      setError(
        detail
          ? detail
          : 'Не удалось удалить датчик. Проверьте соединение с сервером.',
      );
      setBusy(false);
      passwordRef.current?.focus();
      passwordRef.current?.select();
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
              Доступ администратора
            </span>
            <h2 className="device-dialog__name" id="delete-device-title">
              Удалить датчик «{device.name}»?
            </h2>
          </div>

          <button
            type="button"
            className="device-dialog__close"
            onClick={onCancel}
            disabled={busy}
            aria-label="Отмена"
          >
            ×
          </button>
        </header>

        <form className="confirm-dialog__body" onSubmit={confirm}>
          <p className="confirm-dialog__text">
            Будут удалены сам датчик, вся его история показаний, журнал аварий и
            очередь уведомлений. Восстановить эти данные после удаления нельзя.
          </p>

          {!knownPassword && (
            <label className="device-form__field">
              <span>Пароль администратора</span>
              <input
                ref={passwordRef}
                type="password"
                value={password}
                autoComplete="off"
                placeholder="Введите пароль"
                disabled={busy}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setError(null);
                }}
              />
            </label>
          )}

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
              ref={confirmRef}
              type="submit"
              className="device-form__danger"
              disabled={(!knownPassword && !password) || busy}
            >
              {busy ? 'Удаление…' : 'Удалить навсегда'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
