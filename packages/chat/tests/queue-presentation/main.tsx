import React, { useMemo, useState } from "react"
import { createRoot } from "react-dom/client"
import { StreamingText } from "../../src/components/streaming-text"
import { dispatchGlobalPushToTalk } from "../../src/lib/global-push-to-talk"
import { ChatPanel } from "../../src/components/chat-panel"
import { rebuildBlocks } from "../../src/lib/rebuild-blocks"
import { getRemoteMessageQueueStore } from "../../src/lib/remote-message-queue-store"
import type { ChatQueueSnapshot, ChatQueueTransport, MessageBlock, SendOptions, ChatQueuedItem, SpeechBackend } from "../../src/types"

const stamp = "2026-09-12T22:00:00Z"
const test = {
  opened: [] as { filePath: string; line?: number; column?: number }[],
  submissions: [] as { text: string; options: SendOptions; resolve: (value: unknown) => void }[],
  requests: [] as ((snapshot: ChatQueueSnapshot) => void)[],
  listeners: new Set<() => void>(),
  snapshot(state: "pending" | "delivering" | "delivered"): ChatQueueSnapshot {
    return { items: this.submissions.map((s, i) => ({
      id: `server-${i}`, clientId: s.options.idempotencyKey, sessionId: "queue-test", sequence: i + 1,
      state, delivery: "after-current", displayContent: s.text, messageUid: s.options.messageUid!,
      deliveredMessageUid: state === "delivered" ? this.submissions[0].options.messageUid : undefined,
      createdAt: stamp, updatedAt: stamp, attemptCount: 1,
    })), queue: { depth: state === "delivered" ? 0 : this.submissions.length, state } }
  },
  read: () => getRemoteMessageQueueStore("queue-test").getSnapshot().queue,
  recordings: [] as { bytes: number; signal?: AbortSignal; resolve: (text: string) => void }[],
  stopCount: 0,
  settleTurn: () => {},
  switchSession: () => {},
  globalPress: (pressed: boolean) => dispatchGlobalPushToTalk(document, { key: "F8", pressed }),
  canonical: (_count?: number) => {},
  remount: () => {},
}
;(window as unknown as { queueTest: typeof test }).queueTest = test

const speechBackend: SpeechBackend = {
  transcribe: (audio, signal) => new Promise(resolve => test.recordings.push({ bytes: audio.size, signal, resolve })),
  speak: async () => new ArrayBuffer(0),
}

function App() {
  const [messages, setMessages] = useState<MessageBlock[]>([])
  const [mount, setMount] = useState(0)
  const query = new URLSearchParams(location.search)
  const voice = query.has("voice")
  const [isStreaming, setIsStreaming] = useState(voice)
  const [sessionId, setSessionId] = useState("queue-test")
  const rich = query.has("rich")
  test.settleTurn = () => setIsStreaming(false)
  test.switchSession = () => setSessionId("other-session")
  const transport = useMemo<ChatQueueTransport>(() => ({
    list: () => new Promise(resolve => test.requests.push(resolve)),
    cancel: async () => { throw new Error("unused") },
    retry: async () => { throw new Error("unused") }, sendNow: async () => {},
    subscribe: listener => { test.listeners.add(listener); return () => { test.listeners.delete(listener) } },
  }), [])
  const send = (text: string, options?: SendOptions) => new Promise(resolve => {
    test.submissions.push({ text, options: options!, resolve })
    setIsStreaming(true)
  })
  test.canonical = (count = test.submissions.length) => setMessages(rebuildBlocks([{
    id: 1, role: "user", eventType: "text", timestamp: stamp, epoch: "epoch", sequence: 1,
    messageUid: test.submissions[0].options.messageUid,
    content: test.submissions.slice(0, count).map(s => s.text).join("\n\n"),
    attachmentsJson: JSON.stringify({ inputMessageUids: test.submissions.slice(0, count).map(s => s.options.messageUid),
      ...(rich ? { attachments: [{ id: "file", name: "notes.txt", kind: "file", mediaType: "text/plain", size: 5,
        downloadUrl: "data:text/plain,notes" }] } : {}) }),
  }]))
  test.remount = () => setMount(value => value + 1)
  return <div style={{ width: "100%", height: 700 }}><ChatPanel key={mount} messages={messages}
    isStreaming={isStreaming} onSend={(text, _images, options) => send(text, options)}
    onSendInput={(parts, _attachments, options) => send(parts.filter(part => part.type === "text").map(part => part.text).join("\n"), options)}
    prepareOutgoingMessage={rich ? message => ({ ...message,
      content: `<nova-context input="typed">captured</nova-context>${message.content}`,
      attachments: [{ id: "file", name: "notes.txt", kind: "file", mediaType: "text/plain", size: 5, downloadUrl: "data:text/plain,notes" }],
    }) : undefined}
    speechBackend={voice ? speechBackend : undefined}
    supportsSteering={voice && !query.has("unsupported")}
    pushToTalkKey="F8" globalPushToTalk={voice}
    onInterrupt={() => { test.stopCount++ }} sessionId={sessionId} queueTransport={transport} persistQueue={false}/></div>
}
function LinkProbe() {
  return <StreamingText content={'[Audit](</L:/Workspaces/Nova/memory/projects/Double Message Audit 2026-09-13.md>)\n\n[Source](/T:/Projects/file.cs:12:4)\n\n[Journal](/apps/nova/journal/memory/note.md)'}
    resolveFileLink={(filePath, location) => () => { test.opened.push({ filePath, ...location }) }} />
}
const eventTest = {
  actions: [] as string[],
  state: "pending" as ChatQueuedItem["state"],
  change: (_state: ChatQueuedItem["state"]) => {},
  remount: () => {},
}
;(window as unknown as { eventQueueTest: typeof eventTest }).eventQueueTest = eventTest

function EventApp() {
  const [mount, setMount] = useState(0)
  const listeners = useMemo(() => new Set<() => void>(), [])
  const items = (): ChatQueuedItem[] => ["first", "second"].map((id, i) => ({
    id, sessionId: "event-test", sequence: i + 1, state: eventTest.state,
    delivery: "after-current", displayContent: '<nova-event source="coordination">Same looking event</nova-event>',
    messageUid: id, deliveredMessageUid: eventTest.state === "delivered" ? id : undefined,
    createdAt: stamp, updatedAt: stamp, attemptCount: 1,
    error: eventTest.state === "failed" ? { code: "test-failure", message: "Delivery failed; retry available" } : undefined,
  }))
  eventTest.change = state => { eventTest.state = state; listeners.forEach(listener => listener()) }
  eventTest.remount = () => setMount(v => v + 1)
  const transport = useMemo<ChatQueueTransport>(() => ({
    list: async () => ({ items: items(), queue: { depth: 2, state: "ready" } }),
    cancel: async id => { eventTest.actions.push("cancel:" + id); eventTest.change("cancelled"); return items().find(item => item.id === id)! },
    retry: async id => { eventTest.actions.push("retry:" + id); eventTest.change("pending"); return items().find(item => item.id === id)! },
    sendNow: async () => { eventTest.actions.push("send-now") },
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener) } },
  }), [])
  const messages: MessageBlock[] = [{ id: "activity", role: "assistant", timestamp: stamp, parts: [
    { type: "tool_use", toolName: "Read", content: "Keep this tool" },
    ...["first", "second"].map(messageUid => ({ type: "tool_use" as const, toolName: "event:coordination",
      messageUid, content: "Same looking event", toolInput: JSON.stringify({ event: "Same looking event", timestamp: stamp }) })),
  ] }]
  return <ChatPanel key={mount} messages={messages} isStreaming sessionId="event-test" queueTransport={transport} persistQueue={false} />
}

type WaitState = {
  states: Record<string, ChatQueuedItem["state"] | undefined>
  blockedReason: string
  streaming: boolean
  placed: boolean
}

const waitTest: WaitState & { actions: string[]; apply: (change: Partial<WaitState>) => void; remount: () => void } = {
  actions: [] as string[],
  states: {},
  blockedReason: "active_turn",
  streaming: true,
  placed: false,
  apply: (_change: Partial<WaitState>) => {},
  remount: () => {},
}
;(window as unknown as { waitTest: typeof waitTest }).waitTest = waitTest

/** A running turn with Agent notes, a machine event and a person's queued input. */
function WaitApp() {
  const [, render] = useState(0)
  const [mount, setMount] = useState(0)
  const listeners = useMemo(() => new Set<() => void>(), [])
  const query = new URLSearchParams(location.search)
  const compact = query.has("compact")
  const noSteerCall = query.has("nosteercall")
  const items = (): ChatQueuedItem[] => Object.entries(waitTest.states).flatMap(([uid, state], index) => state ? [{
    id: "q-" + uid, sessionId: "wait-test", sequence: index + 1, state,
    delivery: "after-current" as const,
    displayContent: uid === "person" ? "A person's follow-up"
      : uid === "stamped" ? '<nova-event source="weather" from-agent="Nova">raw frame</nova-event>'
      : '<nova-event source="x">raw frame</nova-event>',
    messageUid: uid,
    deliveredMessageUid: state === "delivered" ? uid : undefined,
    createdAt: stamp, updatedAt: stamp, completedAt: state === "delivered" ? stamp : undefined, attemptCount: 0,
    ...(state === "failed" ? { error: { code: "provider_rejected", message: "Provider rejected the note", retryable: false } } : {}),
  }] : [])
  waitTest.apply = change => {
    Object.assign(waitTest, change)
    render(value => value + 1)
    listeners.forEach(listener => listener())
  }
  waitTest.remount = () => setMount(value => value + 1)
  const transport = useMemo<ChatQueueTransport>(() => ({
    list: async () => ({
      items: items(),
      queue: { depth: items().length, state: "waiting_for_session", blockedReason: waitTest.blockedReason },
    }),
    cancel: async id => {
      waitTest.actions.push("cancel:" + id)
      const item = items().find(item => item.id === id)!
      waitTest.apply({ states: { ...waitTest.states, [item.messageUid]: "cancelled" } })
      return { ...item, state: "cancelled" }
    },
    retry: async id => { waitTest.actions.push("retry:" + id); return items()[0]! },
    sendNow: async () => { waitTest.actions.push("send-now") },
    ...(noSteerCall ? {} : { steer: async (id: string) => { waitTest.actions.push("steer:" + id) } }),
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener) } },
  }), [])
  const part = (uid: string) => ({
    type: "tool_use" as const,
    toolName: uid === "note" ? "event:agent-note"
      : uid === "spark" || uid === "orchestration" ? "event:" + uid
      : compact && uid === "dot" ? "event:delegate" : "event:weather",
    messageUid: uid, content: uid, inputPlaced: waitTest.placed || undefined,
    toolInput: JSON.stringify({
      event: uid, label: uid, timestamp: stamp,
      ...(uid === "stamped" ? { inlineLabel: true } : {}),
      ...(compact && uid === "dot" ? { data: { title: "Worker", outcome: "completed" } } : {}),
    }),
  })
  const before: MessageBlock = { id: "turn", role: "assistant", timestamp: "2026-09-12T22:00:00Z", parts: [{ type: "text", content: "Text before" }], metadata: { messageUid: "turn" } }
  const after: MessageBlock = { id: "turn:segment:1", role: "assistant", timestamp: "2026-09-12T22:02:00Z", parts: [{ type: "text", content: "Text after" }], metadata: { messageUid: "turn" } }
  const eventUids = ["note", "dot", ...Object.keys(waitTest.states).filter(uid => uid === "orchestration" || uid === "spark" || uid === "stamped")]
  const events: MessageBlock[] = eventUids.map(uid => ({
    id: "event-" + uid, role: "assistant", timestamp: "2026-09-12T22:01:00Z", parts: [part(uid)],
  }))
  return <div style={{ width: "100%", height: 700 }}><ChatPanel key={mount} messages={[before, ...events, after]} isStreaming={waitTest.streaming}
    supportsSteering sessionId="wait-test" queueTransport={transport} persistQueue={false} queuedEventsWait
    friezeDensity={query.has("minimal") ? "minimal" : undefined}
    isFriezeMarkerVisible={query.has("minimal") ? () => false : undefined}
    resolveAgentNote={event => event.key === "agent-note" ? { lead: "Note from Nova in", discussion: "Another thread", avatarUrl: null } : undefined}
    eventRows={compact ? undefined : { isRow: candidate => candidate.toolName === "event:agent-note",
      render: (candidate, { queueStatus, waiting }) => <div data-slot="test-note-row" data-has-status={!!queueStatus} data-waiting={!!waiting}>Nova, from elsewhere: {candidate.content}</div> }} />
  </div>
}

const outboxTest = {
  submissions: [] as { text: string; options: SendOptions }[],
  remount: () => {},
  /** 582f3a8e: the server took the message and the answer never reached the page. */
  loseAnswer: false,
  /** The queue read fails too: the phone is still offline. */
  offline: false,
  /** The queue read answers with a server error. */
  readFails: false,
  /** The server refuses the send. */
  refuse: false,
  taken: [] as ChatQueuedItem[],
  changed: () => {},
}
;(window as unknown as { outboxTest: typeof outboxTest }).outboxTest = outboxTest

/** 1df298f5: a refused first message left only in the browser outbox, then the page reloads. */
function OutboxApp() {
  const [mount, setMount] = useState(0)
  outboxTest.remount = () => setMount(value => value + 1)
  const transport = useMemo<ChatQueueTransport>(() => ({
    list: async () => {
      if (outboxTest.offline) throw new TypeError("Failed to fetch")
      if (outboxTest.readFails) throw Object.assign(new Error("Queue unavailable"), { status: 503 })
      return { items: outboxTest.taken, queue: { depth: 0, state: "empty" } }
    },
    cancel: async () => { throw new Error("unused") },
    retry: async () => { throw new Error("unused") }, sendNow: async () => {},
    subscribe: listener => { outboxTest.changed = listener; return () => {} },
  }), [])
  const send = async (text: string, options?: SendOptions) => {
    outboxTest.submissions.push({ text, options: options! })
    if (outboxTest.refuse) throw Object.assign(new Error("RedCompute did not answer"), { status: 502 })
    if (outboxTest.loseAnswer) {
      const now = new Date().toISOString()
      outboxTest.taken = [{ id: "q_server", clientId: options!.idempotencyKey, sessionId: "outbox-test", sequence: 1,
        state: "delivered", delivery: "after-current", displayContent: text, messageUid: options!.messageUid!,
        deliveredMessageUid: options!.messageUid, createdAt: now, updatedAt: now, completedAt: now } as ChatQueuedItem]
      throw new TypeError("Failed to fetch")
    }
    return { disposition: "delivered", messageUid: options?.messageUid }
  }
  return <div style={{ width: "100%", height: 700 }}><ChatPanel key={mount} messages={[]} isStreaming={false}
    onSend={(text, _images, options) => send(text, options)}
    onSendInput={(parts, _attachments, options) => send(parts.filter(part => part.type === "text").map(part => part.text).join(" "), options)}
    header={<div data-slot="outbox-header">Nova-like header</div>}
    onInterrupt={() => {}} sessionId="outbox-test" queueTransport={transport} /></div>
}

createRoot(document.getElementById("root")!).render(new URLSearchParams(location.search).has("outbox") ? <OutboxApp /> : new URLSearchParams(location.search).has("wait") ? <WaitApp /> : new URLSearchParams(location.search).has("events") ? <EventApp /> :new URLSearchParams(location.search).has("links") ? <LinkProbe /> : <App />)
