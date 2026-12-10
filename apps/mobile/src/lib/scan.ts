/** Cleans a scanned or typed code: trims, drops spaces and control characters, max 64 chars. */
export function normalizeCode(raw: string): string | null {
  let out = '';
  for (const ch of raw) {
    const c = ch.codePointAt(0) ?? 0;
    if (c <= 0x20 || c === 0x7f) continue;
    out += ch;
  }
  if (out.length === 0 || out.length > 64) return null;
  return out;
}

/**
 * The camera reports the same barcode many times a second while it is in view. Accept a code
 * only when it differs from the last one, or the same code after a pause (so scanning two
 * identical boxes one after another still counts twice).
 */
export function createScanGate(windowMs = 1500) {
  let last: { code: string; at: number } | null = null;
  return (code: string, now: number = Date.now()): boolean => {
    if (last && last.code === code && now - last.at < windowMs) {
      last = { code, at: now };
      return false;
    }
    last = { code, at: now };
    return true;
  };
}
