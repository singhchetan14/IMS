import { describe, expect, it } from 'vitest';
import { formatMoney } from './money';

describe('formatMoney', () => {
  it('formats paisa as rupees like the web app', () => {
    expect(formatMoney(799900)).toBe('Rs 7,999.00');
    expect(formatMoney(5)).toBe('Rs 0.05');
    expect(formatMoney(123456789)).toBe('Rs 1,234,567.89');
    expect(formatMoney(-25050)).toBe('-Rs 250.50');
    expect(formatMoney(null)).toBe('—');
  });
});
