export type TempStatus = 'normal' | 'warning' | 'critical' | 'unknown';

export function getTempStatus(temp: number | undefined): TempStatus {
  if (temp === undefined || !Number.isFinite(temp)) return 'unknown';
  if (temp >= 2 && temp <= 6) return 'normal';
  if ((temp >= 1 && temp < 2) || (temp > 6 && temp <= 8)) return 'warning';
  return 'critical';
}

export function formatTemperature(temp: number | undefined): string {
  // 0 °C is a normal freezer reading, so only a missing value is a dash.
  if (temp === undefined || !Number.isFinite(temp)) return '—';
  return `${temp.toFixed(1)}°C`;
}
