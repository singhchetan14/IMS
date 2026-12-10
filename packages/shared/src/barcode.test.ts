import { describe, expect, it } from 'vitest';
import {
  csvCell,
  ean13CheckDigit,
  ean13Modules,
  ean13Svg,
  inStoreEan13,
  isValidEan13,
  toCsv,
} from './index.js';

describe('EAN-13', () => {
  it('computes check digits for known codes', () => {
    expect(ean13CheckDigit('400638133393')).toBe(1); // 4006381333931
    expect(ean13CheckDigit('978030640615')).toBe(7); // ISBN 978-0-306-40615-7
    expect(isValidEan13('4006381333931')).toBe(true);
    expect(isValidEan13('4006381333932')).toBe(false);
  });

  it('generates in-store codes in the GS1 20–29 range', () => {
    const code = inStoreEan13(42);
    expect(code).toBe(`200000000042${ean13CheckDigit('200000000042')}`);
    expect(isValidEan13(code)).toBe(true);
    expect(code.startsWith('2')).toBe(true);
    expect(() => inStoreEan13(-1)).toThrow();
  });

  it('encodes 95 modules with guard patterns', () => {
    const bits = ean13Modules('4006381333931');
    expect(bits).toHaveLength(95);
    expect(bits.startsWith('101')).toBe(true);
    expect(bits.slice(45, 50)).toBe('01010');
    expect(bits.endsWith('101')).toBe(true);
    // First digit 4 → parity LGLLGG; digit 0 in L = 0001101, digit 0 in G = 0100111.
    expect(bits.slice(3, 10)).toBe('0001101');
    expect(bits.slice(10, 17)).toBe('0100111');
  });

  it('renders an SVG with the digits and one rect per bar', () => {
    const svg = ean13Svg('4006381333931');
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('aria-label="Barcode 4006381333931"');
    const bars = (ean13Modules('4006381333931').match(/1+/g) ?? []).length;
    expect((svg.match(/<rect x=/g) ?? []).length).toBe(bars);
    expect(() => ean13Svg('123')).toThrow();
  });
});

describe('CSV export', () => {
  it('neutralises spreadsheet formulas', () => {
    expect(csvCell('=HYPERLINK("http://evil","x")')).toBe(`"'=HYPERLINK(""http://evil"",""x"")"`);
    expect(csvCell('+cmd')).toBe("'+cmd");
    expect(csvCell('-2+3')).toBe("'-2+3");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('\tx')).toBe("'\tx");
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell('Runner, black')).toBe('"Runner, black"');
    expect(csvCell(null)).toBe('');
  });

  it('builds CRLF-separated rows with a header', () => {
    expect(toCsv(['a', 'b'], [[1, 'x']])).toBe('a,b\r\n1,x\r\n');
  });
});
