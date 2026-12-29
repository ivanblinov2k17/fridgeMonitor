import { describe, expect, it } from 'vitest';

import { formatTemperature } from '../src/utils/temperature';
import { parseTimestamp } from '../src/utils/timestamp';
import {
  alarmLabel,
  alarmLevel,
  faultLevel,
  isFault,
  statusLabel,
} from '../src/utils/sensorStatus';
import {
  PLAN_CHAMBERS,
  PLAN_CHAMBER_NUMBERS,
  chamberFromName,
  devicesByChamber,
} from '../src/components/plan/planData';

describe('parseTimestamp', () => {
  it('treats backend timestamps without a zone as UTC', () => {
    expect(parseTimestamp('2026-01-01T10:00:00')).toBe(Date.parse('2026-01-01T10:00:00Z'));
    expect(parseTimestamp('2026-01-01 10:00:00')).toBe(Date.parse('2026-01-01T10:00:00Z'));
  });

  it('keeps explicit zones intact', () => {
    expect(parseTimestamp('2026-01-01T10:00:00Z')).toBe(Date.parse('2026-01-01T10:00:00Z'));
    expect(parseTimestamp('2026-01-01T13:00:00+03:00')).toBe(
      Date.parse('2026-01-01T10:00:00Z'),
    );
  });

  it('returns NaN for empty or invalid input', () => {
    expect(Number.isNaN(parseTimestamp(''))).toBe(true);
    expect(Number.isNaN(parseTimestamp('not a date'))).toBe(true);
  });
});

describe('sensorStatus', () => {
  it('separates limit warnings from sensor faults', () => {
    expect(alarmLevel(null)).toBe('normal');
    expect(alarmLevel('above_limit')).toBe('warning');
    expect(alarmLevel('below_limit')).toBe('warning');
    expect(alarmLevel('open_circuit')).toBe('critical');
    expect(alarmLevel('not_ready')).toBe('unknown');
    expect(alarmLevel('disabled')).toBe('unknown');
  });

  it('treats only ok as healthy', () => {
    expect(isFault('ok')).toBe(false);
    expect(isFault('no_link')).toBe(true);
    expect(faultLevel('disabled')).toBe('unknown');
    expect(faultLevel('open_circuit')).toBe('critical');
  });

  it('has readable labels with fallbacks', () => {
    expect(statusLabel('open_circuit')).toBe('Обрыв датчика');
    expect(statusLabel('something_new')).toBe('Авария');
    expect(alarmLabel('above_limit')).toBe('Слишком тепло');
    expect(alarmLabel('something_new')).toBe('Авария');
  });
});

describe('planData', () => {
  it('recognises chamber numbers in sensor names', () => {
    expect(chamberFromName('ХК №3')).toBe(3);
    expect(chamberFromName('ХК3')).toBe(3);
    expect(chamberFromName('камера #19')).toBe(19);
    expect(chamberFromName('Fridge #7')).toBe(7);
    expect(chamberFromName('Sensor 2.1')).toBeNull();
    expect(chamberFromName('ХК №100')).toBeNull();
  });

  it('matches each chamber to its first sensor', () => {
    const devices = [
      { id: 1, name: 'Sensor 2.1' },
      { id: 2, name: 'ХК №3' },
      { id: 3, name: 'ХК №3 резерв' },
      { id: 4, name: 'ХК №25' },
    ];

    const byChamber = devicesByChamber(devices);

    expect(byChamber.get(3)?.id).toBe(2);
    expect(byChamber.get(25)?.id).toBe(4);
    expect(byChamber.size).toBe(2);
  });

  it('has unique chamber ids and numbers on the plan', () => {
    const ids = PLAN_CHAMBERS.map((room) => room.id);
    const numbers = PLAN_CHAMBERS.map((room) => room.chamber);

    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(numbers).size).toBe(numbers.length);
    expect(PLAN_CHAMBER_NUMBERS).toEqual([...numbers].sort((a, b) => a - b));
  });

  it('keeps zero visible in shared formatting used by the plan', () => {
    expect(formatTemperature(0)).toBe('0.0°C');
  });
});
