// Reglas de acabado que se comprueban leyendo el código de las pantallas.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buttonVariants } from './button';

const root = join(process.cwd(), 'src');
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const screens = readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.tsx') && !file.includes('.test.'))
  .map((file) => ({ file, source: read(file) }));

/** Etiquetas de apertura de estos componentes, con el sitio donde están. */
function tags(names: string) {
  const pattern = new RegExp(`<(?:${names})\\b[\\s\\S]*?(?<!=)>`, 'g');
  return screens.flatMap(({ file, source }) =>
    [...source.matchAll(pattern)].map((match) => ({
      at: `${file}:${source.slice(0, match.index).split('\n').length}`,
      tag: match[0],
    }))
  );
}

describe('los campos', () => {
  const fields = tags('Input|Textarea|SelectTrigger|input|textarea|select');

  it('usan el borde de los campos, no el de las tarjetas', () => {
    const wrong = fields.filter(({ tag }) =>
      /(?<![\w:-])border-border(?![\w/-])/.test(tag)
    );
    expect(wrong.map(({ at }) => at)).toEqual([]);
  });

  it('que quitan el contorno del navegador ponen su propio foco', () => {
    const wrong = fields.filter(
      ({ tag }) =>
        /outline-none/.test(tag) &&
        !/focus(?:-visible)?:(?:ring|border)-/.test(tag)
    );
    expect(wrong.map(({ at }) => at)).toEqual([]);
  });
});

it('el botón principal responde al ratón, y con un solo color', () => {
  expect(buttonVariants().split(' ')).toContain('hover:bg-primary-hover');
  const wrong = tags('Button|GatedButton').filter(({ tag }) =>
    tag.includes('hover:bg-primary/90')
  );
  expect(wrong.map(({ at }) => at)).toEqual([]);
});

it('la fuente de códigos que usa el tema es una que se carga', () => {
  const css = read('app/globals.css');
  const variable = /--font-mono: var\((--[\w-]+)\)/.exec(css)?.[1];
  expect(read('app/layout.tsx')).toMatch(
    new RegExp(`variable: ['"]${variable}['"]`)
  );
});

it('la cabecera centrada de una tarjeta centra también su icono', () => {
  // CardHeader es una rejilla: `items-center` solo centra en vertical.
  const wrong = tags('CardHeader').filter(
    ({ tag }) => /text-center/.test(tag) && !/justify-items-center/.test(tag)
  );
  expect(wrong.map(({ at }) => at)).toEqual([]);
});

it('ningún texto baja de 11 px; las siglas de un avatar, de 10', () => {
  const wrong = screens.flatMap(({ file, source }) =>
    source.split('\n').flatMap((line, index) => {
      const avatar = /(?<![\w-])(?:size-5|size-6|h-5 w-5)(?!\w)/.test(line);
      return [...line.matchAll(/text-\[([\d.]+)px\]/g)]
        .filter(([, size]) => Number(size) < (avatar ? 10 : 11))
        .map(() => `${file}:${index + 1}`);
    })
  );
  expect(wrong).toEqual([]);
});

/** Sitios donde aparece, salvo en los comentarios. */
const uses = (pattern: RegExp) =>
  screens.flatMap(({ file, source }) =>
    source
      .split('\n')
      .flatMap((line, index) =>
        pattern.test(line.replace(/\/\/.*|^\s*\*.*/, ''))
          ? [`${file}:${index + 1}`]
          : []
      )
  );

it('las alturas cuentan con la barra del navegador del móvil', () => {
  expect(uses(/\b(?:min-|max-)?h-screen\b|\dvh\b/)).toEqual([]);
});

it('una transición dice qué cambia, y un panel que se desplaza lo anima', () => {
  expect(uses(/\btransition-all\b/)).toEqual([]);
  // `translate-x-*` no escribe `transform`, sino `translate`.
  expect(uses(/transition-\[transform/)).toEqual([]);
});

it('el resaltado sobresale del texto sin moverlo', () => {
  const marks = tags('mark').map(({ tag }) => tag);
  expect(marks).toHaveLength(2);
  for (const mark of marks) expect(mark).toMatch(/-mx-0\.5.*px-0\.5/);
});
