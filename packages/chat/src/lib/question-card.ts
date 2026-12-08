import type { MessagePart, PendingQuestion, StructuredQuestion, TranscriptPayloadLoader } from "../types"
import { parseStructuredQuestions } from "./process-stream-event.ts"
import type { ActivityTimelineRow } from "./activity-timeline.ts"

/** One assistant row owns the live control even when its source block is split. */
export function questionCardRowKey(rows: readonly ActivityTimelineRow[], assistantIndex: number): string | undefined {
  const candidates = rows.filter(row => row.kind !== "event-row" && row.sourceIndices.includes(assistantIndex))
  return (candidates.filter(row => row.block.parts.some(
    part => part.type === "tool_use" && part.toolName === "AskUserQuestion",
  )).at(-1) ?? candidates.at(-1))?.key
}

export interface QuestionCardContent {
  question: string
  questions: StructuredQuestion[] | null
}

/**
 * Resolve the content shown by a question card.
 *
 * A live `question` control event is authoritative and may arrive while the
 * matching AskUserQuestion tool-use part is still marked partial. Prefer its
 * payload so the card does not wait for a later tool result to become visible.
 * Without live control state (settled history, or the gap between
 * `question_resolved` and the tool result) the card falls back to the
 * transcript part. That part may still be marked partial: the stream keeps the
 * tail part partial until another part follows, and nothing follows a parked
 * question until its tool result. Tool-use input is never accumulated across
 * events, so a partial AskUserQuestion part already carries its full input.
 */
export function resolveQuestionCardContent(
  pendingQuestion: PendingQuestion | null | undefined,
  askQuestionPart: MessagePart | undefined,
): QuestionCardContent | null {
  if (pendingQuestion) {
    return {
      question: pendingQuestion.question || "The assistant is asking a question...",
      questions: pendingQuestion.questions ?? null,
    }
  }

  if (!askQuestionPart?.toolInput) return null

  try {
    const parsed = JSON.parse(askQuestionPart.toolInput)
    const questions = parseStructuredQuestions(parsed)
    if (questions) {
      return {
        question: questions[0].question || "The assistant is asking a question...",
        questions,
      }
    }
    if (typeof parsed.question === "string") {
      return { question: parsed.question, questions: null }
    }
  } catch {
    return { question: askQuestionPart.toolInput, questions: null }
  }

  return null
}

const SINGLE_MARKDOWN_IMAGE = /^\s*!\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"\n]*")?\s*\)\s*$/

/**
 * When every option of a question previews exactly one Markdown image, the question is a choice between images:
 * the sources, in option order. Null otherwise, including when any source is not an allowed media URL (http(s) or
 * a same-origin path), so one bad option never drops a single tile silently.
 */
export function questionImageOptions(question: StructuredQuestion, isAllowed: (src: string) => boolean): string[] | null {
  if (!question.options.length) return null
  const sources: string[] = []
  for (const option of question.options) {
    const src = option.preview ? SINGLE_MARKDOWN_IMAGE.exec(option.preview)?.[1] : undefined
    if (!src || !isAllowed(src)) return null
    sources.push(src)
  }
  return sources
}


/** What a settled question was answered with, per question: the picked options and any text written under Other. */
export interface SettledQuestionAnswer { picked: number[]; other?: string }

/**
 * Reads a provider's answer text back onto the structured options, so a reopened card shows what was chosen.
 * Claude's AskUserQuestion result reads `... "question"="answer", "question"="answer". ...`, with a multiple
 * choice as one comma-separated value. Display only: the answer itself was already delivered and correlated.
 */
export function settledQuestionAnswers(text: string, questions: readonly StructuredQuestion[]): Map<number, SettledQuestionAnswer> {
  const settled = new Map<number, SettledQuestionAnswer>()
  questions.forEach((question, index) => {
    const key = `"${question.question}"="`
    const at = text.indexOf(key)
    if (at < 0) return
    const rest = text.slice(at + key.length)
    // The value ends at the quote that closes it: before the next pair, the closing sentence or the end.
    const end = rest.search(/"(?=, "|\.\s|\.?\s*$)/)
    const value = (end < 0 ? rest : rest.slice(0, end)).trim()
    if (!value) return
    const labels = question.options.map(option => option.label)
    const exact = labels.indexOf(value)
    if (exact >= 0) { settled.set(index, { picked: [exact] }); return }
    if (!question.multiSelect) { settled.set(index, { picked: [], other: value }); return }
    // A multiple choice joins labels with ", ", and a label may itself hold a comma: take the longest run that is one.
    const parts = value.split(", ")
    const picked: number[] = []
    const unmatched: string[] = []
    for (let i = 0; i < parts.length;) {
      let matched = 0
      for (let j = parts.length; j > i; j--) {
        const label = labels.indexOf(parts.slice(i, j).join(", "))
        if (label >= 0 && !picked.includes(label)) { picked.push(label); matched = j - i; break }
      }
      if (matched) i += matched
      else unmatched.push(parts[i++]!)
    }
    settled.set(index, unmatched.length ? { picked, other: unmatched.join(", ") } : { picked })
  })
  return settled
}

/** Loads the answer text of a settled question from its paired tool result: inline when live, lazily from history. */
export function settledAnswerLoader(
  result: MessagePart | undefined,
  loadPayload?: TranscriptPayloadLoader,
): ((signal: AbortSignal) => Promise<string | null>) | undefined {
  if (!result) return undefined
  if (result.content?.trim()) return async () => result.content
  const ref = result.payloadRef
  if (!ref?.available || !loadPayload || ref.length > 64 * 1024) return undefined
  return async signal => new TextDecoder().decode((await loadPayload(ref, { start: 0, end: ref.length }, signal)).bytes)
}
