export const DEFAULT_PUSH_TO_TALK_KEY = "F13"

const namedKeys = new Set([
  "Backspace", "Tab", "Enter", "Pause", "CapsLock", "PageUp", "PageDown",
  "End", "Home", "ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown",
  "PrintScreen", "Insert", "Delete", "ScrollLock",
])

export function normalizePushToTalkKey(value: string): string | null {
  const key = value.trim()
  const functionKey = /^f([1-9]|1[0-9]|2[0-4])$/i.exec(key)
  if (functionKey) return `F${functionKey[1]}`
  if (/^[a-z]$/i.test(key)) return key.toLowerCase()
  if (/^[0-9]$/.test(key)) return key
  return namedKeys.has(key) ? key : null
}

/**
 * The key a chat listens for: `null` turns push-to-talk off for that chat
 * (a pane without focus), `undefined` keeps the default key.
 */
export function resolvePushToTalkKey(key: string | null | undefined): string | null {
  return key === null ? null : key ?? DEFAULT_PUSH_TO_TALK_KEY
}

type KeyEventTarget = Pick<EventTarget, "addEventListener" | "removeEventListener">

/**
 * Listens on `target` (the window) for the push-to-talk key: press on keydown,
 * release on keyup. Auto-repeat and Shift are ignored. A `null` key installs
 * nothing. Returns the cleanup.
 */
export function listenForPushToTalkKey(
  target: KeyEventTarget,
  key: string | null,
  handlers: { press: () => void; release: () => void },
): () => void {
  if (key === null) return () => {}
  const onKeyDown = (event: Event) => {
    const keyEvent = event as KeyboardEvent
    if (keyEvent.key !== key || keyEvent.repeat || keyEvent.shiftKey) return
    keyEvent.preventDefault()
    handlers.press()
  }
  const onKeyUp = (event: Event) => {
    const keyEvent = event as KeyboardEvent
    if (keyEvent.key !== key || keyEvent.shiftKey) return
    keyEvent.preventDefault()
    handlers.release()
  }
  target.addEventListener("keydown", onKeyDown)
  target.addEventListener("keyup", onKeyUp)
  return () => {
    target.removeEventListener("keydown", onKeyDown)
    target.removeEventListener("keyup", onKeyUp)
  }
}
