import { describe, expect, it } from 'vitest';
import { toCsv } from '@/lib/export/csv';
import { parseProductCsv } from './parse-product-csv';

const SAMPLE =
  '\uFEFFsku,name,description,price,currency,unit,repurchase_days\nPOL-M,Polo básico M,Algodón,39.90,PEN,,90\n';

describe('parseProductCsv', () => {
  it('lee el archivo de ejemplo', () => {
    const result = parseProductCsv(SAMPLE);
    expect(result.hasName).toBe(true);
    expect(result.hasPrice).toBe(true);
    expect(result.rejected).toEqual([]);
    expect(result.rows).toEqual([
      {
        line: 2,
        name: 'Polo básico M',
        sku: 'POL-M',
        description: 'Algodón',
        unit_price: '39.90',
        currency: 'PEN',
        repurchase_days: 90,
      },
    ]);
  });

  it('acepta punto y coma y coma decimal', () => {
    const result = parseProductCsv('nombre;precio\nPolo;39,90');
    expect(result.rows).toEqual([
      { line: 2, name: 'Polo', unit_price: '39.90' },
    ]);
  });

  it('encabezados en los tres idiomas', () => {
    for (const csv of [
      'name,price\nPolo,5',
      'producto,precio\nPolo,5',
      '상품명,가격\nPolo,5',
    ]) {
      const result = parseProductCsv(csv);
      expect(result.hasName).toBe(true);
      expect(result.hasPrice).toBe(true);
      expect(result.rows).toHaveLength(1);
      expect(result.rows[0].name).toBe('Polo');
      expect(result.rows[0].unit_price).toBe('5');
    }
  });

  it('sin columna de precio lo dice', () => {
    const result = parseProductCsv('name\nPolo');
    expect(result.hasPrice).toBe(false);
    expect(result.hasName).toBe(true);
    expect(result.rows).toEqual([]);
  });

  it('rechaza una fila sin nombre y otra con precio inválido, con su número de fila', () => {
    const result = parseProductCsv('name,price\n,5\nPolo,abc\nBueno,3');
    expect(result.rows.map((r) => r.name)).toEqual(['Bueno']);
    expect(result.rejected).toEqual([
      { line: 2, reason: 'name', value: '' },
      { line: 3, reason: 'price', value: 'abc' },
    ]);
  });

  it('ignora la columna active', () => {
    const result = parseProductCsv('name,price,active\nPolo,5,no');
    expect(result.rows).toEqual([{ line: 2, name: 'Polo', unit_price: '5' }]);
  });

  it('quita la comilla de protección de fórmulas', () => {
    const result = parseProductCsv("name,price\n'=SUMA,5");
    expect(result.rows[0].name).toBe('=SUMA');
  });

  it('el CSV exportado se vuelve a importar igual', () => {
    const csv = toCsv([
      [
        'sku',
        'name',
        'description',
        'price',
        'currency',
        'unit',
        'repurchase_days',
        'active',
      ],
      ['POL-M', 'Polo básico M', 'Algodón', '39.90', 'PEN', '', '90', 'yes'],
      ['', '=Oferta, "especial"', '', '12.5', 'USD', 'kg', '', 'no'],
    ]);
    const result = parseProductCsv('\uFEFF' + csv);
    expect(result.rejected).toEqual([]);
    expect(result.rows).toEqual([
      {
        line: 2,
        sku: 'POL-M',
        name: 'Polo básico M',
        description: 'Algodón',
        unit_price: '39.90',
        currency: 'PEN',
        repurchase_days: 90,
      },
      {
        line: 3,
        name: '=Oferta, "especial"',
        unit_price: '12.5',
        currency: 'USD',
        unit: 'kg',
      },
    ]);
  });
});
