// Light entry: safe for every host to import eagerly. The runtime (library, renderer, prompt) is reached through
// "@redbamboo/chat/cards/library" and "@redbamboo/chat/cards/prompt", or loads lazily when a card appears.
export { CARD_BLOCK_LANGUAGE } from "./language"
export { preloadCards } from "./builtin"
export { CardHostProvider, useCardHost } from "./host"
export type { CardHost, CardKey, CardSendEvent, CardStoredState } from "./host"
export { cardTitle, cardValues, formatCardValues, safeCardLink, safeCardMediaSrc } from "./card-values"
export type { CardValues } from "./card-values"
