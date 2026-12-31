import { expect, it } from 'vitest';
import { readBearerToken } from './bearer';

const request = (authorization?: string) =>
  new Request('http://localhost', {
    headers: authorization ? { authorization } : {},
  });

it.each(['Bearer', 'bearer', 'BEARER'])(
  'acepta %s con forma de JWT',
  (scheme) => {
    expect(readBearerToken(request(`${scheme} a-b.C_9.d-e`))).toBe(
      'a-b.C_9.d-e'
    );
  }
);

it.each([
  ['ausente', undefined],
  ['clave de la API pública', 'Bearer wacrm_live_sintetica'],
  ['clave pública de Supabase', 'Bearer sb_publishable_sintetica'],
  ['otro esquema', 'Basic aaa.bbb.ccc'],
  ['parte vacía', 'Bearer aaa..ccc'],
  ['parte extra', 'Bearer aaa.bbb.ccc.ddd'],
  ['alfabeto incorrecto', 'Bearer aaa.b+b.ccc='],
  ['varias credenciales', 'Bearer aaa.bbb.ccc, Bearer ddd.eee.fff'],
  ['demasiado largo', `Bearer ${'a'.repeat(8192)}.b.c`],
])('rechaza la cabecera %s', (_name, value) => {
  expect(readBearerToken(request(value))).toBeNull();
});
