import { describe, expect, it } from 'vitest';

import {
  MAX_MESSAGE_CHARS,
  renderLossTranscript,
  type TranscriptMessage,
} from './loss-transcript';

const message = (
  extra: Partial<TranscriptMessage> = {}
): TranscriptMessage => ({
  sender_type: 'customer',
  content_type: 'text',
  content_text: 'hola',
  template_name: null,
  created_at: '2026-12-01T14:03:27.000Z',
  ...extra,
});

describe('renderLossTranscript', () => {
  it('cada línea dice cuándo y quién', () => {
    const { text } = renderLossTranscript([
      message({ sender_type: 'customer' }),
      message({ sender_type: 'agent' }),
      message({ sender_type: 'bot' }),
    ]);
    const lines = text.split('\n');
    expect(lines[0]).toMatch(/^2026-12-01 14:03 Customer: /);
    expect(lines[1]).toMatch(/^2026-12-01 14:03 Seller: /);
    expect(lines[2]).toMatch(/^2026-12-01 14:03 Assistant: /);
  });

  it('un archivo es solo una marca', () => {
    const { text } = renderLossTranscript([
      message({ content_type: 'image', content_text: 'foto.jpg' }),
      message({
        sender_type: 'agent',
        content_type: 'call',
        content_text: 'x',
      }),
    ]);
    const lines = text.split('\n');
    expect(lines[0]).toBe('2026-12-01 14:03 Customer [image]: foto.jpg');
    expect(lines[1]).toBe('2026-12-01 14:03 Seller [call]: ');
  });

  it('un mensaje sin texto usa el nombre de la plantilla', () => {
    const { text } = renderLossTranscript([
      message({ content_text: null, template_name: 'promo_enero' }),
    ]);
    expect(text).toContain('promo_enero');
  });

  it('un mensaje enorme se corta a 2 000 caracteres', () => {
    const { text } = renderLossTranscript([
      message({ content_text: 'a'.repeat(5000) }),
    ]);
    expect(text.split(': ')[1]).toHaveLength(MAX_MESSAGE_CHARS);
  });

  it('los saltos de línea de un mensaje no parten su línea', () => {
    const { text } = renderLossTranscript([
      message({ content_text: 'uno\ndos\r\ntres' }),
    ]);
    expect(text.split('\n')).toHaveLength(1);
  });

  it('un chat largo conserva el principio y el final', () => {
    const messages = Array.from({ length: 600 }, (_, i) =>
      message({
        sender_type: i % 2 ? 'agent' : 'customer',
        content_text: `${String(i).padStart(3, '0')} ` + 'x'.repeat(96),
        created_at: `2026-12-01T10:${String(Math.floor(i / 60)).padStart(2, '0')}:00.000Z`,
      })
    );
    const { text, messages: count } = renderLossTranscript(messages);
    expect(count).toBe(600);
    expect(text.length).toBeLessThanOrEqual(16_100);
    expect(text).toContain('000 ');
    expect(text).toContain('599 ');
    expect(text).toMatch(/\[\.\.\. \d+ messages omitted \.\.\.\]/);
    // Ninguna línea queda partida: todas son una marca de hora o el aviso.
    for (const line of text.split('\n')) {
      expect(line).toMatch(
        /^(2026-12-01 \d\d:\d\d (Customer|Seller): \d{3} x{96}|\[\.\.\. \d+ messages omitted \.\.\.\])$/
      );
    }
  });

  it('el texto del cliente va aparte', () => {
    const { customerText } = renderLossTranscript([
      message({ sender_type: 'customer', content_text: 'está muy caro' }),
      message({ sender_type: 'agent', content_text: 'cuesta 100' }),
      message({ sender_type: 'customer', content_text: 'gracias' }),
    ]);
    expect(customerText).toBe('está muy caro\ngracias');
  });

  it('no viajan ni el contenido interactivo ni la dirección del archivo', () => {
    const conExtras = {
      ...message({ content_type: 'image', content_text: 'foto' }),
      interactive_payload: { id: 'x' },
      media_url: 'https://ejemplo.invalid/foto.jpg',
    } as TranscriptMessage;
    const { text } = renderLossTranscript([conExtras]);
    expect(text).not.toContain('http');
    expect(text).not.toContain('interactive');
  });

  it('sin fecha dice la hora desconocida', () => {
    const { text } = renderLossTranscript([message({ created_at: null })]);
    expect(text.startsWith('unknown time Customer: ')).toBe(true);
  });
});
