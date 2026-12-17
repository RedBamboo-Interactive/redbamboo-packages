import { registerMessages, translate, useUiTranslation, type MessageValues } from "@redbamboo/ui"
import { catalogue, translations, revision, type MessageKey } from "./locales/catalogue.js"

registerMessages("utility", catalogue, translations, revision)

export function useUiText() {
  return useUiTranslation<MessageKey>("utility")
}

export function translateUi(key: MessageKey, values?: MessageValues) {
  return translate("utility", key, values)
}
