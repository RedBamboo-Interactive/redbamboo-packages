import { registerMessages, translate, useUiTranslation, type MessageValues } from "@redbamboo/ui"
import { catalogue, translations, revision, type MessageKey } from "./locales/catalogue.js"

registerMessages("chat", catalogue, translations, revision)

export function useUiText() {
  return useUiTranslation<MessageKey>("chat")
}

export function translateUi(key: MessageKey, values?: MessageValues) {
  return translate("chat", key, values)
}
