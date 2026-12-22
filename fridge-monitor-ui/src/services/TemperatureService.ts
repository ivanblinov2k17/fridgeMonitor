import temperatureStore from '../store';
import { parseTimestamp } from '../utils/timestamp';
import { WS_URL } from '../config';

import type { TemperatureEvent, TemperaturePoint } from '../types/temperature';

type ConnectionListener = (connected: boolean) => void;

class TemperatureService {
  private socket?: WebSocket;
  private stopped = false;
  private connected = false;
  private listeners = new Set<ConnectionListener>();

  start() {
    this.stopped = false;

    if (!this.socket || this.socket.readyState === WebSocket.CLOSED) {
      this.connect();
    }
  }

  stop() {
    this.stopped = true;
    const socket = this.socket;
    this.socket = undefined;
    socket?.close();
    this.setConnected(false);
  }

  isConnected() {
    return this.connected;
  }

  onConnectionChange(listener: ConnectionListener) {
    this.listeners.add(listener);
    listener(this.connected);
    return () => this.listeners.delete(listener);
  }

  private setConnected(value: boolean) {
    this.connected = value;
    for (const listener of this.listeners) {
      listener(value);
    }
  }

  private connect() {
    if (this.stopped) return;

    const socket = new WebSocket(WS_URL);
    this.socket = socket;

    socket.onopen = () => {
      if (this.socket !== socket) return;
      this.setConnected(true);
    };

    socket.onmessage = (event) => {
      if (this.socket !== socket) return;

      let data: TemperatureEvent;

      try {
        data = JSON.parse(event.data) as TemperatureEvent;
      } catch {
        return;
      }

      temperatureStore.setStatus(data.device_id, data.status ?? 'ok');
      temperatureStore.setAlarm(data.device_id, data.alarm ?? null);

      // A faulty sensor reports no temperature: nothing to plot.
      if (data.temperature === null) return;

      const point: TemperaturePoint = {
        time: parseTimestamp(data.timestamp),
        temperature: data.temperature,
      };

      if (!Number.isFinite(point.time)) return;

      temperatureStore.add(data.device_id, point);
    };

    socket.onerror = () => {
      if (this.socket !== socket) return;
      this.setConnected(false);
    };

    socket.onclose = () => {
      // A socket stopped or replaced by start() must not touch the new one
      // or schedule a second reconnect loop.
      if (this.socket !== socket) return;

      this.socket = undefined;
      this.setConnected(false);

      if (!this.stopped) {
        setTimeout(() => {
          if (!this.stopped && !this.socket) this.connect();
        }, 3000);
      }
    };
  }
}

export default new TemperatureService();
