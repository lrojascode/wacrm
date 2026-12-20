import {
  AWAY_MESSAGE_MAX,
  renderAwayMessage,
  unknownVariables,
} from './away-message';
import { parseSchedule } from './schedule';

export function validateBusinessHours(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return { ok: false as const, code: 'invalid_body' };
  const { away_enabled, away_message, schedule } = body as Record<
    string,
    unknown
  >;
  if (typeof away_enabled !== 'boolean')
    return { ok: false as const, code: 'invalid_body' };
  const parsed = parseSchedule(schedule);
  if (!parsed.ok) return { ok: false as const, ...parsed.error };
  if (
    typeof away_message !== 'string' ||
    away_message.length > AWAY_MESSAGE_MAX
  )
    return { ok: false as const, code: 'invalid_message' };
  const names = unknownVariables(away_message);
  if (names.length)
    return { ok: false as const, code: 'unknown_variable', names };
  if (
    away_enabled &&
    !renderAwayMessage(away_message, { nombre: '', proxima_apertura: 'x' })
  )
    return { ok: false as const, code: 'message_required' };
  return {
    ok: true as const,
    value: {
      away_enabled,
      away_message: away_message.trim(),
      schedule: parsed.schedule,
    },
  };
}
