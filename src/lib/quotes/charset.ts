/** Deja el texto en lo que la tipografía del documento sabe dibujar. */
export interface Sanitized {
  text: string;
  replaced: number;
}

// © y ® son pictográficos para Unicode pero están en Latin-1: se conservan.
const EMOJI =
  /(?![\u00A9\u00AE])[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]/gu;
const EMOJI_COMPANIONS =
  /[\u{FE0E}\u{FE0F}\u{200D}\u{20E3}\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]/gu;

const LATIN_A_EXCLUDED = new Set([
  0x0114, 0x0115, 0x012c, 0x012d, 0x0138, 0x013f, 0x0140, 0x0149, 0x014e,
  0x014f, 0x017f,
]);
const PUNCTUATION = [
  0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2026, 0x20ac,
  0x2116,
];

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

/** Puntos de código admitidos (sin el salto de línea). */
export function allowedCodePoints(options?: { hangul?: boolean }): number[] {
  const points = [
    ...range(0x20, 0x7e),
    ...range(0xa1, 0xac),
    ...range(0xae, 0xff),
    ...range(0x100, 0x17f).filter((cp) => !LATIN_A_EXCLUDED.has(cp)),
    ...PUNCTUATION,
  ];
  if (options?.hangul) {
    points.push(...range(0xac00, 0xd7a3), ...range(0x3131, 0x318e), 0x20a9);
  }
  return points;
}

const cache = new Map<boolean, Set<number>>();
function allowedSet(hangul: boolean): Set<number> {
  let set = cache.get(hangul);
  if (!set) {
    set = new Set(allowedCodePoints({ hangul }));
    cache.set(hangul, set);
  }
  return set;
}

export function sanitizeForDocument(
  input: string,
  options?: { hangul?: boolean }
): Sanitized {
  const allowed = allowedSet(options?.hangul === true);
  let replaced = 0;
  let text = input
    .normalize('NFC')
    .replace(/\r\n|\r/g, '\n')
    .replace(/[\t\u00A0\u00AD]/g, ' ');
  text = text
    .replace(EMOJI, () => {
      replaced += 1;
      return '';
    })
    .replace(EMOJI_COMPANIONS, '');

  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0) as number;
    if (ch === '\n' || allowed.has(cp)) {
      out += ch;
    } else {
      out += '?';
      replaced += 1;
    }
  }
  const collapsed = out
    .replace(/ {2,}/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n');
  return { text: collapsed, replaced };
}
