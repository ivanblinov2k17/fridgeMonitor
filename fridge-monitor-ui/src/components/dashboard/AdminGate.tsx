import { useEffect, useRef, useState } from 'react';

import { verifyAdminPassword } from '../../api/admin';

interface Props {
  onUnlock: (password: string) => void;
  onExit: () => void;
}

export default function AdminGate({ onUnlock, onExit }: Props) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();

    if (!password || busy) return;

    setBusy(true);
    setError(null);

    try {
      const ok = await verifyAdminPassword(password);

      if (ok) {
        onUnlock(password);
      } else {
        setError('Неверный пароль администратора');
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    } catch {
      setError('Нет связи с сервером. Попробуйте ещё раз.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="admin-gate" aria-labelledby="admin-gate-title">
      <div className="admin-gate__card">
        <span className="admin-gate__icon" aria-hidden="true">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="4" y="11" width="16" height="10" rx="2" />
            <path d="M8 11V7a4 4 0 0 1 8 0v4" />
            <circle cx="12" cy="16" r="1.4" fill="currentColor" stroke="none" />
          </svg>
        </span>

        <span className="admin-gate__eyebrow">Закрытая зона</span>
        <h1 className="admin-gate__title" id="admin-gate-title">
          Админ-панель
        </h1>
        <p className="admin-gate__text">
          Введите пароль администратора, чтобы открыть управление датчиками и
          удаление.
        </p>

        <form className="admin-gate__form" onSubmit={submit}>
          <label className="device-form__field">
            <span>Пароль администратора</span>
            <input
              ref={inputRef}
              type="password"
              value={password}
              autoComplete="current-password"
              placeholder="Введите пароль"
              disabled={busy}
              onChange={(event) => {
                setPassword(event.target.value);
                setError(null);
              }}
            />
          </label>

          {error && (
            <p className="device-form__error" role="alert">
              {error}
            </p>
          )}

          <button
            type="submit"
            className="admin-gate__submit"
            disabled={!password || busy}
          >
            {busy ? 'Проверка…' : 'Войти'}
          </button>
        </form>

        <button type="button" className="admin-gate__exit" onClick={onExit}>
          ← Вернуться в обычный режим
        </button>
      </div>
    </section>
  );
}
