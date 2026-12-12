import { useCallback, useEffect, useRef, useState } from "react"
import { useToast } from "@redbamboo/ui"
import type { SessionInfoButtonProps } from "../types"
import type { ProviderUsageSnapshot } from "../types"
import { claimProviderUsageAlerts, resetMessages } from "../lib/provider-usage"
import { SessionStatsModal } from "./session-stats-modal"

function alertStorage(): Storage | null {
  if (typeof window === "undefined") return null
  try { return window.localStorage } catch { return null }
}

function formatResetForToast(value?: string | null): string | undefined {
  if (!value) return undefined
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date)
}

export function SessionInfoButton({ stats, loadProviderUsage, resetProviderUsage, open: controlledOpen, onOpenChange, children, ...modalProps }: SessionInfoButtonProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const open = controlledOpen ?? uncontrolledOpen
  const [providerUsage, setProviderUsage] = useState<ProviderUsageSnapshot | null>(null)
  const [providerUsageLoading, setProviderUsageLoading] = useState(false)
  const providerUsageRequest = useRef(0)
  const [loadedFor, setLoadedFor] = useState<string>()
  const [resetting, setResetting] = useState(false)
  const resetPending = useRef(false)
  const { toast } = useToast()
  const providerId = stats?.provider ?? stats?.providerEntity
  const setOpen = useCallback((nextOpen: boolean) => {
    if (controlledOpen === undefined) setUncontrolledOpen(nextOpen)
    onOpenChange?.(nextOpen)
  }, [controlledOpen, onOpenChange])

  const refreshProviderUsage = useCallback(async (forceRefresh = false) => {
    const request = ++providerUsageRequest.current
    if (!loadProviderUsage || !providerId) {
      setProviderUsage(null)
      setProviderUsageLoading(false)
      return
    }
    setProviderUsageLoading(true)
    try {
      const usage = await loadProviderUsage(providerId, forceRefresh)
      if (request !== providerUsageRequest.current) return
      setLoadedFor(providerId)
      setProviderUsage(usage)
      if (!usage) return

      for (const alert of claimProviderUsageAlerts(usage, alertStorage())) {
        const reset = formatResetForToast(alert.resetsAt)
        const remaining = Math.max(0, Math.round((100 - alert.usedPercent) * 10) / 10)
        toast(alert.threshold === 100
          ? {
              title: `${alert.provider} usage limit reached`,
              description: `${alert.bucket} · ${alert.windowLabel}${reset ? ` · resets ${reset}` : ""}`,
              variant: "error",
            }
          : {
              title: `${alert.provider} usage at ${Math.round(alert.usedPercent)}%`,
              description: `${remaining}% left in ${alert.bucket} · ${alert.windowLabel}${reset ? ` · resets ${reset}` : ""}`,
              variant: "default",
            })
      }
    } catch {
      // Provider usage is optional. A provider/account lookup failure must never disturb chat.
      if (request === providerUsageRequest.current) setProviderUsage(null)
    } finally {
      if (request === providerUsageRequest.current) setProviderUsageLoading(false)
    }
  }, [loadProviderUsage, providerId, toast])

  useEffect(() => {
    void refreshProviderUsage(false)
  }, [refreshProviderUsage, stats?.sessionId, stats?.status, stats?.messageCount, stats?.outputTokens])

  useEffect(() => {
    if (open) void refreshProviderUsage(true)
  }, [open, refreshProviderUsage])

  const usage = loadedFor === providerId ? providerUsage : null
  const expiry = usage?.resetCreditExpirations?.[0]
  useEffect(() => {
    if (!open || !expiry) return
    const deadline = Date.parse(expiry)
    if (!Number.isFinite(deadline)) return
    let timer: ReturnType<typeof setTimeout>
    const check = () => {
      const delay = deadline - Date.now()
      if (delay <= 0) void refreshProviderUsage(true)
      else timer = setTimeout(check, Math.min(delay, 2_147_483_647))
    }
    check()
    return () => clearTimeout(timer)
  }, [open, expiry, refreshProviderUsage])

  // A response can arrive after switching sessions. Refresh only the current provider.
  const refreshCurrent = useRef(refreshProviderUsage)
  useEffect(() => { refreshCurrent.current = refreshProviderUsage }, [refreshProviderUsage])
  const resetUsage = resetProviderUsage && providerId && usage?.resetOffer ? async () => {
    if (!usage.resetOffer || resetPending.current) return
    resetPending.current = true
    setResetting(true)
    try {
      const outcome = await resetProviderUsage(providerId, usage.resetOffer, crypto.randomUUID())
      if (!Object.hasOwn(resetMessages, outcome)) throw new Error("Unrecognized usage reset outcome")
      toast({ title: resetMessages[outcome], variant: outcome === "reset" ? "success" : "default" })
    } catch {
      toast({ title: "Couldn’t confirm the reset", description: "Check usage before trying again.", variant: "error" })
    } finally {
      setProviderUsage(null)
      await refreshCurrent.current(true)
      resetPending.current = false
      setResetting(false)
    }
  } : undefined

  // Full access runs everything without asking: the button says so wherever the chat is open.
  const fullAccess = stats?.accessLevel === "full"

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring-a50 ${fullAccess
          ? "bg-amber-400/15 text-amber-400 hover:bg-amber-400/25 hover:text-amber-300"
          : "text-text-muted hover:bg-overlay-10 hover:text-contrast"}`}
        title={fullAccess ? "Session info: Full access is on" : "Session info"}
        aria-label={fullAccess ? "Open session info. Full access is on" : "Open session info"}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-slot="session-info-trigger"
        data-access-level={stats?.accessLevel ?? undefined}
      >
        <i aria-hidden="true" className={`ph-bold ${fullAccess ? "ph-shield-warning" : "ph-info"} text-sm`} />
        <span>Info</span>
      </button>

      <SessionStatsModal
        {...modalProps}
        open={open}
        onOpenChange={setOpen}
        stats={stats}
        providerUsage={usage}
        onResetUsage={resetUsage}
        resetting={resetting}
        providerUsageLoading={providerUsageLoading}
      >
        {children}
      </SessionStatsModal>
    </>
  )
}

/** @deprecated Use SessionInfoButton. */
export const ContextIndicator = SessionInfoButton
