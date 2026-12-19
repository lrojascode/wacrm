import { minutesOfDay } from '@/lib/automations/engine-time';
import { dayKey } from '@/lib/i18n/time-zone';

export const AWAY_VARIABLES = ['nombre', 'proxima_apertura'] as const;
export type AwayVariable = (typeof AWAY_VARIABLES)[number];
export const AWAY_MESSAGE_MAX = 1000;
const variablePattern = /\{\{\s*([^{}]*?)\s*\}\}/g;

export function unknownVariables(template: string): string[] {
  const names = [...template.matchAll(variablePattern)].map((match) =>
    match[1].toLowerCase()
  );
  return [
    ...new Set(
      names.filter(
        (name) => !AWAY_VARIABLES.some((variable) => variable === name)
      )
    ),
  ];
}
export function greetingName(name: string | null | undefined): string {
  const clean = (name ?? '').trim().slice(0, 60);
  return /\p{L}/u.test(clean) ? clean : '';
}
export function renderAwayMessage(
  template: string,
  values: Record<AwayVariable, string>
): string {
  return template
    .replace(variablePattern, (_match, name: string) => {
      const key = AWAY_VARIABLES.find(
        (variable) => variable === name.toLowerCase()
      );
      return key ? values[key] : '';
    })
    .replace(/[ \t]+([,.;:!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}
export function describeOpening(
  opensAt: Date | null,
  at: Date,
  timeZone: string,
  locale: string
): string {
  const lang = locale.split('-')[0];
  if (!opensAt) return lang === 'es' ? 'pronto' : lang === 'ko' ? '곧' : 'soon';
  const minute = minutesOfDay(opensAt, timeZone);
  const hour = Math.floor(minute / 60);
  const time = `${hour}:${String(minute % 60).padStart(2, '0')}`;
  const calendar = (date: Date) => Date.parse(dayKey(date, timeZone));
  const days = (calendar(opensAt) - calendar(at)) / 86400_000;
  const tag = lang === 'es' || lang === 'ko' ? lang : 'en-US';
  const label =
    days > 1 && days < 7
      ? new Intl.DateTimeFormat(tag, { weekday: 'long', timeZone }).format(
          opensAt
        )
      : new Intl.DateTimeFormat(tag, {
          day: 'numeric',
          month: 'long',
          timeZone,
        }).format(opensAt);
  if (lang === 'es')
    return `${days === 0 ? 'hoy' : days === 1 ? 'mañana' : `el ${label}`} a ${hour === 1 ? 'la' : 'las'} ${time}`;
  if (lang === 'ko')
    return `${days === 0 ? '오늘' : days === 1 ? '내일' : label} ${time}에`;
  if (days === 0 || days === 1)
    return `${days === 0 ? 'today' : 'tomorrow'} at ${time}`;
  return `on ${label} at ${time}`;
}
