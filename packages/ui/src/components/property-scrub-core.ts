// The value rules behind PropertyScrub, kept free of React so they can be tested on their own.
//
// A scrub field moves along a track. Without a scale the track is the value itself; with one, the
// track is a separate range (a logarithmic brightness, say) and `fromTrack` turns a position back
// into a value. Drags and arrow keys move along the track and snap to its step; typed values are
// read in value space. Every result is clamped to the value limits and rounded to `digits`.

/** A different track for the field: the fill, drags and keys work on it; the value is shown and typed. */
export interface ScrubScale {
  min: number
  max: number
  step: number
  toSlider: (value: number) => number
  fromSlider: (position: number) => number
}

export interface ScrubModel {
  /** Lowest value; -Infinity leaves it open (then a scale gives the track). */
  min: number
  /** Highest value; Infinity leaves it open (then a scale gives the track). */
  max: number
  /** Value step for keys and drags. Without a scale, defaults to a hundredth of the range. */
  step?: number
  /** Decimal places kept. Defaults to what the fine step needs. */
  digits?: number
  scale?: ScrubScale
}

interface Track {
  min: number
  max: number
  step: number
  to: (value: number) => number
  from: (position: number) => number
}

const identity = (value: number) => value

function track(model: ScrubModel): Track {
  if (model.scale) {
    const { min, max, step, toSlider, fromSlider } = model.scale
    return { min, max, step: positive(step, (max - min) / 100), to: toSlider, from: fromSlider }
  }
  return { min: model.min, max: model.max, step: positive(model.step, (model.max - model.min) / 100), to: identity, from: identity }
}

function positive(step: number | undefined, fallback: number): number {
  if (step !== undefined && Number.isFinite(step) && step > 0) return step
  return Number.isFinite(fallback) && fallback > 0 ? fallback : 1
}

/** Decimal places a step needs: 0.01 → 2, 0.005 → 3, 5 → 0. */
export function decimalsOf(step: number): number {
  if (!Number.isFinite(step) || Number.isInteger(step)) return 0
  const text = String(step)
  const exponent = /e-(\d+)$/.exec(text)
  if (exponent) {
    const mantissa = text.slice(0, exponent.index).split(".")[1] ?? ""
    return Number(exponent[1]) + mantissa.length
  }
  return Math.min(12, text.split(".")[1]?.length ?? 0)
}

/** The Shift step: a tenth, except that whole-number steps stay whole (never below 1). */
export function fineStep(step: number): number {
  if (Number.isInteger(step) && step >= 1) return Math.max(1, Math.floor(step / 10))
  return step / 10
}

/** Decimal places kept when none are given: enough for the fine step, so Shift is never rounded away. */
export function scrubDigits(model: ScrubModel): number {
  if (model.digits !== undefined) return Math.max(0, Math.min(12, Math.floor(model.digits)))
  return decimalsOf(fineStep(positive(model.step, track(model).step)))
}

/** Clamp to the limits; not a number reads as 0 (clamped). */
export function clampValue(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isNaN(value) ? 0 : value))
}

/** Round to a number of decimal places without float noise (0.1 + 0.2 → 0.3). */
export function roundToDigits(value: number, digits: number): number {
  if (!Number.isFinite(value)) return value
  const rounded = Number(value.toFixed(Math.max(0, Math.min(100, digits))))
  return Object.is(rounded, -0) ? 0 : rounded
}

/** Snap to the step grid that starts at `origin`. */
export function snapToStep(value: number, step: number, origin: number): number {
  if (!(step > 0)) return value
  return origin + Math.round((value - origin) / step) * step
}

/** Clamp and round a value in value space: every result the field reports goes through here. */
export function finishValue(value: number, model: ScrubModel): number {
  return clampValue(roundToDigits(clampValue(value, model.min, model.max), scrubDigits(model)), model.min, model.max)
}

function fromPosition(position: number, model: ScrubModel, t: Track): number {
  return finishValue(t.from(clampValue(position, Math.min(t.min, t.max), Math.max(t.min, t.max))), model)
}

/** Where the fill ends, 0 to 1. */
export function scrubFraction(value: number, model: ScrubModel): number {
  const t = track(model)
  const span = t.max - t.min
  if (!(span > 0)) return 0
  return clampValue((t.to(value) - t.min) / span, 0, 1)
}

/**
 * The value after a horizontal drag of `deltaPx` across a field `widthPx` wide that started at
 * `startValue`. The whole width covers the whole track; `fine` (Shift) moves ten times slower and
 * snaps to the fine step.
 */
export function scrubDragValue(model: ScrubModel, startValue: number, deltaPx: number, widthPx: number, fine = false): number {
  const t = track(model)
  const width = widthPx > 0 ? widthPx : 1
  const step = fine ? fineStep(t.step) : t.step
  const start = clampValue(t.to(startValue), Math.min(t.min, t.max), Math.max(t.min, t.max))
  const moved = start + (deltaPx / width) * (t.max - t.min) * (fine ? 0.1 : 1)
  return fromPosition(snapToStep(moved, step, t.min), model, t)
}

export type ScrubKeyAction =
  | { kind: "step"; steps: number; fine: boolean }
  | { kind: "edge"; edge: "min" | "max" }

/** What a key does on a focused scrub field, or null when the field leaves it alone. */
export function scrubKeyAction(key: string, shiftKey: boolean): ScrubKeyAction | null {
  switch (key) {
    case "ArrowRight":
    case "ArrowUp":
      return { kind: "step", steps: 1, fine: shiftKey }
    case "ArrowLeft":
    case "ArrowDown":
      return { kind: "step", steps: -1, fine: shiftKey }
    case "PageUp":
      return { kind: "step", steps: 10, fine: false }
    case "PageDown":
      return { kind: "step", steps: -10, fine: false }
    case "Home":
      return { kind: "edge", edge: "min" }
    case "End":
      return { kind: "edge", edge: "max" }
    default:
      return null
  }
}

/** The value after a key action: steps move along the track from the current value and land on its grid. */
export function scrubStepValue(model: ScrubModel, value: number, action: ScrubKeyAction): number {
  const t = track(model)
  // The track's ends, so a field open at one end (value limit ±Infinity) still has somewhere to go.
  if (action.kind === "edge") return fromPosition(action.edge === "min" ? t.min : t.max, model, t)
  const step = action.fine ? fineStep(t.step) : t.step
  const position = t.to(value)
  const snapped = snapToStep(position, step, t.min)
  // Off the grid, the first step in a direction lands on the next grid line that way.
  const base = action.steps > 0 ? (snapped > position + step * 1e-9 ? snapped - step : snapped)
    : (snapped < position - step * 1e-9 ? snapped + step : snapped)
  return fromPosition(base + action.steps * step, model, t)
}

/** Shown text: trailing zeros dropped, rounded to `digits`. */
export function formatScrubValue(value: number, digits: number): string {
  if (!Number.isFinite(value)) return String(value)
  return String(roundToDigits(value, digits))
}

/**
 * A typed value, or null when the text is not a number. Accepts a decimal comma, surrounding
 * spaces and the field's own unit ("4,5 cm"); clamps and rounds like every other result.
 */
export function parseScrubText(text: string, model: ScrubModel, unit?: string): number | null {
  let body = text.trim()
  if (unit && body.toLowerCase().endsWith(unit.trim().toLowerCase())) body = body.slice(0, body.length - unit.trim().length).trim()
  if (!body.includes(".") && /^[-+]?\d*,\d+$/.test(body)) body = body.replace(",", ".")
  if (body === "" || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(body)) return null
  const number = Number(body)
  return Number.isFinite(number) ? finishValue(number, model) : null
}

/** Pixels a press may move and still count as a click (which starts typing). Touch is less steady. */
export function dragThreshold(pointerType: string): number {
  return pointerType === "touch" ? 6 : 3
}
