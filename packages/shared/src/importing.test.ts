import { describe, expect, it } from 'vitest';
import {
  codeFromName,
  devanagariToAscii,
  parseCsv,
  parseImport,
  parsePriceMinor,
  parseQuantity,
  suggestMapping,
} from './importing.js';

describe('parseCsv', () => {
  it('handles quotes, doubled quotes, embedded commas and newlines, CRLF and a BOM', () => {
    const text = '﻿name,note\r\n"Runner, 100","He said ""hi""\nthen left"\r\nPlain,x\r\n\r\n';
    expect(parseCsv(text)).toEqual([
      ['name', 'note'],
      ['Runner, 100', 'He said "hi"\nthen left'],
      ['Plain', 'x'],
    ]);
  });

  it('handles LF-only files without a trailing newline', () => {
    expect(parseCsv('a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });
});

describe('suggestMapping', () => {
  it('maps English and Nepali headers', () => {
    expect(
      suggestMapping(['Style Code', 'Product Name', 'Colour', 'Size', 'MRP', 'Qty']),
    ).toMatchObject({
      styleCode: 0,
      name: 1,
      color: 2,
      size: 3,
      price: 4,
      quantity: 5,
      barcode: null,
    });
    expect(suggestMapping(['नाम', 'रङ', 'साइज', 'मूल्य', 'बारकोड'])).toMatchObject({
      name: 0,
      color: 1,
      size: 2,
      price: 3,
      barcode: 4,
    });
  });
});

describe('number parsing', () => {
  it('converts Devanagari digits', () => {
    expect(devanagariToAscii('२०८१')).toBe('2081');
  });

  it('parses rupee prices to paisa', () => {
    expect(parsePriceMinor('Rs 2,499')).toBe(249_900);
    expect(parsePriceMinor('2499.00')).toBe(249_900);
    expect(parsePriceMinor('रु २४९९')).toBe(249_900);
    expect(parsePriceMinor('NPR 99.5')).toBe(9_950);
    expect(parsePriceMinor('')).toBeUndefined();
    expect(parsePriceMinor('abc')).toBeNull();
    expect(parsePriceMinor('1.234')).toBeNull();
  });

  it('parses whole quantities', () => {
    expect(parseQuantity('१२')).toBe(12);
    expect(parseQuantity('1,200')).toBe(1200);
    expect(parseQuantity('-1')).toBeNull();
    expect(parseQuantity('2.5')).toBeNull();
  });
});

describe('parseImport', () => {
  const csv = [
    'Style Code,Name,Brand,Colour,Size,Barcode,Price,Qty',
    'HT1,Himal Trek,Himal,Black,40,2000000000017,"Rs 4,500",3',
    'HT1,Himal Trek,Himal,Black,41,,4500,2',
    'HT1,Himal Trek,Himal,Brown,41,,4500,',
    ',Kathmandu Runner,KR,कालो,42,,रु २९९९,१',
    'HT1,Himal Trek,Himal,Black,41,,4500,1',
    'HT1,Other Name,Himal,Red,40,,4500,1',
    'BAD CODE,Bad,,Red,40,,x,1.5',
  ].join('\n');

  it('validates rows, derives codes and SKUs, and reports errors by line', () => {
    const result = parseImport(csv);
    expect(result.totalRows).toBe(7);
    expect(result.rows.map((r) => r.sku)).toEqual([
      'HT1-BLA-40',
      'HT1-BLA-41',
      'HT1-BRO-41',
      'KATHMANDU-RUNNER-C1-42',
    ]);
    expect(result.rows[0]).toMatchObject({
      priceMinor: 450_000,
      quantity: 3,
      barcode: '2000000000017',
    });
    expect(result.rows[3]).toMatchObject({
      styleCode: 'KATHMANDU-RUNNER',
      priceMinor: 299_900,
      quantity: 1,
    });
    const byLine = (line: number) =>
      result.errors.filter((e) => e.line === line).map((e) => e.field);
    expect(byLine(6)).toEqual(['size']);
    expect(byLine(7)).toEqual(['name']);
    expect(byLine(8)).toEqual(expect.arrayContaining(['styleCode', 'price', 'quantity']));
  });

  it('asks for the required columns', () => {
    const result = parseImport('Foo,Bar\n1,2');
    expect(result.errors.map((e) => e.field)).toEqual(['name', 'color', 'size']);
  });
});

describe('codeFromName (ReDoS safety)', () => {
  it('trims dashes and stays fast on long runs of separators', () => {
    expect(codeFromName('  --Himal Trek 2--  ')).toBe('HIMAL-TREK-2');
    const started = Date.now();
    expect(codeFromName(`${'-'.repeat(50_000)}x`)).toBe('');
    expect(Date.now() - started).toBeLessThan(100);
  });
});
