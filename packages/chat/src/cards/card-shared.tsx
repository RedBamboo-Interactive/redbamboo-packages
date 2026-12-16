import { Label, cn } from "@redbamboo/ui"
import { createContext, useContext, type ReactNode } from "react"
import { safeCardMediaSrc } from "./card-values"

/** What the host says about a card's state: shown as a small mark in the header, only once there is something to say. */
export const CardStatusContext = createContext<{ label: string; detail: string } | null>(null)
/** Whether a host can deliver Send here. Without one, sending buttons are disabled rather than silently dead. */
export const CardSendContext = createContext(false)
/** Resolves media URLs like the surrounding message does. */
export const CardMediaContext = createContext<((src: string) => string | undefined) | undefined>(undefined)

/** Resolves a card media source the way `useMediaSrc` does, for several at once. */
export function useMediaResolver(): (src: unknown) => string | undefined {
  const resolve = useContext(CardMediaContext)
  return src => {
    const safe = safeCardMediaSrc(typeof src === "string" ? src : "")
    return safe ? resolve?.(safe) ?? safe : undefined
  }
}

export function useMediaSrc(src: unknown): string | undefined {
  return useMediaResolver()(src)
}

export const str = (value: unknown) => (value == null ? "" : String(value))

export function FieldLabel({ htmlFor, label, value }: { htmlFor?: string; label: string; value?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <Label htmlFor={htmlFor}>{label}</Label>
      {value != null && <span className="text-xs tabular-nums text-muted-foreground">{value}</span>}
    </div>
  )
}

export const optionClass = (on: boolean) => cn(
  "rounded-lg px-3 py-1.5 text-sm outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring-a50 disabled:opacity-50",
  on ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
)

/*
 * Cards render inside the message's .markdown-body, whose unlayered list rules (indent, markers, item margins) beat
 * any Tailwind utility. Card lists lay themselves out with gaps, so they reset those rules inline.
 */
export const LIST_RESET = { listStyle: "none", paddingLeft: 0, marginTop: 0, marginBottom: 0 } as const
export const ITEM_RESET = { marginTop: 0, marginBottom: 0 } as const
