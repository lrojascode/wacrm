import { describe, expect, it } from 'vitest';
import {
  RUN_MAX_MESSAGES,
  RUN_MAX_SPAN_MS,
  customerRun,
  type RunMessage,
} from './customer-run';

const BASE = Date.parse('2026-12-21T10:00:00.000Z');

function msg(
  id: string,
  minutes: number,
  sender: RunMessage['sender_type'] = 'customer',
  text: string | null = `texto ${id}`,
  contentType: RunMessage['content_type'] = 'text'
): RunMessage {
  return {
    id,
    created_at: new Date(BASE + minutes * 60_000).toISOString(),
    sender_type: sender,
    content_type: contentType,
    content_text: text ?? undefined,
  };
}

const ids = (list: RunMessage[]) => list.map((m) => m.id);

describe('customerRun', () => {
  it('expone los límites del plan', () => {
    expect(RUN_MAX_MESSAGES).toBe(5);
    expect(RUN_MAX_SPAN_MS).toBe(24 * 60 * 60 * 1000);
  });

  it('la racha empieza tras la última respuesta de una persona', () => {
    const list = [msg('a', 0), msg('b', 1, 'agent'), msg('c', 2), msg('d', 3)];
    expect(ids(customerRun(list))).toEqual(['c', 'd']);
  });

  it('un mensaje del bot ni corta ni cuenta', () => {
    const list = [
      msg('a', 0),
      msg('b', 1, 'bot', 'Fuera de horario'),
      msg('c', 2),
    ];
    expect(ids(customerRun(list))).toEqual(['a', 'c']);
  });

  it('un audio o una foto sin pie ni cuentan ni cortan', () => {
    const list = [
      msg('a', 0),
      msg('b', 1, 'customer', null, 'audio'),
      msg('c', 2, 'customer', '   ', 'image'),
      msg('d', 3),
    ];
    expect(ids(customerRun(list))).toEqual(['a', 'd']);
  });

  it('un mensaje de llamada no cuenta', () => {
    const list = [
      msg('a', 0),
      msg('b', 1, 'customer', 'Llamada perdida', 'call'),
    ];
    expect(ids(customerRun(list))).toEqual(['a']);
  });

  it('desde un mensaje llega hacia atrás y hacia delante mientras no responda una persona', () => {
    const list = [
      msg('a', 0),
      msg('b', 1, 'agent'),
      msg('c', 2),
      msg('d', 3),
      msg('e', 4),
      msg('f', 5, 'agent'),
      msg('g', 6),
    ];
    expect(ids(customerRun(list, 'd'))).toEqual(['c', 'd', 'e']);
    expect(ids(customerRun(list, 'g'))).toEqual(['g']);
  });

  it('sin ancla toma el último mensaje que cuenta', () => {
    const list = [
      msg('a', 0),
      msg('b', 1),
      msg('c', 2, 'customer', null, 'audio'),
    ];
    expect(ids(customerRun(list))).toEqual(['a', 'b']);
  });

  it('como mucho 5, los más recientes', () => {
    const list = Array.from({ length: 8 }, (_, i) => msg(`m${i}`, i));
    expect(ids(customerRun(list))).toEqual(['m3', 'm4', 'm5', 'm6', 'm7']);
  });

  it('si el elegido quedaría fuera, son él y los 4 siguientes', () => {
    const list = Array.from({ length: 8 }, (_, i) => msg(`m${i}`, i));
    expect(ids(customerRun(list, 'm1'))).toEqual([
      'm1',
      'm2',
      'm3',
      'm4',
      'm5',
    ]);
    expect(ids(customerRun(list, 'm6'))).toEqual([
      'm3',
      'm4',
      'm5',
      'm6',
      'm7',
    ]);
  });

  it('nada de más de 24 h antes del más reciente', () => {
    const list = [msg('a', 0), msg('b', 24 * 60 + 1), msg('c', 24 * 60 + 2)];
    expect(ids(customerRun(list))).toEqual(['b', 'c']);
    const justIn = [msg('a', 0), msg('b', 24 * 60)];
    expect(ids(customerRun(justIn))).toEqual(['a', 'b']);
  });

  it('un mensaje que no es del cliente, o sin texto, da []', () => {
    const list = [
      msg('a', 0),
      msg('b', 1, 'agent'),
      msg('c', 2, 'customer', null, 'audio'),
    ];
    expect(customerRun(list, 'b')).toEqual([]);
    expect(customerRun(list, 'c')).toEqual([]);
    expect(customerRun(list, 'no-existe')).toEqual([]);
  });

  it('sin mensajes da []', () => {
    expect(customerRun([])).toEqual([]);
    expect(customerRun([msg('a', 0, 'agent')])).toEqual([]);
  });

  it('ordena por fecha aunque lleguen desordenados, y no cambia la lista de entrada', () => {
    const list = [msg('c', 2), msg('a', 0), msg('b', 1)];
    const copy = [...list];
    expect(ids(customerRun(list))).toEqual(['a', 'b', 'c']);
    expect(list).toEqual(copy);
  });

  it('a igualdad de fecha ordena por id', () => {
    const list = [msg('b', 0), msg('a', 0)];
    expect(ids(customerRun(list))).toEqual(['a', 'b']);
  });
});
