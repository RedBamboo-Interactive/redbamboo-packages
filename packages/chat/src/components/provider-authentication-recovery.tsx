import {
  projectProviderAuthenticationRecovery,
  type ProviderAuthenticationRecoveryProps,
} from "../lib/provider-authentication-recovery"

export function ProviderAuthenticationRecovery(props: ProviderAuthenticationRecoveryProps) {
  const recovery = projectProviderAuthenticationRecovery(props)

  return (
    <div
      data-slot="provider-authentication-recovery"
      className={recovery
        ? "flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md border border-border-subtle bg-overlay-4 px-3 py-2 text-sm"
        : "sr-only"}
    >
      <div role="status" aria-atomic="true" className="min-w-0 basis-56 grow">
        {recovery && (
          <>
            <p className="font-medium text-text-primary">{recovery.status}</p>
            <p className="text-text-muted">{recovery.guidance}</p>
          </>
        )}
      </div>
      {recovery?.link && (
        <a
          className="inline-flex min-h-11 max-w-full items-center rounded-md bg-overlay-8 px-3 py-2 font-medium text-text-primary hover:bg-overlay-12 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          href={recovery.link.href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {recovery.link.label}
          <span className="sr-only"> (opens Setup in a new tab)</span>
        </a>
      )}
    </div>
  )
}
