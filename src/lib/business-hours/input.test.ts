import { expect, it } from 'vitest';
import { validateBusinessHours } from './input';
import { DEFAULT_SCHEDULE } from './schedule';

it('requiere un aviso que pueda enviarse aunque falte el nombre', () => {
  expect(
    validateBusinessHours({
      away_enabled: true,
      schedule: DEFAULT_SCHEDULE,
      away_message: '{{nombre}}',
    })
  ).toMatchObject({ code: 'message_required' });
  expect(
    validateBusinessHours({
      away_enabled: false,
      schedule: DEFAULT_SCHEDULE,
      away_message: '',
    })
  ).toMatchObject({ ok: true });
});
