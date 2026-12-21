// Periodo del informe de pérdidas. Puro: lo usan el navegador y el servidor.

/** Días con formato `AAAA-MM-DD`, los dos incluidos. */
export interface Period {
  from: string;
  to: string;
}

export const MAX_PERIOD_DAYS = 366;
export type PeriodPreset = '7' | '30' | '90' | 'month' | 'last_month';

const DAY = 86_400_000;
const PRESETS: PeriodPreset[] = ['7', '30', '90', 'month', 'last_month'];

export function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY)
    .toISOString()
    .slice(0, 10);
}

export function countDays(period: Period): number {
  return (
    (Date.parse(`${period.to}T00:00:00Z`) -
      Date.parse(`${period.from}T00:00:00Z`)) /
      DAY +
    1
  );
}

export function presetPeriod(preset: PeriodPreset, today: string): Period {
  switch (preset) {
    case '7':
      return { from: addDays(today, -6), to: today };
    case '30':
      return { from: addDays(today, -29), to: today };
    case '90':
      return { from: addDays(today, -89), to: today };
    case 'month':
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case 'last_month': {
      const to = addDays(`${today.slice(0, 7)}-01`, -1);
      return { from: `${to.slice(0, 7)}-01`, to };
    }
  }
}

export function matchPreset(
  period: Period,
  today: string
): PeriodPreset | null {
  for (const preset of PRESETS) {
    const candidate = presetPeriod(preset, today);
    if (candidate.from === period.from && candidate.to === period.to)
      return preset;
  }
  return null;
}

/**
 * Lo mismo que calcula `loss_report` en la base: si cambias una cuenta,
 * cambia la otra.
 */
export function previousPeriod(period: Period): Period {
  const days = countDays(period);
  return { from: addDays(period.from, -days), to: addDays(period.from, -1) };
}

export function readPeriod(
  from: string | null,
  to: string | null,
  today: string
): Period | null {
  if (from === null && to === null) return presetPeriod('30', today);
  if (from === null || to === null) return null;
  if (!isDay(from) || !isDay(to)) return null;
  if (from > to) return null;
  if (countDays({ from, to }) > MAX_PERIOD_DAYS) return null;
  // Un `to` posterior a hoy se acepta: no devuelve nada de más.
  return { from, to };
}
