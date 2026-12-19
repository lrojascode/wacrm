import { expect, it } from 'vitest';
import {
  attachmentKindForMime,
  attachmentOf,
  isLibraryPath,
} from './attachment';

it('reconoce solo los tipos que admite el compositor', () => {
  expect(attachmentKindForMime('image/jpeg')).toBe('image');
  expect(attachmentKindForMime('application/pdf')).toBe('document');
  expect(attachmentKindForMime('audio/ogg')).toBeNull();
});

it('acepta archivos de la empresa y conserva la compatibilidad con las respuestas sin adjuntos', () => {
  expect(isLibraryPath('account-a/catalogo.pdf', 'a')).toBe(true);
  expect(isLibraryPath('account-b/catalogo.pdf', 'a')).toBe(false);
  expect(isLibraryPath('account-a/privado/catalogo.pdf', 'a')).toBe(false);
  expect(attachmentOf({ kind: 'text' })).toBeNull();
});
