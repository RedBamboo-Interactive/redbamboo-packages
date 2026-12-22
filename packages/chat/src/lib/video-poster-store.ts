export type CapturePoster = (src: string, size: number, signal: AbortSignal) => Promise<string | null>

export interface VideoPosterStore {
  /** The captured poster, when this page already has it. */
  peek(src: string, size: number): string | null
  /** Ask for a poster. Returns a cancel function; a job nobody waits for any more is dropped. */
  request(src: string, size: number, onPoster: (poster: string) => void): () => void
}

interface PosterJob {
  key: string
  src: string
  size: number
  waiters: Set<(poster: string) => void>
  controller: AbortController
}

/**
 * Posters captured once per page and one at a time.
 *
 * A capture starts a hardware decoder, seeks and reads pixels back from the GPU.
 * Several at once, the moment a conversation opens, held the GPU long enough to
 * freeze the opening motion, and reopening the conversation did it all again.
 * `settle` holds captures back until the view that last asked has finished arriving.
 */
export function createVideoPosterStore({ capture, settle, limit = 200 }: {
  capture: CapturePoster
  /** Wait until the view that asked at `requestedAt` (performance.now()) has settled. */
  settle: (requestedAt: number) => Promise<void>
  limit?: number
}): VideoPosterStore {
  const posters = new Map<string, string>()
  const jobs = new Map<string, PosterJob>()
  let running = false
  let requestedAt = 0

  const remember = (key: string, poster: string) => {
    posters.delete(key)
    posters.set(key, poster)
    if (posters.size > limit) posters.delete(posters.keys().next().value!)
  }

  const run = async () => {
    if (running) return
    running = true
    try {
      while (jobs.size > 0) {
        let settledFor: number
        do {
          settledFor = requestedAt
          await settle(settledFor)
        } while (settledFor !== requestedAt)
        const job = jobs.values().next().value
        if (!job) break
        const poster = await capture(job.src, job.size, job.controller.signal).catch(() => null)
        // Cancelled meanwhile: the key may already belong to a newer job.
        if (jobs.get(job.key) !== job) continue
        jobs.delete(job.key)
        if (!poster) continue
        remember(job.key, poster)
        for (const waiter of job.waiters) waiter(poster)
      }
    } finally {
      running = false
    }
  }

  return {
    peek: (src, size) => posters.get(posterKey(src, size)) ?? null,
    request(src, size, onPoster) {
      const key = posterKey(src, size)
      const known = posters.get(key)
      if (known) {
        remember(key, known)
        onPoster(known)
        return () => {}
      }
      requestedAt = performance.now()
      let job = jobs.get(key)
      if (!job) {
        job = { key, src, size, waiters: new Set(), controller: new AbortController() }
        jobs.set(key, job)
      }
      const joined = job
      // Its own function, so two callers passing the same callback stay two waiters.
      const waiter = (poster: string) => onPoster(poster)
      joined.waiters.add(waiter)
      void run()
      return () => {
        joined.waiters.delete(waiter)
        if (joined.waiters.size > 0 || jobs.get(key) !== joined) return
        jobs.delete(key)
        joined.controller.abort()
      }
    },
  }
}

function posterKey(src: string, size: number): string {
  return `${size}|${src}`
}
