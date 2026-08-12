export function safeRandomUUID(): string {
  // 1) Preferred: native UUID implementation
  const anyCrypto = globalThis.crypto as any;
  const randomUUID: unknown = anyCrypto?.randomUUID;
  if (typeof randomUUID === 'function') {
    return randomUUID.call(anyCrypto);
  }

  // 2) UUID v4 from getRandomValues
  const getRandomValues: unknown = anyCrypto?.getRandomValues;
  if (typeof getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    (anyCrypto.getRandomValues as Function).call(anyCrypto, bytes);

    // Per RFC 4122 section 4.4
    bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
    bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant 10

    const hex = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  // 3) Last resort: not RFC-compliant, but avoids runtime crash
  return `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

