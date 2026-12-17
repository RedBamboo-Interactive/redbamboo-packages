import { useUiTranslation } from "@redbamboo/ui"
import type { ReactNode } from "react"
import {
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Badge,
  Separator,
} from "@redbamboo/ui"

export interface AboutApp {
  name: string
  version: string
  description?: string
  icon?: string
}

export interface AboutDialogProps {
  app: AboutApp
  appGitHub?: string
  companyGitHub?: string
  discordInvite?: string
  latestVersion?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  banner?: ReactNode
}

function fmtVersion(v: string) {
  const development = v.match(/^\d+\.\d+\.\d+-dev(?:\+(.+))?$/i)
  if (development) return development[1] ? `dev+${development[1]}` : "dev"
  return v.startsWith("v") ? v : `v${v}`
}

function AboutDialog({
  app,
  appGitHub,
  companyGitHub,
  discordInvite,
  latestVersion,
  open,
  onOpenChange,
  banner,
}: AboutDialogProps) {
  const { t: uiText } = useUiTranslation("utility")
  const hasUpdate = latestVersion && latestVersion !== app.version

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-slot="about-dialog" className={banner ? "p-0 gap-0 overflow-hidden" : undefined}>
        {banner && (
          <div className="relative h-40 overflow-hidden">
            {banner}
          </div>
        )}
        <DialogHeader className={banner ? "px-6 pt-4" : undefined}>
          {!banner && (
            <div className="flex items-center gap-3">
              {app.icon && (
                <div className="flex size-10 items-center justify-center rounded-lg bg-primary-a10">
                  <i className={cn(app.icon, "text-lg text-primary")} />
                </div>
              )}
              <div>
                <DialogTitle>{app.name}</DialogTitle>
                <Badge variant="secondary" className="mt-1.5 text-[0.7rem]">
                  {fmtVersion(app.version)}
                </Badge>
              </div>
            </div>
          )}
          {banner && (
            <div className="flex items-center gap-3">
              <div>
                <DialogTitle>{app.name}</DialogTitle>
                <Badge variant="secondary" className="mt-1.5 text-[0.7rem]">
                  {fmtVersion(app.version)}
                </Badge>
              </div>
            </div>
          )}
          {app.description && (
            <DialogDescription>{app.description}</DialogDescription>
          )}
        </DialogHeader>

        <div className={banner ? "px-6 pt-4 pb-4 space-y-4" : "space-y-4"}>
          {hasUpdate && (
            <div className="flex items-center gap-2 rounded-lg border border-accent-teal-a30 bg-accent-teal-a5 px-3 py-2 text-sm text-accent-teal">
              <i className="ph-bold ph-arrow-circle-up text-xs" />
              <span>
                {uiText("version")} <strong>{fmtVersion(latestVersion)}</strong> {uiText("available")}
              </span>
            </div>
          )}

          <Separator />

          <div className="space-y-3">
            <div>
              <p className="text-sm font-medium">RedBamboo Interactive</p>
              <p className="text-xs text-muted-foreground">
                {uiText("openSourceToolsForCreatorsAndDevelopers")}
              </p>
            </div>

            {discordInvite && (
              <a
                href={discordInvite}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex w-fit items-center gap-2 rounded-full border border-[#5865f2]/30 bg-[#5865f2]/10 px-3 py-1.5 text-sm font-medium text-[#7782f3] transition-colors hover:border-[#5865f2]/50 hover:bg-[#5865f2]/15 hover:text-[#8993f5]"
              >
                <i className="ph-bold ph-discord-logo" />
                {uiText("joinOurDiscord")}
              </a>
            )}

            {(appGitHub || companyGitHub) && (
              <div className="flex flex-col gap-1.5">
                {appGitHub && (
                  <a
                    href={appGitHub}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <i className="ph-bold ph-github-logo" />
                    {app.name}
                  </a>
                )}
                {companyGitHub && (
                  <a
                    href={companyGitHub}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <i className="ph-bold ph-github-logo" />
                    RedBamboo Interactive
                  </a>
                )}
              </div>
            )}
          </div>
        </div>

        <DialogFooter showCloseButton className={banner ? "mx-0 mb-0 px-6 py-4" : undefined}>
          <p className="mr-auto text-xs text-muted-foreground">{uiText("mitLicense")}</p>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export { AboutDialog }
