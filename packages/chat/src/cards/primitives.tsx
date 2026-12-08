import { cn } from "@redbamboo/ui"

/**
 * Pieces shared by Agent-written cards and the native question card. No OpenUI here: the question card renders
 * these directly, so a question never loads the card runtime.
 */

/** One pickable image with its label: a radio in a single choice, a checkbox in a multiple one. */
export function ImageOptionTile({ src, label, on, disabled, multi = false, onPick }: {
  /** Already resolved and allowed by the caller; undefined shows an empty tile. */
  src: string | undefined
  label: string
  on: boolean
  disabled: boolean
  multi?: boolean
  onPick: () => void
}) {
  return (
    <button type="button" role={multi ? "checkbox" : "radio"} aria-checked={on} aria-label={label} disabled={disabled}
      onClick={onPick} data-slot="image-option" data-selected={on || undefined}
      className={cn("flex flex-col gap-1.5 rounded-lg p-1 text-left outline-none transition-shadow focus-visible:ring-3 focus-visible:ring-ring-a50",
        on ? "bg-primary/15 ring-2 ring-primary" : "ring-1 ring-foreground-a10 hover:ring-foreground/30",
        disabled ? "cursor-default" : "cursor-pointer",
        disabled && !on && "opacity-60")}>
      {src
        ? <img src={src} alt={label} loading="lazy" className="aspect-square w-full rounded-md object-cover" />
        : <span className="aspect-square w-full rounded-md bg-muted" />}
      <span className={cn("truncate px-0.5 text-xs", on ? "text-foreground" : "text-muted-foreground")}>{label}</span>
    </button>
  )
}

/** The grid image options sit in. */
export const IMAGE_OPTION_GRID = "grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2"
