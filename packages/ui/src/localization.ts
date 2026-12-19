import { useCallback } from "react"
import { createInstance } from "i18next"
import ICU from "i18next-icu"
import { useTranslation } from "react-i18next"
import registry from "./locales/languages.json" with { type: "json" }

export type UiLanguage = string
export type MessageValues = Record<string, string | number | boolean | Date>
type Messages = Readonly<Record<string, string>>
type Catalogue = Readonly<Record<string, Messages>>
type TranslationLoader = { coverage: number; load: () => Promise<{ default: Messages }> }
type TranslationLoaders = Readonly<Record<string, TranslationLoader>>

const shellNamespace = "shell"
const languages = new Map(registry.languages.map(language => [language.tag, language]))
const catalogues = new Map<string, Map<string, TranslationLoader>>()
const loads = new WeakMap<TranslationLoader, Promise<unknown>>()
const bundledKeys = new Map<string, Set<string>>()
const catalogueIds = new Set<string>()
const sourceCatalogues = new Map<string, Messages>()
let pseudoEnabled = false
let requestedLanguage = registry.source
let languageRequest = 0

const runtime = createInstance()
void runtime.use(new ICU()).init({
  lng: registry.source,
  fallbackLng: registry.source,
  load: "currentOnly",
  resources: {},
  ns: [],
  initAsync: false,
  showSupportNotice: false,
  keySeparator: false,
  nsSeparator: false,
  returnEmptyString: false,
  parseMissingKeyHandler: () => registry.missing,
  interpolation: { escapeValue: false },
  react: { useSuspense: false, bindI18nStore: "added" },
})

function canonicalTag(value: unknown): string | undefined {
  if (typeof value !== "string") return
  try {
    return Intl.getCanonicalLocales(value)[0]
  } catch {
    return undefined
  }
}

/** BCP 47 lookup drops each suffix and any trailing extension singleton. */
function parents(tag: string): string[] {
  const subtags = tag.split("-")
  const result: string[] = []
  while (subtags.length) {
    result.push(subtags.join("-"))
    subtags.pop()
    if (subtags.at(-1)?.length === 1) subtags.pop()
  }
  return result
}

function languageChain(tag: string): string[] {
  const declared = tag === registry.pseudo.tag && pseudoEnabled ? registry.pseudo : languages.get(availableTag(tag) ?? registry.source)
  return [...new Set([...(declared ? [declared.tag, ...declared.fallback] : []), registry.source])]
}

export function enablePseudoLocale(): void {
  pseudoEnabled = true
}

function availableTag(tag: string): string | undefined {
  if (tag === registry.pseudo.tag) return pseudoEnabled ? tag : undefined
  return parents(tag).find(candidate => languages.has(candidate))
}

/** Use the first supported browser language, preserving list order. */
export function detectUiLanguage(languages: readonly string[]): UiLanguage {
  for (const value of languages) {
    const tag = canonicalTag(value)
    if (tag && availableTag(tag)) return tag
  }
  return registry.source
}

export function isUiLanguage(value: unknown): value is UiLanguage {
  const tag = canonicalTag(value)
  return !!tag && !!availableTag(tag)
}

export function getUiLanguage(): UiLanguage {
  return runtime.language ?? registry.source
}

export function getUiLanguageChoice(language = getUiLanguage()): UiLanguage {
  return availableTag(language) ?? registry.source
}

export function getAvailableUiLanguages() {
  const shell = catalogues.get(shellNamespace)
  const choices = pseudoEnabled ? [...registry.languages, registry.pseudo] : registry.languages
  return choices.map(({ tag, name }) => ({
    language: tag,
    name,
    coverage: tag === registry.source || tag === registry.pseudo.tag ? 100 : shell?.get(tag)?.coverage ?? 0,
  }))
}

function addMessages(namespace: string, tag: string, messages: Messages, bundled: boolean): void {
  const id = JSON.stringify([namespace, tag])
  const keys = bundledKeys.get(id) ?? new Set<string>()
  const entries = Object.entries(messages).filter(([key]) => bundled || !keys.has(key))
  if (bundled) {
    for (const [key] of entries) keys.add(key)
    bundledKeys.set(id, keys)
  }
  if (entries.length) runtime.addResourceBundle(tag, namespace, Object.fromEntries(entries))
}

function loadNamespace(namespace: string, language: string): Promise<unknown[]> {
  const tasks: Promise<unknown>[] = []
  if (pseudoEnabled && language === registry.pseudo.tag) {
    const source = sourceCatalogues.get(namespace)
    const tag = registry.pseudo.tag
    const loader = catalogues.get(namespace)?.get(tag)
    if (source && !loader) {
      const entries = catalogues.get(namespace) ?? new Map<string, TranslationLoader>()
      entries.set(tag, { coverage: 100, load: async () => {
        const { pseudoMessages } = await import("#pseudo-localization")
        return { default: pseudoMessages(sourceCatalogues.get(namespace) ?? source) }
      } })
      catalogues.set(namespace, entries)
    }
  }
  for (const tag of languageChain(language)) {
    const loader = catalogues.get(namespace)?.get(tag)
    if (!loader) continue
    let pending = loads.get(loader)
    if (!pending) {
      pending = loader.load().then(({ default: messages }) => {
        if (catalogues.get(namespace)?.get(tag) === loader) addMessages(namespace, tag, messages, true)
      }).catch(() => {
        // Keep the source text available and retry this catalogue on a later selection.
        loads.delete(loader)
      })
      loads.set(loader, pending)
    }
    tasks.push(pending)
  }
  return Promise.all(tasks)
}

/** The shell owns language changes. The latest choice wins if catalogues arrive out of order. */
export async function setUiLanguage(value: UiLanguage): Promise<void> {
  const tag = canonicalTag(value)
  const language = tag && availableTag(tag) ? tag : registry.source
  requestedLanguage = language
  const request = ++languageRequest
  if (language !== registry.source) {
    await Promise.all(Array.from(catalogues.keys(), namespace => loadNamespace(namespace, language)))
  }
  if (request !== languageRequest) return
  if (getUiLanguage() !== language) await runtime.changeLanguage(language)
  if (request === languageRequest && typeof document !== "undefined") document.documentElement.lang = language
}

/** The third argument supplies split catalogues. Existing remotes can still pass inline messages. */
export function registerMessages(
  namespace: string, catalogue: Catalogue, translations?: TranslationLoaders, catalogueId?: string,
): void {
  if (catalogueId) {
    const id = JSON.stringify([namespace, catalogueId])
    if (catalogueIds.has(id)) return
    catalogueIds.add(id)
  }
  const source = catalogue[registry.source]
  if (source) {
    const previous = sourceCatalogues.get(namespace)
    sourceCatalogues.set(namespace, translations ? { ...previous, ...source } : { ...source, ...previous })
    addMessages(namespace, registry.source, source, !!translations)
  }
  const loaders = catalogues.get(namespace) ?? new Map<string, TranslationLoader>()
  catalogues.set(namespace, loaders)
  for (const [tag, messages] of Object.entries(catalogue)) {
    if (tag === registry.source || !languages.has(tag)) continue
    const current = loaders.get(tag)
    if (!current) {
      const count = Object.keys(source ?? {}).length || 1
      if (languageChain(requestedLanguage).includes(tag)) addMessages(namespace, tag, messages, false)
      loaders.set(tag, {
        coverage: Math.min(100, Math.floor(100 * Object.keys(messages).length / count)),
        load: async () => ({ default: messages }),
      })
    } else {
      // Older remotes may still need keys that have since left a shared namespace.
      addMessages(namespace, tag, messages, false)
    }
  }
  for (const [tag, loader] of Object.entries(translations ?? {})) {
    if (languages.has(tag)) loaders.set(tag, loader)
  }
  if (requestedLanguage === registry.pseudo.tag) loaders.delete(registry.pseudo.tag)
  if (requestedLanguage !== registry.source) void loadNamespace(namespace, requestedLanguage)
}

function messageLanguage(language: UiLanguage, namespace: string, key: string): string | undefined {
  return languageChain(language).find(tag => {
    const value = runtime.getResource(tag, namespace, key, { keySeparator: false })
    return typeof value === "string" && value.length > 0
  })
}

/** Also usable in callbacks and non-React helpers. ICU uses the grammar of the resolved text. */
export function translate(namespace: string, key: string, values?: MessageValues, fallback?: string): string {
  const lng = messageLanguage(getUiLanguage(), namespace, key)
  if (!lng) return fallback ?? registry.missing
  return runtime.t(key, { lng, ns: namespace, replace: values })
}

const reactOptions = { i18n: runtime }

/** Re-renders on language changes and when a plugin's catalogue finishes loading. */
export function useUiTranslation<Key extends string = string>(namespace: string) {
  const { t, i18n } = useTranslation(namespace, reactOptions)
  const language = i18n.language ?? registry.source
  const translateMessage = useCallback((key: Key, values?: MessageValues) => {
    const lng = messageLanguage(language, namespace, key)
    return lng ? t(key, { lng, replace: values }) : registry.missing
  }, [t, language, namespace])
  return { t: translateMessage, locale: localeFormatter(language), language }
}

// Building an Intl formatter is far dearer than using one, and transcripts format a date per message on every
// render. Formatters are immutable, so one per language and options is shared.
const MAX_CACHED_FORMATTERS = 256
function cachedFormatters<T>(build: (options: never) => T) {
  const byOptions = new Map<string, T>()
  return (options?: object): T => {
    const key = options === undefined ? "" : JSON.stringify(options)
    let formatter = byOptions.get(key)
    if (!formatter) {
      formatter = build(options as never)
      if (byOptions.size >= MAX_CACHED_FORMATTERS) byOptions.clear()
      byOptions.set(key, formatter)
    }
    return formatter
  }
}

function createLocaleFormatter(language: UiLanguage) {
  const dateTime = cachedFormatters((options?: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(language, options))
  const relative = cachedFormatters((options?: Intl.RelativeTimeFormatOptions) => new Intl.RelativeTimeFormat(language, options))
  const numbers = cachedFormatters((options?: Intl.NumberFormatOptions) => new Intl.NumberFormat(language, options))
  const lists = cachedFormatters((options?: Intl.ListFormatOptions) => new Intl.ListFormat(language, options))
  return {
    language,
    dateTimeFormat: (options?: Intl.DateTimeFormatOptions) => dateTime(options),
    date: (value: Date | number, options?: Intl.DateTimeFormatOptions) =>
      dateTime(options ?? { dateStyle: "medium" }).format(value),
    time: (value: Date | number, options?: Intl.DateTimeFormatOptions) =>
      dateTime(options ?? { timeStyle: "short" }).format(value),
    relativeTime: (value: number, unit: Intl.RelativeTimeFormatUnit, options?: Intl.RelativeTimeFormatOptions) =>
      relative(options).format(value, unit),
    relativeFrom: (value: Date | number, now = Date.now()) => {
      const minutes = Math.floor((now - Number(value)) / 60_000)
      if (!Number.isFinite(minutes)) return ""
      if (minutes < 1) return relative({ numeric: "auto" }).format(0, "second")
      const format = relative({ style: "short" })
      if (minutes < 60) return format.format(-minutes, "minute")
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return format.format(-hours, "hour")
      return format.format(-Math.floor(hours / 24), "day")
    },
    number: (value: number | bigint, options?: Intl.NumberFormatOptions) =>
      numbers(options).format(value),
    list: (values: Iterable<string>, options?: Intl.ListFormatOptions) =>
      lists(options).format(values),
  }
}

const localeFormats = new Map<string, LocaleFormatter>()

export type LocaleFormatter = ReturnType<typeof createLocaleFormatter>

function localeFormatter(language: string): LocaleFormatter {
  let formatter = localeFormats.get(language)
  if (!formatter) {
    formatter = createLocaleFormatter(language)
    localeFormats.set(language, formatter)
  }
  return formatter
}

export function getLocaleFormatter(): LocaleFormatter {
  return localeFormatter(getUiLanguage())
}
