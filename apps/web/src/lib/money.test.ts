import { describe, expect, it } from 'vitest';
import { formatMoney, parseMoney } from './money';

describe('formatMoney', () => {
  it('formats paisa as Nepali rupees', () => {
    expect(formatMoney(799_900)).toBe('Rs 7,999.00');
    expect(formatMoney(5)).toBe('Rs 0.05');
  });
  it('shows a dash for no price', () => {
    expect(formatMoney(null)).toBe('—');
  });
});

describe('parseMoney', () => {
  it('parses what people type', () => {
    expect(parseMoney('2499')).toBe(249_900);
    expect(parseMoney('2,499.5')).toBe(249_950);
    expect(parseMoney('Rs 120.25')).toBe(12_025);
    expect(parseMoney('')).toBeNull();
  });
  it('rejects invalid amounts', () => {
    expect(parseMoney('12.345')).toBeNull();
    expect(parseMoney('-5')).toBeNull();
    expect(parseMoney('abc')).toBeNull();
  });
});
