import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import type { ToolDetailProps, ToolFieldRef } from "../types"
import { matchesToolFieldRange, TOOL_FIELD_PREVIEW_BYTES, ToolFieldHttpError } from "../lib/http-transcript-payload"

export interface ToolFieldSection {
  label: string
  ref: ToolFieldRef
  renderComplete?: (text: string, openedArguments?: string) => ReactNode
}

/** A single visible page. Addresses include the field state so old bytes disappear on invalidation. */
export function ToolFieldDetails({ sections, loadToolField, getToolFieldDownloadUrl, downloadToolField }: ToolDetailProps & {
  sections: readonly ToolFieldSection[]
}) {
  const [selected, setSelected] = useState(0)
  const [openedArguments, setOpenedArguments] = useState<string>()
  const section = sections[selected]
  return (
    <div data-slot="tool-field-details" className="mb-3 space-y-2">
      {sections.length > 1 && (
        <div role="group" aria-label="Tool detail fields" className="flex flex-wrap gap-2">
          {sections.map((item, index) => (
            <button key={item.label} type="button" aria-pressed={index === selected} onClick={() => setSelected(index)}
              className="rounded-md border border-border-subtle px-2 py-1 text-xs text-text-muted aria-pressed:bg-overlay-10 aria-pressed:text-contrast">
              {item.label}
            </button>
          ))}
        </div>
      )}
      <ToolFieldPreview key={selected} section={section} load={loadToolField} downloadUrl={getToolFieldDownloadUrl} downloadField={downloadToolField}
        openedArguments={openedArguments} rememberArguments={selected === 0 && section.ref.field === "arguments" ? setOpenedArguments : undefined} />
    </div>
  )
}

type Preview = { text: string; start: number; end: number; total: number }
type ReadState =
  | { status: "loading" }
  | { status: "error"; code?: number }
  | { status: "ready"; preview: Preview }

function ToolFieldPreview({ section, load, downloadUrl, downloadField, openedArguments, rememberArguments }: {
  section: ToolFieldSection
  load: ToolDetailProps["loadToolField"]
  downloadUrl: ToolDetailProps["getToolFieldDownloadUrl"]
  downloadField: ToolDetailProps["downloadToolField"]
  openedArguments?: string
  rememberArguments?: (text: string | undefined) => void
}) {
  const ref = section.ref
  const [read, setRead] = useState<{ start: number; total?: number }>({ start: 0 })
  const [state, setState] = useState<ReadState>({ status: "loading" })
  const [saveState, setSaveState] = useState<"saving" | "error">()
  const decoder = useRef<TextDecoder | null>(null)
  const latest = useRef({ ref, load, rememberArguments })
  latest.current = { ref, load, rememberArguments }
  const canRead = !!load && ref.state === "available" && ref.length !== 0
  useLayoutEffect(() => {
    if (!canRead) return
    const controller = new AbortController()
    const { signal } = controller
    const { ref, load, rememberArguments } = latest.current
    const { start } = read
    if (start === 0) {
      decoder.current = new TextDecoder()
      rememberArguments?.(undefined)
    }
    const range = { start, end: Math.min(start + TOOL_FIELD_PREVIEW_BYTES, ref.length ?? read.total ?? Infinity) }
    setState({ status: "loading" })
    void (async () => {
      try {
        const chunk = await load!(ref, range, signal)
        if (signal.aborted) return
        if (!matchesToolFieldRange(ref, range, chunk) || chunk.bytes.byteLength !== chunk.end - chunk.start
            || (read.total !== undefined && chunk.total !== read.total)) {
          throw new Error("Unexpected tool field range")
        }
        const { end, total } = chunk
        // Keep the decoder's incomplete character across adjacent pages.
        const text = decoder.current!.decode(chunk.bytes, { stream: end < total })
        if (start === 0 && end === total) rememberArguments?.(text)
        setState({ status: "ready", preview: { text, start, end, total } })
      } catch (error) {
        if (signal.aborted) return
        setState({ status: "error", code: error instanceof ToolFieldHttpError ? error.status : undefined })
      }
    })()
    return () => controller.abort()
  }, [canRead, read])

  const code = state.status === "error" ? state.code : undefined
  let status: string | undefined
  if (ref.state === "pending") status = "Tool detail is pending."
  else if (ref.state === "expired" || code === 410) status = "Tool detail has expired."
  else if (ref.state === "unknown" || code === 404) status = "Tool detail is unavailable."
  else if (code === 401 || code === 403) status = "Access to this tool detail is unavailable."
  else if (ref.length === 0) status = "This field is empty."
  else if (!load) status = "Tool detail loader unavailable."

  const download = ref.state === "available" && ref.length !== 0 && state.status !== "error" ? downloadUrl?.(ref) : undefined
  const preview = state.status === "ready" ? state.preview : undefined
  const complete = preview?.start === 0 && preview.end === preview.total
  const save = async () => {
    if (!downloadField) return
    setSaveState("saving")
    try {
      await downloadField(ref)
      setSaveState(undefined)
    } catch (error) {
      setSaveState(error instanceof DOMException && error.name === "AbortError" ? undefined : "error")
    }
  }
  const button = "rounded-md bg-overlay-6 px-2 py-1 text-xs text-text-muted hover:text-contrast"
  return (
    <section aria-label={section.label} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[10px] font-semibold uppercase text-text-muted">{section.label}</h3>
        {download && (downloadField ? (
          <button type="button" disabled={saveState === "saving"} onClick={() => void save()} className={button}>
            {saveState === "saving" ? "Saving…" : "Download " + section.label.toLowerCase()}
          </button>
        ) : <a href={download} download className={button}>Download {section.label.toLowerCase()}</a>)}
      </div>
      {saveState === "error" && <p role="status" className="text-xs text-text-muted">Could not save tool detail.</p>}
      {status ? <p role="status" className="text-xs text-text-muted">{status}</p>
        : state.status === "loading" ? <p role="status" className="text-xs text-text-muted">Loading tool detail…</p>
        : state.status === "error" ? (
          <div className="flex items-center gap-2">
            <p role="status" className="text-xs text-text-muted">Could not load tool detail.</p>
            <button type="button" className={button} onClick={() => setRead({ ...read })}>Retry</button>
          </div>
        ) : preview && (
          <>
            {(complete ? section.renderComplete?.(preview.text, openedArguments) : null) ?? (
              <pre data-slot="tool-field-preview" className="whitespace-pre-wrap break-all font-mono text-xs">{preview.text}</pre>
            )}
            {!complete && (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs text-text-muted">Bytes {preview.start + 1}–{preview.end} of {preview.total}</p>
                {preview.start > 0 && <button type="button" className={button} onClick={() => setRead({ start: 0 })}>First bytes</button>}
                {preview.end < preview.total && <button type="button" className={button}
                  onClick={() => setRead({ start: preview.end, total: preview.total })}>Next bytes</button>}
              </div>
            )}
          </>
        )}
    </section>
  )
}
