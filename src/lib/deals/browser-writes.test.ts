// El cierre de un negocio lo escribe el servidor (migración 096): ningún
// archivo que corre en el navegador escribe en `deals` el estado, la fecha de
// cierre ni los datos del cierre. Si uno lo hiciera, la base lo rechazaría.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const ROOT = process.cwd();
const FOLDERS = ['src/components', 'src/hooks', 'src/app/(dashboard)'];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) &&
      !/\.(test|db\.test)\.(ts|tsx)$/.test(name)
      ? [path]
      : [];
  });
}

const WRITES_DEALS = /from\(\s*['"]deals['"]\s*\)/;
const CLOSING_FIELDS = [
  /closed_at\s*:/,
  /status\s*:\s*['"](won|lost)['"]/,
  /lost_reason_id\s*:/,
  /lost_reason_note\s*:/,
  /products_note\s*:/,
  /closed_by\s*:/,
  /is_new_customer\s*:/,
];

it('el navegador no escribe el cierre de un negocio', () => {
  const files = FOLDERS.flatMap((folder) => sources(join(ROOT, folder)));
  expect(files.length).toBeGreaterThan(0);
  const offenders = files
    .map((file) => ({ file, text: readFileSync(file, 'utf8') }))
    .filter(({ text }) => WRITES_DEALS.test(text))
    .filter(({ text }) => CLOSING_FIELDS.some((field) => field.test(text)))
    .map(({ file }) => file.slice(ROOT.length + 1));
  expect(offenders).toEqual([]);
});

it('la comprobación detecta un archivo que cierra desde el navegador', () => {
  const bad = `supabase.from('deals').update({ status: 'won' }).eq('id', id)`;
  expect(
    WRITES_DEALS.test(bad) && CLOSING_FIELDS.some((f) => f.test(bad))
  ).toBe(true);
  const ok = `supabase.from("deals").insert({ title, status: "open" })`;
  expect(WRITES_DEALS.test(ok) && CLOSING_FIELDS.some((f) => f.test(ok))).toBe(
    false
  );
});
