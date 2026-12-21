import { formatQuantity, parseDecimalInput, toMilli } from '@/lib/quotes/money';
import { MAX_NAME } from '@/lib/quotes/limits';
import type { Product, Quote, QuoteLine } from '@/lib/quotes/types';

/** Una línea tal como se edita en pantalla: los números son el texto escrito. */
export interface BuilderLine {
  key: string;
  product_id: string | null;
  name: string;
  sku: string | null;
  unit: string;
  /** Texto de la cantidad, como se escribe ("1,5"). */
  quantity: string;
  /** Precio fijado a mano; null: el de catálogo. */
  unit_price: string | null;
  /** Precio de catálogo en el momento de añadirla o cargarla. */
  catalog_price: string | null;
  /** El producto ya no está activo o no existe: se conserva el precio guardado. */
  archived?: boolean;
  /** Línea libre: lleva su propio nombre y precio. */
  custom?: boolean;
  /** Propuesta automática que nadie ha tocado (PR 5b). */
  proposed?: boolean;
}

let counter = 0;
export function nextLineKey(): string {
  counter += 1;
  return `line-${counter}`;
}

export function priceText(product: Pick<Product, 'unit_price'>): string {
  return String(product.unit_price);
}

export function lineFromProduct(product: Product): BuilderLine {
  return {
    key: nextLineKey(),
    product_id: product.id,
    name: product.name,
    sku: product.sku,
    unit: product.unit,
    quantity: '1',
    unit_price: null,
    catalog_price: priceText(product),
  };
}

export function customLine(): BuilderLine {
  return {
    key: nextLineKey(),
    product_id: null,
    name: '',
    sku: null,
    unit: '',
    quantity: '1',
    unit_price: '',
    catalog_price: null,
    custom: true,
  };
}

/** Línea guardada → línea de pantalla. Un precio igual al de lista sigue el catálogo. */
export function lineFromSaved(
  saved: QuoteLine,
  products: Product[]
): BuilderLine {
  const product = saved.product_id
    ? products.find((p) => p.id === saved.product_id)
    : undefined;
  const price = String(saved.unit_price);
  const followsCatalog =
    saved.product_id !== null &&
    saved.list_price !== null &&
    String(saved.list_price) === price;
  return {
    key: nextLineKey(),
    product_id: saved.product_id,
    name: saved.name,
    sku: saved.sku,
    unit: saved.unit,
    quantity: String(saved.quantity),
    unit_price: followsCatalog ? null : price,
    catalog_price: product ? priceText(product) : followsCatalog ? price : null,
    archived: saved.product_id !== null && (!product || !product.is_active),
    custom: saved.product_id === null,
  };
}

/** Precio con el que se calcula: el fijado a mano o el de catálogo. */
export function effectivePrice(line: BuilderLine): string {
  return line.unit_price ?? line.catalog_price ?? '';
}

export function normalizedQuantity(line: BuilderLine): string | null {
  const value = parseDecimalInput(line.quantity, 3);
  if (value === null) return null;
  try {
    toMilli(value);
    return value;
  } catch {
    return null;
  }
}

export function normalizedPrice(line: BuilderLine): string | null {
  return parseDecimalInput(effectivePrice(line), 2);
}

export function lineIsValid(line: BuilderLine): boolean {
  if (normalizedQuantity(line) === null) return false;
  if (normalizedPrice(line) === null) return false;
  if (
    line.custom &&
    (line.name.trim().length < 1 || line.name.length > MAX_NAME)
  )
    return false;
  return true;
}

/** Suma o resta una unidad; no baja de 1 ni pasa del máximo. */
export function bumpQuantity(quantity: string, delta: 1 | -1): string {
  const value = parseDecimalInput(quantity, 3);
  if (value === null) return delta === 1 ? '1' : quantity;
  let milli: bigint;
  try {
    milli = toMilli(value);
  } catch {
    return delta === 1 ? '1' : quantity;
  }
  const next = milli + BigInt(delta) * 1000n;
  if (next < 1000n || next > 999999999n) return quantity;
  return formatQuantity(
    `${next / 1000n}.${String(next % 1000n).padStart(3, '0')}`
  );
}

export function quoteIsLocked(quote: Pick<Quote, 'status'> | null): boolean {
  return quote !== null && !['draft', 'issued'].includes(quote.status);
}
