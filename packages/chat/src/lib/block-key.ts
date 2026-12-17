/*
 * No imports: hosts that are not React (a share worker, a C# exporter's tests) compute the same key from the same
 * source. Nova's NovaShareCards.HostBlockKey is a port of this function and must stay byte-for-byte equivalent.
 */

/**
 * A block's key within its message: a short FNV-1a hash of its authored source. It is the same live, after a
 * reload and whichever text part holds the block, because it depends on nothing but what the Agent wrote.
 * Two byte-identical blocks in one message share a key, which is right: they are the same card.
 */
export function hostBlockKey(source: string): string {
  let hash = 0x811c9dc5
  const text = source.replace(/\r\n/g, "\n").trim()
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, "0")
}
