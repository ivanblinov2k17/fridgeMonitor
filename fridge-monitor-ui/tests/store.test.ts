import { describe, expect, it, vi } from 'vitest';

import RingBuffer from '../src/store/RingBuffer';
import { TemperatureStore } from '../src/store/TemperatureStore';

describe('RingBuffer', () => {
  it('returns values in insertion order and drops the oldest when full', () => {
    const buffer = new RingBuffer<number>(3);

    buffer.push(1);
    buffer.push(2);
    expect(buffer.values()).toEqual([1, 2]);
    expect(buffer.size).toBe(2);

    buffer.push(3);
    buffer.push(4);
    expect(buffer.values()).toEqual([2, 3, 4]);
    expect(buffer.size).toBe(3);

    buffer.clear();
    expect(buffer.values()).toEqual([]);
    expect(buffer.size).toBe(0);
  });

  it('handles repeated overwrites without losing order', () => {
    const buffer = new RingBuffer<string>(2);

    for (const value of ['a', 'b', 'c', 'd', 'e']) {
      buffer.push(value);
    }

    expect(buffer.values()).toEqual(['d', 'e']);
  });
});

describe('TemperatureStore', () => {
  it('keeps zero as the current temperature', () => {
    const store = new TemperatureStore();

    store.add(1, { time: 1000, temperature: 0 });

    expect(store.getCurrentTemperature(1)).toBe(0);
    expect(store.getHistory(1)).toEqual([{ time: 1000, temperature: 0 }]);
  });

  it('clears the stale current temperature when empty history is loaded', () => {
    const store = new TemperatureStore();
    store.add(1, { time: 1000, temperature: 4 });

    store.loadHistory(1, []);

    expect(store.getHistory(1)).toEqual([]);
    expect(store.getCurrentTemperature(1)).toBeUndefined();
  });

  it('replaces history and uses the newest loaded point as current', () => {
    const store = new TemperatureStore();
    store.add(1, { time: 500, temperature: 10 });

    store.loadHistory(1, [
      { time: 1000, temperature: 0 },
      { time: 2000, temperature: -2 },
    ]);

    expect(store.getHistory(1)).toEqual([
      { time: 1000, temperature: 0 },
      { time: 2000, temperature: -2 },
    ]);
    expect(store.getCurrentTemperature(1)).toBe(-2);
  });

  it('emits for changes and stays quiet when status/alarm are unchanged', () => {
    const store = new TemperatureStore();
    const listener = vi.fn();

    store.changed.subscribe(listener);

    store.setStatus(1, 'ok');
    store.setAlarm(1, null);
    expect(listener).not.toHaveBeenCalled();

    store.setStatus(1, 'open_circuit');
    store.setAlarm(1, 'open_circuit');
    expect(listener).toHaveBeenCalledTimes(2);

    store.setStatus(1, 'open_circuit');
    store.setAlarm(1, 'open_circuit');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('averages fleet history per 5-second bucket', () => {
    const store = new TemperatureStore();
    const old = Date.now() - 60_000;
    const base = Math.floor(old / 5000) * 5000;

    store.add(1, { time: base + 1000, temperature: 2 });
    store.add(2, { time: base + 2000, temperature: 4 });
    store.add(1, { time: base + 6000, temperature: 6 });

    expect(store.getFleetAverageHistory([1, 2])).toEqual([
      { time: base, temperature: 3 },
      { time: base + 5000, temperature: 6 },
    ]);
    expect(store.getFleetAverageHistory([])).toEqual([]);
  });
});
