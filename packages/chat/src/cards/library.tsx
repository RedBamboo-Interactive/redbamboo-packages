import "./devtools-guard"
import {
  ACTION_STEPS,
  action,
  createLibrary,
  defineComponent,
  reactive,
  useIsStreaming,
  useStateField,
  useTriggerAction,
  type ActionPlan,
} from "@openuidev/react-lang"
import {
  Badge,
  Button as UiButton,
  Card as UiCard,
  CardContent,
  CardDescription,
  CardAction,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Separator,
  Slider as UiSlider,
  Switch,
  Table as UiTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
} from "@redbamboo/ui"
import { Suspense, lazy, useContext, useId, type ReactNode } from "react"
import { z } from "zod/v4"
import { CardMediaContext, CardSendContext, CardStatusContext, FieldLabel, ITEM_RESET, LIST_RESET, optionClass, str, useMediaResolver, useMediaSrc } from "./card-shared"
import { progressRatio, sparklinePath, trendPoints } from "./chart-data"
import { Checklist } from "./checklist"
import { Calendar, DateField, ImageCompare, Rank } from "./interactive"
import { MapCard } from "./map"
import { openMediaGallery } from "../components/media-lightbox"
import { IMAGE_OPTION_GRID, ImageOptionTile, openImageOptions } from "./primitives"

/*
 * leaf-cards@1: the components an Agent may use in a card.
 *
 * Every component wraps @redbamboo/ui and uses semantic tokens only, so cards follow light, dark, contrast and
 * cozy like the rest of Leaf. No schema exposes className, style, colours or pixel sizes: the Agent chooses
 * meaning (a variant, a tone), never looks.
 *
 * Stored messages call components positionally. Props are append-only: never reorder or remove one, and give a
 * new required prop a default. A breaking change becomes a new library id.
 */

export const LEAF_CARDS_LIBRARY_ID = "leaf-cards@1"

export { CardMediaContext, CardSendContext, CardStatusContext }


// ── Structure ──────────────────────────────────────────────────────────────────────────

const Card = defineComponent({
  name: "Card",
  description: 'Root of every card: a title, children top to bottom, an optional subtitle, and a frame. frame "panel" (default) sits in a bordered panel, for anything the person works with; "none" sits straight in the message, for a chart, table or metrics shown inline. An empty title shows no heading.',
  props: z.object({
    title: z.string(),
    children: z.array(z.any()),
    subtitle: z.string().optional(),
    frame: z.enum(["panel", "none"]).optional(),
  }),
  component: ({ props, renderNode }) => {
    const status = useContext(CardStatusContext)
    const title = str(props.title).trim()
    const subtitle = props.subtitle ? str(props.subtitle) : ""
    const statusMark = status && <span data-slot="leaf-card-status" title={status.detail} className="shrink-0 text-xs text-muted-foreground">{status.label}</span>
    if (props.frame === "none") {
      return (
        <div data-slot="leaf-card" data-frame="none" className="flex w-full flex-col gap-3 py-3 font-sans">
          {(title || subtitle || statusMark) && (
            <div className="flex items-baseline gap-3">
              <div className="min-w-0 flex-1">
                {title && <div className="text-sm font-medium text-foreground">{title}</div>}
                {subtitle && <div className="text-xs text-muted-foreground">{subtitle}</div>}
              </div>
              {statusMark}
            </div>
          )}
          {renderNode(props.children)}
        </div>
      )
    }
    return (
      <UiCard data-slot="leaf-card" data-frame="panel" className="w-full font-sans">
        {(title || subtitle || statusMark) && (
          <CardHeader>
            {title && <CardTitle>{title}</CardTitle>}
            {subtitle && <CardDescription>{subtitle}</CardDescription>}
            {statusMark && <CardAction>{statusMark}</CardAction>}
          </CardHeader>
        )}
        <CardContent className="flex flex-col gap-4">{renderNode(props.children)}</CardContent>
      </UiCard>
    )
  },
})

const Stack = defineComponent({
  name: "Stack",
  description: 'Lays children out. direction "row" puts them side by side and wraps; default "column".',
  props: z.object({
    children: z.array(z.any()),
    direction: z.enum(["row", "column"]).optional(),
  }),
  component: ({ props, renderNode }) => (
    <div data-slot="leaf-card-stack" className={cn("flex gap-3", props.direction === "row" ? "flex-row flex-wrap *:min-w-36 *:flex-1" : "flex-col")}>
      {renderNode(props.children)}
    </div>
  ),
})

const Text = defineComponent({
  name: "Text",
  description: 'A paragraph. tone "muted" for secondary notes.',
  props: z.object({
    content: z.string(),
    tone: z.enum(["normal", "muted"]).optional(),
  }),
  component: ({ props }) => (
    <p className={cn("text-sm leading-relaxed", props.tone === "muted" && "text-muted-foreground")}>{str(props.content)}</p>
  ),
})

const Tag = defineComponent({
  name: "Tag",
  description: "A small status pill.",
  props: z.object({
    label: z.string(),
    variant: z.enum(["default", "secondary", "outline", "destructive"]).optional(),
  }),
  component: ({ props }) => <Badge variant={props.variant ?? "secondary"}>{str(props.label)}</Badge>,
})

const Metric = defineComponent({
  name: "Metric",
  description: "One headline value with its label, an optional short hint, and an optional trend: recent values, oldest first, drawn as a sparkline.",
  props: z.object({
    label: z.string(),
    value: z.union([z.string(), z.number()]),
    hint: z.string().optional(),
    trend: z.array(z.number()).optional(),
  }),
  component: ({ props }) => {
    const line = sparklinePath(trendPoints(props.trend))
    return (
      <div data-slot="leaf-card-metric" className="rounded-lg bg-muted/50 px-3 py-2.5 ring-1 ring-foreground-a10">
        <div className="text-xs text-muted-foreground">{str(props.label)}</div>
        <div className="text-xl font-semibold">{str(props.value)}</div>
        {props.hint && <div className="text-xs text-muted-foreground">{str(props.hint)}</div>}
        {line && (
          // The line stretches with the tile; the end dot sits outside the SVG so it stays round.
          <div data-slot="leaf-card-sparkline" aria-hidden className="relative mt-1.5 h-6 w-full">
            <svg viewBox="0 0 100 24" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
              <path d={line.d} fill="none" stroke="var(--muted-foreground)" strokeOpacity={0.7} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            </svg>
            <span className="absolute size-[5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary"
              style={{ left: `${line.end[0]}%`, top: `${(line.end[1] / 24) * 100}%` }} />
          </div>
        )}
      </div>
    )
  },
})

const Divider = defineComponent({
  name: "Divider",
  description: "A thin separator between sections.",
  props: z.object({}),
  component: () => <Separator />,
})

// ── Data ───────────────────────────────────────────────────────────────────────────────

const Table = defineComponent({
  name: "Table",
  description: "A table. columns are header labels; rows is a list of rows, each a list of cells (text, numbers or Tag).",
  props: z.object({
    columns: z.array(z.string()),
    rows: z.array(z.array(z.any())),
  }),
  component: ({ props, renderNode }) => (
    <UiTable>
      <TableHeader>
        <TableRow>{(props.columns ?? []).map((c, i) => <TableHead key={i}>{str(c)}</TableHead>)}</TableRow>
      </TableHeader>
      <TableBody>
        {(props.rows ?? []).map((row, r) => (
          <TableRow key={r}>
            {(Array.isArray(row) ? row : []).map((cell, c) => (
              <TableCell key={c}>{cell !== null && typeof cell === "object" ? renderNode(cell) : str(cell)}</TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </UiTable>
  ),
})

const BarChart = defineComponent({
  name: "BarChart",
  description: "Horizontal bars. labels and values are parallel lists; unit is appended to each value. With name (and value bound to a $variable), the person can pick one label by tapping its mark; the bound value is that label.",
  props: z.object({
    labels: z.array(z.string()),
    values: z.array(z.number()),
    unit: z.string().optional(),
    name: z.string().optional(),
    value: reactive(z.string().optional()),
  }),
  component: ({ props }) => {
    const pick = usePick(props.name, props.value)
    const values = (props.values ?? []).map(v => (typeof v === "number" && Number.isFinite(v) ? v : 0))
    const max = Math.max(1, ...values.map(Math.abs))
    const row = "grid grid-cols-[minmax(4.5rem,min(12rem,35%))_1fr_auto] items-center gap-3 text-xs"
    return (
      <div data-slot="leaf-card-bars" role={pick.onPick ? "radiogroup" : undefined} className="flex flex-col gap-1.5">
        {(props.labels ?? []).map((label, i) => {
          const on = pick.picked === str(label)
          const cells = (
            <>
              <span className={cn("truncate text-left", on ? "font-medium text-foreground" : "text-muted-foreground")}>{str(label)}</span>
              <span className="h-2 overflow-hidden rounded-full bg-muted">
                <span className={cn("block h-full rounded-full bg-primary transition-[width,opacity] duration-300", pick.picked && !on && "opacity-35")}
                  style={{ width: `${(Math.abs(values[i] ?? 0) / max) * 100}%` }} />
              </span>
              <span className="tabular-nums">{values[i] ?? ""}{str(props.unit)}</span>
            </>
          )
          return pick.onPick
            ? <button key={i} type="button" role="radio" aria-checked={on} disabled={pick.disabled} onClick={() => pick.onPick!(str(label))}
                className={cn(row, "-mx-1.5 rounded-md px-1.5 py-0.5 outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring-a50 disabled:opacity-50")}>{cells}</button>
            : <div key={i} className={row}>{cells}</div>
        })}
      </div>
    )
  },
})

/** A chart's optional picking: bound only when the Agent gave it a name. */
function usePick(name: string | undefined, value: unknown): { picked?: string; onPick?: (label: string) => void; disabled?: boolean } {
  const field = useStateField(name ?? "", value)
  const streaming = useIsStreaming()
  if (!name) return {}
  return { picked: typeof field.value === "string" ? field.value : undefined, onPick: label => field.setValue(label), disabled: streaming }
}

// The series colours: a fixed categorical order validated for colour-vision deficiency on the light and dark card
// surfaces, with their own dark steps (not a flip). Set here as properties so hosts that do not load chat.css get them.
const SERIES_COLOURS = cn(
  "[--leaf-series-1:#D4AA4F] [--leaf-series-2:#7C4DFF] [--leaf-series-3:#26A69A] [--leaf-series-4:#E55B5B] [--leaf-series-5:#42A5F5] [--leaf-series-6:#AB47BC] [--leaf-series-other:#8B949E]",
  "dark:[--leaf-series-1:#BE963E] dark:[--leaf-series-5:#3A98E6] dark:[--leaf-series-other:#6B6F77]",
)

// Recharts loads only when a card holds a chart.
const LineChartView = lazy(() => import("./charts").then(m => ({ default: m.LineChartView })))
const ColumnChartView = lazy(() => import("./charts").then(m => ({ default: m.ColumnChartView })))
const PieChartView = lazy(() => import("./charts").then(m => ({ default: m.PieChartView })))

function ChartSlot({ kind, square, children }: { kind: string; square?: boolean; children: ReactNode }) {
  return (
    <div data-slot="leaf-card-chart-slot" data-kind={kind} className={cn("w-full min-w-0", SERIES_COLOURS)}>
      <Suspense fallback={<div data-slot="leaf-card-chart-loading" className={cn("w-full rounded-lg bg-muted/40", square ? "mx-auto aspect-square max-w-52" : "h-[220px]")} />}>
        {children}
      </Suspense>
    </div>
  )
}

const LineChart = defineComponent({
  name: "LineChart",
  description: "Values over an ordered axis such as time: one line per series. labels run along the axis; series is a list of value lists, each parallel to labels; names names each series (a legend appears from two). unit is appended to values. area true adds a light wash under the lines. Up to 6 series. With name (and value bound to a $variable), the person can pick one label by tapping its point; the bound value is that label.",
  props: z.object({
    labels: z.array(z.string()),
    series: z.array(z.array(z.number())),
    names: z.array(z.string()).optional(),
    unit: z.string().optional(),
    area: z.boolean().optional(),
    name: z.string().optional(),
    value: reactive(z.string().optional()),
  }),
  component: ({ props }) => {
    const streaming = useIsStreaming()
    const pick = usePick(props.name, props.value)
    return (
      <ChartSlot kind="line">
        <LineChartView labels={props.labels} values={props.series} names={props.names} unit={props.unit} area={props.area} animate={!streaming} pick={pick} />
      </ChartSlot>
    )
  },
})

const ColumnChart = defineComponent({
  name: "ColumnChart",
  description: "Vertical columns per label, to compare categories across one or more series. series is a list of value lists, each parallel to labels; names names each series. stacked true stacks the series into one column per label (parts of a total). Up to 6 series. With name (and value bound to a $variable), the person can pick one label by tapping its column; the bound value is that label.",
  props: z.object({
    labels: z.array(z.string()),
    series: z.array(z.array(z.number())),
    names: z.array(z.string()).optional(),
    unit: z.string().optional(),
    stacked: z.boolean().optional(),
    name: z.string().optional(),
    value: reactive(z.string().optional()),
  }),
  component: ({ props }) => {
    const streaming = useIsStreaming()
    const pick = usePick(props.name, props.value)
    return (
      <ChartSlot kind="column">
        <ColumnChartView labels={props.labels} values={props.series} names={props.names} unit={props.unit} stacked={props.stacked} animate={!streaming} pick={pick} />
      </ChartSlot>
    )
  },
})

const PieChart = defineComponent({
  name: "PieChart",
  description: "A donut showing one whole split into 2 to 6 parts, with each part's share. labels and values are parallel; past 6 parts the smallest fold into Other. To compare close values, use BarChart instead. With name (and value bound to a $variable), the person can pick one label by tapping its slice; the bound value is that label.",
  props: z.object({
    labels: z.array(z.string()),
    values: z.array(z.number()),
    unit: z.string().optional(),
    name: z.string().optional(),
    value: reactive(z.string().optional()),
  }),
  component: ({ props }) => {
    const streaming = useIsStreaming()
    const pick = usePick(props.name, props.value)
    return (
      <ChartSlot kind="pie" square>
        <PieChartView labels={props.labels} values={props.values} unit={props.unit} animate={!streaming} pick={pick} />
      </ChartSlot>
    )
  },
})

const Progress = defineComponent({
  name: "Progress",
  description: "How far something has got: a labelled bar for value out of max (default 100), with an optional short hint.",
  props: z.object({
    label: z.string(),
    value: z.number(),
    max: z.number().optional(),
    hint: z.string().optional(),
  }),
  component: ({ props }) => {
    const ratio = progressRatio(props.value, props.max)
    const max = typeof props.max === "number" && props.max > 0 ? props.max : 100
    const value = typeof props.value === "number" && Number.isFinite(props.value) ? props.value : 0
    const shown = props.max == null ? `${Math.round(ratio * 100)}%` : `${value} / ${max}`
    return (
      <div data-slot="leaf-card-progress" className="flex flex-col gap-1.5">
        <FieldLabel label={str(props.label)} value={shown} />
        <div role="meter" aria-label={str(props.label)} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.min(max, Math.max(0, value))}
          className="h-2 overflow-hidden rounded-full bg-primary/15">
          <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${ratio * 100}%` }} />
        </div>
        {props.hint && <div className="text-xs text-muted-foreground">{str(props.hint)}</div>}
      </div>
    )
  },
})

const Steps = defineComponent({
  name: "Steps",
  description: "An ordered list of steps showing where things stand: the first done steps are finished and the next one is current. details are optional short notes, parallel to items.",
  props: z.object({
    items: z.array(z.string()),
    done: z.number().optional(),
    details: z.array(z.string()).optional(),
  }),
  component: ({ props }) => {
    const items = props.items ?? []
    const done = Math.max(0, Math.min(items.length, Math.floor(typeof props.done === "number" ? props.done : 0)))
    return (
      <ol data-slot="leaf-card-steps" className="flex flex-col" style={LIST_RESET}>
        {items.map((item, i) => {
          const state = i < done ? "done" : i === done ? "current" : "todo"
          const detail = props.details?.[i]
          return (
            <li key={i} data-state={state} aria-current={state === "current" ? "step" : undefined} className="relative flex gap-3 pb-3 last:pb-0" style={ITEM_RESET}>
              {i < items.length - 1 && (
                <span aria-hidden className={cn("absolute left-[9px] top-5 bottom-0 w-px", i < done ? "bg-primary" : "bg-foreground-a10")} />
              )}
              <span aria-hidden className={cn("relative mt-0.5 flex size-[19px] shrink-0 items-center justify-center rounded-full",
                state === "done" && "bg-primary text-primary-foreground",
                state === "current" && "ring-2 ring-primary ring-inset",
                state === "todo" && "ring-1 ring-foreground-a10 ring-inset")}>
                {state === "done" && <svg viewBox="0 0 12 12" className="size-3"><path d="M2.5 6.2 5 8.5l4.5-5" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" /></svg>}
                {state === "current" && <span className="size-2 rounded-full bg-primary" />}
              </span>
              <div className="min-w-0">
                <div className={cn("text-sm", state === "current" ? "font-medium text-foreground" : state === "todo" ? "text-muted-foreground" : "text-foreground")}>
                  {str(item)}<span className="sr-only">{state === "done" ? " (done)" : state === "current" ? " (current)" : ""}</span>
                </div>
                {detail && <div className="text-xs text-muted-foreground">{str(detail)}</div>}
              </div>
            </li>
          )
        })}
      </ol>
    )
  },
})

// ── Actions ────────────────────────────────────────────────────────────────────────────

const Button = defineComponent({
  name: "Button",
  description:
    'A button. action is usually @ToAssistant("what the person says", context); without one the label is sent. variant "default" is the main action.',
  props: z.object({
    label: z.string(),
    action: action().optional(),
    variant: z.enum(["default", "secondary", "outline", "ghost"]).optional(),
  }),
  component: ({ props }) => {
    const trigger = useTriggerAction()
    const streaming = useIsStreaming()
    const canSend = useContext(CardSendContext)
    const plan = props.action as ActionPlan | undefined
    // No action sends the label; otherwise the button sends when any step is @ToAssistant.
    const sends = !plan?.steps || plan.steps.some(step => step.type === ACTION_STEPS.ToAssistant)
    return (
      <UiButton variant={props.variant ?? "outline"} disabled={streaming || (sends && !canSend)}
        onClick={() => trigger(str(props.label), undefined, plan)}>
        {str(props.label)}
      </UiButton>
    )
  },
})

const Buttons = defineComponent({
  name: "Buttons",
  description: "A row of Buttons.",
  props: z.object({ buttons: z.array(Button.ref) }),
  component: ({ props, renderNode }) => <div className="flex flex-wrap gap-2">{renderNode(props.buttons)}</div>,
})

// ── Inputs ─────────────────────────────────────────────────────────────────────────────


const Choice = defineComponent({
  name: "Choice",
  description: "Pick one option. Bind value to a $variable so other statements react to it.",
  props: z.object({
    name: z.string(),
    options: z.array(z.string()),
    value: reactive(z.string().optional()),
  }),
  component: ({ props }) => {
    const field = useStateField(props.name, props.value)
    const streaming = useIsStreaming()
    return (
      <div role="radiogroup" data-slot="leaf-card-choice" className="flex w-fit flex-wrap gap-1 rounded-xl bg-muted/50 p-1 ring-1 ring-foreground-a10">
        {(props.options ?? []).map(option => (
          <button key={option} type="button" role="radio" aria-checked={field.value === option} disabled={streaming}
            className={optionClass(field.value === option)} onClick={() => field.setValue(option)}>
            {option}
          </button>
        ))}
      </div>
    )
  },
})

const MultiChoice = defineComponent({
  name: "MultiChoice",
  description: "Pick any number of options. The bound value is the list of picked options.",
  props: z.object({
    name: z.string(),
    options: z.array(z.string()),
    value: reactive(z.array(z.string()).optional()),
  }),
  component: ({ props }) => {
    const field = useStateField(props.name, props.value)
    const streaming = useIsStreaming()
    const picked = Array.isArray(field.value) ? (field.value as string[]) : []
    return (
      <div role="group" data-slot="leaf-card-multichoice" className="flex flex-wrap gap-1.5">
        {(props.options ?? []).map(option => {
          const on = picked.includes(option)
          return (
            <button key={option} type="button" aria-pressed={on} disabled={streaming}
              className={cn(optionClass(on), !on && "ring-1 ring-foreground-a10")}
              onClick={() => field.setValue(on ? picked.filter(p => p !== option) : [...picked, option])}>
              {option}
            </button>
          )
        })}
      </div>
    )
  },
})

const TextField = defineComponent({
  name: "TextField",
  description: "Free text with a label. multiline true for a paragraph.",
  props: z.object({
    name: z.string(),
    label: z.string(),
    placeholder: z.string().optional(),
    multiline: z.boolean().optional(),
    value: reactive(z.string().optional()),
  }),
  component: ({ props }) => {
    const field = useStateField(props.name, props.value)
    const streaming = useIsStreaming()
    const id = useId()
    const value = typeof field.value === "string" ? field.value : ""
    return (
      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor={id} label={str(props.label)} />
        {props.multiline ? (
          <textarea id={id} value={value} placeholder={props.placeholder} disabled={streaming} rows={3}
            onChange={e => field.setValue(e.target.value)}
            className="w-full resize-y rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring-a50 dark:bg-input-a30" />
        ) : (
          <Input id={id} value={value} placeholder={props.placeholder} disabled={streaming} onChange={e => field.setValue(e.target.value)} />
        )}
      </div>
    )
  },
})

const Slider = defineComponent({
  name: "Slider",
  description: "A number on a slider with a label. Bind value to a $variable to drive live text or metrics.",
  props: z.object({
    name: z.string(),
    label: z.string(),
    min: z.number(),
    max: z.number(),
    step: z.number().optional(),
    value: reactive(z.number().optional()),
  }),
  component: ({ props }) => {
    const field = useStateField(props.name, props.value)
    const streaming = useIsStreaming()
    const value = typeof field.value === "number" ? field.value : props.min
    return (
      <div className="flex flex-col gap-2">
        <FieldLabel label={str(props.label)} value={value} />
        <UiSlider min={props.min} max={props.max} step={props.step ?? 1} value={value} disabled={streaming} thumbLabel={str(props.label)}
          onValueChange={v => field.setValue(Array.isArray(v) ? v[0] : v)} />
      </div>
    )
  },
})

const Toggle = defineComponent({
  name: "Toggle",
  description: "An on/off switch with a label.",
  props: z.object({
    name: z.string(),
    label: z.string(),
    value: reactive(z.boolean().optional()),
  }),
  component: ({ props }) => {
    const field = useStateField(props.name, props.value)
    const streaming = useIsStreaming()
    const id = useId()
    return (
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={id}>{str(props.label)}</Label>
        <Switch id={id} checked={field.value === true} disabled={streaming} onCheckedChange={checked => field.setValue(!!checked)} />
      </div>
    )
  },
})

const HEX = /^#[0-9a-f]{6}$/i

const ColorField = defineComponent({
  name: "ColorField",
  description: "Pick a colour: suggested #rrggbb swatches plus any colour. The bound value is a #rrggbb string.",
  props: z.object({
    name: z.string(),
    label: z.string(),
    swatches: z.array(z.string()).optional(),
    value: reactive(z.string().optional()),
  }),
  component: ({ props }) => {
    const field = useStateField(props.name, props.value)
    const streaming = useIsStreaming()
    const current = typeof field.value === "string" && HEX.test(field.value) ? field.value.toLowerCase() : undefined
    const swatches = (props.swatches ?? []).filter(s => HEX.test(s)).map(s => s.toLowerCase())
    return (
      <div className="flex flex-col gap-2">
        <FieldLabel label={str(props.label)} value={current && <span className="font-mono">{current}</span>} />
        <div className="flex flex-wrap items-center gap-2">
          {swatches.map(swatch => (
            <button key={swatch} type="button" aria-label={swatch} aria-pressed={current === swatch} disabled={streaming}
              onClick={() => field.setValue(swatch)}
              className={cn("size-7 rounded-full outline-none ring-offset-2 ring-offset-card transition-shadow focus-visible:ring-3 focus-visible:ring-ring-a50",
                current === swatch ? "ring-2 ring-primary" : "ring-1 ring-foreground-a10")}
              style={{ backgroundColor: swatch }} />
          ))}
          <label className={cn("relative flex size-7 cursor-pointer items-center justify-center rounded-full text-xs text-muted-foreground ring-1 ring-foreground-a10",
            current && !swatches.includes(current) && "ring-2 ring-primary")}
            style={current && !swatches.includes(current) ? { backgroundColor: current } : undefined}>
            {!(current && !swatches.includes(current)) && "+"}
            <input type="color" value={current ?? "#808080"} disabled={streaming} aria-label={`${str(props.label)}: any colour`}
              onChange={e => field.setValue(e.target.value.toLowerCase())} className="absolute inset-0 cursor-pointer opacity-0" />
          </label>
        </div>
      </div>
    )
  },
})

const ImageChoice = defineComponent({
  name: "ImageChoice",
  description: "Pick one image from thumbnails. images are URLs and labels their names; the bound value is the picked label.",
  props: z.object({
    name: z.string(),
    images: z.array(z.string()),
    labels: z.array(z.string()),
    value: reactive(z.string().optional()),
  }),
  component: ({ props }) => {
    const field = useStateField(props.name, props.value)
    const streaming = useIsStreaming()
    const resolve = useMediaResolver()
    const labels = props.labels ?? []
    const options = (props.images ?? []).map((src, i) => ({ src: resolve(src), label: labels[i] ?? `Image ${i + 1}` }))
    return (
      <div role="radiogroup" data-slot="leaf-card-image-choice" className={IMAGE_OPTION_GRID}>
        {options.map((o, i) => (
          <ImageOptionTile key={`${i}:${props.images?.[i]}`} src={o.src} label={o.label} on={field.value === o.label} disabled={streaming}
            onPick={() => field.setValue(o.label)} onExpand={opener => openImageOptions(options, i, opener)} />
        ))}
      </div>
    )
  },
})

// ── Media ──────────────────────────────────────────────────────────────────────────────

/** An image opens the chat lightbox; inside a Gallery it opens with the whole gallery to move through. */
function openCardImage(tile: HTMLElement) {
  const gallery = tile.closest('[data-slot="leaf-card-gallery"]')
  const tiles = gallery ? [...gallery.querySelectorAll<HTMLElement>('[data-slot="leaf-card-image-open"]')] : [tile]
  openMediaGallery(tiles.map(t => ({ src: t.dataset.src!, alt: t.dataset.alt ?? "" })), tiles.indexOf(tile), tile, tiles)
}

function CardImage({ src, alt, caption }: { src: unknown; alt?: string; caption?: string }) {
  const resolved = useMediaSrc(src)
  const label = alt ?? caption ?? ""
  return (
    <figure data-slot="leaf-card-image" className="flex flex-col gap-1.5">
      {resolved
        ? (
          <button type="button" data-slot="leaf-card-image-open" data-src={resolved} data-alt={label} aria-label={label ? `View ${label} full size` : "View image full size"}
            onClick={e => openCardImage(e.currentTarget)}
            className="cursor-zoom-in rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring-a50">
            <img src={resolved} alt={label} loading="lazy" className="max-h-96 w-full rounded-lg object-contain ring-1 ring-foreground-a10" />
          </button>
        )
        : <span className="h-24 rounded-lg bg-muted" />}
      {caption && <figcaption className="text-xs text-muted-foreground">{caption}</figcaption>}
    </figure>
  )
}

const Image = defineComponent({
  name: "Image",
  description: "One image with optional alt text and caption.",
  props: z.object({
    src: z.string(),
    alt: z.string().optional(),
    caption: z.string().optional(),
  }),
  component: ({ props }) => <CardImage src={props.src} alt={props.alt} caption={props.caption} />,
})

const Gallery = defineComponent({
  name: "Gallery",
  description: "Several images in a grid, with optional parallel captions.",
  props: z.object({
    images: z.array(z.string()),
    captions: z.array(z.string()).optional(),
  }),
  component: ({ props }) => (
    <div data-slot="leaf-card-gallery" className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-2">
      {(props.images ?? []).map((src, i) => <CardImage key={`${i}:${src}`} src={src} caption={props.captions?.[i]} />)}
    </div>
  ),
})

export const leafCards = createLibrary({
  id: LEAF_CARDS_LIBRARY_ID,
  root: "Card",
  components: [
    Card, Stack, Text, Tag, Metric, Divider,
    Table, BarChart, LineChart, ColumnChart, PieChart, Progress, Steps,
    Button, Buttons,
    Choice, MultiChoice, TextField, Slider, Toggle, ColorField, ImageChoice, Rank, DateField, Calendar, Checklist,
    Image, Gallery, ImageCompare, MapCard,
  ],
})
