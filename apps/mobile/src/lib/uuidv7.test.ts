import { describe, expect, it } from 'vitest';
import { idempotencyKeySchema } from '@ims/shared';
import { uuidv7, uuidv7Time } from './uuidv7';

const rand = (n: number) => crypto.getRandomValues(new Uint8Array(n));

describe('uuidv7', () => {
  it('has the v7 layout and carries the timestamp', () => {
    const now = Date.UTC(2026, 11, 10, 6, 30);
    const id = uuidv7(rand, now);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(uuidv7Time(id)).toBe(now);
  });

  it('sets version and variant bits whatever the random bytes are', () => {
    expect(uuidv7(() => new Uint8Array(10).fill(0xff), 0)).toBe(
      '00000000-0000-7fff-bfff-ffffffffffff',
    );
    expect(uuidv7(() => new Uint8Array(10), 0)).toBe('00000000-0000-7000-8000-000000000000');
  });

  it('sorts by time and is unique', () => {
    const a = uuidv7(rand, 1_000);
    const b = uuidv7(rand, 2_000);
    expect(a < b).toBe(true);
    const many = new Set(Array.from({ length: 1000 }, () => uuidv7(rand)));
    expect(many.size).toBe(1000);
  });

  it('is a valid Idempotency-Key for the API', () => {
    expect(idempotencyKeySchema.safeParse(uuidv7(rand)).success).toBe(true);
  });

  it('rejects bad input', () => {
    expect(() => uuidv7(rand, -1)).toThrow(RangeError);
    expect(() => uuidv7(() => new Uint8Array(4), 0)).toThrow(RangeError);
  });
});
