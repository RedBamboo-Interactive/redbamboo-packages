import { cn } from "@redbamboo/ui"
import { openMediaGallery } from "../components/streaming-text"

/**
 * Pieces shared by Agent-written cards and the native question card. No OpenUI here: the question card renders
 * these directly, so a question never loads the card runtime.
 */

/** Opens the chat lightbox on option `index`, with every option that has an image as the gallery, labels as captions. */
export function openImageOptions(options: { src: string | undefined; label: string }[], index: number, opener: HTMLElement) {
  const shown = options.map((o, i) => ({ ...o, i })).filter(o => o.src)
  const tiles = [...(opener.closest('[data-slot="image-option-tile"]')?.parentElement?.querySelectorAll<HTMLElement>('[data-slot="image-option-expand"]') ?? [])]
  openMediaGallery(shown.map(o => ({ src: o.src!, alt: o.label })), shown.findIndex(o => o.i === index),
    opener, tiles.length === shown.length ? tiles : undefined)
}

/** One pickable image with its label: a radio in a single choice, a checkbox in a multiple one. A second, sibling button views it full size. */
export function ImageOptionTile({ src, label, on, disabled, multi = false, onPick, onExpand }: {
  /** Already resolved and allowed by the caller; undefined shows an empty tile. */
  src: string | undefined
  label: string
  on: boolean
  disabled: boolean
  multi?: boolean
  onPick: () => void
  /** Viewing is allowed even when picking is not. */
  onExpand?: (opener: HTMLElement) => void
}) {
  return (
    <div data-slot="image-option-tile" className="relative">
      <button type="button" role={multi ? "checkbox" : "radio"} aria-checked={on} aria-label={label} disabled={disabled}
        onClick={onPick} data-slot="image-option" data-selected={on || undefined}
        className={cn("flex w-full flex-col gap-1.5 rounded-lg p-1 text-left outline-none transition-shadow focus-visible:ring-3 focus-visible:ring-ring-a50",
          on ? "bg-primary/15 ring-2 ring-primary" : "ring-1 ring-foreground-a10 hover:ring-foreground/30",
          disabled ? "cursor-default" : "cursor-pointer",
          disabled && !on && "opacity-60")}>
        {src
          ? <img src={src} alt={label} loading="lazy" className="aspect-square w-full rounded-md object-cover" />
          : <span className="aspect-square w-full rounded-md bg-muted" />}
        <span className={cn("truncate px-0.5 text-xs", on ? "text-foreground" : "text-muted-foreground")}>{label}</span>
      </button>
      {src && onExpand && (
        <button type="button" data-slot="image-option-expand" aria-label={`View ${label} full size`}
          onClick={e => onExpand(e.currentTarget)}
          className="absolute right-2 top-2 flex size-8 cursor-pointer items-center justify-center rounded-full bg-black/55 text-white shadow-sm ring-1 ring-white/20 outline-none hover:bg-black/75 focus-visible:ring-2 focus-visible:ring-white">
          <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" />
          </svg>
        </button>
      )}
    </div>
  )
}

/** The grid image options sit in. */
export const IMAGE_OPTION_GRID = "grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2"
