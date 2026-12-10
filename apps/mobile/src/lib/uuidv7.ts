/**
 * UUID version 7 (RFC 9562): 48-bit Unix milliseconds, then random bits. Used for
 * Idempotency-Key headers, so a retried stock movement is recorded once, and the keys sort by
 * time in server logs. `randomBytes` is injected so tests are deterministic; the app passes
 * expo-crypto's getRandomValues.
 */
export function uuidv7(randomBytes: (n: number) => Uint8Array, now: number = Date.now()): string {
  if (!Number.isSafeInteger(now) || now < 0) throw new RangeError('Invalid timestamp');
  const bytes = new Uint8Array(16);
  const rand = randomBytes(10);
  if (rand.length !== 10) throw new RangeError('randomBytes must return 10 bytes');
  let ms = now;
  for (let i = 5; i >= 0; i--) {
    bytes[i] = ms % 256;
    ms = Math.floor(ms / 256);
  }
  bytes.set(rand, 6);
  bytes[6] = 0x70 | (bytes[6]! & 0x0f); // version 7
  bytes[8] = 0x80 | (bytes[8]! & 0x3f); // RFC 9562 variant
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Milliseconds since the Unix epoch stored in a v7 UUID. */
export function uuidv7Time(id: string): number {
  return parseInt(id.replace(/-/g, '').slice(0, 12), 16);
}
