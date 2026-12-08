import React, { useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import { ChatMessage } from "../../src/components/chat-message"
import { MediaLightbox } from "../../src/components/streaming-text"
import type { MessageBlock } from "../../src/types"
import "./fixture.css"

const query = new URLSearchParams(location.search)
document.documentElement.classList.toggle("dark", query.get("theme") !== "light")

const IMG = (n: number) => `/img/${n}.svg`
export const GALLERY = `Four takes on the moss knight:

![Painterly knight](${IMG(1)})

![Pixel knight](${IMG(2)})

![Storybook knight](${IMG(3)})
![Chunky pixel knight](${IMG(4)})

And the level it lives in:

![The hollow](${IMG(5)})`

function Fixture() {
  const [content, setContent] = useState(query.get("stream") ? "" : GALLERY)
  const [streaming, setStreaming] = useState(!!query.get("stream"))
  useEffect(() => { Object.assign(window, { __set: (text: string, live: boolean) => { setContent(text); setStreaming(live) }, __full: GALLERY }) }, [])
  const block = { id: "6f1c2a9e-3333-4c4c-9d9d-123456789abc", role: "assistant", timestamp: "2026-12-08T10:00:00Z", parts: [{ type: "text", content }] } as unknown as MessageBlock
  return (
    <div data-fixture="panel" className="mx-auto max-w-3xl p-6">
      <ChatMessage block={block} animateEntrance={false} senderName="Nova" isStreaming={streaming} isLastAssistantBlock />
      <MediaLightbox />
    </div>
  )
}

createRoot(document.getElementById("root")!).render(<Fixture />)
