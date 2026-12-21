import { findTriggerToken, type TriggerToken } from '@/lib/inbox/trigger-token';

export const SLASH_QUERY_MAX = 32;

export type SlashToken = TriggerToken;

/** La palabra que empieza por `/` y contiene el cursor, o null. */
export const findSlashToken = (value: string, caret: number) =>
  findTriggerToken(value, caret, '/', SLASH_QUERY_MAX);
