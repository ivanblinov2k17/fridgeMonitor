import { useEffect, useMemo, useRef, useState } from 'react';

import { verifyAdminPassword } from './api/admin';
import { getDevices } from './api/devices';
import AverageChart from './components/chart/AverageChart';
import AddDeviceDialog from './components/dashboard/AddDeviceDialog';
import AdminGate from './components/dashboard/AdminGate';
import ChamberTable from './components/dashboard/ChamberTable';
import ConfirmDeleteDialog from './components/dashboard/ConfirmDeleteDialog';
import EventLog from './components/dashboard/EventLog';
import ExportPanel from './components/dashboard/ExportPanel';
import FridgeCard, { AddFridgeCard } from './components/dashboard/FridgeCard';
import Header from './components/dashboard/Header';
import SettingsPanel from './components/dashboard/SettingsPanel';
import ChamberDetail from './components/plan/ChamberDetail';
import FloorPlan from './components/plan/FloorPlan';
import SummaryStats from './components/dashboard/SummaryStats';
import { loadAllDeviceHistory } from './services/historyLoader';
import TemperatureService from './services/TemperatureService';
import temperatureStore from './store';

import type { Device } from './types/temperature';

import './App.css';

const ADMIN_HASH = '#admin';
const ADMIN_STORAGE_KEY = 'fridge-admin-password';

function applyStatuses(deviceList: Device[]) {
  for (const device of deviceList) {
    temperatureStore.setStatus(device.id, device.status ?? 'ok');
    temperatureStore.setAlarm(device.id, device.alarm ?? null);
  }
}

export default function App() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [tab, setTab] = useState<'plan' | 'reports'>('plan');
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Device | null>(null);
  const [adminRoute, setAdminRoute] = useState(
    () => window.location.hash === ADMIN_HASH,
  );
  const [adminPassword, setAdminPassword] = useState<string | null>(() =>
    window.location.hash === ADMIN_HASH
      ? window.sessionStorage.getItem(ADMIN_STORAGE_KEY)
      : null,
  );
  const [adminVerified, setAdminVerified] = useState(false);
  const [adminChecking, setAdminChecking] = useState(
    () =>
      window.location.hash === ADMIN_HASH &&
      Boolean(window.sessionStorage.getItem(ADMIN_STORAGE_KEY)),
  );
  const isAdmin = adminRoute && adminVerified;
  const [, tick] = useState(0);
  const devicesRef = useRef<Device[]>([]);
  const hadConnectionRef = useRef(false);
  const refreshingRef = useRef(false);

  useEffect(() => {
    devicesRef.current = devices;
  }, [devices]);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        const deviceList = await getDevices();
        if (cancelled) return;

        // Ref first: status updates emit, and the store listener treats ids
        // missing from the ref as unknown devices.
        devicesRef.current = deviceList;
        applyStatuses(deviceList);
        setDevices(deviceList);

        await loadAllDeviceHistory(deviceList, 1);
      } catch {
        // Бэкенд мог ещё подниматься: пустую схему дозаполнит
        // refreshDevices по первому же показанию из websocket.
      } finally {
        if (!cancelled) setLoading(false);
      }

      TemperatureService.start();
    }

    init();

    const unsubConnection = TemperatureService.onConnectionChange(async (isConnected) => {
      setConnected(isConnected);

      if (isConnected && hadConnectionRef.current && devicesRef.current.length > 0) {
        await loadAllDeviceHistory(devicesRef.current, 1);
      }

      if (isConnected) {
        hadConnectionRef.current = true;
      }
    });

    // The backend creates devices as it finds sensors on the line, so a
    // reading for an id not in the list means the list is out of date.
    async function refreshDevices() {
      if (refreshingRef.current) return;
      refreshingRef.current = true;

      try {
        const deviceList = await getDevices();
        if (cancelled) return;

        const known = new Set(devicesRef.current.map((d) => d.id));
        const added = deviceList.filter((d) => !known.has(d.id));

        devicesRef.current = deviceList;
        applyStatuses(deviceList);
        setDevices(deviceList);

        await loadAllDeviceHistory(added, 1);
      } catch {
        // Next unknown reading will try again.
      } finally {
        refreshingRef.current = false;
      }
    }

    const unsubStore = temperatureStore.changed.subscribe((deviceId) => {
      if (!devicesRef.current.some((d) => d.id === deviceId)) {
        refreshDevices();
      }
      tick((n) => n + 1);
    });

    return () => {
      cancelled = true;
      unsubConnection();
      unsubStore();
      TemperatureService.stop();
    };
  }, []);

  useEffect(() => {
    function handleHashChange() {
      const onAdmin = window.location.hash === ADMIN_HASH;
      setAdminRoute(onAdmin);

      if (!onAdmin) {
        setAdminVerified(false);
        setAdminChecking(false);
        setAdminPassword(null);
        return;
      }

      const stored = window.sessionStorage.getItem(ADMIN_STORAGE_KEY);
      setAdminPassword(stored);
      setAdminVerified(false);
      setAdminChecking(Boolean(stored));
    }

    window.addEventListener('hashchange', handleHashChange);

    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  // Re-check a password kept in sessionStorage when the secret page is
  // reopened in the same browser tab.
  useEffect(() => {
    if (!adminRoute) return;

    const stored = window.sessionStorage.getItem(ADMIN_STORAGE_KEY);

    if (!stored) {
      setAdminChecking(false);
      return;
    }

    let cancelled = false;
    setAdminChecking(true);

    verifyAdminPassword(stored)
      .then((ok) => {
        if (cancelled) return;

        if (ok) {
          setAdminPassword(stored);
          setAdminVerified(true);
        } else {
          window.sessionStorage.removeItem(ADMIN_STORAGE_KEY);
          setAdminPassword(null);
          setAdminVerified(false);
        }
      })
      .catch(() => {
        if (!cancelled) setAdminVerified(false);
      })
      .finally(() => {
        if (!cancelled) setAdminChecking(false);
      });

    return () => {
      cancelled = true;
    };
  }, [adminRoute]);

  const selectedDevice = devices.find((d) => d.id === selectedId);
  const deviceIds = useMemo(() => devices.map((d) => d.id), [devices]);

  // Delete controls are hidden from the regular dashboard. An administrator
  // opens the password-protected dialog from an open device card, or unlocks
  // the secret #admin page where the controls are visible.
  useEffect(() => {
    function handleAdminShortcut(event: KeyboardEvent) {
      if (
        !event.ctrlKey ||
        !event.shiftKey ||
        !event.altKey ||
        event.code !== 'KeyD'
      ) {
        return;
      }

      if (isAdmin || !selectedDevice) return;

      event.preventDefault();
      setSelectedId(null);
      setDeleteTarget(selectedDevice);
    }

    window.addEventListener('keydown', handleAdminShortcut);

    return () => window.removeEventListener('keydown', handleAdminShortcut);
  }, [selectedDevice, isAdmin]);

  function unlockAdmin(password: string) {
    window.sessionStorage.setItem(ADMIN_STORAGE_KEY, password);
    setAdminPassword(password);
    setAdminVerified(true);
    setAdminChecking(false);
  }

  function logoutAdmin() {
    window.sessionStorage.removeItem(ADMIN_STORAGE_KEY);
    setAdminPassword(null);
    setAdminVerified(false);
  }

  function requestDelete(device: Device) {
    setSelectedId(null);
    setDeleteTarget(device);
  }

  // Saving limits returns the device as it now stands, including whether
  // the change opened or cleared an alarm.
  function applyDeviceUpdate(updated: Device) {
    setDevices((current) =>
      current.map((device) => (device.id === updated.id ? updated : device)),
    );

    devicesRef.current = devicesRef.current.map((device) =>
      device.id === updated.id ? updated : device,
    );

    temperatureStore.setAlarm(updated.id, updated.alarm ?? null);
  }

  function handleCreated(created: Device) {
    devicesRef.current = [...devicesRef.current, created];
    setDevices((current) => [...current, created]);
    temperatureStore.setStatus(created.id, created.status ?? 'ok');
    temperatureStore.setAlarm(created.id, created.alarm ?? null);
    setAdding(false);
  }

  function handleDeleted(deletedId: number) {
    setDevices((current) => current.filter((device) => device.id !== deletedId));
    devicesRef.current = devicesRef.current.filter(
      (device) => device.id !== deletedId,
    );
    setDeleteTarget(null);
    setSelectedId((current) => (current === deletedId ? null : current));
  }

  return (
    <div className="dashboard">
      {adminRoute && !adminVerified ? (
        adminChecking ? (
          <div className="dashboard-loading">Проверка доступа…</div>
        ) : (
          <AdminGate
            onUnlock={unlockAdmin}
            onExit={() => {
              window.location.hash = '';
            }}
          />
        )
      ) : (
        <>
          {isAdmin && (
            <div className="admin-bar">
              <span className="admin-bar__badge">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="4" y="11" width="16" height="10" rx="2" />
                  <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                </svg>
                Режим администратора
              </span>
              <span className="admin-bar__hint">
                Доступны редактирование и удаление датчиков
              </span>
              <button
                type="button"
                className="admin-bar__logout"
                onClick={logoutAdmin}
              >
                Выйти из админки
              </button>
            </div>
          )}

          <Header connected={connected} />

          {loading ? (
        <div className="dashboard-loading">Загрузка…</div>
      ) : (
        <>
          <nav className="tabs">
            <button
              type="button"
              className={`tabs__tab${tab === 'plan' ? ' tabs__tab--active' : ''}`}
              onClick={() => setTab('plan')}
            >
              Схема
            </button>
            <button
              type="button"
              className={`tabs__tab${tab === 'reports' ? ' tabs__tab--active' : ''}`}
              onClick={() => setTab('reports')}
            >
              Отчёты и настройки
            </button>
          </nav>

          {tab === 'plan' ? (
            <>
              <SummaryStats deviceIds={deviceIds} />

              <section className="dashboard-section plan-layout">
                <ChamberTable devices={devices} onSelect={setSelectedId} />
                <FloorPlan
                  devices={devices}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                />
              </section>

            </>
          ) : (
            <section className="dashboard-section dashboard-charts">
              <div className="fridge-grid">
                {devices.map((device) => (
                  <FridgeCard
                    key={device.id}
                    device={device}
                    selected={device.id === selectedId}
                    onSelect={setSelectedId}
                    onEdit={(item) => setSelectedId(item.id)}
                    onRequestDelete={isAdmin ? requestDelete : undefined}
                  />
                ))}
                <AddFridgeCard onAdd={() => setAdding(true)} />
              </div>

              <AverageChart deviceIds={deviceIds} />
              <ExportPanel devices={devices} />
              <SettingsPanel />
              <EventLog onSelectDevice={setSelectedId} />
            </section>
          )}

          {selectedDevice && (
            <ChamberDetail
              device={selectedDevice}
              onSaved={applyDeviceUpdate}
              onClose={() => setSelectedId(null)}
              onRequestDelete={isAdmin ? requestDelete : undefined}
            />
          )}

          {adding && (
            <AddDeviceDialog
              onClose={() => setAdding(false)}
              onCreated={handleCreated}
            />
          )}

          {deleteTarget && (
            <ConfirmDeleteDialog
              device={deleteTarget}
              onCancel={() => setDeleteTarget(null)}
              onDeleted={handleDeleted}
              knownPassword={isAdmin ? adminPassword ?? undefined : undefined}
            />
          )}
        </>
          )}
        </>
      )}
    </div>
  );
}
