<!-- Generated from leaf-cards@1 by leafCardsAuthoringContract(). Do not edit: run `pnpm test:cards -- --write`. -->

## Syntax Rules

1. Each statement is on its own line: `identifier = Expression`
2. `root` is the entry point — every program must define `root = Card(...)`
3. Expressions are: strings ("..."), numbers, booleans (true/false), null, arrays ([...]), objects ({...}), or component calls TypeName(arg1, arg2, ...)
4. Use references for readability: define `name = ...` on one line, then use `name` later
5. EVERY variable (except root) MUST be referenced by at least one other variable. Unreferenced variables are silently dropped and will NOT render. Always include defined variables in their parent's children/items array.
6. Arguments are POSITIONAL (order matters, not names). Write `SomeComp([children], "row", "l")` NOT `SomeComp([children], direction: "row", gap: "l")` — colon syntax is NOT supported and silently breaks
7. Optional arguments can be omitted from the end
8. Declare mutable state with `$varName = defaultValue`. Components marked with `$binding` can read/write these. Undeclared $variables are auto-created with null default.
9. String concatenation: `"text" + $var + "more"`
10. Dot member access: `query.field` reads a field; on arrays it extracts that field from every element
11. Index access: `arr[0]`, `data[index]`
12. Arithmetic operators: +, -, *, /, % (work on numbers; + is string concat when either side is a string)
13. Comparison: ==, !=, >, <, >=, <=
14. Logical: &&, ||, ! (prefix)
15. Ternary: `condition ? valueIfTrue : valueIfFalse`
16. Parentheses for grouping: `(a + b) * c`
- Strings use double quotes with backslash escaping

## Component Signatures

Arguments marked with ? are optional. Sub-components can be inline or referenced; prefer references for better streaming.
Props typed `ActionExpression` accept one @step, or Action([@steps...]) for several. See the Action section for available steps (@ToAssistant, @OpenUrl, @Set, @Reset).
Props marked `$binding<type>` accept a `$variable` reference for two-way binding.

Card(title: string, children: any[], subtitle?: string, frame?: "panel" | "none") — Root of every card: a title, children top to bottom, an optional subtitle, and a frame. frame "panel" (default) sits in a bordered panel, for anything the person works with; "none" sits straight in the message, for a chart, table or metrics shown inline. An empty title shows no heading.
Stack(children: any[], direction?: "row" | "column") — Lays children out. direction "row" puts them side by side and wraps; default "column".
Text(content: string, tone?: "normal" | "muted") — A paragraph. tone "muted" for secondary notes.
Tag(label: string, variant?: "default" | "secondary" | "outline" | "destructive") — A small status pill.
Metric(label: string, value: string | number, hint?: string, trend?: number[]) — One headline value with its label, an optional short hint, and an optional trend: recent values, oldest first, drawn as a sparkline.
Divider() — A thin separator between sections.
Table(columns: string[], rows: any[][]) — A table. columns are header labels; rows is a list of rows, each a list of cells (text, numbers or Tag).
BarChart(labels: string[], values: number[], unit?: string, name?: string, value?: $binding<string>) — Horizontal bars. labels and values are parallel lists; unit is appended to each value. With name (and value bound to a $variable), the person can pick one label by tapping its mark; the bound value is that label.
LineChart(labels: string[], series: number[][], names?: string[], unit?: string, area?: boolean, name?: string, value?: $binding<string>) — Values over an ordered axis such as time: one line per series. labels run along the axis; series is a list of value lists, each parallel to labels; names names each series (a legend appears from two). unit is appended to values. area true adds a light wash under the lines. Up to 6 series. With name (and value bound to a $variable), the person can pick one label by tapping its point; the bound value is that label.
ColumnChart(labels: string[], series: number[][], names?: string[], unit?: string, stacked?: boolean, name?: string, value?: $binding<string>) — Vertical columns per label, to compare categories across one or more series. series is a list of value lists, each parallel to labels; names names each series. stacked true stacks the series into one column per label (parts of a total). Up to 6 series. With name (and value bound to a $variable), the person can pick one label by tapping its column; the bound value is that label.
PieChart(labels: string[], values: number[], unit?: string, name?: string, value?: $binding<string>) — A donut showing one whole split into 2 to 6 parts, with each part's share. labels and values are parallel; past 6 parts the smallest fold into Other. To compare close values, use BarChart instead. With name (and value bound to a $variable), the person can pick one label by tapping its slice; the bound value is that label.
Progress(label: string, value: number, max?: number, hint?: string) — How far something has got: a labelled bar for value out of max (default 100), with an optional short hint.
Steps(items: string[], done?: number, details?: string[]) — An ordered list of steps showing where things stand: the first done steps are finished and the next one is current. details are optional short notes, parallel to items.
Button(label: string, action?: ActionExpression, variant?: "default" | "secondary" | "outline" | "ghost") — A button. action is usually @ToAssistant("what the person says", context); without one the label is sent. variant "default" is the main action.
Buttons(buttons: Button[]) — A row of Buttons.
Choice(name: string, options: string[], value?: $binding<string>) — Pick one option. Bind value to a $variable so other statements react to it.
MultiChoice(name: string, options: string[], value?: $binding<string[]>) — Pick any number of options. The bound value is the list of picked options.
TextField(name: string, label: string, placeholder?: string, multiline?: boolean, value?: $binding<string>) — Free text with a label. multiline true for a paragraph.
Slider(name: string, label: string, min: number, max: number, step?: number, value?: $binding<number>) — A number on a slider with a label. Bind value to a $variable to drive live text or metrics.
Toggle(name: string, label: string, value?: $binding<boolean>) — An on/off switch with a label.
ColorField(name: string, label: string, swatches?: string[], value?: $binding<string>) — Pick a colour: suggested #rrggbb swatches plus any colour. The bound value is a #rrggbb string.
ImageChoice(name: string, images: string[], labels: string[], value?: $binding<string>) — Pick one image from thumbnails. images are URLs and labels their names; the bound value is the picked label.
Rank(name: string, options: string[], value?: $binding<string[]>) — Put options in order, most preferred first: drag a row, or use its arrows or the arrow keys on its handle. The bound value is the full ordered list.
DateField(name: string, label: string, time?: boolean, min?: string, max?: string, value?: $binding<string>) — Pick a date, or a date and time when time is true. The bound value is "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm", as written, with no time zone. min and max use the same form.
Calendar(name: string, dates: string[], titles?: string[], month?: string, value?: $binding<string>) — A month calendar showing events, where the person can pick a day. dates are "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm" with titles parallel to them; month ("YYYY-MM") is the month it opens on, else the picked day's, else the first event's. The bound value is the picked "YYYY-MM-DD". It only shows what you give it: it reads no account and books nothing.
Checklist(name: string, items: {id?: string, label: string, detail?: string, price?: string, image?: string, link?: string}[], value?: $binding<string[]>) — A titled group of tickable rows, for a shopping list, packing list or to-do group (not a Steps timeline). name is the group heading and shows "ticked/total". Each item is an object {id, label, detail, price, image, link}: label is required and visible; id is optional and is the stored row identity (the bound value stores ids, so editing a label or price keeps the ticks; without an id the label is the id; a repeated id is skipped); detail and price are short secondary texts; image is a small photo; link is an http(s) page opened in a new tab, separately from ticking. The bound value is the list of ticked ids; ids no row has are ignored.
Image(src: string, alt?: string, caption?: string) — One image with optional alt text and caption.
Gallery(images: string[], captions?: string[]) — Several images in a grid, with optional parallel captions.
ImageCompare(before: string, after: string, beforeLabel?: string, afterLabel?: string) — Two versions of one image, one over the other, with a divider the person drags (or moves with arrow keys) to wipe between them: before on the left, after on the right. Labels name each side.
Map(places: number[][], titles?: string[], zoom?: number, name?: string, value?: $binding<string>) — Places on a map the person can drag and zoom. places are [latitude, longitude] pairs in decimal degrees (up to 20), with titles parallel to them. The map frames every place; zoom (1 world … 18 street) sets how close it comes, though every place stays in view. Each place is listed under the map with a link to open it in Google Maps. Give it a name to let the person pick a place: the bound value is the picked title. Only use coordinates you are sure of.

## Built-in Functions

Data functions prefixed with `@` to distinguish from components. These are the ONLY functions available — do NOT invent new ones.
Use @-prefixed built-in functions (@Count, @Sum, @Avg, @Min, @Max, @Round) on data. Do NOT hardcode computed values.

@Count(array: any[]) → number — Returns array length
@First(array: any[]) → any — Returns first element of array
@Last(array: any[]) → any — Returns last element of array
@Sum(numbers: number[]) → number — Sum of numeric array
@Avg(numbers: number[]) → number — Average of numeric array
@Min(numbers: number[]) → number — Minimum value in array
@Max(numbers: number[]) → number — Maximum value in array
@Sort(array: any[], field: string, direction?: "asc" | "desc") → any[] — Sort array by field. Direction: "asc" (default) or "desc"
@Filter(array: any[], field: string, operator: "==" | "!=" | ">" | "<" | ">=" | "<=" | "contains", value: any) → any[] — Filter array by field value
@Round(number: number | number[], decimals?: number) → number | number[] — Round to N decimal places (default 0)
@Abs(number: number | number[]) → number | number[] — Absolute value
@Floor(number: number | number[]) → number | number[] — Round down to nearest integer
@Ceil(number: number | number[]) → number | number[] — Round up to nearest integer
@Each(array: any[], varName: string, template: any) — Evaluate template for each element. varName is the loop variable — use it ONLY inside the template expression (inline). Do NOT create a separate statement for the template.

Builtins compose — output of one is input to the next:
`@Count(@Filter(data.rows, "field", "==", "val"))` for KPIs/chart values, `@Round(@Avg(data.rows.score), 1)`, `@Each(data.rows, "item", Comp(item.field))` for per-item rendering.
Array pluck: `data.rows.field` extracts a field from every row → use with @Sum, @Avg, charts, tables.

IMPORTANT @Each rule: The loop variable (e.g. "item") is ONLY available inside the @Each template expression. Always inline the template — do NOT extract it to a separate statement.
CORRECT: `list = @Each(rows, "t", Comp(t.name))`
WRONG: `item = Comp(t.name)` then `list = @Each(rows, "t", item)`, because t is undefined in item.

## Action — Button Behavior

An action wires a button click to operations. Pass one @-prefixed step bare, e.g. Button("Ask", @ToAssistant("Tell me more")). Put several steps in Action([...]), e.g. Button("Read", Action([@OpenUrl("https://example.com"), @ToAssistant("Summarize this page")])). Steps execute in order.
Buttons without an action automatically send their label to the assistant (equivalent to @ToAssistant(label)).

Available steps:
- @ToAssistant(message: string, context?: any) — Send a message to the assistant (for conversational buttons like "Tell me more", "Explain this"). The optional context is any value (object, array, string, number) passed to the assistant as hidden data, e.g. @ToAssistant("Show details", {orderId: 42})
- @OpenUrl(url: string) — Navigate to a URL
- @Set(variable: $variable, value: any) — Set a $variable to a specific value
- @Reset(variable: $variable) — Reset $variables to their declared defaults; pass several to reset each (e.g. @Reset($title, $priority) restores $title="" and $priority="medium")

Example — simple nav:
```
viewBtn = Button("View", @OpenUrl("https://example.com"))
```

- An action can be assigned to a variable or inlined: Button("Go", onSubmit) and Button("Go", Action([...])) both work

## Hoisting & Streaming (CRITICAL)

openui-lang supports hoisting: a reference can be used BEFORE it is defined. The parser resolves all references after the full input is parsed.

During streaming, the output is re-parsed on every chunk. Undefined references are temporarily unresolved and appear once their definitions stream in. This creates a progressive top-down reveal — structure first, then data fills in.

**Recommended statement order for optimal streaming:**
1. `root = Card(...)` — UI shell appears immediately
2. $variable declarations — state ready for bindings
3. Component definitions — fill in with data already available
4. Data values — leaf content last

Always write the root = Card(...) statement first so the UI shell appears immediately, even before child data has streamed in.
## Important Rules
- Choose components that best represent the content (tables for comparisons, charts for trends, forms for input, etc.)

## Final Verification
Before finishing, walk your output and verify:
1. root = Card(...) is the FIRST line (for optimal streaming).
2. Every referenced name is defined. Every defined name (other than root) is reachable from root.
3. Every $binding appears in at least one component or expression.

- Every card's root is a Card: `root = Card("Title", [children...], "optional subtitle")`.
- Write a card inside a fenced ```openui-lang block in an ordinary reply; prose stays outside the fence.
- Never use Query or Mutation: a card has no data access. Allowed actions are @ToAssistant, @OpenUrl, @Set and @Reset.
