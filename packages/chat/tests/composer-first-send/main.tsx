import React from "react"
import { createRoot } from "react-dom/client"
import { ChatPanel } from "../../src/components/chat-panel"
import type { AttachmentTransport, ChatQueueTransport, MessageBlock } from "../../src/types"
import "./fixture.css"

// An empty chat, ?header=1 with a header of its own and without one as in a pinned pane. Its first message moves
// the panel from its empty view to the conversation.
const header = new URLSearchParams(location.search).get("header") === "1"
const queueTransport: ChatQueueTransport = {
  list: async () => ({ items: [], paused: false }) as never,
  cancel: async () => { throw new Error("unused") },
  retry: async () => { throw new Error("unused") },
  sendNow: async () => {},
}
const attachmentTransport: AttachmentTransport = {
  upload: async file => ({ id: "att_1", kind: "file", name: file.name, mediaType: file.type, size: file.size, downloadUrl: "/att_1" }),
  delete: async () => {},
}

const sent: string[] = []
Object.assign(window, { sent })

function Fixture() {
  const [messages, setMessages] = React.useState<MessageBlock[]>([])
  const [shown, setShown] = React.useState(true)
  Object.assign(window, { show: setShown })
  const receive = async (content: string) => {
    sent.push(content)
    await new Promise(resolve => setTimeout(resolve, 100))
    setMessages(now => [...now, { id: "user-" + now.length, role: "user", timestamp: new Date().toISOString(), parts: [{ type: "text", content }] }])
  }
  if (!shown) return null
  return <ChatPanel
    messages={messages} isStreaming={false} sessionId="discussion-1" draftStorageKey="fixture-drafts"
    header={header ? <div>Header</div> : undefined}
    onSend={content => receive(content)} onSendInput={input => receive(input.map(part => part.type === "text" ? part.text : "[file]").join(" "))}
    onInterrupt={() => {}} queueTransport={queueTransport} attachmentTransport={attachmentTransport} enableFileAttachments
  />
}

createRoot(document.getElementById("root")!).render(<div className="flex h-screen flex-col"><Fixture /></div>)
