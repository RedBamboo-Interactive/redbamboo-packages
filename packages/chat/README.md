# @redbamboo/chat

Streaming chat UI with adapter-based backend. Used by CodeRed, Nova (RedMatter CMS), and RedCompute.

## Installation

```bash
pnpm add @redbamboo/chat @redbamboo/ui
```

## Usage

Implement the `ChatBackend` adapter for your app's API:

```typescript
import type { ChatBackend, ChatEvent, ChatMessage } from '@redbamboo/chat'

const myBackend: ChatBackend = {
  async sendMessage(text: string) {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    })
    const { session_id } = await res.json()
    return { sessionId: session_id }
  },

  subscribe(sessionId: string, onEvent: (e: ChatEvent) => void) {
    const es = new EventSource(`/api/sessions/${sessionId}/stream`)
    es.onmessage = (e) => onEvent(JSON.parse(e.data))
    return () => es.close()
  },

  async getHistory(limit = 50) {
    const res = await fetch(`/api/chat?limit=${limit}`)
    const { messages } = await res.json()
    return messages
  },

  async reset() {
    await fetch('/api/chat/reset', { method: 'POST' })
  },
}
```

Then render the chat panel:

```tsx
import { ChatPanel } from '@redbamboo/chat'

function App() {
  return <ChatPanel backend={myBackend} placeholder="Ask anything..." />
}
```

## Provider authentication recovery

Mount `ProviderAuthenticationRecovery` near the current chat header or turn failure.
Pass the latest terminal `lastTurn` from the authorized session snapshot with the
provider slug and node scope attributed to that session. Pass `null` while resolving
the session or when a newer turn is active. Keep the row mounted so the status
region can announce updates.

```tsx
import { ProviderAuthenticationRecovery } from '@redbamboo/chat'

<ProviderAuthenticationRecovery
  lastTurn={currentTerminalTurn}
  providerSlug={sessionProviderSlug}
  nodeScope={sessionNodeScope}
  setupActions={availableSetupActions}
/>
```

Supply only Setup intents available to the current user for the attributed provider
and node. The link requires explicit local scope and the `codex-default` slug.
Omitted availability produces manual guidance. Omitted or unknown authentication
actions produce no visible row. `projectProviderAuthenticationRecovery` exposes
the same presentation as typed data.

## On-demand tool activity

`ChatPanel` and `PartModal` accept `loadToolField`, `getToolFieldDownloadUrl`,
and `toolDetailScopeKey`. Set the scope key from the active discussion, session,
and transcript epoch. Change it when any of those values changes.

```tsx
<ChatPanel
  toolDetailScopeKey={JSON.stringify([discussionId, sessionId, epoch])}
  loadToolField={(ref, range, signal) => fetchToolField(fieldUrl(ref), ref, range, signal)}
  getToolFieldDownloadUrl={ref => fieldDownloadUrl(ref)}
/>
```

Use the authorized field URL for the current view. `fetchToolField` requires a
single matching HTTP 206 response of at most 32 KiB. The range's `end` is
exclusive. The loader returns `{ bytes, start, end, total }`. The download URL
serves the full field as a browser attachment.

Use `toolInputRef` and `toolResultRef` for recorded arguments and results,
respectively. Both carry `recordId`, `field`, `state`, and an optional byte
`length`. `toolActivity` can carry an effective name, category, target path and
line, outcome, job ID, and skill name. Keep the original tool name and call IDs.
Preserve existing media `payloadRef` fields and AskUserQuestion control data,
including the settled answer's inline result or legacy payload reference.

## Architecture

```
Your App
  └── ChatPanel (from @redbamboo/chat)
        ├── MessageList — renders chat history + live stream
        ├── Composer — input + send button
        ├── MarkdownRenderer — renders assistant markdown
        ├── ThinkingBlock — collapsible thinking display
        └── ToolCallBlock — tool use/result display

Your App provides: ChatBackend adapter
Package provides: all UI + streaming logic
```

## Types

- `ChatBackend` — adapter interface your app implements
- `ChatMessage` — persisted message (id, role, content, timestamp)
- `ChatEvent` — streaming event (type, content, thinking, tool_calls_json)
- `ChatPanelProps` — top-level component props

## License

MIT
