import { lazy, Suspense, type ComponentType } from "react"
import type { ChatBlockProps, ChatBlockRenderers } from "../components/host-blocks"
import { CARD_BLOCK_LANGUAGE } from "./language"

/*
 * The card runtime (OpenUI and the zod it needs, about 130 KB gzipped) loads on first use, so a chat that never
 * shows a card never downloads it. Every host bundles @redbamboo/chat; none should pay for cards up front.
 */
let loaded: ComponentType<ChatBlockProps> | null = null
const load = () => import("./card-block").then(module => {
  loaded = module.CardBlock
  return { default: module.CardBlock }
})
const LazyCardBlock = lazy(load)

/** Loads the card runtime ahead of time (tests, or a host that knows a card is coming). */
export function preloadCards(): Promise<void> {
  return load().then(() => undefined)
}

function CardPlaceholder() {
  return <div data-slot="leaf-card-loading" aria-busy="true" className="h-28 max-w-2xl animate-pulse rounded-xl bg-muted/40 ring-1 ring-foreground-a10" />
}

function CardBlockEntry(props: ChatBlockProps) {
  const Block = loaded
  if (Block) return <Block {...props} />
  return <Suspense fallback={<CardPlaceholder />}><LazyCardBlock {...props} /></Suspense>
}

/** Fenced blocks every chat surface renders, before any host registration (a host's own entry wins). */
export const BUILTIN_BLOCK_RENDERERS: ChatBlockRenderers = Object.freeze({ [CARD_BLOCK_LANGUAGE]: CardBlockEntry })
