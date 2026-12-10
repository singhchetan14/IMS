/** Formats paisa as Nepali rupees the way shops write them: 799900 → "Rs 7,999.00". */
export function formatMoney(minor: number | null | undefined): string {
  if (minor === null || minor === undefined) return '—';
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(Math.round(minor));
  const rupees = Math.floor(abs / 100);
  const paisa = String(abs % 100).padStart(2, '0');
  return `${sign}Rs ${groupThousands(rupees)}.${paisa}`;
}

/** Western 3-digit grouping (what IMS receipts and the web app print), without relying on Intl. */
function groupThousands(n: number): string {
  const digits = String(n);
  const parts: string[] = [];
  for (let end = digits.length; end > 0; end -= 3)
    parts.unshift(digits.slice(Math.max(0, end - 3), end));
  return parts.join(',');
}
