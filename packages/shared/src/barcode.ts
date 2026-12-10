/**
 * EAN-13 barcodes: check digits, in-store number generation and a dependency-free SVG
 * encoder for shelf and shoe-box labels.
 */

/** Check digit for the first 12 digits of an EAN-13 (GS1 mod-10 with weights 1 and 3). */
export function ean13CheckDigit(first12: string): number {
  if (!/^\d{12}$/.test(first12))
    throw new Error('EAN-13 needs exactly 12 digits before the check digit');
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10;
}

export function isValidEan13(code: string): boolean {
  return /^\d{13}$/.test(code) && ean13CheckDigit(code.slice(0, 12)) === Number(code[12]);
}

/**
 * Builds an in-store EAN-13 from a running number. GS1 reserves prefixes 20–29 for
 * restricted in-store use, so these never clash with manufacturers' barcodes. We use
 * prefix `2` plus a one-digit shop channel (default 0) and a 10-digit sequence.
 */
export function inStoreEan13(sequence: number, channel = 0): string {
  if (!Number.isInteger(sequence) || sequence < 0 || sequence > 9_999_999_999) {
    throw new Error('Sequence must be an integer from 0 to 9,999,999,999');
  }
  if (!Number.isInteger(channel) || channel < 0 || channel > 9)
    throw new Error('Channel must be 0–9');
  const first12 = `2${channel}${String(sequence).padStart(10, '0')}`;
  return first12 + ean13CheckDigit(first12);
}

const L = [
  '0001101',
  '0011001',
  '0010011',
  '0111101',
  '0100011',
  '0110001',
  '0101111',
  '0111011',
  '0110111',
  '0001011',
];
const G = [
  '0100111',
  '0110011',
  '0011011',
  '0100001',
  '0011101',
  '0111001',
  '0000101',
  '0010001',
  '0001001',
  '0010111',
];
const R = [
  '1110010',
  '1100110',
  '1101100',
  '1000010',
  '1011100',
  '1001110',
  '1010000',
  '1000100',
  '1001000',
  '1110100',
];
/** Parity of the left six digits, chosen by the first digit. */
const PARITY = [
  'LLLLLL',
  'LLGLGG',
  'LLGGLG',
  'LLGGGL',
  'LGLLGG',
  'LGGLLG',
  'LGGGLL',
  'LGLGLG',
  'LGLGGL',
  'LGGLGL',
];

/** The 95 modules (1 = bar) of an EAN-13 symbol. */
export function ean13Modules(code: string): string {
  if (!isValidEan13(code)) throw new Error('Not a valid EAN-13');
  const digits = code.split('').map(Number);
  const parity = PARITY[digits[0]!]!;
  let bits = '101';
  for (let i = 1; i <= 6; i++) bits += (parity[i - 1] === 'L' ? L : G)[digits[i]!]!;
  bits += '01010';
  for (let i = 7; i <= 12; i++) bits += R[digits[i]!]!;
  bits += '101';
  return bits;
}

/**
 * EAN-13 as an SVG string (bars plus human-readable digits). Width is in modules, so it
 * scales cleanly in print: set the element's CSS width to the label size.
 */
export function ean13Svg(code: string, opts: { height?: number; showText?: boolean } = {}): string {
  const bits = ean13Modules(code);
  const quiet = 9;
  const height = opts.height ?? 50;
  const showText = opts.showText ?? true;
  const textHeight = showText ? 9 : 0;
  const width = bits.length + quiet * 2;
  const guards = new Set([0, 1, 2, 45, 46, 47, 48, 49, 92, 93, 94]);
  const rects: string[] = [];
  let i = 0;
  while (i < bits.length) {
    if (bits[i] === '1') {
      let j = i;
      while (j < bits.length && bits[j] === '1') j++;
      const tall = guards.has(i) && showText;
      rects.push(
        `<rect x="${i + quiet}" y="0" width="${j - i}" height="${tall ? height + 4 : height}"/>`,
      );
      i = j;
    } else i++;
  }
  const text = showText
    ? `<g font-family="monospace" font-size="8" text-anchor="middle">` +
      `<text x="${quiet - 4}" y="${height + textHeight}">${code[0]}</text>` +
      `<text x="${quiet + 24}" y="${height + textHeight}" textLength="38">${code.slice(1, 7)}</text>` +
      `<text x="${quiet + 71}" y="${height + textHeight}" textLength="38">${code.slice(7)}</text>` +
      `</g>`
    : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height + textHeight + 2}" ` +
    `role="img" aria-label="Barcode ${code}"><rect width="100%" height="100%" fill="#fff"/>` +
    `<g fill="#000">${rects.join('')}</g>${text}</svg>`
  );
}
