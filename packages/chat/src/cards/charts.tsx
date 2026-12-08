/*
 * leaf-cards chart views. Loaded lazily by library.tsx, so a card without a chart never pulls Recharts.
 *
 * Marks follow the dataviz rules: 2px lines, columns at most 24px wide with a 4px rounded data end and a square
 * baseline, a 2px gap between stacked segments, hairline recessive grid, a legend for two or more series, text in
 * text tokens only, one tooltip listing every series, and a data table behind every chart. Colours come from the
 * --leaf-series-* properties set by the chart frame, in a fixed order, with their own dark-mode steps.
 */
import { Table as UiTable, TableBody, TableCell, TableHead, TableHeader, TableRow, cn } from "@redbamboo/ui"
import { useId, useState, type ReactNode } from "react"
import {
  Area,
  AreaChart,
  Bar,
  BarChart as RechartsBarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart as RechartsLineChart,
  Pie,
  PieChart as RechartsPieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { donutCentre, formatShare, formatTick, formatValue, parts, seriesData, type Part, type SeriesData } from "./chart-data"

const HEIGHT = 220
const series = (i: number) => `var(--leaf-series-${i + 1})`
const OTHER = "var(--leaf-series-other)"

const axisTick = { fill: "var(--muted-foreground)", fontSize: 11 }

interface TooltipRow { key: string; name: string; value: number | null; color: string }

function TooltipCard({ title, rows, unit, mark }: { title: string; rows: TooltipRow[]; unit?: string; mark: "line" | "box" }) {
  return (
    <div data-slot="leaf-card-chart-tooltip" className="min-w-28 rounded-md bg-popover px-2.5 py-1.5 font-sans text-xs text-popover-foreground shadow-md ring-1 ring-foreground-a10">
      {title && <div className="mb-1 text-muted-foreground">{title}</div>}
      <div className="flex flex-col gap-0.5">
        {rows.map(row => (
          <div key={row.key} className="flex items-center gap-2">
            <Key color={row.color} mark={mark} />
            <span className="font-medium tabular-nums text-foreground">{formatValue(row.value, unit)}</span>
            {rows.length > 1 && <span className="text-muted-foreground">{row.name}</span>}
          </div>
        ))}
      </div>
    </div>
  )
}

function Key({ color, mark }: { color: string; mark: "line" | "box" }) {
  return mark === "line"
    ? <span aria-hidden className="h-0.5 w-3 shrink-0 rounded-full" style={{ backgroundColor: color }} />
    : <span aria-hidden className="size-2 shrink-0 rounded-[2px]" style={{ backgroundColor: color }} />
}

function Legend({ items, mark }: { items: { name: string; color: string; detail?: string }[]; mark: "line" | "box" }) {
  return (
    <ul data-slot="leaf-card-chart-legend" className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map((item, i) => (
        <li key={i} className="flex items-center gap-1.5">
          <Key color={item.color} mark={mark} />
          <span className="text-foreground">{item.name}</span>
          {item.detail && <span className="tabular-nums">{item.detail}</span>}
        </li>
      ))}
    </ul>
  )
}

/** Every chart's values stay reachable without hovering: a table one click away. */
function ChartFrame({ label, legend, table, children }: { label: string; legend?: ReactNode; table: { columns: string[]; rows: ReactNode[][] }; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <figure data-slot="leaf-card-chart" className="flex flex-col gap-2" aria-label={label}>
      {/* No role="img" here: it would hide Recharts' keyboard layer from assistive tech. */}
      <div className="w-full">{children}</div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {legend ?? <span />}
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(v => !v)}
          className="rounded-md px-1.5 py-0.5 text-xs text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring-a50">
          {open ? "Hide data" : "Show data"}
        </button>
      </div>
      {open && (
        <div id={id} data-slot="leaf-card-chart-table">
          <UiTable>
            <TableHeader>
              <TableRow>{table.columns.map((c, i) => <TableHead key={i} className={cn(i > 0 && "text-right")}>{c}</TableHead>)}</TableRow>
            </TableHeader>
            <TableBody>
              {table.rows.map((row, r) => (
                <TableRow key={r}>{row.map((cell, c) => <TableCell key={c} className={cn(c > 0 && "text-right tabular-nums")}>{cell}</TableCell>)}</TableRow>
              ))}
            </TableBody>
          </UiTable>
        </div>
      )}
    </figure>
  )
}

function seriesTable(data: SeriesData, unit?: string) {
  return {
    columns: ["", ...data.names],
    rows: data.rows.map(row => [row.label, ...data.keys.map(k => formatValue(row[k], unit))]),
  }
}

function seriesLegend(data: SeriesData, mark: "line" | "box") {
  return data.keys.length > 1 ? <Legend mark={mark} items={data.names.map((name, i) => ({ name, color: series(i) }))} /> : undefined
}

function describe(kind: string, data: SeriesData) {
  const first = data.rows[0]?.label
  const last = data.rows.at(-1)?.label
  const span = first && last && first !== last ? ` from ${first} to ${last}` : ""
  return `${kind}: ${data.names.join(", ")}${span}`
}

type RechartsTooltipProps = { active?: boolean; label?: unknown; payload?: { dataKey?: unknown; value?: unknown }[] }

function seriesTooltip(data: SeriesData, unit: string | undefined, mark: "line" | "box") {
  return ({ active, label, payload }: RechartsTooltipProps) => {
    if (!active || !payload?.length) return null
    const values = new Map(payload.map(p => [String(p.dataKey), typeof p.value === "number" ? p.value : null]))
    const rows = data.keys.map((k, i) => ({ key: k, name: data.names[i]!, value: values.get(k) ?? null, color: series(i) }))
    return <TooltipCard title={String(label ?? "")} rows={rows} unit={unit} mark={mark} />
  }
}

const grid = <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.7} />
const xAxis = <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axisTick} interval="preserveStartEnd" minTickGap={12} />
const yAxis = <YAxis width={44} tickLine={false} axisLine={false} tick={axisTick} tickFormatter={formatTick} allowDecimals />

export function LineChartView({ labels, values, names, unit, area, animate }: {
  labels: unknown; values: unknown; names?: unknown; unit?: string; area?: boolean; animate: boolean
}) {
  const data = seriesData(labels, values, names)
  const margin = { top: 8, right: 16, bottom: 0, left: 0 }
  const tooltip = <Tooltip content={seriesTooltip(data, unit, "line")} cursor={{ stroke: "var(--border)", strokeWidth: 1 }} isAnimationActive={false} />
  return (
    <ChartFrame label={describe("Line chart", data)} legend={seriesLegend(data, "line")} table={seriesTable(data, unit)}>
      <ResponsiveContainer width="100%" height={HEIGHT}>
        {area ? (
          <AreaChart data={data.rows} margin={margin} accessibilityLayer>
            {grid}{xAxis}{yAxis}{tooltip}
            {data.keys.map((k, i) => (
              <Area key={k} type="monotone" dataKey={k} name={data.names[i]} stroke={series(i)} strokeWidth={2} fill={series(i)} fillOpacity={0.1}
                dot={false} activeDot={{ r: 4, strokeWidth: 0 }} connectNulls={false} isAnimationActive={animate} />
            ))}
          </AreaChart>
        ) : (
          <RechartsLineChart data={data.rows} margin={margin} accessibilityLayer>
            {grid}{xAxis}{yAxis}{tooltip}
            {data.keys.map((k, i) => (
              <Line key={k} type="monotone" dataKey={k} name={data.names[i]} stroke={series(i)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
                dot={false} activeDot={{ r: 4, strokeWidth: 0 }} connectNulls={false} isAnimationActive={animate} />
            ))}
          </RechartsLineChart>
        )}
      </ResponsiveContainer>
    </ChartFrame>
  )
}

/** A column with a rounded data end and a square baseline; stacked segments give up 1px top and bottom for a 2px gap. */
function columnShape(top: boolean, stacked: boolean) {
  return (props: unknown) => {
    const { x, y, width, height, fill } = props as { x: number; y: number; width: number; height: number; fill: string }
    if (!(width > 0) || !(height > 0)) return <g />
    const inset = stacked ? Math.min(1, height / 4) : 0
    const top0 = y + inset
    const h = height - inset * 2
    const r = top ? Math.min(4, width / 2, h) : 0
    const d = `M${x},${top0 + h} V${top0 + r} Q${x},${top0} ${x + r},${top0} H${x + width - r} Q${x + width},${top0} ${x + width},${top0 + r} V${top0 + h} Z`
    return <path d={d} fill={fill} data-slot="leaf-card-column" />
  }
}

export function ColumnChartView({ labels, values, names, unit, stacked, animate }: {
  labels: unknown; values: unknown; names?: unknown; unit?: string; stacked?: boolean; animate: boolean
}) {
  const data = seriesData(labels, values, names)
  return (
    <ChartFrame label={describe(stacked ? "Stacked column chart" : "Column chart", data)} legend={seriesLegend(data, "box")} table={seriesTable(data, unit)}>
      <ResponsiveContainer width="100%" height={HEIGHT}>
        <RechartsBarChart data={data.rows} margin={{ top: 8, right: 16, bottom: 0, left: 0 }} barGap={2} barCategoryGap="20%" accessibilityLayer>
          {grid}{xAxis}{yAxis}
          <Tooltip content={seriesTooltip(data, unit, "box")} cursor={{ fill: "var(--muted)", fillOpacity: 0.35 }} isAnimationActive={false} />
          {data.keys.map((k, i) => (
            <Bar key={k} dataKey={k} name={data.names[i]} fill={series(i)} maxBarSize={24} stackId={stacked ? "stack" : undefined}
              shape={columnShape(!stacked || i === data.keys.length - 1, !!stacked)} isAnimationActive={animate} />
          ))}
        </RechartsBarChart>
      </ResponsiveContainer>
    </ChartFrame>
  )
}

export function PieChartView({ labels, values, unit, animate }: { labels: unknown; values: unknown; unit?: string; animate: boolean }) {
  const shown = parts(labels, values)
  const centre = donutCentre(shown, unit)
  const color = (p: Part, i: number) => (p.other ? OTHER : series(i))
  const label = `Donut chart: ${shown.map(p => `${p.name} ${formatShare(p.share)}`).join(", ")}`
  return (
    <ChartFrame label={label}
      legend={<Legend mark="box" items={shown.map((p, i) => ({ name: p.name, color: color(p, i), detail: formatShare(p.share) }))} />}
      table={{ columns: ["", "Value", "Share"], rows: shown.map(p => [p.name, formatValue(p.value, unit), formatShare(p.share)]) }}>
      <div className="relative mx-auto aspect-square w-full max-w-52">
        <ResponsiveContainer width="100%" height="100%">
          <RechartsPieChart accessibilityLayer>
            <Tooltip isAnimationActive={false} content={({ active, payload }: RechartsTooltipProps) => {
              const p = active ? shown.find(s => s.name === (payload?.[0] as { name?: string } | undefined)?.name) : undefined
              if (!p) return null
              const i = shown.indexOf(p)
              return <TooltipCard title={p.name} rows={[{ key: p.name, name: p.name, value: p.value, color: color(p, i) }]} unit={`${unit ?? ""} · ${formatShare(p.share)}`} mark="box" />
            }} />
            <Pie data={shown} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="100%" paddingAngle={shown.length > 1 ? 2 : 0}
              strokeWidth={0} startAngle={90} endAngle={-270} isAnimationActive={animate}>
              {shown.map((p, i) => <Cell key={p.name + i} fill={color(p, i)} />)}
            </Pie>
          </RechartsPieChart>
        </ResponsiveContainer>
        {centre && (
          <div aria-hidden className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-[22%] text-center">
            <span className="text-lg font-semibold text-foreground">{centre.value}</span>
            <span className="max-w-full truncate text-xs text-muted-foreground">{centre.caption}</span>
          </div>
        )}
      </div>
    </ChartFrame>
  )
}
