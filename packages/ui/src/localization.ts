import { useCallback } from "react"
import { createInstance } from "i18next"
import ICU from "i18next-icu"
import { useTranslation } from "react-i18next"

export const UI_LANGUAGES = ["en", "fr"] as const
export type UiLanguage = (typeof UI_LANGUAGES)[number]
export type MessageValues = Record<string, string | number | boolean | Date>
type Messages = Readonly<Record<string, string>>
type Catalogue = { en: Messages; fr?: Messages }

const runtime = createInstance()
void runtime.use(new ICU()).init({
  lng: "en",
  fallbackLng: "en",
  supportedLngs: [...UI_LANGUAGES],
  resources: {},
  ns: [],
  initAsync: false,
  showSupportNotice: false,
  keySeparator: false,
  nsSeparator: false,
  returnEmptyString: false,
  parseMissingKeyHandler: () => "Text unavailable",
  interpolation: { escapeValue: false },
  react: { useSuspense: false, bindI18nStore: "added" },
})

/** Use the first supported browser language, preserving list order. */
export function detectUiLanguage(languages: readonly string[]): UiLanguage {
  for (const tag of languages) {
    const base = tag.toLowerCase().split("-")[0]
    if (base === "en" || base === "fr") return base
  }
  return "en"
}

export function isUiLanguage(value: unknown): value is UiLanguage {
  return value === "en" || value === "fr"
}

export function getUiLanguage(): UiLanguage {
  return isUiLanguage(runtime.language) ? runtime.language : "en"
}

/** The shell owns language changes; plugin catalogues can register at any time. */
export function setUiLanguage(language: UiLanguage): Promise<void> {
  if (typeof document !== "undefined") document.documentElement.lang = language
  if (getUiLanguage() === language) return Promise.resolve()
  return runtime.changeLanguage(language).then(() => undefined)
}

export function registerMessages(namespace: string, catalogue: Catalogue): void {
  runtime.addResourceBundle("en", namespace, catalogue.en)
  if (catalogue.fr) runtime.addResourceBundle("fr", namespace, catalogue.fr)
}

function messageLanguage(language: UiLanguage, namespace: string, key: string): UiLanguage {
  // ICU must apply English grammar to an English fallback, even in French UI.
  return runtime.exists(key, { lng: language, ns: namespace, fallbackLng: false }) ? language : "en"
}

/** Also usable in callbacks and non-React helpers. */
export function translate(namespace: string, key: string, values?: MessageValues, fallback?: string): string {
  const lng = messageLanguage(getUiLanguage(), namespace, key)
  if (fallback !== undefined && !runtime.exists(key, { lng, ns: namespace })) return fallback
  return runtime.t(key, { lng, ns: namespace, replace: values })
}

const reactOptions = { i18n: runtime }

/** Re-renders on language changes and when a plugin registers its messages. */
export function useUiTranslation(namespace: string) {
  const { t, i18n } = useTranslation(namespace, reactOptions)
  const language = isUiLanguage(i18n.language) ? i18n.language : "en"
  const translateMessage = useCallback((key: string, values?: MessageValues) =>
    t(key, { lng: messageLanguage(language, namespace, key), replace: values }), [t, language, namespace])
  return { t: translateMessage, locale: localeFormats[language], language }
}

function createLocaleFormatter(language: UiLanguage) {
  return {
    language,
    dateTimeFormat: (options?: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(language, options),
    date: (value: Date | number, options?: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat(language, options ?? { dateStyle: "medium" }).format(value),
    time: (value: Date | number, options?: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat(language, options ?? { timeStyle: "short" }).format(value),
    relativeTime: (value: number, unit: Intl.RelativeTimeFormatUnit, options?: Intl.RelativeTimeFormatOptions) =>
      new Intl.RelativeTimeFormat(language, options).format(value, unit),
    relativeFrom: (value: Date | number, now = Date.now()) => {
      const minutes = Math.floor((now - Number(value)) / 60_000)
      if (!Number.isFinite(minutes)) return ""
      if (minutes < 1) return new Intl.RelativeTimeFormat(language, { numeric: "auto" }).format(0, "second")
      const format = new Intl.RelativeTimeFormat(language, { style: "short" })
      if (minutes < 60) return format.format(-minutes, "minute")
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return format.format(-hours, "hour")
      return format.format(-Math.floor(hours / 24), "day")
    },
    number: (value: number | bigint, options?: Intl.NumberFormatOptions) =>
      new Intl.NumberFormat(language, options).format(value),
    list: (values: Iterable<string>, options?: Intl.ListFormatOptions) =>
      new Intl.ListFormat(language, options).format(values),
  }
}

const localeFormats = { en: createLocaleFormatter("en"), fr: createLocaleFormatter("fr") }

export type LocaleFormatter = ReturnType<typeof createLocaleFormatter>

export function getLocaleFormatter(): LocaleFormatter {
  return localeFormats[getUiLanguage()]
}
