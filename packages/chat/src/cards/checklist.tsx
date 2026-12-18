/*
 * leaf-cards@1 Checklist: a group of tickable rows, each optionally with a detail, a price, a small photo and a
 * link. Same rules as library.tsx: semantic tokens only, no styling props, append-only positional props, the
 * ticked row ids bound through OpenUI state so the host saves them like any other card choice.
 */
import { defineComponent, reactive, useIsStreaming, useStateField } from "@openuidev/react-lang"
import { cn } from "@redbamboo/ui"
import { useId } from "react"
import { z } from "zod/v4"
import { LIST_RESET, ITEM_RESET, useMediaResolver } from "./card-shared"
import { checkedIds, checklistRows, linkHost, toggleChecked, type ChecklistRow } from "./checklist-data"
import { useUiText } from "../localization"

/** The message's unlayered link rules (teal, underlined, break-all) would beat the icon's utilities. */
const LINK_RESET = { color: "var(--muted-foreground)", textDecoration: "none", wordBreak: "normal" } as const

function ChecklistRowView({ row, on, disabled, src, onToggle }: {
  row: ChecklistRow
  on: boolean
  disabled: boolean
  /** Already resolved and allowed; undefined shows no photo. */
  src: string | undefined
  onToggle: () => void
}) {
  const { t } = useUiText()
  const base = useId()
  const nameId = `${base}-name`
  const detailId = `${base}-detail`
  const hasMeta = !!(row.detail || row.price)
  return (
    <li data-slot="leaf-card-checklist-row" data-checked={on || undefined} className="grid grid-cols-[minmax(0,1fr)_auto] items-stretch border-b border-foreground-a10 last:border-b-0" style={ITEM_RESET}>
      <label className={cn("flex min-h-14 min-w-0 items-center gap-2.5 py-1", disabled ? "cursor-default" : "cursor-pointer")}>
        <input type="checkbox" checked={on} disabled={disabled} onChange={onToggle}
          aria-labelledby={nameId} aria-describedby={hasMeta ? detailId : undefined}
          className="size-5 shrink-0 cursor-[inherit] accent-primary outline-none focus-visible:ring-3 focus-visible:ring-ring-a50" />
        {src && <img src={src} alt="" loading="lazy" className={cn("size-[44px] shrink-0 rounded-lg bg-white object-contain ring-1 ring-foreground-a10", on && "opacity-60")} />}
        <span className="flex min-w-0 flex-col">
          <span id={nameId} className={cn("text-sm [overflow-wrap:anywhere]", on ? "text-muted-foreground line-through" : "text-foreground")}>{row.label}</span>
          {hasMeta && (
            <span id={detailId} className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {row.detail}{row.detail && row.price && " · "}
              {row.price && <span className="font-medium text-foreground">{row.price}</span>}
            </span>
          )}
        </span>
      </label>
      {row.link && (
        <a href={row.link} target="_blank" rel="noopener noreferrer" data-slot="leaf-card-checklist-link"
          aria-label={`${t("checklistOpenLink", { label: row.label, host: linkHost(row.link) })} ${t("opensInANewTab")}`}
          style={LINK_RESET} className="grid min-w-11 place-items-center rounded-lg outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring-a50">
          <svg viewBox="0 0 16 16" aria-hidden className="size-4" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
            <path d="M9.5 2.5h4v4M13.5 2.5 8 8M12 9v3.5a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1H7" />
          </svg>
        </a>
      )}
    </li>
  )
}

export const Checklist = defineComponent({
  name: "Checklist",
  description:
    'A titled group of tickable rows, for a shopping list, packing list or to-do group (not a Steps timeline). name is the group heading and shows "ticked/total". Each item is an object {id, label, detail, price, image, link}: label is required and visible; id is optional and is the stored row identity (the bound value stores ids, so editing a label or price keeps the ticks; without an id the label is the id; a repeated id is skipped); detail and price are short secondary texts; image is a small photo; link is an http(s) page opened in a new tab, separately from ticking. The bound value is the list of ticked ids; ids no row has are ignored.',
  props: z.object({
    name: z.string(),
    items: z.array(z.object({
      id: z.string().optional(),
      label: z.string(),
      detail: z.string().optional(),
      price: z.string().optional(),
      image: z.string().optional(),
      link: z.string().optional(),
    })),
    value: reactive(z.array(z.string()).optional()),
  }),
  component: ({ props }) => {
    const field = useStateField(props.name, props.value)
    const streaming = useIsStreaming()
    const resolve = useMediaResolver()
    const { t } = useUiText()
    const headingId = useId()
    const rows = checklistRows(props.items)
    if (!rows.length) return null
    const ticked = new Set(checkedIds(rows, field.value))
    const counts = { checked: ticked.size, total: rows.length }
    return (
      <section data-slot="leaf-card-checklist" role="group" aria-labelledby={headingId} className="flex flex-col">
        <div className="flex items-baseline justify-between gap-3 pb-1">
          <div id={headingId} role="heading" aria-level={3} className="min-w-0 text-sm font-medium text-foreground [overflow-wrap:anywhere]">{String(props.name ?? "")}</div>
          <span data-slot="leaf-card-checklist-count" className="shrink-0 whitespace-nowrap text-xs tabular-nums text-muted-foreground">
            <span aria-hidden>{t("checklistProgress", counts)}</span>
            <span className="sr-only">{t("checklistProgressLabel", counts)}</span>
          </span>
        </div>
        <ul className="flex flex-col" style={LIST_RESET}>
          {rows.map(row => (
            <ChecklistRowView key={row.id} row={row} on={ticked.has(row.id)} disabled={streaming} src={resolve(row.image)}
              onToggle={() => field.setValue(toggleChecked(rows, field.value, row.id))} />
          ))}
        </ul>
      </section>
    )
  },
})
