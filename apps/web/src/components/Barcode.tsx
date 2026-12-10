import { ean13Modules, isValidEan13 } from '@ims/shared';

/**
 * EAN-13 drawn as SVG bars from @ims/shared's encoder. Codes that are not EAN-13 (for
 * example a supplier's alphanumeric code) are printed as text so the label is still useful.
 */
export function Barcode({ code, height = 40 }: { code: string | null; height?: number }) {
  if (!code) return <span className="muted small">No barcode</span>;
  if (!isValidEan13(code)) return <span className="barcode-text">{code}</span>;
  const bits = ean13Modules(code);
  const quiet = 9;
  const bars: { x: number; w: number }[] = [];
  for (let i = 0; i < bits.length;) {
    if (bits[i] === '1') {
      let j = i;
      while (bits[j] === '1') j++;
      bars.push({ x: i + quiet, w: j - i });
      i = j;
    } else i++;
  }
  const width = bits.length + quiet * 2;
  return (
    <svg
      className="barcode"
      viewBox={`0 0 ${width} ${height + 10}`}
      role="img"
      aria-label={`Barcode ${code}`}
      preserveAspectRatio="none"
    >
      <rect width={width} height={height + 10} fill="#fff" />
      {bars.map((b) => (
        <rect key={b.x} x={b.x} y={0} width={b.w} height={height} fill="#000" />
      ))}
      <text x={width / 2} y={height + 9} fontSize="9" textAnchor="middle" fontFamily="monospace">
        {code}
      </text>
    </svg>
  );
}
