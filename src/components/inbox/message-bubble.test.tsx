import { fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../messages/es.json';
import type { OutgoingMessage } from '@/lib/inbox/outgoing';
import type { Message } from '@/types';
import { MessageBubble } from './message-bubble';

// El visor dibuja en un lienzo que jsdom no tiene.
vi.mock('next/dynamic', () => ({ default: () => () => null }));

const message = (extra: Partial<OutgoingMessage>) =>
  ({
    id: 'm',
    conversation_id: 'A',
    sender_type: 'agent',
    content_type: 'text',
    content_text: 'hola',
    status: 'sent',
    created_at: '2026-12-16T12:00:00Z',
    ...extra,
  }) as Message;
const actions = { onRetry: vi.fn(), onEdit: vi.fn(), onDiscard: vi.fn() };
const show = (extra: Partial<OutgoingMessage>, props = {}) =>
  render(
    <NextIntlClientProvider locale="es" messages={es} timeZone="America/Lima">
      <MessageBubble message={message(extra)} author="Ana" {...props} />
    </NextIntlClientProvider>
  );

describe('a file that is no longer kept', () => {
  const url = '/api/whatsapp/media/abc';
  const answer = (state: string) => {
    const request = vi.fn(
      async () =>
        new Response(null, {
          status: 410,
          headers: { 'X-Media-State': state },
        })
    );
    vi.stubGlobal('fetch', request);
    return request;
  };
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['image', 'img'],
    ['video', 'video'],
    ['audio', 'audio'],
  ] as const)(
    'a %s asks only once it fails, and says why',
    async (content_type, tag) => {
      const request = answer('released');
      const { container } = show({
        sender_type: 'customer',
        content_type,
        media_url: url,
      });
      expect(request).not.toHaveBeenCalled();

      fireEvent.error(container.querySelector(tag)!);
      expect(
        await screen.findByText('Archivo retirado del CRM para liberar espacio')
      ).toBeVisible();
      expect(request).toHaveBeenCalledWith(url, { method: 'HEAD' });
    }
  );

  it('a document says it was never saved', async () => {
    answer('not_saved');
    show({
      sender_type: 'customer',
      content_type: 'document',
      content_text: 'foto.jpg',
      media_url: url,
    });
    expect(
      await screen.findByText(
        'Este archivo no se guardó y WhatsApp ya lo borró'
      )
    ).toBeVisible();
  });
});

describe('author and delivery without relying on side or colour (A11Y-006)', () => {
  it.each([
    ['sending', 'Enviando'],
    ['sent', 'Enviado'],
    ['delivered', 'Entregado'],
    ['read', 'Leído'],
    ['failed', 'No entregado'],
  ] as const)('%s reads «%s»', (status, label) => {
    show({ status });
    expect(screen.getByText('Ana:', { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: label })).toBeInTheDocument();
  });

  it('its hour is the one of the business, not of this device', () => {
    vi.stubEnv('TZ', 'Asia/Seoul');
    show({});
    expect(screen.getByText('07:00')).toBeVisible();
    vi.unstubAllEnvs();
  });

  it('a failed message says so in text', () => {
    show({ status: 'failed' });
    expect(screen.getByText('No entregado')).toBeVisible();
  });
});

describe('why Meta did not deliver it', () => {
  it('in our words for the frequent codes', () => {
    show({
      status: 'failed',
      error_code: 131047,
      error_title: 'Re-engagement message',
    });
    expect(screen.getByText(/pasaron más de 24 horas/)).toBeVisible();
    expect(screen.queryByText(/Re-engagement/)).toBeNull();
  });
  it('quoting it for the rest', () => {
    show({
      status: 'failed',
      error_code: 131053,
      error_title: 'Media upload error',
      error_details: 'Too big',
    });
    expect(
      screen.getByText(/WhatsApp respondió: Media upload error: Too big/)
    ).toBeVisible();
  });
});

describe('what can be done with a message that did not go out (UX-001)', () => {
  it('try again, edit or discard', () => {
    show({ id: 'temp-1', status: 'failed', failure: 'offline' }, actions);
    expect(screen.getByText(/no había conexión/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Descartar' }));
    for (const action of Object.values(actions))
      expect(action).toHaveBeenCalledOnce();
  });

  it('one that may have been delivered is not called failed, nor sent again with one tap', () => {
    show({ id: 'temp-1', status: 'failed', failure: 'unconfirmed' }, actions);
    expect(screen.getByText(/Sin confirmar\. Comprueba/)).toBeVisible();
    expect(screen.queryByText('No entregado')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Editar' })).toBeVisible();
  });
});

describe('un documento con un texto largo', () => {
  const caption =
    'aqui le envio,como le comente mi intención es desarrollar una marca con ustedes,por eso le adjunto las etiquetas';

  it('lo parte en líneas para no ensanchar la burbuja', () => {
    show({
      content_type: 'document',
      content_text: caption,
      media_url: 'https://example.com/etiquetas.pdf',
    });
    const label = screen.getByText(caption);
    // Una línea que no se corta fija el ancho mínimo de la burbuja y la saca
    // del tope del 75 %; el texto tiene que poder cortarse en cualquier punto.
    expect(label).not.toHaveClass('truncate');
    expect(label).not.toHaveClass('whitespace-nowrap');
    expect(label).toHaveClass('wrap-anywhere');
  });
});

describe('una imagen o un vídeo con texto', () => {
  const caption =
    'Cotización 0042. Aquí va el detalle de lo que hablamos, con el total y la vigencia';

  it('el texto de una imagen no ensancha la burbuja', () => {
    show({
      content_type: 'image',
      content_text: caption,
      media_url: 'https://example.com/cotizacion.png',
    });
    const text = screen.getByText(caption);
    const box = text.parentElement as HTMLElement;
    expect(box).toHaveClass('w-fit', 'max-w-60', 'flex', 'flex-col');
    expect(text).toHaveClass('w-full');
  });

  it('una imagen estrecha queda centrada', () => {
    show({
      content_type: 'image',
      content_text: caption,
      media_url: 'https://example.com/cotizacion.png',
    });
    const image = screen.getByRole('img', { name: caption });
    expect(image.closest('.self-center')).not.toBeNull();
  });

  it('el texto de un vídeo no ensancha la burbuja y el vídeo queda centrado', () => {
    show({
      content_type: 'video',
      content_text: caption,
      media_url: 'https://example.com/video.mp4',
    });
    const text = screen.getByText(caption);
    expect(text.parentElement).toHaveClass('w-fit', 'max-w-60', 'flex-col');
    expect(text).toHaveClass('w-full');
    const video = document.querySelector('video') as HTMLElement;
    expect(video).toHaveClass('self-center');
  });
});

describe('las direcciones se pueden pulsar', () => {
  const url = 'https://example.com/catalogo';

  it.each([
    ['en un texto', { content_type: 'text' }],
    [
      'en el pie de una imagen',
      { content_type: 'image', media_url: 'https://example.com/foto.png' },
    ],
    ['en una plantilla', { content_type: 'template' }],
    ['en un mensaje de la IA', { sender_type: 'bot', ai_generated: true }],
  ] as const)('%s', (_name, extra) => {
    show({ ...extra, content_text: `Mira ${url}` });
    const link = screen.getByRole('link', { name: url });
    expect(link).toHaveAttribute('href', url);
    expect(link).toHaveAttribute('tabindex', '-1');
  });

  it('en el cuerpo de un interactivo', () => {
    show({
      content_type: 'interactive',
      interactive_payload: {
        kind: 'buttons',
        body: `Mira ${url}`,
        buttons: [{ id: 'si', title: 'Sí' }],
      },
    });
    const link = screen.getByRole('link', { name: url });
    expect(link).toHaveAttribute('tabindex', '-1');
    expect(link.closest('button, a a')).toBeNull();
  });
});

describe('a file of the team', () => {
  const BASE = 'https://files.test';
  const stored = (file: string) =>
    `${BASE}/storage/v1/object/public/chat-media/account-a/${file}`;
  const served = (file: string) => `/api/media/chat-media/account-a/${file}`;
  beforeEach(() => vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', BASE));
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['image', 'img', '1.png'],
    ['video', 'video', '1.mp4'],
    ['audio', 'audio', '1.ogg'],
  ] as const)(
    'a %s is asked for with the session',
    (content_type, tag, file) => {
      const { container } = show({ content_type, media_url: stored(file) });
      expect(container.querySelector(tag)).toHaveAttribute('src', served(file));
    }
  );

  it('a link from elsewhere is left as it is', () => {
    const media_url = 'https://example.com/1.png';
    const { container } = show({ content_type: 'image', media_url });
    expect(container.querySelector('img')).toHaveAttribute('src', media_url);
  });

  it('a PDF opens in the viewer and downloads with its name', async () => {
    show({
      content_type: 'document',
      content_text: 'cotización.pdf',
      media_url: stored('1.pdf'),
    });
    fireEvent.click(
      screen.getByRole('button', { name: /cotización\.pdf.*visor/i })
    );
    expect(
      await screen.findByRole('link', { name: 'Descargar' })
    ).toHaveAttribute(
      'href',
      `${served('1.pdf')}?download=${encodeURIComponent('cotización.pdf')}`
    );
  });

  it('a zoomed image downloads instead of opening', async () => {
    const { container } = show({
      content_type: 'image',
      media_url: stored('1.png'),
    });
    fireEvent.load(container.querySelector('img')!);
    fireEvent.click(container.querySelector('img')!);
    expect(
      await screen.findByRole('link', { name: 'Descargar' })
    ).toHaveAttribute('href', `${served('1.png')}?download=1.png`);
  });
});
