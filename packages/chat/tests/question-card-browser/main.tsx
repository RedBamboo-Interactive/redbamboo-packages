import React from "react"
import { createRoot } from "react-dom/client"
import { ChatMessage } from "../../src/components/chat-message"
import { ChatPanel } from "../../src/components/chat-panel"
import type { MessageBlock, PendingQuestion, QuestionAnswerPayload, StructuredQuestion } from "../../src/types"
import "./fixture.css"

const query = new URLSearchParams(location.search)
const root = document.documentElement
root.classList.toggle("dark", query.get("theme") !== "light")
if (query.get("contrast")) root.dataset.contrast = query.get("contrast")!
if (query.get("cozy")) root.dataset.cozy = ""

const IMG = (n: number) => `/img/${n}.svg`
const CASES: Record<string, StructuredQuestion[] | null> = {
  single: [{ question: "Which database should the cache use?", header: "Cache", multiSelect: false, options: [
    { label: "Redis", description: "Fast, separate service" }, { label: "PostgreSQL", description: "One less moving part" }] }],
  multi: [{ question: "Which checks should run?", header: "Checks", multiSelect: true, options: [
    { label: "Unit" }, { label: "Browser" }, { label: "Release gate" }] }],
  free: null,
  images: [{ question: "Which look for tomorrow?", header: "Look", multiSelect: false, options: [
    { label: "Plum", preview: `![Plum](${IMG(1)})` }, { label: "Cobalt", preview: `![Cobalt](${IMG(2)})` },
    { label: "Graphite", preview: `![Graphite](${IMG(3)})` }] }],
  preview: [{ question: "Which layout?", header: "Layout", multiSelect: false, options: [
    { label: "Sidebar", description: "Navigation on the left", preview: "+------+-----------+\n| nav  |  content  |\n+------+-----------+" },
    { label: "Tabs", description: "Navigation on top", preview: "+------------------+\n| tab | tab | tab |\n+------------------+\n|     content      |" }] }],
  unsafe: [{ question: "Which one?", header: "Pick", multiSelect: false, options: [
    { label: "Fine", preview: `![Fine](${IMG(1)})` }, { label: "Bad", preview: "![Bad](javascript:alert(1))" }] }],
}
const name = query.get("case") ?? "single"
const questions = CASES[name] ?? null
const questionText = questions?.[0]?.question ?? "What should I call the new discussion?"
const inferred = query.get("inferred") === "1"

const toolInput = JSON.stringify(questions ? { questions } : { question: questionText })
const block = {
  id: "6f1c2a9e-2222-4c4c-9d9d-123456789abc", role: "assistant", timestamp: "2026-12-08T09:00:00Z",
  parts: [
    { type: "text", content: "One thing before I go on." },
    { type: "tool_use", toolName: "AskUserQuestion", toolUseId: "toolu_q1", toolInput, isPartial: true },
  ],
} as unknown as MessageBlock
const pending: PendingQuestion = { question: questionText, questions: questions ?? undefined, requestId: inferred ? null : "req-1" }
const answers: { answer: string; payload?: QuestionAnswerPayload }[] = []
Object.assign(window, { __answers: answers })

const onAnswer = (answer: string, payload?: QuestionAnswerPayload) => { answers.push({ answer, payload }) }
// Standalone: a native question (Codex) with no assistant row to anchor to, drawn by ChatPanel above the status line.
const userOnly = [{ id: "u1", role: "user", timestamp: "2026-12-08T09:00:00Z", parts: [{ type: "text", content: "Pick one for me." }] }] as MessageBlock[]

createRoot(document.getElementById("root")!).render(query.get("standalone") === "1"
  ? <div data-fixture="panel" style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
      <ChatPanel messages={userOnly} isStreaming sessionId="question-standalone" persistQueue={false}
        pendingQuestion={pending} onAnswerQuestion={onAnswer} />
    </div>
  : <div data-fixture="panel" className="mx-auto max-w-3xl p-6">
      <ChatMessage block={block} animateEntrance={false} senderName="Nova" pendingQuestion={pending} onAnswerQuestion={onAnswer} />
    </div>,
)
