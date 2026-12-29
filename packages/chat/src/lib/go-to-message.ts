import type { FocusMessageRequest } from "../types"

/** A bounded search backwards through history for the message an artifact came from. */
export const GO_TO_MESSAGE_MAX_PAGES = 25

/** How long the controller lets a finished page commit to the view before it looks again. */
const SETTLE_MS = 50

export interface GoToMessageView {
  /** Whether the transcript still has pages before the oldest loaded one. */
  hasEarlier(): boolean
  /** True while an earlier page is being read, whoever asked for it. */
  isLoadingEarlier(): boolean
  /** Reads one earlier page through the same pager that scrolling up uses. */
  loadEarlier(): Promise<void> | void
  /**
   * Opens the transcript at the message itself, however far back; false when it can't, and the search reads
   * earlier pages instead.
   */
  openAt?(uid: string): Promise<boolean>
  /** Asks the chat to show the message; its answer arrives through `result`. */
  focus(request: FocusMessageRequest): void
  /** Called once when the message could not be reached, after the bounded search. */
  missing(): void
  /** Called whenever the search starts or ends, for the visible "Loading earlier messages" state. */
  seeking(active: boolean): void
}

export interface GoToMessageOptions {
  align?: FocusMessageRequest["align"]
  /** Pages to read at most. Raise it for a message known to exist, however far back. */
  maxPages?: number
}

interface Search {
  uid: string
  align: FocusMessageRequest["align"]
  maxPages: number
  pages: number
  /** Whether the transcript was opened at the message, and how often the chat was asked since. */
  opened?: boolean
  asked?: number
}

/**
 * Go to a message that may be outside the rendered window or the loaded pages: ask the chat to
 * centre it, and when the chat answers "not loaded" open the transcript there. A host that can't do that
 * reads one earlier page and asks again, at most `maxPages` times. Framework-free so the loop can be exercised deterministically.
 */
export class GoToMessageController {
  private nonce = 0
  private search: Search | null = null
  private timer: ReturnType<typeof setTimeout> | null = null

  private readonly view: GoToMessageView
  private readonly maxPages: number
  private readonly schedule: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>
  private readonly unschedule: (handle: ReturnType<typeof setTimeout>) => void

  constructor(
    view: GoToMessageView,
    maxPages: number = GO_TO_MESSAGE_MAX_PAGES,
    schedule: (callback: () => void, ms: number) => ReturnType<typeof setTimeout> = (callback, ms) => setTimeout(callback, ms),
    unschedule: (handle: ReturnType<typeof setTimeout>) => void = handle => clearTimeout(handle),
  ) {
    this.view = view
    this.maxPages = maxPages
    this.schedule = schedule
    this.unschedule = unschedule
  }

  /** The nonce of the request the chat is currently expected to answer. */
  get currentNonce(): number {
    return this.nonce
  }

  get active(): boolean {
    return this.search !== null
  }

  go(uid: string, { align, maxPages = this.maxPages }: GoToMessageOptions = {}): void {
    this.stopTimer()
    this.search = { uid, align, maxPages, pages: 0 }
    this.ask()
  }

  /** The chat's answer to the latest request. Stale answers are ignored. */
  result(answer: { uid: string; nonce: number; found: boolean }): void {
    const search = this.search
    if (!search || answer.nonce !== this.nonce || answer.uid !== search.uid) return
    if (answer.found) {
      this.finish()
      return
    }
    if (search.opened === undefined && this.view.openAt) {
      this.open(search)
      return
    }
    if (search.opened) {
      // The page holds it and the chat may be one render behind; past that, nothing shows this message.
      search.asked = (search.asked ?? 0) + 1
      if (search.asked < 3) this.resumeSoon(search)
      else {
        this.finish()
        this.view.missing()
      }
      return
    }
    this.readEarlier(search)
  }

  /** The conversation changed or the view went away: nothing to find any more. */
  cancel(): void {
    this.stopTimer()
    if (this.search) this.finish()
  }

  private ask(): void {
    const search = this.search
    if (!search) return
    this.nonce += 1
    this.view.focus({ uid: search.uid, nonce: this.nonce, ...(search.align ? { align: search.align } : {}) })
  }

  private open(search: Search): void {
    search.opened = false
    this.view.seeking(true)
    this.view.openAt!(search.uid).catch(() => false).then(opened => {
      if (this.search !== search) return
      search.opened = opened
      // At once: the chat then places the message in the very render that shows its page.
      this.ask()
    })
  }

  private readEarlier(search: Search): void {
    if (search.pages >= search.maxPages || !this.view.hasEarlier()) {
      this.finish()
      this.view.missing()
      return
    }
    search.pages += 1
    this.view.seeking(true)
    // The pager refuses a second read while one is running, so a refused read costs nothing:
    // `resume` waits for the running read instead of counting another page.
    Promise.resolve(this.view.loadEarlier()).catch(() => {}).then(() => this.resumeSoon(search))
  }

  private resumeSoon(search: Search): void {
    this.stopTimer()
    this.timer = this.schedule(() => {
      this.timer = null
      if (this.search !== search) return
      if (this.view.isLoadingEarlier()) {
        this.resumeSoon(search)
        return
      }
      this.ask()
    }, SETTLE_MS)
  }

  private stopTimer(): void {
    if (this.timer !== null) this.unschedule(this.timer)
    this.timer = null
  }

  private finish(): void {
    this.search = null
    this.view.seeking(false)
  }
}
