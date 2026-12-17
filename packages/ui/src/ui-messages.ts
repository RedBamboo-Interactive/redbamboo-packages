import { registerMessages, useUiTranslation } from "./localization.js"
import { catalogue, translations, revision, type MessageKey } from "./locales/catalogue.js"

registerMessages("ui", catalogue, translations, revision)

export function useUiText() {
  return useUiTranslation<MessageKey>("ui")
}
