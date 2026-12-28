import { expect, it } from 'vitest';

import { MediaUnavailableError } from '@/lib/storage/media-access';

import { sendFailureKind } from './send-message-common';

it('un archivo que Storage no pudo firmar no llegó a Meta: se puede repetir', () => {
  expect(sendFailureKind(new MediaUnavailableError())).toBe('not_sent');
});

it('un archivo que no existe se clasifica como cualquier fallo de preparación', () => {
  expect(sendFailureKind(new Error('Media file not found'))).toBe('rejected');
});
