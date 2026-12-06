import { useId, useState, type ReactNode } from "react"
import { cn } from "../utils"
import { Button } from "./button"
import { Input } from "./input"
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "./popover"
import { Slider } from "./slider"

/** A compact label-and-value row for inspector and property surfaces. */
export function PropertyRow({
  label, readOnly, className, children,
}: {
  label: string
  readOnly?: boolean
  className?: string
  children: ReactNode
}) {
  const labelId = useId()
  return (
    <div data-slot="property-row" role="group" aria-labelledby={labelId}
      className={cn("grid min-h-[31px] grid-cols-[minmax(4rem,28%)_minmax(0,1fr)] items-center gap-2", className)}>
      <span id={labelId} className="flex items-center gap-1.5 text-[11px] leading-tight font-medium text-text-muted">
        {label}
        {readOnly && <i className="ph-bold ph-lock-key text-[10px]" role="img" aria-label="Read only" />}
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

/** Hold a text draft while editing live values. Commit with Enter or blur, discard with Escape. */
export function PropertyNumberInput({
  label, value, onCommit, path, min, max, step = "any", precision = 4, unit, className,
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
  return (
    <div data-slot="property-number" className={cn(
      "flex min-w-0 items-center rounded-md border border-overlay-10 bg-overlay-3 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring-a50",
      className,
    )}>
      <Input type="number" aria-label={label} data-setting-path={path} data-setting-value={path} min={min} max={max} step={step}
        className="h-6 min-w-0 appearance-none rounded-sm border-0 bg-transparent px-1.5 py-0 text-right font-mono text-[11px] tabular-nums shadow-none focus-visible:ring-0 dark:bg-transparent md:text-[11px] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        value={draft ?? String(Number(value.toFixed(precision)))}
        onChange={(event) => setDraft(event.target.value)}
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
      {unit && <span className="shrink-0 pr-1.5 text-[9px] whitespace-nowrap text-text-muted">{unit}</span>}
    </div>
  )
}

const axisColors = ["text-red-700 dark:text-red-300", "text-green-700 dark:text-green-300", "text-blue-700 dark:text-blue-300"]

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
      className={cn("grid min-w-0 rounded-md border", onChange ? "divide-x divide-overlay-10 border-overlay-10 bg-overlay-3" : "border-transparent")}
      style={{ gridTemplateColumns: 'repeat(' + channels.length + ', minmax(0, 1fr))' }}>
      {channels.map((channel, index) => {
        const path = paths?.[index] ?? (pathPrefix && pathPrefix + "." + channel.toLowerCase())
        const name = label + " " + channel
        const value = values[index] ?? 0
        return (
          <div key={channel} className="flex min-h-6 min-w-0 items-center gap-0.5 pl-1.5">
            <span aria-hidden="true" className={cn("shrink-0 font-mono text-[10px] font-semibold",
              onChange ? axisColors[index] ?? "text-text-muted" : "text-text-muted")}>{channel}</span>
            {onChange ? (
              <PropertyNumberInput label={name} value={value} path={path} precision={precision}
                className="min-w-0 flex-1 border-0 bg-transparent" onCommit={(next) => onChange(index, next)} />
            ) : (
              <span aria-label={name} title={String(value)} data-setting-path={path}
                className="truncate pl-1 font-mono text-[11px] tabular-nums text-text-muted">
                {Number(value.toFixed(precision))}{unit}
              </span>
            )}
          </div>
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

/** One range control with an exact value. A different slider scale can express physical units. */
export function PropertyRange({
  label, value, onCommit, path, sliderPath, min, max, step, scale, unit, precision,
}: Omit<PropertyNumberInputProps, "className" | "step"> & {
  step: number
  scale?: SliderScale
  sliderPath?: string
}) {
  const trackValue = scale ? scale.toSlider(value) : value
  const low = scale?.min ?? min ?? 0
  const high = scale?.max ?? max ?? 10
  return (
    <div data-slot="property-range" className="grid min-w-0 grid-cols-[minmax(0,1fr)_max-content] items-center gap-2">
      <Slider thumbLabel={label + " slider"} min={low} max={high} step={scale?.step ?? step}
        value={Math.min(high, Math.max(low, trackValue))}
        className="[&_[data-slot=slider-control]]:min-h-6 [&_[data-slot=slider-track]]:h-[3px] [&_[data-slot=slider-track]]:overflow-visible [&_[data-slot=slider-indicator]]:rounded-full [&_[data-slot=slider-thumb]]:size-2"
        data-setting-path={sliderPath ?? path}
        onValueChange={(next) => {
          const position = typeof next === "number" ? next : next[0]
          onCommit(scale ? scale.fromSlider(position) : position)
        }} />
      <PropertyNumberInput label={label + " value"} value={value} path={path} unit={unit}
        min={min} max={max} step={step} precision={precision} className={unit ? "w-[5.25rem]" : "w-[4.5rem]"} onCommit={onCommit} />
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
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="outline" size="sm" aria-label={"Edit " + label.toLowerCase()}
        data-setting-path={path} className="h-[26px] w-full justify-start gap-1.5 rounded-md border-overlay-10 bg-overlay-3 px-1.5" />}>
        <span aria-hidden="true" data-setting-path={path && path + ".swatch"} className="size-4 shrink-0 rounded border border-overlay-20" style={{ backgroundColor: hex }} />
        <span className="font-mono text-[11px] uppercase">{hex}</span>
        <i className="ph-bold ph-caret-down ml-auto text-[11px] text-text-muted" aria-hidden="true" />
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
