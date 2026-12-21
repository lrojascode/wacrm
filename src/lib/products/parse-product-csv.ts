import { parseDecimalInput } from '@/lib/quotes/money';
import {
  MAX_DESCRIPTION,
  MAX_NAME,
  MAX_REPURCHASE_DAYS,
  MAX_SKU,
  MAX_UNIT,
} from '@/lib/quotes/limits';
import {
  cleanCell,
  detectDelimiter,
  headerKey,
  parseRecords,
} from '@/lib/contacts/parse-contact-csv';

export interface ParsedProductRow {
  line: number;
  name: string;
  sku?: string;
  description?: string;
  unit_price: string;
  currency?: string;
  unit?: string;
  repurchase_days?: number;
}

export interface RejectedProductRow {
  line: number;
  reason: 'name' | 'price' | 'other';
  value: string;
}

const HEADERS = {
  name: ['name', 'nombre', 'producto', 'product', '상품명', '이름'],
  sku: ['sku', 'code', 'codigo', '코드'],
  description: ['description', 'descripcion', '설명'],
  price: ['price', 'precio', 'unit price', 'precio unitario', '가격'],
  currency: ['currency', 'moneda', '통화'],
  unit: ['unit', 'unidad', '단위'],
  repurchase: [
    'repurchase days',
    'dias de recompra',
    'recompra',
    '재구매 일수',
  ],
};

export function parseProductCsv(text: string): {
  rows: ParsedProductRow[];
  rejected: RejectedProductRow[];
  hasName: boolean;
  hasPrice: boolean;
} {
  const content = text.replace(/^\uFEFF/, '');
  const [header = [], ...records] = parseRecords(
    content,
    detectDelimiter(content)
  );
  const keys = header.map((cell) => headerKey(cleanCell(cell)));
  const column = (names: string[]) =>
    keys.findIndex((key) => names.includes(key));

  const nameIdx = column(HEADERS.name);
  const skuIdx = column(HEADERS.sku);
  const descriptionIdx = column(HEADERS.description);
  const priceIdx = column(HEADERS.price);
  const currencyIdx = column(HEADERS.currency);
  const unitIdx = column(HEADERS.unit);
  const repurchaseIdx = column(HEADERS.repurchase);

  const rows: ParsedProductRow[] = [];
  const rejected: RejectedProductRow[] = [];
  const result = {
    rows,
    rejected,
    hasName: nameIdx >= 0,
    hasPrice: priceIdx >= 0,
  };
  if (nameIdx < 0 || priceIdx < 0) return result;

  records.forEach((values, i) => {
    if (values.every((value) => !value.trim())) return;
    const line = i + 2;
    const cell = (index: number) =>
      index >= 0 ? cleanCell(values[index]) : '';

    const name = cell(nameIdx);
    if (!name || name.length > MAX_NAME) {
      rejected.push({ line, reason: 'name', value: name });
      return;
    }
    const priceCell = cell(priceIdx);
    const price = parseDecimalInput(priceCell, 2);
    if (price === null) {
      rejected.push({ line, reason: 'price', value: priceCell });
      return;
    }

    const sku = cell(skuIdx);
    const description = cell(descriptionIdx);
    const unit = cell(unitIdx);
    const currency = cell(currencyIdx);
    const repurchase = cell(repurchaseIdx);
    const repurchaseDays = repurchase ? Number(repurchase) : undefined;

    const invalid =
      sku.length > MAX_SKU ||
      description.length > MAX_DESCRIPTION ||
      unit.length > MAX_UNIT ||
      (currency !== '' && !/^[A-Za-z]{3}$/.test(currency)) ||
      (repurchaseDays !== undefined &&
        !(
          Number.isInteger(repurchaseDays) &&
          repurchaseDays >= 1 &&
          repurchaseDays <= MAX_REPURCHASE_DAYS
        ));
    if (invalid) {
      rejected.push({ line, reason: 'other', value: name });
      return;
    }

    rows.push({
      line,
      name,
      ...(sku ? { sku } : {}),
      ...(description ? { description } : {}),
      unit_price: price,
      ...(currency ? { currency: currency.toUpperCase() } : {}),
      ...(unit ? { unit } : {}),
      ...(repurchaseDays !== undefined
        ? { repurchase_days: repurchaseDays }
        : {}),
    });
  });

  return result;
}
