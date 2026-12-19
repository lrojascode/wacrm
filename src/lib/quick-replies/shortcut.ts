export const SHORTCUT_MAX = 32;
export const SHORTCUT_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/** Minúsculas y sin tildes, en cualquier alfabeto: «Catálogo» → «catalogo». */
export function foldForSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();
}

/**
 * Para el campo del formulario, tecla a tecla: sin barra inicial, sin tildes,
 * en minúsculas y con guiones en vez de espacios. Conserva un guion final
 * para que «catalogo » + «nuevo» acabe siendo «catalogo-nuevo».
 */
export function shortcutWhileTyping(raw: string): string {
  return foldForSearch(raw.replace(/^[\s/]+/, ''))
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/^[_-]+/, '')
    .slice(0, SHORTCUT_MAX);
}

/** Como se guarda: lo anterior, sin guiones al final. '' si no queda nada. */
export function normalizeShortcut(raw: string): string {
  return shortcutWhileTyping(raw).replace(/[_-]+$/, '');
}

export function isValidShortcut(value: string): boolean {
  return SHORTCUT_PATTERN.test(value);
}
