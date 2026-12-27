import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import type { AccessLevel, DiscussionUsage, MessageBlock, ModelDigest, ModelDigestPlan, SessionStats, PromptCacheUsage, SessionConfigChange, SessionConfigOption, SessionInferenceSettingsClient, SessionInferenceOptions, SessionInferenceChange, ProviderUsageSnapshot, SessionInfoButtonProps, SessionInfoTab, SessionNodeSettings, SessionNodeDestination, SessionNodeMoveReceipt, SessionNodeSettingsClient, SessionInfoNode } from "../types"
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Icon,
  NodeIcon,
  fetchRunOnNodes,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  buttonVariants,
  cn,
} from "@redbamboo/ui"
import { MorphSpinner } from "./morph-spinner"
import {
  Bar, CapabilitiesPanel, Chip, GlanceTile, InstructionsPanel, MemoryPanel, NodeSection, SectionLabel,
  StatTile, Tile, WorkspaceSection, memorySummary, resolveCapabilities,
} from "./session-info-panels"
import { sessionInfoNodeFrom } from "../lib/session-info-sources"
import { getSessionResourceHref, type SessionResourceKind } from "../lib/session-resource-links"
import { formatProviderUsageWindow, remainingProviderUsage, usageToneColor } from "../lib/provider-usage"
import { formatModelName } from "../lib/model-name"
import { formatProviderEffort } from "../lib/provider-effort"
import { deriveOpenedMemory, deriveUsedMcpServers, deriveUsedSkills, formatPromptCacheCounts, withoutPaths } from "../lib/session-info-usage"
import { describeProviderKeepWarm, describeSessionKeepWarm } from "../lib/keep-warm"
import { ACCESS_LEVEL_LABELS, accessLevelChoices, isAccessLevel, type AccessLevelChoice } from "../lib/access-level"
import { digestCoversMenu, findCurrentDigestEntry } from "../lib/model-digest"
import { DigestRankBadge, ModelDigestDetails, useModelDigest } from "./model-digest-section"
import { ModelDigestMenu } from "./model-digest-menu"
import { computeDiscussionUsageShares, currentSessionUsage } from "../lib/discussion-usage"
import { DiscussionUsageCard, discussionUsageGlance, planUsageSummary } from "./discussion-usage-section"
import { useUiText } from "../localization"

interface Props extends Omit<SessionInfoButtonProps, "loadProviderUsage" | "resetProviderUsage" | "open" | "onOpenChange" | "stats"> {
  open: boolean
  onOpenChange: (open: boolean) => void
  stats: SessionStats | null
  providerUsage?: ProviderUsageSnapshot | null
  providerUsageLoading?: boolean
  onResetUsage?: () => Promise<void>
  resetting?: boolean
}

const DEFAULT_MAX_CONTEXT = 200_000

// contextWindow is resolved server-side, where a quality mode's declared window outranks
// whatever the inference runtime reported. Nothing left to infer from the model name here.
export function getMaxContext(stats: SessionStats): number {
  return stats.contextWindow || DEFAULT_MAX_CONTEXT
}

function getContextTokens(stats: SessionStats): number {
  return stats.contextTokens || 0
}

export function getContextPercent(stats: SessionStats): number | null {
  const total = getContextTokens(stats)
  if (total === 0) return null
  const max = getMaxContext(stats)
  return Math.min(100, Math.round((total / max) * 100))
}

function formatDuration(startedAt: string): string {
  const ms = Date.now() - new Date(startedAt).getTime()
  const seconds = Math.floor(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ${minutes % 60}m`
}

function formatTokens(n?: number | null): string {
  if (n == null) return "--"
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`
  return n.toLocaleString()
}

/** Two decimals once it is a cent or more; a smaller amount keeps its digits. */
function formatCostShort(cost: number): string {
  return cost >= 0.01 ? `$${cost.toFixed(2)}` : `$${cost.toFixed(4)}`
}

function shortModel(model?: string | null): string {
  if (!model) return "--"
  return model.replace(/-\d{8}$/, "")
}

function formatPlan(plan?: string | null): string {
  if (!plan) return "--"
  return plan.charAt(0).toUpperCase() + plan.slice(1)
}

function formatReset(value?: string | null): string | null {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date)
}

function PromptCacheBlock({ usage }: { usage?: PromptCacheUsage | null }) {
  const session = formatPromptCacheCounts(usage?.session)
  const latest = formatPromptCacheCounts(usage?.latestRequest)
  const { t } = useUiText()
  const keepWarm = describeSessionKeepWarm(usage?.keepWarm, t)
  return (
    <div data-slot="session-info-prompt-cache">
      <SectionLabel>Prompt cache</SectionLabel>
      <dl className="space-y-2 text-xs">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <dt className="text-text-muted">{session && usage?.partial ? "Measured requests" : "Session"}</dt>
          <dd className="tabular-nums">{session ?? "Unavailable"}</dd>
        </div>
        {latest && (
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <dt className="text-text-muted">Latest provider request</dt>
            <dd className="tabular-nums">{latest}</dd>
          </div>
        )}
        {keepWarm && (
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5"
            data-slot="session-info-keep-warm" title={t("usage.keepWarmEstimate")}>
            <dt className="text-text-muted">{t("usage.keptWarm")}</dt>
            <dd className="tabular-nums">
              {keepWarm.value}
              {keepWarm.detail && <span className="text-text-muted"> · {keepWarm.detail}</span>}
            </dd>
          </div>
        )}
      </dl>
      {session && usage?.partial && (
        <p className="mt-1 text-[11px] text-text-muted">Session coverage is incomplete.</p>
      )}
    </div>
  )
}

function formatExpiry(iso: string) {
  const date = new Date(iso)
  return Number.isFinite(date.getTime())
    ? date.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : null
}

function FullResets({ usage, onResetUsage, resetting }: Pick<Props, "onResetUsage" | "resetting"> & { usage: ProviderUsageSnapshot }) {
  const [confirming, setConfirming] = useState(false)
  const confirmation = useRef<HTMLDivElement>(null)
  const count = usage.resetCreditsAvailable ?? 0
  const expirations = usage.resetCreditExpirations ?? []
  const first = expirations[0]
  const canReset = onResetUsage && (first === null || (first && Date.parse(first) > Date.now()))
  useLayoutEffect(() => {
    // At phone width this row can be right at the bottom of the scrollable Usage tab.
    if (confirming) {
      confirmation.current?.querySelector("button")?.focus({ preventScroll: true })
      confirmation.current?.scrollIntoView({ block: "nearest" })
    }
  }, [confirming])
  return (
    <div data-slot="full-resets" className="space-y-1 py-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-text-muted">Full resets available <strong className="ml-1 font-medium text-contrast">{count}</strong></span>
        {canReset && !confirming && (
          <Button type="button" size="xs" variant="secondary" disabled={resetting} onClick={() => setConfirming(true)}>
            {resetting ? "Resetting…" : "Use a reset"}
          </Button>
        )}
      </div>
      <div className="space-y-0.5 text-[11px] tabular-nums text-text-muted">
        {expirations.map((expiry, index) => {
          const date = expiry && formatExpiry(expiry)
          return <div key={index}>{expiry === null ? "No expiry" : date ? "Expires " + date : "Expiry unavailable"}</div>
        })}
        {count > expirations.length && <div>{expirations.length ? "Other expiry dates unavailable" : "Expiry unavailable"}</div>}
      </div>
      {confirming && canReset && (
        <div ref={confirmation} role="group" aria-label="Confirm full reset" className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <p className="text-xs text-contrast" role="alert">
            Reset usage for the entire {usage.displayName} account? This uses {first ? "the reset expiring " + formatExpiry(first) : "one full reset"}.
          </p>
          <div className="flex gap-2">
            <Button type="button" size="xs" variant="ghost" disabled={resetting} onClick={() => setConfirming(false)}>Cancel</Button>
            <Button type="button" size="xs" disabled={resetting} onClick={() => void onResetUsage()}>
              {resetting ? "Resetting…" : "Confirm reset"}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * The subscription's usage windows. Titled with the session's plan from the model digest, its
 * price and its week's API value, when there is one; otherwise "Subscription usage".
 */
function ProviderUsageBlock({ usage, loading, onResetUsage, resetting, plan }: Pick<Props, "onResetUsage" | "resetting"> & {
  usage?: ProviderUsageSnapshot | null
  loading?: boolean
  plan?: ModelDigestPlan | null
}) {
  const { t } = useUiText()
  if (!usage && !loading) return null
  const hasWindows = !!usage?.buckets.some(bucket => bucket.windows.length > 0)
  const hasResets = usage?.resetCreditsAvailable != null && usage.resetCreditsAvailable > 0
  const keepWarm = describeProviderKeepWarm(usage?.keepWarm, t)

  return (
    <div data-slot="provider-usage">
      <SectionLabel trailing={loading && !usage ? (
        <span className="inline-flex items-center gap-1.5 text-xs text-text-muted">
          <MorphSpinner color="var(--muted-foreground)" />
          Loading
        </span>
      ) : plan ? (
        <span className="text-[11px] text-text-muted" data-slot="provider-usage-plan-summary">{planUsageSummary(plan, t)}</span>
      ) : usage?.planType ? (
        <span className="text-xs font-medium text-contrast">{formatPlan(usage.planType)}</span>
      ) : undefined}>
        {plan?.label ?? "Subscription usage"}
      </SectionLabel>
      {(hasWindows || hasResets) && <Tile className="px-4 py-1.5">

      {usage?.buckets.flatMap(bucket => bucket.windows.map(window => {
        const used = Math.max(0, Math.min(100, window.usedPercent))
        const remaining = remainingProviderUsage(window)
        const windowLabel = formatProviderUsageWindow(window.windowDurationMinutes)
        const label = usage.buckets.length === 1 || bucket.name === usage.displayName
          ? windowLabel
          : `${bucket.name} · ${windowLabel}`
        const reset = formatReset(window.resetsAt)
        return (
          <div key={`${bucket.id}:${window.id}`} className="py-1.5" data-provider-usage-window={`${bucket.id}:${window.id}`}>
            <div className="flex items-baseline justify-between gap-3 text-xs">
              <span className="min-w-0 truncate text-text-muted" title={label}>{label}</span>
              <span className="shrink-0 font-medium text-contrast">{remaining}% left</span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-overlay-6">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${used}%`,
                  backgroundColor: usageToneColor(used),
                }}
              />
            </div>
            <div className="mt-1 flex justify-between text-[10px] text-text-muted">
              <span>{Math.round(used * 10) / 10}% used</span>
              {reset && <span>Resets {reset}</span>}
            </div>
          </div>
        )
      }))}

      {hasResets && usage && (
        <FullResets key={usage.resetOffer ?? usage.provider} usage={usage} onResetUsage={onResetUsage} resetting={resetting} />
      )}
      </Tile>}
      {keepWarm && (
        <p className="mt-1 text-[11px] text-text-muted" data-slot="provider-usage-keep-warm" title={t("usage.keepWarmEstimate")}>{keepWarm}</p>
      )}
    </div>
  )
}

function currentModelAlias(model?: string | null): string {
  if (!model) return ""
  const lower = model.toLowerCase()
  if (lower.includes("opus")) return "opus"
  if (lower.includes("haiku")) return "haiku"
  if (lower.includes("sonnet")) return "sonnet"
  return model
}

function countToolCalls(messages: MessageBlock[]): number {
  let count = 0
  for (const msg of messages) {
    for (const part of msg.parts) {
      if (part.type === "tool_use") count++
    }
  }
  return count
}

const RESOURCE_DESTINATIONS: Record<SessionResourceKind, string> = {
  job: "Compute job",
  session: "CodeRed session",
  discussion: "Nova discussion",
}

/** One identifier in the footer: a short label, the hash, copy, and open. `label` names it for assistive tech. */
function IdentifierChip({ short, label, value, kind }: { short: string; label: string; value: string; kind: SessionResourceKind }) {
  const [copied, setCopied] = useState(false)
  const destination = RESOURCE_DESTINATIONS[kind]

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard access can be denied by the browser. Leave the action in its
      // neutral state instead of claiming the value was copied.
    }
  }

  return (
    <span className="inline-flex items-center gap-1" data-slot="session-info-identifier" data-identifier={kind}>
      <span className="text-[11px] text-text-muted">{short}</span>
      <code className="min-w-0 truncate rounded-md bg-overlay-6 px-1.5 font-mono text-[11px] leading-5 text-text-muted" title={value}>
        #{value.slice(0, 8)}
      </code>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        onClick={handleCopy}
        className={copied ? "text-accent-teal" : "text-text-muted"}
        aria-label={copied ? `${label} copied` : `Copy ${label}`}
        title={copied ? "Copied" : `Copy ${label}`}
      >
        <i aria-hidden="true" className={`ph-bold ${copied ? "ph-check" : "ph-copy"} text-xs`} />
      </Button>
      <a
        href={getSessionResourceHref(kind, value)}
        className={buttonVariants({ variant: "ghost", size: "icon-xs", className: "text-text-muted" })}
        aria-label={`Open ${destination}`}
        title={`Open ${destination}`}
      >
        <i aria-hidden="true" className="ph-bold ph-arrow-square-out text-xs" />
      </a>
    </span>
  )
}

function StatRow({ label, value, sub, mono }: { label: string; value: string; sub?: string; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between py-1.5 gap-3 min-w-0">
      <span className="text-xs text-text-muted shrink-0">{label}</span>
      <span className={`text-sm font-medium text-right min-w-0 truncate ${mono ? "font-mono text-xs" : ""}`}>
        {value}
        {sub && <span className="text-xs text-text-muted ml-1">{sub}</span>}
      </span>
    </div>
  )
}

function findOption(options: SessionConfigOption[] | undefined, value: string | null | undefined) {
  if (!value) return undefined
  const normalized = value.toLowerCase()
  return options?.find(option =>
    option.value.toLowerCase() === normalized
    || option.aliases?.some(alias => alias.toLowerCase() === normalized))
}

type SettingOption = SessionConfigOption & { node?: SessionInfoNode | null }

function SettingValue({ option }: { option: SettingOption }) {
  const node = option.node
  return (
    <>
      {node !== undefined ? (
        <NodeIcon icon={node?.icon} color={node?.color} os={node?.os} muted={node?.online === false} />
      ) : (option.icon || option.iconSvgPath) && (
        <Icon name={option.icon} svgPath={option.iconSvgPath} aria-hidden="true"
          className="size-4 shrink-0" style={option.color ? { color: option.color } : undefined} />
      )}
      <span className="min-w-0 truncate">{option.label}</span>
    </>
  )
}

function SettingChoice({ label, value, current, options = [], onChange, disabled, optionDisabled, optionTitle, slot, menu }: {
  label: string
  value: string
  current?: SettingOption
  options?: SettingOption[]
  onChange?: (value: string) => void
  disabled?: boolean
  optionDisabled?: (value: string) => boolean
  optionTitle?: (option: SessionConfigOption) => string
  slot: string
  /** Replaces the plain list inside the menu (the model digest rows). Receives the guarded change. */
  menu?: (choose: (value: string) => void) => React.ReactNode
}) {
  // Use exact IDs for selection. Display aliases only supply fallback metadata.
  const selected = options.find(option => option.value === value) ?? current ?? { value, label: value || "--" }
  const canChange = !!onChange && !disabled && options.some(option => option.value !== value && !optionDisabled?.(option.value))

  return (
    <div className="grid min-w-0 grid-cols-[5rem_minmax(0,1fr)] items-center gap-3 py-1" data-slot={slot}>
      <span className="text-xs text-text-muted">{label}</span>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={label + ": " + selected.label}
          data-value={value}
          disabled={!canChange}
          title={selected.label}
          className="flex min-h-8 w-full min-w-0 max-w-xs items-center gap-2 justify-self-end rounded-md bg-overlay-6 px-2.5 py-1 text-left text-sm font-medium text-foreground outline-none transition-colors enabled:cursor-pointer enabled:hover:bg-overlay-10 focus-visible:ring-2 focus-visible:ring-primary/50 disabled:opacity-50"
        >
          <SettingValue option={selected} />
          <i aria-hidden="true" className="ph-bold ph-caret-down ml-auto shrink-0 text-[10px] text-text-muted" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={4} aria-label={label}
          className={menu
            ? "w-[600px] max-w-[var(--available-width)] max-h-[var(--available-height)] overflow-y-auto"
            : "w-max min-w-[var(--anchor-width)] max-w-[var(--available-width)] max-h-[var(--available-height)] overflow-y-auto"}>
          {menu ? menu(next => {
            if (canChange && next !== value) onChange?.(next)
          }) : <DropdownMenuRadioGroup value={value} onValueChange={next => {
            if (canChange && next !== value) onChange?.(next)
          }}>
            {options.map(option => (
              <DropdownMenuRadioItem key={option.value} value={option.value} data-value={option.value} closeOnClick
                disabled={optionDisabled?.(option.value)} title={optionTitle?.(option) ?? option.label}
                className="data-checked:text-primary data-checked:focus:text-primary">
                <SettingValue option={option} />
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

function InferenceSettingsRows({ client, subscribe, sessionId, model, effort, providerOptions, providerFallback, fallback, digest, qualityTier, qualityTierOptions }: {
  client: SessionInferenceSettingsClient
  subscribe?: SessionInfoButtonProps["subscribeInferenceSettings"]
  sessionId: string
  model?: string | null
  effort?: string | null
  providerOptions?: SessionConfigOption[]
  providerFallback: React.ReactNode
  fallback: React.ReactNode
  /** The model digest: the Provider menu shows the session's tier on each provider. */
  digest?: ModelDigest | null
  qualityTier?: string | null
  qualityTierOptions?: SessionConfigOption[]
}) {
  const [options, setOptions] = useState<SessionInferenceOptions | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const revision = useRef(0)

  useEffect(() => {
    let current = true
    const refresh = () => {
      const startedAt = ++revision.current
      client.load(sessionId).then(result => {
        if (current && revision.current === startedAt) setOptions(result)
      }).catch(() => {
        if (current && revision.current === startedAt) setOptions(null)
      })
    }
    refresh()
    const unsubscribe = subscribe?.(refresh)
    return () => { current = false; unsubscribe?.() }
  }, [client, subscribe, sessionId, model, effort])

  if (!options) return fallback
  const credential = options.credentialLabel && (
    <div data-slot="session-info-credential">
      <StatRow label="Credential" value={options.credentialLabel} />
    </div>
  )
  if (!options.models.length && !options.providers?.length) return <>{fallback}{credential}</>
  const providers = options.providers?.map(({ id, name }) => {
    const presentation = findOption(providerOptions, id)
    return { ...presentation, value: id, label: presentation?.label ?? name }
  }) ?? []
  const provider = options.provider
  const currentProvider = findOption(providerOptions, provider)
  const models = options.models.map(({ id, name }) => ({ value: id, label: name }))
  const selectedModel = options.models.find(candidate => candidate.id === options.model)
  const modelValue = options.model ?? ""
  const efforts = selectedModel?.supportedEfforts ?? []
  const effortValue = options.effort ?? ""
  const effortChoices = efforts.map(value => ({ value, label: formatProviderEffort(value) ?? value }))

  async function select(change: SessionInferenceChange) {
    if (saving || change.model === "" || change.effort === "" || change.provider === "") return
    const startedAt = ++revision.current
    setSaving(true)
    setError(null)
    try {
      const result = await client.set(sessionId, change)
      if (revision.current === startedAt) setOptions(result)
      else setOptions(await client.load(sessionId))
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't change session settings.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      {provider ? (
        <SettingChoice label="Provider" slot="session-info-provider" value={provider} options={providers}
          current={{ ...currentProvider, value: provider, label: currentProvider?.label ?? provider }}
          disabled={saving} onChange={provider => select({ provider })}
          menu={digest && qualityTier && digestCoversMenu({ mode: "provider", entries: digest.entries, qualityTier, qualityTierOptions })
            ? choose => (
              <ModelDigestMenu mode="provider" entries={digest.entries} sources={digest.sources} qualityTier={qualityTier}
                providerOptions={providers} qualityTierOptions={qualityTierOptions ?? []} value={provider} onValueChange={choose} />
            ) : undefined} />
      ) : providerFallback}
      {credential}
      <SettingChoice label="Model" slot="session-info-model" value={modelValue} options={models}
        current={{ value: modelValue, label: formatModelName(modelValue) || "Provider default" }}
        disabled={saving} onChange={model => select({ model })} />
      {(efforts.length > 0 || effortValue) && (
        <SettingChoice label="Thinking" slot="session-info-thinking" value={effortValue} options={effortChoices}
          current={{ value: effortValue, label: formatProviderEffort(effortValue) ?? "Model default" }}
          disabled={saving} onChange={effort => select({ effort })} />
      )}
      {options.pendingChanges?.map(operation => (
        <p key={operation.id} role="status" className={operation.error ? "text-xs text-destructive" : "text-xs text-text-muted"}>
          {operation.error?.message ?? [
            operation.provider ? providers.find(choice => choice.value === operation.provider)?.label ?? operation.provider : null,
            operation.model ? formatModelName(operation.model) : null,
            formatProviderEffort(operation.effort),
          ].filter(Boolean).join(" · ") + " queued"}
        </p>
      ))}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </>
  )
}

function nodeChoiceKey(choice: SessionNodeDestination): string {
  return JSON.stringify([choice.nodeId, choice.sessionRuntime])
}

function NodeSettingsRow({ client, subscribe, sessionId, fallback }: {
  client: SessionNodeSettingsClient
  fallback: React.ReactNode
  subscribe?: SessionInfoButtonProps["subscribeInferenceSettings"]
  sessionId: string
}) {
  const [settings, setSettings] = useState<SessionNodeSettings | null>(null)
  const [nodes, setNodes] = useState<unknown>(null)
  const [operation, setOperation] = useState<SessionNodeMoveReceipt | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const retry = useRef<{ selection: string; generation: number; key: string; previewed: boolean } | null>(null)
  const revision = useRef(0)

  useEffect(() => {
    let current = true
    const refresh = () => {
      const at = ++revision.current
      client.load(sessionId).then(result => {
        if (current && at === revision.current) setSettings(result)
      }).catch(() => {})
    }
    refresh()
    const unsubscribe = subscribe?.(refresh)
    return () => { current = false; unsubscribe?.() }
  }, [client, subscribe, sessionId])

  useEffect(() => {
    if (!operation || operation.state === "delivered" || operation.state === "failed" || operation.state === "cancelled") return
    let current = true
    const interval = window.setInterval(async () => {
      try {
        const next = await client.receipt(sessionId, operation.id)
        if (!current) return
        if (next.state === "delivered" || next.state === "failed" || next.state === "cancelled") {
          const at = ++revision.current
          const settings = await client.load(sessionId).catch(() => null)
          if (!current) return
          if (settings && at === revision.current) setSettings(settings)
        }
        setOperation(next)
      } catch { /* keep the admitted operation visible until the connection returns */ }
    }, 2000)
    return () => { current = false; window.clearInterval(interval) }
  }, [client, operation, sessionId])

  useEffect(() => {
    const controller = new AbortController()
    fetchRunOnNodes(controller.signal).then(body => {
      if (!controller.signal.aborted) setNodes(body)
    }).catch(() => {})
    return () => controller.abort()
  }, [])

  if (!settings) return fallback
  const selected = nodeChoiceKey(settings.active)
  const isPending = operation?.state === "pending" || operation?.state === "delivering"
  const choices = [settings.active, ...settings.destinations]
  const options = choices.map(choice => ({
    value: nodeChoiceKey(choice),
    node: sessionInfoNodeFrom(nodes, choice.nodeId),
    label: choices.some(other => other !== choice && other.name === choice.name)
      ? choice.name + (choice.sessionRuntime ? " · " + choice.sessionRuntime.workspace : " · Local")
      : choice.name,
  }))

  async function select(selection: string) {
    if (!settings || saving || isPending || selection === selected) return
    const target = settings.destinations.find(choice => nodeChoiceKey(choice) === selection)
    if (!target) return
    const generation = settings.generation
    const previous = retry.current
    const attempt = previous?.selection === selection && previous.generation === generation
      ? previous : { selection, generation, key: crypto.randomUUID(), previewed: false }
    retry.current = attempt
    setSaving(true)
    setError(null)
    try {
      if (!attempt.previewed) {
        await client.preview(sessionId, generation, target, attempt.key)
        attempt.previewed = true
      }
      const result = await client.move(sessionId, generation, target, attempt.key)
      retry.current = null
      setOperation(result)
      const at = ++revision.current
      const next = await client.load(sessionId).catch(() => null)
      if (next && at === revision.current) setSettings(next)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn't change the session node.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <SettingChoice label="Node" slot="session-info-node" value={selected} options={options}
        disabled={!settings.canMove || saving || isPending} onChange={select} />
      {isPending && <p role="status" className="text-xs text-text-muted">Node change queued</p>}
      {settings.state === "held" && (
        <p role="status" data-slot="session-info-node-hold" className="text-xs text-text-muted">
          {settings.reason === "binding_activation_pending"
            ? "Waiting for this node to activate."
            : "This node is unavailable."} {settings.destinations.length > 0 && "Choose another node to continue."}
        </p>
      )}
      {(error || operation?.state === "failed" || operation?.state === "cancelled") && (
        <p role="alert" className="text-xs text-destructive">
          {error ?? operation?.error?.message ?? "The node change didn't complete."}
        </p>
      )}
    </>
  )
}

const CAP_TITLE = "Above this session's current cap"
const FULL_OFF_TITLE = "Full access is turned off in Settings"

/**
 * The session's access level, with one line saying what the shown level lets
 * the agent do. Full stays visible while it is turned off, so the person learns
 * where it is turned on. A refused change keeps the previous level and says why.
 */
function AccessLevelRow({ level, cap, choices, onChange, onRaiseCap, fullAccessEnabled, fullAccessSettingsHref, onNavigate }: {
  level: AccessLevel | null
  cap?: AccessLevel | null
  choices: AccessLevelChoice[]
  onChange?: (level: AccessLevel) => Promise<void>
  onRaiseCap?: (cap: AccessLevel) => Promise<void>
  fullAccessEnabled?: boolean
  fullAccessSettingsHref?: string
  onNavigate: () => void
}) {
  const [choosing, setChoosing] = useState<AccessLevel | null>(null)
  const [raisingCap, setRaisingCap] = useState(false)
  // A change the server accepted, shown until the host's stats catch up with it.
  const [accepted, setAccepted] = useState<AccessLevel | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { setAccepted(null) }, [level])
  const shown = choosing ?? accepted ?? level
  const fullOff = fullAccessEnabled === false && choices.some(choice => choice.level === "full")
  const aboveCap = choices.filter(choice => choice.disabledReason === "above_session_cap")
  const nextCap = aboveCap.find(choice => choice.level !== "full" || !fullOff)

  const raiseCap = async () => {
    if (!nextCap || !onRaiseCap) return
    setRaisingCap(true)
    setError(null)
    try {
      await onRaiseCap(nextCap.level)
    } catch (failure) {
      setError(failure instanceof Error && failure.message ? failure.message : "The session cap didn't change.")
    } finally {
      setRaisingCap(false)
    }
  }

  const choose = async (next: string) => {
    if (!onChange || !isAccessLevel(next)) return
    setChoosing(next)
    setError(null)
    try {
      await onChange(next)
      setAccepted(next)
    } catch (failure) {
      setError(failure instanceof Error && failure.message ? failure.message : "The access level didn't change.")
    } finally {
      setChoosing(null)
    }
  }

  return (
    <div data-slot="access-level-row" data-access-level={shown ?? undefined}>
      <SettingChoice
        slot="access-level-select"
        label="Permissions"
        value={shown ?? ""}
        current={shown ? { value: shown, label: ACCESS_LEVEL_LABELS[shown] } : undefined}
        options={choices.map(choice => choice.option)}
        onChange={onChange ? choose : undefined}
        disabled={!!choosing || raisingCap}
        optionDisabled={value => !!choices.find(choice => choice.level === value)?.disabledReason}
        optionTitle={option => {
          const reason = choices.find(choice => choice.level === option.value)?.disabledReason
          return reason === "above_session_cap" ? option.label + ": " + CAP_TITLE
            : reason === "full_access_not_enabled" ? option.label + ": " + FULL_OFF_TITLE
            : option.label
        }}
      />
      {!!cap && aboveCap.length > 0 && (
        <div className="pb-1 text-right text-[11px] leading-snug text-text-muted">
          <p>This session's cap is {ACCESS_LEVEL_LABELS[cap]}. A signed-in person can raise it.</p>
          {onRaiseCap && nextCap && (
            <button type="button" data-slot="raise-access-cap" disabled={raisingCap || !!choosing}
              onClick={() => void raiseCap()} className="mt-0.5 text-primary underline-offset-2 hover:underline">
              {raisingCap ? "Raising cap…" : `Raise cap to ${nextCap.option.label}`}
            </button>
          )}
        </div>
      )}
      {onChange && fullOff && (
        <p className="pb-1 text-right text-[11px] leading-snug">
          {fullAccessSettingsHref ? (
            <a data-slot="full-access-settings-link" href={fullAccessSettingsHref} onClick={onNavigate}
              className="text-primary underline-offset-2 hover:underline">
              Enable Full access in Settings
            </a>
          ) : (
            <span className="text-text-muted">Enable Full access in Settings</span>
          )}
        </p>
      )}
      {choosing && (
        <div className="flex items-center justify-end gap-1.5 pb-1 text-[10px] text-text-muted">
          <MorphSpinner color="var(--muted-foreground)" />
          <span>Changing to {ACCESS_LEVEL_LABELS[choosing]}...</span>
        </div>
      )}
      {error && <p role="alert" data-slot="access-level-error" className="pb-1 text-right text-xs text-red-400">{error}</p>}
    </div>
  )
}

const PERMISSION_ICONS: Record<AccessLevel, string> = {
  plan: "ph-bold ph-eye",
  ask: "ph-bold ph-shield-check",
  auto: "ph-bold ph-sparkle",
  full: "ph-bold ph-shield-warning",
}

/** The status dot on the hero's avatar: the host's status word, drawn from design-system tones. */
function statusDotClass(status?: string): string {
  switch (status?.toLowerCase()) {
    case "active": case "thinking": case "starting": case "working": return "bg-accent-teal"
    case "error": return "bg-accent-red"
    case "stopped": case "archived": return "bg-text-muted"
    default: return "bg-accent-gold"
  }
}

function TabCount({ n }: { n: number }) {
  return <span className="rounded bg-overlay-6 px-1 text-[10px] tabular-nums text-text-muted">{n}</span>
}

const EMPTY: never[] = []

export function SessionStatsModal(props: Props) {
  const {
    open, onOpenChange, stats, messages, agent, modelOptions, effortOptions, qualityTierOptions, providerOptions,
    providerUsage, providerUsageLoading, onResetUsage, resetting, onConfigChange, onAccessLevelChange, onAccessCapRaise, inferenceSettingsClient, nodeSettingsClient, modelDigestClient, subscribeInferenceSettings, fullAccessEnabled, fullAccessSettingsHref,
    children, behaviourSummary, subtitle, skills, node, workspace, memory, instructions, workingOn, nodeExtra, workspaceExtra, primaryLink,
    initialTab = "overview", historyPartial, titleLeading, group, discussionUsage, usageCost, overviewUsageCost,
  } = props
  const { t } = useUiText()
  const s = stats ?? {} as SessionStats
  const maxContext = getMaxContext(s)
  const pct = getContextPercent(s)
  const userMessages = messages.filter(m => m.role === "user").length
  const [updating, setUpdating] = useState(false)
  const [tab, setTab] = useState(initialTab)
  const popupRef = useRef<HTMLDivElement>(null)
  const providerValue = s.providerEntity ?? s.provider
  const providerOption = findOption(providerOptions, providerValue)
  const qualityTierOption = findOption(qualityTierOptions, s.qualityTier)
  const thinking = formatProviderEffort(s.effort)
  // Loaded once per open; null without a client, while loading and after a failure.
  const digest = useModelDigest(modelDigestClient, open)

  // Worked out from the loaded messages, and only while the modal is open.
  const usedSkills = useMemo(() => open && skills ? deriveUsedSkills(messages) : EMPTY, [open, skills, messages])
  // Only the MCP servers this conversation can reach count: their slugs pick them out of the tool names.
  const mcpSlugs = useMemo(() => skills ? [
    ...skills.items.filter(item => item.kind === "mcp").map(item => item.slug ?? item.name),
    ...(skills.attached ?? []).filter(item => item.kind === "mcp").map(item => item.slug ?? item.name),
  ] : EMPTY, [skills])
  const usedMcp = useMemo(() => open && mcpSlugs.length > 0 ? deriveUsedMcpServers(messages, mcpSlugs) : EMPTY, [open, mcpSlugs, messages])
  const openedMemory = useMemo(() => open && memory ? deriveOpenedMemory(messages, memory.root) : EMPTY, [open, memory, messages])
  const toolCalls = useMemo(() => open ? countToolCalls(messages) : 0, [open, messages])

  useLayoutEffect(() => { if (open) setTab(initialTab) }, [open, initialTab])

  const accessChoices = accessLevelChoices({ supported: s.supportedAccessLevels, max: s.maxAccessLevel, fullAccessEnabled })
  const accessLevel = isAccessLevel(s.accessLevel) ? s.accessLevel : null
  const accessRow = (accessLevel || accessChoices.length > 0) && (
    <AccessLevelRow
      key={s.sessionId ?? undefined}
      level={accessLevel}
      cap={s.maxAccessLevel}
      choices={accessChoices}
      onRaiseCap={onAccessCapRaise}
      fullAccessEnabled={fullAccessEnabled}
      onChange={onAccessLevelChange ?? (onConfigChange ? level => onConfigChange({ accessLevel: level }) : undefined)}
      fullAccessSettingsHref={fullAccessSettingsHref}
      onNavigate={() => onOpenChange(false)}
    />
  )

  const handleConfigChange = async (config: SessionConfigChange) => {
    if (!onConfigChange) return
    setUpdating(true)
    try {
      await onConfigChange(config)
    } finally {
      setUpdating(false)
    }
  }

  const close = () => onOpenChange(false)
  const attachedCount = skills?.attached?.length ?? 0
  const capabilityCount = (skills?.items.length ?? 0) + attachedCount
  const showInstructions = !memory && !!instructions
  const showWorkspace = !!(node || workspace || nodeExtra || workspaceExtra)
  const tabs: { value: SessionInfoTab; label: string; icon: string; count?: number }[] = [
    { value: "overview", label: "Overview", icon: "ph-bold ph-sparkle" },
    ...(skills ? [{ value: "skills" as const, label: "Capabilities", icon: "ph-bold ph-puzzle-piece", count: capabilityCount }] : []),
    ...(memory ? [{ value: "memory" as const, label: "Memory", icon: "ph-bold ph-brain" }] : []),
    ...(showInstructions ? [{ value: "memory" as const, label: "Instructions", icon: "ph-bold ph-files" }] : []),
    ...(showWorkspace ? [{ value: "workspace" as const, label: "Workspace", icon: "ph-bold ph-folder-simple" }] : []),
    { value: "settings", label: "Settings", icon: "ph-bold ph-sliders-horizontal" },
    { value: "usage", label: "Usage", icon: "ph-bold ph-chart-bar" },
  ]
  const activeTab = tabs.some(t => t.value === tab) ? tab : "overview"

  const title = agent?.name ?? s.name ?? "Session"
  const heroSubtitle = subtitle ?? (agent ? s.name : undefined)
  const providerLabel = providerOption?.label ?? providerValue
  const modelLabel = shortModel(s.model)
  // The host's own label for the model when it has one, else the id said as a person would.
  const modelFriendly = findOption(modelOptions, currentModelAlias(s.model))?.label ?? findOption(modelOptions, s.model)?.label ?? formatModelName(modelLabel)
  const providerChip = [providerLabel, s.model ? modelFriendly : null].filter(Boolean).join(" · ")
  const digestEntry = digest ? findCurrentDigestEntry(digest.entries,
    { provider: providerValue, qualityTier: s.qualityTier, model: s.model }, { providerOptions, qualityTierOptions }) : null
  const link = primaryLink ?? (agent?.href ? { href: agent.href, label: `Open ${agent.name}` } : null)

  const usageWindow = providerUsage?.buckets[0]?.windows[0]
  const usageWindowLeft = usageWindow ? remainingProviderUsage(usageWindow) : null
  const cost = s.costUsd != null ? `${formatCostShort(s.costUsd)}${s.costEstimated ? " est." : ""}` : null

  // The discussion's sessions when the host passes them (undefined while loading, null on a
  // failure); otherwise this session alone, from its stats. The deprecated nodes stand in only
  // while the host passes no discussion usage.
  const hostUsage = "discussionUsage" in props
  const usageLoading = hostUsage && discussionUsage === undefined
  const usageFailed = hostUsage && discussionUsage === null
  const legacyCard = !hostUsage && usageCost != null
  const legacyGlance = !hostUsage && overviewUsageCost != null
  const usage: DiscussionUsage = discussionUsage ?? { sessions: [currentSessionUsage(s)], unavailableCount: 0 }
  const shares = computeDiscussionUsageShares(usage, digest, { providerOptions, qualityTierOptions })
  const glance = legacyGlance || usageLoading ? null : discussionUsageGlance(shares, t)
  const currentPlan = shares.sessions.find(item => item.session.role === "current")?.plan ?? null
  const duration = s.startedAt ? formatDuration(s.startedAt) : null
  const skillsResolved = skills ? resolveCapabilities(skills, usedSkills, usedMcp) : null
  const usedChips = skillsResolved?.used.slice(0, 4) ?? []

  const activeBehaviours = behaviourSummary?.filter(item => item.checked).length ?? 0

  const overview = (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-2">
        {skills && skillsResolved && (
          <GlanceTile slot="session-info-tile-skills" icon="ph-bold ph-puzzle-piece" title="Capabilities"
            value={`${capabilityCount} available${attachedCount ? ` · ${attachedCount} attached` : ""}`} onClick={() => setTab("skills")}>
            <span className="flex flex-wrap items-center gap-1">
              {usedChips.map(skill => (
                <Chip key={skill.id} icon={skill.icon || (skill.kind === "mcp" ? "ph-bold ph-plugs-connected" : "ph-bold ph-puzzle-piece")}
                  className="h-5 text-[11px]">{skill.name}</Chip>
              ))}
              {skillsResolved.used.length > usedChips.length && (
                <span className="text-[11px] text-text-muted">+{skillsResolved.used.length - usedChips.length}</span>
              )}
              <span className="text-[11px] text-text-muted">
                {skillsResolved.used.length > 0 ? "used here" : "none used here yet"}
              </span>
            </span>
          </GlanceTile>
        )}
        {memory && (
          <GlanceTile slot="session-info-tile-memory" icon="ph-bold ph-brain" title="Memory"
            value={`${memory.readAtStart.length} startup notes · ${withoutPaths(openedMemory, memory.readAtStart.map(note => note.path)).length} opened`} onClick={() => setTab("memory")}>
            {memorySummary(memory) && (
              <span className="flex items-center gap-1.5 text-[11px] text-text-muted">
                {memory.mood?.colorValue && (
                  <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: memory.mood.colorValue }} />
                )}
                <span className="truncate">{memorySummary(memory)}</span>
              </span>
            )}
          </GlanceTile>
        )}
        {showInstructions && instructions && (
          <GlanceTile slot="session-info-tile-instructions" icon="ph-bold ph-files" title="Instructions"
            value={instructions.files.map(file => file.path.split("/").pop()).join(" · ") || "Instruction files"}
            onClick={() => setTab("memory")}>
            <span className="text-[11px] text-text-muted">
              {instructions.files.length} {instructions.files.length === 1 ? "file" : "files"}
              {instructions.skillsFolder?.count != null ? ` · ${instructions.skillsFolder.count} skills` : ""}
            </span>
          </GlanceTile>
        )}
        {showWorkspace && (
          <GlanceTile slot="session-info-tile-workspace"
            icon={workspace?.kind === "repository" ? "ph-bold ph-git-branch" : "ph-bold ph-folder-simple"}
            title="Workspace" value={workspace?.summary ?? node?.name ?? "Node"} onClick={() => setTab("workspace")}>
            {node && (
              <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-text-muted">
                <NodeIcon icon={node.icon} color={node.color} os={node.os} className="text-xs" />
                <span className="shrink-0 text-foreground">{node.name}</span>
                {node.folder && <code className="truncate font-mono" title={node.folder}>{node.folder}</code>}
              </span>
            )}
          </GlanceTile>
        )}
        {!!behaviourSummary?.length && (
          <GlanceTile slot="session-info-tile-behaviour" icon="ph-bold ph-sliders-horizontal" title="Behaviour"
            value={activeBehaviours ? activeBehaviours + " on" : "All off"} onClick={() => setTab("settings")}>
            <span className="flex flex-wrap items-center gap-1">
              {behaviourSummary.map(item => (
                <Chip key={item.key} icon={item.icon} className={cn("h-5 text-[11px]", !item.checked && "text-text-muted")}
                  style={item.checked && item.accent ? { color: item.accent } : undefined}>
                  {item.title}<span className="sr-only">{item.checked ? " on" : " off"}</span>
                </Chip>
              ))}
            </span>
          </GlanceTile>
        )}
        <GlanceTile slot="session-info-tile-usage" icon="ph-bold ph-chart-bar" title="Usage"
          value={legacyGlance || usageLoading ? [cost, duration].filter(Boolean).join(" · ") || "--" : glance?.value ?? "--"}
          onClick={() => setTab("usage")}>
          {legacyGlance ? overviewUsageCost : glance?.sub && (
            <span className="text-[11px] tabular-nums text-text-muted" data-slot="session-info-usage-sub">{glance.sub}</span>
          )}
          {usageWindow && usageWindowLeft != null && (
            <span className="flex items-center gap-2 text-[11px] text-text-muted">
              <Bar pct={usageWindow.usedPercent} color={usageToneColor(usageWindow.usedPercent)} className="flex-1" />
              <span className="shrink-0">{usageWindowLeft}% left · {formatProviderUsageWindow(usageWindow.windowDurationMinutes)}</span>
            </span>
          )}
        </GlanceTile>
      </div>

      {workingOn && (
        <div>
          <SectionLabel>Working on</SectionLabel>
          <Tile className="flex items-center gap-2.5" data-slot="session-info-working-on">
            <i aria-hidden="true" className="ph-bold ph-git-diff text-sm text-text-muted" />
            <span className="flex-1 text-xs text-foreground">{workingOn.summary}</span>
          </Tile>
        </div>
      )}
    </div>
  )

  const nodeSetting = node && (
    <SettingChoice label="Node" slot="session-info-node" value={node.name} />
  )
  const providerSetting = providerValue && (
    <SettingChoice label="Provider" slot="session-info-provider" value={providerValue}
      current={{ ...providerOption, value: providerValue, label: providerLabel ?? providerValue }} />
  )
  const modelSetting = <SettingChoice label="Model" slot="session-info-model" value={s.model ?? ""}
    current={{ value: s.model ?? "", label: modelLabel }} />
  const thinkingSetting = thinking && <SettingChoice label="Thinking" slot="session-info-thinking"
    value={s.effort ?? ""} current={{ value: s.effort ?? "", label: thinking }} />
  const legacyQualityOptions = qualityTierOptions ? undefined : effortOptions
  const qualityValue = s.qualityTier || ""

  const settings = (
    <div className="min-w-0" data-slot="session-info-settings">
      {open && nodeSettingsClient && s.sessionId ? (
        <NodeSettingsRow key={"node:" + s.sessionId} client={nodeSettingsClient} fallback={nodeSetting}
          subscribe={subscribeInferenceSettings} sessionId={s.sessionId} />
      ) : nodeSetting}
      {open && inferenceSettingsClient && s.sessionId ? (
        <InferenceSettingsRows key={"inference:" + s.sessionId} client={inferenceSettingsClient} subscribe={subscribeInferenceSettings} sessionId={s.sessionId}
          model={s.model} effort={s.effort} providerOptions={providerOptions} providerFallback={providerSetting}
          fallback={<>{providerSetting}{modelSetting}{thinkingSetting}</>}
          digest={digest} qualityTier={s.qualityTier} qualityTierOptions={qualityTierOptions} />
      ) : (
        <>
          {providerSetting}
          {onConfigChange && modelOptions ? (
            <SettingChoice label="Model" slot="session-info-model" value={currentModelAlias(s.model)}
              current={{ value: s.model ?? "", label: modelLabel }} options={modelOptions}
              onChange={model => handleConfigChange({ model })} disabled={updating} />
          ) : modelSetting}
          {thinkingSetting}
        </>
      )}
      {onConfigChange && legacyQualityOptions ? (
        <SettingChoice label="Quality" slot="session-info-quality" value={s.effort || "high"} options={legacyQualityOptions}
          onChange={effort => handleConfigChange({ effort })} disabled={updating} />
      ) : (qualityValue || (onConfigChange && qualityTierOptions)) && (
        <SettingChoice label="Quality" slot="session-info-quality" value={qualityValue}
          current={qualityTierOption} options={qualityTierOptions} disabled={updating}
          onChange={onConfigChange && qualityTierOptions ? qualityTier => handleConfigChange({ qualityTier }) : undefined}
          menu={onConfigChange && qualityTierOptions && digest && providerValue
            && digestCoversMenu({ mode: "tier", entries: digest.entries, provider: providerValue, providerOptions })
            ? choose => (
              <ModelDigestMenu mode="tier" entries={digest.entries} sources={digest.sources} provider={providerValue}
                providerOptions={providerOptions ?? []} qualityTierOptions={qualityTierOptions} value={qualityValue} onValueChange={choose} />
            ) : undefined} />
      )}
      {accessRow}
      {updating && (
        <div className="mt-1 flex items-center gap-1.5 text-[10px] text-text-muted">
          <MorphSpinner color="var(--muted-foreground)" />
          <span>Restarting session...</span>
        </div>
      )}
      {children && (
        <div className="mt-4">
          <SectionLabel>Behaviour</SectionLabel>
          <div className="flex flex-col gap-2">{children}</div>
        </div>
      )}
    </div>
  )

  // The cost and its share of the plan, the plan's windows, the model, then this session's activity.
  const usageTab = (
    <div className="flex flex-col gap-5" data-slot="session-info-usage">
      {legacyCard ? open && activeTab === "usage" && usageCost : (
        <DiscussionUsageCard shares={shares} discussion={hostUsage} loading={usageLoading} failed={usageFailed}
          sources={digest?.sources} onNavigate={close} />
      )}
      <ProviderUsageBlock usage={providerUsage} loading={providerUsageLoading} onResetUsage={onResetUsage} resetting={resetting}
        plan={currentPlan} />
      {digestEntry && digest && (
        <ModelDigestDetails entry={digestEntry} totalRanked={digest.totalRanked} sources={digest.sources} className="" />
      )}
      <div data-slot="session-info-session-stats">
        <SectionLabel trailing={pct != null ? (
          <span className="text-[11px] text-text-muted">{t("usage.contextPercent", { percent: pct })}</span>
        ) : undefined}>
          {hostUsage ? t("usage.thisSession") : t("usage.activity")}
        </SectionLabel>
        {pct != null && <Bar pct={pct} color={usageToneColor(pct)} className="mb-2.5" />}
        <div className="grid grid-cols-2 gap-2.5 min-[560px]:grid-cols-3">
          <StatTile label="Context" value={formatTokens(getContextTokens(s) || null)} sub={getContextTokens(s) ? `/ ${formatTokens(maxContext)}` : undefined} />
          <StatTile label="Output" value={formatTokens(s.outputTokens)} />
          <StatTile label="Messages" value={String(s.messageCount || messages.length)} sub={`${userMessages} from you`} />
          <StatTile label="Tool calls" value={String(toolCalls)} />
          {duration && <StatTile label="Duration" value={duration} />}
        </div>
      </div>
      <PromptCacheBlock usage={s.promptCache} />
    </div>
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Opening lands focus on the dialog itself so the selected tab does not show a focus ring
          (Alt+I is a keyboard open, so focusing the first tab would always draw one). Tab moves in as usual. */}
      <DialogContent ref={popupRef} initialFocus={popupRef} tabIndex={-1}
        className="gap-0 p-0" style={{ maxWidth: "min(760px, calc(100% - 2rem))" }}>
        <div className="shrink-0 px-5 pt-5 pb-4" data-slot="session-info-hero">
          <div className="flex items-center gap-4">
            <div className="relative shrink-0">
              {agent ? (
                agent.avatarUrl ? (
                  <img src={agent.avatarUrl} alt="" className="size-16 rounded-full object-cover object-top" />
                ) : (
                  <div aria-hidden="true" className="grid size-16 place-items-center rounded-full bg-overlay-6 text-xl font-semibold text-contrast">
                    {agent.name.slice(0, 1).toUpperCase()}
                  </div>
                )
              ) : (
                <div aria-hidden="true" className="grid size-14 place-items-center rounded-xl bg-primary-a15 text-primary">
                  <i className="ph-bold ph-code text-2xl" />
                </div>
              )}
              {s.status && (
                <span title={s.status} aria-hidden="true"
                  className={cn("absolute -right-0.5 -bottom-0.5 size-3.5 rounded-full ring-2 ring-popover", statusDotClass(s.status))} />
              )}
            </div>
            <div className="min-w-0 flex-1">
              {group && (
                <div className="mb-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-text-muted" data-slot="session-info-group">
                  {group.icon && <i aria-hidden="true" className={cn(group.icon, "shrink-0 text-xs")} />}
                  <span className="truncate">{group.name}</span>
                </div>
              )}
              <div className="flex items-baseline gap-2">
                <DialogTitle className="truncate text-lg font-semibold text-contrast">{title}</DialogTitle>
                {s.status && <span className="shrink-0 text-xs text-text-muted" data-slot="session-info-status">{s.status.toLowerCase()}</span>}
              </div>
              {heroSubtitle && (
                <div className="flex min-w-0 items-center gap-2">
                  {titleLeading && (
                    <span className="relative size-5 shrink-0 overflow-hidden rounded-md bg-overlay-6" data-slot="session-info-title-leading">
                      {titleLeading}
                    </span>
                  )}
                  <p className="truncate text-sm text-text-muted">{heroSubtitle}</p>
                </div>
              )}
              <div className="mt-2 flex flex-wrap gap-1.5" data-slot="session-info-chips">
                {providerChip && (
                  <Chip title="Provider and model"
                    trailing={digestEntry ? <DigestRankBadge entry={digestEntry} /> : undefined}>{providerChip}</Chip>
                )}
                {s.qualityTier && (
                  <Chip title="Quality" style={qualityTierOption?.color ? { color: qualityTierOption.color } : undefined}>
                    {qualityTierOption?.label ?? s.qualityTier}
                  </Chip>
                )}
                {accessLevel && (
                  <Chip title="Permissions" icon={PERMISSION_ICONS[accessLevel]}>{ACCESS_LEVEL_LABELS[accessLevel]}</Chip>
                )}
                {node && (
                  <span title={`Runs on ${node.name}`} data-slot="session-info-node-chip"
                    className="inline-flex h-6 max-w-full items-center gap-1.5 rounded-md bg-overlay-6 px-2 text-xs text-foreground">
                    <NodeIcon icon={node.icon} color={node.color} os={node.os} />
                    <span className="truncate">{node.name}</span>
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        <Tabs value={activeTab} onValueChange={value => setTab(String(value) as SessionInfoTab)} className="min-h-0 flex-1 gap-0">
          <div className="px-5">
            <TabsList variant="settings" aria-label="Session info">
              {tabs.map(t => (
                <TabsTrigger key={t.label} value={t.value}>
                  <i aria-hidden="true" className={cn(t.icon, "text-[13px]")} />
                  {t.label}
                  {t.count != null && <TabCount n={t.count} />}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          {/* A fixed height: switching tabs never resizes the modal. */}
          <div data-slot="session-stats-scroll"
            className="h-[min(430px,calc(100svh-17rem))] min-h-40 overflow-y-auto overscroll-contain px-5 py-4">
            <TabsContent value="overview">{overview}</TabsContent>
            {skills && (
              <TabsContent value="skills">
                <CapabilitiesPanel skills={skills} usedSkills={usedSkills} usedMcp={usedMcp} agentName={agent?.name}
                  historyPartial={historyPartial} onNavigate={close} />
              </TabsContent>
            )}
            {memory && (
              <TabsContent value="memory">
                <MemoryPanel memory={memory} opened={openedMemory} historyPartial={historyPartial} onNavigate={close} />
              </TabsContent>
            )}
            {showInstructions && instructions && (
              <TabsContent value="memory"><InstructionsPanel instructions={instructions} /></TabsContent>
            )}
            {showWorkspace && (
              <TabsContent value="workspace">
                <div className="flex flex-col gap-5">
                  <NodeSection node={node} extra={nodeExtra} />
                  {workspace && (
                    <WorkspaceSection workspace={workspace} onNavigate={close}
                      label={workspace.kind === "repository" ? "Repository" : "Workspace"} />
                  )}
                  {workspaceExtra}
                </div>
              </TabsContent>
            )}
            <TabsContent value="settings">{settings}</TabsContent>
            <TabsContent value="usage">{usageTab}</TabsContent>
          </div>
        </Tabs>

        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-overlay-6 px-5 py-2" data-slot="session-info-footer">
          {s.discussionId && <IdentifierChip short="Discussion" label="Discussion ID" value={s.discussionId} kind="discussion" />}
          {s.sessionId && <IdentifierChip short="Session" label="Session ID" value={s.sessionId} kind="session" />}
          {s.jobHash && <IdentifierChip short="Job" label="Job hash" value={s.jobHash} kind="job" />}
          <span className="flex-1" />
          {link && (
            <a href={link.href} onClick={close} data-slot="session-info-primary-link"
              className={buttonVariants({ variant: "ghost", size: "sm", className: "text-text-muted" })}>
              <Icon name="ph-bold ph-arrow-square-out" aria-hidden="true" className="size-3.5" /> {link.label}
            </a>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
