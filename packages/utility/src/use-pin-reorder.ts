import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { LONG_PRESS_MOVE_TOLERANCE, LONG_PRESS_MS } from "@redbamboo/ui"
import { useUiText } from "./localization"
import type { SwitcherApp } from "./app-switcher"
import { movePinned, planPinDrag, stepPinned, type PinDragPlan, type PinSlot } from "./app-menu-model"

// ── Reordering a row of pinned apps by dragging ──────────────────────────────
//
// One gesture hook serves the header bar and the dropdown's pin row.
//
// Mouse and pen: the press becomes a drag as soon as the pointer is PIN_DRAG_THRESHOLD_PX away
// from where it went down. Below that, releasing is the ordinary click that opens the app.
//
// Touch: one finger on a pin can mean four things. The timing keeps them apart and never races
// the context-menu host's own long-press (LONG_PRESS_MS, with LONG_PRESS_MOVE_TOLERANCE of slack):
//
//   0 .. PIN_DRAG_ARM_MS         moving past the tolerance is a scroll: the gesture is dropped.
//   PIN_DRAG_ARM_MS .. window end the pin lifts; moving past the tolerance starts a drag. That
//                                same move also cancels the host's long-press timer, which uses
//                                the same tolerance, so the sheet cannot open during a drag.
//   window end .. LONG_PRESS_MS  the pin settles back; the host opens its sheet at LONG_PRESS_MS.
//   release without moving       a click, which opens the app as before.
//
// The window ends PIN_DRAG_GUARD_MS before the host's timer so a move landing at the same instant
// as the sheet cannot start a drag under it. A platform long-press (Android's contextmenu, which
// can come before 500 ms) also ends the window: the host opens the sheet from it.
const PIN_DRAG_ARM_MS = 150
const PIN_DRAG_GUARD_MS = 40
const PIN_DRAG_WINDOW_END_MS = LONG_PRESS_MS - PIN_DRAG_GUARD_MS
const PIN_DRAG_THRESHOLD_PX = 4
/** After a drop, the click a browser may still send is not an open. */
const PIN_DRAG_CLICK_SUPPRESS_MS = 400
/** Matches the pins' transform transition in app-menu.css. */
const PIN_SETTLE_MS = 150
/** How far above or below the row a release still counts as dropping on it. */
const PIN_ROW_SLACK_PX = 28

export interface PinDropTarget {
  id: string
  position: "before" | "after"
}

export type PinPhase = "armed" | "dragging" | "settling"

interface PinReorderState {
  id: string
  phase: PinPhase
  offset: { x: number; y: number }
  /** The pin's new place: an indicator on a wrapping row, the live gap on a single row. */
  target: PinDropTarget | null
  /** Single row only: how far each other pin slides aside. */
  shifts: Record<string, number>
}

interface PinGesture {
  pointerId: number
  pointerType: string
  id: string
  button: HTMLButtonElement
  start: { x: number; y: number }
  phase: "pending" | "armed" | "dragging"
  target: PinDropTarget | null
  /** Set once a drag starts on a single row. */
  slots: PinSlot[] | null
  plan: PinDragPlan | null
  timers: number[]
  cleanup: () => void
}

/** How a pin looks while a gesture holds or drags it, and the handlers that start one. */
export interface PinDragView {
  phase?: PinPhase
  offset?: { x: number; y: number }
  /** A pin that slides aside to open the gap for the dragged one. */
  shift?: number
  /** Where the dragged pin would land, shown on this pin. */
  indicator?: "before" | "after" | null
  onPointerDown?: (event: React.PointerEvent<HTMLButtonElement>) => void
  /** Moves the pin one place; the keyboard's way to reorder. */
  onStep?: (direction: -1 | 1) => void
}

/** The pin nearest the pointer, and which side of it the dragged pin would land. */
export function pinDropTargetAt(container: HTMLElement, sourceId: string, x: number, y: number): PinDropTarget | null {
  let best: PinDropTarget | null = null
  let bestDistance = Infinity
  for (const pin of Array.from(container.querySelectorAll<HTMLElement>('[data-slot="app-pin"]'))) {
    const id = pin.dataset.appId
    if (!id || id === sourceId) continue
    const rect = pin.getBoundingClientRect()
    const centerX = rect.left + rect.width / 2
    const centerY = rect.top + rect.height / 2
    const distance = Math.hypot(x - centerX, y - centerY)
    if (distance < bestDistance) {
      bestDistance = distance
      best = { id, position: x < centerX ? "before" : "after" }
    }
  }
  return best
}

/** Each pin's resting box, from its untransformed size so a lifted (scaled) pin measures true. */
function measureSlots(container: HTMLElement): PinSlot[] {
  return Array.from(container.querySelectorAll<HTMLElement>('[data-slot="app-pin"]'))
    .filter((pin) => pin.dataset.appId)
    .map((pin) => {
      const rect = pin.getBoundingClientRect()
      return { id: pin.dataset.appId!, left: rect.left + rect.width / 2 - pin.offsetWidth / 2, width: pin.offsetWidth }
    })
}

function isSingleRow(container: HTMLElement): boolean {
  const tops = Array.from(container.querySelectorAll<HTMLElement>('[data-slot="app-pin"]')).map((pin) => pin.offsetTop)
  return tops.every((top) => Math.abs(top - tops[0]) < 2)
}

export interface UsePinReorderOptions {
  /** The pins on screen, in order. */
  shown: SwitcherApp[]
  pinnedIds: string[]
  onPinnedChange?: (ids: string[]) => void
  /**
   * "row": a single line, always (the header bar). "flow": may wrap (the dropdown); a mouse drag
   * on one line behaves like "row", anything else follows the pointer freely with an indicator.
   */
  layout: "row" | "flow"
}

export function usePinReorder({ shown, pinnedIds, onPinnedChange, layout }: UsePinReorderOptions) {
  const { t: uiText } = useUiText()
  const containerRef = useRef<HTMLElement | null>(null)
  const gestureRef = useRef<PinGesture | null>(null)
  const suppressClickUntil = useRef(0)
  const settleRef = useRef<{ timer: number; commit: () => void } | null>(null)
  const focusAfterMove = useRef<string | null>(null)
  const [view, setView] = useState<PinReorderState | null>(null)
  const [announcement, setAnnouncement] = useState("")
  const latest = useRef({ shown, pinnedIds, onPinnedChange })
  latest.current = { shown, pinnedIds, onPinnedChange }
  const canReorder = !!onPinnedChange && shown.length > 1

  /** Finishes a drop that is still settling: its reorder lands now rather than never. */
  const flushSettle = useCallback(() => {
    const settle = settleRef.current
    if (!settle) return
    settleRef.current = null
    window.clearTimeout(settle.timer)
    settle.commit()
  }, [])

  const endGesture = useCallback(() => {
    const gesture = gestureRef.current
    if (!gesture) return
    gestureRef.current = null
    gesture.timers.forEach((timer) => window.clearTimeout(timer))
    gesture.cleanup()
    setView(null)
  }, [])

  /** Lets the pins glide to `view`, then runs `commit` and clears the drag. */
  const settleTo = useCallback((next: PinReorderState, commit: () => void) => {
    gestureRef.current?.timers.forEach((timer) => window.clearTimeout(timer))
    const gesture = gestureRef.current
    gestureRef.current = null
    gesture?.cleanup()
    setView(next)
    settleRef.current = {
      timer: window.setTimeout(() => {
        settleRef.current = null
        commit()
        setView(null)
      }, PIN_SETTLE_MS),
      commit: () => {
        commit()
        setView(null)
      },
    }
  }, [])

  /** After Escape the button is still down: its release must not click through and open the app. */
  const swallowClickAfterRelease = useCallback(() => {
    const swallow = (event: MouseEvent) => {
      event.preventDefault()
      event.stopPropagation()
    }
    const stop = () => {
      window.removeEventListener("pointerup", release, true)
      window.removeEventListener("click", swallow, true)
    }
    // The click follows the release at once; one task later it is over (and no click came if the
    // release landed on another element).
    const release = () => { window.setTimeout(stop, 0) }
    window.addEventListener("click", swallow, true)
    window.addEventListener("pointerup", release, true)
  }, [])

  const cancelDrag = useCallback(() => {
    const gesture = gestureRef.current
    if (!gesture) return
    if (gesture.phase !== "dragging" || !gesture.slots) {
      endGesture()
      return
    }
    settleTo({ id: gesture.id, phase: "settling", offset: { x: 0, y: 0 }, target: null, shifts: {} }, () => {})
  }, [endGesture, settleTo])

  useEffect(() => () => {
    endGesture()
    flushSettle()
  }, [endGesture, flushSettle])

  // The reordered pin keeps keyboard focus: moving its element in the DOM can drop it.
  useLayoutEffect(() => {
    const id = focusAfterMove.current
    if (!id) return
    focusAfterMove.current = null
    const pin = Array.from(containerRef.current?.querySelectorAll<HTMLElement>('[data-slot="app-pin"]') ?? [])
      .find((el) => el.dataset.appId === id)
    pin?.focus({ preventScroll: true })
  }, [pinnedIds])

  // Once a pin is lifted a finger's moves are the drag's, not a scroll. Only a non-passive
  // touchmove can say so, and only before the browser has started scrolling, which the pending
  // phase guarantees by dropping the gesture on any earlier move.
  const onTouchMove = useCallback((event: TouchEvent) => {
    const phase = gestureRef.current?.phase
    if ((phase === "armed" || phase === "dragging") && event.cancelable) event.preventDefault()
  }, [])
  const attachContainer = useCallback((element: HTMLElement | null) => {
    containerRef.current = element
    element?.addEventListener("touchmove", onTouchMove, { passive: false })
    return () => {
      element?.removeEventListener("touchmove", onTouchMove)
      containerRef.current = null
    }
  }, [onTouchMove])

  const startGesture = (app: SwitcherApp) => (event: React.PointerEvent<HTMLButtonElement>) => {
    const touch = event.pointerType === "touch"
    if (!event.isPrimary || !canReorder || app.disabled) return
    if (!touch && event.button !== 0) return
    flushSettle()
    endGesture()
    const pointerId = event.pointerId
    const button = event.currentTarget
    const start = { x: event.clientX, y: event.clientY }

    /** Begins the drag proper: measures the row, and (for a mouse or pen) captures the pointer. */
    const beginDrag = (gesture: PinGesture) => {
      gesture.phase = "dragging"
      const container = containerRef.current
      if (container && (layout === "row" || (!touch && isSingleRow(container)))) gesture.slots = measureSlots(container)
      if (!touch) {
        try { button.setPointerCapture(pointerId) } catch { /* the pointer is already gone */ }
      }
    }

    const onMove = (move: PointerEvent) => {
      const gesture = gestureRef.current
      if (!gesture || move.pointerId !== pointerId) return
      const dx = move.clientX - start.x
      const dy = move.clientY - start.y
      const distance = Math.hypot(dx, dy)
      if (gesture.phase === "pending") {
        if (touch) {
          if (distance > LONG_PRESS_MOVE_TOLERANCE) endGesture()
          return
        }
        if (move.pointerType === "mouse" && move.buttons === 0) { endGesture(); return }
        if (distance <= PIN_DRAG_THRESHOLD_PX) return
        beginDrag(gesture)
      } else if (gesture.phase === "armed") {
        if (distance <= LONG_PRESS_MOVE_TOLERANCE) return
        beginDrag(gesture)
      }
      const container = containerRef.current
      if (!container) return
      if (gesture.slots) {
        const plan = planPinDrag(gesture.slots, gesture.id, dx)
        if (!plan) return
        const bar = container.getBoundingClientRect()
        const onRow = move.clientY >= bar.top - PIN_ROW_SLACK_PX && move.clientY <= bar.bottom + PIN_ROW_SLACK_PX
        const target = onRow && plan.target && movePinned(latest.current.pinnedIds, gesture.id, plan.target.id, plan.target.position)
          ? plan.target
          : null
        gesture.plan = plan
        gesture.target = target
        setView({ id: gesture.id, phase: "dragging", offset: { x: plan.offset, y: 0 }, target, shifts: onRow ? plan.shifts : {} })
        return
      }
      const target = pinDropTargetAt(container, gesture.id, move.clientX, move.clientY)
      gesture.target = target && movePinned(latest.current.pinnedIds, gesture.id, target.id, target.position) ? target : null
      setView({ id: gesture.id, phase: "dragging", offset: { x: dx, y: dy }, target: gesture.target, shifts: {} })
    }
    const onUp = (up: PointerEvent) => {
      const gesture = gestureRef.current
      if (!gesture || up.pointerId !== pointerId) return
      if (gesture.phase !== "dragging") {
        endGesture()
        return
      }
      suppressClickUntil.current = performance.now() + PIN_DRAG_CLICK_SUPPRESS_MS
      const { pinnedIds: ids, onPinnedChange: change } = latest.current
      const next = gesture.target ? movePinned(ids, gesture.id, gesture.target.id, gesture.target.position) : null
      const commit = () => { if (next) change?.(next) }
      if (gesture.slots && gesture.plan) {
        settleTo({
          id: gesture.id,
          phase: "settling",
          offset: { x: next ? gesture.plan.settleOffset : 0, y: 0 },
          target: null,
          shifts: next ? gesture.plan.shifts : {},
        }, commit)
        return
      }
      endGesture()
      commit()
    }
    const onCancel = (cancel: PointerEvent) => {
      if (cancel.pointerId === pointerId) cancelDrag()
    }
    // Escape puts everything back. It is the drag's own: the dropdown must not close under it.
    const onKeyDown = (key: KeyboardEvent) => {
      if (key.key !== "Escape" || gestureRef.current?.phase !== "dragging") return
      key.preventDefault()
      key.stopPropagation()
      if (!touch) swallowClickAfterRelease()
      cancelDrag()
    }
    const onBlur = () => cancelDrag()
    const onLostCapture = (lost: PointerEvent) => {
      if (lost.pointerId === pointerId) cancelDrag()
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    window.addEventListener("pointercancel", onCancel)
    window.addEventListener("keydown", onKeyDown, true)
    window.addEventListener("blur", onBlur)
    button.addEventListener("lostpointercapture", onLostCapture)

    const gesture: PinGesture = {
      pointerId,
      pointerType: event.pointerType,
      id: app.id,
      button,
      start,
      phase: "pending",
      target: null,
      slots: null,
      plan: null,
      timers: [],
      cleanup: () => {
        window.removeEventListener("pointermove", onMove)
        window.removeEventListener("pointerup", onUp)
        window.removeEventListener("pointercancel", onCancel)
        window.removeEventListener("keydown", onKeyDown, true)
        window.removeEventListener("blur", onBlur)
        button.removeEventListener("lostpointercapture", onLostCapture)
      },
    }
    if (touch) {
      gesture.timers.push(
        window.setTimeout(() => {
          if (gestureRef.current !== gesture || gesture.phase !== "pending") return
          gesture.phase = "armed"
          setView({ id: app.id, phase: "armed", offset: { x: 0, y: 0 }, target: null, shifts: {} })
        }, PIN_DRAG_ARM_MS),
        // Still holding without a drag: the press is the host's long-press now.
        window.setTimeout(() => {
          if (gestureRef.current === gesture && gesture.phase !== "dragging") endGesture()
        }, PIN_DRAG_WINDOW_END_MS),
      )
    }
    gestureRef.current = gesture
  }

  const step = (id: string, direction: -1 | 1) => {
    const { shown: apps, pinnedIds: ids, onPinnedChange: change } = latest.current
    if (!change || gestureRef.current?.phase === "dragging") return
    const shownIds = apps.map((app) => app.id)
    const next = stepPinned(ids, shownIds, id, direction)
    if (!next) return
    const order = next.filter((pinned) => shownIds.includes(pinned))
    focusAfterMove.current = id
    change(next)
    setAnnouncement(uiText("pinMovedTo", {
      v0: apps.find((app) => app.id === id)?.name ?? id,
      v1: order.indexOf(id) + 1,
      v2: order.length,
    }))
  }

  /** The drag view and handlers for one pin. */
  const pinView = (app: SwitcherApp): PinDragView => ({
    phase: view?.id === app.id ? view.phase : undefined,
    offset: view?.id === app.id ? view.offset : undefined,
    shift: view && view.id !== app.id ? view.shifts[app.id] : undefined,
    indicator: view?.target?.id === app.id ? view.target.position : null,
    onPointerDown: canReorder ? startGesture(app) : undefined,
    onStep: canReorder ? (direction) => step(app.id, direction) : undefined,
  })

  return {
    /** Attach to the element that holds the pins. */
    containerRef: attachContainer,
    /** Spread onto that element. */
    containerProps: {
      "data-reordering": view ? true : undefined,
      onContextMenu: (event: React.MouseEvent) => {
        // A drag owns the pointer: a late platform long-press must not open the sheet under it.
        // Before the drag starts, the long-press wins and the host opens the sheet.
        if (gestureRef.current?.phase === "dragging") event.preventDefault()
        else endGesture()
      },
    },
    pinView,
    /** True just after a drop, when the click a browser sends is not an open. */
    clickSuppressed: () => performance.now() < suppressClickUntil.current,
    /** Polite live-region text for the last keyboard move. */
    announcement,
  }
}
