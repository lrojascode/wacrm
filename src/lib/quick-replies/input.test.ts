import { describe, expect, it } from 'vitest';
import {
  checkFinalState,
  parseQuickReplyCreate,
  parseQuickReplyPatch,
} from './input';

const interactive = {
  kind: 'buttons',
  body: '¿Confirmas?',
  buttons: [{ id: 'yes', title: 'Sí' }],
};

describe('creación de respuestas rápidas', () => {
  it.each([null, [], 'x', 5])('rechaza el cuerpo %j', (body) => {
    expect(parseQuickReplyCreate(body)).toMatchObject({
      ok: false,
      code: 'invalid_json',
    });
  });

  it('mantiene las respuestas sin atajo y usa el atajo como nombre cuando corresponde', () => {
    expect(
      parseQuickReplyCreate({ title: 'Hola', content_text: ' Hola ' })
    ).toMatchObject({
      ok: true,
      row: {
        title: 'Hola',
        shortcut: null,
        kind: 'text',
        content_text: ' Hola ',
      },
    });
    expect(
      parseQuickReplyCreate({
        shortcut: ' /Catálogo Nuevo ',
        content_text: 'x',
      })
    ).toMatchObject({
      ok: true,
      row: { title: 'catalogo-nuevo', shortcut: 'catalogo-nuevo' },
    });
  });

  it.each([
    [{ content_text: 'x' }, 'title_required'],
    [{ title: 'Hola', shortcut: '¡¡', content_text: 'x' }, 'invalid_shortcut'],
    [{ title: 'Hola', shortcut: 5, content_text: 'x' }, 'invalid_shortcut'],
    [{ title: 'a'.repeat(101), content_text: 'x' }, 'title_too_long'],
    [{ title: 'Hola', content_text: 'a'.repeat(4097) }, 'text_too_long'],
    [
      { title: 'Hola', kind: 'interactive', interactive_payload: {} },
      'invalid_interactive',
    ],
  ])('valida el contenido con %s', (body, code) => {
    expect(parseQuickReplyCreate(body)).toMatchObject({ ok: false, code });
  });

  it('acepta 4096 caracteres y permite guardar un mensaje interactivo', () => {
    expect(
      parseQuickReplyCreate({
        title: 'Hola',
        shortcut: '',
        content_text: 'a'.repeat(4096),
      })
    ).toMatchObject({ ok: true, row: { shortcut: null } });
    expect(
      parseQuickReplyCreate({
        title: 'Hola',
        kind: 'interactive',
        interactive_payload: interactive,
      })
    ).toMatchObject({
      ok: true,
      row: { content_text: null, interactive_payload: interactive },
    });
  });
});

describe('edición de respuestas rápidas', () => {
  it.each([
    [{}, {}],
    [{ shortcut: null }, { shortcut: null }],
    [{ shortcut: 'Ñandú' }, { shortcut: 'nandu' }],
    [{ content_text: null }, { content_text: null }],
    [
      { kind: 'text', content_text: 'Hola' },
      { kind: 'text', content_text: 'Hola', interactive_payload: null },
    ],
    [
      { kind: 'interactive', interactive_payload: interactive },
      {
        kind: 'interactive',
        content_text: null,
        interactive_payload: interactive,
      },
    ],
  ])('acepta la edición %j', (body, update) => {
    expect(parseQuickReplyPatch(body)).toEqual({ ok: true, update });
  });

  it.each([
    [{ title: '  ' }, 'title_required'],
    [{ kind: 'audio' }, 'invalid_kind'],
    [{ content_text: 5 }, 'text_required'],
    [{ interactive_payload: {} }, 'invalid_interactive'],
  ])('rechaza la edición %j', (body, code) => {
    expect(parseQuickReplyPatch(body)).toMatchObject({ ok: false, code });
  });
});

it('rechaza variables desconocidas al crear o editar y conserva las plantillas válidas', () => {
  const invalid = { title: 'Hola', content_text: 'Hola {{nombres}}' };
  const rejection = {
    ok: false,
    code: 'unknown_variable',
    variables: ['nombres'],
  };
  expect(parseQuickReplyCreate(invalid)).toMatchObject(rejection);
  expect(parseQuickReplyPatch(invalid)).toMatchObject(rejection);
  expect(parseQuickReplyPatch({ ...invalid, kind: 'text' })).toMatchObject(
    rejection
  );
  const content = 'Hola {{ Nombre | cliente }}';
  expect(
    parseQuickReplyCreate({ ...invalid, content_text: content })
  ).toMatchObject({ row: { content_text: content } });
});

describe('adjuntos', () => {
  const file = {
    path: 'account-a/lista.pdf',
    kind: 'document',
    filename: 'Lista.pdf',
  };

  it('el texto vacío ya no lo decide el análisis, sino el estado final', () => {
    expect(
      parseQuickReplyCreate({ title: 'Hola', content_text: '  ' })
    ).toMatchObject({
      ok: true,
      row: { content_text: '  ' },
    });
    expect(
      parseQuickReplyCreate({ title: 'Hola', attachment: file })
    ).toMatchObject({
      ok: true,
      row: { kind: 'text', content_text: '' },
    });
  });

  it.each([
    [{ kind: 'interactive', text: null, hasAttachment: false }, null],
    [{ kind: 'text', text: '', hasAttachment: false }, 'text_required'],
    [{ kind: 'text', text: '  ', hasAttachment: false }, 'text_required'],
    [{ kind: 'text', text: null, hasAttachment: false }, 'text_required'],
    [{ kind: 'text', text: '', hasAttachment: true }, null],
    [{ kind: 'text', text: 'a'.repeat(1024), hasAttachment: true }, null],
    [
      { kind: 'text', text: 'a'.repeat(1025), hasAttachment: true },
      'caption_too_long',
    ],
    [{ kind: 'text', text: 'a'.repeat(1025), hasAttachment: false }, null],
  ] as const)('checkFinalState, caso %#', (state, code) => {
    const result = checkFinalState(state);
    if (code === null) expect(result).toBeNull();
    else expect(result).toMatchObject({ ok: false, code });
  });

  it('una interactiva no lleva archivo', () => {
    const body = {
      title: 'Menú',
      kind: 'interactive',
      interactive_payload: interactive,
      attachment: file,
    };
    expect(parseQuickReplyCreate(body)).toMatchObject({
      ok: false,
      code: 'invalid_attachment',
    });
    expect(
      parseQuickReplyPatch({
        kind: 'interactive',
        interactive_payload: interactive,
        attachment: file,
      })
    ).toMatchObject({
      ok: false,
      code: 'invalid_attachment',
    });
    expect(
      parseQuickReplyCreate({
        title: 'Menú',
        kind: 'interactive',
        interactive_payload: interactive,
        attachment: null,
      })
    ).toMatchObject({ ok: true });
  });
});
