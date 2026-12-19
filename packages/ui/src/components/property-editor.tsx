import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react"
import { useUiText } from "../ui-messages"
import { cn } from "../utils"
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "./popover"
import { Input } from "./input"
import {
  dragThreshold,
  formatScrubValue,
  parseScrubText,
  scrubDigits,
  scrubDragValue,
  scrubFraction,
  scrubKeyAction,
  scrubStepValue,
  type ScrubModel,
  type ScrubScale,
} from "./property-scrub-core"

/*
 * Inspector fields, filled and borderless: a field is a soft overlay fill, with an outline only
 * while it has keyboard focus. Purple marks a chosen value or the main action, never state; an
 * unsaved field shows a small gold dot before its label. No hairlines, no side stripes.
 */

/** The filled field every value control shares. */
const field = cn(
  "relative flex h-6 min-w-0 items-center overflow-hidden rounded-md bg-overlay-6 px-2 text-[11px] text-foreground tabular-nums",
  "transition-colors hover:bg-overlay-10 motion-reduce:transition-none pointer-coarse:h-8",
)
/** Keyboard focus: an outline outside the field, nothing else. (outline-none clears the style, so set it back.) */
/** A read-only value on the field grid: same box and padding, no fill. Filled means editable. */
const readOnlyCell = "flex h-6 min-w-0 items-center px-2 text-[11px] text-text-muted tabular-nums pointer-coarse:h-8"
const focusRing = "outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"

/** A compact label-and-value row for inspector and property surfaces. */
export function PropertyRow({
  label, readOnly, changed, className, children,
}: {
  label: string
  readOnly?: boolean
  /** The field holds an edit that is not saved yet: a gold dot before the label, and the same in words for screen readers. */
  changed?: boolean
  className?: string
  children: ReactNode
}) {
  const labelId = useId()
  const { t } = useUiText()
  return (
    <div data-slot="property-row" data-changed={changed || undefined} role="group" aria-labelledby={labelId}
      className={cn("grid min-h-7 grid-cols-[minmax(4rem,30%)_minmax(0,1fr)] items-center gap-2", className)}>
      <span id={labelId} data-slot="property-row-label"
        className="relative flex min-w-0 items-center gap-1.5 text-[11px] leading-tight text-text-muted">
        {/* Hangs in the gutter so a label does not move when its field changes. */}
        {changed && <span aria-hidden="true" data-slot="property-row-changed"
          className="absolute top-1/2 right-[calc(100%+0.25rem)] size-1.5 -translate-y-1/2 rounded-full bg-status-unsaved" />}
        {label}
        {changed && <span className="sr-only"> {t("propertyUnsaved")}</span>}
        {readOnly && <i className="ph-bold ph-lock-simple text-[10px] text-text-disabled" role="img" aria-label={t("propertyReadOnly")} />}
      </span>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

interface PropertyNumberInputProps {
  label: string
  value: number
  onCommit: (value: number) => void
  path?: string
  min?: number
  max?: number
  step?: number | "any"
  precision?: number
  unit?: string
  className?: string
}

/** A number typed into a filled field. Commit with Enter or blur, discard with Escape. */
export function PropertyNumberInput(props: PropertyNumberInputProps) {
  return (
    <div data-slot="property-number" className={cn(field, "gap-1 has-[input:focus-visible]:outline-solid has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-1 has-[input:focus-visible]:outline-ring", props.className)}>
      <NumberDraft {...props} />
    </div>
  )
}

function NumberDraft({
  label, value, onCommit, path, min, max, step = "any", precision = 4, unit,
}: PropertyNumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null)
  function commit() {
    if (draft === null) return
    const number = draft.trim() === "" ? NaN : Number(draft)
    setDraft(null)
    if (!Number.isFinite(number)) return
    const next = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, number))
    if (next !== value) onCommit(next)
  }
  return <>
    <input type="number" aria-label={label} data-setting-path={path} data-setting-value={path} min={min} max={max} step={step}
      className="h-full w-full min-w-0 appearance-none bg-transparent p-0 text-right text-[11px] tabular-nums outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      value={draft ?? String(Number(value.toFixed(precision)))}
      onChange={(event) => setDraft(event.target.value)}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault()
          commit()
        } else if (event.key === "Escape" && draft !== null) {
          event.preventDefault()
          event.stopPropagation()
          setDraft(null)
        }
      }} />
    {unit && <span className="shrink-0 text-[10px] whitespace-nowrap text-text-muted">{unit}</span>}
  </>
}

const axisColors = ["text-red-700 dark:text-red-300", "text-green-700 dark:text-green-300", "text-blue-700 dark:text-blue-300"]

/** One filled cell per editable channel; read-only channels are plain muted text on the same grid. */
export function PropertyVector({
  label, values, channels, pathPrefix, paths, precision = 4, unit, onChange,
}: {
  label: string
  values: readonly number[]
  channels: readonly string[]
  pathPrefix?: string
  paths?: readonly string[]
  precision?: number
  unit?: string
  onChange?: (index: number, value: number) => void
}) {
  return (
    <div data-slot="property-vector" data-read-only={!onChange || undefined}
      className="grid min-w-0 gap-1"
      style={{ gridTemplateColumns: "repeat(" + channels.length + ", minmax(0, 1fr))" }}>
      {channels.map((channel, index) => {
        const path = paths?.[index] ?? (pathPrefix && pathPrefix + "." + channel.toLowerCase())
        const name = label + " " + channel
        const value = values[index] ?? 0
        const axis = <span aria-hidden="true" className={cn("shrink-0 text-[10px] font-medium",
          onChange ? axisColors[index] ?? "text-text-muted" : "text-text-disabled")}>{channel}</span>
        return onChange ? (
          <div key={channel} className={cn(field, "gap-1 px-1.5 has-[input:focus-visible]:outline-solid has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-1 has-[input:focus-visible]:outline-ring")}>
            {axis}
            <NumberDraft label={name} value={value} path={path} precision={precision} onCommit={(next) => onChange(index, next)} />
          </div>
        ) : (
          <div key={channel} className={cn(readOnlyCell, "gap-1 px-1.5")}>
            {axis}
            <span aria-label={name} title={String(value)} data-setting-path={path}
              className="ml-auto min-w-0 truncate">
              {Number(value.toFixed(precision))}{unit}
            </span>
          </div>
        )
      })}
    </div>
  )
}

export type { ScrubScale } from "./property-scrub-core"

export interface PropertyScrubProps {
  /** Accessible name, also the typing field's name. */
  label: string
  value: number
  /** Lowest value. Leave it open (-Infinity) only with a `scale`, which then gives the track. */
  min: number
  /** Highest value. Leave it open (Infinity) only with a `scale`, which then gives the track. */
  max: number
  /** Keys and drags move by this (Shift by a tenth). Defaults to a hundredth of the range. */
  step?: number
  /** Decimal places kept and shown. Defaults to what the fine step needs. */
  digits?: number
  unit?: string
  /** A different track (logarithmic, say): the fill, drags and keys follow it; the value is shown and typed. */
  scale?: ScrubScale
  path?: string
  disabled?: boolean
  /** Every change: each drag movement, key, or typed value. */
  onValueChange: (value: number) => void
  /** The end of a change: drag released, a key, a typed value committed. */
  onValueCommitted?: (value: number) => void
  className?: string
}

interface Drag {
  pointerId: number
  originX: number
  originValue: number
  startValue: number
  fine: boolean
  moving: boolean
  last: number
}

/**
 * A number whose field is its slider: a primary fill shows where the value sits, the value and unit
 * stay readable on top. Drag sideways to change it (Shift for fine), click or press Enter to type,
 * arrows to step (Shift for fine, Page keys for ten steps, Home and End for the ends).
 */
export function PropertyScrub({
  label, value, min, max, step, digits, unit, scale, path, disabled, onValueChange, onValueCommitted, className,
}: PropertyScrubProps) {
  const model: ScrubModel = { min, max, step, digits, scale }
  const places = scrubDigits(model)
  const [live, setLive] = useState<number | null>(null)
  const [draft, setDraftState] = useState<{ text: string; select: boolean } | null>(null)
  // Mirrors the draft synchronously, so a blur that follows Enter or Escape finds it already closed.
  const draftNow = useRef(draft)
  const setDraft = (next: { text: string; select: boolean } | null) => {
    draftNow.current = next
    setDraftState(next)
  }
  const drag = useRef<Drag | null>(null)
  const slider = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const refocus = useRef(false)

  const shown = live ?? value
  const text = formatScrubValue(shown, places)
  const percent = scrubFraction(shown, model) * 100

  useLayoutEffect(() => {
    if (draft === null) {
      if (refocus.current) slider.current?.focus()
      refocus.current = false
      return
    }
    const element = input.current
    if (!element || document.activeElement === element) return
    element.focus()
    if (draft.select) element.select()
    else element.setSelectionRange(element.value.length, element.value.length)
  }, [draft])

  function endDrag(element: HTMLElement, revert: boolean) {
    const current = drag.current
    if (!current) return
    drag.current = null
    if (element.hasPointerCapture(current.pointerId)) element.releasePointerCapture(current.pointerId)
    setLive(null)
    if (!current.moving) return
    if (revert) {
      if (current.last !== current.startValue) onValueChange(current.startValue)
    } else if (current.last !== current.startValue) {
      onValueCommitted?.(current.last)
    }
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (disabled || event.button !== 0 || drag.current) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = {
      pointerId: event.pointerId, originX: event.clientX, originValue: value, startValue: value,
      fine: event.shiftKey, moving: false, last: value,
    }
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    if (!current.moving) {
      if (Math.abs(event.clientX - current.originX) < dragThreshold(event.pointerType)) return
      current.moving = true
    }
    if (event.shiftKey !== current.fine) {
      // Shift pressed or released mid-drag: carry on from here at the new speed, without a jump.
      current.fine = event.shiftKey
      current.originX = event.clientX
      current.originValue = current.last
    }
    const width = event.currentTarget.getBoundingClientRect().width
    const next = scrubDragValue(model, current.originValue, event.clientX - current.originX, width, current.fine)
    if (next === current.last) return
    current.last = next
    setLive(next)
    onValueChange(next)
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    const clicked = !current.moving
    endDrag(event.currentTarget, false)
    if (clicked) setDraft({ text: formatScrubValue(value, places), select: true })
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled) return
    if (event.key === "Escape" && drag.current?.moving) {
      event.preventDefault()
      event.stopPropagation()
      endDrag(event.currentTarget, true)
      return
    }
    const action = scrubKeyAction(event.key, event.shiftKey)
    if (action) {
      event.preventDefault()
      if (drag.current) return
      const next = scrubStepValue(model, value, action)
      if (next !== value) {
        onValueChange(next)
        onValueCommitted?.(next)
      }
      return
    }
    if (event.key === "Enter" || event.key === "F2") {
      event.preventDefault()
      setDraft({ text: formatScrubValue(value, places), select: true })
    } else if (!event.ctrlKey && !event.metaKey && !event.altKey && /^[-+.,\d]$/.test(event.key)) {
      // Typing a number starts with that character, as in a spreadsheet cell.
      event.preventDefault()
      setDraft({ text: event.key, select: false })
    }
  }

  function finishTyping(commit: boolean, returnFocus: boolean) {
    const typed = draftNow.current
    if (typed === null) return
    refocus.current = returnFocus
    setDraft(null)
    if (!commit) return
    const next = parseScrubText(typed.text, model, unit)
    if (next === null || next === value) return
    onValueChange(next)
    onValueCommitted?.(next)
  }

  if (draft !== null) {
    return (
      <div data-slot="property-scrub" data-editing="" className={cn(field, "gap-1 outline-solid outline-2 outline-offset-1 outline-ring hover:bg-overlay-6", className)}>
        <input ref={input} type="text" inputMode="decimal" aria-label={label} data-setting-path={path}
          className="h-full w-full min-w-0 bg-transparent p-0 text-right text-[11px] tabular-nums outline-none"
          value={draft.text}
          onChange={(event) => setDraft({ text: event.target.value, select: false })}
          onBlur={() => finishTyping(true, false)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault()
              finishTyping(true, true)
            } else if (event.key === "Escape") {
              event.preventDefault()
              event.stopPropagation()
              finishTyping(false, true)
            }
          }} />
        {unit && <span className="shrink-0 text-text-muted">{unit}</span>}
      </div>
    )
  }

  return (
    <div ref={slider} data-slot="property-scrub" data-setting-path={path} data-dragging={live !== null || undefined}
      data-disabled={disabled || undefined}
      role="slider" tabIndex={disabled ? -1 : 0} aria-label={label} aria-orientation="horizontal"
      aria-valuemin={Number.isFinite(min) ? min : undefined} aria-valuemax={Number.isFinite(max) ? max : undefined}
      aria-valuenow={shown} aria-valuetext={unit ? text + " " + unit : text} aria-disabled={disabled || undefined}
      className={cn(field, focusRing, "cursor-ew-resize touch-pan-y select-none",
        disabled && "cursor-default opacity-50 hover:bg-overlay-6", className)}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
      onPointerCancel={(event) => endDrag(event.currentTarget, true)}
      onLostPointerCapture={(event) => endDrag(event.currentTarget, false)}
      onKeyDown={onKeyDown}>
      <span aria-hidden="true" data-slot="property-scrub-fill"
        className="absolute inset-y-0 left-0 bg-primary-a20 transition-[width] duration-100 motion-reduce:transition-none"
        style={{ width: percent + "%", transitionDuration: live !== null ? "0ms" : undefined }} />
      <span aria-hidden="true" data-slot="property-scrub-marker"
        className="absolute inset-y-1 w-0.5 rounded-full bg-primary transition-[left] duration-100 motion-reduce:transition-none"
        style={{ left: "calc(" + percent + "% - " + (percent / 50) + "px)", transitionDuration: live !== null ? "0ms" : undefined }} />
      <span className="relative ml-auto truncate">
        {text}{unit && <span className="ml-0.5 text-text-muted">{unit}</span>}
      </span>
    </div>
  )
}

export interface PropertySegmentedOption<T extends string> {
  value: T
  label: ReactNode
  /** Accessible name when the label is not text. */
  ariaLabel?: string
  title?: string
  disabled?: boolean
}

/**
 * Two or three short, mutually exclusive choices that are often flipped. The chosen one is raised,
 * not coloured: the panel surface in light mode, a lighter overlay than the track in dark mode. Arrow keys move the choice (radio group). For four or more, or long labels, use a Select.
 */
export function PropertySegmented<T extends string>({
  label, value, options, onValueChange, path, disabled, className,
}: {
  label: string
  value: T
  options: readonly (T | PropertySegmentedOption<T>)[]
  onValueChange: (value: T) => void
  path?: string
  disabled?: boolean
  className?: string
}) {
  const items = options.map((option): PropertySegmentedOption<T> =>
    typeof option === "string" ? { value: option, label: option } : option)
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  const enabled = (index: number) => !disabled && !items[index]?.disabled
  const selected = items.findIndex((item) => item.value === value)
  const tabStop = selected >= 0 && enabled(selected) ? selected : items.findIndex((_, index) => enabled(index))

  function move(from: number, direction: 1 | -1 | "first" | "last") {
    const order = items.map((_, index) => index)
    let candidates: number[]
    if (direction === "first") candidates = order
    else if (direction === "last") candidates = order.reverse()
    else candidates = order.map((_, k) => (from + direction * (k + 1) + items.length * 2) % items.length)
    const next = candidates.find(enabled)
    if (next === undefined || next === from) return
    buttons.current[next]?.focus()
    onValueChange(items[next].value)
  }

  return (
    <div data-slot="property-segmented" role="radiogroup" aria-label={label} aria-disabled={disabled || undefined}
      data-setting-path={path}
      className={cn("grid h-6 min-w-0 gap-0.5 rounded-md bg-overlay-6 p-0.5 pointer-coarse:h-8", className)}
      style={{ gridTemplateColumns: "repeat(" + items.length + ", minmax(0, 1fr))" }}>
      {items.map((item, index) => {
        const checked = item.value === value
        return (
          <button key={item.value} ref={(element) => { buttons.current[index] = element }}
            type="button" role="radio" aria-checked={checked} aria-label={item.ariaLabel} title={item.title}
            disabled={!enabled(index)} tabIndex={index === tabStop ? 0 : -1}
            data-slot="property-segmented-item" data-value={item.value} data-checked={checked || undefined}
            className={cn(
              "min-w-0 truncate rounded-[5px] px-1 text-[11px] transition-colors motion-reduce:transition-none",
              "outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50",
              checked ? "bg-surface-elevated font-medium text-contrast shadow-sm dark:bg-overlay-15" : "text-text-muted hover:text-foreground",
            )}
            onClick={() => { if (!checked) onValueChange(item.value) }}
            onKeyDown={(event) => {
              const direction = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1
                : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1
                : event.key === "Home" ? "first" : event.key === "End" ? "last" : null
              if (direction === null) return
              event.preventDefault()
              move(index, direction)
            }}>
            {item.label}
          </button>
        )
      })}
    </div>
  )
}

interface SliderScale {
  min: number
  max: number
  step: number
  toSlider: (value: number) => number
  fromSlider: (value: number) => number
}

const identity = (value: number) => value

/**
 * One range control with an exact value: a scrub field. A different slider scale can express
 * physical units; without limits, the track runs from 0 to 10 and typed values are not bounded.
 */
export function PropertyRange({
  label, value, onCommit, path, sliderPath, min, max, step, scale, unit, precision,
}: Omit<PropertyNumberInputProps, "className" | "step"> & {
  step: number
  scale?: SliderScale
  sliderPath?: string
}) {
  const track = scale ?? (min === undefined || max === undefined
    ? { min: min ?? 0, max: max ?? 10, step, toSlider: identity, fromSlider: identity }
    : undefined)
  return (
    <div data-slot="property-range" data-setting-path={sliderPath} className="min-w-0">
      <PropertyScrub label={label} value={value} path={path} min={min ?? -Infinity} max={max ?? Infinity}
        step={step} digits={precision} unit={unit} scale={track} onValueChange={onCommit} />
    </div>
  )
}

/** Swatch with a system colour picker and an optional application-specific channel editor. */
export function PropertyColor({
  label, hex, onChange, path, children,
}: {
  label: string
  hex: string
  onChange: (hex: string) => void
  path?: string
  children?: ReactNode
}) {
  const { t } = useUiText()
  return (
    <Popover>
      <PopoverTrigger render={<button type="button" aria-label={t("propertyEditColour", { label })} data-setting-path={path}
        data-slot="property-color" className={cn(field, focusRing, "w-full cursor-pointer gap-2 text-left")} />}>
        <span aria-hidden="true" data-setting-path={path && path + ".swatch"}
          className="size-3.5 shrink-0 rounded-full border border-overlay-20" style={{ backgroundColor: hex }} />
        <span className="truncate uppercase">{hex}</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 max-w-[calc(100vw-1rem)] p-3">
        <div className="flex items-center justify-between gap-2">
          <PopoverTitle>{label}</PopoverTitle>
          <Input aria-label={label + " picker"} type="color" value={hex} onChange={(event) => onChange(event.target.value)}
            className="h-7 w-11 cursor-pointer rounded-md p-0.5" />
        </div>
        {children}
      </PopoverContent>
    </Popover>
  )
}
