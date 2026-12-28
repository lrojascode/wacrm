import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMediaUrl, sendTemplateMessage, sendTextMessage } from './meta-api';

const AUTH = { phoneNumberId: 'test-phone', accessToken: 'test-token' };

const fetchMock = vi.fn<typeof fetch>(async () =>
  Response.json({
    messages: [{ id: 'wamid.TEST' }],
    url: 'https://cdn.example.com/file',
  })
);

function requestedUrl(): string {
  return String(fetchMock.mock.calls[0]?.[0]);
}

describe('versión de la API de Meta', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('envía el texto a v25.0', async () => {
    await sendTextMessage({ ...AUTH, to: '1234567890', text: 'hola' });
    expect(requestedUrl()).toBe(
      'https://graph.facebook.com/v25.0/test-phone/messages'
    );
  });

  it('envía la plantilla a v25.0', async () => {
    await sendTemplateMessage({
      ...AUTH,
      to: '1234567890',
      accountId: 'acme',
      templateName: 'saludo',
    });
    expect(requestedUrl()).toBe(
      'https://graph.facebook.com/v25.0/test-phone/messages'
    );
  });

  it('consulta los archivos en v25.0', async () => {
    await getMediaUrl({ mediaId: 'media-1', accessToken: 'test-token' });
    expect(requestedUrl()).toBe('https://graph.facebook.com/v25.0/media-1');
  });

  it('no deja la versión anterior en el código de src', () => {
    const src = join(process.cwd(), 'src');
    const withOldVersion = readdirSync(src, {
      recursive: true,
      encoding: 'utf8',
    })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .filter((file) =>
        readFileSync(join(src, file), 'utf8').includes('v21.0')
      );
    expect(withOldVersion).toEqual([]);
  });
});
