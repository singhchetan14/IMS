const formatters = new Map<string, Intl.NumberFormat>();

/** Formats an amount in minor units (paisa for NPR) as currency, e.g. 799900 → "Rs 7,999.00". */
export function formatMoney(minor: number | null | undefined, currency = 'NPR'): string {
  if (minor === null || minor === undefined) return '—';
  let f = formatters.get(currency);
  if (!f) {
    f =
      currency === 'NPR'
        ? new Intl.NumberFormat('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : new Intl.NumberFormat('en-NP', { style: 'currency', currency });
    formatters.set(currency, f);
  }
  // Shops in Nepal write prices as "Rs 2,499.00"; ICU would print "NPR".
  return currency === 'NPR' ? `Rs ${f.format(minor / 100)}` : f.format(minor / 100);
}

/** Parses a price typed by a person ("7,999.50", "Rs 120") into minor units, or null if invalid. */
export function parseMoney(input: string): number | null {
  const cleaned = input.replace(/rs\.?|npr|,|\s/gi, '');
  if (cleaned === '') return null;
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, frac = ''] = cleaned.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}
