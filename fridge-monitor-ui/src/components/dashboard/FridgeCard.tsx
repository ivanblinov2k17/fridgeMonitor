import { useEffect, useRef, useState } from 'react';

import type { Device } from '../../types/temperature';

import temperatureStore from '../../store';

import {
  alarmLabel,
  alarmLevel,
  faultLevel,
  isFault,
  statusLabel,
} from '../../utils/sensorStatus';
import { formatTemperature } from '../../utils/temperature';

interface Props {
  device: Device;
  selected: boolean;
  onSelect: (id: number) => void;
  onEdit: (device: Device) => void;
  onRequestDelete?: (device: Device) => void;
}

function formatLimits(device: Device): string {
  const { min_temp: low, max_temp: high } = device;

  if (low == null && high == null) return 'Лимиты не заданы';
  if (low == null) return `≤ ${high}°C`;
  if (high == null) return `≥ ${low}°C`;

  return `${low}…${high}°C`;
}

function statusText(alarm: string | null, fault: boolean, sensorStatus: string): string {
  if (alarm === 'above_limit') return 'Выше порога';
  if (alarm === 'below_limit') return 'Ниже порога';
  if (alarm) return alarmLabel(alarm);
  if (fault) return statusLabel(sensorStatus);

  return 'В норме';
}

export default function FridgeCard({
  device,
  selected,
  onSelect,
  onEdit,
  onRequestDelete,
}: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const actionsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;

    function handlePointerDown(event: MouseEvent) {
      if (
        actionsRef.current &&
        !actionsRef.current.contains(event.target as Node)
      ) {
        setMenuOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setMenuOpen(false);
    }

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const temp = temperatureStore.getCurrentTemperature(device.id);
  const sensorStatus = temperatureStore.getStatus(device.id);
  const fault = isFault(sensorStatus);

  // The backend owns the alarm decision, so the card and the event log
  // can never disagree about whether a chamber is in alarm.
  const alarm = temperatureStore.getAlarm(device.id);
  const status = alarmLevel(alarm);
  // A switched-off or not-yet-ready sensor is not an alarm, but it is not
  // a healthy reading either: keep the badge grey instead of green.
  const badgeStatus = fault && !alarm ? faultLevel(sensorStatus) : status;

  return (
    <div
      className={`fridge-card fridge-card--${status}${
        selected ? ' fridge-card--selected' : ''
      }${menuOpen ? ' fridge-card--menu-open' : ''}`}
    >
      <button
        type="button"
        className="fridge-card__main"
        onClick={() => onSelect(device.id)}
      >
        <div className="fridge-card__top">
          <span className="fridge-card__name">{device.name}</span>
          <span
            className={`fridge-card__status fridge-card__status--${badgeStatus}`}
            aria-hidden="true"
          />
        </div>

        <div className={`fridge-card__temp${fault ? ' fridge-card__temp--fault' : ''}`}>
          {fault ? statusLabel(sensorStatus) : formatTemperature(temp)}
        </div>

        <span className={`fridge-card__badge fridge-card__badge--${badgeStatus}`}>
          {statusText(alarm, fault, sensorStatus)}
        </span>

        <div className="fridge-card__meta">
          <span className="fridge-card__location">{device.location}</span>
          <span className="fridge-card__source">
            {device.unit != null ? `Вход ${device.channel}` : `Адрес ${device.address}`}
          </span>
        </div>

        <div className="fridge-card__footer">
          <span className="fridge-card__limits">{formatLimits(device)}</span>
          <span className="fridge-card__more" aria-hidden="true">
            Подробнее ›
          </span>
        </div>
      </button>

      <div className="fridge-card__actions" ref={actionsRef}>
        <button
          type="button"
          className="fridge-card__menu-btn"
          aria-label={`Действия с датчиком ${device.name}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((open) => !open)}
        >
          <svg
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
            focusable="false"
          >
            <circle cx="5" cy="12" r="1.8" />
            <circle cx="12" cy="12" r="1.8" />
            <circle cx="19" cy="12" r="1.8" />
          </svg>
        </button>

        {menuOpen && (
          <div className="fridge-card__menu" role="menu">
            <button
              type="button"
              role="menuitem"
              className="fridge-card__menu-item"
              onClick={() => {
                setMenuOpen(false);
                onEdit(device);
              }}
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
              Редактировать
            </button>
            {onRequestDelete && (
              <button
                type="button"
                role="menuitem"
                className="fridge-card__menu-item fridge-card__menu-item--danger"
                onClick={() => {
                  setMenuOpen(false);
                  onRequestDelete(device);
                }}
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
                  <path d="M3 6h18" />
                  <path d="M8 6V4h8v2" />
                  <path d="M19 6l-1 14H6L5 6" />
                  <path d="M10 11v6" />
                  <path d="M14 11v6" />
                </svg>
                Удалить
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function AddFridgeCard({ onAdd }: { onAdd: () => void }) {
  return (
    <button type="button" className="fridge-card fridge-card--add" onClick={onAdd}>
      <span className="fridge-card__add-icon" aria-hidden="true">
        +
      </span>
      <span className="fridge-card__add-title">Добавить датчик</span>
      <span className="fridge-card__add-hint">Новый датчик в мок-режиме</span>
    </button>
  );
}
