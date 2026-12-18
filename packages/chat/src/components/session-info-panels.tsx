import { useMemo, useState, type ReactNode } from "react"
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EntityCard,
  Input,
  NodeIcon,
  buttonVariants,
  cn,
  nodeIdentity,
} from "@redbamboo/ui"
import type {
  SessionInfoAttachment,
  SessionInfoCapabilityKind,
  SessionInfoInstructions,
  SessionInfoMemory,
  SessionInfoNode,
  SessionInfoSkill,
  SessionInfoSkills,
  SessionInfoWorkspace,
} from "../types"
import { PermissionApprovalCard } from "./permission-approval-card"
import { skillKey, withoutPaths, type MemoryAccess, type OpenedMemoryFile, type UsedSkill } from "../lib/session-info-usage"

/**
 * The pieces of the Info modal's tabs. Everything here is drawn from what the host passed; a piece
 * with nothing to show is not drawn, and no value is made up.
 */

const DEFAULT_SKILL_ICON = "ph-bold ph-puzzle-piece"

export function SectionLabel({ children, trailing }: { children: ReactNode; trailing?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-3">
      <h3 className="text-xs font-medium text-text-muted">{children}</h3>
      {trailing}
    </div>
  )
}

/** The bordered tile Nova's discussion toggles already use. */
export function Tile({ children, className, ...rest }: React.ComponentProps<"div">) {
  return <div {...rest} className={cn("rounded-lg border border-overlay-6 bg-overlay-3 px-3 py-2.5 text-left", className)}>{children}</div>
}

export function Chip({ icon, children, className, title, style, trailing }: {
  icon?: string
  children: ReactNode
  className?: string
  title?: string
  style?: React.CSSProperties
  /** After the text, kept whole when the text truncates: a small badge. */
  trailing?: ReactNode
}) {
  return (
    <span title={title} style={style}
      className={cn("inline-flex h-6 max-w-full items-center gap-1.5 rounded-md bg-overlay-6 px-2 text-xs text-foreground", className)}>
      {icon && <i aria-hidden="true" className={cn(icon, "text-[13px]")} />}
      <span className="truncate">{children}</span>
      {trailing}
    </span>
  )
}

export function Bar({ pct, color, className }: { pct: number; color?: string; className?: string }) {
  return (
    <div className={cn("h-1.5 overflow-hidden rounded-full bg-overlay-6", className)}>
      <div className="h-full rounded-full transition-all duration-500"
        style={{ width: `${Math.max(0, Math.min(100, pct))}%`, backgroundColor: color ?? "var(--color-accent-teal)" }} />
    </div>
  )
}

/** An Overview tile that switches to its tab. */
export function GlanceTile({ icon, title, value, onClick, slot, children }: {
  icon: string
  title: string
  value: ReactNode
  onClick: () => void
  slot: string
  children?: ReactNode
}) {
  return (
    <button type="button" onClick={onClick} data-slot={slot}
      className="group flex min-w-0 flex-col gap-2 rounded-lg border border-overlay-6 bg-overlay-3 p-3 text-left transition-colors hover:border-overlay-10 hover:bg-overlay-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring-a50">
      <span className="flex items-center gap-2">
        <span className="grid size-7 shrink-0 place-items-center rounded-md bg-primary-a15 text-primary">
          <i aria-hidden="true" className={cn(icon, "text-sm")} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] text-text-muted">{title}</span>
          <span className="block truncate text-sm font-medium text-contrast">{value}</span>
        </span>
        <i aria-hidden="true" className="ph-bold ph-caret-right shrink-0 text-xs text-text-muted opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
      </span>
      {children}
    </button>
  )
}

export function StatTile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Tile className="flex min-w-0 flex-col gap-0.5">
      <span className="text-[11px] text-text-muted">{label}</span>
      <span className="truncate text-base font-semibold text-contrast tabular-nums">
        {value}
        {sub && <span className="ml-1 text-xs font-normal text-text-muted">{sub}</span>}
      </span>
    </Tile>
  )
}

export function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-9 items-center justify-between gap-3 py-1.5">
      <span className="shrink-0 text-xs text-text-muted">{label}</span>
      <div className="flex min-w-0 items-center justify-end gap-1">{children}</div>
    </div>
  )
}

function FileRow({ path, meta, badges, icon = "ph-bold ph-file-text" }: {
  path: string
  meta?: string | null
  badges?: ReactNode
  icon?: string
}) {
  return (
    <div className="flex items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-overlay-6">
      <i aria-hidden="true" className={cn(icon, "shrink-0 text-sm text-text-muted")} />
      <code className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-foreground" title={path}>{path}</code>
      {meta && <span className="hidden shrink-0 text-[11px] text-text-muted min-[480px]:inline">{meta}</span>}
      {badges}
    </div>
  )
}

export function PartialHistoryHint({ show }: { show?: boolean }) {
  if (!show) return null
  return (
    <p data-slot="session-info-partial-history" className="text-[11px] leading-relaxed text-text-muted">
      Only the messages loaded so far are counted. Earlier messages in this conversation aren't included.
    </p>
  )
}

/* ── Capabilities: Skills and MCP servers ─────────────────────────────────── */

const DEFAULT_MCP_ICON = "ph-bold ph-plugs-connected"
const KIND_LABEL: Record<SessionInfoCapabilityKind, string> = { skill: "Skill", mcp: "MCP server" }

function capabilityIcon(kind: SessionInfoCapabilityKind | undefined, icon?: string | null): string {
  return icon || (kind === "mcp" ? DEFAULT_MCP_ICON : DEFAULT_SKILL_ICON)
}

export interface ResolvedSkill extends SessionInfoSkill {
  used?: number
}

export interface ResolvedAttachment extends SessionInfoAttachment {
  used?: number
}

export interface ResolvedCapabilities {
  /** Everything the conversation used, the agent's own, attached or unknown, most used first. */
  used: ResolvedSkill[]
  /** Attached to this conversation only, in the host's order, with their use. */
  attached: ResolvedAttachment[]
  /** The agent's own, used first, then in the agent's order. */
  own: ResolvedSkill[]
}

/** Matches what the conversation used to what the agent has and what is attached, by slug or name. */
export function resolveCapabilities(
  skills: SessionInfoSkills,
  usedSkills: readonly UsedSkill[],
  usedMcp: readonly UsedSkill[] = [],
): ResolvedCapabilities {
  const known = new Map<string, SessionInfoSkill>()
  const register = (item: SessionInfoSkill) => {
    const kind = item.kind ?? "skill"
    for (const key of [skillKey(item.slug ?? item.name), skillKey(item.name)])
      if (!known.has(`${kind}:${key}`)) known.set(`${kind}:${key}`, item)
  }
  for (const attachment of skills.attached ?? [])
    register({ id: attachment.id, name: attachment.name, slug: attachment.slug, description: attachment.description, kind: attachment.kind })
  for (const item of skills.items) register(item)

  const used = new Map<string, ResolvedSkill>()
  const take = (kind: SessionInfoCapabilityKind, entries: readonly UsedSkill[]) => {
    for (const entry of entries) {
      const item = known.get(`${kind}:${skillKey(entry.name)}`)
      const id = item?.id ?? `used:${kind}:${skillKey(entry.name)}`
      const existing = used.get(id)
      if (existing) existing.used = (existing.used ?? 0) + entry.count
      else used.set(id, { ...(item ?? { id, name: entry.name }), kind, used: entry.count })
    }
  }
  take("skill", usedSkills)
  take("mcp", usedMcp)

  const countOf = (id: string) => used.get(id)?.used
  const own = skills.items.map(item => ({ ...item, used: countOf(item.id) }))
  return {
    used: [...used.values()].sort((a, b) => (b.used ?? 0) - (a.used ?? 0)),
    attached: (skills.attached ?? []).map(attachment => ({ ...attachment, used: countOf(attachment.id) })),
    // A stable sort: used first, the agent's own order otherwise.
    own: own.sort((a, b) => (b.used ? 1 : 0) - (a.used ? 1 : 0)),
  }
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

/** "22 Skills, always on", "3 Skills and 1 MCP server, always on". */
export function ownCapabilitiesLabel(items: readonly SessionInfoSkill[]): string {
  const servers = items.filter(item => item.kind === "mcp").length
  const parts = [
    items.length - servers ? plural(items.length - servers, "Skill", "Skills") : null,
    servers ? plural(servers, "MCP server", "MCP servers") : null,
  ].filter(Boolean)
  return `${parts.join(" and ")}, always on`
}

function UsedChip({ item }: { item: ResolvedSkill }) {
  return (
    <Chip icon={capabilityIcon(item.kind, item.icon)} title={item.description ?? undefined} className="h-7">
      {item.name}
      <span className="ml-1.5 tabular-nums text-text-muted">{item.used}×</span>
    </Chip>
  )
}

function AttachedRow({ item, busy, onDetach }: { item: ResolvedAttachment; busy: boolean; onDetach?: () => void }) {
  const about = [item.detail, item.description].filter(Boolean).join(" · ")
  return (
    <div className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-overlay-6"
      data-slot="session-info-attachment" data-kind={item.kind} data-skill={item.slug ?? item.name}>
      <span className="grid size-8 shrink-0 place-items-center rounded-md bg-overlay-6 text-foreground">
        <i aria-hidden="true" className={cn(capabilityIcon(item.kind), "text-base")} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-medium text-contrast">{item.name}</span>
          <Badge variant="outline" className="font-normal text-text-muted">{KIND_LABEL[item.kind]}</Badge>
        </div>
        <div className="truncate text-xs text-text-muted" title={item.description ?? undefined}>
          {item.origin}
          {" · "}
          {item.used ? <span className="text-accent-teal">used {item.used}×</span> : "not used yet"}
          {about ? ` · ${about}` : ""}
        </div>
      </div>
      {onDetach && (
        <Button type="button" variant="ghost" size="icon-sm" className="text-text-muted" disabled={busy}
          aria-label={`Detach ${item.name}`} title="Detach from this conversation" data-slot="session-info-detach" onClick={onDetach}>
          <i aria-hidden="true" className={busy ? "ph-bold ph-circle-notch animate-spin text-xs" : "ph-bold ph-x text-xs"} />
        </Button>
      )}
    </div>
  )
}

function OwnTile({ item, source }: { item: ResolvedSkill; source?: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-overlay-6" title={item.description ?? undefined}
      data-slot="session-info-skill" data-kind={item.kind ?? "skill"} data-skill={item.slug ?? item.name}>
      <span className="grid size-7 shrink-0 place-items-center rounded-md bg-overlay-6 text-foreground">
        <i aria-hidden="true" className={cn(capabilityIcon(item.kind, item.icon), "text-sm")} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[13px] font-medium text-contrast">{item.name}</span>
          {item.used ? <span className="shrink-0 text-[11px] tabular-nums text-accent-teal">{item.used}×</span> : null}
        </div>
        {item.description && <div className="truncate text-[11px] text-text-muted">{item.description}</div>}
        {source && <div className="text-[11px] text-text-muted">{source}</div>}
      </div>
    </div>
  )
}

/**
 * The Capabilities tab: what the conversation used, what is attached to it alone, and the agent's own
 * Skills and MCP servers. Attach, detach and the agent's requests show only when the host handles them.
 */
export function CapabilitiesPanel({ skills, usedSkills, usedMcp, agentName, historyPartial, onNavigate }: {
  skills: SessionInfoSkills
  usedSkills: readonly UsedSkill[]
  usedMcp?: readonly UsedSkill[]
  agentName?: string | null
  historyPartial?: boolean
  onNavigate: () => void
}) {
  const [query, setQuery] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const resolved = useMemo(() => resolveCapabilities(skills, usedSkills, usedMcp), [skills, usedSkills, usedMcp])
  const needle = query.trim().toLowerCase()
  const matches = (item: { name: string; description?: string | null; detail?: string | null }) => !needle
    || [item.name, item.description, item.detail].some(text => text?.toLowerCase().includes(needle))
  const usedShown = resolved.used.filter(matches)
  const attachedShown = resolved.attached.filter(matches)
  const collections = skills.collections ?? []
  const collectionNames = new Map(collections.map(collection => [collection.id, collection.name]))
  const ownShown = resolved.own.filter(item => matches(item)
    || item.collectionIds?.some(id => collectionNames.get(id)?.toLowerCase().includes(needle)))
  const collectionsShown = collections.filter(collection => !needle || collection.name.toLowerCase().includes(needle)
    || ownShown.some(item => item.collectionIds?.includes(collection.id)))
  const name = agentName?.trim()
  const agent = name || "the agent"
  const requests = skills.onDecide ? skills.requests ?? [] : []
  const attachable = !!skills.onAttach || (skills.attached?.length ?? 0) > 0
  const nothingMatches = !!needle && usedShown.length + attachedShown.length + ownShown.length + collectionsShown.length === 0

  const detach = async (attachment: SessionInfoAttachment) => {
    if (!skills.onDetach) return
    setBusy(attachment.id)
    setError(null)
    try {
      await skills.onDetach(attachment)
    } catch (failure) {
      setError(failure instanceof Error && failure.message ? failure.message : `${attachment.name} could not be detached.`)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-col gap-5" data-slot="session-info-skills">
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <i aria-hidden="true" className="ph-bold ph-magnifying-glass pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-sm text-text-muted" />
          <Input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search capabilities"
            aria-label="Search capabilities" className="pl-8" />
        </div>
        {skills.onAttach && (
          <DropdownMenu>
            <DropdownMenuTrigger className={buttonVariants()} data-slot="session-info-attach">
              <i aria-hidden="true" className="ph-bold ph-plus text-sm" />
              Attach
              <i aria-hidden="true" className="ph-bold ph-caret-down text-xs" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={4} className="w-64">
              <DropdownMenuItem onClick={() => skills.onAttach?.("skill")} data-slot="session-info-attach-skill">
                <i aria-hidden="true" className="ph-bold ph-puzzle-piece" />
                <div className="min-w-0">
                  <div>A Skill…</div>
                  <div className="text-[11px] text-text-muted">Instructions {agent} follows here</div>
                </div>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => skills.onAttach?.("mcp")} data-slot="session-info-attach-mcp">
                <i aria-hidden="true" className="ph-bold ph-plugs-connected" />
                <div className="min-w-0">
                  <div>An MCP server…</div>
                  <div className="text-[11px] text-text-muted">Tools {agent} can call here</div>
                </div>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {requests.map(request => (
        <PermissionApprovalCard key={request.id} className="my-0 max-w-none" approval={request.approval}
          onDecide={decision => skills.onDecide?.(request, decision)} />
      ))}

      {usedShown.length > 0 && (
        <div data-slot="session-info-used">
          <SectionLabel>Used in this conversation</SectionLabel>
          <div className="flex flex-wrap gap-1.5">{usedShown.map(item => <UsedChip key={item.id} item={item} />)}</div>
        </div>
      )}

      {attachable && !(needle && attachedShown.length === 0) && (
        <div data-slot="session-info-attached">
          <SectionLabel trailing={<span className="text-[11px] text-text-muted">Only here · survives restarts</span>}>
            Attached to this conversation
          </SectionLabel>
          {attachedShown.length > 0
            ? <div className="flex flex-col">{attachedShown.map(item => (
              <AttachedRow key={`${item.kind}:${item.id}`} item={item} busy={busy === item.id}
                onDetach={skills.onDetach ? () => void detach(item) : undefined} />
            ))}</div>
            : <p className="px-2 text-xs text-text-muted">Nothing attached. Attach a Skill or an MCP server for this conversation only.</p>}
          {error && <p role="alert" className="mt-1 px-2 text-xs text-red-400">{error}</p>}
        </div>
      )}

      {(ownShown.length > 0 || collectionsShown.length > 0) && (
        <div data-slot="session-info-own">
          <SectionLabel trailing={skills.manageHref ? (
            <a href={skills.manageHref} onClick={onNavigate} className="text-[11px] text-primary hover:underline">{skills.manageLabel ?? "Manage"}</a>
          ) : undefined}>
            {`${name ? `${name}'s own` : "Own"}${skills.items.length ? " · " + ownCapabilitiesLabel(skills.items) : ""}`}
          </SectionLabel>
          {collectionsShown.map(collection => {
            const count = resolved.own.filter(item => item.collectionIds?.includes(collection.id)).length
            return <a key={collection.id} href={collection.href} onClick={onNavigate}
              className="mb-2 flex items-center gap-2.5 rounded-md border border-border px-2.5 py-2 text-xs text-contrast hover:bg-overlay-6">
              <i aria-hidden="true" className="ph-bold ph-stack text-primary" />
              <span className="flex-1">{collection.name}</span>
              <span className="text-text-muted">{plural(count, "active skill", "active skills")}</span>
              <i aria-hidden="true" className="ph-bold ph-caret-right text-text-muted" />
            </a>
          })}
          <div className="grid grid-cols-1 gap-x-2 gap-y-0.5 min-[480px]:grid-cols-2">
            {ownShown.map(item => {
              const inherited = (item.collectionIds ?? []).flatMap(id => collectionNames.get(id) ?? [])
              const source = inherited.length
                ? [item.direct ? "Directly" : null, ...inherited.map(name => "Via " + name)].filter(Boolean).join(" · ")
                : undefined
              return <OwnTile key={item.id} item={item} source={source} />
            })}
          </div>
        </div>
      )}

      {nothingMatches && <p className="px-2 text-xs text-text-muted">Nothing matches your search.</p>}
      <PartialHistoryHint show={historyPartial} />
    </div>
  )
}

/* ── Memory and instructions ──────────────────────────────────────────────── */

const ACCESS_LABELS: Record<MemoryAccess, string> = { read: "Read", edited: "Edited", searched: "Searched" }

export function memorySummary(memory: SessionInfoMemory): string {
  const mood = memory.mood
  const parts = [mood?.energy, mood?.vibe].filter((part): part is string => !!part)
  return parts.length > 0 ? `Today: ${parts.join(", ")}` : ""
}

export function MemoryPanel({ memory, opened, historyPartial, onNavigate }: {
  memory: SessionInfoMemory
  opened: readonly OpenedMemoryFile[]
  historyPartial?: boolean
  onNavigate: () => void
}) {
  const mood = memory.mood
  const moodHeadline = [mood?.energy ? `${mood.energy[0]!.toUpperCase()}${mood.energy.slice(1)} energy` : null, mood?.vibe].filter(Boolean).join(", ")
  const accessesOf = new Map(opened.map(file => [file.path.toLowerCase(), file.accesses]))
  const others = withoutPaths(opened, memory.readAtStart.map(note => note.path))
  const badges = (accesses: readonly MemoryAccess[]) => (
    <span className="flex shrink-0 gap-1">
      {accesses.map(access => <Badge key={access} variant="outline">{ACCESS_LABELS[access]}</Badge>)}
    </span>
  )
  return (
    <div className="flex flex-col gap-5" data-slot="session-info-memory">
      {mood && (moodHeadline || mood.colorName) && (
        <Tile className="flex items-center gap-3 p-3" data-slot="session-info-mood">
          {mood.colorValue && (
            <span aria-hidden="true" className="size-9 shrink-0 rounded-full" style={{ backgroundColor: mood.colorValue }} />
          )}
          <div className="min-w-0 flex-1">
            <div className="text-[11px] text-text-muted">Today's mood{mood.colorName ? ` · ${mood.colorName}` : ""}</div>
            {moodHeadline && <div className="text-sm font-medium text-contrast">{moodHeadline}</div>}
            {mood.note && <p className="mt-0.5 truncate text-[11px] text-text-muted" title={mood.note}>{mood.note}</p>}
          </div>
        </Tile>
      )}
      {memory.readAtStart.length > 0 && (
        <div>
          <SectionLabel>Startup notes</SectionLabel>
          {memory.readAtStart.map(note => {
            const accesses = accessesOf.get(note.path.toLowerCase())
            return (
              <FileRow key={note.path} path={note.path} meta={[note.label, note.meta].filter(Boolean).join(" · ") || null}
                badges={accesses ? badges(accesses) : undefined} />
            )
          })}
        </div>
      )}
      <div>
        <SectionLabel>Opened in this discussion</SectionLabel>
        {others.length > 0 ? others.map(file => <FileRow key={file.path} path={file.path} badges={badges(file.accesses)} />)
          : <p className="px-2 text-xs text-text-muted">No other memory notes opened in the loaded messages.</p>}
      </div>
      <PartialHistoryHint show={historyPartial} />
      {memory.workspaceHref && (
        <a href={memory.workspaceHref} onClick={onNavigate}
          className="inline-flex items-center gap-1.5 self-start text-xs text-primary hover:underline">
          <i aria-hidden="true" className="ph-bold ph-arrow-square-out" />
          {memory.workspaceLabel ?? "Open memory in the workspace"}
        </a>
      )}
    </div>
  )
}

export function InstructionsPanel({ instructions }: { instructions: SessionInfoInstructions }) {
  return (
    <div className="flex flex-col gap-5" data-slot="session-info-instructions">
      <div>
        <SectionLabel>Instruction files</SectionLabel>
        {instructions.files.map(file => <FileRow key={file.path} path={file.path} meta={file.meta} />)}
        {instructions.skillsFolder && (
          <FileRow icon="ph-bold ph-folder-simple" path={instructions.skillsFolder.path}
            meta={instructions.skillsFolder.count != null ? `${instructions.skillsFolder.count} skills` : null} />
        )}
      </div>
    </div>
  )
}

/* ── Node and workspace ───────────────────────────────────────────────────── */

export function NodeSection({ node, extra }: { node?: SessionInfoNode | null; extra?: ReactNode }) {
  if (!node && !extra) return null
  const identity = node ? nodeIdentity({ icon: node.icon, color: node.color, os: node.os }) : null
  const details = node
    ? [node.platformLabel, node.agentVersion ? `Leaf Node ${node.agentVersion}` : null, "this session runs here"].filter(Boolean).join(" · ")
    : ""
  return (
    <div data-slot="session-info-node">
      <SectionLabel>Node</SectionLabel>
      <div className="flex flex-col gap-2">
        {node && (
          <Tile className="flex items-center gap-3 p-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-overlay-6"
              style={identity?.color ? { backgroundColor: `color-mix(in srgb, ${identity.color.hex} 15%, transparent)` } : undefined}>
              <NodeIcon icon={node.icon} color={node.color} os={node.os} className="text-xl" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-medium text-contrast">{node.name}</span>
                {node.online != null && (
                  <span className={cn("inline-flex shrink-0 items-center gap-1 text-[11px]", node.online ? "text-accent-teal" : "text-text-muted")}>
                    <span aria-hidden="true" className={cn("size-1.5 rounded-full", node.online ? "bg-accent-teal" : "bg-text-muted")} />
                    {node.online ? "online" : "offline"}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-text-muted">{details}</div>
            </div>
          </Tile>
        )}
        {node?.onlyNode && (
          <p className="px-1 text-[11px] text-text-muted">
            This is your only node, so every session runs here.
          </p>
        )}
        {extra}
      </div>
    </div>
  )
}

export function WorkspaceSection({ workspace, onNavigate, label }: {
  workspace: SessionInfoWorkspace
  onNavigate: () => void
  label: string
}) {
  const href = workspace.entity.href
  return (
    <>
      <div data-slot="session-info-workspace">
        <SectionLabel>{label}</SectionLabel>
        <EntityCard
          entity={{ id: workspace.entity.id, typeSlug: workspace.entity.typeSlug, name: workspace.entity.name }}
          visual={{ icon: workspace.icon ?? undefined, fallbackText: workspace.entity.name }}
          subtitle={workspace.subtitle ?? undefined}
          size="md"
          variant="outlined"
          action={href ? { kind: "inspect", href, ariaLabel: `Open ${workspace.entity.name}`, onInspect: onNavigate } : undefined}
        />
      </div>
      {workspace.rows && workspace.rows.length > 0 && (
        <div className="divide-y divide-overlay-6">
          {workspace.rows.map(row => (
            <InfoRow key={row.label} label={row.label}>
              {row.mono
                ? <code className="truncate font-mono text-xs text-foreground" title={row.value}>{row.value}</code>
                : <span className="truncate text-xs text-foreground" title={row.value}>{row.value}</span>}
            </InfoRow>
          ))}
        </div>
      )}
    </>
  )
}
