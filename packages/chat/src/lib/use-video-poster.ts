import { useEffect, useState } from "react"
import { createVideoPosterStore } from "./video-poster-store"

// Longer than the app shell's arrival motion, so a capture never competes with it.
const SETTLE_MS = 800
const CAPTURE_LIMIT_MS = 15_000

const posterStore = createVideoPosterStore({ capture: capturePoster, settle: settled })

function settled(requestedAt: number): Promise<void> {
  return new Promise(resolve => setTimeout(() => {
    if (typeof requestIdleCallback === "function") requestIdleCallback(() => resolve(), { timeout: 2000 })
    else resolve()
  }, Math.max(0, requestedAt + SETTLE_MS - performance.now())))
}

/** Resolves null when the video cannot be read: cross-origin without CORS, unsupported codec, too slow. */
function capturePoster(src: string, size: number, signal: AbortSignal): Promise<string | null> {
  return new Promise(resolve => {
    if (signal.aborted) return resolve(null)
    const video = document.createElement("video")
    video.muted = true
    video.preload = "auto"

    const finish = (poster: string | null) => {
      clearTimeout(limit)
      signal.removeEventListener("abort", stop)
      video.removeEventListener("error", stop)
      video.pause()
      video.removeAttribute("src")
      video.load()
      resolve(poster)
    }
    const stop = () => finish(null)
    const limit = setTimeout(stop, CAPTURE_LIMIT_MS)
    signal.addEventListener("abort", stop, { once: true })
    video.addEventListener("error", stop, { once: true })
    video.addEventListener("loadeddata", () => { if (!signal.aborted) video.currentTime = 0.1 }, { once: true })
    video.addEventListener("seeked", () => { if (!signal.aborted) finish(drawPoster(video, size)) }, { once: true })
    video.src = src
  })
}

function drawPoster(video: HTMLVideoElement, size: number): string | null {
  try {
    const canvas = document.createElement("canvas")
    canvas.width = size
    canvas.height = size
    const context = canvas.getContext("2d")
    if (!context) return null
    const width = video.videoWidth || size
    const height = video.videoHeight || size
    const scale = Math.max(size / width, size / height)
    context.drawImage(video, (size - width * scale) / 2, (size - height * scale) / 2, width * scale, height * scale)
    return canvas.toDataURL("image/jpeg", 0.7)
  } catch {
    return null
  }
}

/**
 * First-frame poster for a video URL, as a small JPEG data URL. Shared by the
 * chat Markdown video thumbnail and the Artifacts panel. `enabled` lets a caller
 * defer the download (for example until a tile scrolls into view). Null until a
 * frame is captured or when capture fails. A captured poster is kept for the
 * page's lifetime, so reopening a conversation shows it at once.
 */
export function useVideoPoster(src: string | undefined, size = 160, enabled = true): string | null {
  const key = src && enabled ? `${size}|${src}` : null
  const [captured, setCaptured] = useState<{ key: string; poster: string } | null>(null)

  useEffect(() => {
    if (!src || !key) return
    return posterStore.request(src, size, poster => setCaptured({ key, poster }))
  }, [key, size, src])

  if (!src || !key) return null
  return captured?.key === key ? captured.poster : posterStore.peek(src, size)
}
