import { useEffect, useRef, useState } from 'react';

import { createDevice } from '../../api/devices';

import type { Device } from '../../types/temperature';

interface Props {
  onClose: () => void;
  onCreated: (device: Device) => void;
}

export default function AddDeviceDialog({ onClose, onCreated }: Props) {
  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  const busyRef = useRef(busy);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement as HTMLElement | null;

    document.body.style.overflow = 'hidden';
    nameRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !busyRef.current) onCloseRef.current();
    }

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
      previousFocus?.focus?.();
    };
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();

    const trimmedName = name.trim();

    if (!trimmedName) {
      setError('Введите название датчика');
      return;
    }

    setBusy(true);
    setError(null);

    try {
      const created = await createDevice({
        name: trimmedName,
        location: location.trim() || 'Без помещения',
      });
      onCreated(created);
    } catch {
      setError('Не удалось создать датчик. Проверьте соединение с сервером.');
      setBusy(false);
    }
  }

  return (
    <div
      className="device-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-device-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <section className="device-dialog__panel device-dialog__panel--form">
        <header className="device-dialog__bar">
          <div className="device-dialog__heading">
            <span className="device-dialog__eyebrow">Новый датчик</span>
            <h2 className="device-dialog__name" id="add-device-title">
              Добавить датчик
            </h2>
            <p className="device-dialog__where">
              Датчик появится в списке и начнёт получать показания в мок-режиме.
            </p>
          </div>

          <button
            type="button"
            className="device-dialog__close"
            onClick={onClose}
            disabled={busy}
            aria-label="Закрыть"
          >
            ×
          </button>
        </header>

        <form className="device-form" onSubmit={submit}>
          <label className="device-form__field">
            <span>Название</span>
            <input
              ref={nameRef}
              type="text"
              value={name}
              maxLength={100}
              placeholder="Например, ХК №20"
              disabled={busy}
              onChange={(event) => {
                setName(event.target.value);
                setError(null);
              }}
            />
          </label>

          <label className="device-form__field">
            <span>Расположение</span>
            <input
              type="text"
              value={location}
              maxLength={100}
              placeholder="Например, Цех"
              disabled={busy}
              onChange={(event) => setLocation(event.target.value)}
            />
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
              onClick={onClose}
              disabled={busy}
            >
              Отмена
            </button>
            <button
              type="submit"
              className="device-form__submit"
              disabled={busy || !name.trim()}
            >
              {busy ? 'Создание…' : 'Добавить'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
