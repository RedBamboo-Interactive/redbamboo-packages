import { useMemo } from "react"
import { DropdownMenuRadioGroup, DropdownMenuRadioItem, Icon, cn } from "@redbamboo/ui"
import type { ModelDigestEntry, ModelDigestSource, SessionConfigOption } from "../types"
import { useUiText } from "../localization"
import { deriveModelDigestRows, digestSources, type ModelDigestMenuMode, type ModelDigestRow } from "../lib/model-digest"

export interface ModelDigestMenuProps {
  /**
   * `provider`: one quality tier compared across providers (the provider picker).
   * `tier`: every quality tier on one provider (the quality picker).
   */
  mode: ModelDigestMenuMode
  /** The digest's entries, as loaded by the host. Render the menu only once the digest has loaded. */
  entries: readonly ModelDigestEntry[]
  /** The digest's sources, for the footer links. The two credited sources are linked either way. */
  sources?: readonly ModelDigestSource[] | null
  /** The host's provider options (icon, colour, label). In `provider` mode, the rows. */
  providerOptions: readonly SessionConfigOption[]
  /** The host's quality tier options (icon, colour, label). In `tier` mode, the rows. */
  qualityTierOptions: readonly SessionConfigOption[]
  /** The tier being compared, in `provider` mode. */
  qualityTier?: string
  /** The provider being compared, in `tier` mode. */
  provider?: string
  /** The selected row's option value: a provider in `provider` mode, a tier in `tier` mode. */
  value: string
  onValueChange?: (value: string) => void
  /**
   * Disables a row the host can't switch to. A row with no model for it is always disabled; one the
   * digest doesn't know, but whose provider option names its model (`tierModels`), is not.
   */
  optionDisabled?: (option: SessionConfigOption) => boolean
  className?: string
}

// On phones, put the model under the option and show one labelled price.
const COMPACT = "@max-[35rem]:grid-cols-[1rem_minmax(0,1fr)_2.25rem_2rem_6.5rem] @max-[35rem]:gap-x-1.5"
const COLUMNS: Record<ModelDigestMenuMode, string> = {
  provider: "grid-cols-[1rem_6.5rem_minmax(0,1fr)_2.25rem_2rem_6.5rem_6.25rem]",
  tier: "grid-cols-[1rem_4.75rem_minmax(0,1fr)_2.25rem_2rem_6.5rem_6.25rem]",
}
const WIDE = "@max-[35rem]:hidden"

export function DigestOptionIcon({ option, className }: { option: Pick<SessionConfigOption, "icon" | "iconSvgPath" | "color">; className?: string }) {
  if (!option.icon && !option.iconSvgPath) return <span aria-hidden="true" />
  return (
    <Icon name={option.icon} svgPath={option.iconSvgPath} aria-hidden="true"
      className={cn("justify-self-center text-sm", className)} style={option.color ? { color: option.color } : undefined} />
  )
}

/** "Sources: BenchLM.ai · Wokey", each a link opening in a new tab. */
export function DigestSourceLinks({ sources, className }: { sources?: readonly ModelDigestSource[] | null; className?: string }) {
  const { t } = useUiText()
  const links = digestSources(sources)
  return (
    <span className={cn("shrink-0", className)} data-slot="model-digest-sources">
      {t("digest.sources")}{" "}
      {links.map((source, index) => (
        <span key={source.id}>
          {index > 0 && " · "}
          <a href={source.url} target="_blank" rel="noopener noreferrer"
            className="underline underline-offset-2 hover:text-foreground focus-visible:text-foreground focus-visible:outline-none">
            {source.name}<span className="sr-only"> {t("opensInANewTab")}</span>
          </a>
        </span>
      ))}
    </span>
  )
}

/**
 * Model digest rows for a provider or quality picker: a header, one keyboard-selectable radio row
 * per option, and a footer crediting the sources. Render it inside the host's existing
 * `DropdownMenuContent`; it fetches nothing.
 */
export function ModelDigestMenu({
  mode, entries, sources, providerOptions, qualityTierOptions, qualityTier, provider, value, onValueChange,
  optionDisabled, className,
}: ModelDigestMenuProps) {
  const { t } = useUiText()
  const rows = useMemo(() => deriveModelDigestRows({
    mode,
    entries,
    options: mode === "provider" ? providerOptions : qualityTierOptions,
    provider,
    qualityTier,
    providerOptions,
    qualityTierOptions,
  }), [mode, entries, providerOptions, qualityTierOptions, provider, qualityTier])

  const tierOption = qualityTier ? qualityTierOptions.find(option => option.value === qualityTier) : undefined
  const providerOption = provider ? providerOptions.find(option => option.value === provider) : undefined
  const tierLabel = tierOption?.label ?? qualityTier ?? ""
  const planLabel = mode === "tier" ? rows.find(row => row.entry?.plan)?.entry?.plan?.label : undefined
  const columns = cn(COLUMNS[mode], COMPACT)

  return (
    <div data-slot="model-digest-menu" data-mode={mode} className={cn("@container min-w-0", className)}>
      <div aria-hidden="true" data-slot="model-digest-header"
        className={cn("grid items-center gap-x-2.5 pt-1.5 pb-1.5 ps-2 pe-8 text-[11px] text-text-muted", columns)}>
        <span />
        {mode === "provider" ? (
          <>
            <span className="truncate">{t("digest.tierOn", { tier: tierLabel })}</span>
            <span className={cn("truncate", WIDE)}>{t("digest.model")}</span>
          </>
        ) : (
          <span className="col-span-2 truncate @max-[35rem]:col-span-1">{t("digest.onProvider", { provider: providerOption?.label ?? provider ?? "" })}</span>
        )}
        <span className="text-right">{t("digest.rank")}</span>
        <span className="text-right">{t("digest.score")}</span>
        <span className={cn("text-right", WIDE)}>{t("digest.apiKey")}</span>
        <span className="text-right @min-[35rem]:hidden">{t("digest.cost")}</span>
        <span className={cn("truncate text-right", WIDE)}>{planLabel ? t("digest.onPlan", { plan: planLabel }) : t("digest.onYourPlan")}</span>
      </div>
      <DropdownMenuRadioGroup value={value} onValueChange={next => {
        if (typeof next === "string" && next !== value) onValueChange?.(next)
      }}>
        {rows.map(row => (
          <DigestMenuRow key={row.option.value} row={row} mode={mode} columns={columns} tierLabel={tierLabel}
            disabled={!row.model || !!optionDisabled?.(row.option)} />
        ))}
      </DropdownMenuRadioGroup>
      <div data-slot="model-digest-footer"
        className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 border-t border-overlay-6 px-2 pt-1.5 pb-1 text-[10px] text-text-muted">
        <span>{mode === "provider" ? t("digest.footerProviders") : t("digest.footerTiers")}</span>
        <DigestSourceLinks sources={sources} className="ms-auto" />
      </div>
    </div>
  )
}

function DigestMenuRow({ row, mode, columns, tierLabel, disabled }: {
  row: ModelDigestRow
  mode: ModelDigestMenuMode
  columns: string
  tierLabel: string
  disabled: boolean
}) {
  const { t } = useUiText()
  const { option, entry } = row
  const model = row.model
    ? row.free ? t("digest.localModel", { model: row.model }) : row.model
    : mode === "provider" ? t("digest.noTierModel", { tier: tierLabel }) : t("digest.noModel")
  const muted = "text-text-muted"
  return (
    <DropdownMenuRadioItem value={option.value} label={option.label} closeOnClick disabled={disabled}
      data-slot="model-digest-row" data-value={option.value}
      className={cn("grid gap-x-2.5 gap-y-0", columns, "data-checked:text-primary data-checked:focus:text-primary")}>
      <DigestOptionIcon option={option} />
      <span className="truncate">{option.label}</span>
      <span className="truncate text-xs text-text-muted @max-[35rem]:col-start-2 @max-[35rem]:row-start-2" title={model}>{model}</span>
      {row.model && (
        <>
          <span data-slot="model-digest-rank" className={cn("text-right text-xs tabular-nums",
            !entry?.benchmark && muted)}>{row.rank}</span>
          <span data-slot="model-digest-score" className="text-right text-xs tabular-nums text-text-muted">{row.score}</span>
          <span data-slot="model-digest-api" className={cn("truncate text-right text-xs tabular-nums text-text-muted", WIDE)}>
            {row.free ? t("digest.free") : row.api}
          </span>
          <span data-slot="model-digest-plan" className={cn("truncate text-right text-xs tabular-nums", WIDE,
            row.free || !entry?.plan?.effective ? muted : "text-foreground")}>
            {row.free ? t("digest.free") : row.plan}
          </span>
          <span data-slot="model-digest-cost" className="text-right text-xs tabular-nums @min-[35rem]:hidden">
            {row.free ? t("digest.free") : entry?.plan?.effective ? row.plan : row.api}
          </span>
          {entry && !row.free && (entry.plan?.effective || entry.price) && (
            <span className="col-start-5 row-start-2 truncate text-right text-[10px] text-text-muted @min-[35rem]:hidden">
              {entry.plan?.effective ? entry.plan.label : t("digest.apiKey")}
            </span>
          )}
          {entry?.benchmark?.baseModel && (
            <span data-slot="model-digest-base" title={entry.benchmark.baseModel}
              className="col-span-2 col-start-4 row-start-2 text-right text-[10px] leading-tight text-text-muted @max-[35rem]:col-start-3">
              {t("digest.baseModel")}
            </span>
          )}
        </>
      )}
    </DropdownMenuRadioItem>
  )
}
