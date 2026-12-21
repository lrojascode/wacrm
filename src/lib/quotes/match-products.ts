import { MAX_QUOTE_LINES } from './limits';
import { normalizeSearch } from './search';

export interface MatchableProduct {
  id: string;
  name: string;
}
export interface ProposedLine {
  productId: string;
  quantity: number;
  messageIds: string[];
}

export const MATCH_MAX_QUANTITY = 999;

const WORD_QUANTITIES: Record<string, number> = {
  un: 1,
  una: 1,
  uno: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

const SIZE_RE = /^(.|xs|x{1,3}l)$/;
const DIGIT_QUANTITY_RE = /^x?(\d{1,3})x?$/;

export function tokenize(text: string): string[] {
  return normalizeSearch(text)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter(Boolean);
}

export function stem(token: string): string {
  if (token.length > 4 && token.endsWith('es')) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith('s')) return token.slice(0, -1);
  return token;
}

function quantityOf(token: string | undefined): number | null {
  if (token === undefined) return null;
  if (Object.hasOwn(WORD_QUANTITIES, token)) return WORD_QUANTITIES[token];
  const m = DIGIT_QUANTITY_RE.exec(token);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= MATCH_MAX_QUANTITY ? n : null;
}

interface Prepared {
  id: string;
  keyStem: string;
  sizes: string[];
  nameStems: Set<string>;
}

function prepare(product: MatchableProduct): Prepared | null {
  const tokens = tokenize(product.name);
  const keyIndex = tokens.findIndex((t) => t.length >= 3 && !/^\d+$/.test(t));
  if (keyIndex < 0) return null;
  const sizes = tokens.filter((t, i) => i !== keyIndex && SIZE_RE.test(t));
  return {
    id: product.id,
    keyStem: stem(tokens[keyIndex]),
    sizes,
    nameStems: new Set(tokens.map(stem)),
  };
}

export function matchProductsFromText(
  messages: { id: string; text: string }[],
  products: MatchableProduct[]
): ProposedLine[] {
  const prepared = products
    .map(prepare)
    .filter((p): p is Prepared => p !== null);
  const result = new Map<string, ProposedLine>();

  for (const message of messages) {
    const t = tokenize(message.text);
    const s = t.map(stem);
    const seen = new Set<string>();

    for (let i = 0; i < s.length; i++) {
      const candidates: { product: Prepared; score: number }[] = [];
      for (const product of prepared) {
        if (s[i] !== product.keyStem) continue;
        const near = t.slice(i + 1, i + 4);
        if (!product.sizes.every((size) => near.includes(size))) continue;
        const window = new Set(s.slice(i, i + 5));
        let score = 0;
        for (const name of product.nameStems) if (window.has(name)) score++;
        candidates.push({ product, score });
      }
      if (candidates.length === 0) continue;
      const best = Math.max(...candidates.map((c) => c.score));
      for (const { product, score } of candidates) {
        if (score !== best || seen.has(product.id)) continue;
        seen.add(product.id);
        const quantity = quantityOf(t[i - 1]) ?? quantityOf(t[i - 2]) ?? 1;
        const line = result.get(product.id);
        if (line) {
          line.quantity = Math.min(
            MATCH_MAX_QUANTITY,
            line.quantity + quantity
          );
          line.messageIds.push(message.id);
        } else {
          result.set(product.id, {
            productId: product.id,
            quantity,
            messageIds: [message.id],
          });
        }
      }
    }
  }
  return [...result.values()].slice(0, MAX_QUOTE_LINES);
}
