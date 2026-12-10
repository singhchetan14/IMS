import { describe, expect, it } from 'vitest';
import { toMovement } from './stockShared';

describe('toMovement', () => {
  it('signs quantities by action', () => {
    expect(toMovement('receive', 3)).toEqual({ quantity: 3, reason: 'receipt' });
    expect(toMovement('sell', 2)).toEqual({ quantity: -2, reason: 'sale' });
    expect(toMovement('adjust', 1, 'add')).toEqual({ quantity: 1, reason: 'adjustment' });
    expect(toMovement('adjust', 1, 'remove')).toEqual({ quantity: -1, reason: 'adjustment' });
  });
});
