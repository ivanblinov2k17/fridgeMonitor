import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readonly url: string;
  readyState = FakeWebSocket.CONNECTING;
  closed = false;

  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;

  constructor(url: string) {
    this.url = url;
    instances.push(this);
  }

  send() {}

  close() {
    if (this.closed) return;
    this.closed = true;
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.();
  }

  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }

  fail() {
    this.onerror?.();
  }

  drop() {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.();
  }

  message(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }
}

const instances: FakeWebSocket[] = [];
const originalWebSocket = globalThis.WebSocket;

describe('TemperatureService', () => {
  beforeEach(() => {
    vi.resetModules();
    instances.length = 0;
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.WebSocket = originalWebSocket;
  });

  it('ignores handlers from a socket that stop() or start() replaced', async () => {
    const { default: service } = await import('../src/services/TemperatureService');
    const { default: store } = await import('../src/store');

    service.start();
    expect(instances).toHaveLength(1);
    const first = instances[0];

    service.stop();
    expect(first.closed).toBe(true);
    expect(service.isConnected()).toBe(false);

    service.start();
    expect(instances).toHaveLength(2);
    const second = instances[1];

    // A late event from the closed socket must not affect the new one.
    first.open();
    expect(service.isConnected()).toBe(false);

    second.open();
    expect(service.isConnected()).toBe(true);

    store.setAlarm(77, null);
    first.message({
      device_id: 77,
      temperature: 9,
      status: 'open_circuit',
      alarm: 'open_circuit',
      timestamp: '2026-01-01T10:00:00Z',
    });
    expect(store.getAlarm(77)).toBeNull();
    expect(store.getHistory(77)).toEqual([]);

    second.message({
      device_id: 77,
      temperature: 0,
      status: 'ok',
      alarm: null,
      timestamp: '2026-01-01T10:00:00Z',
    });
    expect(store.getHistory(77)).toHaveLength(1);
    expect(store.getCurrentTemperature(77)).toBe(0);
  });

  it('reconnects once after the active socket closes and survives bad JSON', async () => {
    vi.useFakeTimers();
    const { default: service } = await import('../src/services/TemperatureService');
    const { default: store } = await import('../src/store');

    service.start();
    const first = instances[0];
    first.open();

    // Malformed frames are ignored without closing the connection.
    first.onmessage?.({ data: '{broken' });
    expect(service.isConnected()).toBe(true);

    first.drop();
    expect(service.isConnected()).toBe(false);
    expect(instances).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(2999);
    expect(instances).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(instances).toHaveLength(2);

    // A late close event from the old socket cannot schedule a duplicate.
    first.drop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(instances).toHaveLength(2);

    const second = instances[1];
    second.open();
    second.message({
      device_id: 5,
      temperature: null,
      status: 'no_link',
      alarm: 'no_link',
      timestamp: '2026-01-01T10:00:00Z',
    });
    expect(store.getStatus(5)).toBe('no_link');
    expect(store.getAlarm(5)).toBe('no_link');
    expect(store.getHistory(5)).toEqual([]);

    service.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(instances).toHaveLength(2);
  });
});
