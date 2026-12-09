import React from "react"
import { createRoot } from "react-dom/client"
import { ContextMenuHost, UiEnvironmentProvider, configureContextMenu } from "@redbamboo/ui"
import { ChatMessage } from "../../src/components/chat-message"
import { MediaLightbox } from "../../src/components/streaming-text"
import type { MessageBlock } from "../../src/types"
import "./fixture.css"

const query = new URLSearchParams(location.search)
document.documentElement.classList.toggle("dark", query.get("theme") !== "light")

// Two galleries separated by text, then a lone image: the viewer moves through one gallery at a time.
const IMG = (n: number) => `/img/${n}.svg`
const CONTENT = `Four takes on the knight:

![Painterly](${IMG(1)})
![Pixel](${IMG(2)})
![Storybook](${IMG(3)})
![Chunky](${IMG(4)})

And the two levels:

![The grove](${IMG(5)})
![The hollow](${IMG(6)})

The one I keep:

![Keeper](${IMG(7)})`

const block = { id: "6f1c2a9e-7777-4c4c-9d9d-123456789abc", role: "assistant", timestamp: "2026-12-08T10:00:00Z", parts: [{ type: "text", content: CONTENT }] } as unknown as MessageBlock
const shellPortal = document.body.appendChild(document.createElement("div"))
const pluginPortal = document.body.appendChild(document.createElement("div"))
shellPortal.style.display = "contents"
pluginPortal.style.display = "contents"
if (query.has("context-menu")) configureContextMenu({ enabled: true })

createRoot(document.getElementById("root")!).render(
  <UiEnvironmentProvider document={document} portalContainer={shellPortal}>
    <ContextMenuHost />
    <UiEnvironmentProvider document={document} portalContainer={pluginPortal}>
      <div data-fixture="panel" className="mx-auto max-w-3xl p-6">
        <ChatMessage block={block} animateEntrance={false} senderName="Nova" isLastAssistantBlock />
        <MediaLightbox />
      </div>
    </UiEnvironmentProvider>
  </UiEnvironmentProvider>,
)
