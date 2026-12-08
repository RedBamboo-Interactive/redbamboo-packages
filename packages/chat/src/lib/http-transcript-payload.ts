import type { ToolFieldRef, TranscriptPayloadChunk, TranscriptPayloadRange, TranscriptPayloadRef } from "../types"

const contentRangePattern = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i
export const TOOL_FIELD_PREVIEW_BYTES = 32 * 1024

function rangeHeader(range: TranscriptPayloadRange): HeadersInit {
  return { Range: `bytes=${range.start}-${Math.max(range.start, range.end - 1)}` }
}

/** Shared HTTP Range implementation used by every Red Suite chat consumer. */
export async function fetchTranscriptPayload(
  url: string,
  ref: TranscriptPayloadRef,
  range: TranscriptPayloadRange,
  signal: AbortSignal,
): Promise<TranscriptPayloadChunk> {
  const response = await fetch(url, {
    credentials: "include",
    signal,
    headers: rangeHeader(range),
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { message?: string; error?: string } | null
    throw new Error(body?.message || body?.error || `Could not load output (${response.status})`)
  }

  const bytes = new Uint8Array(await response.arrayBuffer())
  const contentRange = response.headers.get("content-range")
  const match = contentRange?.match(contentRangePattern)
  const start = match ? Number(match[1]) : range.start
  const total = match ? Number(match[3]) : ref.length
  return { bytes, start, end: start + bytes.byteLength, total }
}

export class ToolFieldHttpError extends Error {
  readonly status: number

  constructor(status: number) {
    super(`Could not load tool detail (${status})`)
    this.status = status
  }
}

/** Both the HTTP reader and custom host adapters must return exactly this range. */
export function matchesToolFieldRange(
  ref: ToolFieldRef,
  range: TranscriptPayloadRange,
  { start, end, total }: Omit<TranscriptPayloadChunk, "bytes">,
): boolean {
  return Number.isSafeInteger(total) && (ref.length === undefined || total === ref.length)
    && start === range.start && end === Math.min(range.end, total) && end > start
}

/** Strict, bounded reader for the compact tool field endpoint. Offsets count UTF-8 bytes. */
export async function fetchToolField(
  url: string,
  ref: ToolFieldRef,
  range: TranscriptPayloadRange,
  signal: AbortSignal,
  request: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<TranscriptPayloadChunk> {
  if (!Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end)
      || range.start < 0 || range.end <= range.start || range.end - range.start > TOOL_FIELD_PREVIEW_BYTES) {
    throw new RangeError("Invalid tool field preview range")
  }
  const response = await request(url, {
    credentials: "include",
    cache: "no-store",
    signal,
    headers: rangeHeader(range),
  })
  const match = response.headers.get("content-range")?.match(contentRangePattern)
  const start = Number(match?.[1])
  const end = Number(match?.[2]) + 1
  const total = Number(match?.[3])
  const length = end - start
  const declaredLength = response.headers.get("content-length")
  if (response.status !== 206 || !response.body || !matchesToolFieldRange(ref, range, { start, end, total })
      || (declaredLength !== null && (!/^\d+$/.test(declaredLength) || Number(declaredLength) !== length))) {
    void response.body?.cancel().catch(() => {})
    throw new ToolFieldHttpError(response.status)
  }

  const bytes = new Uint8Array(length)
  const reader = response.body.getReader()
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener("abort", cancel, { once: true })
  let received = 0
  let complete = false
  try {
    while (true) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      if (done) break
      if (value.byteLength > length - received) throw new ToolFieldHttpError(response.status)
      bytes.set(value, received)
      received += value.byteLength
    }
    if (received !== length) throw new ToolFieldHttpError(response.status)
    complete = true
    return { bytes, start, end, total }
  } finally {
    if (!complete) cancel()
    signal.removeEventListener("abort", cancel)
    reader.releaseLock()
  }
}
