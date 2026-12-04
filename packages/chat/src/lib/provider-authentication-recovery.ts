export type ProviderAuthenticationAction = "reconnect" | "replace_key"

export interface ProviderAuthenticationRecoveryProps {
  /** The authorized session's latest terminal turn. Clear during a newer turn
   * or whenever the current session snapshot is unresolved. */
  lastTurn?: {
    authenticationAction?: ProviderAuthenticationAction | null
    outcome?: string | null
    turnId?: string | null
    endedAt?: string | null
  } | null
  /** Provider slug and node scope attributed to this session by the host. */
  providerSlug?: string | null
  nodeScope?: "local" | "remote" | "unknown" | null
  /** Setup intents confirmed available to the current user for this provider and node. */
  setupActions?: readonly ProviderAuthenticationAction[]
}

export interface ProviderAuthenticationRecoveryPresentation {
  action: ProviderAuthenticationAction
  status: string
  guidance: string
  link: { href: string; label: string } | null
}

export function projectProviderAuthenticationRecovery({
  lastTurn,
  providerSlug,
  nodeScope,
  setupActions,
}: ProviderAuthenticationRecoveryProps): ProviderAuthenticationRecoveryPresentation | null {
  const action = lastTurn?.authenticationAction
  if (action !== "reconnect" && action !== "replace_key") return null

  const status = action === "reconnect"
    ? "The provider needs to be reconnected after the latest turn."
    : "The provider API key needs to be replaced after the latest turn."

  if (nodeScope === "local" && providerSlug === "codex-default" && setupActions?.includes(action)) {
    return {
      action,
      status,
      guidance: "Opens Setup in a new tab.",
      link: {
        href: `/setup?provider=codex-default&intent=${action}`,
        label: action === "reconnect" ? "Reconnect" : "Replace API key",
      },
    }
  }

  return {
    action,
    status,
    guidance: nodeScope === "remote"
      ? "Contact the provider administrator for this chat’s compute node."
      : "Check the provider settings for this chat or contact your provider administrator.",
    link: null,
  }
}
