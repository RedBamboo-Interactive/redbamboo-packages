import type { DockFloatPlacement, DockFloatRect } from "./layout"

export interface DockFloatOptions {
  defaultPlacement?: "docked" | "floating"
  anchor?: "top-left" | "top-right" | "bottom-left" | "bottom-right"
  width?: number
  height?: number
  /** Inset from the chosen corner of the dock frame, in CSS pixels. */
  offset?: { x?: number; y?: number }
}

interface Size { width: number; height: number }

const GAP = 12
const MIN_WIDTH = 192
const MIN_HEIGHT = 144

export function floatingGroupId(panelId: string): string {
  return `float:${panelId}`
}

export function isPanelFloating(options: DockFloatOptions | undefined, placement?: DockFloatPlacement): boolean {
  return !!options && (placement?.active ?? options.defaultPlacement === "floating")
}

function clamp(value: number, min: number, max: number): number {
  return Math.round(Math.min(Math.max(value, min), max))
}

export function clampFloatRect(rect: DockFloatRect, frame: Size): DockFloatRect {
  const width = clamp(rect.width, MIN_WIDTH, frame.width)
  const height = clamp(rect.height, MIN_HEIGHT, frame.height)
  return {
    x: clamp(rect.x, 0, frame.width - width),
    y: clamp(rect.y, 0, frame.height - height),
    width,
    height,
  }
}

export function initialFloatRect(options: DockFloatOptions, frame: Size): DockFloatRect {
  const { anchor = "top-left", width = 304, height = 360, offset } = options
  const x = offset?.x ?? GAP
  const y = offset?.y ?? GAP
  const size = clampFloatRect({ x: 0, y: 0, width, height }, frame)
  return clampFloatRect({
    ...size,
    x: anchor.endsWith("right") ? frame.width - size.width - x : x,
    y: anchor.startsWith("bottom") ? frame.height - size.height - y : y,
  }, frame)
}
