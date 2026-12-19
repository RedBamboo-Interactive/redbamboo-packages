export interface UiComponentDescriptor {
  id: string
  packageName: string
  exports: readonly string[]
  description: string
  tags: readonly string[]
  useWhen: readonly string[]
  avoidWhen: readonly string[]
  variants: readonly string[]
  selectors: readonly string[]
}

export const UI_COMPONENT_CATALOG: readonly UiComponentDescriptor[] = [
  {
    id: "property-editor",
    packageName: "@redbamboo/ui",
    exports: ["PropertyRow", "PropertyNumberInput", "PropertyVector", "PropertyRange", "PropertyColor", "PropertyScrub", "PropertySegmented"],
    description: "Compact property rows and filled, borderless editors for inspectors: numbers, vectors, scrub fields that are their own slider, segmented choices and colours, with an unsaved marker per row.",
    tags: ["property", "inspector", "field", "form", "vector", "colour", "slider", "scrub", "number", "segmented", "radio", "unsaved"],
    useWhen: [
      "Aligning labels and values across a panel with mixed editable and read-only properties.",
      "A bounded number someone tunes by feel: PropertyScrub (drag, arrow keys with Shift for fine, click to type).",
      "Two or three short, mutually exclusive, often flipped choices: PropertySegmented.",
      "Editing multiple numeric channels, or showing a swatch with a picker and optional application-specific channels.",
      "Marking a field whose edit is not saved yet: PropertyRow changed.",
    ],
    avoidWhen: [
      "Building a full document form with long labels and descriptions; use the standard form controls.",
      "Four or more choices, long labels, or a rarely changed option; use a Select instead of PropertySegmented.",
      "Resolving schema metadata or encoding values for a host API; keep that logic in the caller.",
    ],
    variants: ["row", "row-changed", "number", "vector", "range", "scrub", "segmented", "colour", "read-only"],
    selectors: [
      '[data-slot="property-row"]',
      '[data-slot="property-row-changed"]',
      '[data-slot="property-number"]',
      '[data-slot="property-vector"]',
      '[data-slot="property-range"]',
      '[data-slot="property-scrub"]',
      '[data-slot="property-segmented"]',
      '[data-slot="property-color"]',
    ],
  },
  {
    id: "media-viewer",
    packageName: "@redbamboo/ui",
    exports: ["MediaViewer", "MediaViewerItem", "MediaViewerContext", "MediaViewerZoom"],
    description: "Full-screen, multi-item image and video viewer with responsive detail and action slots.",
    tags: ["media", "image", "video", "lightbox", "viewer", "gallery", "zoom", "swipe"],
    useWhen: [
      "Inspecting or navigating an array of images and videos in a fixed dark stage.",
      "A media experience needs desktop metadata, mobile details, or mobile action composition.",
      "Images need placeholder-to-original loading, zoom, pan, swipe, or sheet-aware fitting.",
    ],
    avoidWhen: [
      "Showing one image with no metadata or navigation; use ImageLightbox.",
      "Embedding media inline in document flow.",
    ],
    variants: ["image", "video", "desktop-panel", "mobile-sheet", "mobile-actions"],
    selectors: [
      '[data-slot="media-viewer"]',
      '[data-slot="media-viewer-stage"]',
      '[data-slot="media-viewer-image"]',
      '[data-slot="media-viewer-video"]',
      '[data-slot="media-viewer-placeholder"]',
      '[data-slot="media-viewer-position"]',
      '[data-slot="media-viewer-desktop-panel"]',
      '[data-slot="media-viewer-action-row"]',
    ],
  },
  {
    id: "sheet",
    packageName: "@redbamboo/ui",
    exports: ["Sheet", "sheetVariants"],
    description: "Edge sheet with optional modal containment, safe-area padding, and composed motion.",
    tags: ["sheet", "bottom-sheet", "dialog", "mobile", "overlay", "focus-trap"],
    useWhen: [
      "Presenting contextual controls or details from a viewport edge.",
      "A mobile workflow needs a modal bottom sheet with measured height.",
      "A parent modal needs a non-modal nested sheet that leaves the parent surface interactive.",
    ],
    avoidWhen: [
      "The content should be a centered modal; use Dialog.",
      "The content is a lightweight anchored disclosure; use Popover.",
    ],
    variants: ["side:bottom", "motion:composed", "motion:snappy"],
    selectors: [
      '[data-slot="sheet"]',
      '[data-slot="sheet-overlay"]',
      '[data-slot="sheet-header"]',
      '[data-slot="sheet-content"]',
    ],
  },
  {
    id: "toast",
    packageName: "@redbamboo/ui",
    exports: ["toast", "useToast", "updateToast", "dismissToast", "Toaster"],
    description: "The page's single toast queue: one entry point (toast() or useToast()) and one portalled Toaster per document, with arrival and exit motion.",
    tags: ["toast", "notification", "feedback", "snackbar", "alert", "status", "progress"],
    useWhen: [
      "Confirming an action, reporting its failure, or tracking async work with a loading toast updated in place.",
      "Raising feedback from anywhere, including outside React, with toast(); useToast() inside a detached window targets that window.",
      "Many toasts can come from one source; pass group so at most three show and the rest collapse into one +N more toast.",
    ],
    avoidWhen: [
      "Mounting another Toaster or a ToastProvider in a plugin; the host shell already renders the only stack (ToastProvider is a deprecated no-op).",
      "Durable or actionable information the user must find later; write a notification record instead.",
      "Validation of a form field; show it next to the field.",
    ],
    variants: ["default", "success", "error", "loading", "action", "group-overflow"],
    selectors: [
      '[data-slot="toaster"]',
      '[data-slot="toast-slot"]',
      '[data-slot="toast"]',
      '[data-slot="toast-dismiss"]',
    ],
  },
  {
    id: "entity-card",
    packageName: "@redbamboo/ui",
    exports: [
      "EntityCard",
      "EntityIdentity",
      "EntityInteractionProvider",
      "EntityPresentationProvider",
      "useEntityCardPresentation",
      "queryEntityCards",
    ],
    description: "Canonical compact presentation and interaction surface for a RedBamboo entity identity.",
    tags: ["entity", "reference", "identity", "avatar", "link", "inspection", "selection", "ai-native"],
    useWhen: [
      "Showing an entity reference in a list, form, picker, modal, or provenance surface.",
      "A browser agent needs stable entity identity and navigation metadata in the DOM.",
      "A custom rich card needs the shared entity identity anatomy without the compact card surface.",
      "A host needs to hydrate identity-only references through an authorized display projection.",
    ],
    avoidWhen: [
      "Rendering a generic non-entity card.",
      "Building an entity picker or reference field; use entity-picker.",
      "Rendering a rich workspace tile or document preview whose outer layout has different semantics; compose EntityIdentity instead.",
      "Fetching, parsing, or resolving RedLeaf entity data inside the design system.",
    ],
    variants: ["row", "outlined", "width:quarter", "width:half", "width:full"],
    selectors: [
      '[data-slot="entity-card"]',
      '[data-slot="entity-card-primary"]',
      '[data-slot="entity-card-open"]',
      '[data-slot="entity-identity"]',
      '[data-slot="entity-media"]',
      '[data-slot="entity-name"]',
      '[data-slot="entity-details"]',
      '[data-slot="entity-trailing"]',
      '[data-slot="entity-actions"]',
      '[data-entity-action="inspect"]',
      '[data-entity-width]',
      '[data-inspected]',
    ],
  },
  {
    id: "entity-picker",
    packageName: "@redbamboo/ui",
    exports: [
      "EntityRefField",
      "EntityRefListField",
      "EntityPickerDialog",
      "EntityPickerProvider",
      "useEntityPickerSource",
      "useEntityPickerSearch",
      "useEntityPickerResolution",
      "EntityPickerSourceOverride",
    ],
    description: "Canonical entity-reference field and searchable picker dialog. Single or multiple selection, rendered with entity-card rows; data comes from a host EntityPickerSource.",
    tags: ["entity", "picker", "reference", "relation", "select", "search", "form", "field", "ai-native"],
    useWhen: [
      "A form or settings page stores a reference to one entity, for example a bound agent, color, or page.",
      "A form stores a list of entity references.",
      "Choosing entities of a known type from a searchable list.",
      "A plugin inside the RedLeaf shell needs an entity picker; the shell provides EntityPickerProvider.",
      "A field must list entities the host listing hides (for example an owner's confidential agents from a plugin endpoint): pass a per-field `source` override with its own `search` (and `resolve`); missing methods fall back to the provider.",
    ],
    avoidWhen: [
      "Hand-rolling an EntityCard list inside a Dialog; use EntityPickerDialog or EntityRefField instead.",
      "Choosing from a short fixed set of plain values; use Select.",
      "Fetching, parsing, or resolving RedLeaf entity data inside the design system; implement EntityPickerSource in the host.",
    ],
    variants: ["single", "multiple", "audio-preview"],
    selectors: [
      '[data-slot="entity-ref-field"]',
      '[data-entity-ref-type]',
      '[data-slot="entity-ref-empty"]',
      '[data-slot="entity-ref-change"]',
      '[data-slot="entity-ref-clear"]',
      '[data-slot="entity-ref-unresolved"]',
      '[data-entity-picker-type]',
      '[data-slot="entity-picker-search"]',
      '[data-slot="entity-picker-list"]',
      '[data-slot="entity-picker-status"]',
      '[data-slot="entity-picker-preview"]',
      '[data-slot="entity-picker-toggle"]',
      '[data-slot="entity-picker-done"]',
      '[data-slot="entity-picker-announcer"]',
    ],
  },
  {
    id: "floating-surface",
    packageName: "@redbamboo/utility",
    exports: ["registerUiSurface", "useUiSurface", "runUiSurfaceAction"],
    description: "Machine-readable lifecycle and action contract for a browser-local secondary UI surface such as Document Picture-in-Picture.",
    tags: ["surface", "floating", "picture-in-picture", "always-on-top", "ai-native", "multi-window"],
    useWhen: [
      "A plugin exposes a browser-local secondary window whose support and lifecycle must be queryable.",
      "A browser agent needs a stable semantic trigger plus structured action results.",
    ],
    avoidWhen: [
      "The UI is an ordinary dialog or popover inside the current document.",
      "The desired behavior requires a native transparent or click-through operating-system overlay.",
    ],
    variants: ["document-picture-in-picture"],
    selectors: [
      '[data-slot="floating-surface-trigger"]',
      '[data-slot="floating-surface-root"]',
      '[data-ui-surface]',
      '[data-ui-action]',
    ],
  },
  {
    id: "protected-value-field",
    packageName: "@redbamboo/ui",
    exports: ["ProtectedValueField"],
    description: "Write-only secret, password, token, or credential-file field that reports storage protection and verification, with replace, rotate, verify, remove, and one-time reveal of a newly issued value. Renders as a card with an icon tile, status line (protection, saved and checked dates) and an action rail; embedded drops the card chrome for list rows. removeLabel and removeNotice customise the inline remove confirmation.",
    tags: ["secret", "password", "token", "credential", "api-key", "rotate", "reveal", "one-time", "copy", "settings"],
    useWhen: [
      "A setting holds a secret that must never be read back, only replaced, rotated, verified, or cleared.",
      "A rotation returns a new value that the user must copy once; pass it as revealedValue.",
    ],
    avoidWhen: [
      "The value is not sensitive and can be shown and edited normally; use Input.",
    ],
    variants: ["kind:secret", "kind:password", "kind:token", "kind:credential-file", "revealed-value", "embedded"],
    selectors: [
      '[data-slot="protected-value-field"]',
      '[data-slot="protected-value-revealed"]',
      '[data-slot="protected-value-revealed-value"]',
      '[data-slot="protected-value-copy"]',
      '[data-revealed]',
    ],
  },
  {
    id: "run-on-choice",
    packageName: "@redbamboo/ui",
    exports: ["RunOnChoice", "fetchRunOnNodes", "runOnView", "runOnUnavailableReason", "runOnCompactLabel", "parseRunOnNodes", "RUN_ON_AUTOMATIC"],
    description: "\"Run on\" node choice for a job, a session or a discussion: a read-only \"Runs on <name>\" row when one node can run the work, a picker with Automatic first from two up, with offline, ineligible, unconfirmed and revoked nodes disabled with their reason. Each node shows its icon in its colour. compact draws it as an icon for a toolbar line (name and status in the tooltip and aria-label).",
    tags: ["node", "nodes", "run-on", "placement", "compute", "machine", "where", "select"],
    useWhen: [
      "A form starts work (a job, an AI session, a discussion's sessions) and the person may choose the node it runs on.",
      "Send placement {nodeId} only when the value is not null; null is Automatic and sends nothing.",
    ],
    avoidWhen: [
      "Showing where finished work ran; read the job or session's nodeId and show its name.",
    ],
    variants: ["mode:loading", "mode:single", "mode:picker", "mode:none", "mode:unavailable", "compact"],
    selectors: [
      '[data-slot="run-on-choice"]',
      '[data-slot="run-on-choice-trigger"]',
      '[data-slot="run-on-choice-list"]',
      '[data-mode]',
      '[data-node-id]',
      '[data-reason]',
      '[data-compact]',
    ],
  },
  {
    id: "node-icon",
    packageName: "@redbamboo/ui",
    exports: ["NodeIcon", "NODE_ICONS", "NODE_COLORS", "nodeIdentity", "platformNodeIcon", "NODE_AUTOMATIC_ICON"],
    description: "A node's icon in its colour: an icon from the curated NODE_ICONS set and a token from the NODE_COLORS palette (one hex per token, readable in light and dark themes), as the kernel's node entity stores them. A node without them shows its platform's logo, muted.",
    tags: ["node", "nodes", "icon", "color", "machine", "identity"],
    useWhen: [
      "Showing which node something runs on, next to or instead of its name.",
      "An icon or colour picker for a node: offer exactly NODE_ICONS and NODE_COLORS (the kernel accepts nothing else).",
    ],
    avoidWhen: [
      "Showing a node's status; pair the icon with a status badge instead of recolouring it.",
    ],
    variants: ["fallback:platform", "muted"],
    selectors: ['[data-slot="node-icon"]', '[data-icon]', '[data-color]'],
  },
]

/**
 * Search the machine-readable design-system catalog by purpose, tag, or export name.
 * Components whose id, then tags or exports, match rank ahead of prose-only matches.
 */
export function findUiComponents(query: string): UiComponentDescriptor[] {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return [...UI_COMPONENT_CATALOG]
  const score = (component: UiComponentDescriptor) => {
    if (component.id.includes(normalized)) return 3
    if ([...component.tags, ...component.exports].some((value) => value.toLowerCase().includes(normalized))) return 2
    const text = [
      component.packageName,
      component.description,
      ...component.useWhen,
      ...component.avoidWhen,
      ...component.variants,
    ].join(" ").toLowerCase()
    return text.includes(normalized) ? 1 : 0
  }
  return UI_COMPONENT_CATALOG
    .map((component, index) => ({ component, index, score: score(component) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.component)
}
