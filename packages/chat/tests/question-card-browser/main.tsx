import React from "react"
import { createRoot } from "react-dom/client"
import { applyAppearanceTheme } from "@redbamboo/ui"
import { MediaLightbox } from "../../src/components/streaming-text"
import { ChatMessage } from "../../src/components/chat-message"
import { ChatPanel } from "../../src/components/chat-panel"
import type { MessageBlock, MessagePart, PendingQuestion, QuestionAnswerPayload, StructuredQuestion, TranscriptPayloadLoader } from "../../src/types"
import "./fixture.css"

const query = new URLSearchParams(location.search)
const root = document.documentElement
root.classList.toggle("dark", query.get("theme") !== "light")
if (query.get("contrast")) root.dataset.contrast = query.get("contrast")!
if (query.get("cozy")) applyAppearanceTheme(root, "cozy")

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
  long: [{ question: "Which of these many options?", header: "Long", multiSelect: false,
    options: Array.from({ length: 40 }, (_, i) => ({ label: `Option ${i + 1}`, description: "A fairly long description so each row takes real room in the dialog." })) }],
  unsafe: [{ question: "Which one?", header: "Pick", multiSelect: false, options: [
    { label: "Fine", preview: `![Fine](${IMG(1)})` }, { label: "Bad", preview: "![Bad](javascript:alert(1))" }] }],
}
const name = query.get("case") ?? "single"
const questions = CASES[name] ?? null
const questionText = questions?.[0]?.question ?? "What should I call the new discussion?"
const inferred = query.get("inferred") === "1"

const toolInput = JSON.stringify(questions ? { questions } : { question: questionText })
// Settled: the answer is in the paired tool result, inline (live) or as a lazy payload (history), and nothing is pending.
const settled = query.get("settled")
const ANSWERS: Record<string, string> = { images: "Cobalt", multi: "Unit, Release gate, Lint", single: "PostgreSQL" }
const answerText = `User has answered your questions: "${questionText}"="${ANSWERS[name] ?? ""}". You can now continue with these answers in mind.`
const answerBytes = new TextEncoder().encode(answerText)
const payloadReads: number[] = []
const loadTranscriptPayload: TranscriptPayloadLoader = async (ref) => {
  payloadReads.push(ref.recordId)
  return { bytes: answerBytes, start: 0, end: answerBytes.length, total: answerBytes.length }
}
const resultPart: MessagePart | null = !settled ? null : settled === "payload"
  ? { type: "tool_result", toolUseId: "toolu_q1", content: "", payloadRef: { recordId: 7, kind: "tool-output", length: answerBytes.length, contentType: "text/plain; charset=utf-8", encoding: "utf-8", sha256: "x", available: true } }
  : { type: "tool_result", toolUseId: "toolu_q1", content: answerText }
const block = {
  id: "6f1c2a9e-2222-4c4c-9d9d-123456789abc", role: "assistant", timestamp: "2026-12-08T09:00:00Z",
  parts: [
    { type: "text", content: "One thing before I go on." },
    { type: "tool_use", toolName: "AskUserQuestion", toolUseId: "toolu_q1", toolInput, isPartial: !settled },
    ...(resultPart ? [resultPart] : []),
  ],
} as unknown as MessageBlock
const pending: PendingQuestion = { question: questionText, questions: questions ?? undefined, requestId: inferred ? null : "req-1" }
const answers: { answer: string; payload?: QuestionAnswerPayload }[] = []
Object.assign(window, { __answers: answers, __payloadReads: payloadReads })

const onAnswer = (answer: string, payload?: QuestionAnswerPayload) => { answers.push({ answer, payload }) }
// Standalone: a native question (Codex) with no assistant row to anchor to, drawn by ChatPanel above the status line.
const userOnly = [{ id: "u1", role: "user", timestamp: "2026-12-08T09:00:00Z", parts: [{ type: "text", content: "Pick one for me." }] }] as MessageBlock[]

createRoot(document.getElementById("root")!).render(query.get("standalone") === "1"
  ? <div data-fixture="panel" style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
      <ChatPanel messages={userOnly} isStreaming sessionId="question-standalone" persistQueue={false}
        pendingQuestion={pending} onAnswerQuestion={onAnswer} />
    </div>
  : <div data-fixture="panel" className="mx-auto max-w-3xl p-6">
      <ChatMessage block={block} animateEntrance={false} senderName="Nova" pendingQuestion={settled ? null : pending} onAnswerQuestion={onAnswer}
        loadTranscriptPayload={loadTranscriptPayload} />
      <MediaLightbox />
    </div>,
)
