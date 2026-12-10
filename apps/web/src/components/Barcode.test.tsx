import { ean13Modules } from '@ims/shared';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Barcode } from './Barcode';

describe('Barcode', () => {
  it('draws one bar per run of dark modules for an EAN-13', () => {
    const { container } = render(<Barcode code="4006381333931" />);
    expect(screen.getByRole('img', { name: 'Barcode 4006381333931' })).toBeTruthy();
    const runs = ean13Modules('4006381333931').match(/1+/g)!.length;
    // +1 for the white background.
    expect(container.querySelectorAll('rect')).toHaveLength(runs + 1);
  });

  it('prints other codes as text', () => {
    render(<Barcode code="SUP-123" />);
    expect(screen.getByText('SUP-123')).toBeTruthy();
    render(<Barcode code={null} />);
    expect(screen.getByText('No barcode')).toBeTruthy();
  });
});
