import { useState } from "react"
import { JsonHighlight } from "@redbamboo/utility"
import { parseStructuredJson, type StructuredJson } from "../lib/structured-data"
import { StructuredDataView } from "./structured-data-view"

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i

interface Props {
  toolName: string
  toolInput: string
  /** When provided, file paths render as links that trigger this action. */
  onOpenFile?: () => void
  resolveImageSrc?: (src: string) => string | undefined
  /** Compact previews render opaque bytes as text and validate fields used by specialized views. */
  boundedPreview?: boolean
}

const stringFields: Partial<Record<string, readonly string[]>> = {
  Read: ["file_path"],
  Edit: ["file_path", "old_string", "new_string"],
  Write: ["file_path", "content"],
  Bash: ["command", "description"],
  PowerShell: ["command", "description"],
  Grep: ["pattern", "path"],
  Glob: ["pattern", "path"],
  Agent: ["description", "subagent_type", "prompt"],
  WebSearch: ["query"],
  WebFetch: ["url"],
}

export function ToolInputView({ toolName, toolInput, onOpenFile, resolveImageSrc, boundedPreview }: Props) {
  const structured = parseStructuredJson(toolInput)
  if (structured === undefined) {
    return boundedPreview
      ? <pre data-slot="tool-field-preview" className="whitespace-pre-wrap break-all font-mono text-xs">{toolInput}</pre>
      : <JsonHighlight json={toolInput} />
  }

  const parsed = structured !== null && typeof structured === "object" && !Array.isArray(structured)
    ? structured as Record<string, unknown>
    : null

  if (!parsed || (boundedPreview && (
    Object.hasOwn(stringFields, toolName) && stringFields[toolName]?.some(key => parsed[key] != null && typeof parsed[key] !== "string")
    || toolName === "Read" && [parsed.offset, parsed.limit].some(value => value != null && typeof value !== "number")
  ))) {
    return <StructuredDataView value={structured} rawJson={toolInput} resolveImageSrc={resolveImageSrc} />
  }

  switch (toolName) {
    case "Read":
      return <ReadView p={parsed} onOpen={onOpenFile} resolveImageSrc={resolveImageSrc} />
    case "Edit":
      return <EditView p={parsed} onOpen={onOpenFile} />
    case "Write":
      return <WriteView p={parsed} onOpen={onOpenFile} />
    case "Bash":
    case "PowerShell":
      return <ShellView toolName={toolName} p={parsed} />
    case "Grep":
      return <GrepView p={parsed} onOpen={onOpenFile} />
    case "Glob":
      return <GlobView p={parsed} onOpen={onOpenFile} />
    case "Agent":
      return <AgentView p={parsed} />
    case "WebSearch":
      return <WebSearchView p={parsed} />
    case "WebFetch":
      return <WebFetchView p={parsed} />
    default:
      return <StructuredDataView value={structured} rawJson={toolInput} resolveImageSrc={resolveImageSrc} />
  }
}

function FilePath({ path, onOpen }: { path: string; onOpen?: () => void }) {
  if (!onOpen) {
    return <span className="font-mono text-xs text-amber-300-a90">{path}</span>
  }
  return (
    <button
      onClick={onOpen}
      className="group inline-flex items-center gap-1.5 font-mono text-xs text-amber-300-a90 hover:underline underline-offset-2 text-left break-all"
      title="Open in editor"
    >
      {path}
      <i className="ph-bold ph-arrow-square-out text-[9px] opacity-0 group-hover:opacity-60 transition-opacity shrink-0" />
    </button>
  )
}

function Tag({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-block text-[10px] font-mono px-1.5 py-0.5 rounded bg-overlay-6 text-text-muted">
      {children}
    </span>
  )
}

function ReadView({ p, onOpen, resolveImageSrc }: { p: Record<string, unknown>; onOpen?: () => void; resolveImageSrc?: (src: string) => string | undefined }) {
  const path = p.file_path as string | undefined
  const offset = p.offset as number | undefined
  const limit = p.limit as number | undefined
  const isImage = path && IMAGE_EXT.test(path)
  const imageSrc = isImage && resolveImageSrc ? resolveImageSrc(path) : undefined
  const [imgFailed, setImgFailed] = useState(false)

  return (
    <div className="space-y-2">
      {path && <FilePath path={path} onOpen={onOpen} />}
      {(offset != null || limit != null) && (
        <div className="flex gap-2">
          {offset != null && <Tag>offset {offset}</Tag>}
          {limit != null && <Tag>limit {limit}</Tag>}
        </div>
      )}
      {imageSrc && !imgFailed && (
        <img
          src={imageSrc}
          alt={path}
          loading="lazy"
          className="max-h-64 rounded-md border border-border-subtle object-contain"
          onError={() => setImgFailed(true)}
        />
      )}
    </div>
  )
}

function EditView({ p, onOpen }: { p: Record<string, unknown>; onOpen?: () => void }) {
  const path = p.file_path as string | undefined
  const oldStr = p.old_string as string | undefined
  const newStr = p.new_string as string | undefined
  return (
    <div className="space-y-2">
      {path && <FilePath path={path} onOpen={onOpen} />}
      {(oldStr != null || newStr != null) && (
        <div className="rounded-md overflow-hidden border border-border-subtle text-xs font-mono">
          {oldStr != null && (
            <div className="bg-red-500-a8 px-3 py-1.5 whitespace-pre-wrap break-all">
              {oldStr.split("\n").map((line, i) => (
                <div key={i}>
                  <span className="text-red-400-a60 select-none mr-2">-</span>
                  <span className="text-red-300-a80">{line}</span>
                </div>
              ))}
            </div>
          )}
          {newStr != null && (
            <div className="bg-green-500-a8 px-3 py-1.5 whitespace-pre-wrap break-all">
              {newStr.split("\n").map((line, i) => (
                <div key={i}>
                  <span className="text-green-400-a60 select-none mr-2">+</span>
                  <span className="text-green-300-a80">{line}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {!!p.replace_all && <Tag>replace all</Tag>}
    </div>
  )
}

function WriteView({ p, onOpen }: { p: Record<string, unknown>; onOpen?: () => void }) {
  const path = p.file_path as string | undefined
  const content = p.content as string | undefined
  return (
    <div className="space-y-2">
      {path && <FilePath path={path} onOpen={onOpen} />}
      {content && (
        <pre className="text-xs font-mono whitespace-pre-wrap break-all text-text-muted max-h-48 overflow-y-auto rounded-md bg-overlay-3 px-3 py-2">
          {content.length > 2000 ? content.slice(0, 2000) + "\n..." : content}
        </pre>
      )}
    </div>
  )
}

function ShellView({ toolName, p }: { toolName: string; p: Record<string, unknown> }) {
  const command = p.command as string | undefined
  const desc = p.description as string | undefined
  const prompt = toolName === "PowerShell" ? "PS>" : "$"
  return (
    <div className="space-y-2">
      {desc && <p className="text-xs text-text-muted italic">{desc}</p>}
      {command && (
        <div className="rounded-md bg-black/40 px-3 py-2 font-mono text-xs">
          <span className="text-text-disabled select-none mr-2">{prompt}</span>
          <span className="text-green-300-a90 whitespace-pre-wrap break-all">{command}</span>
        </div>
      )}
      {!!(p.timeout || p.run_in_background) && (
        <div className="flex gap-2 flex-wrap">
          {!!p.timeout && <Tag>timeout {String(p.timeout)}ms</Tag>}
          {!!p.run_in_background && <Tag>background</Tag>}
        </div>
      )}
    </div>
  )
}

function GrepView({ p, onOpen }: { p: Record<string, unknown>; onOpen?: () => void }) {
  const pattern = p.pattern as string | undefined
  const path = p.path as string | undefined
  return (
    <div className="space-y-2">
      {pattern && (
        <div className="inline-flex items-center gap-1.5 rounded-md bg-overlay-6 px-2.5 py-1 font-mono text-xs">
          <i className="ph-bold ph-magnifying-glass text-[10px] text-text-disabled" />
          <span className="text-amber-300-a90">{pattern}</span>
        </div>
      )}
      {path && <div><FilePath path={path} onOpen={onOpen} /></div>}
      {!!(p.glob || p.type || p.output_mode || p["-i"] || p.multiline) && (
        <div className="flex gap-2 flex-wrap">
          {!!p.glob && <Tag>glob: {String(p.glob)}</Tag>}
          {!!p.type && <Tag>type: {String(p.type)}</Tag>}
          {!!p.output_mode && <Tag>{String(p.output_mode)}</Tag>}
          {!!p["-i"] && <Tag>case-insensitive</Tag>}
          {!!p.multiline && <Tag>multiline</Tag>}
        </div>
      )}
    </div>
  )
}

function GlobView({ p, onOpen }: { p: Record<string, unknown>; onOpen?: () => void }) {
  const pattern = p.pattern as string | undefined
  const path = p.path as string | undefined
  return (
    <div className="space-y-2">
      {pattern && (
        <div className="inline-flex items-center gap-1.5 rounded-md bg-overlay-6 px-2.5 py-1 font-mono text-xs">
          <i className="ph-bold ph-tree-view text-[10px] text-text-disabled" />
          <span className="text-amber-300-a90">{pattern}</span>
        </div>
      )}
      {path && <div><FilePath path={path} onOpen={onOpen} /></div>}
    </div>
  )
}

function AgentView({ p }: { p: Record<string, unknown> }) {
  const desc = p.description as string | undefined
  const agentType = p.subagent_type as string | undefined
  const agentPrompt = p.prompt as string | undefined
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        {agentType && <Tag>{agentType}</Tag>}
        {desc && <span className="text-xs font-medium">{desc}</span>}
      </div>
      {agentPrompt && (
        <pre className="text-xs font-mono whitespace-pre-wrap break-all text-text-muted max-h-48 overflow-y-auto rounded-md bg-overlay-3 px-3 py-2">
          {agentPrompt.length > 2000 ? agentPrompt.slice(0, 2000) + "\n..." : agentPrompt}
        </pre>
      )}
      {!!(p.model || p.run_in_background) && (
        <div className="flex gap-2 flex-wrap">
          {!!p.model && <Tag>model: {String(p.model)}</Tag>}
          {!!p.run_in_background && <Tag>background</Tag>}
        </div>
      )}
    </div>
  )
}

function WebSearchView({ p }: { p: Record<string, unknown> }) {
  const query = p.query as string | undefined
  return query ? (
    <div className="inline-flex items-center gap-1.5 rounded-md bg-overlay-6 px-2.5 py-1 font-mono text-xs">
      <i className="ph-bold ph-globe text-[10px] text-text-disabled" />
      <span>{query}</span>
    </div>
  ) : <StructuredDataView value={p as StructuredJson} rawJson={JSON.stringify(p)} />
}

function WebFetchView({ p }: { p: Record<string, unknown> }) {
  const url = p.url as string | undefined
  return url ? (
    <div className="inline-flex items-center gap-1.5 rounded-md bg-overlay-6 px-2.5 py-1 font-mono text-xs">
      <i className="ph-bold ph-globe text-[10px] text-text-disabled" />
      <span className="text-blue-300-a80">{url}</span>
    </div>
  ) : <StructuredDataView value={p as StructuredJson} rawJson={JSON.stringify(p)} />
}
