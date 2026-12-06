/**
 * Cross-round-trip layer pixel bridge.
 *
 * A document's dirty-layer cache is a `WeakMap` keyed by the layer's
 * `ImagePipe` object identity. That is exactly right for live editing, but a
 * rendered pipeline object cannot cross a JSON boundary: `fromJSON` decodes new
 * pixels and rebuilds new pipelines, so a restored document starts with an empty
 * cache and re-runs every layer the first time it flattens.
 *
 * This module carries a document's rendered layer pixels over that boundary.
 * `toJSON` publishes whatever its cache already holds; `fromJSON` derives the
 * same keys from the serialized content — a fingerprint of the decoded source
 * bytes plus the layer's op list — and seeds the restored document's cache with
 * them. Restoring a saved document therefore re-runs no layer whose content did
 * not change, exactly as re-flattening the live document would not. Editing a
 * layer changes its key, so the edited layer is the only one that misses.
 *
 * Publishing happens only at serialization, so the store is scoped to documents
 * someone actually saved. It is bounded by bytes and drops least-recently-used
 * entries, so a long-lived process cannot accumulate stale pixels.
 *
 * @packageDocumentation
 * @internal
 */

import type { PixelData } from '../core/pixel'

/** Soft ceiling on published bytes; eviction keeps the store under it. */
const MAX_BYTES = 128 * 1024 * 1024

const entries = new Map<string, PixelData>()
let bytes = 0

/**
 * Fingerprints already computed for a source object. A pipeline's source
 * `PixelData` is a stable object, so a big image is hashed once rather than on
 * every serialization.
 */
const fingerprints = new WeakMap<PixelData, string>()

/**
 * @internal
 * A content fingerprint for a decoded source. Byte-identical sources produce
 * the same fingerprint on both sides of a round trip even though the
 * `PixelData` objects differ. Three independent 32-bit lanes plus the byte
 * length and dimensions make an accidental collision negligible.
 */
export function sourceFingerprint(source: PixelData): string {
  const memo = fingerprints.get(source)
  if (memo !== undefined) return memo
  const { data } = source
  let h1 = 0x811c9dc5
  let h2 = 0xcbf29ce4
  let h3 = 0x9e3779b9
  for (let i = 0; i < data.length; i++) {
    const b = data[i]!
    h1 = Math.imul(h1 ^ b, 0x01000193)
    h2 = Math.imul(h2 ^ (b + i), 0x85ebca6b)
    h3 = Math.imul(h3 ^ (b << ((i + 1) & 7)), 0xc2b2ae35)
  }
  const w = (n: number): string => (n >>> 0).toString(16)
  const print = `${String(data.length)}:${String(source.width)}x${String(source.height)}:${w(h1)}${w(h2)}${w(h3)}`
  fingerprints.set(source, print)
  return print
}

/** @internal The bridge key for one layer: its source content plus its ops. */
export function layerCacheKey(source: PixelData, opsKey: string): string {
  return `${sourceFingerprint(source)}|${opsKey}`
}

/**
 * @internal
 * Publish cached layer pixels keyed by `layerCacheKey`, so a document restored
 * from the same serialized content can seed its cache with them. Pixels are
 * stored by reference — the publishing document's own cache holds them, so
 * nothing is copied.
 */
export function publishLayerPixels(pairs: Iterable<readonly [string, PixelData]>): void {
  for (const [key, pixels] of pairs) {
    const existing = entries.get(key)
    if (existing) {
      bytes -= existing.data.byteLength
      entries.delete(key)
    }
    entries.set(key, pixels)
    bytes += pixels.data.byteLength
  }
  trim()
}

/**
 * @internal The published pixels for `key`, or `undefined`. Refreshes recency
 * so an entry about to be reused is not the next to go.
 */
export function recallLayerPixels(key: string): PixelData | undefined {
  const hit = entries.get(key)
  if (!hit) return undefined
  entries.delete(key)
  entries.set(key, hit)
  return hit
}

/** Evict least-recently-used entries until the byte budget is met. */
function trim(): void {
  for (const [key, value] of entries) {
    if (bytes <= MAX_BYTES) break
    entries.delete(key)
    bytes -= value.data.byteLength
  }
}
